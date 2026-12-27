import { describe, expect, it } from "vitest";

import type { UserReadingOverviewItemDto, UserReadingOverviewSeriesDto, UserReadingOverviewVolumeDto } from "@/lib/api";
import { createTranslateFunction, getDictionarySync } from "@/lib/i18n/dictionaries";
import {
  filterReadingSeries,
  groupHistory,
  isSeriesDone,
  pagePercent,
  pagePosition,
  relativeDay,
  seriesPosition,
  volumeLabel,
  volumesAroundPosition,
} from "@/lib/progress/overview";

const TODAY = "2026-12-27";
const en = createTranslateFunction(getDictionarySync("en"));
const fr = createTranslateFunction(getDictionarySync("fr"));

const volume = (n: number, status: UserReadingOverviewVolumeDto["status"]): UserReadingOverviewVolumeDto => ({
  volume: n,
  volume_type: "regular",
  status,
  current_page: 0,
  page_count: 10,
});

function series(over: Partial<UserReadingOverviewSeriesDto>): UserReadingOverviewSeriesDto {
  return {
    series_id: "s",
    series_name: "S",
    first_book_id: null,
    books_total: 3,
    books_read: 1,
    books_reading: 0,
    books_unread: 2,
    last_read_at: null,
    user_rating: null,
    volumes: [],
    ...over,
  };
}

function book(id: string, n: number | null, date: string | null, seriesId: string | null = "s1"): UserReadingOverviewItemDto {
  return {
    book_id: id,
    title: `Title ${id}`,
    series: seriesId && `Series ${seriesId}`,
    series_id: seriesId,
    volume: n,
    volume_type: "regular",
    current_page: 0,
    page_count: 10,
    last_read_at: date,
  };
}

describe("progress overview helpers", () => {
  it("labels volumes and clamps percentages", () => {
    expect(volumeLabel({ volume: 4, volume_type: "regular" })).toBe("T4");
    expect(volumeLabel({ volume: null, volume_type: "regular" })).toBe("—");
    expect(volumeLabel({ volume: null, volume_type: "hs" })).toBe("HS");
    expect(volumeLabel({ volume: 2, volume_type: "integral" })).toBe("Int 2");
    expect(pagePercent(12, 10)).toBe(100);
    expect(pagePercent(1, 0)).toBe(0);
  });

  it("finds where the reader stands", () => {
    const reading = volume(2, "reading");
    expect(seriesPosition(series({ volumes: [volume(1, "unread"), reading] }))).toEqual({ kind: "reading", volume: reading });
    const next = volume(2, "unread");
    expect(seriesPosition(series({ volumes: [volume(1, "read"), next] }))).toEqual({ kind: "next", volume: next });
    expect(seriesPosition(series({ books_read: 3 }))).toEqual({ kind: "done" });
    expect(seriesPosition(series({}))).toBeNull();
  });

  it("ignores unread specials when a series is finished", () => {
    const special: UserReadingOverviewVolumeDto = { ...volume(1, "unread"), volume_type: "hs" };
    expect(isSeriesDone(series({ volumes: [volume(1, "read"), special] }))).toBe(true);
    expect(isSeriesDone(series({ volumes: [special] }))).toBe(false);
    expect(isSeriesDone(series({ books_reading: 1, volumes: [volume(1, "read"), { ...special, status: "reading" }] }))).toBe(false);
  });

  it("shows a long series around the current volume", () => {
    const books = (read: number, total: number, open = false) =>
      Array.from({ length: total }, (_, i) =>
        volume(i + 1, i < read ? "read" : open && i === read ? "reading" : "unread"),
      );
    const numbers = (list: UserReadingOverviewVolumeDto[]) => volumesAroundPosition(list).map((v) => v.volume);
    expect(numbers(books(3, 16))).toHaveLength(16);
    expect(numbers(books(62, 100, true))).toEqual([61, 62, 63, 64, 65, 66, 67, 68]);
    expect(numbers(books(0, 100))[0]).toBe(1);
    expect(numbers(books(99, 100)).at(-1)).toBe(100);
    expect(numbers(books(100, 100))).toEqual([93, 94, 95, 96, 97, 98, 99, 100]);
  });

  it("drops the unknown parts of a page position", () => {
    const ref = { volume: 4, volume_type: "regular" as const, current_page: 9, page_count: 12 };
    expect(pagePosition(ref, en)).toBe("T4, page 9/12");
    expect(pagePosition({ ...ref, volume: null }, en)).toBe("Page 9/12");
    expect(pagePosition({ ...ref, page_count: 0 }, en)).toBe("T4");
  });

  it("combines the state filter and the search", () => {
    const list = [series({ series_name: "Zoé" }), series({ series_name: "Hoshi", books_read: 3 })];
    const names = (...args: [Parameters<typeof filterReadingSeries>[1], string]) =>
      filterReadingSeries(list, ...args).map((item) => item.series_name);
    expect(names("current", "")).toEqual(["Zoé"]);
    expect(names("done", "")).toEqual(["Hoshi"]);
    expect(names("all", " ZOE ")).toEqual(["Zoé"]);
    expect(names("done", "zoe")).toEqual([]);
  });

  it("formats days relative to the server date", () => {
    expect(relativeDay(TODAY, TODAY, "en", en)).toBe("today");
    // A clock skew must not produce a negative count.
    expect(relativeDay("2026-12-28", TODAY, "en", en)).toBe("today");
    expect(relativeDay("2026-12-26", TODAY, "fr", fr)).toBe("hier");
    expect(relativeDay("2026-12-20", TODAY, "fr", fr)).toBe("il y a 7 j");
    expect(relativeDay("2026-12-06", TODAY, "fr", fr)).toBe("6 déc.");
    expect(relativeDay("2025-11-03", TODAY, "en", en)).toBe("Nov 3, 2025");
    expect(relativeDay(null, TODAY, "en", en)).toBe("—");
    expect(relativeDay("x", TODAY, "en", en)).toBe("x");
  });

  it("groups the history by period then by series", () => {
    const periods = groupHistory(
      [
        book("a", 9, "2026-12-26"),
        book("b", 7, "2026-12-25"),
        book("c", 3, "2026-12-10"),
        book("d", 1, "2026-11-02", null),
        book("e", 1, null),
      ],
      TODAY,
      "en",
      en,
    );
    expect(periods.map((p) => [p.label, p.count])).toEqual([
      ["This week", 2],
      ["Earlier this month", 1],
      ["November 2026", 1],
      ["Unknown date", 1],
    ]);
    expect(periods[0].entries).toHaveLength(1);
    expect(periods[0].entries[0].books.map((b) => b.volume)).toEqual([7, 9]);
    expect(periods[0].entries[0].lastReadAt).toBe("2026-12-26");
    expect(periods[2].entries[0].name).toBe("Title d");
  });
});
