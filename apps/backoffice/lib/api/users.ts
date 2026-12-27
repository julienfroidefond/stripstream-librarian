/**
 * Utilisateurs, restrictions de genres et vue d'ensemble de lecture.
 */

import { cacheTags } from "../cache/tags";
import { apiFetch } from "./client";
import type { ReadingStatus } from "./books";

export type UserDto = {
  id: string;
  username: string;
  age_limit: number | null;
  token_count: number;
  books_read: number;
  books_reading: number;
  created_at: string;
};

export async function fetchUsers(): Promise<UserDto[]> {
  return apiFetch<UserDto[]>("/admin/users", {
    next: { revalidate: 60, tags: [cacheTags.users()] },
  });
}

export async function createUser(username: string): Promise<UserDto> {
  return apiFetch<UserDto>("/admin/users", {
    method: "POST",
    body: JSON.stringify({ username }),
  });
}

export async function deleteUser(id: string): Promise<void> {
  return apiFetch<void>(`/admin/users/${id}`, { method: "DELETE" });
}

export async function updateUser(id: string, username: string): Promise<void> {
  return apiFetch<void>(`/admin/users/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ username }),
  });
}

export type UserGenreRestrictionsDto = {
  blocked_genres: string[];
};

export async function fetchUserGenreRestrictions(userId: string): Promise<UserGenreRestrictionsDto> {
  return apiFetch<UserGenreRestrictionsDto>(`/admin/users/${userId}/genre-restrictions`);
}

export async function setUserGenreRestrictions(userId: string, blockedGenres: string[]): Promise<UserGenreRestrictionsDto> {
  return apiFetch<UserGenreRestrictionsDto>(`/admin/users/${userId}/genre-restrictions`, {
    method: "PUT",
    body: JSON.stringify({ blocked_genres: blockedGenres }),
  });
}

export type UserAgeRestrictionDto = {
  age_limit: number | null;
};

/** Highest `series.min_age` the reader is shown; `null` removes the restriction. */
export async function setUserAgeRestriction(userId: string, ageLimit: number | null): Promise<UserAgeRestrictionDto> {
  return apiFetch<UserAgeRestrictionDto>(`/admin/users/${userId}/age-restriction`, {
    method: "PUT",
    body: JSON.stringify({ age_limit: ageLimit }),
  });
}

type VolumeType = "regular" | "hs" | "oneshot" | "integral";

export type UserReadingOverviewItemDto = {
  book_id: string;
  title: string;
  series: string | null;
  series_id: string | null;
  volume: number | null;
  volume_type: VolumeType;
  current_page: number;
  page_count: number;
  last_read_at: string | null;
};

/** Reading state of one volume, listed for every series of the overview. */
export type UserReadingOverviewVolumeDto = {
  volume: number | null;
  volume_type: VolumeType;
  status: ReadingStatus;
  current_page: number;
  page_count: number;
};

export type UserReadingOverviewSeriesBookDto = {
  book_id: string;
  title: string;
  volume: number | null;
  volume_type: VolumeType;
  status: ReadingStatus;
  current_page: number;
  page_count: number;
  last_read_at: string | null;
};

export type UserReadingOverviewSeriesDto = {
  series_id: string | null;
  series_name: string;
  first_book_id: string | null;
  books_total: number;
  books_read: number;
  books_reading: number;
  books_unread: number;
  last_read_at: string | null;
  user_rating: number | null;
  /** Reading order; empty for the bucket of books without a series. */
  volumes: UserReadingOverviewVolumeDto[];
};

export type UserReadingOverviewDto = {
  user_id: string;
  username: string;
  books_read: number;
  books_reading: number;
  series_in_progress: number;
  last_read_at: string | null;
  currently_reading: UserReadingOverviewItemDto[];
  recently_read: UserReadingOverviewItemDto[];
  series_progress: UserReadingOverviewSeriesDto[];
};

export async function getReadingOverview(): Promise<UserReadingOverviewDto[]> {
  const overview = await apiFetch<UserReadingOverviewDto[]>("/admin/reading-overview");
  // The API and the backoffice are deployed separately: an older API omits `volumes`.
  return overview.map((user) => ({
    ...user,
    series_progress: user.series_progress.map((series) => ({ ...series, volumes: series.volumes ?? [] })),
  }));
}

/** Books of one series with a user's reading status; omit `seriesId` for books without a series. */
export async function getReadingOverviewSeriesBooks(
  userId: string,
  seriesId: string | null,
): Promise<UserReadingOverviewSeriesBookDto[]> {
  const qs = seriesId ? `?series_id=${encodeURIComponent(seriesId)}` : "";
  return apiFetch<UserReadingOverviewSeriesBookDto[]>(`/admin/reading-overview/${userId}/series-books${qs}`);
}
