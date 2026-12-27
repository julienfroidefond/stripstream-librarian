import { describe, expect, it } from "vitest";

import type { SeriesDto } from "@/lib/api";
import { ageBrowsePath } from "@/lib/api/browser/ages";
import {
  ALL_AGES_VIEW,
  UNRATED_VIEW,
  ageList,
  ageQuery,
  applyAges,
  sameAgeView,
  suggestionWrites,
} from "@/lib/ages/browse";

describe("ageQuery", () => {
  it("asks for one view, keeping 0 as an age", () => {
    expect(ageBrowsePath("/x", ageQuery({ kind: "age", age: 0 }, "l1", " aki "))).toBe(
      "/x?min_age=0&library_id=l1&q=aki&page=1&limit=100",
    );
    expect(ageBrowsePath("/x", ageQuery(UNRATED_VIEW, "", "", 2))).toBe("/x?no_min_age=true&page=2&limit=100");
    expect(ageBrowsePath("/x", ageQuery(ALL_AGES_VIEW, "", ""))).toBe("/x?page=1&limit=100");
  });
});

describe("sameAgeView", () => {
  it("compares the age of two age views", () => {
    expect(sameAgeView({ kind: "age", age: 6 }, { kind: "age", age: 12 })).toBe(false);
    expect(sameAgeView({ kind: "age", age: 6 }, { kind: "age", age: 6 })).toBe(true);
    expect(sameAgeView(UNRATED_VIEW, ALL_AGES_VIEW)).toBe(false);
  });
});

describe("ageList", () => {
  it("shows the whole scale and the other ages in use", () => {
    expect(ageList([{ min_age: 13, series_count: 2 }, { min_age: 0, series_count: 4 }])).toEqual([
      { age: 0, count: 4 },
      { age: 6, count: 0 },
      { age: 12, count: 0 },
      { age: 13, count: 2 },
      { age: 16, count: 0 },
      { age: 18, count: 0 },
    ]);
  });
});

describe("applyAges", () => {
  it("shows what was stored, a cleared age included", () => {
    const items = [
      { series_id: "a", min_age: 6 },
      { series_id: "b", min_age: 6 },
    ] as SeriesDto[];
    expect(applyAges(items, [{ series_id: "a", min_age: null }]).map((item) => item.min_age)).toEqual([null, 6]);
  });
});

describe("suggestionWrites", () => {
  it("groups the series by age", () => {
    const suggestion = (series_id: string, min_age: number) => ({ series_id, min_age, reason: null });
    expect(suggestionWrites([suggestion("a", 12), suggestion("b", 0), suggestion("c", 12)])).toEqual([
      { age: 12, seriesIds: ["a", "c"] },
      { age: 0, seriesIds: ["b"] },
    ]);
  });
});
