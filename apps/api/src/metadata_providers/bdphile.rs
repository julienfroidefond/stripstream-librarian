use scraper::{Html, Selector};

use super::scoring::{self, Score};
use super::scraping::{self, absolute, text};
use super::series_metadata::parse_min_age_label;
use super::{
    BookCandidate, MatchingPolicy, MetadataProvider, ProviderConfig, ProviderError, SeriesCandidate,
};

const BASE_URL: &str = "https://www.bdphile.fr";

/// Origin serving BDphile cover thumbnails (`data/cover-…` paths).
const COVER_BASE: &str = "https://static.bdphile.fr/";

pub struct BdphileProvider;

#[async_trait::async_trait]
impl MetadataProvider for BdphileProvider {
    fn name(&self) -> &str {
        "bdphile"
    }
    fn matching_policy(&self) -> MatchingPolicy {
        MatchingPolicy::HtmlScraper
    }
    async fn search_series(
        &self,
        query: &str,
        _config: &ProviderConfig,
    ) -> Result<Vec<SeriesCandidate>, ProviderError> {
        search_series_impl(query, BASE_URL)
            .await
            .map_err(ProviderError::from)
    }
    async fn get_series(
        &self,
        external_id: &str,
        _config: &ProviderConfig,
    ) -> Result<SeriesCandidate, ProviderError> {
        get_series_impl(external_id, BASE_URL)
            .await
            .map_err(ProviderError::from)
    }
    async fn get_series_books(
        &self,
        external_id: &str,
        _config: &ProviderConfig,
    ) -> Result<Vec<BookCandidate>, ProviderError> {
        get_series_books_impl(external_id, BASE_URL)
            .await
            .map_err(ProviderError::from)
    }
}

fn title_slug(href: &str) -> Option<String> {
    let u = reqwest::Url::parse(href).ok()?;
    u.path().strip_prefix("/series/").map(str::to_string)
}

fn clean_title(value: &str) -> String {
    let trimmed = value.trim();
    match trimmed.rfind(" (") {
        Some(open) if trimmed.ends_with(')') => trimmed[..open].trim().to_string(),
        _ => trimmed.to_string(),
    }
}

/// Discovery list titles mark one-shots with a trailing ` (One-shot)`. Strip
/// only that marker: other parentheticals (`(Bess)`, `(Calmann-Lévy)`, …) are
/// part of the series title and must stay.
fn strip_oneshot_suffix(value: &str) -> String {
    let trimmed = value.trim();
    trimmed
        .strip_suffix(" (One-shot)")
        .map(|title| title.trim_end().to_string())
        .unwrap_or_else(|| trimmed.to_string())
}

#[derive(Debug, serde::Deserialize)]
struct SearchHit {
    url: String,
    text: String,
}

#[derive(Debug, serde::Deserialize)]
struct SearchResponse {
    #[serde(default)]
    series: Vec<SearchHit>,
    #[serde(default)]
    bests: Vec<SearchHit>,
}
/// Fetch the JSON autocomplete payload for `query`.
async fn fetch_search(
    c: &reqwest::Client,
    base: &str,
    query: &str,
) -> Result<SearchResponse, String> {
    let mut url =
        reqwest::Url::parse(&format!("{base}/search/ajax/")).map_err(|e| e.to_string())?;
    url.query_pairs_mut().append_pair("q", query);
    let response = c
        .get(url)
        .header("X-Requested-With", "XMLHttpRequest")
        .header("Accept", "application/json, text/javascript, */*; q=0.01")
        .send()
        .await
        .map_err(|e| format!("BDphile search failed: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("BDphile returned {}", response.status()));
    }
    response
        .json()
        .await
        .map_err(|e| format!("failed to decode BDphile search: {e}"))
}

/// Parse a search payload into scored, deduplicated candidates.
fn candidates_from_payload(payload: SearchResponse, query: &str, cap: f32) -> Vec<SeriesCandidate> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for hit in payload.bests.into_iter().chain(payload.series) {
        let Some(id) = title_slug(&hit.url) else {
            continue;
        };
        if id.is_empty() || !seen.insert(id.clone()) {
            continue;
        }
        let title = clean_title(&hit.text);
        if title.is_empty() {
            continue;
        }
        out.push(SeriesCandidate {
            external_id: id,
            title: title.clone(),
            authors: vec![],
            description: None,
            publishers: vec![],
            start_year: None,
            total_volumes: None,
            cover_url: None,
            external_url: Some(hit.url.clone()),
            score: Score::of_titles(&title, query, cap),
            metadata_json: serde_json::json!({"provider": "bdphile"}),
        });
    }
    scoring::sort_best_first(&mut out);
    out.truncate(20);
    out
}

