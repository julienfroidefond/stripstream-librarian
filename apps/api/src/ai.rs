//! Shared helpers for the OpenAI-compatible AI integrations.
//!
//! Genre tagging and reading-list suggestions both read the same
//! `ai_tagging` setting (provider endpoint, API key, model) and talk to a
//! `chat/completions` endpoint. This module centralises the setting loading,
//! the enablement gate, the request and the JSON extraction so the two
//! features cannot drift apart.

use std::collections::HashSet;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::PgPool;
use stripstream_core::http::build_http_client_with_agent;
use stripstream_core::settings::load_setting;
use utoipa::ToSchema;

use crate::error::ApiError;

/// Settings key shared by every AI feature.
pub const SETTINGS_KEY: &str = "ai_tagging";
pub const DEFAULT_BASE_URL: &str = "https://openrouter.ai/api/v1";
pub const DEFAULT_MODEL: &str = "openrouter/free";

const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);
const MODELS_TIMEOUT: Duration = Duration::from_secs(15);
/// OpenCode Go requires a stable session id on every inference request.
const OPENCODE_SESSION_HEADER: &str = "x-opencode-session";
const OPENCODE_SESSION_ID: &str = "ses_stripstreamlibrarian";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct ProviderModel {
    pub id: String,
    pub name: String,
}

/// Resolved provider configuration (never contains an empty API key).
#[derive(Debug, Clone)]
pub struct ProviderConfig {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
}

/// Language of the text the AI writes for the user (reasons, descriptions).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum SuggestionLanguage {
    #[default]
    Fr,
    En,
}

impl SuggestionLanguage {
    pub fn name(self) -> &'static str {
        match self {
            Self::Fr => "French",
            Self::En => "English",
        }
    }
}

/// Entries of the `suggestions` array of an AI answer (empty when malformed).
pub fn suggestion_items(answer: &Value) -> &[Value] {
    answer
        .get("suggestions")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
}

/// Load the raw `ai_tagging` settings object.
pub async fn load_settings(pool: &PgPool) -> Result<Value, ApiError> {
    Ok(load_setting::<Value>(pool, SETTINGS_KEY)
        .await?
        .unwrap_or_else(|| serde_json::json!({})))
}

/// Validate the enablement flag and credentials for one AI feature.
///
/// `enabled_key` lets a feature opt in independently while sharing the provider
/// configuration (for example `enabled` for genre tagging and
/// `reading_lists_enabled` for reading-list suggestions).
pub fn provider_config(
    setting: &Value,
    enabled_key: &str,
    disabled_message: &str,
    not_configured_message: &str,
) -> Result<ProviderConfig, ApiError> {
    if !setting
        .get(enabled_key)
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        return Err(ApiError::unprocessable_entity(disabled_message));
    }

    let api_key = setting
        .get("api_key")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if api_key.is_empty() {
        return Err(ApiError::unprocessable_entity(not_configured_message));
    }

    let base_url = setting
        .get("base_url")
        .and_then(Value::as_str)
        .unwrap_or(DEFAULT_BASE_URL)
        .trim()
        .trim_end_matches('/')
        .to_string();
    if base_url.is_empty() {
        return Err(ApiError::unprocessable_entity(not_configured_message));
    }

    let model = setting
        .get("model")
        .and_then(Value::as_str)
        .unwrap_or(DEFAULT_MODEL)
        .trim()
        .to_string();

    Ok(ProviderConfig {
        base_url,
        api_key: api_key.to_string(),
        model: if model.is_empty() {
            DEFAULT_MODEL.to_string()
        } else {
            model
        },
    })
}

/// Whether `base_url` targets an OpenCode Go gateway endpoint.
///
/// Those gateways require the `x-opencode-session` header on inference calls
/// (and advertise models at `{base_url}/models` with protocol metadata).
pub fn is_opencode_gateway(base_url: &str) -> bool {
    let lower = base_url.trim().to_ascii_lowercase();
    let Some(rest) = lower
        .strip_prefix("https://opencode.ai/")
        .or_else(|| lower.strip_prefix("http://opencode.ai/"))
    else {
        return false;
    };
    rest.starts_with("inference/go") || rest.starts_with("zen/go")
}

