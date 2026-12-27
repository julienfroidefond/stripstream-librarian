import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  genres: {
    browse: vi.fn(),
    assign: vi.fn(),
    unassign: vi.fn(),
    rename: vi.fn(),
    remove: vi.fn(),
    aiSuggest: vi.fn(),
  },
  series: { updateMinAge: vi.fn() },
}));

// The real translations: these tests read what the user reads.
vi.unmock("@/lib/i18n/context");
vi.mock("@/lib/api/browser", async (original) => ({
  ...(await original<typeof import("@/lib/api/browser")>()),
  browserApi: api,
}));

import { GenresClient } from "@/app/(app)/genres/GenresClient";
import type { GenreBrowsePage, LibraryDto, SeriesDto } from "@/lib/api";
import { LocaleProvider } from "@/lib/i18n/context";

function series(id: string, name: string, genres: string[] = []): SeriesDto {
  return {
    series_id: id,
    name,
    genres,
    library_id: "l1",
    book_count: 3,
    first_book_id: null,
    first_book_updated_at: null,
    cover_url: null,
    min_age: null,
  } as unknown as SeriesDto;
}

function page(items: SeriesDto[], total = items.length): GenreBrowsePage {
  return {
    items,
    total,
    page: 1,
    limit: 100,
    facets: {
      genres: [
        { name: "Drame", series_count: 1, cover: null },
        { name: "Humour", series_count: 5, cover: null },
      ],
      untagged: total,
      total: 9,
    },
  };
}

const akira = series("s1", "Akira");
const blame = series("s2", "Blame");

function renderPage(initial = page([akira, blame])) {
  render(
    <LocaleProvider initialLocale="en">
      <GenresClient initialBrowse={initial} libraries={[{ id: "l1", name: "Manga" }] as LibraryDto[]} />
    </LocaleProvider>,
  );
}

const row = (name: string) => screen.getByRole("link", { name }).closest("li") as HTMLElement;
const lastQuery = () => api.genres.browse.mock.lastCall?.[0];

beforeEach(() => {
  vi.resetAllMocks();
  api.genres.browse.mockResolvedValue(page([blame]));
});