async fn search_series_impl(query: &str, base: &str) -> Result<Vec<SeriesCandidate>, String> {
    if query.trim().is_empty() {
        return Ok(Vec::new());
    }

    let c = scraping::shared_client(20, "BDphile")?;
    // BDphile's HTML search page errors out for anonymous clients. The
    // canonical search is the JSON autocomplete endpoint, which requires the
    // XHR marker to answer with JSON instead of a PHP notice.
    //
    // Like BDTheque it only answers when every query word exists in a title, so
    // retry the local name with the article moved or the subtitle dropped.
    let mut out = Vec::new();
    for variant in scraping::query_variants(query) {
        let payload = fetch_search(&c, base, &variant.query).await?;
        out = candidates_from_payload(payload, &variant.query, variant.cap);
        if !out.is_empty() {
            break;
        }
    }
    enrich_series_details(base, &mut out).await;
    Ok(out)
}

/// BDphile's search endpoint returns no artwork or series fields, so fetch the
/// series page for the best candidates to fill them in (cover included).
async fn enrich_series_details(base: &str, candidates: &mut [SeriesCandidate]) {
    let details = scraping::fetch_candidate_details(base, candidates, |external_id, base| {
        Box::pin(async move { get_series_impl(&external_id, &base).await.ok() })
    })
    .await;
    for (candidate, detail) in candidates.iter_mut().zip(details) {
        let Some(detail) = detail else { continue };
        candidate.title = detail.title;
        candidate.authors = detail.authors;
        candidate.description = detail.description;
        candidate.publishers = detail.publishers;
        candidate.start_year = detail.start_year;
        candidate.total_volumes = detail.total_volumes;
        candidate.cover_url = detail.cover_url;
        candidate.external_url = detail.external_url;
        candidate.metadata_json = detail.metadata_json;
    }
}

/// The series cover is only present in an inline `<style>` rule for
/// `.background-series`, pointing at the representative album cover.
fn series_cover_url(doc: &Html) -> Option<String> {
    let styles = Selector::parse("style").ok()?;
    for style in doc.select(&styles) {
        let css = text(style);
        let Some(pos) = css.find("background-series") else {
            continue;
        };
        let rest = &css[pos..];
        let Some(start) = rest.find("url(\"") else {
            continue;
        };
        let after = &rest[start + 5..];
        let end = after.find('"')?;
        return Some(after[..end].to_string());
    }
    None
}

/// Series page definition lists use icon-only `<dt>` elements: the label is the
/// `title` attribute of a nested tooltip span. Returns the `<dd>` sibling.
fn dd_after_tooltip<'a>(doc: &'a Html, tooltip: &str) -> Option<scraper::ElementRef<'a>> {
    let dt_sel = Selector::parse("dt").ok()?;
    let span_sel = Selector::parse("span[title]").ok()?;
    for dt in doc.select(&dt_sel) {
        let matches = dt.select(&span_sel).any(|span| {
            span.value()
                .attr("title")
                .map(|t| t.eq_ignore_ascii_case(tooltip))
                .unwrap_or(false)
        });
        if !matches {
            continue;
        }
        let mut node = dt.next_sibling();
        while let Some(current) = node {
            if let Some(el) = scraper::ElementRef::wrap(current) {
                match el.value().name() {
                    "dd" => return Some(el),
                    "dt" => break,
                    _ => {}
                }
            }
            node = current.next_sibling();
        }
    }
    None
}

