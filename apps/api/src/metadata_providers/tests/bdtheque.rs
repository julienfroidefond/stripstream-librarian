use super::*;
use wiremock::matchers::{method, path_regex};
use wiremock::{Mock, MockServer, ResponseTemplate};

#[tokio::test]
async fn parses_series_and_volume_metadata() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path_regex(r"/ajax/search/series/.*"))
        .respond_with(
            ResponseTemplate::new(200).set_body_string(
                r#"[{"id":"22444/les-geants","nom":"Les Géants","nomvo":"","couv":"T_53064.JPG","note":"3"},{"id":"25070/simon-et-lucie","nom":"Simon & Lucie","nomvo":"","couv":null,"note":null}]"#,
            ),
        )
        .mount(&server)
        .await;
    Mock::given(method("GET")).and(path_regex(r"/series/22444/les-geants"))
        .respond_with(ResponseTemplate::new(200).set_body_string(r#"<html><meta name="Description" content="Une aventure."><meta property="og:image" content="https://www.bdtheque.com/repupload/T/T_53064.JPG"><h1>Les Géants</h1><script type="application/ld+json">{"@context":"https://schema.org/","@type":"Book","name":"Les Géants","aggregateRating":{"@type":"AggregateRating","ratingValue":"3","bestRating":"5","worstRating":"1","ratingCount":"2"}}</script><table><tr><td>Scénario</td><td><a href="/recherche/series/auteurs=Lylian">Lylian</a></td></tr><tr><td>Dessin</td><td><a href="/recherche/series/auteurs=Paul%20Drouin">Drouin (Paul)</a></td></tr><tr><td>Editeur / Collection</td><td><a href="/recherche/series/editeur=Glenat">Glénat</a> <a href="/recherche/series/collection=tcho">Tchô ! la collec...</a></td></tr><tr><td>Date de parution</td><td>26 Août <a href="/recherche/series/annee=2020">2020</a></td></tr><tr><td>Statut histoire</td><td><a href="/recherche/series/histoire=cycles-termines">Série en cours - cycle(s) terminé(s)</a> <span>12 tomes parus</span></td></tr><tr><td>Public</td><td>Tout public</td></tr></table></html>"#)).mount(&server).await;
    let results = search_series_impl("Les Géants", &server.uri())
        .await
        .unwrap();
    assert_eq!(results[0].external_id, "22444/les-geants");
    assert_eq!(results[0].title, "Les Géants");
    assert_eq!(
        results[0].cover_url.as_deref(),
        Some("https://www.bdtheque.com/repupload/T/T_53064.JPG")
    );
    assert_eq!(results[0].authors, vec!["Lylian", "Paul Drouin"]);
    assert_eq!(results[0].publishers, vec!["Glénat"]);
    assert_eq!(results[0].start_year, Some(2020));
    assert_eq!(results[0].total_volumes, Some(12));
    assert!(results[0].score.is_auto_match());
    assert_eq!(results[1].external_id, "25070/simon-et-lucie");
    assert_eq!(results[1].cover_url, None);
    assert_eq!(
        results[0]
            .metadata_json
            .get("publishers")
            .and_then(|v| v.as_array())
            .map(|a| a.len()),
        Some(1)
    );

    let series = get_series_impl("22444/les-geants", &server.uri())
        .await
        .unwrap();
    assert_eq!(series.title, "Les Géants");
    assert_eq!(series.total_volumes, Some(12));
    assert_eq!(series.start_year, Some(2020));
    assert_eq!(series.metadata_json["min_age"], 0);
    assert_eq!(series.authors, vec!["Lylian", "Paul Drouin"]);
    assert_eq!(series.publishers, vec!["Glénat"]);
    assert_eq!(
        series.metadata_json.get("status").and_then(|v| v.as_str()),
        Some("Série en cours - cycle(s) terminé(s)")
    );
    assert_eq!(
        series.metadata_json.get("rating").and_then(|v| v.as_f64()),
        Some(3.0)
    );
    assert_eq!(
        series
            .metadata_json
            .get("rating_count")
            .and_then(|v| v.as_i64()),
        Some(2)
    );
    assert_eq!(
        series
            .metadata_json
            .get("rating_scale")
            .and_then(|v| v.as_f64()),
        Some(5.0)
    );

    Mock::given(method("GET")).and(path_regex(r"/ajax/series/tomes/22444/0"))
        .respond_with(ResponseTemplate::new(200).set_body_string(r#"<div class="card"><h5>1 - Erin</h5><img class="cover" src="/erin.jpg"><small>Date de parution : 26 Août 2020 | Pagination : 48 | ISBN : 9782344039403</small><p class="card-text">Scénario : Lylian</p></div>"#)).mount(&server).await;
    Mock::given(method("GET")).and(path_regex(r"/ajax/series/tomes/22444/1"))
        .respond_with(ResponseTemplate::new(200).set_body_string(r#"<div class="card"><h5>2 - Tome 2</h5><img class="cover" src="/t2.jpg"><small>ISBN : 9782344039404</small></div>"#)).mount(&server).await;
    Mock::given(method("GET"))
        .and(path_regex(r"/ajax/series/tomes/22444/2"))
        .respond_with(ResponseTemplate::new(200).set_body_string(""))
        .mount(&server)
        .await;
    let books = get_series_books_impl("22444/les-geants", &server.uri())
        .await
        .unwrap();
    assert_eq!(books.len(), 2);
    assert_eq!(books[0].volume_number, Some(1));
    assert_eq!(books[0].isbn.as_deref(), Some("9782344039403"));
    assert_eq!(books[1].volume_number, Some(2));
    assert_eq!(books[1].isbn.as_deref(), Some("9782344039404"));
}

#[test]
fn normalizes_author_names() {
    assert_eq!(normalize_author_name("Goscinny (René)"), "René Goscinny");
    assert_eq!(normalize_author_name("Conrad (Didier)"), "Didier Conrad");
    assert_eq!(
        normalize_author_name("Le Gall (Nicolas)"),
        "Nicolas Le Gall"
    );
    assert_eq!(normalize_author_name("Lylian"), "Lylian");
    assert_eq!(normalize_author_name("  Mobidic  "), "Mobidic");
}

#[tokio::test]
async fn propagates_http_errors() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(403))
        .mount(&server)
        .await;
    let error = search_series_impl("Les Géants", &server.uri())
        .await
        .unwrap_err();
    assert!(error.contains("403"));
}

#[tokio::test]
async fn search_falls_back_to_typeahead_cover() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path_regex(r"/ajax/search/series/.*"))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"[{"id":"207/asterix","nom":"Astérix","nomvo":"","couv":"T_610.JPG","note":"4.6"}]"#,
        ))
        .mount(&server)
        .await;
    // The enrichment call to /series/{id} is left unmocked (404) on purpose.
    let results = search_series_impl("Astérix", &server.uri()).await.unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].external_id, "207/asterix");
    let expected_cover = format!("{}/repupload/T/T_610.JPG", server.uri());
    assert_eq!(
        results[0].cover_url.as_deref(),
        Some(expected_cover.as_str())
    );
    let expected_url = format!("{}/series/207/asterix", server.uri());
    assert_eq!(
        results[0].external_url.as_deref(),
        Some(expected_url.as_str())
    );
}

