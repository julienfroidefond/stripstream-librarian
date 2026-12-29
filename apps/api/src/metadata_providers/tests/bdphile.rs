use super::*;
use wiremock::matchers::{method, path_regex, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

#[tokio::test]
async fn parses_series_and_album_details() {
    let server = MockServer::start().await;
    let search_body = format!(
        r#"{{"bests":[{{"url":"{uri}/series/bd/36511-les-geants","text":"Les Géants (fr)"}}],"series":[]}}"#,
        uri = server.uri()
    );
    Mock::given(method("GET"))
        .and(path_regex(r"/search/ajax"))
        .respond_with(ResponseTemplate::new(200).set_body_string(search_body))
        .mount(&server)
        .await;
    Mock::given(method("GET")).and(path_regex(r"/series/bd/36511-les-geants"))
        .respond_with(ResponseTemplate::new(200).set_body_string(r#"<style>.background-series { background: url("https://static.bdphile.fr/images/media/cover/0138/138208.jpg") rgba(246, 246, 246, 0.8); }</style><h1>Les Géants</h1><div class="synopsis">Une aventure.</div><div class="albumBlocCompact"><div class="album-stats right"><div class="right"><div class="bar-wrapper"><div class="bar"></div></div></div><div style="font-size: 72px;">3.7<span style="font-size: 20px;">/ 5</span></div><div class="stats-details text-right clear"><span class="flaticon-rate tooltip" title="11 votes">11</span></div></div></div><div class="albumBlocCompact"><div class="album-stats right"><div style="font-size: 72px;">4.0<span style="font-size: 20px;">/ 5</span></div><div class="stats-details text-right clear"><span class="flaticon-rate tooltip" title="9 votes">9</span></div></div></div><dl><dt><span class="tooltip" title="Auteurs"></span></dt><dd><div><a href="https://www.bdphile.fr/author/view/123-lylian">Lylian</a> (Scénario)</div><div><a href="https://www.bdphile.fr/author/view/456-paul-drouin">Paul Drouin</a> (Dessin)</div><div><a href="https://www.bdphile.fr/author/view/789-coloriste">Coloriste</a> (Couleurs)</div><div><a href="https://www.bdphile.fr/author/view/790-studio">Studio X</a> (Encrage)</div></dd><dt><span class="tooltip" title="Publication"></span></dt><dd>De 2020 à aujourd'hui <br/> En cours - 12 tomes parus (6 prévus)</dd><dt><span class="tooltip" title="Éditeurs"></span></dt><dd><a href="https://www.bdphile.fr/publisher/view/25-glenat">Glénat</a></dd><dt><span class="tooltip" title="Public"></span></dt><dd>12 ans</dd></dl><div id="detail_view"><table><tbody><tr><td>1</td><td><a href="/album/bd/138208-les-geants-1-erin">Erin</a></td><td>Glénat</td><td>26 août 2020</td></tr></tbody></table></div>"#)).mount(&server).await;
    let results = search_series_impl("Les Géants", &server.uri())
        .await
        .unwrap();
    assert_eq!(results[0].external_id, "bd/36511-les-geants");
    assert_eq!(results[0].title, "Les Géants");
    assert_eq!(
        results[0].cover_url.as_deref(),
        Some("https://static.bdphile.fr/images/media/cover/0138/138208.jpg")
    );
    assert_eq!(results[0].authors, vec!["Lylian", "Paul Drouin"]);
    assert_eq!(results[0].publishers, vec!["Glénat"]);
    assert_eq!(results[0].start_year, Some(2020));
    assert_eq!(results[0].total_volumes, Some(12));

    let series = get_series_impl("bd/36511-les-geants", &server.uri())
        .await
        .unwrap();
    assert_eq!(series.title, "Les Géants");
    assert_eq!(series.total_volumes, Some(12));
    assert_eq!(series.start_year, Some(2020));
    assert_eq!(series.metadata_json["min_age"], 12);
    assert_eq!(series.authors, vec!["Lylian", "Paul Drouin"]);
    assert_eq!(series.publishers, vec!["Glénat"]);
    assert_eq!(
        series.metadata_json.get("status").and_then(|v| v.as_str()),
        Some("En cours")
    );
    let series_rating = series
        .metadata_json
        .get("rating")
        .and_then(|v| v.as_f64())
        .expect("series rating");
    assert!(
        (series_rating - 3.835).abs() < 1e-9,
        "expected weighted average 3.835, got {series_rating}"
    );
    assert_eq!(
        series
            .metadata_json
            .get("rating_count")
            .and_then(|v| v.as_i64()),
        Some(20)
    );
    assert_eq!(
        series
            .metadata_json
            .get("rating_scale")
            .and_then(|v| v.as_f64()),
        Some(5.0)
    );
    assert_eq!(
        series.cover_url.as_deref(),
        Some("https://static.bdphile.fr/images/media/cover/0138/138208.jpg")
    );

    Mock::given(method("GET")).and(path_regex(r"/album/bd/138208-les-geants-1-erin"))
        .respond_with(ResponseTemplate::new(200).set_body_string(r#"<meta property="og:image" content="/cover.jpg"><dl><dt>Scénario</dt><dd>Lylian</dd><dt>EAN</dt><dd>9782344039403</dd><dt>Format</dt><dd>Cartonné - 48 pages</dd><dt>Date de publication</dt><dd>26 août 2020</dd></dl>"#)).mount(&server).await;
    let books = get_series_books_impl("bd/36511-les-geants", &server.uri())
        .await
        .unwrap();
    assert_eq!(books.len(), 1);
    assert_eq!(books[0].volume_number, Some(1));
    assert_eq!(books[0].external_book_id, "bd/138208-les-geants-1-erin");
    assert_eq!(books[0].isbn.as_deref(), Some("9782344039403"));
    assert_eq!(books[0].page_count, Some(48));
}

#[tokio::test]
async fn propagates_http_errors() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(404))
        .mount(&server)
        .await;
    let error = get_series_impl("bd/404-missing", &server.uri())
        .await
        .unwrap_err();
    assert!(error.contains("404"));
}

#[tokio::test]
async fn album_fetch_error_keeps_the_other_books() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path_regex(r"/series/bd/36511-les-geants"))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"<h1>Les Géants</h1><div id="detail_view"><table><tbody>
            <tr><td>1</td><td><a href="/album/bd/138208-les-geants-1-erin">Erin</a></td><td>Glénat</td><td>26 août 2020</td></tr>
            <tr><td>2</td><td><a href="/album/bd/138209-les-geants-2-siegfried">Siegfried</a></td><td>Glénat</td><td>3 mars 2021</td></tr>
            </tbody></table></div>"#,
        ))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path_regex(r"/album/bd/138208-les-geants-1-erin"))
        .respond_with(ResponseTemplate::new(404))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path_regex(r"/album/bd/138209-les-geants-2-siegfried"))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"<html><head><meta property="og:image" content="https://img/2.jpg"></head><body></body></html>"#,
        ))
        .mount(&server)
        .await;

    let books = get_series_books_impl("bd/36511-les-geants", &server.uri())
        .await
        .expect("one failing album page must not fail the whole series");

    assert_eq!(books.len(), 2);
    // The failed album keeps what the series table gave.
    assert_eq!(books[0].title, "Erin");
    assert_eq!(books[0].volume_number, Some(1));
    assert_eq!(books[0].publish_date.as_deref(), Some("26 août 2020"));
    assert!(books[0].isbn.is_none());
    assert!(books[0].cover_url.is_none());
    // The other album is fully parsed.
    assert_eq!(books[1].title, "Siegfried");
    assert_eq!(books[1].cover_url.as_deref(), Some("https://img/2.jpg"));
}