describe("GenresClient", () => {
  it("opens on series without genre, with genres sorted by use", () => {
    renderPage();
    expect(screen.getByRole("heading", { name: /No genre/ })).toBeInTheDocument();
    const names = within(screen.getByRole("navigation")).getAllByRole("button").map((b) => b.textContent);
    expect(names).toEqual(["No genre2", "All series9", "Humour5", "Drame1"]);
    expect(api.genres.browse).not.toHaveBeenCalled();
  });

  it("keeps a freshly tagged series in place so it can get a second genre", async () => {
    renderPage();
    fireEvent.click(within(row("Akira")).getByRole("button", { name: "Add a genre to Akira" }));
    const input = within(row("Akira")).getByRole("combobox");
    fireEvent.change(input, { target: { value: "dra" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(api.genres.assign).toHaveBeenCalledWith("Drame", ["s1"]));
    await waitFor(() => expect(lastQuery()).toMatchObject({ untagged: true, page: 1 }));
    expect(await within(row("Akira")).findByText("Drame")).toBeInTheDocument();
    expect(within(row("Akira")).getByRole("combobox")).toHaveValue("");
    // The counter follows the server.
    await waitFor(() => expect(screen.getByRole("heading", { name: /No genre/ })).toHaveTextContent("1 series"));
  });

  it("removes one genre from one series only", async () => {
    renderPage(page([series("s1", "Akira", ["Drame"])]));
    fireEvent.click(screen.getByRole("button", { name: "Remove Drame from Akira" }));
    await waitFor(() => expect(api.genres.unassign).toHaveBeenCalledWith("Drame", ["s1"]));
    expect(api.genres.remove).not.toHaveBeenCalled();
    await waitFor(() => expect(within(row("Akira")).queryByText("Drame")).not.toBeInTheDocument());
  });

  it("keeps the row unchanged when the write fails", async () => {
    api.genres.unassign.mockRejectedValue(new Error("down"));
    renderPage(page([series("s1", "Akira", ["Drame"])]));
    fireEvent.click(screen.getByRole("button", { name: "Remove Drame from Akira" }));
    await waitFor(() => expect(api.genres.unassign).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: "Remove Drame from Akira" })).toBeEnabled());
    expect(api.genres.browse).not.toHaveBeenCalled();
  });

  it("shows one genre at a time, renames it in place and follows the new name", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^Humour/ }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ genres: ["Humour"] }));
    expect(lastQuery()).not.toHaveProperty("exclude");

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByRole("textbox", { name: "New name" }), { target: { value: " Comédie " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.genres.rename).toHaveBeenCalledWith("Humour", "Comédie"));
    await waitFor(() => expect(lastQuery()).toMatchObject({ genres: ["Comédie"] }));
    expect(await screen.findByRole("heading", { name: /Comédie/ })).toBeInTheDocument();
  });

  it("deletes a genre after confirmation and goes back to every series", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^Humour/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(api.genres.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.genres.remove).toHaveBeenCalledWith("Humour"));
    expect(await screen.findByRole("heading", { name: /All series/ })).toBeInTheDocument();
    confirm.mockRestore();
  });

  it("adds a genre to the checked series in one write", async () => {
    renderPage();
    expect(screen.queryByRole("region", { name: "Selection actions" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    const bar = screen.getByRole("region", { name: "Selection actions" });
    expect(bar).toHaveTextContent("2 selected");
    fireEvent.change(within(bar).getByRole("combobox"), { target: { value: "humour" } });
    fireEvent.click(within(bar).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(api.genres.assign).toHaveBeenCalledWith("Humour", ["s1", "s2"]));
  });

  it("accepts AI suggestions one by one, then all the others, and keeps the rejected ones", async () => {
    api.genres.aiSuggest.mockResolvedValue({
      suggestions: [
        { series_id: "s1", name: "Akira", tags: ["Drame", "Humour"], min_age: 16 },
        { series_id: "s2", name: "Blame", tags: ["Drame"], min_age: null },
      ],
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Suggest with AI" }));
    await waitFor(() => expect(api.genres.aiSuggest).toHaveBeenCalledWith(["s1", "s2"]));
    expect(await screen.findByRole("button", { name: "Accept 4 suggestions" })).toBeInTheDocument();
    expect(api.genres.assign).not.toHaveBeenCalled();

    fireEvent.click(within(row("Akira")).getByRole("button", { name: "Accept Drame" }));
    await waitFor(() => expect(api.genres.assign).toHaveBeenCalledWith("Drame", ["s1"]));
    // Tagged, hence out of the "no genre" page, but its other suggestions are still there.
    const acceptAll = await screen.findByRole("button", { name: "Accept 3 suggestions" });
    await waitFor(() => expect(within(row("Akira")).queryByRole("button", { name: "Accept Drame" })).toBeNull());

    api.genres.assign.mockImplementation(async (genre: string) => {
      if (genre === "Humour") throw new Error("down");
    });
    fireEvent.click(acceptAll);
    await waitFor(() => expect(api.series.updateMinAge).toHaveBeenCalledWith("s1", 16));
    expect(await screen.findByRole("button", { name: "Accept 1 suggestion" })).toBeInTheDocument();
    expect(within(row("Akira")).getByRole("button", { name: "Accept Humour" })).toBeInTheDocument();
  });

  it("dismisses the suggestions of one series without writing anything", async () => {
    api.genres.aiSuggest.mockResolvedValue({
      suggestions: [{ series_id: "s1", name: "Akira", tags: ["Drame"], min_age: 0 }],
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Suggest with AI" }));
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("button", { name: /^Accept/ })).not.toBeInTheDocument();
    expect(api.genres.assign).not.toHaveBeenCalled();
  });

  it("clears rows of the previous view instead of merging them", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^Humour/ }));
    await waitFor(() => expect(screen.queryByRole("link", { name: "Akira" })).not.toBeInTheDocument());
    expect(screen.getByRole("link", { name: "Blame" })).toBeInTheDocument();
  });
});
