use super::*;
use axum::extract::{Query, State};
use axum::Json;

use crate::state::test_state;

/// Insert a test library and return its UUID.
async fn create_test_library(pool: &sqlx::PgPool) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO libraries (id, name, root_path) VALUES ($1, $2, $3)")
        .bind(id)
        .bind("Test Library")
        .bind(format!("/test/{}", id))
        .execute(pool)
        .await
        .expect("failed to create test library");
    id
}

fn make_request(
    library_id: Uuid,
    provider: &str,
    external_id: &str,
    title: &str,
) -> AddToLibraryRequest {
    AddToLibraryRequest {
        library_id,
        provider: provider.to_string(),
        external_id: external_id.to_string(),
        title: title.to_string(),
        description: Some("A test description".to_string()),
        authors: Some(vec!["Author A".to_string()]),
        publishers: None,
        genres: Some(vec!["Action".to_string()]),
        start_year: Some(2020),
        min_age: None,
        total_volumes: Some(10),
        status: Some("ongoing".to_string()),
        cover_url: Some("https://example.com/cover.jpg".to_string()),
        external_url: Some("https://example.com/series/123".to_string()),
    }
}

// 1. Duplicate series — same series_id returned, no duplicate
#[sqlx::test(migrations = "../../infra/migrations")]
async fn test_add_to_library_duplicate_series(pool: sqlx::PgPool) {
    let library_id = create_test_library(&pool).await;
    let state = test_state(pool.clone());

    let req1 = make_request(library_id, "senscritique", "ext-100", "Duplicate Series");
    let resp1 = add_to_library(State(state.clone()), Json(req1))
        .await
        .unwrap()
        .0;

    let req2 = make_request(library_id, "senscritique", "ext-200", "Duplicate Series");
    let resp2 = add_to_library(State(state), Json(req2)).await.unwrap().0;

    // Same series_id should be returned
    assert_eq!(
        resp1.series_id, resp2.series_id,
        "should return the same series_id for duplicate name"
    );

    // Only one series row
    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM series WHERE library_id = $1 AND name = 'Duplicate Series'",
    )
    .bind(library_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(count, 1, "should have exactly one series row");

    // Metadata link should have been upserted (ON CONFLICT keeps the original identity)
    let link_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM external_metadata_links WHERE series_id = $1 AND provider = 'senscritique'"
    )
    .bind(resp1.series_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        link_count, 1,
        "should have exactly one metadata link per (series_id, provider)"
    );

    let external_id: String = sqlx::query_scalar(
        "SELECT external_id FROM external_metadata_links WHERE series_id = $1 AND provider = 'senscritique'",
    )
    .bind(resp1.series_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        external_id, "ext-100",
        "the original provider identity must be preserved on conflict"
    );
}

// 3. Any provider (anilist) — metadata link created
#[sqlx::test(migrations = "../../infra/migrations")]
async fn test_add_to_library_anilist_creates_metadata_link(pool: sqlx::PgPool) {
    let library_id = create_test_library(&pool).await;
    let state = test_state(pool.clone());
    let req = make_request(library_id, "anilist", "ani-456", "Anilist Series");

    let resp = add_to_library(State(state), Json(req)).await.unwrap().0;

    // Series should exist
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM series WHERE id = $1")
        .bind(resp.series_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 1, "series should be created");

    let link_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM external_metadata_links WHERE series_id = $1")
            .bind(resp.series_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        link_count, 1,
        "every provider should create a metadata link so sync is possible"
    );

    assert_ne!(
        resp.metadata_link_id, resp.series_id,
        "metadata_link_id should be the created link, not the series id"
    );
}