#[tokio::test]
async fn search_retries_with_the_article_moved_to_the_front() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path_regex(r"/search/ajax"))
        .and(query_param("q", "Cités obscures (Les)"))
        .respond_with(ResponseTemplate::new(200).set_body_string(r#"{"bests":[],"series":[]}"#))
        .mount(&server)
        .await;
    let hit_body = format!(
        r#"{{"bests":[{{"url":"{uri}/series/bd/1-les-cites-obscures","text":"Les Cités obscures (fr)"}}],"series":[]}}"#,
        uri = server.uri()
    );
    Mock::given(method("GET"))
        .and(path_regex(r"/search/ajax"))
        .and(query_param("q", "Les Cités obscures"))
        .respond_with(ResponseTemplate::new(200).set_body_string(hit_body))
        .mount(&server)
        .await;

    let results = search_series_impl("Cités obscures (Les)", &server.uri())
        .await
        .unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].external_id, "bd/1-les-cites-obscures");
    assert_eq!(results[0].title, "Les Cités obscures");
    assert!(results[0].score.is_auto_match());
}

#[test]
fn parses_weighted_album_ratings() {
    let html = r#"<div class="albumBlocCompact"><div class="album-stats"><div style="font-size:72px">3.7<span>/ 5</span></div><div class="stats-details"><span class="flaticon-rate" title="11 votes">11</span></div></div></div><div class="albumBlocCompact"><div class="album-stats"><div style="font-size:72px">4.0<span>/ 5</span></div><div class="stats-details"><span class="flaticon-rate" title="9 votes">9</span></div></div></div>"#;
    let doc = scraper::Html::parse_document(html);
    let (rating, count) = parse_album_ratings(&doc).expect("aggregated rating");
    assert!((rating - 3.835).abs() < 1e-9, "got {rating}");
    assert_eq!(count, 20);
}