/// Attach provider authentication and the headers a provider requires.
pub fn provider_request(
    request: reqwest::RequestBuilder,
    base_url: &str,
    api_key: &str,
) -> reqwest::RequestBuilder {
    let api_key = api_key.trim();
    let request = if api_key.is_empty() {
        request
    } else {
        request.bearer_auth(api_key)
    };
    if is_opencode_gateway(base_url) {
        request.header(OPENCODE_SESSION_HEADER, OPENCODE_SESSION_ID)
    } else {
        request
    }
}

fn provider_error_message(payload: &Value, fallback: &str) -> String {
    payload
        .get("error")
        .and_then(|error| {
            error
                .get("message")
                .and_then(Value::as_str)
                .or_else(|| error.get("type").and_then(Value::as_str))
                .or_else(|| error.as_str())
        })
        .unwrap_or(fallback)
        .to_string()
}

/// Keep only models that can be called through the OpenAI Chat Completions
/// endpoint this app uses. Providers like OpenCode Go return every protocol in
/// the same catalog and tag each item with `api`/`type`; plain OpenAI-style
/// providers omit those fields and keep every listed model.
fn supports_chat_completions(item: &Value) -> bool {
    if let Some(kind) = item.get("type").and_then(Value::as_str) {
        let kind = kind.trim().to_ascii_lowercase();
        if matches!(
            kind.as_str(),
            "embedding"
                | "embeddings"
                | "decision"
                | "image"
                | "audio"
                | "moderation"
                | "rerank"
                | "speech"
                | "transcription"
        ) {
            return false;
        }
    }
    match item.get("api") {
        Some(Value::Object(api)) => api.contains_key("chat-completions"),
        _ => true,
    }
}

pub(crate) fn parse_provider_models(payload: &Value) -> Vec<ProviderModel> {
    let items = payload
        .get("data")
        .and_then(Value::as_array)
        .or_else(|| payload.get("models").and_then(Value::as_array))
        .or_else(|| payload.as_array())
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let mut seen = HashSet::new();
    let mut models = Vec::new();
    for item in items {
        let (id, name) = match item {
            Value::String(id) => {
                let id = id.trim();
                if id.is_empty() {
                    continue;
                }
                (id.to_string(), id.to_string())
            }
            Value::Object(_) => {
                let Some(id) = item
                    .get("id")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|id| !id.is_empty())
                else {
                    continue;
                };
                if !supports_chat_completions(item) {
                    continue;
                }
                let name = item
                    .get("name")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|name| !name.is_empty())
                    .unwrap_or(id);
                (id.to_string(), name.to_string())
            }
            _ => continue,
        };
        if !seen.insert(id.clone()) {
            continue;
        }
        models.push(ProviderModel { id, name });
    }
    models
}

/// Fetch the provider's model catalog (`GET {base_url}/models`).
pub async fn fetch_provider_models(
    base_url: &str,
    api_key: &str,
) -> Result<Vec<ProviderModel>, ApiError> {
    let base_url = base_url.trim().trim_end_matches('/');
    if base_url.is_empty() {
        return Err(ApiError::bad_request("API URL is required"));
    }
    let client = build_http_client_with_agent(MODELS_TIMEOUT)?;
    let response = provider_request(
        client
            .get(format!("{base_url}/models"))
            .header("Accept", "application/json"),
        base_url,
        api_key,
    )
    .send()
    .await?;
    let status = response.status();
    let payload: Value = response.json().await.unwrap_or_default();
    if !status.is_success() {
        return Err(ApiError::bad_request(provider_error_message(
            &payload,
            "AI provider rejected the connection",
        )));
    }
    Ok(parse_provider_models(&payload))
}

