// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import type { GenreFacet, SeriesDto } from "@/lib/api";
import { genresApi, genreBrowsePath } from "@/lib/api/browser/genres";
import {
  ALL_VIEW,
  GENRES_PAGE_SIZE,
  UNTAGGED_VIEW,
  applyWrites,
  browseQuery,
  genreList,
  genreOptions,
  mergeFreshPage,
  sameView,
  viewAfterWrite,
  type GenreView,
} from "@/lib/genres/browse";

import { exportedMethods, resolveProxyRoute } from "../../helpers/proxyRoutes";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("genreBrowsePath", () => {
  it("repeats array keys and omits empty filters", () => {
    expect(
      genreBrowsePath("/api/genres/browse", {
        genres: ["Action", "Science-fiction & co"],
        exclude: [],
        libraryIds: ["l1", "l2"],
        untagged: false,
        q: "  ",
        page: 2,
        limit: 50,
      })
    ).toBe(
      "/api/genres/browse?genres=Action&genres=Science-fiction%20%26%20co&library_ids=l1&library_ids=l2&page=2&limit=50"
    );
  });

  it("sends untagged only when set", () => {
    expect(genreBrowsePath("/genres/browse", { untagged: true, q: " drag " })).toBe(
      "/genres/browse?untagged=true&q=drag"
    );
    expect(genreBrowsePath("/genres/browse", {})).toBe("/genres/browse");
  });
});

describe("genresApi.browse", () => {
  it("makes a single GET on an existing proxy route", async () => {
    const page = { items: [], total: 0, page: 1, limit: 100, facets: { genres: [], untagged: 0, total: 0 } };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(page), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(genresApi.browse({ genres: ["Action"], exclude: ["Horror"] })).resolves.toEqual(page);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/genres/browse?genres=Action&exclude=Horror");
    expect(init.method).toBe("GET");
    const file = resolveProxyRoute(url);
    expect(file).not.toBeNull();
    expect(exportedMethods(file!)).toContain("GET");
  });
});

const drama: GenreView = { kind: "genre", name: "Drame" };

function series(id: string, genres: string[] = [], extra: Partial<SeriesDto> = {}): SeriesDto {
  return { series_id: id, name: id, genres, min_age: null, ...extra } as SeriesDto;
}

describe("browseQuery", () => {
  it("sends one filter per view", () => {
    const base = { libraryIds: [], q: undefined, page: 1, limit: GENRES_PAGE_SIZE };
    expect(browseQuery(UNTAGGED_VIEW, "", "")).toEqual({ ...base, untagged: true });
    expect(browseQuery(ALL_VIEW, "", " ")).toEqual(base);
    expect(browseQuery(drama, "l1", " x ", 3)).toEqual({
      genres: ["Drame"],
      libraryIds: ["l1"],
      q: "x",
      page: 3,
      limit: GENRES_PAGE_SIZE,
    });
  });
});

describe("views", () => {
  it("compares views by kind and genre", () => {
    expect(sameView(drama, { kind: "genre", name: "Drame" })).toBe(true);
    expect(sameView(drama, { kind: "genre", name: "Humour" })).toBe(false);
    expect(sameView(ALL_VIEW, UNTAGGED_VIEW)).toBe(false);
  });

  it("follows a rename and leaves a deleted genre", () => {
    expect(viewAfterWrite(drama, { type: "rename", from: "Drame", to: "Tragédie" })).toEqual({
      kind: "genre",
      name: "Tragédie",
    });
    expect(viewAfterWrite(drama, { type: "delete", name: "Drame" })).toEqual(ALL_VIEW);
  });

  it("stays put for a write on another genre or from another view", () => {
    expect(viewAfterWrite(drama, { type: "delete", name: "Humour" })).toBe(drama);
    expect(viewAfterWrite(UNTAGGED_VIEW, { type: "delete", name: "Drame" })).toBe(UNTAGGED_VIEW);
  });
});

describe("applyWrites", () => {
  const items = [series("a", ["Drame"]), series("b")];
  const genresAfter = (write: Parameters<typeof applyWrites>[1][number]) =>
    applyWrites(items, [write]).map((item) => item.genres);

  it("adds a genre to the targeted series only, without duplicating it", () => {
    expect(genresAfter({ type: "assign", genre: "Drame", seriesIds: ["a", "b"] })).toEqual([["Drame"], ["Drame"]]);
    expect(genresAfter({ type: "applySuggestion", genre: "SF", seriesId: "b" })).toEqual([["Drame"], ["SF"]]);
  });

  it("removes a genre from one series, or from all of them", () => {
    expect(genresAfter({ type: "unassign", genre: "Drame", seriesId: "b" })).toEqual([["Drame"], []]);
    expect(genresAfter({ type: "unassign", genre: "Drame", seriesId: "a" })).toEqual([[], []]);
    expect(genresAfter({ type: "delete", name: "Drame" })).toEqual([[], []]);
  });

  it("merges a genre renamed to one the series already has", () => {
    expect(
      applyWrites([series("a", ["Drame", "SF"])], [{ type: "rename", from: "Drame", to: "SF" }])[0].genres,
    ).toEqual(["SF"]);
  });

  it("applies several writes in order, the age included", () => {
    const [, b] = applyWrites(items, [
      { type: "applySuggestion", genre: "SF", seriesId: "b" },
      { type: "applyAgeSuggestion", seriesId: "b", minAge: 12 },
    ]);
    expect(b).toMatchObject({ genres: ["SF"], min_age: 12 });
  });
});

describe("mergeFreshPage", () => {
  it("keeps visible rows in place, refreshes them and appends the new ones", () => {
    const tagged = series("a", ["Drame"]);
    const merged = mergeFreshPage(
      [tagged, series("b")],
      [series("c"), series("b", [], { book_count: 4 })],
    );
    expect(merged.map((item) => item.series_id)).toEqual(["a", "b", "c"]);
    expect(merged[0]).toBe(tagged);
    expect(merged[1].book_count).toBe(4);
  });
});

describe("genreList", () => {
  const facets = [
    { name: "Drame", series_count: 1 },
    { name: "Épopée", series_count: 4 },
    { name: "Action", series_count: 1 },
  ] as GenreFacet[];

  it("puts the most used first, then sorts by name", () => {
    expect(genreList(facets, "").map((genre) => genre.name)).toEqual(["Épopée", "Action", "Drame"]);
  });

  it("filters without accents nor case", () => {
    expect(genreList(facets, "epo").map((genre) => genre.name)).toEqual(["Épopée"]);
  });
});

describe("genreOptions", () => {
  const genres = ["Fantastique", "Science-fiction", "Science"];

  it("offers existing genres before creating one", () => {
    expect(genreOptions(genres, "fant")).toEqual([
      { name: "Fantastique", isNew: false },
      { name: "fant", isNew: true },
    ]);
  });

  it("puts the exact match first and does not offer to create it again", () => {
    expect(genreOptions(genres, "science").map((option) => option.name)).toEqual(["Science", "Science-fiction"]);
  });

  it("leaves out genres already set, and never recreates them", () => {
    expect(genreOptions(genres, "fantastique", ["Fantastique"])).toEqual([]);
  });

  it("lists genres before anything is typed", () => {
    expect(genreOptions(genres, " ").map((option) => option.name)).toEqual(genres);
  });
});