#[test]
fn ignores_album_blocks_without_votes() {
    let html = r#"<div class="albumBlocCompact"><div class="album-stats"><div style="font-size:72px">3.7<span>/ 5</span></div><div class="stats-details"><span class="flaticon-rate" title="0 vote">0</span></div></div></div>"#;
    let doc = scraper::Html::parse_document(html);
    assert!(parse_album_ratings(&doc).is_none());
}

#[test]
fn parses_rating_over_five() {
    assert_eq!(parse_rating_over_five("3.7 / 5"), Some(3.7));
    assert_eq!(parse_rating_over_five("4/5"), Some(4.0));
    assert_eq!(parse_rating_over_five("11 0 0"), None);
    assert_eq!(parse_rating_over_five(""), None);
}

#[test]
fn strips_only_the_trailing_oneshot_marker() {
    assert_eq!(
        strip_oneshot_suffix("Notre-Dame de Paris (Bess) (One-shot)"),
        "Notre-Dame de Paris (Bess)"
    );
    assert_eq!(strip_oneshot_suffix("L'Insensé (One-shot)"), "L'Insensé");
    assert_eq!(strip_oneshot_suffix("Les Géants"), "Les Géants");
    assert_eq!(
        strip_oneshot_suffix("Le Journal d'Anne Frank (Calmann-Lévy)"),
        "Le Journal d'Anne Frank (Calmann-Lévy)"
    );
}

fn album_card(href: &str, cover: &str, title: &str, rating: &str, votes: &str) -> String {
    format!(
        r#"<div class="p-lg-b-20 albumBlocCompact">
            <a href="/album/bd/1-x" class="xs-square-cover"><img src="{cover}" /></a>
            <h3 class="h-series"><a href="{href}">{title}</a></h3>
            <div class="album-stats right">
                <div style="font-size: 72px;">{rating}<span>/ 5</span></div>
                <div class="stats-details text-right clear"><span class="flaticon-rate tooltip" title="{votes} votes">{votes}</span></div>
            </div>
        </div>"#
    )
}