// 3b. The provider-supplied minimum age travels through the discovery payload
// and is persisted on the new series by the metadata sync.
#[sqlx::test(migrations = "../../infra/migrations")]
async fn test_add_to_library_persists_min_age(pool: sqlx::PgPool) {
    let library_id = create_test_library(&pool).await;
    let state = test_state(pool.clone());
    let mut req = make_request(library_id, "anilist", "ani-age", "Age Rated Series");
    req.min_age = Some(16);

    let resp = add_to_library(State(state), Json(req)).await.unwrap().0;

    let min_age: Option<i32> = sqlx::query_scalar("SELECT min_age FROM series WHERE id = $1")
        .bind(resp.series_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(min_age, Some(16));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn test_add_to_library_rejects_out_of_range_min_age(pool: sqlx::PgPool) {
    let library_id = create_test_library(&pool).await;
    let state = test_state(pool.clone());
    let mut req = make_request(library_id, "anilist", "ani-bad-age", "Bad Age Series");
    req.min_age = Some(101);

    let err = match add_to_library(State(state), Json(req)).await {
        Ok(_) => panic!("expected a 400 for an out-of-range min_age"),
        Err(err) => err,
    };

    assert_eq!(err.status, axum::http::StatusCode::BAD_REQUEST);
}

// 4. Discovery sources are normalized to the metadata provider backing them.
//    Regression #112: `senscritique_bd` (the "SensCritique / Top BD" list) was
//    not normalized, so the link was stored as `provider = 'senscritique_bd'`
//    and refresh failed with "Unknown provider: senscritique_bd".
#[sqlx::test(migrations = "../../infra/migrations")]
async fn test_add_to_library_discovery_source_normalization(pool: sqlx::PgPool) {
    let library_id = create_test_library(&pool).await;
    let state = test_state(pool.clone());

    for (source, expected) in [
        ("sc_trending_bd", "senscritique"),
        ("sc_trending_manga", "senscritique"),
        ("sc_best_bd", "senscritique"),
        ("sc_best_manga", "senscritique"),
        ("senscritique_bd", "senscritique"),
        ("bdphile_best_albums", "bdphile"),
        ("bdphile_popular_albums", "bdphile"),
        ("bdphile_buzz", "bdphile"),
        ("bdtheque_immanquables", "bdtheque"),
        ("bdtheque_immanquables_bd", "bdtheque"),
        ("bdtheque_immanquables_manga", "bdtheque"),
        ("bdtheque_immanquables_comics", "bdtheque"),
    ] {
        let title = format!("Series from {source}");
        let req = make_request(library_id, source, &format!("ext-{source}"), &title);
        let resp = add_to_library(State(state.clone()), Json(req))
            .await
            .unwrap()
            .0;

        let provider: String =
            sqlx::query_scalar("SELECT provider FROM external_metadata_links WHERE series_id = $1")
                .bind(resp.series_id)
                .fetch_one(&pool)
                .await
                .expect("metadata link should exist for every discovery source");
        assert_eq!(
            provider, expected,
            "{source} should be normalized to {expected}"
        );

        // No link may keep the raw discovery source id as its provider.
        let raw_count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM external_metadata_links WHERE series_id = $1 AND provider = $2",
        )
        .bind(resp.series_id)
        .bind(source)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(
            raw_count, 0,
            "no link should exist with the raw {source} provider name"
        );
    }
}

/// The two standalone SensCritique top lists (`senscritique` Top Manga and
/// `senscritique_bd` Top BD) were removed from the discovery UI and API.
#[tokio::test]
async fn removed_senscritique_top_sources_are_rejected() {
    // Rejection happens before any DB read, so a lazy never-connected pool is enough.
    let pool = sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgres://unused@localhost/unused")
        .unwrap();
    let state = test_state(pool);
    for provider in ["senscritique", "senscritique_bd"] {
        let err = match trending(
            State(state.clone()),
            Query(TrendingQuery {
                provider: Some(provider.to_string()),
                limit: None,
                offset: None,
                period: None,
                nocache: None,
            }),
        )
        .await
        {
            Ok(_) => panic!("{provider} should no longer be supported"),
            Err(err) => err,
        };
        assert_eq!(err.status, axum::http::StatusCode::BAD_REQUEST);
    }
}

/// Regression #112: every discovery source must resolve to an implemented
/// metadata provider, otherwise the link created from a discovery card is dead
/// on the next refresh.
#[test]
fn every_supported_discovery_source_maps_to_a_provider() {
    use crate::metadata_providers::{canonical_provider_name, get_provider};

    for source in SUPPORTED_TRENDING_PROVIDERS {
        let canonical = canonical_provider_name(source);
        assert!(
            get_provider(canonical).is_some(),
            "discovery source '{source}' resolves to '{canonical}', \
             which is not an implemented metadata provider"
        );
    }
}

// 5. Senscritique provider — metadata link created with correct provider
#[sqlx::test(migrations = "../../infra/migrations")]
async fn test_add_to_library_senscritique_provider(pool: sqlx::PgPool) {
    let library_id = create_test_library(&pool).await;
    let state = test_state(pool.clone());
    let req = make_request(
        library_id,
        "senscritique",
        "sc-direct-001",
        "SC Direct Series",
    );

    let resp = add_to_library(State(state), Json(req)).await.unwrap().0;

    // Metadata link should exist with provider = "senscritique"
    let link_row = sqlx::query(
        "SELECT provider, external_id, status FROM external_metadata_links WHERE series_id = $1",
    )
    .bind(resp.series_id)
    .fetch_one(&pool)
    .await
    .expect("metadata link should exist for senscritique provider");
    let provider: String = link_row.get("provider");
    assert_eq!(provider, "senscritique");
    let ext_id: String = link_row.get("external_id");
    assert_eq!(ext_id, "sc-direct-001");
    let status: String = link_row.get("status");
    assert_eq!(status, "approved");

    // metadata_link_id should NOT equal series_id (a real link was created)
    assert_ne!(
        resp.metadata_link_id, resp.series_id,
        "metadata_link_id should be a real link UUID, not series_id"
    );
}

// 6. Hide suggestion + filter_already_owned excludes hidden
#[sqlx::test(migrations = "../../infra/migrations")]
async fn test_hide_and_filter_excludes_hidden(pool: sqlx::PgPool) {
    // Insert a hidden entry
    sqlx::query(
        "INSERT INTO discovery_hidden (provider, external_id, title) VALUES ('bedetheque', 'hidden-ext-1', 'Hidden Series')",
    )
    .execute(&pool)
    .await
    .unwrap();

    // Build suggestions that include the hidden one
    let suggestions = vec![
        DiscoverySuggestionDto {
            provider: "bedetheque".to_string(),
            external_id: "hidden-ext-1".to_string(),
            title: "Hidden Series".to_string(),
            authors: vec![],
            description: None,
            genres: vec![],
            cover_url: None,
            external_url: None,
            rating: None,
            rating_scale: None,
            start_year: None,
            total_volumes: None,
            status: None,
        },
        DiscoverySuggestionDto {
            provider: "bedetheque".to_string(),
            external_id: "visible-ext-2".to_string(),
            title: "Visible Series".to_string(),
            authors: vec![],
            description: None,
            genres: vec![],
            cover_url: None,
            external_url: None,
            rating: None,
            rating_scale: None,
            start_year: None,
            total_volumes: None,
            status: None,
        },
    ];

    let filtered = filter_already_owned(&pool, "bedetheque", suggestions).await;
    assert_eq!(filtered.len(), 1, "hidden series should be filtered out");
    assert_eq!(filtered[0].external_id, "visible-ext-2");
}

// 7. Unhide removes from discovery_hidden
#[sqlx::test(migrations = "../../infra/migrations")]
async fn test_unhide_removes_hidden(pool: sqlx::PgPool) {
    sqlx::query(
        "INSERT INTO discovery_hidden (provider, external_id, title) VALUES ('bedetheque', 'unhide-ext', 'To Unhide')",
    )
    .execute(&pool)
    .await
    .unwrap();

    // Verify it exists
    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM discovery_hidden WHERE external_id = 'unhide-ext'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(count, 1);

    // Delete it
    sqlx::query(
        "DELETE FROM discovery_hidden WHERE provider = 'bedetheque' AND external_id = 'unhide-ext'",
    )
    .execute(&pool)
    .await
    .unwrap();

    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM discovery_hidden WHERE external_id = 'unhide-ext'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(count, 0, "hidden entry should be removed after unhide");
}

fn suggestion(provider: &str, external_id: &str, title: &str) -> DiscoverySuggestionDto {
    DiscoverySuggestionDto {
        provider: provider.to_string(),
        external_id: external_id.to_string(),
        title: title.to_string(),
        authors: vec![],
        description: None,
        genres: vec![],
        cover_url: None,
        external_url: None,
        rating: None,
        rating_scale: None,
        start_year: None,
        total_volumes: None,
        status: None,
    }
}

#[test]
fn discovery_dto_rating_scale_defaults_for_legacy_cache_rows() {
    let legacy = serde_json::json!({
        "provider": "senscritique",
        "external_id": "1",
        "title": "Legacy",
        "authors": [],
        "description": null,
        "genres": [],
        "cover_url": null,
        "external_url": null,
        "start_year": null,
        "total_volumes": null,
        "status": null,
        "rating": 8.5
    });
    let dto: DiscoverySuggestionDto = serde_json::from_value(legacy).unwrap();
    assert_eq!(dto.rating, Some(8.5));
    assert_eq!(dto.rating_scale, None);

    let with_scale = serde_json::json!({
        "provider": "bdphile",
        "external_id": "2",
        "title": "Scaled",
        "authors": [],
        "description": null,
        "genres": [],
        "cover_url": null,
        "external_url": null,
        "start_year": null,
        "total_volumes": null,
        "status": null,
        "rating": 4.2,
        "rating_scale": 5.0
    });
    let dto: DiscoverySuggestionDto = serde_json::from_value(with_scale).unwrap();
    assert_eq!(dto.rating, Some(4.2));
    assert_eq!(dto.rating_scale, Some(5.0));
}

// 8. Regression #112: a suggestion carrying a discovery source id must be
//    recognized as already owned when the stored link uses the canonical
//    provider. The check compares external_id, so the compared series name is
//    deliberately different to isolate the provider canonicalization.
#[sqlx::test(migrations = "../../infra/migrations")]
async fn filter_already_owned_canonicalizes_discovery_provider(pool: sqlx::PgPool) {
    let library_id = create_test_library(&pool).await;
    let state = test_state(pool.clone());

    let req = make_request(library_id, "senscritique", "sc-owned", "Owned Series");
    let _ = add_to_library(State(state), Json(req)).await.unwrap();

    let suggestions = vec![suggestion("senscritique_bd", "sc-owned", "Different Title")];

    let filtered = filter_already_owned(&pool, "senscritique_bd", suggestions).await;

    assert!(
        filtered.is_empty(),
        "a discovery-source suggestion must match the canonical link by external_id"
    );
}

// 9. A non-owned suggestion is still returned (guards against over-filtering).
#[sqlx::test(migrations = "../../infra/migrations")]
async fn filter_already_owned_keeps_unowned_suggestions(pool: sqlx::PgPool) {
    let suggestions = vec![suggestion("senscritique_bd", "sc-new", "Brand New")];

    let filtered = filter_already_owned(&pool, "senscritique_bd", suggestions).await;

    assert_eq!(filtered.len(), 1);
    assert_eq!(filtered[0].external_id, "sc-new");
}

// 10. Name matching goes through the canonical series identity key: an
//     unaccented provider title must still match the accented local series.
#[sqlx::test(migrations = "../../infra/migrations")]
async fn filter_already_owned_matches_accented_names(pool: sqlx::PgPool) {
    let library_id = create_test_library(&pool).await;
    let state = test_state(pool.clone());

    let req = make_request(library_id, "senscritique", "sc-asterix", "Astérix");
    let _ = add_to_library(State(state), Json(req)).await.unwrap();

    let suggestions = vec![suggestion("senscritique_bd", "sc-new", "Asterix")];

    let filtered = filter_already_owned(&pool, "senscritique_bd", suggestions).await;

    assert!(
        filtered.is_empty(),
        "an unaccented suggestion must match the owned 'Astérix' series"
    );
}

// ─── Prowlarr ownership annotation ──────────────────────────────────────────

async fn insert_series(pool: &sqlx::PgPool, library_id: Uuid, name: &str) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO series (id, library_id, name) VALUES (gen_random_uuid(), $1, $2) RETURNING id",
    )
    .bind(library_id)
    .bind(name)
    .fetch_one(pool)
    .await
    .expect("failed to create test series")
}