#[tokio::test]
async fn null_search_payload_returns_no_results() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path_regex(r"/ajax/search/series/.*"))
        .respond_with(ResponseTemplate::new(200).set_body_string("null"))
        .mount(&server)
        .await;
    let results = search_series_impl("Introuvable", &server.uri())
        .await
        .unwrap();
    assert!(results.is_empty());
}

#[tokio::test]
async fn invalid_search_payload_is_an_error() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path_regex(r"/ajax/search/series/.*"))
        .respond_with(ResponseTemplate::new(200).set_body_string("<html>oops</html>"))
        .mount(&server)
        .await;
    let error = search_series_impl("Astérix", &server.uri())
        .await
        .unwrap_err();
    assert!(error.contains("invalid BDTheque search response"));
}

#[tokio::test]
async fn search_retries_with_the_article_moved_to_the_front() {
    let server = MockServer::start().await;
    // The typeahead only answers when every word exists in a title, so the
    // verbatim local name returns nothing.
    Mock::given(method("GET"))
        .and(path_regex(
            r"/ajax/search/series/Cit%C3%A9s%20obscures%20%28Les%29",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_string("null"))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path_regex(
            r"/ajax/search/series/Les%20Cit%C3%A9s%20obscures",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"[{"id":"1200/les-cites-obscures","nom":"Les Cités obscures","couv":null}]"#,
        ))
        .mount(&server)
        .await;

    let results = search_series_impl("Cités obscures (Les)", &server.uri())
        .await
        .unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].external_id, "1200/les-cites-obscures");
    // Moving the article is a faithful rewrite: an exact title match may still
    // auto-match.
    assert!(results[0].score.is_auto_match());
}

