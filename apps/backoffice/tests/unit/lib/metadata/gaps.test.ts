import { describe, expect, it } from "vitest";

import type { BookDto, GapSummaryDto, SeriesDto } from "@/lib/api";
import {
  BOOKS_GAPS,
  SERIES_GAPS,
  bookGaps,
  gapDefs,
  gapsByCount,
  gapsForTab,
  isGapTab,
  isValidGap,
  resolveView,
  seriesGapsFromDto,
  toCompleteCount,
  totalCountKey,
} from "@/lib/metadata/gaps";

describe("isGapTab", () => {
  it("accepts the two known tabs", () => {
    expect(isGapTab("series")).toBe(true);
    expect(isGapTab("books")).toBe(true);
  });

  it("rejects anything else", () => {
    expect(isGapTab("volumes")).toBe(false);
    expect(isGapTab(undefined)).toBe(false);
    expect(isGapTab("")).toBe(false);
  });
});

describe("gapsForTab", () => {
  it("returns the series gaps for the series tab", () => {
    expect(gapsForTab("series")).toBe(SERIES_GAPS);
  });

  it("returns the books gaps for the books tab", () => {
    expect(gapsForTab("books")).toBe(BOOKS_GAPS);
  });

  it("exposes the API gap values", () => {
    expect(SERIES_GAPS.map((g) => g.value)).toEqual([
      "no_description",
      "no_genre",
      "no_authors",
      "no_publishers",
      "no_year",
      "no_cover",
      "no_min_age",
      "no_status",
      "no_total_volumes",
      "no_community_score",
    ]);
    expect(BOOKS_GAPS.map((g) => g.value)).toEqual([
      "no_summary",
      "no_isbn",
      "no_cover",
      "no_author",
      "no_publish_date",
      "no_language",
      "no_volume",
    ]);
  });
});

describe("fillable fields", () => {
  it("leaves out what only a provider or the indexer can give", () => {
    const notFillable = [...SERIES_GAPS, ...BOOKS_GAPS].filter((gap) => !gap.fillable).map((gap) => gap.value);
    expect(notFillable).toEqual(["no_cover", "no_community_score", "no_cover"]);
  });
});

const summary = {
  series_total: 9,
  series_incomplete: 3,
  series_no_year: 2,
  series_no_cover: 9,
  series_no_community_score: 0,
  books_total: 40,
  books_incomplete: 0,
} as GapSummaryDto;
const { series_incomplete: _series, books_incomplete: _books, ...olderSummary } = summary;

describe("resolveView", () => {
  it("opens on what is left to complete", () => {
    expect(resolveView("series", undefined, summary)).toBe("incomplete");
    expect(resolveView("books", "no_genre", summary)).toBe("incomplete");
  });

  it("keeps a valid field and the full list", () => {
    expect(resolveView("series", "no_genre", summary)).toBe("no_genre");
    expect(resolveView("series", "all", summary)).toBe("all");
  });

  it("falls back to the full list when the API does not know the filter", () => {
    expect(resolveView("series", undefined, olderSummary as GapSummaryDto)).toBe("all");
    expect(resolveView("series", "incomplete", null)).toBe("all");
  });
});

describe("counts", () => {
  it("tells zero from unknown", () => {
    expect(toCompleteCount("books", summary)).toBe(0);
    expect(toCompleteCount("books", null)).toBeNull();
  });

  it("sorts fields by how often they are missing, provider-only ones last", () => {
    const sorted = gapsByCount("series", summary).map(({ gap, count }) => [gap.value, count]);
    expect(sorted[0]).toEqual(["no_year", 2]);
    expect(sorted.slice(-2)).toEqual([["no_cover", 9], ["no_community_score", 0]]);
  });
});

describe("fields an older API does not know", () => {
  it("leaves them out rather than offering a filter it would refuse", () => {
    const values = (gaps: GapSummaryDto | null) => gapsByCount("series", gaps).map(({ gap }) => gap.value);
    expect(values(summary)).not.toContain("no_status");
    expect(values({ ...summary, series_no_status: 0 })).toContain("no_status");
    expect(values(null)).toContain("no_status");
  });
});

describe("missing fields of one item", () => {
  it("reads a book from its list DTO", () => {
    const book = {
      summary: "", isbn: null, authors: [], author: "Legacy", publish_date: "2001", language: null, volume: 0,
    } as unknown as BookDto;
    expect(bookGaps(book)).toEqual(["no_summary", "no_isbn", "no_language"]);
  });

  it("reads what it can of a series when its detail is unavailable", () => {
    const series = {
      genres: [], start_year: 2001, min_age: 0, cover_url: null, community_score: 7,
      series_status: "ended",
    } as unknown as SeriesDto;
    expect(seriesGapsFromDto(series)).toEqual(["no_genre", "no_cover"]);
  });

  it("returns definitions in the tab's order and drops unknown values", () => {
    expect(gapDefs("series", ["no_year", "nope", "no_genre"]).map((gap) => gap.value)).toEqual(["no_genre", "no_year"]);
  });
});

describe("totalCountKey", () => {
  it("maps each tab to its summary total", () => {
    expect(totalCountKey("series")).toBe("series_total");
    expect(totalCountKey("books")).toBe("books_total");
  });
});

describe("isValidGap", () => {
  it("accepts a gap belonging to the tab", () => {
    expect(isValidGap("series", "no_description")).toBe(true);
    expect(isValidGap("books", "no_isbn")).toBe(true);
  });

  it("rejects a gap from the other tab", () => {
    expect(isValidGap("series", "no_isbn")).toBe(false);
    expect(isValidGap("books", "no_description")).toBe(false);
  });

  it("rejects the removed gap values", () => {
    expect(isValidGap("series", "unlinked")).toBe(false);
    expect(isValidGap("series", "missing_volumes")).toBe(false);
    expect(isValidGap("series", "stale")).toBe(false);
  });

  it("treats a missing value as invalid", () => {
    expect(isValidGap("series", undefined)).toBe(false);
    expect(isValidGap("series", "")).toBe(false);
  });

  it("rejects unknown values", () => {
    expect(isValidGap("books", "no_cover ")).toBe(false);
    expect(isValidGap("books", "cover")).toBe(false);
  });
});