#[test]
fn parses_album_list_candidates_with_cover_rating_and_dedupe() {
    let html = format!(
        "{}{}{}",
        album_card(
            "https://www.bdphile.fr/series/bd/76228-herakles",
            "data/cover-76228-200.jpg",
            "Héraklès (One-shot)",
            "3.9",
            "12",
        ),
        album_card(
            "https://www.bdphile.fr/series/bd/76228-herakles",
            "data/cover-76228-200.jpg",
            "Héraklès (One-shot)",
            "3.9",
            "12",
        ),
        album_card(
            "https://www.bdphile.fr/series/bd/166057-notre-dame",
            "https://static.bdphile.fr/data/cover-166057-200.jpg",
            "Notre-Dame de Paris (Bess) (One-shot)",
            "4.5",
            "7",
        )
    );
    let doc = scraper::Html::parse_document(&html);
    let candidates = parse_album_list_candidates(&doc, "https://www.bdphile.fr", 10);
    assert_eq!(candidates.len(), 2);

    let first = &candidates[0];
    assert_eq!(first.external_id, "bd/76228-herakles");
    assert_eq!(first.title, "Héraklès");
    assert_eq!(
        first.cover_url.as_deref(),
        Some("https://static.bdphile.fr/data/cover-76228-200.jpg")
    );
    assert_eq!(
        first.external_url.as_deref(),
        Some("https://www.bdphile.fr/series/bd/76228-herakles")
    );
    assert_eq!(first.metadata_json["rating"].as_f64(), Some(3.9));
    assert_eq!(first.metadata_json["rating_count"].as_i64(), Some(12));
    assert_eq!(first.metadata_json["rating_scale"].as_f64(), Some(5.0));
    assert_eq!(first.metadata_json["provider"].as_str(), Some("bdphile"));
    assert!(first.score.value() > candidates[1].score.value());

    assert_eq!(candidates[1].external_id, "bd/166057-notre-dame");
    assert_eq!(candidates[1].title, "Notre-Dame de Paris (Bess)");
    assert_eq!(
        candidates[1].cover_url.as_deref(),
        Some("https://static.bdphile.fr/data/cover-166057-200.jpg")
    );
}

#[test]
fn album_list_candidates_respect_limit() {
    let html = format!(
        "{}{}",
        album_card(
            "https://www.bdphile.fr/series/bd/1-a",
            "data/cover-1-200.jpg",
            "A",
            "4.0",
            "3",
        ),
        album_card(
            "https://www.bdphile.fr/series/bd/2-b",
            "data/cover-2-200.jpg",
            "B",
            "4.0",
            "3",
        ),
    );
    let doc = scraper::Html::parse_document(&html);
    let candidates = parse_album_list_candidates(&doc, "https://www.bdphile.fr", 1);
    assert_eq!(candidates.len(), 1);
    assert_eq!(candidates[0].external_id, "bd/1-a");
}

fn buzz_top_card(index: usize, href: &str, title: &str, rating: &str, votes: &str) -> String {
    format!(
        r#"<div><div class="left buzz-position"><small>#</small>{index}</div>
            <div class="left content">
                <a href="/album/bd/{index}-x"><img src="data/cover-{index}-200.jpg" /></a>
                <h2><a href="{href}">{title}</a></h2>
            </div>
            <div class="album-stats right">
                <div style="font-size: 72px;">{rating}<span>/ 5</span></div>
                <div class="stats-details text-right clear"><span class="flaticon-rate tooltip" title="{votes} votes">{votes}</span></div>
            </div></div>"#
    )
}

fn buzz_rated_card(index: usize, href: &str, title: &str, stars: usize) -> String {
    let over = r#"<img src="https://static.bdphile.fr/images/StarOver.gif" />"#.repeat(stars);
    let rest = r#"<img src="https://static.bdphile.fr/images/StarOut.gif" />"#.repeat(5 - stars);
    format!(
        r#"<div class="buzz clear">
            <div class="left buzz-position"><small>#</small>{index}</div>
            <div class="left content"><h2><a href="{href}">{title}</a></h2></div>
            <div class="rate"><img src="https://static.bdphile.fr/images/pix.gif" />{over}{rest}</div>
        </div>"#
    )
}