/// BDphile lists every contributor with their roles in parentheses, including
/// colorists, letterers and studios. Keep only scénario/dessin credits so the
/// series authors stay meaningful.
fn dd_authors(dd: scraper::ElementRef<'_>) -> Vec<String> {
    let div_sel = Selector::parse("div").unwrap();
    let a_sel = Selector::parse("a[href*='/author/view/']").unwrap();
    let role_re = regex::Regex::new(r"(?i)sc[ée]nario|dessin").unwrap();
    let mut all: Vec<String> = Vec::new();
    let mut filtered: Vec<String> = Vec::new();
    for div in dd.select(&div_sel) {
        let role = text(div);
        for a in div.select(&a_sel) {
            let name = text(a);
            if name.is_empty() {
                continue;
            }
            if !all.contains(&name) {
                all.push(name.clone());
            }
            if role_re.is_match(&role) && !filtered.contains(&name) {
                filtered.push(name);
            }
        }
    }
    if filtered.is_empty() {
        all
    } else {
        filtered
    }
}

fn field(doc: &Html, name: &str) -> Option<String> {
    let dts = Selector::parse("dt").ok()?;
    for dt in doc.select(&dts) {
        if !text(dt).eq_ignore_ascii_case(name) {
            continue;
        }
        let mut node = dt.next_sibling();
        while let Some(current) = node {
            if let Some(el) = scraper::ElementRef::wrap(current) {
                if el.value().name() == "dd" {
                    let value = text(el);
                    if !value.is_empty() {
                        return Some(value);
                    }
                } else {
                    break;
                }
            }
            node = current.next_sibling();
        }
    }
    None
}

/// Parse a "3.7 / 5" style rating, returning the numerator only when the
/// denominator is a positive number.
fn parse_rating_over_five(value: &str) -> Option<f64> {
    let compact = value.replace(' ', "");
    let (num, denom) = compact.split_once('/')?;
    let num: f64 = num.replace(',', ".").parse().ok()?;
    let denom: f64 = denom.trim().parse().ok()?;
    (num > 0.0 && denom > 0.0).then_some(num)
}

/// BDphile only rates albums, not the series itself. Aggregate the per-album
/// ratings shown in the compact album blocks into a series-level rating: a
/// weighted average (by vote count) on the site's 5-star scale.
/// Returns `(rating, rating_count)`.
fn parse_album_ratings(doc: &Html) -> Option<(f64, i64)> {
    let block_sel = Selector::parse(".albumBlocCompact").ok()?;
    let rating_sel = Selector::parse(".album-stats div").ok()?;
    let votes_sel = Selector::parse(".stats-details .flaticon-rate").ok()?;
    let mut weighted = 0.0;
    let mut votes_total = 0i64;
    for block in doc.select(&block_sel) {
        let rating = block
            .select(&rating_sel)
            .find_map(|div| parse_rating_over_five(&text(div)));
        let votes = block
            .select(&votes_sel)
            .next()
            .map(text)
            .and_then(|t| t.split_whitespace().next().and_then(|v| v.parse().ok()))
            .unwrap_or(0);
        if let (Some(rating), true) = (rating, votes > 0) {
            weighted += rating * votes as f64;
            votes_total += votes;
        }
    }
    (votes_total > 0).then_some((weighted / votes_total as f64, votes_total))
}

