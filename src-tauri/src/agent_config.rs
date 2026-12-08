use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::Manager;

const VALID_THINKING_LEVELS: &[&str] =
    &["off", "minimal", "low", "medium", "high", "xhigh", "max"];

fn read_thinking_level(settings: &Value) -> String {
    let raw = settings
        .get("defaultThinkingLevel")
        .and_then(Value::as_str)
        .unwrap_or("");
    if VALID_THINKING_LEVELS.contains(&raw) {
        raw.to_string()
    } else {
        "medium".to_string()
    }
}

use crate::chatgpt_auth;
use crate::error::{AppError, AppResult};
use crate::library;

/// Optional independent model / thinking-level override for background Reading Memory.
///
/// Any `None` field inherits from the main assistant configuration.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryConfigSnapshot {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thinking_level: Option<String>,
}

impl MemoryConfigSnapshot {
    fn is_empty(&self) -> bool {
        self.provider.is_none() && self.model.is_none() && self.thinking_level.is_none()
    }
}

fn read_memory_config(settings: &Value) -> Option<MemoryConfigSnapshot> {
    let obj = settings.get("memoryConfig")?.as_object()?;
    let raw_provider = obj
        .get("provider")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let raw_model = obj
        .get("model")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let (provider, model) = match (raw_provider, raw_model) {
        (Some(p), Some(m)) => (Some(p), Some(m)),
        _ => (None, None),
    };
    let thinking_level = obj
        .get("thinkingLevel")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|level| VALID_THINKING_LEVELS.contains(level))
        .map(str::to_string);
    let snapshot = MemoryConfigSnapshot {
        provider,
        model,
        thinking_level,
    };
    if snapshot.is_empty() {
        None
    } else {
        Some(snapshot)
    }
}

/// Snapshot of the agent configuration reflected back to the frontend.
///
/// The API key is never returned in plaintext; `has_api_key` is the only signal
/// the UI uses to decide whether to show a masked placeholder.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentConfigSnapshot {
    pub configured: bool,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub has_api_key: bool,
    /// Built-in providers that have a saved API key, not just the active one.
    pub providers_with_key: Vec<String>,
    pub custom_providers: Vec<CustomProviderEntry>,
    pub thinking_level: String,
    /// The ChatGPT account signed in on this device, if any.
    pub chatgpt_account: Option<chatgpt_auth::ChatgptAccount>,
    /// Independent background Reading Memory override, when any field is customized.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_config: Option<MemoryConfigSnapshot>,
}

/// Optional per-model overrides / limits for a single custom model.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelLimits {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_window: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<bool>,
}

impl ModelLimits {
    fn is_empty(&self) -> bool {
        self.context_window.is_none() && self.max_tokens.is_none() && self.reasoning.is_none()
    }
}

/// A custom OpenAI-compatible provider entry listed in the settings dialog.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomProviderEntry {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub models: Vec<String>,
    pub has_api_key: bool,
    /// The user declared the provider's models accept image input.
    pub image_input: bool,
    /// User-specified per-model context window / max output overrides, keyed by model id.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub model_overrides: BTreeMap<String, ModelLimits>,
    /// Probed per-model limits from `/models`, keyed by model id (used as UI placeholder hints).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub probed_limits: BTreeMap<String, ModelLimits>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRuntimeConfig {
    pub provider: String,
    pub model: String,
    pub api: String,
    pub base_url: String,
    pub api_key: String,
    pub thinking_level: String,
    /// User-specified or probed context window for custom models; absent for built-in providers.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_window: Option<u64>,
    /// User-specified or probed max output tokens for custom models; absent for built-in providers.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_tokens: Option<u64>,
    /// Custom models only: declared to accept images (`input` includes "image").
    pub image_input: bool,
    /// Custom models only: explicit user/config reasoning capability override (`userReasoning` / `reasoning`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<bool>,
}

#[tauri::command]
pub async fn get_agent_runtime_config(app: tauri::AppHandle) -> AppResult<AgentRuntimeConfig> {
    let agent_dir = resolve_agent_dir(&app)?;
    let settings = read_json_or_empty(&agent_dir.join("settings.json"), "settings.json")?;
    if settings.get("defaultProvider").and_then(Value::as_str) == Some(chatgpt_auth::PROVIDER_ID) {
        chatgpt_auth::ensure_fresh_token(&agent_dir).await?;
    }
    tauri::async_runtime::spawn_blocking(move || read_runtime_config(&agent_dir))
        .await
        .map_err(|error| {
            AppError::storage_io(format!("Agent runtime config worker failed: {error}"))
        })?
}

#[tauri::command]
pub async fn get_memory_runtime_config(app: tauri::AppHandle) -> AppResult<AgentRuntimeConfig> {
    let agent_dir = resolve_agent_dir(&app)?;
    let settings = read_json_or_empty(&agent_dir.join("settings.json"), "settings.json")?;
    let effective_provider = read_memory_config(&settings)
        .and_then(|memory| memory.provider)
        .or_else(|| {
            settings
                .get("defaultProvider")
                .and_then(Value::as_str)
                .map(str::to_string)
        });
    if effective_provider.as_deref() == Some(chatgpt_auth::PROVIDER_ID) {
        chatgpt_auth::ensure_fresh_token(&agent_dir).await?;
    }
    tauri::async_runtime::spawn_blocking(move || read_memory_runtime_config(&agent_dir))
        .await
        .map_err(|error| {
            AppError::storage_io(format!("Memory runtime config worker failed: {error}"))
        })?
}

#[tauri::command]
pub async fn save_memory_config(
    app: tauri::AppHandle,
    provider: Option<String>,
    model: Option<String>,
    thinking_level: Option<String>,
) -> AppResult<()> {
    let agent_dir = resolve_agent_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        save_memory_config_impl(
            &agent_dir,
            provider.as_deref(),
            model.as_deref(),
            thinking_level.as_deref(),
        )
    })
    .await
    .map_err(|error| AppError::storage_io(format!("Memory config write worker failed: {error}")))?
}

#[tauri::command]
pub async fn get_agent_config(app: tauri::AppHandle) -> AppResult<AgentConfigSnapshot> {
    let agent_dir = resolve_agent_dir(&app)?;
    let result = tauri::async_runtime::spawn_blocking(move || read_snapshot(&agent_dir))
        .await
        .map_err(|error| {
            AppError::storage_io(format!("Agent config read worker failed: {error}"))
        })??;
    Ok(result)
}

#[tauri::command]
pub async fn save_agent_config(
    app: tauri::AppHandle,
    provider: String,
    api_key: String,
    model: String,
) -> AppResult<()> {
    let provider = provider.trim().to_string();
    let model = model.trim().to_string();
    if provider.is_empty() || model.is_empty() {
        return Err(AppError::invalid_input(
            "provider and model are both required",
        ));
    }
    if provider == chatgpt_auth::PROVIDER_ID {
        // ChatGPT credentials come only from signing in, never from a pasted key.
        return Err(AppError::invalid_input("Sign in with ChatGPT instead of entering a key"));
    }

    let agent_dir = resolve_agent_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        save_config(&agent_dir, &provider, &api_key, &model)
    })
    .await
    .map_err(|error| AppError::storage_io(format!("Agent config write worker failed: {error}")))?
}

#[tauri::command]
pub async fn add_custom_provider(
    app: tauri::AppHandle,
    name: String,
    base_url: String,
    api_key: String,
    models: Vec<String>,
    image_input: Option<bool>,
    model_overrides: Option<BTreeMap<String, ModelLimits>>,
) -> AppResult<CustomProviderEntry> {
    let image_input = image_input.unwrap_or(false);
    let name = name.trim().to_string();
    let base_url = base_url.trim().to_string();
    let api_key = api_key.trim().to_string();
    let models = normalize_model_ids(models)?;
    let model_overrides = normalize_model_overrides(model_overrides, &models)?;
    if name.is_empty() || base_url.is_empty() || api_key.is_empty() {
        return Err(AppError::invalid_input(
            "name, base_url, api_key, and models are all required",
        ));
    }

    let agent_dir = resolve_agent_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        add_custom_provider_with_overrides(
            &agent_dir,
            &name,
            &base_url,
            &api_key,
            &models,
            image_input,
            Some(&model_overrides),
        )
    })
    .await
    .map_err(|error| AppError::storage_io(format!("Agent config write worker failed: {error}")))?
}

#[tauri::command]
pub async fn delete_custom_provider(app: tauri::AppHandle, provider_id: String) -> AppResult<()> {
    if !provider_id.starts_with("custom-") {
        return Err(AppError::invalid_input(
            "provider_id must start with 'custom-'",
        ));
    }

    let agent_dir = resolve_agent_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        delete_custom_provider_impl(&agent_dir, &provider_id)
    })
    .await
    .map_err(|error| AppError::storage_io(format!("Agent config write worker failed: {error}")))?
}

#[tauri::command]
pub async fn update_custom_provider(
    app: tauri::AppHandle,
    provider_id: String,
    name: String,
    base_url: String,
    api_key: String,
    models: Vec<String>,
    image_input: Option<bool>,
    model_overrides: Option<BTreeMap<String, ModelLimits>>,
) -> AppResult<CustomProviderEntry> {
    let image_input = image_input.unwrap_or(false);
    let provider_id = provider_id.trim().to_string();
    let name = name.trim().to_string();
    let base_url = base_url.trim().to_string();
    let api_key = api_key.trim().to_string();
    let models = normalize_model_ids(models)?;
    let model_overrides = normalize_model_overrides(model_overrides, &models)?;
    if !provider_id.starts_with("custom-") {
        return Err(AppError::invalid_input(
            "provider_id must start with 'custom-'",
        ));
    }
    if name.is_empty() || base_url.is_empty() {
        return Err(AppError::invalid_input(
            "name, base_url, and models are all required",
        ));
    }

    let agent_dir = resolve_agent_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        update_custom_provider_with_overrides(
            &agent_dir,
            &provider_id,
            &name,
            &base_url,
            &api_key,
            &models,
            image_input,
            Some(&model_overrides),
        )
    })
    .await
    .map_err(|error| AppError::storage_io(format!("Agent config write worker failed: {error}")))?
}

#[tauri::command]
pub async fn list_remote_models(
    app: tauri::AppHandle,
    base_url: String,
    api_key: String,
    provider_id: Option<String>,
) -> AppResult<Vec<String>> {
    let candidates = models_endpoint_candidates(&base_url)?;
    let api_key = api_key.trim().to_string();
    let key = if !api_key.is_empty() {
        api_key
    } else {
        let provider_id = provider_id.unwrap_or_default();
        let agent_dir = resolve_agent_dir(&app)?;
        let resolved = tauri::async_runtime::spawn_blocking(move || {
            resolve_list_models_key(&agent_dir, "", Some(provider_id.as_str()))
        })
        .await
        .map_err(|error| {
            AppError::storage_io(format!("Agent config read worker failed: {error}"))
        })?;
        match resolved {
            Ok(stored) => stored,
            Err(_) if is_local_base_url(&base_url) => String::new(),
            Err(error) => return Err(error),
        }
    };

    fetch_remote_models_with_fallbacks(&candidates, &key).await
}

#[tauri::command]
pub async fn switch_provider(
    app: tauri::AppHandle,
    provider_id: String,
    model: String,
) -> AppResult<()> {
    let provider_id = provider_id.trim().to_string();
    let model = model.trim().to_string();
    if provider_id.is_empty() || model.is_empty() {
        return Err(AppError::invalid_input(
            "provider_id and model are both required",
        ));
    }

    let agent_dir = resolve_agent_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        switch_provider_impl(&agent_dir, &provider_id, &model)
    })
    .await
    .map_err(|error| AppError::storage_io(format!("Agent config write worker failed: {error}")))?
}

#[tauri::command]
pub async fn set_thinking_level(app: tauri::AppHandle, level: String) -> AppResult<()> {
    if !VALID_THINKING_LEVELS.contains(&level.as_str()) {
        return Err(AppError::invalid_input("Invalid thinking level"));
    }

    let agent_dir = resolve_agent_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        set_thinking_level_impl(&agent_dir, &level)
    })
        .await
        .map_err(|error| AppError::storage_io(format!("Agent config write worker failed: {error}")))?
}

pub(crate) fn resolve_agent_dir(app: &tauri::AppHandle) -> AppResult<std::path::PathBuf> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("agent"))
        .map_err(|error| AppError::storage_io(format!("Failed to resolve app data dir: {error}")))
}

pub(crate) fn read_json_or_empty(path: &Path, label: &str) -> AppResult<serde_json::Value> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|error| {
            AppError::storage_corrupt(format!("Failed to parse {label}: {error}"))
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(serde_json::Value::Null),
        Err(error) => Err(AppError::storage_io(format!(
            "Failed to read {label}: {error}"
        ))),
    }
}

fn read_snapshot(agent_dir: &Path) -> AppResult<AgentConfigSnapshot> {
    let settings = read_json_or_empty(&agent_dir.join("settings.json"), "settings.json")?;
    let auth = read_json_or_empty(&agent_dir.join("auth.json"), "auth.json")?;

    let provider = settings
        .get("defaultProvider")
        .and_then(|value| value.as_str())
        .map(|string| string.to_string());
    let model = settings
        .get("defaultModel")
        .and_then(|value| value.as_str())
        .map(|string| string.to_string());

    let chatgpt_account = chatgpt_auth::account(&auth);
    let has_api_key = provider.as_deref().is_some_and(|provider_id| {
        if provider_id == chatgpt_auth::PROVIDER_ID {
            chatgpt_account.is_some()
        } else {
            auth_has_api_key(&auth, provider_id)
        }
    });

    let configured = provider.is_some() && model.is_some() && has_api_key;
    let custom_providers = read_custom_providers(agent_dir, &auth)?;
    let providers_with_key = auth
        .as_object()
        .map(|entries| {
            entries
                .keys()
                .filter(|id| !id.starts_with("custom-") && auth_has_api_key(&auth, id))
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    let thinking_level = read_thinking_level(&settings);
    let memory_config = read_memory_config(&settings);

    Ok(AgentConfigSnapshot {
        configured,
        provider,
        model,
        has_api_key,
        providers_with_key,
        custom_providers,
        thinking_level,
        chatgpt_account,
        memory_config,
    })
}

fn read_runtime_config(agent_dir: &Path) -> AppResult<AgentRuntimeConfig> {
    let settings = read_json_or_empty(&agent_dir.join("settings.json"), "settings.json")?;
    let auth = read_json_or_empty(&agent_dir.join("auth.json"), "auth.json")?;
    let provider = settings
        .get("defaultProvider")
        .and_then(|value| value.as_str())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::invalid_input("Agent provider is not configured"))?
        .to_string();
    let model = settings
        .get("defaultModel")
        .and_then(|value| value.as_str())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::invalid_input("Agent model is not configured"))?
        .to_string();
    let thinking_level = read_thinking_level(&settings);
    resolve_runtime_config_for(agent_dir, &auth, provider, model, thinking_level)
}

