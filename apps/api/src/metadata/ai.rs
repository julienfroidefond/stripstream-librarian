//! AI suggestions for the metadata gaps of series and books.
//!
//! The AI is only asked for the fields that are empty, and only those survive
//! in the answer: a value already stored is never put in question. Nothing is
//! saved here; the backoffice writes what the user accepts. ISBN, cover and
//! public rating are never asked for: a model can only make them up.

use std::collections::{HashMap, HashSet};

use axum::{extract::State, Json};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{postgres::PgRow, PgPool, Row};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    ai::{suggestion_items, ProviderConfig, SuggestionLanguage},
    error::ApiError,
    state::AppState,
};

const MAX_ITEMS: usize = 10;
const MAX_TEXT_CHARS: usize = 4_000;
const MAX_NAMES: usize = 10;
const SERIES_STATUSES: [&str; 5] = ["ongoing", "ended", "hiatus", "cancelled", "upcoming"];

const SYSTEM_PROMPT: &str =
    "You are a comics and manga librarian. Follow the requested JSON schema exactly.";

const SERIES_PROMPT: &str = "Complete the catalogue entries of these comic or manga series. For each one, `missing` lists the only fields to fill in.\n\nUse the known metadata to identify the series, then reliable general knowledge. These values are read as facts: use null for any field you are not sure of, and omit a series you cannot identify. Never guess a year, a name or a number.\n\nFields:\n- description: 2 to 4 sentences in {{language}} presenting the story without spoilers\n- genres: 1 to 3 values taken only from this list, exact spelling: {{genres}}\n- authors: writers and artists, \"First Last\"\n- publishers: publisher of the edition known by this title\n- start_year: year of first publication\n- min_age: 0 (all ages), 6, 12, 16 or 18, from violence, sex and mature themes\n- status: ongoing, ended, hiatus or cancelled\n- total_volumes: number of volumes published in that edition\n\nReturn only JSON in the form {\"suggestions\":[{\"id\":\"uuid\",\"<missing field>\":value}]}.\n\nSeries: {{items}}";

const BOOKS_PROMPT: &str = "Complete the catalogue entries of these comic or manga books. For each one, `missing` lists the only fields to fill in.\n\nUse the known metadata to identify the book, then reliable general knowledge. These values are read as facts: use null for any field you are not sure of, and omit a book you cannot identify. Never guess a date, a name or a number.\n\nFields:\n- summary: 2 to 4 sentences in {{language}} presenting this volume without spoilers; null if you only know the series\n- authors: writers and artists, \"First Last\"\n- publish_date: YYYY-MM-DD, YYYY-MM or YYYY, for this edition\n- language: ISO 639-1 code of the edition, deduced from its title\n- volume: volume number, when the title states it\n\nReturn only JSON in the form {\"suggestions\":[{\"id\":\"uuid\",\"<missing field>\":value}]}.\n\nBooks: {{items}}";

#[derive(Debug, Deserialize, ToSchema)]
pub struct SuggestMetadataRequest {
    /// 1 to 10 series, or books, depending on the endpoint.
    #[schema(value_type = Vec<String>)]
    pub ids: Vec<Uuid>,
    /// Language of the descriptions and summaries (default: French).
    #[serde(default)]
    pub language: SuggestionLanguage,
}

/// Values proposed for the empty fields of a series; absent when unknown.
#[derive(Debug, Default, Serialize, PartialEq, Eq, ToSchema)]
pub struct SeriesMetadataSuggestion {
    #[schema(value_type = String)]
    pub id: Uuid,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub genres: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub authors: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub publishers: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub start_year: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_age: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_volumes: Option<i32>,
}

