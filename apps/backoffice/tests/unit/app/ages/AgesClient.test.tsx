import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ ages: { browse: vi.fn(), assign: vi.fn(), aiSuggest: vi.fn() } }));

// The real translations: these tests read what the user reads.
vi.unmock("@/lib/i18n/context");
vi.mock("@/lib/api/browser", async (original) => ({
  ...(await original<typeof import("@/lib/api/browser")>()),
  browserApi: api,
}));

import { AgesClient } from "@/app/(app)/ages/AgesClient";
import type { AgeBrowsePage, LibraryDto, SeriesDto } from "@/lib/api";
import { LocaleProvider } from "@/lib/i18n/context";

function series(id: string, name: string, min_age: number | null = null): SeriesDto {
  return { series_id: id, name, genres: ["SF"], library_id: "l1", cover_url: null, min_age } as unknown as SeriesDto;
}

function page(items: SeriesDto[]): AgeBrowsePage {
  return {
    items,
    total: items.length,
    page: 1,
    limit: 100,
    facets: { ages: [{ min_age: 12, series_count: 4 }], no_min_age: items.length, total: 9 },
  };
}

const akira = series("s1", "Akira");
const blame = series("s2", "Blame");

function renderPage(items = [akira, blame]) {
  render(
    <LocaleProvider initialLocale="en">
      <AgesClient initialBrowse={page(items)} libraries={[{ id: "l1", name: "Manga" }] as LibraryDto[]} />
    </LocaleProvider>,
  );
}

const picker = (name: string) => screen.getByRole("group", { name: `Minimum age of ${name}` });

beforeEach(() => {
  vi.resetAllMocks();
  api.ages.browse.mockResolvedValue(page([blame]));
  api.ages.assign.mockImplementation(async (ids: string[], min_age: number | null) =>
    ids.map((series_id) => ({ series_id, min_age })),
  );
});

describe("AgesClient", () => {
  it("opens on series without an age, next to every age of the scale", () => {
    renderPage();
    const names = within(screen.getByRole("navigation")).getAllByRole("button").map((b) => b.textContent);
    expect(names).toEqual(["No age2", "All series9", "All ages0", "Ages 6+0", "Ages 12+4", "Ages 16+0", "Ages 18+0"]);
  });

  it("sets an age in one click, keeps the row in place, and clears it on a second click", async () => {
    renderPage();
    fireEvent.click(within(picker("Akira")).getByRole("button", { name: "Ages 12+" }));
    const clear = await within(picker("Akira")).findByRole("button", { name: "Remove: Ages 12+" });
    expect(api.ages.assign).toHaveBeenCalledWith(["s1"], 12);
    await waitFor(() => expect(clear).toBeEnabled());
    fireEvent.click(clear);
    await waitFor(() => expect(api.ages.assign).toHaveBeenLastCalledWith(["s1"], null));
  });

  it("shows the stored age when the mature genre raises it", async () => {
    api.ages.assign.mockResolvedValue([{ series_id: "s1", min_age: 16 }]);
    renderPage();
    fireEvent.click(within(picker("Akira")).getByRole("button", { name: "Ages 6+" }));
    expect(await within(picker("Akira")).findByRole("button", { name: "Remove: Ages 16+" })).toBeInTheDocument();
  });

  it("sets one age on the whole selection", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    const bar = screen.getByRole("region", { name: "Selection actions" });
    fireEvent.click(within(bar).getByRole("button", { name: "Ages 16+" }));
    await waitFor(() => expect(api.ages.assign).toHaveBeenCalledWith(["s1", "s2"], 16));
    await waitFor(() => expect(bar).not.toBeInTheDocument());
  });

  it("keeps a series checked while the selection was being saved", async () => {
    let finish = () => {};
    api.ages.assign.mockImplementation(
      (ids: string[], min_age: number) =>
        new Promise((resolve) => {
          finish = () => resolve(ids.map((series_id) => ({ series_id, min_age })));
        }),
    );
    renderPage();
    fireEvent.click(screen.getByRole("checkbox", { name: "Akira" }));
    fireEvent.click(within(screen.getByRole("region", { name: "Selection actions" })).getByRole("button", { name: "Ages 16+" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Blame" }));
    finish();
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Akira" })).not.toBeChecked());
    expect(screen.getByRole("checkbox", { name: "Blame" })).toBeChecked();
  });

  it("explains each AI suggestion and saves nothing before it is accepted", async () => {
    api.ages.aiSuggest.mockResolvedValue({
      suggestions: [
        { series_id: "s1", min_age: 16, reason: "Graphic violence" },
        { series_id: "s2", min_age: 12, reason: null },
      ],
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Suggest with AI" }));
    expect(await screen.findByText("Graphic violence")).toBeInTheDocument();
    expect(api.ages.aiSuggest).toHaveBeenCalledWith(["s1", "s2"], "en");
    expect(api.ages.assign).not.toHaveBeenCalled();

    fireEvent.click(within(picker("Akira")).getByRole("button", { name: "Accept: Ages 16+" }));
    await waitFor(() => expect(screen.queryByText("Graphic violence")).not.toBeInTheDocument());
    fireEvent.click(await screen.findByRole("button", { name: "Accept 1 suggestion" }));
    await waitFor(() => expect(api.ages.assign.mock.calls).toEqual([[["s1"], 16], [["s2"], 12]]));
  });

  it("keeps the suggestions whose save failed", async () => {
    api.ages.aiSuggest.mockResolvedValue({
      suggestions: [
        { series_id: "s1", min_age: 16, reason: "Violence" },
        { series_id: "s2", min_age: 12, reason: "Peur" },
      ],
    });
    api.ages.assign.mockImplementation(async (ids: string[], min_age: number) => {
      if (min_age === 16) throw new Error("down");
      return ids.map((series_id) => ({ series_id, min_age }));
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Suggest with AI" }));
    fireEvent.click(await screen.findByRole("button", { name: "Accept 2 suggestions" }));
    await waitFor(() => expect(screen.queryByText("Peur")).not.toBeInTheDocument());
    expect(screen.getByText("Violence")).toBeInTheDocument();
  });

  it("reads one age at a time", async () => {
    renderPage();
    fireEvent.click(within(screen.getByRole("navigation")).getByRole("button", { name: /Ages 12\+/ }));
    await waitFor(() =>
      expect(api.ages.browse).toHaveBeenCalledWith(expect.objectContaining({ minAge: 12 }), expect.anything()),
    );
  });
});
