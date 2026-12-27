/**
 * Paramètres applicatifs, cache, mappings de statuts.
 */

import { cacheTags } from "../cache/tags";
import { apiFetch } from "./client";

export type Settings = {
  /** Interrupteur global des téléchargements, lu aussi par la readiness d'acquisition. */
  downloads_enabled?: { enabled: boolean };
  prowlarr?: Record<string, unknown> | null;
  qbittorrent?: Record<string, unknown> | null;
  alldebrid?: Record<string, unknown> | null;
  telegram?: Record<string, unknown> | null;
  anilist?: Record<string, unknown> | null;
  komga?: Record<string, unknown> | null;
  metadata_providers?: Record<string, unknown> | null;
  rename_format?: string | null;
  rename_format_hs?: string | null;
  rename_format_int?: string | null;
  rename_format_oneshot?: string | null;
  download_client?: unknown;
  ai_tagging?: {
    enabled: boolean;
    base_url: string;
    api_key: string;
    model: string;
    max_tags: number;
    prompt?: string;
    age_prompt?: string;
    reading_lists_enabled?: boolean;
    reading_list_prompt?: string;
  };
  image_processing: {
    format: string;
    quality: number;
    filter: string;
    max_width: number;
  };
  cache: {
    enabled: boolean;
    directory: string;
    max_size_mb: number;
    memory_max_size_mb: number;
  };
  limits: {
    concurrent_renders: number;
    timeout_seconds: number;
    analysis_timeout_seconds: number;
    rate_limit_per_second: number;
    concurrent_telegram_downloads: number;
    telegram_download_connections: number;
    concurrent_ddl_provider_downloads: number;
    ddl_download_connections: number;
    download_max_attempts: number;
    download_stall_timeout_seconds: number;
    download_timeout_minutes: number;
    concurrent_alldebrid_downloads: number;
    alldebrid_stall_timeout_minutes: number;
  };
  thumbnail: {
    enabled: boolean;
    width: number;
    height: number;
    quality: number;
    format: string;
    directory: string;
  };
};

export type CacheStats = {
  total_size_mb: number;
  file_count: number;
  directory: string;
  memory_size_mb: number;
  memory_page_count: number;
  memory_max_size_mb: number;
};

export type ClearCacheResponse = {
  success: boolean;
  message: string;
};

export type ThumbnailStats = {
  total_size_mb: number;
  file_count: number;
  directory: string;
};

export async function getSettings() {
  return apiFetch<Settings>("/settings", { cache: "no-store" });
}

/**
 * Carte complète des réglages `app_settings` telle que renvoyée par l'API.
 * Une seule lecture suffit pour résoudre downloads/Prowlarr/clients.
 */
export async function fetchSettingsSnapshot(): Promise<Record<string, unknown>> {
  return apiFetch<Record<string, unknown>>("/settings", {
    next: { revalidate: 60, tags: [cacheTags.settings()] },
  });
}

export async function updateSetting(key: string, value: unknown) {
  return apiFetch<unknown>(`/settings/${key}`, {
    method: "POST",
    body: JSON.stringify({ value }),
  });
}

export async function getCacheStats() {
  return apiFetch<CacheStats>("/settings/cache/stats", { cache: "no-store" });
}

export async function clearCache() {
  return apiFetch<ClearCacheResponse>("/settings/cache/clear", {
    method: "POST",
  });
}

export async function getThumbnailStats() {
  return apiFetch<ThumbnailStats>("/settings/thumbnail/stats", { cache: "no-store" });
}

export type StatusMappingDto = {
  id: string;
  provider_status: string;
  mapped_status: string | null;
};

/**
 * Read by the `/settings` editor, whose writes do not invalidate a cache tag:
 * a cached read would show the previous mappings after an edit and a reload.
 */
export async function fetchStatusMappings(): Promise<StatusMappingDto[]> {
  return apiFetch<StatusMappingDto[]>("/settings/status-mappings", { cache: "no-store" });
}

export async function upsertStatusMapping(provider_status: string, mapped_status: string): Promise<StatusMappingDto> {
  return apiFetch<StatusMappingDto>("/settings/status-mappings", {
    method: "POST",
    body: JSON.stringify({ provider_status, mapped_status }),
  });
}

export async function deleteStatusMapping(id: string): Promise<void> {
  await apiFetch<unknown>(`/settings/status-mappings/${id}`, { method: "DELETE" });
}