/// Values proposed for the empty fields of a book; absent when unknown.
#[derive(Debug, Default, Serialize, PartialEq, Eq, ToSchema)]
pub struct BookMetadataSuggestion {
    #[schema(value_type = String)]
    pub id: Uuid,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub authors: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub publish_date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub volume: Option<i32>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SuggestSeriesMetadataResponse {
    pub suggestions: Vec<SeriesMetadataSuggestion>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SuggestBookMetadataResponse {
    pub suggestions: Vec<BookMetadataSuggestion>,
}

/// One item sent to the AI: what is known, and the empty fields to fill in.
struct Incomplete {
    missing: Vec<&'static str>,
    known: Value,
    /// Genres already stored: they set the floor of a suggested age.
    genres: Vec<String>,
}

/// Suggest values for the empty fields of up to 10 series. Nothing is saved.
#[utoipa::path(
    post,
    path = "/metadata/ai-suggest/series",
    tag = "metadata",
    request_body = SuggestMetadataRequest,
    responses(
        (status = 200, body = SuggestSeriesMetadataResponse),
        (status = 400, description = "No id, too many ids, or the AI provider refused"),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden - Admin scope required"),
        (status = 422, description = "AI suggestions are disabled or not configured"),
    ),
    security(("Bearer" = []))
)]
pub async fn suggest_series_metadata(
    State(state): State<AppState>,
    Json(body): Json<SuggestMetadataRequest>,
) -> Result<Json<SuggestSeriesMetadataResponse>, ApiError> {
    let config = checked_config(&state.pool, &body).await?;
    let rows = sqlx::query(
        "SELECT id, name, description, genres, authors, publishers, start_year, min_age, \
                NULLIF(status, '') AS status, total_volumes \
         FROM series WHERE id = ANY($1) ORDER BY name, id",
    )
    .bind(&body.ids)
    .fetch_all(&state.pool)
    .await?;
    let items = incomplete_items(&rows, incomplete_series);
    if items.is_empty() {
        return Ok(Json(SuggestSeriesMetadataResponse {
            suggestions: Vec::new(),
        }));
    }
    let known_genres: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT genre FROM (SELECT unnest(genres) AS genre FROM series) g \
         WHERE btrim(genre) <> '' ORDER BY genre",
    )
    .fetch_all(&state.pool)
    .await?;

    let template = SERIES_PROMPT.replace("{{genres}}", &json!(known_genres).to_string());
    let answer = ask(&config, &template, body.language, &items).await?;
    Ok(Json(SuggestSeriesMetadataResponse {
        suggestions: matched(&answer, items, |id, item, values| {
            series_suggestion(id, item, values, &known_genres)
        }),
    }))
}

/// Suggest values for the empty fields of up to 10 books. Nothing is saved.
#[utoipa::path(
    post,
    path = "/metadata/ai-suggest/books",
    tag = "metadata",
    request_body = SuggestMetadataRequest,
    responses(
        (status = 200, body = SuggestBookMetadataResponse),
        (status = 400, description = "No id, too many ids, or the AI provider refused"),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden - Admin scope required"),
        (status = 422, description = "AI suggestions are disabled or not configured"),
    ),
    security(("Bearer" = []))
)]
pub async fn suggest_book_metadata(
    State(state): State<AppState>,
    Json(body): Json<SuggestMetadataRequest>,
) -> Result<Json<SuggestBookMetadataResponse>, ApiError> {
    let config = checked_config(&state.pool, &body).await?;
    let rows = sqlx::query(
        "SELECT b.id, b.title, NULLIF(b.summary, '') AS summary, b.volume, \
                NULLIF(b.publish_date, '') AS publish_date, NULLIF(b.language, '') AS language, \
                COALESCE(NULLIF(b.authors, '{}'), \
                         array_remove(ARRAY[NULLIF(b.author, '')], NULL)) AS authors, \
                s.name AS series_name, s.authors AS series_authors, \
                s.publishers AS series_publishers, s.start_year AS series_start_year \
         FROM books b LEFT JOIN series s ON s.id = b.series_id \
         WHERE b.id = ANY($1) ORDER BY b.title, b.id",
    )
    .bind(&body.ids)
    .fetch_all(&state.pool)
    .await?;
    let items = incomplete_items(&rows, incomplete_book);
    if items.is_empty() {
        return Ok(Json(SuggestBookMetadataResponse {
            suggestions: Vec::new(),
        }));
    }
    let answer = ask(&config, BOOKS_PROMPT, body.language, &items).await?;
    Ok(Json(SuggestBookMetadataResponse {
        suggestions: matched(&answer, items, book_suggestion),
    }))
}