#[tokio::test]
async fn search_drops_the_subtitle_but_caps_confidence() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path_regex(r"/ajax/search/series/Spawn%20-%20.*"))
        .respond_with(ResponseTemplate::new(200).set_body_string("null"))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path_regex(r"/ajax/search/series/Spawn$"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_string(r#"[{"id":"900/spawn","nom":"Spawn","couv":null}]"#),
        )
        .mount(&server)
        .await;

    let results = search_series_impl("Spawn - La Malédiction de Spawn", &server.uri())
        .await
        .unwrap();
    assert_eq!(results[0].title, "Spawn");
    // A stripped subtitle may hide a sub-series (`X - Saga` vs `X`), so the hit
    // stays a review candidate instead of auto-matching.
    assert!(results[0].score.value() < 1.0);
    // Capped: even the exact volume total cannot promote it to an auto-match.
    assert!(!results[0].score.with_book_count(5, Some(5)).is_auto_match());
}

#[tokio::test]
async fn blank_query_skips_the_http_call() {
    // Port 9 is unreachable: any request would fail, so an empty result proves
    // the query was short-circuited.
    let results = search_series_impl("   ", "http://127.0.0.1:9")
        .await
        .unwrap();
    assert!(results.is_empty());
}

#[test]
fn search_url_encodes_query_as_a_path_segment() {
    assert_eq!(
        search_url("https://www.bdtheque.com", "Astérix").unwrap(),
        "https://www.bdtheque.com/ajax/search/series/Ast%C3%A9rix"
    );
    assert_eq!(
        search_url("https://www.bdtheque.com/", "  Lanfeust / Trolls ").unwrap(),
        "https://www.bdtheque.com/ajax/search/series/Lanfeust%20Trolls"
    );
}

#[test]
fn search_url_encodes_sub_delimiters_rejected_by_bdtheque() {
    // BDTheque's Express router returns 400 when these stay literal, which made
    // every series with an apostrophe, exclamation mark, parenthesis, `&` or
    // `+` fail during metadata batches.
    assert_eq!(
        search_url("https://www.bdtheque.com", "Hell's Paradise").unwrap(),
        "https://www.bdtheque.com/ajax/search/series/Hell%27s%20Paradise"
    );
    assert_eq!(
        search_url("https://www.bdtheque.com", "Smile!").unwrap(),
        "https://www.bdtheque.com/ajax/search/series/Smile%21"
    );
    assert_eq!(
        search_url("https://www.bdtheque.com", "Cités Obscures (Les)").unwrap(),
        "https://www.bdtheque.com/ajax/search/series/Cit%C3%A9s%20Obscures%20%28Les%29"
    );
    assert_eq!(
        search_url("https://www.bdtheque.com", "Rose & Crow").unwrap(),
        "https://www.bdtheque.com/ajax/search/series/Rose%20%26%20Crow"
    );
    assert_eq!(
        search_url("https://www.bdtheque.com", "C++").unwrap(),
        "https://www.bdtheque.com/ajax/search/series/C%2B%2B"
    );
}

#[test]
fn parse_search_hits_skips_entries_without_id_or_title() {
    let hits = parse_search_hits(
        r#"[{"id":"","nom":"Sans id","couv":null},{"id":"1/x","nom":"","couv":null},{"id":"1/x","nom":"Valide","couv":"T_1.JPG"}]"#,
    )
    .unwrap();
    let candidates: Vec<_> = hits
        .into_iter()
        .filter_map(|hit| candidate_from_hit(hit, "https://example.com", "valide", 1.0))
        .collect();
    assert_eq!(candidates.len(), 1);
    assert_eq!(candidates[0].title, "Valide");
}

#[test]
fn parses_json_ld_aggregate_rating() {
    let html = r#"<script type="application/ld+json">{"@type":"Book","name":"X","aggregateRating":{"ratingValue":"3","bestRating":"5","worstRating":"1","ratingCount":"2"}}</script>"#;
    let doc = scraper::Html::parse_document(html);
    assert_eq!(parse_aggregate_rating(&doc), Some((3.0, 2, 5.0)));
}