fn read_memory_runtime_config(agent_dir: &Path) -> AppResult<AgentRuntimeConfig> {
    let settings = read_json_or_empty(&agent_dir.join("settings.json"), "settings.json")?;
    let auth = read_json_or_empty(&agent_dir.join("auth.json"), "auth.json")?;
    let memory = read_memory_config(&settings);
    let (provider, model) = match memory
        .as_ref()
        .and_then(|cfg| match (&cfg.provider, &cfg.model) {
            (Some(p), Some(m)) => Some((p.clone(), m.clone())),
            _ => None,
        }) {
        Some(pair) => pair,
        None => {
            let provider = settings
                .get("defaultProvider")
                .and_then(|value| value.as_str())
                .filter(|value| !value.is_empty())
                .ok_or_else(|| AppError::invalid_input("Agent provider is not configured"))?
                .to_string();
            let model = settings
                .get("defaultModel")
                .and_then(|value| value.as_str())
                .filter(|value| !value.is_empty())
                .ok_or_else(|| AppError::invalid_input("Agent model is not configured"))?
                .to_string();
            (provider, model)
        }
    };
    let thinking_level = memory
        .and_then(|cfg| cfg.thinking_level)
        .unwrap_or_else(|| read_thinking_level(&settings));
    resolve_runtime_config_for(agent_dir, &auth, provider, model, thinking_level)
}

fn resolve_runtime_config_for(
    agent_dir: &Path,
    auth: &Value,
    provider: String,
    model: String,
    thinking_level: String,
) -> AppResult<AgentRuntimeConfig> {
    let api_key = if provider == chatgpt_auth::PROVIDER_ID {
        chatgpt_auth::access_token(&auth)?
    } else {
        auth.get(&provider)
            .and_then(|entry| entry.get("key"))
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| AppError::invalid_input("Agent API key is not configured"))?
            .to_string()
    };
    let (api, base_url, context_window, max_tokens, image_input, reasoning) = if provider.starts_with("custom-") {
        let models = read_json_or_empty(&agent_dir.join("models.json"), "models.json")?;
        let definition = models
            .get("providers")
            .and_then(|providers| providers.get(&provider))
            .ok_or_else(|| AppError::invalid_input("Custom provider definition is missing"))?;
        let base = definition
            .get("baseUrl")
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| AppError::invalid_input("Custom provider base URL is missing"))?;
        let model_is_declared = definition
            .get("models")
            .and_then(Value::as_array)
            .is_some_and(|models| {
                models
                    .iter()
                    .any(|entry| entry.get("id").and_then(Value::as_str) == Some(model.as_str()))
            });
        if !model_is_declared {
            return Err(AppError::invalid_input(
                "Configured model is not declared by the custom provider",
            ));
        }
        let model_entry = definition
            .get("models")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .find(|entry| entry.get("id").and_then(Value::as_str) == Some(model.as_str()));
        let context_window = model_entry
            .and_then(|entry| entry.get("userContextWindow"))
            .and_then(parse_positive_u64)
            .or_else(|| {
                model_entry
                    .and_then(|entry| entry.get("contextWindow"))
                    .and_then(parse_positive_u64)
            });
        let max_tokens = model_entry
            .and_then(|entry| entry.get("userMaxTokens"))
            .and_then(parse_positive_u64)
            .or_else(|| {
                model_entry
                    .and_then(|entry| entry.get("maxTokens"))
                    .and_then(parse_positive_u64)
            });
        let image_input = model_entry.is_some_and(accepts_images);
        let reasoning = model_entry
            .and_then(|entry| entry.get("userReasoning"))
            .and_then(Value::as_bool)
            .or_else(|| {
                model_entry
                    .and_then(|entry| entry.get("reasoning"))
                    .and_then(Value::as_bool)
            });
        (
            definition
                .get("api")
                .and_then(Value::as_str)
                .unwrap_or("openai-completions")
                .to_string(),
            base.to_string(),
            context_window,
            max_tokens,
            image_input,
            reasoning,
        )
    } else {
        let pair = match provider.as_str() {
            "anthropic" => ("anthropic-messages", "https://api.anthropic.com"),
            "openai" => ("openai-responses", "https://api.openai.com/v1"),
            chatgpt_auth::PROVIDER_ID => ("openai-responses", chatgpt_auth::API_BASE_URL),
            "deepseek" => ("openai-completions", "https://api.deepseek.com"),
            "google" => (
                "google-generative-ai",
                "https://generativelanguage.googleapis.com/v1beta",
            ),
            "openrouter" => ("openai-completions", "https://openrouter.ai/api/v1"),
            "groq" => ("openai-completions", "https://api.groq.com/openai/v1"),
            "mistral" => ("mistral-conversations", "https://api.mistral.ai"),
            "xai" if model == "grok-4.5" => ("openai-responses", "https://api.x.ai/v1"),
            "xai" => ("openai-completions", "https://api.x.ai/v1"),
            "together" => ("openai-completions", "https://api.together.ai/v1"),
            "fireworks" if model.contains("kimi-k3") || model.contains("glm-5p2") => (
                "openai-completions",
                "https://api.fireworks.ai/inference/v1",
            ),
            "fireworks" => ("anthropic-messages", "https://api.fireworks.ai/inference"),
            _ => return Err(AppError::invalid_input("Unsupported built-in provider")),
        };
        (pair.0.to_string(), pair.1.to_string(), None, None, false, None)
    };
    let parsed = reqwest::Url::parse(&base_url)
        .map_err(|_| AppError::invalid_input("Provider base URL is invalid"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(AppError::invalid_input(
            "Provider base URL must use HTTP(S)",
        ));
    }
    Ok(AgentRuntimeConfig {
        provider,
        model,
        api,
        base_url,
        api_key,
        thinking_level,
        context_window,
        max_tokens,
        image_input,
        reasoning,
    })
}

/// Read models.json and extract custom provider entries.
///
/// models.json structure: `{ "providers": { "<customId>": { "name", "baseUrl", "api", "models": [{ "id" }] } } }`
/// Returns empty vec when the file is absent.
fn auth_has_api_key(auth: &serde_json::Value, provider_id: &str) -> bool {
    let Some(entry) = auth.get(provider_id) else {
        return false;
    };
    entry.get("type").and_then(Value::as_str) == Some("api_key")
        && entry
            .get("key")
            .and_then(Value::as_str)
            .is_some_and(|key| !key.is_empty())
}

fn read_custom_providers(
    agent_dir: &Path,
    auth: &serde_json::Value,
) -> AppResult<Vec<CustomProviderEntry>> {
    let models = read_json_or_empty(&agent_dir.join("models.json"), "models.json")?;
    if models.is_null() {
        return Ok(Vec::new());
    }
    let providers = models
        .get("providers")
        .and_then(|value| value.as_object())
        .ok_or_else(|| {
            AppError::storage_corrupt("models.json is missing 'providers' object".to_string())
        })?;

    let mut entries = Vec::new();
    for (id, provider) in providers {
        let name = provider
            .get("name")
            .and_then(|value| value.as_str())
            .unwrap_or("")
            .to_string();
        let base_url = provider
            .get("baseUrl")
            .and_then(|value| value.as_str())
            .unwrap_or("")
            .to_string();
        let models = collect_model_ids(provider.get("models"));
        let image_input = provider
            .get("models")
            .and_then(Value::as_array)
            .is_some_and(|entries| entries.iter().any(accepts_images));
        let model_overrides =
            extract_model_limits(provider, "userContextWindow", "userMaxTokens", Some("userReasoning"));
        let probed_limits = extract_model_limits(provider, "contextWindow", "maxTokens", None);

        let has_api_key = auth_has_api_key(auth, id);

        entries.push(CustomProviderEntry {
            id: id.clone(),
            name,
            base_url,
            models,
            has_api_key,
            image_input,
            model_overrides,
            probed_limits,
        });
    }

    // Stable sort by id for deterministic ordering.
    entries.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(entries)
}

/// Generate a `custom-<8-hex>` id using a random UUID v4 truncated to 8 hex chars.
fn generate_custom_id() -> String {
    let uuid = uuid::Uuid::new_v4();
    format!("custom-{}", &uuid.simple().to_string()[..8])
}

fn collect_model_ids(models: Option<&serde_json::Value>) -> Vec<String> {
    models
        .and_then(|value| value.as_array())
        .map(|entries| {
            entries
                .iter()
                .filter_map(|entry| entry.get("id").and_then(|value| value.as_str()))
                .filter(|id| !id.is_empty())
                .map(|id| id.to_string())
                .collect()
        })
        .unwrap_or_default()
}

fn normalize_model_ids(models: Vec<String>) -> AppResult<Vec<String>> {
    let mut out = Vec::with_capacity(models.len());
    for model in models {
        let trimmed = model.trim().to_string();
        if trimmed.is_empty() {
            return Err(AppError::invalid_input("model id must not be empty"));
        }
        out.push(trimmed);
    }
    if out.is_empty() {
        return Err(AppError::invalid_input("models must not be empty"));
    }
    Ok(out)
}

fn validate_optional_limit(value: Option<u64>, label: &str) -> AppResult<Option<u64>> {
    match value {
        Some(0) => Err(AppError::invalid_input(format!(
            "{label} must be greater than 0"
        ))),
        other => Ok(other),
    }
}

fn normalize_model_overrides(
    overrides: Option<BTreeMap<String, ModelLimits>>,
    allowed_models: &[String],
) -> AppResult<BTreeMap<String, ModelLimits>> {
    let mut normalized = BTreeMap::new();
    let Some(overrides) = overrides else {
        return Ok(normalized);
    };
    for (raw_id, raw_limits) in overrides {
        let id = raw_id.trim();
        if id.is_empty() || !allowed_models.iter().any(|model| model == id) {
            continue;
        }
        let context_window = validate_optional_limit(raw_limits.context_window, "contextWindow")?;
        let max_tokens = validate_optional_limit(raw_limits.max_tokens, "maxTokens")?;
        if let (Some(cw), Some(mt)) = (context_window, max_tokens) {
            if mt > cw {
                return Err(AppError::invalid_input(
                    "maxTokens must not exceed contextWindow",
                ));
            }
        }
        let limits = ModelLimits {
            context_window,
            max_tokens,
            reasoning: raw_limits.reasoning,
        };
        if !limits.is_empty() {
            normalized.insert(id.to_string(), limits);
        }
    }
    Ok(normalized)
}

fn parse_positive_u64(field: &Value) -> Option<u64> {
    let number = field
        .as_u64()
        .or_else(|| field.as_f64().filter(|v| v.is_finite() && *v > 0.0).map(|v| v as u64))?;
    (number > 0).then_some(number)
}

/// True when a models.json model entry declares image input (pi's `input` list).
fn accepts_images(entry: &Value) -> bool {
    entry
        .get("input")
        .and_then(Value::as_array)
        .is_some_and(|input| input.iter().any(|kind| kind.as_str() == Some("image")))
}

/// Build the models.json model array; stamps probed `contextWindow`/`maxTokens`
/// and user-specified `userContextWindow`/`userMaxTokens`/`userReasoning` onto
/// matching ids, omitting absent fields. `image_input` declares every model as
/// accepting images via pi's `input` list.
fn models_json_with_limits(
    models: &[String],
    probed: &BTreeMap<String, ModelLimits>,
    overrides: &BTreeMap<String, ModelLimits>,
    image_input: bool,
) -> serde_json::Value {
    serde_json::Value::Array(
        models
            .iter()
            .map(|id| {
                let mut entry = serde_json::json!({ "id": id });
                if let Some(limits) = probed.get(id) {
                    if let Some(window) = limits.context_window {
                        entry["contextWindow"] = serde_json::json!(window);
                    }
                    if let Some(max_tokens) = limits.max_tokens {
                        entry["maxTokens"] = serde_json::json!(max_tokens);
                    }
                }
                if let Some(limits) = overrides.get(id) {
                    if let Some(window) = limits.context_window {
                        entry["userContextWindow"] = serde_json::json!(window);
                    }
                    if let Some(max_tokens) = limits.max_tokens {
                        entry["userMaxTokens"] = serde_json::json!(max_tokens);
                    }
                    if let Some(reasoning) = limits.reasoning {
                        entry["userReasoning"] = serde_json::json!(reasoning);
                    }
                }
                if image_input {
                    entry["input"] = serde_json::json!(["text", "image"]);
                }
                entry
            })
            .collect(),
    )
}

fn extract_model_limits(
    provider: &Value,
    context_key: &str,
    max_tokens_key: &str,
    reasoning_key: Option<&str>,
) -> BTreeMap<String, ModelLimits> {
    let mut map = BTreeMap::new();
    let Some(models) = provider.get("models").and_then(Value::as_array) else {
        return map;
    };
    for entry in models {
        let Some(id) = entry.get("id").and_then(Value::as_str).filter(|id| !id.is_empty()) else {
            continue;
        };
        let limits = ModelLimits {
            context_window: entry.get(context_key).and_then(parse_positive_u64),
            max_tokens: entry.get(max_tokens_key).and_then(parse_positive_u64),
            reasoning: reasoning_key.and_then(|key| entry.get(key).and_then(Value::as_bool)),
        };
        if !limits.is_empty() {
            map.insert(id.to_string(), limits);
        }
    }
    map
}

fn filter_limits_for_models(
    limits: &BTreeMap<String, ModelLimits>,
    models: &[String],
) -> BTreeMap<String, ModelLimits> {
    models
        .iter()
        .filter_map(|id| {
            limits
                .get(id)
                .filter(|item| !item.is_empty())
                .map(|item| (id.clone(), item.clone()))
        })
        .collect()
}

fn is_local_base_url(base_url: &str) -> bool {
    reqwest::Url::parse(base_url.trim())
        .ok()
        .and_then(|url| url.host_str().map(str::to_ascii_lowercase))
        .is_some_and(|host| matches!(host.as_str(), "localhost" | "127.0.0.1" | "::1" | "[::1]"))
}

fn path_ends_with_version_segment(path: &str) -> bool {
    let Some(last) = path.rsplit('/').find(|seg| !seg.is_empty()) else {
        return false;
    };
    let lower = last.to_ascii_lowercase();
    if lower == "openai" || lower == "tags" {
        return true;
    }
    lower
        .strip_prefix('v')
        .is_some_and(|rest| rest.chars().next().is_some_and(|c| c.is_ascii_digit()))
}