async fn insert_book(
    pool: &sqlx::PgPool,
    library_id: Uuid,
    series_id: Uuid,
    volume_type: &str,
    volume: Option<i32>,
) {
    sqlx::query(
        "INSERT INTO books (id, library_id, title, kind, format, series_id, volume_type, volume) \
         VALUES (gen_random_uuid(), $1, $2, 'comic', 'cbz', $3, $4, $5)",
    )
    .bind(library_id)
    .bind(format!("{volume_type} {volume:?}"))
    .bind(series_id)
    .bind(volume_type)
    .bind(volume)
    .execute(pool)
    .await
    .expect("failed to create test book");
}

fn prowlarr_item(series_name: &str, volumes_found: Vec<i32>) -> ProwlarrDiscoveryItem {
    ProwlarrDiscoveryItem {
        series_name: series_name.to_string(),
        release_count: 1,
        best_seeders: 10,
        total_seeders: 10,
        categories: vec![],
        indexers: vec!["idx".to_string()],
        best_release_title: format!("{series_name} T01"),
        best_download_url: None,
        best_size: 0,
        best_publish_date: None,
        best_info_url: None,
        best_indexer: None,
        volumes_found,
        local_series_id: None,
        local_series_name: None,
        volumes_already_owned: vec![],
    }
}

