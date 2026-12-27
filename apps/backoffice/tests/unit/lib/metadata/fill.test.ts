import { describe, expect, it } from "vitest";

import type { BookDetailsDto, SeriesMetadataDto } from "@/lib/api";
import {
  EMPTY_BOOK_DRAFT,
  EMPTY_SERIES_DRAFT,
  bookFillBody,
  draftTags,
  isBookDraftEmpty,
  isSeriesDraftEmpty,
  seriesFillBody,
} from "@/lib/metadata/fill";

const series: SeriesMetadataDto = {
  series_name: "Akira",
  authors: ["Otomo"],
  genres: ["SF"],
  description: null,
  publishers: [],
  start_year: null,
  min_age: null,
  total_volumes: 6,
  status: "ended",
  book_author: "Otomo",
  book_language: "fr",
  locked_fields: { authors: true, status: false },
};

describe("draftTags", () => {
  it("keeps a name typed but not confirmed, once", () => {
    expect(draftTags({ values: ["A"], input: " B " })).toEqual(["A", "B"]);
    expect(draftTags({ values: ["A"], input: "A" })).toEqual(["A"]);
  });
});

describe("empty drafts", () => {
  it("has nothing to save until a field holds a usable value", () => {
    expect(isSeriesDraftEmpty(EMPTY_SERIES_DRAFT)).toBe(true);
    expect(isSeriesDraftEmpty({ ...EMPTY_SERIES_DRAFT, description: "  ", year: "abc" })).toBe(true);
    expect(isSeriesDraftEmpty({ ...EMPTY_SERIES_DRAFT, minAge: 0 })).toBe(false);
    expect(isBookDraftEmpty(EMPTY_BOOK_DRAFT)).toBe(true);
    expect(isBookDraftEmpty({ ...EMPTY_BOOK_DRAFT, volume: "0" })).toBe(false);
  });
});

describe("seriesFillBody", () => {
  it("changes only the filled fields and sends every other one, locks included", () => {
    expect(
      seriesFillBody(series, {
        ...EMPTY_SERIES_DRAFT,
        description: " Néo-Tokyo ",
        publishers: { values: [], input: "Glénat" },
        year: "1982",
        minAge: 0,
      }),
    ).toEqual({
      new_name: "Akira",
      authors: ["Otomo"],
      genres: ["SF"],
      publishers: ["Glénat"],
      description: "Néo-Tokyo",
      start_year: 1982,
      min_age: 0,
      total_volumes: 6,
      status: "ended",
      locked_fields: { authors: true },
    });
  });

  it("never propagates the author or language to the books", () => {
    const body = seriesFillBody(series, EMPTY_SERIES_DRAFT);
    expect(body).not.toHaveProperty("author");
    expect(body).not.toHaveProperty("language");
  });
});

describe("bookFillBody", () => {
  const book = {
    title: "Akira 1",
    author: "Otomo",
    authors: ["Otomo"],
    series: "Akira",
    volume: 1,
    language: "fr",
    summary: null,
    isbn: null,
    publish_date: null,
    locked_fields: { isbn: true },
  } as unknown as BookDetailsDto;

  it("keeps the series, volume and locks of the book", () => {
    expect(bookFillBody(book, { ...EMPTY_BOOK_DRAFT, summary: "Résumé" })).toEqual({
      ...book,
      summary: "Résumé",
    });
  });

  it("aligns the legacy author on the first author typed", () => {
    const body = bookFillBody(
      { ...book, author: null, authors: [] },
      { ...EMPTY_BOOK_DRAFT, authors: { values: ["A", "B"], input: "" } },
    );
    expect(body).toMatchObject({ author: "A", authors: ["A", "B"] });
  });
});