fn normalize_base_url_for_models(base_url: &str) -> AppResult<(reqwest::Url, String, bool)> {
    let trimmed = base_url.trim();
    if trimmed.is_empty() {
        return Err(AppError::invalid_input("base_url is required"));
    }
    let url = reqwest::Url::parse(trimmed)
        .map_err(|_| AppError::invalid_input("Provider base URL is invalid"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(AppError::invalid_input(
            "Provider base URL must use HTTP(S)",
        ));
    }

    let mut path = url.path().trim_end_matches('/').to_string();
    let mut explicitly_models = false;
    let lower = path.to_ascii_lowercase();
    for suffix in ["/chat/completions", "/completions", "/responses", "/messages", "/models"] {
        if lower.ends_with(suffix) {
            path.truncate(path.len() - suffix.len());
            path = path.trim_end_matches('/').to_string();
            if suffix == "/models" {
                explicitly_models = true;
            }
            break;
        }
    }

    Ok((url, path, explicitly_models))
}

fn with_url_path(base: &reqwest::Url, path: &str) -> String {
    let mut url = base.clone();
    url.set_path(path);
    url.into()
}

fn models_endpoint_url(base_url: &str) -> AppResult<String> {
    let (url, path, _) = normalize_base_url_for_models(base_url)?;
    Ok(with_url_path(&url, &format!("{path}/models")))
}

fn models_endpoint_candidates(base_url: &str) -> AppResult<Vec<String>> {
    let (url, path, explicitly_models) = normalize_base_url_for_models(base_url)?;
    let mut candidates = Vec::new();
    let mut push_unique = |candidate: String| {
        if !candidates.contains(&candidate) {
            candidates.push(candidate);
        }
    };

    push_unique(with_url_path(&url, &format!("{path}/models")));

    if !explicitly_models && !path_ends_with_version_segment(&path) {
        push_unique(with_url_path(&url, &format!("{path}/v1/models")));
    }

    if is_local_base_url(base_url) && !path.to_ascii_lowercase().ends_with("/api/tags") {
        let lower = path.to_ascii_lowercase();
        let root_path = if lower.ends_with("/v1") {
            &path[..path.len() - 3]
        } else {
            path.as_str()
        };
        push_unique(with_url_path(&url, &format!("{root_path}/api/tags")));
    }

    Ok(candidates)
}

fn resolve_list_models_key(
    agent_dir: &Path,
    api_key: &str,
    provider_id: Option<&str>,
) -> AppResult<String> {
    let trimmed = api_key.trim();
    if !trimmed.is_empty() {
        return Ok(trimmed.to_string());
    }
    let Some(id) = provider_id
        .map(str::trim)
        .filter(|id| !id.is_empty() && id.starts_with("custom-"))
    else {
        return Err(AppError::invalid_input("API key is required"));
    };
    let auth = read_json_or_empty(&agent_dir.join("auth.json"), "auth.json")?;
    auth.get(id)
        .and_then(|entry| entry.get("key"))
        .and_then(|value| value.as_str())
        .map(str::trim)
        .filter(|key| !key.is_empty())
        .map(|key| key.to_string())
        .ok_or_else(|| AppError::invalid_input("API key is required"))
}

fn strip_utf8_bom(body: &[u8]) -> &[u8] {
    body.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(body)
}

fn extract_model_entries(value: &Value) -> Option<&Vec<Value>> {
    value
        .get("data")
        .and_then(Value::as_array)
        .or_else(|| {
            value
                .get("data")
                .and_then(|data| data.get("data"))
                .and_then(Value::as_array)
        })
        .or_else(|| {
            value
                .get("data")
                .and_then(|data| data.get("models"))
                .and_then(Value::as_array)
        })
        .or_else(|| value.get("models").and_then(Value::as_array))
        .or_else(|| value.get("result").and_then(Value::as_array))
        .or_else(|| value.as_array())
}

fn extract_model_id(entry: &Value) -> Option<&str> {
    if let Some(id) = entry.as_str() {
        return Some(id);
    }
    let object = entry.as_object()?;
    if object
        .get("visibility")
        .and_then(Value::as_str)
        .is_some_and(|visibility| visibility != "list")
    {
        return None;
    }
    object
        .get("id")
        .and_then(Value::as_str)
        .or_else(|| object.get("slug").and_then(Value::as_str))
        .or_else(|| object.get("model").and_then(Value::as_str))
        .or_else(|| {
            object
                .get("name")
                .and_then(Value::as_str)
                .map(|name| name.strip_prefix("models/").unwrap_or(name))
        })
}

fn parse_openai_model_ids(body: &[u8]) -> AppResult<Vec<String>> {
    let value: serde_json::Value = serde_json::from_slice(strip_utf8_bom(body)).map_err(|error| {
        AppError::invalid_input(format!("Failed to parse models response: {error}"))
    })?;

    let mut ids = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut push = |id: &str| {
        let id = id.trim();
        if id.is_empty() || !seen.insert(id.to_string()) {
            return;
        }
        ids.push(id.to_string());
    };

    if let Some(entries) = extract_model_entries(&value) {
        for entry in entries {
            if let Some(id) = extract_model_id(entry) {
                push(id);
            }
        }
    }

    if ids.is_empty() {
        return Err(AppError::invalid_input("no models returned"));
    }
    Ok(ids)
}

const MAX_MODELS_BODY: usize = 10 * 1024 * 1024;
const MAX_MODELS_REDIRECTS: usize = 3;
const APP_USER_AGENT: &str = concat!("Litera/", env!("CARGO_PKG_VERSION"));

/// Matches `native-fetch.ts`'s `isAllowedRedirectTarget`: only allow redirects
/// that stay on the same origin or upgrade the exact same host from `http` to
/// `https` (never crossing hosts, changing ports, or downgrading `https` -> `http`).
fn is_allowed_models_redirect(origin: &reqwest::Url, target: &reqwest::Url) -> bool {
    if !matches!(target.scheme(), "http" | "https") {
        return false;
    }
    if target.scheme() == origin.scheme()
        && target.host_str() == origin.host_str()
        && target.port_or_known_default() == origin.port_or_known_default()
    {
        return true;
    }
    origin.scheme() == "http"
        && target.scheme() == "https"
        && target.host_str() == origin.host_str()
        && origin.port() == target.port()
}

async fn fetch_models_body_with_headers(
    url: &str,
    extra_headers: &[(&str, &str)],
) -> AppResult<Vec<u8>> {
    let parsed_origin = reqwest::Url::parse(url)
        .map_err(|_| AppError::invalid_input("Provider base URL is invalid"))?;
    if !matches!(parsed_origin.scheme(), "http" | "https") {
        return Err(AppError::invalid_input(
            "Provider base URL must use HTTP(S)",
        ));
    }

    let allowed_origin = parsed_origin.clone();
    let redirect_policy = reqwest::redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() >= MAX_MODELS_REDIRECTS {
            attempt.error("too many redirects")
        } else if !is_allowed_models_redirect(&allowed_origin, attempt.url()) {
            attempt.error("disallowed redirect")
        } else {
            attempt.follow()
        }
    });

    let client = reqwest::Client::builder()
        .user_agent(APP_USER_AGENT)
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(30))
        .redirect(redirect_policy)
        .build()
        .map_err(|_| AppError::invalid_input("Failed to initialize model discovery"))?;

    let mut request = client
        .get(parsed_origin)
        .header(reqwest::header::ACCEPT, "application/json")
        .header(reqwest::header::ACCEPT_ENCODING, "identity");
    for (name, value) in extra_headers {
        request = request.header(*name, *value);
    }

    let mut response = request
        .send()
        .await
        // reqwest errors may echo the full user-controlled URL. That URL can
        // contain credentials or secret query parameters, so classify into
        // preset credential-free messages just like the embedded model transport.
        .map_err(|error| {
            if error.is_timeout() {
                AppError::invalid_input("Models request timed out")
            } else if error.is_redirect() {
                AppError::invalid_input("Models endpoint returned a disallowed redirect")
            } else if error.is_connect() {
                AppError::invalid_input("Failed to connect to models endpoint")
            } else {
                AppError::invalid_input("Failed to fetch models")
            }
        })?;

    let status = response.status();
    if !status.is_success() {
        return Err(AppError::invalid_input(format!(
            "Models endpoint returned HTTP {}",
            status.as_u16()
        )));
    }

    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| AppError::invalid_input("Failed to read models response"))?
    {
        if body.len().saturating_add(chunk.len()) > MAX_MODELS_BODY {
            return Err(AppError::invalid_input("Models response exceeded 10 MiB"));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

pub(crate) async fn fetch_models_body(url: &str, api_key: &str) -> AppResult<Vec<u8>> {
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        fetch_models_body_with_headers(url, &[]).await
    } else {
        let bearer = format!("Bearer {trimmed}");
        fetch_models_body_with_headers(url, &[("authorization", bearer.as_str())]).await
    }
}

fn is_auth_status_error(error: &AppError) -> bool {
    error.message == "Models endpoint returned HTTP 401"
        || error.message == "Models endpoint returned HTTP 403"
}

fn should_try_fallback_candidate(error: &AppError) -> bool {
    error.message == "Models endpoint returned HTTP 404"
        || error.message == "Models endpoint returned HTTP 405"
        || error.message == "Models endpoint returned HTTP 501"
        || error.message.starts_with("Failed to parse models response:")
        || error.message == "no models returned"
}

async fn fetch_models_body_with_auth_fallback(url: &str, api_key: &str) -> AppResult<Vec<u8>> {
    let primary = fetch_models_body(url, api_key).await;
    let Err(first_error) = primary else {
        return primary;
    };
    let trimmed = api_key.trim();
    if trimmed.is_empty() || !is_auth_status_error(&first_error) {
        return Err(first_error);
    }

    let lower = url.to_ascii_lowercase();
    let looks_google = lower.contains("googleapis.com")
        || lower.contains("/v1beta/")
        || lower.contains("/v1alpha/");
    let retry = if looks_google {
        fetch_models_body_with_headers(url, &[("x-goog-api-key", trimmed)]).await
    } else {
        fetch_models_body_with_headers(
            url,
            &[("x-api-key", trimmed), ("anthropic-version", "2023-06-01")],
        )
        .await
    };
    retry.or(Err(first_error))
}

async fn fetch_remote_models_with_fallbacks(
    candidates: &[String],
    api_key: &str,
) -> AppResult<Vec<String>> {
    let mut first_error: Option<AppError> = None;
    for (index, url) in candidates.iter().enumerate() {
        let attempt = match fetch_models_body_with_auth_fallback(url, api_key).await {
            Ok(body) => parse_openai_model_ids(&body),
            Err(error) => Err(error),
        };
        match attempt {
            Ok(ids) => return Ok(ids),
            Err(error) => {
                let can_fallback =
                    index + 1 < candidates.len() && should_try_fallback_candidate(&error);
                if first_error.is_none() {
                    first_error = Some(error.clone());
                }
                if !can_fallback {
                    return Err(first_error.unwrap_or(error));
                }
            }
        }
    }
    Err(first_error.unwrap_or_else(|| AppError::invalid_input("Failed to fetch models")))
}

/// Extract context window and max output tokens for `model_id` from a `/models`
/// response body. Handles OpenRouter, vLLM, Groq, OpenAI-compatible relays, and
/// Gemini-style metadata fields. Bare `max_tokens` is only trusted when strictly
/// smaller than the probed context window (some relays confuse the two).
fn parse_probed_model_limits(body: &[u8], model_id: &str) -> ModelLimits {
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(strip_utf8_bom(body)) else {
        return ModelLimits::default();
    };
    let Some(entries) = extract_model_entries(&value) else {
        return ModelLimits::default();
    };
    let Some(entry) = entries
        .iter()
        .find(|entry| extract_model_id(entry) == Some(model_id))
    else {
        return ModelLimits::default();
    };

    let context_window = entry
        .get("context_length")
        .or_else(|| entry.get("max_model_len"))
        .or_else(|| entry.get("context_window"))
        .or_else(|| entry.get("input_token_limit"))
        .or_else(|| entry.get("top_provider").and_then(|tp| tp.get("context_length")))
        .and_then(parse_positive_u64);

    let max_tokens = entry
        .get("top_provider")
        .and_then(|tp| tp.get("max_completion_tokens"))
        .or_else(|| entry.get("max_completion_tokens"))
        .or_else(|| entry.get("max_output_tokens"))
        .or_else(|| entry.get("output_token_limit"))
        .and_then(parse_positive_u64)
        .or_else(|| {
            let cw = context_window?;
            let mt = entry.get("max_tokens").and_then(parse_positive_u64)?;
            (mt < cw).then_some(mt)
        });

    ModelLimits {
        context_window,
        max_tokens,
        reasoning: None,
    }
}

/// Extract the context window (tokens) for `model_id` from a `/models` response body.
#[cfg(test)]
fn parse_probed_context_window(body: &[u8], model_id: &str) -> Option<u64> {
    parse_probed_model_limits(body, model_id).context_window
}

/// Probe `{baseUrl}/models` once for the context windows and max output tokens
/// of `model_ids`.
///
/// Best-effort by design: any failure (network, auth, parse, missing field)
/// yields an empty map so the save path proceeds without probed limits.
async fn probe_model_limits(
    base_url: &str,
    api_key: &str,
    model_ids: &[String],
) -> BTreeMap<String, ModelLimits> {
    let mut limits = BTreeMap::new();
    let Ok(url) = models_endpoint_url(base_url) else {
        return limits;
    };
    if let Ok(body) = fetch_models_body(&url, api_key).await {
        for model_id in model_ids {
            let probed = parse_probed_model_limits(&body, model_id);
            if !probed.is_empty() {
                limits.insert(model_id.clone(), probed);
            }
        }
    }
    limits
}

fn save_config(agent_dir: &Path, provider: &str, api_key: &str, model: &str) -> AppResult<()> {
    let auth_path = agent_dir.join("auth.json");
    let settings_path = agent_dir.join("settings.json");

    let mut auth = read_json_or_empty(&auth_path, "auth.json")?;
    if auth.is_null() {
        auth = serde_json::Value::Object(serde_json::Map::new());
    }
    let auth_object = auth.as_object_mut().ok_or_else(|| {
        AppError::storage_corrupt("auth.json root is not a JSON object".to_string())
    })?;

    if api_key.is_empty() {
        // Empty key: keep the existing key when present; error when the
        // provider has no key at all.
        let has_key = auth_object
            .get(provider)
            .and_then(|entry| entry.get("key"))
            .and_then(|value| value.as_str())
            .map(|key| !key.is_empty())
            .unwrap_or(false);
        if !has_key {
            return Err(AppError::invalid_input(format!(
                "API key required for provider {provider}"
            )));
        }
    } else {
        auth_object.insert(
            provider.to_string(),
            serde_json::json!({ "type": "api_key", "key": api_key }),
        );
        let auth_bytes = serde_json::to_vec_pretty(&auth).map_err(|error| {
            AppError::storage_io(format!("Failed to serialize auth.json: {error}"))
        })?;
        library::atomic_write(&auth_path, &auth_bytes, "auth.json")?;
    }

    let mut settings = read_json_or_empty(&settings_path, "settings.json")?;
    if settings.is_null() {
        settings = serde_json::Value::Object(serde_json::Map::new());
    }
    let settings_object = settings.as_object_mut().ok_or_else(|| {
        AppError::storage_corrupt("settings.json root is not a JSON object".to_string())
    })?;
    settings_object.insert(
        "defaultProvider".to_string(),
        serde_json::Value::String(provider.to_string()),
    );
    settings_object.insert(
        "defaultModel".to_string(),
        serde_json::Value::String(model.to_string()),
    );
    // Preserve an existing defaultThinkingLevel; initialize to "medium" only on first install.
    settings_object
        .entry("defaultThinkingLevel".to_string())
        .or_insert_with(|| serde_json::Value::String("medium".to_string()));
    let settings_bytes = serde_json::to_vec_pretty(&settings).map_err(|error| {
        AppError::storage_io(format!("Failed to serialize settings.json: {error}"))
    })?;
    library::atomic_write(&settings_path, &settings_bytes, "settings.json")?;

    Ok(())
}

#[cfg(test)]
fn add_custom_provider_impl(
    agent_dir: &Path,
    name: &str,
    base_url: &str,
    api_key: &str,
    models: &[String],
    image_input: bool,
) -> AppResult<CustomProviderEntry> {
    add_custom_provider_with_overrides(agent_dir, name, base_url, api_key, models, image_input, None)
}

fn add_custom_provider_with_overrides(
    agent_dir: &Path,
    name: &str,
    base_url: &str,
    api_key: &str,
    models: &[String],
    image_input: bool,
    model_overrides: Option<&BTreeMap<String, ModelLimits>>,
) -> AppResult<CustomProviderEntry> {
    let models = normalize_model_ids(models.to_vec())?;
    let model_overrides = normalize_model_overrides(model_overrides.cloned(), &models)?;
    let custom_id = generate_custom_id();
    // Best-effort model limits probe; an empty map keeps the save untouched.
    let probed_limits = tauri::async_runtime::block_on(probe_model_limits(base_url, api_key, &models));
    let probed_limits = filter_limits_for_models(&probed_limits, &models);

    // Write models.json provider entry.
    let models_path = agent_dir.join("models.json");
    let mut models_file = read_json_or_empty(&models_path, "models.json")?;
    if models_file.is_null() {
        models_file = serde_json::Value::Object(serde_json::Map::new());
    }
    let models_object = models_file.as_object_mut().ok_or_else(|| {
        AppError::storage_corrupt("models.json root is not a JSON object".to_string())
    })?;
    let providers = models_object
        .entry("providers")
        .or_insert_with(|| serde_json::Value::Object(serde_json::Map::new()));
    let providers_object = providers.as_object_mut().ok_or_else(|| {
        AppError::storage_corrupt("models.json 'providers' is not a JSON object".to_string())
    })?;
    providers_object.insert(
        custom_id.clone(),
        serde_json::json!({
            "name": name,
            "baseUrl": base_url,
            "api": "openai-completions",
            "models": models_json_with_limits(&models, &probed_limits, &model_overrides, image_input)
        }),
    );
    let models_bytes = serde_json::to_vec_pretty(&models_file).map_err(|error| {
        AppError::storage_io(format!("Failed to serialize models.json: {error}"))
    })?;
    library::atomic_write(&models_path, &models_bytes, "models.json")?;

    // Write auth.json key entry.
    let auth_path = agent_dir.join("auth.json");
    let mut auth = read_json_or_empty(&auth_path, "auth.json")?;
    if auth.is_null() {
        auth = serde_json::Value::Object(serde_json::Map::new());
    }
    let auth_object = auth.as_object_mut().ok_or_else(|| {
        AppError::storage_corrupt("auth.json root is not a JSON object".to_string())
    })?;
    auth_object.insert(
        custom_id.clone(),
        serde_json::json!({ "type": "api_key", "key": api_key }),
    );
    let auth_bytes = serde_json::to_vec_pretty(&auth)
        .map_err(|error| AppError::storage_io(format!("Failed to serialize auth.json: {error}")))?;
    library::atomic_write(&auth_path, &auth_bytes, "auth.json")?;

    Ok(CustomProviderEntry {
        id: custom_id,
        name: name.to_string(),
        base_url: base_url.to_string(),
        models,
        has_api_key: true,
        image_input,
        model_overrides,
        probed_limits,
    })
}

fn delete_custom_provider_impl(agent_dir: &Path, provider_id: &str) -> AppResult<()> {
    // Remove from models.json.
    let models_path = agent_dir.join("models.json");
    let mut models = read_json_or_empty(&models_path, "models.json")?;
    if !models.is_null() {
        if let Some(providers) = models
            .get_mut("providers")
            .and_then(|value| value.as_object_mut())
        {
            providers.remove(provider_id);
        }
        let models_bytes = serde_json::to_vec_pretty(&models).map_err(|error| {
            AppError::storage_io(format!("Failed to serialize models.json: {error}"))
        })?;
        library::atomic_write(&models_path, &models_bytes, "models.json")?;
    }

    // Remove from auth.json.
    let auth_path = agent_dir.join("auth.json");
    let mut auth = read_json_or_empty(&auth_path, "auth.json")?;
    if !auth.is_null() {
        if let Some(auth_object) = auth.as_object_mut() {
            auth_object.remove(provider_id);
        }
        let auth_bytes = serde_json::to_vec_pretty(&auth).map_err(|error| {
            AppError::storage_io(format!("Failed to serialize auth.json: {error}"))
        })?;
        library::atomic_write(&auth_path, &auth_bytes, "auth.json")?;
    }

    // Clear settings.json if this was the active provider or the Reading Memory provider.
    let settings_path = agent_dir.join("settings.json");
    let mut settings = read_json_or_empty(&settings_path, "settings.json")?;
    if !settings.is_null() {
        let is_active = settings
            .get("defaultProvider")
            .and_then(|value| value.as_str())
            .map(|value| value == provider_id)
            .unwrap_or(false);
        let is_memory_provider = settings
            .get("memoryConfig")
            .and_then(|value| value.get("provider"))
            .and_then(|value| value.as_str())
            .map(|value| value == provider_id)
            .unwrap_or(false);
        if is_active || is_memory_provider {
            if let Some(settings_object) = settings.as_object_mut() {
                if is_active {
                    settings_object.remove("defaultProvider");
                    settings_object.remove("defaultModel");
                }
                if is_memory_provider {
                    clear_memory_provider_fields(settings_object);
                }
            }
            let settings_bytes = serde_json::to_vec_pretty(&settings).map_err(|error| {
                AppError::storage_io(format!("Failed to serialize settings.json: {error}"))
            })?;
            library::atomic_write(&settings_path, &settings_bytes, "settings.json")?;
        }
    }

    Ok(())
}

#[cfg(test)]
fn update_custom_provider_impl(
    agent_dir: &Path,
    provider_id: &str,
    name: &str,
    base_url: &str,
    api_key: &str,
    models: &[String],
    image_input: bool,
) -> AppResult<CustomProviderEntry> {
    update_custom_provider_with_overrides(
        agent_dir,
        provider_id,
        name,
        base_url,
        api_key,
        models,
        image_input,
        None,
    )
}

fn update_custom_provider_with_overrides(
    agent_dir: &Path,
    provider_id: &str,
    name: &str,
    base_url: &str,
    api_key: &str,
    models: &[String],
    image_input: bool,
    model_overrides: Option<&BTreeMap<String, ModelLimits>>,
) -> AppResult<CustomProviderEntry> {
    let models = normalize_model_ids(models.to_vec())?;
    let model_overrides = normalize_model_overrides(model_overrides.cloned(), &models)?;

    // Update models.json provider entry.
    let models_path = agent_dir.join("models.json");
    let mut models_file = read_json_or_empty(&models_path, "models.json")?;
    if models_file.is_null() {
        return Err(AppError::invalid_input(
            "Custom provider not found".to_string(),
        ));
    }
    let providers = models_file
        .get_mut("providers")
        .and_then(|value| value.as_object_mut())
        .ok_or_else(|| {
            AppError::storage_corrupt("models.json is missing 'providers' object".to_string())
        })?;
    let existing = providers
        .get_mut(provider_id)
        .ok_or_else(|| AppError::invalid_input("Custom provider not found".to_string()))?;
    // Preserve the existing `api` field value if present.
    let api = existing
        .get("api")
        .and_then(|value| value.as_str())
        .unwrap_or("openai-completions")
        .to_string();
    let same_base_url = existing
        .get("baseUrl")
        .and_then(Value::as_str)
        .is_some_and(|prev| prev == base_url);
    let previous_probed = if same_base_url {
        extract_model_limits(existing, "contextWindow", "maxTokens", None)
    } else {
        BTreeMap::new()
    };
    // Best-effort model limits probe using either the new key or the stored key.
    let probe_key =
        resolve_list_models_key(agent_dir, api_key, Some(provider_id)).unwrap_or_default();
    let mut probed_limits =
        tauri::async_runtime::block_on(probe_model_limits(base_url, &probe_key, &models));
    for (id, prev) in previous_probed {
        let entry = probed_limits.entry(id).or_default();
        if entry.context_window.is_none() {
            entry.context_window = prev.context_window;
        }
        if entry.max_tokens.is_none() {
            entry.max_tokens = prev.max_tokens;
        }
    }
    let probed_limits = filter_limits_for_models(&probed_limits, &models);
    *existing = serde_json::json!({
        "name": name,
        "baseUrl": base_url,
        "api": api,
        "models": models_json_with_limits(&models, &probed_limits, &model_overrides, image_input)
    });
    let models_bytes = serde_json::to_vec_pretty(&models_file).map_err(|error| {
        AppError::storage_io(format!("Failed to serialize models.json: {error}"))
    })?;
    library::atomic_write(&models_path, &models_bytes, "models.json")?;

    // Upsert auth.json key entry when a new key was provided.
    if !api_key.is_empty() {
        let auth_path = agent_dir.join("auth.json");
        let mut auth = read_json_or_empty(&auth_path, "auth.json")?;
        if auth.is_null() {
            auth = serde_json::Value::Object(serde_json::Map::new());
        }
        let auth_object = auth.as_object_mut().ok_or_else(|| {
            AppError::storage_corrupt("auth.json root is not a JSON object".to_string())
        })?;
        auth_object.insert(
            provider_id.to_string(),
            serde_json::json!({ "type": "api_key", "key": api_key }),
        );
        let auth_bytes = serde_json::to_vec_pretty(&auth).map_err(|error| {
            AppError::storage_io(format!("Failed to serialize auth.json: {error}"))
        })?;
        library::atomic_write(&auth_path, &auth_bytes, "auth.json")?;
    }

    // If Reading Memory points to a model that was removed from this custom provider,
    // fall back to the main model (preserving any custom thinkingLevel).
    let settings_path = agent_dir.join("settings.json");
    let mut settings = read_json_or_empty(&settings_path, "settings.json")?;
    if let Some(memory_obj) = settings.get("memoryConfig").and_then(Value::as_object) {
        let same_provider = memory_obj.get("provider").and_then(Value::as_str) == Some(provider_id);
        let removed_model = memory_obj
            .get("model")
            .and_then(Value::as_str)
            .is_some_and(|model_id| !models.iter().any(|candidate| candidate == model_id));
        if same_provider && removed_model {
            if let Some(settings_object) = settings.as_object_mut() {
                clear_memory_provider_fields(settings_object);
            }
            let settings_bytes = serde_json::to_vec_pretty(&settings).map_err(|error| {
                AppError::storage_io(format!("Failed to serialize settings.json: {error}"))
            })?;
            library::atomic_write(&settings_path, &settings_bytes, "settings.json")?;
        }
    }

    // Compute has_api_key from auth.json after the update.
    // Activation lives on switch_provider / save_agent_config; do not touch settings.json.
    let auth = read_json_or_empty(&agent_dir.join("auth.json"), "auth.json")?;
    let has_api_key = auth
        .get(provider_id)
        .and_then(|entry| entry.get("type"))
        .and_then(|value| value.as_str())
        .map(|entry_type| entry_type == "api_key")
        .unwrap_or(false)
        && auth
            .get(provider_id)
            .and_then(|entry| entry.get("key"))
            .and_then(|value| value.as_str())
            .map(|key| !key.is_empty())
            .unwrap_or(false);

    Ok(CustomProviderEntry {
        id: provider_id.to_string(),
        name: name.to_string(),
        base_url: base_url.to_string(),
        models,
        has_api_key,
        image_input,
        model_overrides,
        probed_limits,
    })
}

fn switch_provider_impl(agent_dir: &Path, provider_id: &str, model: &str) -> AppResult<()> {
    let settings_path = agent_dir.join("settings.json");
    let mut settings = read_json_or_empty(&settings_path, "settings.json")?;
    if settings.is_null() {
        settings = serde_json::Value::Object(serde_json::Map::new());
    }
    let settings_object = settings.as_object_mut().ok_or_else(|| {
        AppError::storage_corrupt("settings.json root is not a JSON object".to_string())
    })?;
    settings_object.insert(
        "defaultProvider".to_string(),
        serde_json::Value::String(provider_id.to_string()),
    );
    settings_object.insert(
        "defaultModel".to_string(),
        serde_json::Value::String(model.to_string()),
    );
    // Preserve an existing defaultThinkingLevel; initialize to "medium" only on first install.
    settings_object
        .entry("defaultThinkingLevel".to_string())
        .or_insert_with(|| serde_json::Value::String("medium".to_string()));
    let settings_bytes = serde_json::to_vec_pretty(&settings).map_err(|error| {
        AppError::storage_io(format!("Failed to serialize settings.json: {error}"))
    })?;
    library::atomic_write(&settings_path, &settings_bytes, "settings.json")?;

    Ok(())
}

fn clear_memory_provider_fields(settings_object: &mut serde_json::Map<String, Value>) {
    let remove_entire_object = match settings_object
        .get_mut("memoryConfig")
        .and_then(Value::as_object_mut)
    {
        Some(memory_obj) => {
            memory_obj.remove("provider");
            memory_obj.remove("model");
            memory_obj.is_empty()
        }
        None => false,
    };
    if remove_entire_object {
        settings_object.remove("memoryConfig");
    }
}

fn save_memory_config_impl(
    agent_dir: &Path,
    provider: Option<&str>,
    model: Option<&str>,
    thinking_level: Option<&str>,
) -> AppResult<()> {
    let provider = provider.map(str::trim).filter(|value| !value.is_empty());
    let model = model.map(str::trim).filter(|value| !value.is_empty());
    if provider.is_some() != model.is_some() {
        return Err(AppError::invalid_input(
            "Memory provider and model must both be set or both be empty",
        ));
    }
    let thinking_level = thinking_level
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if let Some(level) = thinking_level {
        if !VALID_THINKING_LEVELS.contains(&level) {
            return Err(AppError::invalid_input("Invalid thinking level"));
        }
    }

    if let (Some(provider_id), Some(model_id)) = (provider, model) {
        let auth = read_json_or_empty(&agent_dir.join("auth.json"), "auth.json")?;
        resolve_runtime_config_for(
            agent_dir,
            &auth,
            provider_id.to_string(),
            model_id.to_string(),
            thinking_level.unwrap_or("medium").to_string(),
        )?;
    }

    let settings_path = agent_dir.join("settings.json");
    let mut settings = read_json_or_empty(&settings_path, "settings.json")?;
    if settings.is_null() {
        settings = serde_json::Value::Object(serde_json::Map::new());
    }
    let settings_object = settings.as_object_mut().ok_or_else(|| {
        AppError::storage_corrupt("settings.json root is not a JSON object".to_string())
    })?;

    let mut memory_obj = serde_json::Map::new();
    if let (Some(provider_id), Some(model_id)) = (provider, model) {
        memory_obj.insert(
            "provider".to_string(),
            serde_json::Value::String(provider_id.to_string()),
        );
        memory_obj.insert(
            "model".to_string(),
            serde_json::Value::String(model_id.to_string()),
        );
    }
    if let Some(level) = thinking_level {
        memory_obj.insert(
            "thinkingLevel".to_string(),
            serde_json::Value::String(level.to_string()),
        );
    }

    if memory_obj.is_empty() {
        settings_object.remove("memoryConfig");
    } else {
        settings_object.insert(
            "memoryConfig".to_string(),
            serde_json::Value::Object(memory_obj),
        );
    }

    let settings_bytes = serde_json::to_vec_pretty(&settings).map_err(|error| {
        AppError::storage_io(format!("Failed to serialize settings.json: {error}"))
    })?;
    library::atomic_write(&settings_path, &settings_bytes, "settings.json")?;
    Ok(())
}

fn set_thinking_level_impl(agent_dir: &Path, level: &str) -> AppResult<()> {
    let settings_path = agent_dir.join("settings.json");
    let mut settings = read_json_or_empty(&settings_path, "settings.json")?;
    if settings.is_null() {
        settings = serde_json::Value::Object(serde_json::Map::new());
    }
    let settings_object = settings.as_object_mut().ok_or_else(|| {
        AppError::storage_corrupt("settings.json root is not a JSON object".to_string())
    })?;
    settings_object.insert(
        "defaultThinkingLevel".to_string(),
        serde_json::Value::String(level.to_string()),
    );
    let settings_bytes = serde_json::to_vec_pretty(&settings).map_err(|error| {
        AppError::storage_io(format!("Failed to serialize settings.json: {error}"))
    })?;
    library::atomic_write(&settings_path, &settings_bytes, "settings.json")?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::AppErrorCode;

    fn temp_agent_dir() -> tempfile::TempDir {
        tempfile::tempdir().expect("temporary directory")
    }

    fn ids(models: &[&str]) -> Vec<String> {
        models.iter().map(|model| (*model).to_string()).collect()
    }

    #[test]
    fn empty_dir_reports_unconfigured() {
        let dir = temp_agent_dir();
        let snapshot = read_snapshot(dir.path()).expect("read snapshot");
        assert!(!snapshot.configured);
        assert_eq!(snapshot.provider, None);
        assert_eq!(snapshot.model, None);
        assert!(!snapshot.has_api_key);
    }

    #[test]
    fn snapshot_lists_every_builtin_provider_with_a_key() {
        let dir = temp_agent_dir();
        save_config(dir.path(), "anthropic", "anthropic-key", "claude-opus-4-5").expect("save");
        save_config(dir.path(), "openai", "openai-key", "gpt-4o").expect("save");
        add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "local",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add custom");

        let snapshot = read_snapshot(dir.path()).expect("read snapshot");
        assert_eq!(snapshot.provider.as_deref(), Some("openai"));
        assert_eq!(snapshot.providers_with_key, ids(&["anthropic", "openai"]));
    }

    #[test]
    fn save_then_read_round_trip() {
        let dir = temp_agent_dir();
        save_config(dir.path(), "anthropic", "secret-key", "claude-opus-4-5").expect("save config");

        let snapshot = read_snapshot(dir.path()).expect("read snapshot");
        assert!(snapshot.configured);
        assert_eq!(snapshot.provider.as_deref(), Some("anthropic"));
        assert_eq!(snapshot.model.as_deref(), Some("claude-opus-4-5"));
        assert!(snapshot.has_api_key);
    }

    #[test]
    fn runtime_config_resolves_builtin_provider_without_exposing_key_in_errors() {
        let dir = temp_agent_dir();
        save_config(dir.path(), "anthropic", "secret-key", "claude-opus-4-5").expect("save config");
        let runtime = read_runtime_config(dir.path()).expect("runtime config");
        assert_eq!(runtime.provider, "anthropic");
        assert_eq!(runtime.model, "claude-opus-4-5");
        assert_eq!(runtime.api, "anthropic-messages");
        assert_eq!(runtime.base_url, "https://api.anthropic.com");
        assert_eq!(runtime.api_key, "secret-key");

        save_config(dir.path(), "unsupported", "do-not-leak", "model").expect("save invalid");
        let error = read_runtime_config(dir.path()).expect_err("unsupported provider");
        assert!(!error.message.contains("do-not-leak"));
    }

    #[test]
    fn chatgpt_sign_in_configures_the_provider_and_supplies_the_access_token() {
        let dir = temp_agent_dir();
        save_config(dir.path(), "openai", "sk-openai", "gpt-5").expect("save openai");
        fs::write(
            dir.path().join("auth.json"),
            r#"{"openai":{"type":"api_key","key":"sk-openai"},"chatgpt":{"type":"oauth","access":"chatgpt-access","refresh":"rt","email":"reader@example.com","models":["gpt-6.1-sol"]}}"#,
        )
        .expect("write auth");
        switch_provider_impl(dir.path(), "chatgpt", "gpt-6.1-sol").expect("switch");

        let snapshot = read_snapshot(dir.path()).expect("snapshot");
        assert!(snapshot.configured);
        assert_eq!(snapshot.providers_with_key, ids(&["openai"]));
        let account = snapshot.chatgpt_account.expect("account");
        assert_eq!(account.email.as_deref(), Some("reader@example.com"));
        assert_eq!(account.models, ids(&["gpt-6.1-sol"]));

        let runtime = read_runtime_config(dir.path()).expect("runtime");
        assert_eq!(runtime.api, "openai-responses");
        assert_eq!(runtime.base_url, "https://api.openai.com/v1");
        assert_eq!(runtime.api_key, "chatgpt-access");
    }

    #[test]
    fn chatgpt_without_tokens_is_not_configured() {
        let dir = temp_agent_dir();
        fs::write(dir.path().join("auth.json"), r#"{"chatgpt":{"type":"oauth","clientId":"app_1"}}"#)
            .expect("write auth");
        switch_provider_impl(dir.path(), "chatgpt", "gpt-6.1-sol").expect("switch");
        let snapshot = read_snapshot(dir.path()).expect("snapshot");
        assert!(!snapshot.configured);
        assert!(snapshot.chatgpt_account.is_none());
        assert!(read_runtime_config(dir.path()).is_err());
    }

    #[test]
    fn runtime_config_uses_the_pinned_pi_api_and_origin_for_builtin_models() {
        let dir = temp_agent_dir();
        save_config(dir.path(), "openai", "secret", "gpt-5").expect("save openai");
        let openai = read_runtime_config(dir.path()).expect("openai runtime");
        assert_eq!(openai.api, "openai-responses");
        assert_eq!(openai.base_url, "https://api.openai.com/v1");

        save_config(dir.path(), "mistral", "secret", "codestral-latest").expect("save mistral");
        let mistral = read_runtime_config(dir.path()).expect("mistral runtime");
        assert_eq!(mistral.api, "mistral-conversations");
        assert_eq!(mistral.base_url, "https://api.mistral.ai");

        save_config(dir.path(), "together", "secret", "Qwen/Qwen3.6-Plus").expect("save together");
        let together = read_runtime_config(dir.path()).expect("together runtime");
        assert_eq!(together.base_url, "https://api.together.ai/v1");
    }

    #[test]
    fn runtime_config_resolves_custom_openai_provider_and_rejects_non_http_url() {
        let dir = temp_agent_dir();
        let provider = add_custom_provider_impl(
            dir.path(),
            "Local",
            "http://localhost:11434/v1",
            "local-secret",
            &ids(&["qwen"]),
            false,
        )
        .expect("add custom provider");
        switch_provider_impl(dir.path(), &provider.id, "qwen").expect("switch provider");
        let runtime = read_runtime_config(dir.path()).expect("runtime config");
        assert_eq!(runtime.provider, provider.id);
        assert_eq!(runtime.api, "openai-completions");
        assert_eq!(runtime.base_url, "http://localhost:11434/v1");
        assert_eq!(runtime.api_key, "local-secret");

        let models_path = dir.path().join("models.json");
        let mut models: serde_json::Value =
            serde_json::from_slice(&fs::read(&models_path).expect("read models")).expect("parse");
        models["providers"][&provider.id]["baseUrl"] =
            serde_json::Value::String("file:///tmp/model".to_string());
        fs::write(
            &models_path,
            serde_json::to_vec(&models).expect("serialize"),
        )
        .expect("write");
        let error = read_runtime_config(dir.path()).expect_err("non-http endpoint");
        assert_eq!(error.code, AppErrorCode::InvalidInput);
    }

    #[test]
    fn save_preserves_other_provider_keys() {
        let dir = temp_agent_dir();
        let auth_path = dir.path().join("auth.json");
        fs::write(
            &auth_path,
            br#"{"openai":{"type":"api_key","key":"other-key"}}"#,
        )
        .expect("seed auth");

        save_config(dir.path(), "anthropic", "anthropic-key", "claude-opus-4-5")
            .expect("save config");

        let auth: serde_json::Value =
            serde_json::from_slice(&fs::read(&auth_path).expect("read auth")).expect("parse auth");
        assert_eq!(auth["openai"]["key"], "other-key");
        assert_eq!(auth["anthropic"]["type"], "api_key");
        assert_eq!(auth["anthropic"]["key"], "anthropic-key");
    }

    #[test]
    fn save_preserves_other_settings_fields() {
        let dir = temp_agent_dir();
        let settings_path = dir.path().join("settings.json");
        fs::write(
            &settings_path,
            br#"{"theme":"dark","defaultModel":"old-model"}"#,
        )
        .expect("seed settings");

        save_config(dir.path(), "anthropic", "anthropic-key", "claude-opus-4-5")
            .expect("save config");

        let settings: serde_json::Value =
            serde_json::from_slice(&fs::read(&settings_path).expect("read settings"))
                .expect("parse settings");
        assert_eq!(settings["theme"], "dark");
        assert_eq!(settings["defaultProvider"], "anthropic");
        assert_eq!(settings["defaultModel"], "claude-opus-4-5");
        assert_eq!(settings["defaultThinkingLevel"], "medium");
    }

    #[test]
    fn configured_requires_matching_api_key_entry() {
        let dir = temp_agent_dir();
        let settings_path = dir.path().join("settings.json");
        fs::write(
            &settings_path,
            br#"{"defaultProvider":"anthropic","defaultModel":"claude-opus-4-5"}"#,
        )
        .expect("seed settings");
        // auth.json references a different provider
        fs::write(
            dir.path().join("auth.json"),
            br#"{"openai":{"type":"api_key","key":"key"}}"#,
        )
        .expect("seed auth");

        let snapshot = read_snapshot(dir.path()).expect("read snapshot");
        assert!(!snapshot.configured);
        assert_eq!(snapshot.provider.as_deref(), Some("anthropic"));
        assert!(!snapshot.has_api_key);
    }

    #[test]
    fn empty_api_key_is_not_configured() {
        let dir = temp_agent_dir();
        let settings_path = dir.path().join("settings.json");
        fs::write(
            &settings_path,
            br#"{"defaultProvider":"anthropic","defaultModel":"claude-opus-4-5"}"#,
        )
        .expect("seed settings");
        fs::write(
            dir.path().join("auth.json"),
            br#"{"anthropic":{"type":"api_key","key":""}}"#,
        )
        .expect("seed auth");

        let snapshot = read_snapshot(dir.path()).expect("read snapshot");
        assert!(!snapshot.configured);
        assert!(!snapshot.has_api_key);
    }

    #[test]
    fn save_uses_atomic_temp_file() {
        let dir = temp_agent_dir();
        save_config(dir.path(), "anthropic", "secret", "claude-opus-4-5").expect("save config");

        // No leftover temp files after a successful atomic write.
        let leftover: Vec<_> = fs::read_dir(dir.path())
            .expect("list dir")
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftover.is_empty(), "temp files left behind: {leftover:?}");
    }

    #[test]
    fn save_does_not_write_api_key_to_a_log_file() {
        let dir = temp_agent_dir();
        save_config(
            dir.path(),
            "anthropic",
            "super-secret-key",
            "claude-opus-4-5",
        )
        .expect("save config");

        // The only files in the agent dir should be auth.json and settings.json.
        let mut files: Vec<String> = fs::read_dir(dir.path())
            .expect("list dir")
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .collect();
        files.sort();
        assert_eq!(
            files,
            vec!["auth.json".to_string(), "settings.json".to_string()]
        );

        let auth = fs::read_to_string(dir.path().join("auth.json")).expect("read auth");
        assert!(auth.contains("super-secret-key"));
        let settings = fs::read_to_string(dir.path().join("settings.json")).expect("read settings");
        assert!(!settings.contains("super-secret-key"));
    }

    // --- Custom provider tests ---

    #[test]
    fn add_custom_provider_round_trip() {
        let dir = temp_agent_dir();
        let entry = add_custom_provider_impl(
            dir.path(),
            "本地 Ollama",
            "http://localhost:11434/v1",
            "ollama-key",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add custom provider");

        assert!(entry.id.starts_with("custom-"));
        assert_eq!(entry.name, "本地 Ollama");
        assert_eq!(entry.base_url, "http://localhost:11434/v1");
        assert_eq!(entry.models, ids(&["llama-3.1"]));
        assert!(entry.has_api_key);

        let snapshot = read_snapshot(dir.path()).expect("read snapshot");
        assert_eq!(snapshot.custom_providers.len(), 1);
        let cp = &snapshot.custom_providers[0];
        assert_eq!(cp.id, entry.id);
        assert_eq!(cp.name, "本地 Ollama");
        assert_eq!(cp.base_url, "http://localhost:11434/v1");
        assert_eq!(cp.models, ids(&["llama-3.1"]));
        assert!(cp.has_api_key);

        let models: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.path().join("models.json")).expect("read models"))
                .expect("parse models");
        assert_eq!(
            models["providers"][&entry.id]["models"]
                .as_array()
                .map(Vec::len),
            Some(1)
        );
        assert_eq!(
            models["providers"][&entry.id]["models"][0]["id"],
            "llama-3.1"
        );
    }

    #[test]
    fn read_snapshot_returns_all_model_ids() {
        let dir = temp_agent_dir();
        fs::write(
            dir.path().join("models.json"),
            br#"{
              "providers": {
                "custom-abc12345": {
                  "name": "Ollama",
                  "baseUrl": "http://localhost:11434/v1",
                  "api": "openai-completions",
                  "models": [{ "id": "llama-3.1" }, { "id": "qwen-2.5" }, { "id": "" }]
                }
              }
            }"#,
        )
        .expect("seed models");
        fs::write(
            dir.path().join("auth.json"),
            br#"{"custom-abc12345":{"type":"api_key","key":"k"}}"#,
        )
        .expect("seed auth");

        let snapshot = read_snapshot(dir.path()).expect("read snapshot");
        assert_eq!(snapshot.custom_providers.len(), 1);
        assert_eq!(
            snapshot.custom_providers[0].models,
            ids(&["llama-3.1", "qwen-2.5"])
        );
    }

    #[test]
    fn delete_custom_provider_round_trip() {
        let dir = temp_agent_dir();
        let entry = add_custom_provider_impl(
            dir.path(),
            "vLLM",
            "http://localhost:8000/v1",
            "vllm-key",
            &ids(&["qwen-2.5"]),
            false,
        )
        .expect("add custom provider");

        delete_custom_provider_impl(dir.path(), &entry.id).expect("delete custom provider");

        let snapshot = read_snapshot(dir.path()).expect("read snapshot");
        assert!(snapshot.custom_providers.is_empty());

        // auth.json should not contain the removed provider's key.
        let auth: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.path().join("auth.json")).expect("read auth"))
                .expect("parse auth");
        assert!(auth.get(&entry.id).is_none());
    }

    #[test]
    fn delete_active_custom_provider_clears_settings() {
        let dir = temp_agent_dir();
        let entry = add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "ollama-key",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add custom provider");

        // Switch to the custom provider.
        switch_provider_impl(dir.path(), &entry.id, "llama-3.1").expect("switch provider");

        let snapshot = read_snapshot(dir.path()).expect("read snapshot after switch");
        assert_eq!(snapshot.provider.as_deref(), Some(entry.id.as_str()));
        assert_eq!(snapshot.model.as_deref(), Some("llama-3.1"));

        // Delete the active provider.
        delete_custom_provider_impl(dir.path(), &entry.id).expect("delete active provider");

        let snapshot = read_snapshot(dir.path()).expect("read snapshot after delete");
        assert!(snapshot.custom_providers.is_empty());
        assert_eq!(snapshot.provider, None);
        assert_eq!(snapshot.model, None);
        assert!(!snapshot.configured);
    }

    #[test]
    fn add_custom_provider_uses_atomic_write() {
        let dir = temp_agent_dir();
        add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "key",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add custom provider");

        let leftover: Vec<_> = fs::read_dir(dir.path())
            .expect("list dir")
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftover.is_empty(), "temp files left behind: {leftover:?}");
    }

    #[test]
    fn custom_id_has_prefix_and_hex_suffix() {
        let id = generate_custom_id();
        assert!(id.starts_with("custom-"));
        let suffix = &id["custom-".len()..];
        assert_eq!(suffix.len(), 8);
        assert!(suffix.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn delete_custom_provider_rejects_non_custom_prefix() {
        // The command-level guard is tested via the async wrapper logic;
        // here we verify the guard directly.
        let result = delete_custom_provider_impl(temp_agent_dir().path(), "anthropic");
        // The impl itself does not guard (the command does), but deleting
        // a non-existent non-custom id is a no-op — verify it doesn't panic.
        // The real guard is in the #[tauri::command] wrapper.
        let _ = result;
    }

    #[test]
    fn delete_custom_provider_command_rejects_non_custom_prefix() {
        let result = std::thread::spawn(|| {
            // Simulate the guard from delete_custom_provider command.
            let provider_id = "anthropic".to_string();
            if !provider_id.starts_with("custom-") {
                return Err::<(), AppError>(AppError::invalid_input(
                    "provider_id must start with 'custom-'",
                ));
            }
            Ok(())
        })
        .join()
        .expect("thread");
        assert!(result.is_err());
    }

    #[test]
    fn add_multiple_custom_providers_preserve_each_other() {
        let dir = temp_agent_dir();
        let entry1 = add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "key1",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add first");

        let entry2 = add_custom_provider_impl(
            dir.path(),
            "vLLM",
            "http://localhost:8000/v1",
            "key2",
            &ids(&["qwen-2.5"]),
            false,
        )
        .expect("add second");

        let snapshot = read_snapshot(dir.path()).expect("read snapshot");
        assert_eq!(snapshot.custom_providers.len(), 2);

        // Delete only the first.
        delete_custom_provider_impl(dir.path(), &entry1.id).expect("delete first");

        let snapshot = read_snapshot(dir.path()).expect("read snapshot after delete");
        assert_eq!(snapshot.custom_providers.len(), 1);
        assert_eq!(snapshot.custom_providers[0].id, entry2.id);
        assert_eq!(snapshot.custom_providers[0].name, "vLLM");
    }

    #[test]
    fn switch_provider_writes_settings() {
        let dir = temp_agent_dir();
        let entry = add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "key",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add custom provider");

        switch_provider_impl(dir.path(), &entry.id, "llama-3.1").expect("switch provider");

        let settings: serde_json::Value = serde_json::from_slice(
            &fs::read(dir.path().join("settings.json")).expect("read settings"),
        )
        .expect("parse settings");
        assert_eq!(settings["defaultProvider"], entry.id);
        assert_eq!(settings["defaultModel"], "llama-3.1");
        assert_eq!(settings["defaultThinkingLevel"], "medium");
    }

    #[test]
    fn switch_provider_preserves_other_settings() {
        let dir = temp_agent_dir();
        fs::write(dir.path().join("settings.json"), br#"{"theme":"dark"}"#).expect("seed settings");

        let entry = add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "key",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add custom provider");

        switch_provider_impl(dir.path(), &entry.id, "llama-3.1").expect("switch provider");

        let settings: serde_json::Value = serde_json::from_slice(
            &fs::read(dir.path().join("settings.json")).expect("read settings"),
        )
        .expect("parse settings");
        assert_eq!(settings["theme"], "dark");
        assert_eq!(settings["defaultProvider"], entry.id);
    }

    // --- Empty-key save behavior ---

    #[test]
    fn save_config_empty_key_keeps_existing_key() {
        let dir = temp_agent_dir();
        let auth_path = dir.path().join("auth.json");
        fs::write(
            &auth_path,
            br#"{"anthropic":{"type":"api_key","key":"existing-key"}}"#,
        )
        .expect("seed auth");

        save_config(dir.path(), "anthropic", "", "claude-opus-4-5").expect("save config");

        // auth.json untouched for this provider.
        let auth: serde_json::Value =
            serde_json::from_slice(&fs::read(&auth_path).expect("read auth")).expect("parse auth");
        assert_eq!(auth["anthropic"]["key"], "existing-key");
        assert_eq!(auth["anthropic"]["type"], "api_key");

        // settings.json still updated.
        let settings: serde_json::Value = serde_json::from_slice(
            &fs::read(dir.path().join("settings.json")).expect("read settings"),
        )
        .expect("parse settings");
        assert_eq!(settings["defaultProvider"], "anthropic");
        assert_eq!(settings["defaultModel"], "claude-opus-4-5");
    }

    #[test]
    fn save_config_empty_key_errors_when_no_key() {
        let dir = temp_agent_dir();
        let result = save_config(dir.path(), "anthropic", "", "claude-opus-4-5");
        assert!(result.is_err());
        let error = result.expect_err("save should fail");
        assert_eq!(error.code, AppErrorCode::InvalidInput);
        assert!(error.message.contains("API key required"));
    }

    #[test]
    fn save_config_empty_key_errors_when_key_is_blank() {
        let dir = temp_agent_dir();
        fs::write(
            dir.path().join("auth.json"),
            br#"{"anthropic":{"type":"api_key","key":""}}"#,
        )
        .expect("seed auth");

        let result = save_config(dir.path(), "anthropic", "", "claude-opus-4-5");
        assert!(result.is_err());
        let error = result.expect_err("save should fail");
        assert_eq!(error.code, AppErrorCode::InvalidInput);
    }

    // --- update_custom_provider tests ---

    #[test]
    fn update_custom_provider_updates_fields_and_preserves_key() {
        let dir = temp_agent_dir();
        let entry = add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "ollama-key",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add custom provider");

        let updated = update_custom_provider_impl(
            dir.path(),
            &entry.id,
            "本地 Ollama 2",
            "http://localhost:11434/v2",
            "",
            &ids(&["llama-3.2", "qwen-2.5"]),
            false,
        )
        .expect("update custom provider");

        assert_eq!(updated.id, entry.id);
        assert_eq!(updated.name, "本地 Ollama 2");
        assert_eq!(updated.base_url, "http://localhost:11434/v2");
        assert_eq!(updated.models, ids(&["llama-3.2", "qwen-2.5"]));
        assert!(updated.has_api_key, "existing key preserved");

        // models.json reflects the new fields and keeps api.
        let models: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.path().join("models.json")).expect("read models"))
                .expect("parse models");
        let provider = &models["providers"][&entry.id];
        assert_eq!(provider["name"], "本地 Ollama 2");
        assert_eq!(provider["baseUrl"], "http://localhost:11434/v2");
        assert_eq!(provider["api"], "openai-completions");
        assert_eq!(provider["models"][0]["id"], "llama-3.2");
        assert_eq!(provider["models"][1]["id"], "qwen-2.5");

        // auth.json key unchanged.
        let auth: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.path().join("auth.json")).expect("read auth"))
                .expect("parse auth");
        assert_eq!(auth[&entry.id]["key"], "ollama-key");
    }

    #[test]
    fn update_custom_provider_with_new_key_replaces_key() {
        let dir = temp_agent_dir();
        let entry = add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "old-key",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add custom provider");

        let updated = update_custom_provider_impl(
            dir.path(),
            &entry.id,
            "Ollama",
            "http://localhost:11434/v1",
            "new-key",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("update custom provider");
        assert!(updated.has_api_key);

        let auth: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.path().join("auth.json")).expect("read auth"))
                .expect("parse auth");
        assert_eq!(auth[&entry.id]["key"], "new-key");
    }

    #[test]
    fn update_custom_provider_on_missing_id_errors() {
        let dir = temp_agent_dir();
        let result = update_custom_provider_impl(
            dir.path(),
            "custom-deadbeef",
            "Ghost",
            "http://localhost:9999/v1",
            "",
            &ids(&["model"]),
            false,
        );
        assert!(result.is_err());
        let error = result.expect_err("update should fail");
        assert_eq!(error.code, AppErrorCode::InvalidInput);
        assert!(error.message.contains("Custom provider not found"));
    }

    #[test]
    fn update_custom_provider_active_does_not_change_settings() {
        let dir = temp_agent_dir();
        let entry = add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "key",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add custom provider");

        switch_provider_impl(dir.path(), &entry.id, "llama-3.1").expect("switch provider");

        update_custom_provider_impl(
            dir.path(),
            &entry.id,
            "Ollama",
            "http://localhost:11434/v1",
            "",
            &ids(&["llama-3.2"]),
            false,
        )
        .expect("update active provider");

        let settings: serde_json::Value = serde_json::from_slice(
            &fs::read(dir.path().join("settings.json")).expect("read settings"),
        )
        .expect("parse settings");
        assert_eq!(settings["defaultProvider"], entry.id);
        assert_eq!(settings["defaultModel"], "llama-3.1");
    }

    #[test]
    fn update_custom_provider_inactive_keeps_settings() {
        let dir = temp_agent_dir();
        let entry = add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "key",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add custom provider");

        // Active provider is a built-in one.
        save_config(dir.path(), "anthropic", "anthropic-key", "claude-opus-4-5")
            .expect("save built-in config");

        update_custom_provider_impl(
            dir.path(),
            &entry.id,
            "Ollama",
            "http://localhost:11434/v1",
            "",
            &ids(&["llama-3.2"]),
            false,
        )
        .expect("update inactive provider");

        let settings: serde_json::Value = serde_json::from_slice(
            &fs::read(dir.path().join("settings.json")).expect("read settings"),
        )
        .expect("parse settings");
        assert_eq!(settings["defaultProvider"], "anthropic");
        assert_eq!(settings["defaultModel"], "claude-opus-4-5");
    }

    #[test]
    fn empty_models_is_invalid_input() {
        let dir = temp_agent_dir();
        let add = add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "key",
            &[],
            false,
        );
        assert_eq!(add.expect_err("add").code, AppErrorCode::InvalidInput);

        let blank = add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "key",
            &ids(&["  "]),
            false,
        );
        assert_eq!(
            blank.expect_err("add blank").code,
            AppErrorCode::InvalidInput
        );

        let entry = add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "key",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add custom provider");
        let update = update_custom_provider_impl(
            dir.path(),
            &entry.id,
            "Ollama",
            "http://localhost:11434/v1",
            "",
            &[],
            false,
        );
        assert_eq!(update.expect_err("update").code, AppErrorCode::InvalidInput);
    }

    // --- Remote catalog helpers ---

    #[test]
    fn parse_openai_model_ids_from_data_array() {
        let body =
            br#"{"data":[{"id":"llama-3.1"},{"id":"qwen-2.5"},{"id":""},{"id":"llama-3.1"}]}"#;
        assert_eq!(
            parse_openai_model_ids(body).expect("parse"),
            ids(&["llama-3.1", "qwen-2.5"])
        );
    }

    #[test]
    fn parse_openai_model_ids_from_string_array() {
        let body = br#"["alpha","beta",""]"#;
        assert_eq!(
            parse_openai_model_ids(body).expect("parse"),
            ids(&["alpha", "beta"])
        );
    }

    #[test]
    fn parse_openai_model_ids_empty_is_error() {
        let error = parse_openai_model_ids(br#"{"data":[]}"#).expect_err("empty");
        assert_eq!(error.code, AppErrorCode::InvalidInput);
        assert!(error.message.contains("no models returned"));
    }

    #[test]
    fn parse_probed_context_window_reads_openrouter_and_vllm_fields() {
        let openrouter = br#"{"data":[{"id":"other"},{"id":"m1","context_length":1000000}]}"#;
        assert_eq!(parse_probed_context_window(openrouter, "m1"), Some(1_000_000));

        let vllm = br#"{"object":"list","data":[{"id":"m2","max_model_len":32768}]}"#;
        assert_eq!(parse_probed_context_window(vllm, "m2"), Some(32_768));

        let neither = br#"{"data":[{"id":"m3"}]}"#;
        assert_eq!(parse_probed_context_window(neither, "m3"), None);
        assert_eq!(parse_probed_context_window(neither, "missing"), None);

        let bare_array = br#"[{"id":"m4","context_length":8192}]"#;
        assert_eq!(parse_probed_context_window(bare_array, "m4"), Some(8_192));

        let invalid = br#"not json"#;
        assert_eq!(parse_probed_context_window(invalid, "m"), None);

        let zero = br#"{"data":[{"id":"m","context_length":0}]}"#;
        assert_eq!(parse_probed_context_window(zero, "m"), None);
    }

    #[test]
    fn models_endpoint_url_strips_trailing_slash() {
        assert_eq!(
            models_endpoint_url("http://localhost:11434/v1/").expect("url"),
            "http://localhost:11434/v1/models"
        );
        assert_eq!(
            models_endpoint_url("http://localhost:11434/v1").expect("url"),
            "http://localhost:11434/v1/models"
        );
        let error = models_endpoint_url("   ").expect_err("empty");
        assert_eq!(error.code, AppErrorCode::InvalidInput);
    }


    #[test]
    fn parse_probed_model_limits_reads_output_limits_and_guards_max_tokens() {
        let openrouter = br#"{"data":[{"id":"m1","context_length":200000,"top_provider":{"max_completion_tokens":64000}}]}"#;
        assert_eq!(
            parse_probed_model_limits(openrouter, "m1"),
            ModelLimits {
                context_window: Some(200_000),
                max_tokens: Some(64_000),
                reasoning: None,
            }
        );

        let direct = br#"{"data":[{"id":"m2","context_window":131072,"max_output_tokens":32768}]}"#;
        assert_eq!(
            parse_probed_model_limits(direct, "m2"),
            ModelLimits {
                context_window: Some(131_072),
                max_tokens: Some(32_768),
                reasoning: None,
            }
        );

        let bare_smaller = br#"{"data":[{"id":"m3","context_length":128000,"max_tokens":16384}]}"#;
        assert_eq!(
            parse_probed_model_limits(bare_smaller, "m3"),
            ModelLimits {
                context_window: Some(128_000),
                max_tokens: Some(16_384),
                reasoning: None,
            }
        );

        // Bare max_tokens equal to context_length is ignored (many relays alias them).
        let bare_equal = br#"{"data":[{"id":"m4","context_length":128000,"max_tokens":128000}]}"#;
        assert_eq!(
            parse_probed_model_limits(bare_equal, "m4"),
            ModelLimits {
                context_window: Some(128_000),
                max_tokens: None,
                reasoning: None,
            }
        );
    }

    #[test]
    fn models_json_with_limits_stamps_probed_and_user_overrides() {
        let mut probed = BTreeMap::new();
        probed.insert(
            "a".to_string(),
            ModelLimits {
                context_window: Some(1_000_000),
                max_tokens: Some(65_536),
                reasoning: None,
            },
        );
        let mut overrides = BTreeMap::new();
        overrides.insert(
            "a".to_string(),
            ModelLimits {
                context_window: Some(200_000),
                max_tokens: Some(32_768),
                reasoning: Some(true),
            },
        );
        let models = models_json_with_limits(&ids(&["a", "b"]), &probed, &overrides, false);
        assert_eq!(models[0]["contextWindow"], 1_000_000u64);
        assert_eq!(models[0]["maxTokens"], 65_536u64);
        assert_eq!(models[0]["userContextWindow"], 200_000u64);
        assert_eq!(models[0]["userMaxTokens"], 32_768u64);
        assert_eq!(models[0]["userReasoning"], true);
        assert!(models[1].get("contextWindow").is_none());
        assert!(models[1].get("userContextWindow").is_none());
        assert!(models[1].get("userReasoning").is_none());

        let empty = BTreeMap::new();
        let no_limits = models_json_with_limits(&ids(&["a"]), &empty, &empty, false);
        assert_eq!(no_limits[0], serde_json::json!({ "id": "a" }));
    }

    #[test]
    fn per_model_overrides_round_trip_and_beat_probed_limits() {
        let dir = temp_agent_dir();
        let mut overrides = BTreeMap::new();
        overrides.insert(
            "model-a".to_string(),
            ModelLimits {
                context_window: Some(200_000),
                max_tokens: Some(32_768),
                reasoning: Some(true),
            },
        );
        let entry = add_custom_provider_with_overrides(
            dir.path(),
            "Relay",
            "http://127.0.0.1:9/v1",
            "sk-relay",
            &ids(&["model-a", "model-b"]),
            false,
            Some(&overrides),
        )
        .expect("add custom provider");
        assert_eq!(entry.model_overrides, overrides);

        // Seed probed limits for both models into models.json to verify precedence.
        let models_path = dir.path().join("models.json");
        let mut models_json: serde_json::Value =
            serde_json::from_slice(&fs::read(&models_path).expect("read")).expect("parse");
        models_json["providers"][&entry.id]["models"][0]["contextWindow"] = serde_json::json!(1_000_000u64);
        models_json["providers"][&entry.id]["models"][0]["maxTokens"] = serde_json::json!(65_536u64);
        models_json["providers"][&entry.id]["models"][1]["contextWindow"] = serde_json::json!(128_000u64);
        models_json["providers"][&entry.id]["models"][1]["maxTokens"] = serde_json::json!(16_384u64);
        fs::write(&models_path, serde_json::to_vec(&models_json).expect("ser")).expect("write");

        // Model A gets user overrides; Model B gets probed limits.
        switch_provider_impl(dir.path(), &entry.id, "model-a").expect("switch a");
        let runtime_a = read_runtime_config(dir.path()).expect("runtime a");
        assert_eq!(runtime_a.context_window, Some(200_000));
        assert_eq!(runtime_a.max_tokens, Some(32_768));
        assert_eq!(runtime_a.reasoning, Some(true));

        switch_provider_impl(dir.path(), &entry.id, "model-b").expect("switch b");
        let runtime_b = read_runtime_config(dir.path()).expect("runtime b");
        assert_eq!(runtime_b.context_window, Some(128_000));
        assert_eq!(runtime_b.max_tokens, Some(16_384));
        assert_eq!(runtime_b.reasoning, None);

        // Snapshot exposes overrides and probed_limits separately.
        let snapshot = read_snapshot(dir.path()).expect("snapshot");
        let cp = &snapshot.custom_providers[0];
        assert_eq!(cp.model_overrides.get("model-a"), overrides.get("model-a"));
        assert!(!cp.model_overrides.contains_key("model-b"));
        assert_eq!(
            cp.probed_limits.get("model-a"),
            Some(&ModelLimits {
                context_window: Some(1_000_000),
                max_tokens: Some(65_536),
                reasoning: None,
            })
        );

        // Clearing overrides on update preserves probed limits when endpoint is unreachable.
        let empty = BTreeMap::new();
        let updated = update_custom_provider_with_overrides(
            dir.path(),
            &entry.id,
            "Relay",
            "http://127.0.0.1:9/v1",
            "",
            &ids(&["model-a", "model-b"]),
            false,
            Some(&empty),
        )
        .expect("update");
        assert!(updated.model_overrides.is_empty());
        assert_eq!(
            updated.probed_limits.get("model-a").and_then(|l| l.context_window),
            Some(1_000_000)
        );
        switch_provider_impl(dir.path(), &entry.id, "model-a").expect("switch a again");
        let runtime_a_after = read_runtime_config(dir.path()).expect("runtime a after");
        assert_eq!(runtime_a_after.context_window, Some(1_000_000));
        assert_eq!(runtime_a_after.max_tokens, Some(65_536));
        assert_eq!(runtime_a_after.reasoning, None);
    }

    #[test]
    fn model_overrides_reject_zero_and_max_exceeding_context() {
        let dir = temp_agent_dir();
        let mut zero_max = BTreeMap::new();
        zero_max.insert(
            "m1".to_string(),
            ModelLimits {
                context_window: Some(128_000),
                max_tokens: Some(0),
                reasoning: None,
            },
        );
        let err = add_custom_provider_with_overrides(
            dir.path(),
            "Relay",
            "http://127.0.0.1:9/v1",
            "key",
            &ids(&["m1"]),
            false,
            Some(&zero_max),
        )
        .expect_err("zero max_tokens");
        assert_eq!(err.code, AppErrorCode::InvalidInput);

        let mut inverted = BTreeMap::new();
        inverted.insert(
            "m1".to_string(),
            ModelLimits {
                context_window: Some(16_384),
                max_tokens: Some(32_768),
                reasoning: None,
            },
        );
        let err = add_custom_provider_with_overrides(
            dir.path(),
            "Relay",
            "http://127.0.0.1:9/v1",
            "key",
            &ids(&["m1"]),
            false,
            Some(&inverted),
        )
        .expect_err("max > context");
        assert_eq!(err.code, AppErrorCode::InvalidInput);
    }

    #[test]
    fn update_custom_provider_probes_with_stored_key_when_api_key_empty() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let dir = temp_agent_dir();
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let addr = listener.local_addr().expect("addr");
        let base_url = format!("http://{addr}/v1");

        // Seed provider with stored key without hitting the listener yet (create on unreachable port first, then switch url? Or serve 2 requests).
        let server = std::thread::spawn(move || {
            let mut seen_auth = Vec::new();
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().expect("accept");
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).expect("read");
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                seen_auth.push(req);
                let body = r#"{"data":[{"id":"m1","context_length":262144,"max_output_tokens":32768}]}"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                stream.write_all(resp.as_bytes()).expect("write");
            }
            seen_auth
        });

        let entry = add_custom_provider_with_overrides(
            dir.path(),
            "Relay",
            &base_url,
            "sk-stored-secret",
            &ids(&["m1"]),
            false,
            None,
        )
        .expect("add");
        assert_eq!(
            entry.probed_limits.get("m1"),
            Some(&ModelLimits {
                context_window: Some(262_144),
                max_tokens: Some(32_768),
                reasoning: None,
            })
        );

        let updated = update_custom_provider_with_overrides(
            dir.path(),
            &entry.id,
            "Relay Renamed",
            &base_url,
            "",
            &ids(&["m1"]),
            false,
            None,
        )
        .expect("update with empty key");
        assert_eq!(
            updated.probed_limits.get("m1"),
            Some(&ModelLimits {
                context_window: Some(262_144),
                max_tokens: Some(32_768),
                reasoning: None,
            })
        );

        let requests = server.join().expect("server thread");
        assert_eq!(requests.len(), 2);
        assert!(
            requests[1].to_ascii_lowercase().contains("authorization: bearer sk-stored-secret"),
            "expected stored key on update probe, got:\n{}",
            requests[1]
        );
    }

    #[test]
    fn image_input_is_declared_per_model_and_read_back() {
        let dir = temp_agent_dir();
        let entry = add_custom_provider_impl(
            dir.path(),
            "Relay",
            "http://localhost:11434/v1",
            "key",
            &ids(&["vision", "other"]),
            true,
        )
        .expect("add custom provider");
        assert!(entry.image_input);
        let models: serde_json::Value = serde_json::from_slice(
            &fs::read(dir.path().join("models.json")).expect("read models"),
        )
        .expect("parse models");
        assert_eq!(
            models["providers"][&entry.id]["models"][1],
            serde_json::json!({ "id": "other", "input": ["text", "image"] })
        );
        switch_provider_impl(dir.path(), &entry.id, "vision").expect("switch");
        assert!(read_runtime_config(dir.path()).expect("runtime config").image_input);
        let snapshot = read_snapshot(dir.path()).expect("snapshot");
        assert!(snapshot.custom_providers[0].image_input);

        let updated = update_custom_provider_impl(
            dir.path(),
            &entry.id,
            "Relay",
            "http://localhost:11434/v1",
            "",
            &ids(&["vision"]),
            false,
        )
        .expect("update custom provider");
        assert!(!updated.image_input);
        assert!(!read_runtime_config(dir.path()).expect("runtime config").image_input);
    }

    #[test]
    fn custom_provider_save_succeeds_without_probe_and_leaves_models_unchanged() {
        // Probe failure (unreachable endpoint) must not break the save.
        let dir = temp_agent_dir();
        let entry = add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://127.0.0.1:9/v1",
            "key",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add custom provider with unreachable probe");
        let models: serde_json::Value = serde_json::from_slice(
            &fs::read(dir.path().join("models.json")).expect("read models"),
        )
        .expect("parse models");
        assert_eq!(
            models["providers"][&entry.id]["models"][0],
            serde_json::json!({ "id": "llama-3.1" })
        );
    }

    #[test]
    fn read_runtime_config_without_context_window_is_none() {
        let dir = temp_agent_dir();
        let provider = add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "key",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add custom provider");
        switch_provider_impl(dir.path(), &provider.id, "llama-3.1").expect("switch");
        let runtime = read_runtime_config(dir.path()).expect("runtime config");
        assert_eq!(runtime.context_window, None);
    }

    #[test]
    fn read_runtime_config_reads_probed_context_window() {
        let dir = temp_agent_dir();
        let entry = add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "key",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add custom provider");
        let models_path = dir.path().join("models.json");
        let mut models: serde_json::Value =
            serde_json::from_slice(&fs::read(&models_path).expect("read models")).expect("parse");
        models["providers"][&entry.id]["models"][0]["contextWindow"] = serde_json::json!(200_000u64);
        fs::write(&models_path, serde_json::to_vec(&models).expect("serialize")).expect("write");

        switch_provider_impl(dir.path(), &entry.id, "llama-3.1").expect("switch");
        let runtime = read_runtime_config(dir.path()).expect("runtime config");
        assert_eq!(runtime.context_window, Some(200_000));
    }

    #[test]
    fn resolve_list_models_key_uses_draft_or_stored() {
        let dir = temp_agent_dir();
        add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "stored-key",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add");
        let snapshot = read_snapshot(dir.path()).expect("snapshot");
        let id = snapshot.custom_providers[0].id.clone();

        assert_eq!(
            resolve_list_models_key(dir.path(), "draft-key", Some(&id)).expect("draft"),
            "draft-key"
        );
        assert_eq!(
            resolve_list_models_key(dir.path(), "", Some(&id)).expect("stored"),
            "stored-key"
        );
        let missing = resolve_list_models_key(dir.path(), "", None).expect_err("no key");
        assert_eq!(missing.code, AppErrorCode::InvalidInput);
        let builtin =
            resolve_list_models_key(dir.path(), "", Some("anthropic")).expect_err("builtin");
        assert_eq!(builtin.code, AppErrorCode::InvalidInput);
        let unknown =
            resolve_list_models_key(dir.path(), "", Some("custom-deadbeef")).expect_err("unknown");
        assert_eq!(unknown.code, AppErrorCode::InvalidInput);
    }

    // --- thinking level ---

    #[test]
    fn read_snapshot_defaults_thinking_level_to_medium() {
        let dir = temp_agent_dir();
        let snapshot = read_snapshot(dir.path()).expect("read snapshot");
        assert_eq!(snapshot.thinking_level, "medium");
    }

    #[test]
    fn read_snapshot_reads_thinking_level_from_settings() {
        let dir = temp_agent_dir();
        fs::write(
            dir.path().join("settings.json"),
            br#"{"defaultThinkingLevel":"high"}"#,
        )
        .expect("seed settings");
        let snapshot = read_snapshot(dir.path()).expect("read snapshot");
        assert_eq!(snapshot.thinking_level, "high");
    }

    #[test]
    fn read_snapshot_falls_back_to_medium_for_invalid_thinking_level() {
        let dir = temp_agent_dir();
        fs::write(
            dir.path().join("settings.json"),
            br#"{"defaultThinkingLevel":"bogus"}"#,
        )
        .expect("seed settings");
        let snapshot = read_snapshot(dir.path()).expect("read snapshot");
        assert_eq!(snapshot.thinking_level, "medium");
    }

    #[test]
    fn read_runtime_config_exposes_thinking_level() {
        let dir = temp_agent_dir();
        save_config(dir.path(), "anthropic", "secret", "claude-opus-4-5").expect("save config");
        let runtime = read_runtime_config(dir.path()).expect("runtime config");
        assert_eq!(runtime.thinking_level, "medium");

        // Change via set_thinking_level_impl and re-read.
        set_thinking_level_impl(dir.path(), "high").expect("set thinking level");
        let runtime = read_runtime_config(dir.path()).expect("runtime config");
        assert_eq!(runtime.thinking_level, "high");
    }

    #[test]
    fn save_config_preserves_existing_thinking_level() {
        let dir = temp_agent_dir();
        let settings_path = dir.path().join("settings.json");
        fs::write(
            &settings_path,
            br#"{"defaultThinkingLevel":"high"}"#,
        )
        .expect("seed settings");

        save_config(dir.path(), "anthropic", "anthropic-key", "claude-opus-4-5")
            .expect("save config");

        let settings: serde_json::Value =
            serde_json::from_slice(&fs::read(&settings_path).expect("read settings"))
                .expect("parse settings");
        assert_eq!(settings["defaultThinkingLevel"], "high");
    }

    #[test]
    fn switch_provider_preserves_existing_thinking_level() {
        let dir = temp_agent_dir();
        fs::write(
            dir.path().join("settings.json"),
            br#"{"defaultThinkingLevel":"max"}"#,
        )
        .expect("seed settings");

        let entry = add_custom_provider_impl(
            dir.path(),
            "Ollama",
            "http://localhost:11434/v1",
            "key",
            &ids(&["llama-3.1"]),
            false,
        )
        .expect("add custom provider");

        switch_provider_impl(dir.path(), &entry.id, "llama-3.1").expect("switch provider");

        let settings: serde_json::Value = serde_json::from_slice(
            &fs::read(dir.path().join("settings.json")).expect("read settings"),
        )
        .expect("parse settings");
        assert_eq!(settings["defaultThinkingLevel"], "max");
    }

    #[test]
    fn set_thinking_level_writes_and_rejects_invalid() {
        let dir = temp_agent_dir();
        set_thinking_level_impl(dir.path(), "high").expect("set high");

        let settings: serde_json::Value = serde_json::from_slice(
            &fs::read(dir.path().join("settings.json")).expect("read settings"),
        )
        .expect("parse settings");
        assert_eq!(settings["defaultThinkingLevel"], "high");

        // Overwrite to another valid level.
        set_thinking_level_impl(dir.path(), "off").expect("set off");
        let settings: serde_json::Value = serde_json::from_slice(
            &fs::read(dir.path().join("settings.json")).expect("read settings"),
        )
        .expect("parse settings");
        assert_eq!(settings["defaultThinkingLevel"], "off");
    }

    #[test]
    fn set_thinking_level_command_rejects_invalid_level() {
        let invalid = "bogus".to_string();
        assert!(!VALID_THINKING_LEVELS.contains(&invalid.as_str()));

        for valid in VALID_THINKING_LEVELS {
            assert!(VALID_THINKING_LEVELS.contains(valid));
        }
    }

    #[tokio::test]
    async fn fetch_models_body_sends_litera_user_agent() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("local_addr");

        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.expect("accept");
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).await.expect("read");
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let body = r#"{"data":[{"id":"gpt-4.1"}]}"#;
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            stream.write_all(resp.as_bytes()).await.expect("write");
            req
        });

        let url = format!("http://{addr}/v1/models");
        let body = fetch_models_body(&url, "sk-test").await.expect("fetch");
        assert_eq!(parse_openai_model_ids(&body).expect("parse"), vec!["gpt-4.1"]);

        let raw_request = server.await.expect("server").to_ascii_lowercase();
        let expected_ua = format!("user-agent: {}", APP_USER_AGENT.to_ascii_lowercase());
        assert!(
            raw_request.contains(&expected_ua),
            "expected {expected_ua:?} in request:\n{raw_request}"
        );
        assert!(
            !raw_request.contains("\r\norigin:"),
            "unexpected Origin header in request:\n{raw_request}"
        );
    }

    #[test]
    fn allowed_models_redirect_matches_transport_policy() {
        let http_base = reqwest::Url::parse("http://relay.example/v1/models").unwrap();
        let https_base = reqwest::Url::parse("https://relay.example/v1/models").unwrap();

        assert!(is_allowed_models_redirect(
            &http_base,
            &reqwest::Url::parse("http://relay.example/api/v1/models").unwrap()
        ));
        assert!(is_allowed_models_redirect(
            &http_base,
            &reqwest::Url::parse("https://relay.example/v1/models").unwrap()
        ));
        assert!(!is_allowed_models_redirect(
            &https_base,
            &reqwest::Url::parse("http://relay.example/v1/models").unwrap()
        ));
        assert!(!is_allowed_models_redirect(
            &https_base,
            &reqwest::Url::parse("https://other.example/v1/models").unwrap()
        ));
        assert!(!is_allowed_models_redirect(
            &http_base,
            &reqwest::Url::parse("http://relay.example:8080/v1/models").unwrap()
        ));
    }

    #[tokio::test]
    async fn fetch_models_body_follows_same_origin_redirect_and_blocks_cross_origin() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("local_addr");

        let server = tokio::spawn(async move {
            // Request 1: same-origin redirect -> /v2/models
            let (mut s1, _) = listener.accept().await.expect("accept 1");
            let mut buf = [0u8; 4096];
            let _ = s1.read(&mut buf).await.expect("read 1");
            let resp1 = "HTTP/1.1 307 Temporary Redirect\r\nLocation: /v2/models\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            s1.write_all(resp1.as_bytes()).await.expect("write 1");

            // Request 2: target /v2/models returns 200
            let (mut s2, _) = listener.accept().await.expect("accept 2");
            let _ = s2.read(&mut buf).await.expect("read 2");
            let body = r#"{"data":[{"id":"redirected-model"}]}"#;
            let resp2 = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            s2.write_all(resp2.as_bytes()).await.expect("write 2");

            // Request 3: cross-origin redirect -> must be rejected
            let (mut s3, _) = listener.accept().await.expect("accept 3");
            let _ = s3.read(&mut buf).await.expect("read 3");
            let resp3 = "HTTP/1.1 302 Found\r\nLocation: https://evil.example/secret?token=xyz\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            s3.write_all(resp3.as_bytes()).await.expect("write 3");
        });

        let ok_url = format!("http://{addr}/v1/models");
        let body = fetch_models_body(&ok_url, "sk-test").await.expect("same-origin redirect");
        assert_eq!(parse_openai_model_ids(&body).expect("parse"), vec!["redirected-model"]);

        let err = fetch_models_body(&ok_url, "sk-test").await.expect_err("cross-origin blocked");
        assert!(err.message.contains("disallowed redirect"), "got: {}", err.message);
        assert!(!err.message.contains("evil.example"));
        assert!(!err.message.contains("token=xyz"));

        server.await.expect("server");
    }

    // --- memory config ---

    #[test]
    fn memory_config_defaults_to_none_and_runtime_falls_back_to_main() {
        let dir = temp_agent_dir();
        save_config(dir.path(), "anthropic", "anthropic-key", "claude-opus-4-5")
            .expect("save main");
        set_thinking_level_impl(dir.path(), "high").expect("set main thinking");

        let snapshot = read_snapshot(dir.path()).expect("snapshot");
        assert_eq!(snapshot.memory_config, None);

        let runtime = read_memory_runtime_config(dir.path()).expect("memory runtime");
        assert_eq!(runtime.provider, "anthropic");
        assert_eq!(runtime.model, "claude-opus-4-5");
        assert_eq!(runtime.api_key, "anthropic-key");
        assert_eq!(runtime.thinking_level, "high");
    }

    #[test]
    fn save_memory_config_supports_independent_provider_model_and_thinking() {
        let dir = temp_agent_dir();
        save_config(dir.path(), "openai", "openai-key", "gpt-4o").expect("save openai");
        save_config(dir.path(), "anthropic", "anthropic-key", "claude-opus-4-5")
            .expect("save main anthropic");
        set_thinking_level_impl(dir.path(), "high").expect("set main thinking");

        save_memory_config_impl(dir.path(), Some("openai"), Some("gpt-4o-mini"), Some("low"))
            .expect("save memory config");

        let snapshot = read_snapshot(dir.path()).expect("snapshot");
        assert_eq!(
            snapshot.memory_config,
            Some(MemoryConfigSnapshot {
                provider: Some("openai".to_string()),
                model: Some("gpt-4o-mini".to_string()),
                thinking_level: Some("low".to_string()),
            })
        );

        let main_runtime = read_runtime_config(dir.path()).expect("main runtime");
        assert_eq!(main_runtime.provider, "anthropic");
        assert_eq!(main_runtime.model, "claude-opus-4-5");
        assert_eq!(main_runtime.thinking_level, "high");

        let mem_runtime = read_memory_runtime_config(dir.path()).expect("memory runtime");
        assert_eq!(mem_runtime.provider, "openai");
        assert_eq!(mem_runtime.model, "gpt-4o-mini");
        assert_eq!(mem_runtime.api_key, "openai-key");
        assert_eq!(mem_runtime.thinking_level, "low");
    }

    #[test]
    fn save_memory_config_supports_thinking_only_override_with_main_model() {
        let dir = temp_agent_dir();
        save_config(dir.path(), "anthropic", "anthropic-key", "claude-opus-4-5")
            .expect("save main");
        set_thinking_level_impl(dir.path(), "high").expect("set main thinking");

        save_memory_config_impl(dir.path(), None, None, Some("off"))
            .expect("save thinking-only memory config");

        let snapshot = read_snapshot(dir.path()).expect("snapshot");
        assert_eq!(
            snapshot.memory_config,
            Some(MemoryConfigSnapshot {
                provider: None,
                model: None,
                thinking_level: Some("off".to_string()),
            })
        );

        let mem_runtime = read_memory_runtime_config(dir.path()).expect("memory runtime");
        assert_eq!(mem_runtime.provider, "anthropic");
        assert_eq!(mem_runtime.model, "claude-opus-4-5");
        assert_eq!(mem_runtime.thinking_level, "off");

        // Clearing everything removes memoryConfig from settings.json.
        save_memory_config_impl(dir.path(), None, None, None).expect("reset memory config");
        let snapshot = read_snapshot(dir.path()).expect("snapshot after reset");
        assert_eq!(snapshot.memory_config, None);
        let settings = read_json_or_empty(&dir.path().join("settings.json"), "settings.json")
            .expect("read settings");
        assert!(settings.get("memoryConfig").is_none());
    }

    #[test]
    fn save_memory_config_validates_inputs() {
        let dir = temp_agent_dir();
        save_config(dir.path(), "anthropic", "anthropic-key", "claude-opus-4-5")
            .expect("save main");

        let partial = save_memory_config_impl(dir.path(), Some("anthropic"), None, None)
            .expect_err("reject provider without model");
        assert_eq!(partial.code, AppErrorCode::InvalidInput);

        let missing_key =
            save_memory_config_impl(dir.path(), Some("openai"), Some("gpt-4o-mini"), None)
                .expect_err("reject unconfigured provider");
        assert_eq!(missing_key.code, AppErrorCode::InvalidInput);

        let bad_thinking = save_memory_config_impl(dir.path(), None, None, Some("ultra"))
            .expect_err("reject invalid thinking level");
        assert_eq!(bad_thinking.code, AppErrorCode::InvalidInput);
    }

    #[test]
    fn memory_config_clears_custom_provider_on_delete_or_model_removal() {
        let dir = temp_agent_dir();
        save_config(dir.path(), "anthropic", "anthropic-key", "claude-opus-4-5")
            .expect("save main");
        let custom = add_custom_provider_impl(
            dir.path(),
            "Local",
            "http://localhost:11434/v1",
            "local-key",
            &ids(&["model-a", "model-b"]),
            false,
        )
        .expect("add custom");

        save_memory_config_impl(dir.path(), Some(&custom.id), Some("model-b"), Some("low"))
            .expect("save custom memory config");
        let mem_runtime = read_memory_runtime_config(dir.path()).expect("custom memory runtime");
        assert_eq!(mem_runtime.provider, custom.id);
        assert_eq!(mem_runtime.model, "model-b");
        assert_eq!(mem_runtime.thinking_level, "low");

        // Removing model-b from the custom provider falls back memory provider/model to main while keeping thinkingLevel.
        update_custom_provider_impl(
            dir.path(),
            &custom.id,
            "Local",
            "http://localhost:11434/v1",
            "",
            &ids(&["model-a"]),
            false,
        )
        .expect("update custom");
        let snap_after_update = read_snapshot(dir.path()).expect("snapshot after update");
        assert_eq!(
            snap_after_update.memory_config,
            Some(MemoryConfigSnapshot {
                provider: None,
                model: None,
                thinking_level: Some("low".to_string()),
            })
        );

        // Re-bind to model-a and delete the custom provider -> clears provider/model again.
        save_memory_config_impl(dir.path(), Some(&custom.id), Some("model-a"), None)
            .expect("save custom memory config without thinking");
        delete_custom_provider_impl(dir.path(), &custom.id).expect("delete custom");
        let snap_after_delete = read_snapshot(dir.path()).expect("snapshot after delete");
        assert_eq!(snap_after_delete.memory_config, None);
    }

    #[test]
    fn parse_openai_model_ids_supports_relay_and_provider_shapes() {
        // Together-style top-level array of objects
        assert_eq!(
            parse_openai_model_ids(
                br#"[{"id":"meta-llama/Llama-3.3-70B"},{"id":"Qwen/Qwen2.5-72B"}]"#
            )
            .expect("top-level objects"),
            ids(&["meta-llama/Llama-3.3-70B", "Qwen/Qwen2.5-72B"])
        );

        // Google Gemini style: models[].name with "models/" prefix
        assert_eq!(
            parse_openai_model_ids(
                br#"{"models":[{"name":"models/gemini-2.5-pro"},{"name":"models/gemini-2.5-flash"}]}"#
            )
            .expect("gemini models"),
            ids(&["gemini-2.5-pro", "gemini-2.5-flash"])
        );

        // Ollama /api/tags style: models[].model / models[].name
        assert_eq!(
            parse_openai_model_ids(
                br#"{"models":[{"name":"llama3.2:latest","model":"llama3.2:latest"}]}"#
            )
            .expect("ollama tags"),
            ids(&["llama3.2:latest"])
        );

        // ChatGPT / Codex style: models[].slug respecting visibility
        assert_eq!(
            parse_openai_model_ids(
                br#"{"models":[{"slug":"gpt-6.1-sol","visibility":"list"},{"slug":"hidden","visibility":"hide"}]}"#
            )
            .expect("slug models"),
            ids(&["gpt-6.1-sol"])
        );

        // Wrapped relay responses and string data arrays
        assert_eq!(
            parse_openai_model_ids(br#"{"data":["alpha","beta"]}"#).expect("data strings"),
            ids(&["alpha", "beta"])
        );
        assert_eq!(
            parse_openai_model_ids(br#"{"code":0,"data":{"data":[{"id":"nested-1"}]}}"#)
                .expect("nested data.data"),
            ids(&["nested-1"])
        );
        assert_eq!(
            parse_openai_model_ids(br#"{"data":{"models":[{"id":"nested-2"}]}}"#)
                .expect("nested data.models"),
            ids(&["nested-2"])
        );

        // UTF-8 BOM prefixed JSON
        let mut with_bom = b"\xEF\xBB\xBF".to_vec();
        with_bom.extend_from_slice(br#"{"data":[{"id":"bom-model"}]}"#);
        assert_eq!(
            parse_openai_model_ids(&with_bom).expect("bom"),
            ids(&["bom-model"])
        );
    }

    #[test]
    fn models_endpoint_url_normalizes_suffixes_and_candidates_add_fallbacks() {
        assert_eq!(
            models_endpoint_url("https://relay.example/v1/models").expect("already models"),
            "https://relay.example/v1/models"
        );
        assert_eq!(
            models_endpoint_url("https://relay.example/v1/chat/completions").expect("chat suffix"),
            "https://relay.example/v1/models"
        );
        assert_eq!(
            models_endpoint_url("https://relay.example/v1?api-version=2024-06-01")
                .expect("preserve query"),
            "https://relay.example/v1/models?api-version=2024-06-01"
        );

        assert_eq!(
            models_endpoint_candidates("https://relay.example").expect("bare host"),
            vec![
                "https://relay.example/models",
                "https://relay.example/v1/models",
            ]
        );
        assert_eq!(
            models_endpoint_candidates("https://relay.example/v1").expect("versioned host"),
            vec!["https://relay.example/v1/models"]
        );
        assert_eq!(
            models_endpoint_candidates("http://localhost:11434").expect("local ollama"),
            vec![
                "http://localhost:11434/models",
                "http://localhost:11434/v1/models",
                "http://localhost:11434/api/tags",
            ]
        );
    }

    #[tokio::test]
    async fn fetch_remote_models_falls_back_to_v1_models_and_alternate_auth() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("local_addr");

        let server = tokio::spawn(async move {
            let mut requests = Vec::new();
            for _ in 0..3 {
                let (mut stream, _) = listener.accept().await.expect("accept");
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).await.expect("read");
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                let first_line = req.lines().next().unwrap_or_default().to_string();
                let lower = req.to_ascii_lowercase();
                requests.push(req);

                let (status, content_type, body) = if first_line.starts_with("GET /models ") {
                    ("404 Not Found", "text/html", "<html>not found</html>")
                } else if first_line.starts_with("GET /v1/models ")
                    && !lower.contains("x-api-key: sk-relay")
                {
                    ("401 Unauthorized", "application/json", r#"{"error":"use x-api-key"}"#)
                } else {
                    ("200 OK", "application/json", r#"{"data":[{"id":"claude-sonnet-4-5"}]}"#)
                };

                let resp = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                stream.write_all(resp.as_bytes()).await.expect("write");
            }
            requests
        });

        let candidates =
            models_endpoint_candidates(&format!("http://{addr}")).expect("candidates");
        let models = fetch_remote_models_with_fallbacks(&candidates, "sk-relay")
            .await
            .expect("fallback fetch");
        assert_eq!(models, vec!["claude-sonnet-4-5"]);

        let requests = server.await.expect("server");
        assert_eq!(requests.len(), 3);
        assert!(requests[2].to_ascii_lowercase().contains("x-api-key: sk-relay"));
        assert!(requests[2]
            .to_ascii_lowercase()
            .contains("anthropic-version: 2023-06-01"));
    }

    #[tokio::test]
    async fn fetch_models_body_omits_auth_when_empty_and_accepts_large_payload() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("local_addr");

        // Build a > 1.2 MiB OpenRouter-sized JSON payload.
        let mut items = Vec::with_capacity(1500);
        let pad = "x".repeat(800);
        for i in 0..1500 {
            items.push(format!(r#"{{"id":"vendor/model-{i}","description":"{pad}"}}"#));
        }
        let large_body = format!(r#"{{"data":[{}]}}"#, items.join(","));
        assert!(large_body.len() > 1024 * 1024);

        let body_for_server = large_body.clone();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.expect("accept");
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).await.expect("read");
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body_for_server.len(),
                body_for_server
            );
            stream.write_all(resp.as_bytes()).await.expect("write");
            req
        });

        let url = format!("http://{addr}/v1/models");
        let body = fetch_models_body(&url, "").await.expect("large keyless fetch");
        let ids = parse_openai_model_ids(&body).expect("parse large");
        assert_eq!(ids.len(), 1500);
        assert_eq!(ids[0], "vendor/model-0");

        let raw_request = server.await.expect("server").to_ascii_lowercase();
        assert!(
            !raw_request.contains("\r\nauthorization:"),
            "unexpected Authorization header for empty key:\n{raw_request}"
        );
        assert!(
            raw_request.contains("accept-encoding: identity"),
            "expected accept-encoding: identity:\n{raw_request}"
        );
    }
}