#[test]
fn parses_json_ld_numeric_aggregate_rating() {
    let html = r#"<script type="application/ld+json">{"aggregateRating":{"ratingValue":4.2,"bestRating":5,"ratingCount":10}}</script>"#;
    let doc = scraper::Html::parse_document(html);
    assert_eq!(parse_aggregate_rating(&doc), Some((4.2, 10, 5.0)));
}

#[test]
fn missing_aggregate_rating_returns_none() {
    let html = r#"<script type="application/ld+json">{"@type":"Book","name":"X"}</script>"#;
    let doc = scraper::Html::parse_document(html);
    assert_eq!(parse_aggregate_rating(&doc), None);
}

#[test]
fn zero_vote_aggregate_rating_is_ignored() {
    let html = r#"<script type="application/ld+json">{"aggregateRating":{"ratingValue":"0","bestRating":"5","ratingCount":"0"}}</script>"#;
    let doc = scraper::Html::parse_document(html);
    assert_eq!(parse_aggregate_rating(&doc), None);
}

#[tokio::test]
async fn tomes_pagination_stops_on_a_repeated_page() {
    let server = MockServer::start().await;
    // A site ignoring the page index: every page returns the same tome.
    Mock::given(method("GET"))
        .and(path_regex(r"/ajax/series/tomes/22444/\d+$"))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"<div class="card"><h5>1 - Erin</h5><small>ISBN : 9782344039403</small></div>"#,
        ))
        .expect(2)
        .mount(&server)
        .await;

    let books = get_series_books_impl("22444/les-geants", &server.uri())
        .await
        .unwrap();
    assert_eq!(books.len(), 1);
}

#[tokio::test]
async fn tomes_pagination_is_bounded() {
    let server = MockServer::start().await;
    // Endless distinct pages: each page echoes a different tome number.
    struct DistinctPage;
    impl wiremock::Respond for DistinctPage {
        fn respond(&self, request: &wiremock::Request) -> ResponseTemplate {
            let page = request.url.path().rsplit('/').next().unwrap_or("0");
            ResponseTemplate::new(200).set_body_string(format!(
                r#"<div class="card"><h5>{page} - Tome</h5><small>ISBN : 978{page}</small></div>"#
            ))
        }
    }
    Mock::given(method("GET"))
        .and(path_regex(r"/ajax/series/tomes/22444/\d+$"))
        .respond_with(DistinctPage)
        .expect(TOMES_MAX_PAGES as u64)
        .mount(&server)
        .await;

    let books = get_series_books_impl("22444/les-geants", &server.uri())
        .await
        .unwrap();
    assert_eq!(books.len(), TOMES_MAX_PAGES as usize);
}

fn immanquable_card(href: &str, title: &str, cover: &str, rating: &str) -> String {
    format!(
        r##"<div class="col-6">
            <figure class="figure pb-2 mb-1 h-100 d-flex flex-column">
                <a class="h-100 bdt-brown" href="{href}">
                    <img class="align-middle w-100 h-auto cover border-0" src="images/placeholder.png" data-echo="{cover}" />
                </a>
                <figcaption class="figure-caption">
                    <div class="d-flex flex-column">
                        <span class="my-1">{title}</span>
                        <small class="mt-1">{rating}</small>
                        <div class="d-flex justify-content-center">
                            <figure class="figure text-center mx-2"><a href="#"><img src="ad.png" /></a></figure>
                        </div>
                    </div>
                </figcaption>
            </figure>
        </div>"##
    )
}