/// Send a JSON-mode chat completion and return the parsed JSON content.
///
/// Models occasionally wrap their JSON in a Markdown fence even when a JSON
/// response format is requested, so the fences are stripped before parsing.
pub async fn complete_json(
    config: &ProviderConfig,
    system_prompt: &str,
    prompt: &str,
) -> Result<Value, ApiError> {
    let client = build_http_client_with_agent(REQUEST_TIMEOUT)?;
    let response = provider_request(
        client
            .post(format!("{}/chat/completions", config.base_url))
            .header("Content-Type", "application/json")
            .header("HTTP-Referer", "https://stripstream.app"),
        &config.base_url,
        &config.api_key,
    )
    .json(&serde_json::json!({
        "model": config.model,
        "temperature": 0,
        "response_format": { "type": "json_object" },
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": prompt }
        ]
    }))
    .send()
    .await?;

    let status = response.status();
    let payload: Value = response
        .json()
        .await
        .map_err(|e| ApiError::internal(format!("invalid AI response: {e}")))?;
    if !status.is_success() {
        let message = payload
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(Value::as_str)
            .unwrap_or("AI provider request failed");
        return Err(ApiError::bad_request(message));
    }

    let content = payload
        .pointer("/choices/0/message/content")
        .and_then(Value::as_str)
        .ok_or_else(|| ApiError::internal("AI provider returned no content"))?;
    let json_text = content
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();
    serde_json::from_str(json_text)
        .map_err(|e| ApiError::internal(format!("AI returned invalid JSON: {e}")))
}

