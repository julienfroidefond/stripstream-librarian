import { describe, expect, it } from "vitest";

import {
  BOOKS_COLUMNS,
  METADATA_COLUMNS_MAX_AGE,
  SERIES_COLUMNS,
  defaultVisibleColumns,
  metadataColumnCookie,
  metadataColumns,
  parseVisibleColumns,
  serializeVisibleColumns,
} from "@/lib/metadata/columns";

describe("metadata columns registry", () => {
  it("keeps the historical columns as the series default", () => {
    expect(defaultVisibleColumns("series")).toEqual([
      "cover",
      "name",
      "provider",
      "status",
      "year",
      "genres",
      "volumes",
      "missing",
      "rating",
    ]);
  });

  it("keeps the historical columns as the books default", () => {
    expect(defaultVisibleColumns("books")).toEqual([
      "title",
      "series",
      "volume",
      "authors",
      "language",
      "pages",
      "format",
      "summary",
      "isbn",
    ]);
  });

  it("proposes every series and book field, including the hidden ones", () => {
    expect(SERIES_COLUMNS.map((column) => column.key)).toEqual([
      "cover",
      "name",
      "library",
      "provider",
      "status",
      "year",
      "age",
      "genres",
      "volumes",
      "read",
      "missing",
      "rating",
    ]);
    expect(BOOKS_COLUMNS.map((column) => column.key)).toEqual([
      "title",
      "series",
      "volume",
      "volumeType",
      "authors",
      "library",
      "language",
      "pages",
      "format",
      "size",
      "publishDate",
      "readingStatus",
      "summary",
      "isbn",
      "updated",
    ]);
  });

  it("uses a distinct cookie per table", () => {
    expect(metadataColumnCookie("series")).toBe("metadata_columns_series");
    expect(metadataColumnCookie("books")).toBe("metadata_columns_books");
    expect(METADATA_COLUMNS_MAX_AGE).toBe(31_536_000);
  });

  it("exposes the same definitions through metadataColumns", () => {
    expect(metadataColumns("series")).toBe(SERIES_COLUMNS);
    expect(metadataColumns("books")).toBe(BOOKS_COLUMNS);
  });
});

describe("parseVisibleColumns", () => {
  it("falls back to the defaults when no cookie is set", () => {
    expect(parseVisibleColumns("series", undefined)).toEqual(defaultVisibleColumns("series"));
    expect(parseVisibleColumns("books", null)).toEqual(defaultVisibleColumns("books"));
    expect(parseVisibleColumns("series", "")).toEqual(defaultVisibleColumns("series"));
  });

  it("falls back to the defaults when the cookie only holds unknown keys", () => {
    expect(parseVisibleColumns("series", "nope,unknown")).toEqual(defaultVisibleColumns("series"));
  });

  it("drops unknown keys and restores the canonical order", () => {
    expect(parseVisibleColumns("series", "rating,unknown,name,provider")).toEqual([
      "name",
      "provider",
      "rating",
    ]);
  });

  it("always restores the required identity column", () => {
    expect(parseVisibleColumns("series", "provider")).toEqual(["name", "provider"]);
    expect(parseVisibleColumns("books", "pages")).toEqual(["title", "pages"]);
  });

  it("accepts a selection reduced to the required column", () => {
    expect(parseVisibleColumns("books", "title")).toEqual(["title"]);
  });
});

describe("serializeVisibleColumns", () => {
  it("writes the keys in the canonical order", () => {
    expect(serializeVisibleColumns("series", ["rating", "name", "provider"])).toBe("name,provider,rating");
  });

  it("forces the required column and de-duplicates", () => {
    expect(serializeVisibleColumns("books", ["pages", "pages"])).toBe("title,pages");
  });

  it("round-trips through parseVisibleColumns", () => {
    const value = serializeVisibleColumns("books", ["isbn", "title", "authors", "nope"]);

    expect(parseVisibleColumns("books", value)).toEqual(["title", "authors", "isbn"]);
  });
});