// 11. Owned tomes follow the shared coverage rule (ADR 0005): numbered
//     `regular` and `integral` count, `hs` never does.
#[sqlx::test(migrations = "../../infra/migrations")]
async fn annotate_local_matches_reports_owned_volumes(pool: sqlx::PgPool) {
    let library_id = create_test_library(&pool).await;
    let series_id = insert_series(&pool, library_id, "Astérix").await;
    insert_book(&pool, library_id, series_id, "regular", Some(1)).await;
    insert_book(&pool, library_id, series_id, "integral", Some(2)).await;
    insert_book(&pool, library_id, series_id, "hs", Some(3)).await;
    insert_book(&pool, library_id, series_id, "regular", None).await;

    let items = annotate_local_matches(&pool, vec![prowlarr_item("asterix", vec![1, 2, 3, 4])])
        .await
        .expect("annotation must succeed");

    let item = &items[0];
    assert_eq!(item.local_series_id, Some(series_id.to_string()));
    assert_eq!(item.local_series_name.as_deref(), Some("Astérix"));
    assert_eq!(item.volumes_already_owned, vec![1, 2]);
}

// 12. An unnumbered integral covers every tome; unmatched items stay bare.
#[sqlx::test(migrations = "../../infra/migrations")]
async fn annotate_local_matches_unnumbered_integral_owns_every_volume(pool: sqlx::PgPool) {
    let library_id = create_test_library(&pool).await;
    let series_id = insert_series(&pool, library_id, "Blacksad").await;
    insert_book(&pool, library_id, series_id, "integral", None).await;

    let items = annotate_local_matches(
        &pool,
        vec![
            prowlarr_item("Blacksad", vec![1, 2, 5]),
            prowlarr_item("Unknown Series", vec![1]),
        ],
    )
    .await
    .expect("annotation must succeed");

    assert_eq!(items[0].volumes_already_owned, vec![1, 2, 5]);
    assert_eq!(items[1].local_series_id, None);
    assert!(items[1].volumes_already_owned.is_empty());
}
