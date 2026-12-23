// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { GenreWrite } from "@/lib/genres/actions";
import {
  pruneAppliedSuggestions,
  suggestionWrites,
  suggestionsWrites,
  type SuggestionLike,
} from "@/lib/genres/suggestions";

const suggestion = (overrides: Partial<SuggestionLike> = {}): SuggestionLike => ({
  series_id: "s1",
  tags: ["Action", "Aventure"],
  min_age: 12,
  ...overrides,
});

describe("suggestionWrites", () => {
  it("maps tags and the proposed age to writes, tags first", () => {
    expect(suggestionWrites(suggestion())).toEqual([
      { type: "applySuggestion", genre: "Action", seriesId: "s1" },
      { type: "applySuggestion", genre: "Aventure", seriesId: "s1" },
      { type: "applyAgeSuggestion", seriesId: "s1", minAge: 12 },
    ]);
  });

  it("omits the age write when the suggestion has no age", () => {
    expect(suggestionWrites(suggestion({ tags: ["Action"], min_age: null }))).toEqual([
      { type: "applySuggestion", genre: "Action", seriesId: "s1" },
    ]);
  });

  it("keeps age 0 (all ages) as an explicit write", () => {
    expect(suggestionWrites(suggestion({ tags: [], min_age: 0 }))).toEqual([
      { type: "applyAgeSuggestion", seriesId: "s1", minAge: 0 },
    ]);
  });

  it("concatenates every card in order for a save-all batch", () => {
    expect(
      suggestionsWrites([
        suggestion({ series_id: "s1", tags: ["Action"], min_age: null }),
        suggestion({ series_id: "s2", tags: [], min_age: 16 }),
      ]),
    ).toEqual([
      { type: "applySuggestion", genre: "Action", seriesId: "s1" },
      { type: "applyAgeSuggestion", seriesId: "s2", minAge: 16 },
    ]);
  });
});

describe("pruneAppliedSuggestions", () => {
  it("removes only accepted tags and ages and drops emptied cards", () => {
    const cards = [
      suggestion({ series_id: "s1", tags: ["Action", "Aventure"], min_age: 12 }),
      suggestion({ series_id: "s2", tags: ["Drame"], min_age: 16 }),
    ];

    expect(
      pruneAppliedSuggestions(cards, [
        { type: "applySuggestion", genre: "Action", seriesId: "s1" },
        { type: "applyAgeSuggestion", seriesId: "s2", minAge: 16 },
      ]),
    ).toEqual([
      { series_id: "s1", tags: ["Aventure"], min_age: 12 },
      { series_id: "s2", tags: ["Drame"], min_age: null },
    ]);

    expect(
      pruneAppliedSuggestions(cards, [
        { type: "applySuggestion", genre: "Action", seriesId: "s1" },
        { type: "applySuggestion", genre: "Aventure", seriesId: "s1" },
        { type: "applyAgeSuggestion", seriesId: "s1", minAge: 12 },
        { type: "applySuggestion", genre: "Drame", seriesId: "s2" },
        { type: "applyAgeSuggestion", seriesId: "s2", minAge: 16 },
      ]),
    ).toEqual([]);
  });

  it("keeps failed or untouched tags and ages for retry", () => {
    const cards = [
      suggestion({ series_id: "s1", tags: ["Action", "Aventure"], min_age: 12 }),
      suggestion({ series_id: "s2", tags: ["Drame"], min_age: 16 }),
    ];

    // Only Action and s2's age reached the server: the failed writes are not in `applied`.
    const applied: GenreWrite[] = [
      { type: "applySuggestion", genre: "Action", seriesId: "s1" },
      { type: "applyAgeSuggestion", seriesId: "s2", minAge: 16 },
    ];
    expect(pruneAppliedSuggestions(cards, applied)).toEqual([
      suggestion({ series_id: "s1", tags: ["Aventure"], min_age: 12 }),
      suggestion({ series_id: "s2", tags: ["Drame"], min_age: null }),
    ]);
  });

  it("returns the cards unchanged when no apply write succeeded", () => {
    const cards = [suggestion()];
    const retained = pruneAppliedSuggestions(cards, [
      { type: "delete", name: "Action" },
    ]);
    expect(retained).toEqual(cards);
    expect(retained).not.toBe(cards);
  });
});
