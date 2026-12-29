import { describe, expect, it } from "vitest";

import {
  averagePages,
  barPercent,
  bestMonth,
  isReadingYear,
  maxBooksRead,
  monthLabel,
  monthShortLabels,
  monthlySeries,
  yearOptions,
} from "@/lib/progress/year";
import { EMPTY_READING_YEAR, READING_YEAR } from "../../fixtures/readingYear";

describe("yearly recap helpers", () => {
  it("labels the twelve months in the requested locale", () => {
    const en = monthShortLabels("en");
    expect(en).toHaveLength(12);
    expect(en[0]).toBe("Jan");
    expect(en[11]).toBe("Dec");

    const fr = monthShortLabels("fr");
    expect(fr).toHaveLength(12);
    expect(fr[0]).toMatch(/^janv/i);

    expect(monthLabel(1, "en")).toBe("January");
    expect(monthLabel(4, "fr")).toBe("Avril");
  });

  it("clamps out-of-range month labels to January", () => {
    expect(monthLabel(0, "en")).toBe("January");
    expect(monthLabel(99, "en")).toBe("January");
    expect(monthLabel(-3, "fr")).toBe("Janvier");
  });

  it("finds the best month and scales the bars", () => {
    const monthly = READING_YEAR.monthly;
    expect(bestMonth(monthly)).toEqual({ month: 4, books_read: 4, pages_read: 1200 });
    expect(maxBooksRead(monthly)).toBe(4);
    expect(barPercent(4, 4)).toBe(100);
    expect(barPercent(1, 4)).toBe(25);
    expect(barPercent(1, 100)).toBe(8);
    expect(barPercent(0, 4)).toBe(0);
    expect(barPercent(2, 0)).toBe(0);
  });

  it("keeps the first month on a tie and returns null when nothing was read", () => {
    expect(
      bestMonth([
        { month: 2, books_read: 3 },
        { month: 5, books_read: 3 },
      ]),
    ).toEqual({ month: 2, books_read: 3 });
    expect(bestMonth([{ month: 1, books_read: 0 }])).toBeNull();
    expect(bestMonth([])).toBeNull();
  });

  it("averages pages per book and guards a zero count", () => {
    expect(averagePages(3456, 12)).toBe(288);
    expect(averagePages(10, 3)).toBe(3);
    expect(averagePages(100, 0)).toBe(0);
  });

  it("builds the year switcher newest first without duplicates", () => {
    expect(yearOptions([2022, 2024], 2025)).toEqual([2025, 2024, 2022]);
    expect(yearOptions([2024], 2024, 2023)).toEqual([2024, 2023]);
    expect(yearOptions([2022, 2022, 0, -1, 2023.5], 2024)).toEqual([2024, 2022]);
  });

  it("zero-fills twelve monthly rows, January first", () => {
    const sparse = monthlySeries([
      { month: 12, books_read: 3, pages_read: 900 },
      { month: 4, books_read: 4, pages_read: 1200 },
      { month: 4, books_read: 99, pages_read: 999 },
      { month: 13, books_read: 8, pages_read: 800 },
    ]);
    expect(sparse).toHaveLength(12);
    expect(sparse[0]).toEqual({ month: 1, books_read: 0, pages_read: 0 });
    expect(sparse[3]).toEqual({ month: 4, books_read: 99, pages_read: 999 });
    expect(sparse[11]).toEqual({ month: 12, books_read: 3, pages_read: 900 });
  });

  it("validates recap payloads at runtime", () => {
    expect(isReadingYear(READING_YEAR)).toBe(true);
    expect(isReadingYear(EMPTY_READING_YEAR)).toBe(true);
    expect(isReadingYear(null)).toBe(false);
    expect(isReadingYear([])).toBe(false);
    expect(isReadingYear({ ...READING_YEAR, books_read: "12" })).toBe(false);
    expect(isReadingYear({ ...READING_YEAR, available_years: ["2024"] })).toBe(false);
    expect(isReadingYear({ ...READING_YEAR, monthly: [{ month: "jan" }] })).toBe(false);
    expect(isReadingYear({ ...READING_YEAR, top_series: [{ series_id: "s1" }] })).toBe(false);
    expect(isReadingYear({ ...READING_YEAR, top_genres: [{ books_read: 1 }] })).toBe(false);
    expect(isReadingYear({ ...READING_YEAR, top_authors: [{ author: 3 }] })).toBe(false);
    expect(isReadingYear({ ...READING_YEAR, favorite_series: 42 })).toBe(false);
  });
});