#[test]
fn parses_immanquables_candidates_with_rating_dedupe_and_limit() {
    let html = format!(
        r#"<div class="row couv-container">{}{}{}{}</div>"#,
        immanquable_card(
            "https://www.bdtheque.com/series/2219/de-cape-et-de-crocs",
            "De Cape et de Crocs",
            "/repupload/T/T_8970.JPG",
            "(4.54/5 pour 197 avis)",
        ),
        immanquable_card(
            "https://www.bdtheque.com/series/2219/de-cape-et-de-crocs",
            "De Cape et de Crocs",
            "/repupload/T/T_8970.JPG",
            "(4.54/5 pour 197 avis)",
        ),
        immanquable_card(
            "/series/207/asterix",
            "Astérix",
            "https://www.bdtheque.com/repupload/T/T_610.JPG",
            "(4,6/5 pour 114 avis)",
        ),
        immanquable_card("/series/3/la-quete", "La Quête", "/repupload/T/T_3.JPG", "",),
    );
    let doc = scraper::Html::parse_document(&html);
    let candidates = parse_immanquables_candidates(&doc, "https://www.bdtheque.com", 10);
    assert_eq!(candidates.len(), 3);

    let first = &candidates[0];
    assert_eq!(first.external_id, "2219/de-cape-et-de-crocs");
    assert_eq!(first.title, "De Cape et de Crocs");
    assert_eq!(
        first.external_url.as_deref(),
        Some("https://www.bdtheque.com/series/2219/de-cape-et-de-crocs")
    );
    assert_eq!(
        first.cover_url.as_deref(),
        Some("https://www.bdtheque.com/repupload/T/T_8970.JPG")
    );
    assert_eq!(first.metadata_json["provider"].as_str(), Some("bdtheque"));
    assert_eq!(first.metadata_json["rating"].as_f64(), Some(4.54));
    assert_eq!(first.metadata_json["rating_count"].as_i64(), Some(197));
    assert_eq!(first.metadata_json["rating_scale"].as_f64(), Some(5.0));
    assert!(first.score.value() > candidates[1].score.value());

    assert_eq!(candidates[1].external_id, "207/asterix");
    assert_eq!(candidates[1].title, "Astérix");
    assert_eq!(
        candidates[1].external_url.as_deref(),
        Some("https://www.bdtheque.com/series/207/asterix")
    );
    assert_eq!(candidates[1].metadata_json["rating"].as_f64(), Some(4.6));
    assert_eq!(
        candidates[1].metadata_json["rating_count"].as_i64(),
        Some(114)
    );

    assert_eq!(candidates[2].external_id, "3/la-quete");
    assert!(candidates[2].metadata_json["rating"].is_null());
    assert_eq!(
        candidates[2].metadata_json["rating_count"].as_i64(),
        Some(0)
    );

    let truncated = parse_immanquables_candidates(&doc, "https://www.bdtheque.com", 2);
    assert_eq!(truncated.len(), 2);
}

#[test]
fn parse_immanquables_rating_rejects_empty_or_zero_captions() {
    assert_eq!(
        parse_immanquables_rating("(4.54/5 pour 197 avis)"),
        Some((4.54, 197))
    );
    assert_eq!(
        parse_immanquables_rating(" (4,6/5 pour 114 avis) "),
        Some((4.6, 114))
    );
    assert_eq!(parse_immanquables_rating("(0/5 pour 0 avis)"), None);
    assert_eq!(parse_immanquables_rating(""), None);
    assert_eq!(parse_immanquables_rating("pas de note"), None);
}

#[tokio::test]
async fn fetch_trending_routes_each_immanquables_source_and_rejects_unknown() {
    let server = MockServer::start().await;
    for path in [
        "/immanquables",
        "/immanquables/tous/bd",
        "/immanquables/tous/manga",
        "/immanquables/tous/comics",
    ] {
        Mock::given(method("GET"))
            .and(path_regex(format!("^{path}$")))
            .respond_with(ResponseTemplate::new(200).set_body_string(format!(
                r#"<div class="row couv-container">{}</div>"#,
                immanquable_card(
                    "https://www.bdtheque.com/series/207/asterix",
                    "Astérix",
                    "/repupload/T/T_610.JPG",
                    "(4.6/5 pour 114 avis)",
                )
            )))
            .mount(&server)
            .await;
    }

    for source in [
        "bdtheque_immanquables",
        "bdtheque_immanquables_bd",
        "bdtheque_immanquables_manga",
        "bdtheque_immanquables_comics",
    ] {
        let candidates = fetch_trending_impl(&server.uri(), source, 10)
            .await
            .unwrap();
        assert_eq!(candidates.len(), 1, "source {source}");
        assert_eq!(candidates[0].title, "Astérix");
    }

    let error = fetch_trending_impl(&server.uri(), "bdtheque_unknown", 10)
        .await
        .unwrap_err();
    assert!(error.contains("unknown BDTheque discovery source"));
}
