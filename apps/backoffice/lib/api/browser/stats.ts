/** Browser-side dashboard statistics and per-user reading overview. */

import type { StatsResponse } from "../stats";
import type {
  UserReadingOverviewHistoryPageDto,
  UserReadingOverviewSeriesBookDto,
  UserReadingYearDto,
} from "../users";
import { browserFetch, withQuery } from "./transport";

export type StatsPeriod = "day" | "week" | "month";

export const statsApi = {
  get(period?: StatsPeriod): Promise<StatsResponse> {
    const path = period && period !== "week" ? withQuery("/api/stats", { period }) : "/api/stats";
    return browserFetch<StatsResponse>(path);
  },

  readingOverviewHistory(
    userId: string,
    page: number,
    limit?: number
  ): Promise<UserReadingOverviewHistoryPageDto> {
    return browserFetch<UserReadingOverviewHistoryPageDto>(
      withQuery(`/api/reading-overview/${encodeURIComponent(userId)}/history`, {
        page,
        limit,
      })
    );
  },

  readingOverviewSeriesBooks(
    userId: string,
    seriesId?: string
  ): Promise<UserReadingOverviewSeriesBookDto[]> {
    return browserFetch<UserReadingOverviewSeriesBookDto[]>(
      withQuery(`/api/reading-overview/${encodeURIComponent(userId)}/series-books`, {
        series_id: seriesId,
      })
    );
  },

  readingOverviewYear(userId: string, year?: number): Promise<UserReadingYearDto> {
    return browserFetch<UserReadingYearDto>(
      withQuery(`/api/reading-overview/${encodeURIComponent(userId)}/year`, { year })
    );
  },
};