async fn checked_config(
    pool: &PgPool,
    body: &SuggestMetadataRequest,
) -> Result<ProviderConfig, ApiError> {
    if body.ids.is_empty() || body.ids.len() > MAX_ITEMS {
        return Err(ApiError::bad_request(format!(
            "between 1 and {MAX_ITEMS} ids are required"
        )));
    }
    let setting = crate::ai::load_settings(pool).await?;
    crate::ai::provider_config(
        &setting,
        "enabled",
        "AI tagging is disabled",
        "AI tagging is not configured",
    )
}

/// Items with at least one field the AI can help with.
fn incomplete_items(rows: &[PgRow], read: fn(&PgRow) -> Incomplete) -> Vec<(Uuid, Incomplete)> {
    rows.iter()
        .map(|row| (row.get("id"), read(row)))
        .filter(|(_, item)| !item.missing.is_empty())
        .collect()
}

/// Names of the `fields` that carry no value.
fn missing_fields(known: &Value, fields: &[&'static str]) -> Vec<&'static str> {
    fields
        .iter()
        .copied()
        .filter(|field| match &known[*field] {
            Value::Null => true,
            Value::String(text) => text.is_empty(),
            Value::Array(values) => values.is_empty(),
            _ => false,
        })
        .collect()
}

fn incomplete_series(row: &PgRow) -> Incomplete {
    let genres: Vec<String> = row.get("genres");
    let known = json!({
        "name": row.get::<String, _>("name"),
        "description": row.get::<Option<String>, _>("description"),
        "genres": genres,
        "authors": row.get::<Vec<String>, _>("authors"),
        "publishers": row.get::<Vec<String>, _>("publishers"),
        "start_year": row.get::<Option<i32>, _>("start_year"),
        "min_age": row.get::<Option<i32>, _>("min_age"),
        "status": row.get::<Option<String>, _>("status"),
        "total_volumes": row.get::<Option<i32>, _>("total_volumes"),
    });
    let fields = [
        "description",
        "genres",
        "authors",
        "publishers",
        "start_year",
        "min_age",
        "status",
        "total_volumes",
    ];
    Incomplete {
        missing: missing_fields(&known, &fields),
        known,
        genres,
    }
}

fn incomplete_book(row: &PgRow) -> Incomplete {
    let known = json!({
        "title": row.get::<String, _>("title"),
        "series": row.get::<Option<String>, _>("series_name"),
        "series_authors": row.get::<Option<Vec<String>>, _>("series_authors"),
        "series_publishers": row.get::<Option<Vec<String>>, _>("series_publishers"),
        "series_start_year": row.get::<Option<i32>, _>("series_start_year"),
        "summary": row.get::<Option<String>, _>("summary"),
        "authors": row.get::<Vec<String>, _>("authors"),
        "publish_date": row.get::<Option<String>, _>("publish_date"),
        "language": row.get::<Option<String>, _>("language"),
        "volume": row.get::<Option<i32>, _>("volume"),
    });
    let fields = ["summary", "authors", "publish_date", "language", "volume"];
    Incomplete {
        missing: missing_fields(&known, &fields),
        known,
        genres: Vec::new(),
    }
}

async fn ask(
    config: &ProviderConfig,
    template: &str,
    language: SuggestionLanguage,
    items: &[(Uuid, Incomplete)],
) -> Result<Value, ApiError> {
    let input: Vec<Value> = items
        .iter()
        .map(|(id, item)| json!({ "id": id, "missing": item.missing, "known": item.known }))
        .collect();
    let prompt = template
        .replace("{{language}}", language.name())
        // Last: a description containing a placeholder must stay as written.
        .replace("{{items}}", &Value::from(input).to_string());
    crate::ai::complete_json(config, SYSTEM_PROMPT, &prompt).await
}

/// Pair each answer with the item it was asked for, once; reduce its values to
/// the missing fields, then let `build` validate them.
fn matched<T>(
    answer: &Value,
    items: Vec<(Uuid, Incomplete)>,
    build: impl Fn(Uuid, &Incomplete, &Value) -> Option<T>,
) -> Vec<T> {
    let mut items: HashMap<Uuid, Incomplete> = items.into_iter().collect();
    suggestion_items(answer)
        .iter()
        .filter_map(|entry| {
            let id = entry.get("id")?.as_str()?.parse().ok()?;
            let item = items.remove(&id)?;
            let values = entry
                .as_object()?
                .iter()
                .filter(|(field, _)| item.missing.contains(&field.as_str()))
                .map(|(field, value)| (field.clone(), value.clone()))
                .collect();
            build(id, &item, &Value::Object(values))
        })
        .collect()
}

fn series_suggestion(
    id: Uuid,
    item: &Incomplete,
    values: &Value,
    known_genres: &[String],
) -> Option<SeriesMetadataSuggestion> {
    let genres: Vec<String> = names(&values["genres"])
        .iter()
        .filter_map(|genre| {
            known_genres
                .iter()
                .find(|known| known.to_lowercase() == genre.to_lowercase())
                .cloned()
        })
        .collect();
    let carried = if genres.is_empty() {
        &item.genres
    } else {
        &genres
    };
    let suggestion = SeriesMetadataSuggestion {
        id,
        description: text(&values["description"]),
        start_year: integer(&values["start_year"], 1800, 2100),
        // Only raises a proposed age: the floor alone is not an AI suggestion.
        min_age: integer(&values["min_age"], 0, 100)
            .and_then(|age| stripstream_core::min_age::enforce(carried, Some(age))),
        status: text(&values["status"])
            .map(|status| status.to_lowercase())
            .filter(|status| SERIES_STATUSES.contains(&status.as_str())),
        total_volumes: integer(&values["total_volumes"], 1, 2_000),
        authors: names(&values["authors"]),
        publishers: names(&values["publishers"]),
        genres,
    };
    let empty = SeriesMetadataSuggestion {
        id,
        ..Default::default()
    };
    (suggestion != empty).then_some(suggestion)
}

fn book_suggestion(id: Uuid, _: &Incomplete, values: &Value) -> Option<BookMetadataSuggestion> {
    let suggestion = BookMetadataSuggestion {
        id,
        summary: text(&values["summary"]),
        authors: names(&values["authors"]),
        publish_date: text(&values["publish_date"]).filter(|date| is_partial_date(date)),
        language: text(&values["language"])
            .map(|code| code.to_lowercase())
            .filter(|code| {
                (2..=3).contains(&code.len()) && code.chars().all(|c| c.is_ascii_lowercase())
            }),
        volume: integer(&values["volume"], 0, 10_000),
    };
    let empty = BookMetadataSuggestion {
        id,
        ..Default::default()
    };
    (suggestion != empty).then_some(suggestion)
}

fn text(value: &Value) -> Option<String> {
    value
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(|text| text.chars().take(MAX_TEXT_CHARS).collect())
}

/// Accepts `2001` and `"2001"`: models use both.
fn integer(value: &Value, min: i64, max: i64) -> Option<i32> {
    value
        .as_i64()
        .or_else(|| value.as_str()?.trim().parse().ok())
        .filter(|number| (min..=max).contains(number))
        .and_then(|number| i32::try_from(number).ok())
}

/// Distinct non-empty names, in the order given.
fn names(value: &Value) -> Vec<String> {
    let mut seen = HashSet::new();
    value
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter_map(text)
        .filter(|name| seen.insert(name.to_lowercase()))
        .take(MAX_NAMES)
        .collect()
}

/// `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, naming a real date.
fn is_partial_date(date: &str) -> bool {
    let full = match date.len() {
        4 => format!("{date}-01-01"),
        7 => format!("{date}-01"),
        10 => date.to_string(),
        _ => return false,
    };
    chrono::NaiveDate::parse_from_str(&full, "%Y-%m-%d").is_ok()
}

#[cfg(test)]
#[path = "tests/ai.rs"]
mod tests;