#[test]
fn parses_buzz_candidates_with_star_fallback() {
    let html = format!(
        r#"<body><div id="buzz">{}{}{}{}{}</div><div><h2><a href="https://www.bdphile.fr/series/bd/9-outside">Outside</a></h2></div></body>"#,
        buzz_top_card(
            1,
            "https://www.bdphile.fr/series/bd/76228-herakles",
            "Héraklès (One-shot)",
            "3.9",
            "14",
        ),
        buzz_rated_card(
            21,
            "https://www.bdphile.fr/series/bd/4155-lucky-luke",
            "Lucky Luke",
            4
        ),
        buzz_rated_card(
            36,
            "https://www.bdphile.fr/series/bd/34079-les-5-terres",
            "Les 5 Terres",
            0
        ),
        buzz_rated_card(
            37,
            "https://www.bdphile.fr/series/bd/4155-lucky-luke",
            "Lucky Luke",
            4
        ),
        buzz_top_card(2, "/series/bd/500-relative", "Relative", "4.2", "5",),
    );
    let doc = scraper::Html::parse_document(&html);
    let candidates = parse_buzz_candidates(&doc, "https://www.bdphile.fr", 10);
    assert_eq!(candidates.len(), 4);

    assert_eq!(candidates[0].external_id, "bd/76228-herakles");
    assert_eq!(candidates[0].title, "Héraklès");
    assert_eq!(
        candidates[0].cover_url.as_deref(),
        Some("https://static.bdphile.fr/data/cover-1-200.jpg")
    );
    assert_eq!(candidates[0].metadata_json["rating"].as_f64(), Some(3.9));
    assert_eq!(
        candidates[0].metadata_json["rating_count"].as_i64(),
        Some(14)
    );
    assert_eq!(
        candidates[0].metadata_json["rating_scale"].as_f64(),
        Some(5.0)
    );

    // Ranks 21–50 only have a row of stars, and no cover or votes.
    assert_eq!(candidates[1].external_id, "bd/4155-lucky-luke");
    assert_eq!(candidates[1].metadata_json["rating"].as_f64(), Some(4.0));
    assert_eq!(
        candidates[1].metadata_json["rating_count"].as_i64(),
        Some(0)
    );
    assert!(candidates[1].cover_url.is_none());

    assert_eq!(candidates[2].external_id, "bd/34079-les-5-terres");
    assert_eq!(candidates[2].metadata_json["rating"].as_f64(), Some(0.0));
    assert!(candidates[2].cover_url.is_none());

    assert_eq!(candidates[3].external_id, "bd/500-relative");
    assert_eq!(
        candidates[3].external_url.as_deref(),
        Some("https://www.bdphile.fr/series/bd/500-relative")
    );
    assert_eq!(
        candidates[3].cover_url.as_deref(),
        Some("https://static.bdphile.fr/data/cover-2-200.jpg")
    );

    let truncated = parse_buzz_candidates(&doc, "https://www.bdphile.fr", 2);
    assert_eq!(truncated.len(), 2);
}

#[tokio::test]
async fn fetch_trending_routes_each_source_and_rejects_unknown() {
    let server = MockServer::start().await;
    let best_html = album_card(
        "https://www.bdphile.fr/series/bd/1-meilleur",
        "data/cover-1-200.jpg",
        "Meilleur",
        "4.8",
        "42",
    );
    Mock::given(method("GET"))
        .and(path_regex(r"^/guide/albums-les-mieux-notes/$"))
        .respond_with(ResponseTemplate::new(200).set_body_string(best_html))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path_regex(r"^/buzz/$"))
        .respond_with(ResponseTemplate::new(200).set_body_string(format!(
            r#"<div id="buzz">{}</div>"#,
            buzz_top_card(
                1,
                "https://www.bdphile.fr/series/bd/2-buzz",
                "Buzz",
                "4.1",
                "8",
            )
        )))
        .mount(&server)
        .await;

    let best = fetch_trending_impl(&server.uri(), "bdphile_best_albums", 10)
        .await
        .unwrap();
    assert_eq!(best.len(), 1);
    assert_eq!(best[0].title, "Meilleur");

    let buzz = fetch_trending_impl(&server.uri(), "bdphile_buzz", 10)
        .await
        .unwrap();
    assert_eq!(buzz.len(), 1);
    assert_eq!(buzz[0].title, "Buzz");

    let error = fetch_trending_impl(&server.uri(), "bdphile_unknown", 10)
        .await
        .unwrap_err();
    assert!(
        error.contains("unknown BDphile discovery source"),
        "got: {error}"
    );
}