async fn get_series_impl(external_id: &str, base: &str) -> Result<SeriesCandidate, String> {
    let c = scraping::shared_client(20, "BDphile")?;
    let path = external_id.trim_start_matches('/');
    let url = format!("{base}/series/{path}");
    let body = scraping::get_html(&c, &url, "BDphile").await?;
    let doc = Html::parse_document(&body);
    let title = doc
        .select(&Selector::parse("h1").unwrap())
        .next()
        .map(text)
        .ok_or("BDphile series title missing")?;
    let description = Selector::parse("meta[name='description']")
        .ok()
        .and_then(|s| doc.select(&s).next())
        .and_then(|e| e.value().attr("content"))
        .map(str::to_string)
        .or_else(|| {
            Selector::parse(".synopsis")
                .ok()
                .and_then(|s| doc.select(&s).next())
                .map(text)
        });
    let cover_url = series_cover_url(&doc).map(|v| absolute(base, &v));

    let authors = dd_after_tooltip(&doc, "Auteurs")
        .map(|dd| dd_authors(dd))
        .unwrap_or_default();
    let publishers = dd_after_tooltip(&doc, "Éditeurs")
        .map(|dd| {
            dd.select(&Selector::parse("a[href*='/publisher/view/']").unwrap())
                .map(text)
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let publication = dd_after_tooltip(&doc, "Publication")
        .map(|dd| text(dd))
        .unwrap_or_else(|| doc.root_element().text().collect::<Vec<_>>().join(" "));

    let status = regex::Regex::new(r"(?i)(En cours|Terminé|Abandonné|Annulé|Suspendu|NC)")
        .ok()
        .and_then(|re| re.captures(&publication).map(|c| c[1].to_string()));
    let total_volumes = regex::Regex::new(r"(?i)(\d+)\s+tomes?")
        .ok()
        .and_then(|re| re.captures(&publication))
        .and_then(|c| c[1].parse().ok());
    let start_year = publication
        .split("De ")
        .nth(1)
        .and_then(|v| v.split_whitespace().next())
        .and_then(|v| {
            let digits: String = v.chars().filter(char::is_ascii_digit).collect();
            (digits.len() == 4).then(|| digits.parse().ok()).flatten()
        });
    let rating = parse_album_ratings(&doc);
    let min_age = dd_after_tooltip(&doc, "Public")
        .map(text)
        .and_then(|value| parse_min_age_label(&value));

    Ok(SeriesCandidate {
        external_id: path.to_string(),
        title,
        authors: authors.clone(),
        description: description.clone(),
        publishers: publishers.clone(),
        start_year,
        total_volumes,
        cover_url: cover_url.clone(),
        external_url: Some(url),
        score: Score::exact(),
        metadata_json: serde_json::json!({
            "description": description,
            "authors": authors,
            "publishers": publishers,
            "start_year": start_year,
            "total_volumes": total_volumes,
            "min_age": min_age,
            "status": status,
            "cover_url": cover_url,
            "rating": rating.map(|(r, _)| r),
            "rating_count": rating.map(|(_, c)| c),
            "rating_scale": rating.map(|_| 5.0_f64),
        }),
    })
}

async fn get_series_books_impl(
    external_id: &str,
    base: &str,
) -> Result<Vec<BookCandidate>, String> {
    let c = scraping::shared_client(20, "BDphile")?;
    let path = external_id.trim_start_matches('/');
    let url = format!("{base}/series/{path}");
    let body = scraping::get_html(&c, &url, "BDphile").await?;
    let rows: Vec<(Vec<String>, String, String)> = {
        let doc = Html::parse_document(&body);
        let row_sel = Selector::parse("#detail_view tbody tr").unwrap();
        let cell_sel = Selector::parse("td").unwrap();
        let link_sel = Selector::parse("a[href*='/album/']").unwrap();
        doc.select(&row_sel)
            .filter_map(|row| {
                let cells = row.select(&cell_sel).map(text).collect();
                let link = row.select(&link_sel).next()?;
                Some((cells, link.value().attr("href")?.to_string(), text(link)))
            })
            .collect()
    };
    let mut books = Vec::new();
    for (cells, href, title) in rows {
        let volume_number = cells.first().and_then(|v| v.parse().ok());
        let publisher = cells.get(2).cloned().unwrap_or_default();
        let publish_date = cells.get(3).cloned();
        let album_url = absolute(base, &href);
        let external_book_id = album_external_id(&album_url).unwrap_or_else(|| album_url.clone());
        // One broken album page must not lose the whole series: keep the row
        // data from the series table and carry on.
        let detail = match fetch_album(&c, &album_url).await {
            Ok(detail) => detail,
            Err(e) => {
                tracing::warn!(
                    "[BDPHILE] album page {album_url} failed, using series row only: {e}"
                );
                std::collections::HashMap::new()
            }
        };
        let isbn = detail.get("isbn").cloned();
        let cover_url = detail.get("cover_url").cloned();
        let authors = detail
            .get("authors")
            .map(|s| {
                s.split("\n")
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        let page_count = detail.get("page_count").and_then(|v| v.parse().ok());
        let summary = detail.get("summary").cloned();
        let date = detail.get("publish_date").cloned().or(publish_date);
        books.push(BookCandidate { external_book_id, title, volume_number, authors, isbn, summary, cover_url, page_count, language: Some("fr".into()), publish_date: date, metadata_json: serde_json::json!({"provider": "bdphile", "publisher": publisher, "source_url": album_url, "oneshot": volume_number.is_none()}) });
    }
    Ok(books)
}

/// Extract a stable album identifier from a BDphile album URL, e.g.
/// "https://www.bdphile.fr/album/bd/138208-les-geants-1-erin" → "bd/138208-les-geants-1-erin".
fn album_external_id(url: &str) -> Option<String> {
    let parsed = reqwest::Url::parse(url).ok()?;
    let path = parsed.path().trim_matches('/');
    path.strip_prefix("album/").map(str::to_string)
}

async fn fetch_album(
    c: &reqwest::Client,
    url: &str,
) -> Result<std::collections::HashMap<String, String>, String> {
    let body = scraping::get_html(c, url, "BDphile").await?;
    let doc = Html::parse_document(&body);
    let mut out = std::collections::HashMap::new();
    if let Some(v) = Selector::parse("meta[name='description']")
        .ok()
        .and_then(|s| doc.select(&s).next())
        .and_then(|e| e.value().attr("content"))
    {
        out.insert("summary".into(), v.to_string());
    }
    if let Some(v) = Selector::parse("meta[property='og:image']")
        .ok()
        .and_then(|s| doc.select(&s).next())
        .and_then(|e| e.value().attr("content"))
    {
        out.insert("cover_url".into(), v.to_string());
    }
    if let Some(v) = field(&doc, "EAN") {
        out.insert("isbn".into(), v);
    }
    if let Some(v) = field(&doc, "Date de publication") {
        out.insert("publish_date".into(), v);
    }
    if let Some(v) = field(&doc, "Format") {
        out.insert(
            "page_count".into(),
            v.split_whitespace()
                .find(|x| x.parse::<i32>().is_ok())
                .unwrap_or("")
                .into(),
        );
    }
    let authors = ["Scénario", "Dessin", "Couleurs", "Couverture"]
        .iter()
        .filter_map(|n| field(&doc, n))
        .collect::<Vec<_>>()
        .join("\n");
    if !authors.is_empty() {
        out.insert("authors".into(), authors);
    }
    Ok(out)
}

// ─── Discovery lists ────────────────────────────────────────────────────────

/// Fetch a BDphile discovery ranking list (`bdphile_best_albums`,
/// `bdphile_popular_albums`, `bdphile_buzz`) as discovery candidates.
pub async fn fetch_trending(source: &str, limit: usize) -> Result<Vec<SeriesCandidate>, String> {
    fetch_trending_impl(BASE_URL, source, limit).await
}

async fn fetch_trending_impl(
    base: &str,
    source: &str,
    limit: usize,
) -> Result<Vec<SeriesCandidate>, String> {
    let path = match source {
        "bdphile_best_albums" => "/guide/albums-les-mieux-notes/",
        "bdphile_popular_albums" => "/guide/albums-populaires-du-moment/",
        "bdphile_buzz" => "/buzz/",
        _ => return Err(format!("unknown BDphile discovery source: {source}")),
    };
    let client = scraping::shared_client(20, "BDphile")?;
    let url = format!("{}{}", base.trim_end_matches('/'), path);
    let body = scraping::get_html(&client, &url, "BDphile").await?;
    let doc = Html::parse_document(&body);
    Ok(if source == "bdphile_buzz" {
        parse_buzz_candidates(&doc, base, limit)
    } else {
        parse_album_list_candidates(&doc, base, limit)
    })
}

fn discovery_candidate(
    rank: usize,
    external_id: String,
    title: String,
    cover_url: Option<String>,
    external_url: Option<String>,
    rating: Option<f64>,
    rating_count: i64,
) -> SeriesCandidate {
    SeriesCandidate {
        external_id,
        title,
        authors: vec![],
        description: None,
        publishers: vec![],
        start_year: None,
        total_volumes: None,
        cover_url: cover_url.clone(),
        external_url,
        score: Score::ranked(rank, 0.01),
        metadata_json: serde_json::json!({
            "provider": "bdphile",
            "cover_url": cover_url,
            "rating": rating,
            "rating_scale": 5.0_f64,
            "rating_count": rating_count,
        }),
    }
}

/// Parse the album ranking pages (`/guide/albums-…`): one compact block per
/// album, grouped into series by first appearance.
fn parse_album_list_candidates(doc: &Html, base: &str, limit: usize) -> Vec<SeriesCandidate> {
    let card_sel = Selector::parse("div.albumBlocCompact").unwrap();
    let cover_sel = Selector::parse("a.xs-square-cover img[src]").unwrap();
    let series_sel = Selector::parse("h3.h-series a[href*='/series/']").unwrap();
    let rating_sel = Selector::parse(".album-stats div").unwrap();
    let votes_sel = Selector::parse(".stats-details .flaticon-rate").unwrap();

    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for card in doc.select(&card_sel) {
        if out.len() >= limit {
            break;
        }
        let Some(link) = card.select(&series_sel).next() else {
            continue;
        };
        let Some(href) = link.value().attr("href") else {
            continue;
        };
        let external_url = absolute(base, href);
        let Some(external_id) = title_slug(&external_url) else {
            continue;
        };
        if external_id.is_empty() || !seen.insert(external_id.clone()) {
            continue;
        }
        let title = strip_oneshot_suffix(&text(link));
        if title.is_empty() {
            continue;
        }
        let cover_url = card
            .select(&cover_sel)
            .next()
            .and_then(|img| img.value().attr("src"))
            .map(str::trim)
            .filter(|src| !src.is_empty())
            .map(|src| absolute(COVER_BASE, src));
        let rating = card
            .select(&rating_sel)
            .find_map(|div| parse_rating_over_five(&text(div)));
        let rating_count = card
            .select(&votes_sel)
            .next()
            .map(text)
            .and_then(|value| value.split_whitespace().next()?.parse().ok())
            .unwrap_or(0);
        out.push(discovery_candidate(
            out.len(),
            external_id,
            title,
            cover_url,
            Some(external_url),
            rating,
            rating_count,
        ));
    }
    out
}

/// Parse `/buzz/`. Ranks 1–20 carry a cover, a `/ 5` rating and a vote count;
/// ranks 21–50 only show a row of `StarOver.gif` stars (no cover, no votes).
fn parse_buzz_candidates(doc: &Html, base: &str, limit: usize) -> Vec<SeriesCandidate> {
    let card_sel = Selector::parse("#buzz > div").unwrap();
    let series_sel = Selector::parse("h2 a[href*='/series/']").unwrap();
    let cover_sel = Selector::parse("a[href*='/album/'] img[src*='cover-']").unwrap();
    let rating_sel = Selector::parse(".album-stats div").unwrap();
    let votes_sel = Selector::parse(".stats-details .flaticon-rate").unwrap();
    let rate_sel = Selector::parse(".rate").unwrap();
    let star_sel = Selector::parse("img[src*='StarOver.gif']").unwrap();

    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for card in doc.select(&card_sel) {
        if out.len() >= limit {
            break;
        }
        let Some(link) = card.select(&series_sel).next() else {
            continue;
        };
        let Some(href) = link.value().attr("href") else {
            continue;
        };
        let external_url = absolute(base, href);
        let Some(external_id) = title_slug(&external_url) else {
            continue;
        };
        if external_id.is_empty() || !seen.insert(external_id.clone()) {
            continue;
        }
        let title = strip_oneshot_suffix(&text(link));
        if title.is_empty() {
            continue;
        }
        let (rating, rating_count, cover_url) = if let Some(rate) = card.select(&rate_sel).next() {
            let stars = rate.select(&star_sel).count() as f64;
            (Some(stars), 0, None)
        } else {
            let rating = card
                .select(&rating_sel)
                .find_map(|div| parse_rating_over_five(&text(div)));
            let rating_count = card
                .select(&votes_sel)
                .next()
                .map(text)
                .and_then(|value| value.split_whitespace().next()?.parse().ok())
                .unwrap_or(0);
            let cover_url = card
                .select(&cover_sel)
                .next()
                .and_then(|img| img.value().attr("src"))
                .map(str::trim)
                .filter(|src| !src.is_empty())
                .map(|src| absolute(COVER_BASE, src));
            (rating, rating_count, cover_url)
        };
        out.push(discovery_candidate(
            out.len(),
            external_id,
            title,
            cover_url,
            Some(external_url),
            rating,
            rating_count,
        ));
    }
    out
}

#[cfg(test)]
#[path = "tests/bdphile.rs"]
mod tests;
