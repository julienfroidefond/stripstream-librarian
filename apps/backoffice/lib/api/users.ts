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
  /** Total books read across every history page; the overview embeds only the first page. */
  recently_read_total: number;
  series_progress: UserReadingOverviewSeriesDto[];
};

export type UserReadingOverviewHistoryPageDto = {
  items: UserReadingOverviewItemDto[];
  total: number;
  page: number;
  limit: number;
};

export async function getReadingOverview(): Promise<UserReadingOverviewDto[]> {
  const overview = await apiFetch<UserReadingOverviewDto[]>("/admin/reading-overview");
  // The API and the backoffice are deployed separately: an older API omits
  // `volumes` and `recently_read_total` (then the embedded page is all there is).
  return overview.map((user) => {
    const recentlyRead = user.recently_read ?? [];
    return {
      ...user,
      recently_read: recentlyRead,
      recently_read_total: user.recently_read_total ?? recentlyRead.length,
      series_progress: user.series_progress.map((series) => ({ ...series, volumes: series.volumes ?? [] })),
    };
  });
}

/** One page of a user's reading history (newest first). */
export async function getReadingOverviewHistory(
  userId: string,
  page = 1,
  limit?: number,
): Promise<UserReadingOverviewHistoryPageDto> {
  const params = new URLSearchParams({ page: String(page) });
  if (limit != null) params.set("limit", String(limit));
  return apiFetch<UserReadingOverviewHistoryPageDto>(
    `/admin/reading-overview/${encodeURIComponent(userId)}/history?${params}`,
  );
}

/** Books of one series with a user's reading status; omit `seriesId` for books without a series. */
export async function getReadingOverviewSeriesBooks(
  userId: string,
  seriesId: string | null,
): Promise<UserReadingOverviewSeriesBookDto[]> {
  const qs = seriesId ? `?series_id=${encodeURIComponent(seriesId)}` : "";
  return apiFetch<UserReadingOverviewSeriesBookDto[]>(`/admin/reading-overview/${userId}/series-books${qs}`);
}

export type UserReadingYearMonthDto = {
  /** 1 (January) to 12 (December). */
  month: number;
  books_read: number;
  pages_read: number;
};

export type UserReadingYearSeriesDto = {
  series_id: string;
  series_name: string;
  cover_book_id: string | null;
  books_read: number;
  pages_read: number;
  user_rating: number | null;
};

export type UserReadingYearGenreDto = {
  genre: string;
  books_read: number;
  series_count: number;
};

export type UserReadingYearAuthorDto = {
  author: string;
  books_read: number;
  series_count: number;
};

/** Yearly reading recap of one reader, scoped to a UTC calendar year. */
export type UserReadingYearDto = {
  year: number;
  available_years: number[];
  books_read: number;
  pages_read: number;
  active_days: number;
  best_streak: number;
  series_read: number;
  series_completed: number;
  favorite_series: string | null;
  monthly: UserReadingYearMonthDto[];
  top_series: UserReadingYearSeriesDto[];
  top_genres: UserReadingYearGenreDto[];
  top_authors: UserReadingYearAuthorDto[];
};

/** Yearly reading recap; `year` defaults to the current UTC year on the API side. */
export async function getReadingOverviewYear(userId: string, year?: number): Promise<UserReadingYearDto> {
  const qs = year != null ? `?year=${year}` : "";
  return apiFetch<UserReadingYearDto>(`/admin/reading-overview/${encodeURIComponent(userId)}/year${qs}`);
}