/// Fake provider shared by the tests of the AI endpoints.
#[cfg(test)]
pub(crate) mod testing {
    use serde_json::{json, Value};
    use sqlx::PgPool;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    /// Enable the AI and make every completion answer `content`. `extra` is
    /// merged into the settings (a custom prompt, for example).
    pub(crate) async fn answer_with(pool: &PgPool, content: Value, extra: Value) -> MockServer {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/chat/completions"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "choices": [{ "message": { "content": content.to_string() } }]
            })))
            .mount(&server)
            .await;
        sqlx::query(
            "INSERT INTO app_settings (key, value) VALUES ('ai_tagging', $1 || $2) \
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
        )
        .bind(json!({ "enabled": true, "api_key": "key", "base_url": server.uri() }))
        .bind(extra)
        .execute(pool)
        .await
        .unwrap();
        server
    }

    /// User prompts the fake provider received.
    pub(crate) async fn prompts(server: &MockServer) -> Vec<String> {
        let requests = server.received_requests().await.unwrap();
        requests
            .iter()
            .map(|request| {
                let body: Value = request.body_json().unwrap();
                body["messages"][1]["content"].as_str().unwrap().to_string()
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn provider_config_requires_the_feature_flag() {
        let setting = json!({ "enabled": true, "reading_lists_enabled": false, "api_key": "sk" });

        let err = provider_config(
            &setting,
            "reading_lists_enabled",
            "disabled",
            "unconfigured",
        )
        .unwrap_err();

        assert_eq!(err.message, "disabled");
    }

    #[test]
    fn provider_config_trims_credentials_and_url() {
        let setting = json!({
            "enabled": true,
            "base_url": " https://example.test/v1/ ",
            "api_key": " sk-test ",
            "model": " test-model ",
        });

        let config = provider_config(&setting, "enabled", "disabled", "unconfigured").unwrap();

        assert_eq!(config.base_url, "https://example.test/v1");
        assert_eq!(config.api_key, "sk-test");
        assert_eq!(config.model, "test-model");
    }

    #[test]
    fn provider_config_falls_back_to_defaults() {
        let setting = json!({ "enabled": true, "api_key": "sk", "base_url": "", "model": "" });

        let err = provider_config(&setting, "enabled", "disabled", "unconfigured").unwrap_err();
        assert_eq!(err.message, "unconfigured");

        let setting = json!({ "enabled": true, "api_key": "sk" });
        let config = provider_config(&setting, "enabled", "disabled", "unconfigured").unwrap();
        assert_eq!(config.base_url, DEFAULT_BASE_URL);
        assert_eq!(config.model, DEFAULT_MODEL);
    }

    #[test]
    fn recognises_opencode_gateway_bases_only() {
        for base in [
            "https://opencode.ai/inference/go/openai/v1",
            "https://opencode.ai/inference/go/v1/",
            "https://opencode.ai/zen/go/v1",
        ] {
            assert!(is_opencode_gateway(base), "{base} should be detected");
        }
        for base in [
            "https://openrouter.ai/api/v1",
            "https://opencode.ai/inference/v1",
            "https://opencode.ai.evil.test/inference/go/v1",
        ] {
            assert!(!is_opencode_gateway(base), "{base} should not be detected");
        }
    }

    #[test]
    fn provider_request_adds_auth_and_the_opencode_session_header() {
        let client = reqwest::Client::new();

        let request = provider_request(
            client.post("https://opencode.ai/inference/go/openai/v1/chat/completions"),
            "https://opencode.ai/inference/go/openai/v1",
            " oc_sk_test ",
        )
        .build()
        .unwrap();
        assert_eq!(
            request
                .headers()
                .get("authorization")
                .and_then(|v| v.to_str().ok()),
            Some("Bearer oc_sk_test")
        );
        assert_eq!(
            request
                .headers()
                .get(OPENCODE_SESSION_HEADER)
                .and_then(|v| v.to_str().ok()),
            Some(OPENCODE_SESSION_ID)
        );

        let request = provider_request(
            client.get("https://openrouter.ai/api/v1/models"),
            "https://openrouter.ai/api/v1",
            "",
        )
        .build()
        .unwrap();
        assert!(request.headers().get("authorization").is_none());
        assert!(request.headers().get(OPENCODE_SESSION_HEADER).is_none());
    }

    #[test]
    fn parses_standard_openai_and_array_model_lists() {
        let payload = json!({
            "data": [
                { "id": "model-a" },
                { "id": "model-b", "name": "Model B" },
            ]
        });
        assert_eq!(
            parse_provider_models(&payload),
            vec![
                ProviderModel {
                    id: "model-a".into(),
                    name: "model-a".into()
                },
                ProviderModel {
                    id: "model-b".into(),
                    name: "Model B".into()
                },
            ]
        );

        let payload = json!([{ "id": "m1" }, { "id": "m1" }]);
        assert_eq!(parse_provider_models(&payload).len(), 1);

        let payload = json!({ "models": [{ "id": "m2", "name": "M2" }] });
        assert_eq!(
            parse_provider_models(&payload),
            vec![ProviderModel {
                id: "m2".into(),
                name: "M2".into()
            }]
        );
    }

    #[test]
    fn filters_opencode_models_to_chat_completions() {
        let payload = json!({
            "object": "list",
            "data": [
                {
                    "id": "deepseek-v4.1-flash",
                    "name": "DeepSeek V4.1 Flash 1214",
                    "type": "chat",
                    "api": { "chat-completions": { "base_url": "https://opencode.ai/inference/go/openai/v1" } }
                },
                {
                    "id": "gpt-5.6-luna",
                    "name": "GPT 5.6 Luna",
                    "type": "chat",
                    "api": { "responses": {} }
                },
                {
                    "id": "text-embedding",
                    "name": "Embedding",
                    "type": "embedding",
                    "api": { "embeddings": {} }
                },
                {
                    "id": "minimax-m3",
                    "name": "MiniMax M3",
                    "type": "chat",
                    "api": { "messages": {} }
                }
            ]
        });

        assert_eq!(
            parse_provider_models(&payload),
            vec![ProviderModel {
                id: "deepseek-v4.1-flash".into(),
                name: "DeepSeek V4.1 Flash 1214".into(),
            }]
        );
    }
}
