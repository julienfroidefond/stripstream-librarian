import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const api = vi.hoisted(() => ({
  series: { genres: vi.fn(), metadata: vi.fn(), update: vi.fn() },
  books: { detail: vi.fn(), update: vi.fn() },
  metadata: { refreshLink: vi.fn(), providers: vi.fn(), search: vi.fn() },
}));
// The real translations: these tests read what the user reads.
vi.unmock("@/lib/i18n/context");
vi.mock("@/lib/api/browser", async (original) => ({
  ...(await original<typeof import("@/lib/api/browser")>()),
  browserApi: api,
}));

import { BookWorklist } from "@/app/components/metadata/BookWorklist";
import { MetadataFilters } from "@/app/components/metadata/MetadataFilters";
import { SeriesWorklist } from "@/app/components/metadata/SeriesWorklist";
import type { BookDto, LibraryDto, SeriesDto, SeriesGapsDto } from "@/lib/api";
import { LocaleProvider } from "@/lib/i18n/context";

const akira = {
  series_id: "s1",
  library_id: "l1",
  name: "Akira",
  first_book_id: null,
  cover_url: null,
  metadata_provider: null,
  genres: [],
} as unknown as SeriesDto;

function gaps(values: string[], link: Partial<SeriesGapsDto> = {}): SeriesGapsDto[] {
  return [{ series_id: "s1", gaps: values, link_id: null, link_provider: null, ...link }];
}

const show = (node: ReactNode) => render(<LocaleProvider initialLocale="en">{node}</LocaleProvider>);
const showSeries = (detail: SeriesGapsDto[], view = "all") =>
  show(<SeriesWorklist series={[akira]} gaps={detail} view={view} libraryNames={{ l1: "Manga" }} />);
const expand = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name, expanded: false }));

beforeEach(() => {
  vi.resetAllMocks();
  api.series.genres.mockResolvedValue(["Drame"]);
  api.metadata.providers.mockResolvedValue([]);
  api.metadata.search.mockResolvedValue([]);
});

describe("SeriesWorklist", () => {
  it("offers only the empty fields and saves them without losing the rest", async () => {
    api.series.metadata.mockResolvedValue({
      series_name: "Akira",
      authors: ["Otomo"],
      genres: [],
      description: "Néo-Tokyo",
      publishers: [],
      start_year: null,
      min_age: null,
      total_volumes: 6,
      status: "ended",
      locked_fields: { authors: true },
    });
    showSeries(gaps(["no_genre", "no_year", "no_min_age", "no_cover"]));
    expand(/Akira/);

    expect(screen.queryByRole("textbox", { name: "Description" })).not.toBeInTheDocument();
    expect(screen.getByText("Only available from a provider: Cover.")).toBeInTheDocument();
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();

    const genre = screen.getByRole("combobox", { name: "Add a genre" });
    fireEvent.change(genre, { target: { value: "dra" } });
    fireEvent.keyDown(genre, { key: "Enter" });
    // The completion list arrives asynchronously; either way the typed genre is kept.
    fireEvent.change(screen.getByRole("textbox", { name: "Year" }), { target: { value: "1982a" } });
    fireEvent.click(screen.getByRole("radio", { name: "16" }));
    fireEvent.click(save);

    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(api.series.update).toHaveBeenCalledWith(
      "s1",
      expect.objectContaining({
        new_name: "Akira",
        authors: ["Otomo"],
        description: "Néo-Tokyo",
        start_year: 1982,
        min_age: 16,
        total_volumes: 6,
        status: "ended",
        locked_fields: { authors: true },
      }),
    );
  });

  it("keeps what was typed when saving fails", async () => {
    api.series.metadata.mockRejectedValue(new Error("down"));
    showSeries(gaps(["no_description"]));
    expand(/Akira/);
    fireEvent.change(screen.getByRole("textbox", { name: "Description" }), { target: { value: "Texte" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.series.metadata).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
    expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue("Texte");
    expect(api.series.update).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("refreshes a linked series from its provider", async () => {
    showSeries(gaps(["no_year"], { link_id: "k1", link_provider: "anilist" }));
    expect(screen.getByText("Manga, linked to Anilist")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(api.metadata.refreshLink).toHaveBeenCalledWith("k1"));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
  });

  it("starts a provider search for an unlinked series, only on demand", async () => {
    showSeries(gaps(["no_year"]));
    expect(screen.getByText("Manga, no provider")).toBeInTheDocument();
    expect(api.metadata.providers).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() =>
      expect(api.metadata.search).toHaveBeenCalledWith(
        expect.objectContaining({ library_id: "l1", series_name: "Akira" }),
      ),
    );
    expect(api.metadata.search).toHaveBeenCalledTimes(1);
  });

  it("does not ask for the cover or the rating in the view to complete", () => {
    showSeries(gaps(["no_year", "no_cover", "no_community_score"]), "incomplete");
    expect(screen.getByText("Year")).toBeInTheDocument();
    expect(screen.queryByText("Cover")).not.toBeInTheDocument();
    expect(screen.queryByText("Public rating")).not.toBeInTheDocument();
  });

  it("asks nothing of a complete series", () => {
    showSeries(gaps([]));
    expect(screen.getByText("Complete")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Search" })).not.toBeInTheDocument();
  });
});

describe("BookWorklist", () => {
  const book = {
    id: "b1",
    library_id: "l1",
    title: "Akira 1",
    series: "Akira",
    thumbnail_url: null,
    updated_at: "2024-01-01",
    summary: null,
    isbn: null,
    author: "Otomo",
    authors: ["Otomo"],
    publish_date: "1982",
    language: "fr",
    volume: 1,
  } as unknown as BookDto;

  it("saves the empty fields of a book, keeping its series and locks", async () => {
    api.books.detail.mockResolvedValue({ ...book, locked_fields: { summary: true } });
    show(<BookWorklist books={[book]} view="incomplete" libraryNames={{ l1: "Manga" }} />);
    expand(/Akira 1/);
    fireEvent.change(screen.getByRole("textbox", { name: "ISBN" }), { target: { value: "978-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(api.books.update).toHaveBeenCalledWith(
      "b1",
      expect.objectContaining({ title: "Akira 1", series: "Akira", isbn: "978-2", locked_fields: { summary: true } }),
    );
  });

  it("explains a pending cover in the view that lists them", () => {
    show(<BookWorklist books={[book]} view="no_cover" libraryNames={{}} />);
    expect(within(screen.getByRole("listitem")).getByText("Cover")).toBeInTheDocument();
    expand(/Akira 1/);
    expect(screen.getByText(/generated automatically/)).toBeInTheDocument();
  });
});

describe("MetadataFilters", () => {
  it("combines search and library with the current view", async () => {
    show(
      <MetadataFilters
        query={{ tab: "books", gap: "no_isbn" }}
        search=""
        libraryId="l1"
        libraries={[{ id: "l1", name: "Manga" }, { id: "l2", name: "BD" }] as LibraryDto[]}
      />,
    );
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: " akira " } });
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith("/metadata?tab=books&gap=no_isbn&q=akira&library=l1", { scroll: false }),
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "" } });
    expect(router.replace).toHaveBeenLastCalledWith("/metadata?tab=books&gap=no_isbn&q=akira", { scroll: false });
  });
});
