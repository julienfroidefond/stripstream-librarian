import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const stats = vi.hoisted(() => ({ readingOverviewYear: vi.fn() }));

vi.mock("@/lib/api/browser", () => ({ browserApi: { stats } }));

import { MyYear } from "@/app/components/reading-overview/MyYear";
import type { UserReadingOverviewDto } from "@/lib/api";
import { EMPTY_READING_YEAR, READING_YEAR } from "../fixtures/readingYear";

const TODAY = "2024-01-10";
const SLIDE_TIMEOUT = { timeout: 4000 };

const user: UserReadingOverviewDto = {
  user_id: "u1",
  username: "Alice",
  books_read: 3,
  books_reading: 0,
  series_in_progress: 0,
  last_read_at: null,
  currently_reading: [],
  recently_read: [],
  recently_read_total: 0,
  series_progress: [],
};

beforeEach(() => {
  stats.readingOverviewYear.mockReset();
});

async function openPresentation() {
  fireEvent.click(screen.getByTestId("my-year-trigger"));
  return screen.findByTestId("my-year-presentation", {}, SLIDE_TIMEOUT);
}

async function nextSlide(testId: string) {
  fireEvent.click(screen.getByRole("button", { name: "settings.readingOverview.myYearNext" }));
  return screen.findByTestId(testId, {}, SLIDE_TIMEOUT);
}

describe("MyYear", () => {
  it("shows a launcher button and opens the fullscreen presentation without refetching", async () => {
    render(<MyYear user={user} today={TODAY} initialYear={READING_YEAR} />);

    expect(stats.readingOverviewYear).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const trigger = screen.getByTestId("my-year-trigger");
    expect(trigger).toHaveTextContent("settings.readingOverview.myYear");
    expect(trigger).toHaveTextContent("2024");
    expect(trigger).toHaveTextContent("settings.readingOverview.myYearOpenHint");
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");

    const dialog = await openPresentation();
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute("aria-label", 'settings.readingOverview.myYearDialogLabel:{"year":2024}');
    expect(stats.readingOverviewYear).not.toHaveBeenCalled();

    expect(await screen.findByTestId("my-year-slide-intro", {}, SLIDE_TIMEOUT)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("2024");
    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(
      screen.getByText(
        'settings.readingOverview.myYearIntroNarrative:{"user":"Alice","year":2024,"books":"12","pages":"3,456","days":87}',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/settings\.readingOverview\.myYearFavorite/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "settings.readingOverview.myYearPrevious" }),
    ).toBeDisabled();
    expect(document.body.style.overflow).toBe("hidden");

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(
      () => expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      SLIDE_TIMEOUT,
    );
    expect(document.body.style.overflow).not.toBe("hidden");
    expect(trigger).toHaveFocus();
  });

  it("walks through every slide and finishes by closing the presentation", async () => {
    render(<MyYear user={user} today={TODAY} initialYear={READING_YEAR} />);
    await openPresentation();
    await screen.findByTestId("my-year-slide-intro", {}, SLIDE_TIMEOUT);

    await nextSlide("my-year-slide-stats");
    const statCards = screen.getAllByTestId("my-year-stat");
    expect(statCards).toHaveLength(4);
    expect(within(statCards[0]).getByText("12")).toBeInTheDocument();
    expect(within(statCards[1]).getByText("3,456")).toBeInTheDocument();
    expect(within(statCards[2]).getByText("87")).toBeInTheDocument();
    expect(within(statCards[3]).getByText("2")).toBeInTheDocument();
    expect(screen.getByText("settings.readingOverview.myYearStatsTitle")).toBeInTheDocument();
    expect(
      screen.getByText(
        'settings.readingOverview.myYearStatsNarrativeStreak:{"user":"Alice","books":"12","pages":"3,456","streak":9}',
      ),
    ).toBeInTheDocument();

    await nextSlide("my-year-slide-months");
    const bars = screen.getAllByTestId("my-year-bar");
    expect(bars).toHaveLength(12);
    expect(bars.filter((bar) => bar.getAttribute("data-best") === "true")).toHaveLength(1);
    expect(bars[3]).toHaveAttribute("data-best", "true");
    expect(
      screen.getByText(
        'settings.readingOverview.myYearMonthsNarrative:{"month":"April","books":4}',
      ),
    ).toBeInTheDocument();

    await nextSlide("my-year-slide-series");
    expect(
      screen.getByText(
        'settings.readingOverview.myYearSeriesNarrative:{"user":"Alice","year":2024,"series":"Frieren"}',
      ),
    ).toBeInTheDocument();
    const poster = screen.getByRole("link", { name: /Frieren/ });
    expect(poster).toHaveAttribute("href", "/series/s1");
    expect(within(poster).getByText("★ 9/10")).toBeInTheDocument();
    expect(within(poster).getByText(/myYearFavoriteBadge/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Berserk/ })).toBeInTheDocument();

    await nextSlide("my-year-slide-tastes");
    expect(screen.getByText("Fantasy")).toBeInTheDocument();
    expect(screen.getByText("Kentaro Miura")).toBeInTheDocument();
    expect(
      screen.getByText(
        'settings.readingOverview.myYearTastesNarrative:{"user":"Alice","genre":"Fantasy","author":"Kentaro Miura"}',
      ),
    ).toBeInTheDocument();

    await nextSlide("my-year-slide-finale");
    expect(screen.getByText("settings.readingOverview.myYearFinaleTitle")).toBeInTheDocument();
    expect(screen.getByText(/settings\.readingOverview\.myYearFavorite/)).toBeInTheDocument();
    expect(
      screen.getByText(
        'settings.readingOverview.myYearFinaleNarrative:{"user":"Alice","books":"12","pages":"3,456","year":2024,"nextYear":2025}',
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "settings.readingOverview.myYearFinish" }));
    await waitFor(
      () => expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      SLIDE_TIMEOUT,
    );
  });

  it("navigates with the keyboard and the slide dots", async () => {
    render(<MyYear user={user} today={TODAY} initialYear={READING_YEAR} />);
    await openPresentation();
    await screen.findByTestId("my-year-slide-intro", {}, SLIDE_TIMEOUT);

    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(await screen.findByTestId("my-year-slide-stats", {}, SLIDE_TIMEOUT)).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "ArrowLeft" });
    expect(await screen.findByTestId("my-year-slide-intro", {}, SLIDE_TIMEOUT)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: 'settings.readingOverview.myYearGoToSlide:{"index":4}' }),
    );
    expect(await screen.findByTestId("my-year-slide-series", {}, SLIDE_TIMEOUT)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: 'settings.readingOverview.myYearGoToSlide:{"index":4}' }),
    ).toHaveAttribute("aria-current", "step");
  });

  it("fetches the current year on open when the server prefetch failed", async () => {
    let resolve!: (value: typeof READING_YEAR) => void;
    stats.readingOverviewYear.mockReturnValue(
      new Promise<typeof READING_YEAR>((r) => {
        resolve = r;
      }),
    );

    render(<MyYear user={user} today={TODAY} />);
    expect(stats.readingOverviewYear).not.toHaveBeenCalled();

    await openPresentation();
    expect(stats.readingOverviewYear).toHaveBeenCalledWith("u1", 2024);
    expect(
      screen.getByRole("status", { name: "settings.readingOverview.myYearLoading" }),
    ).toBeInTheDocument();

    resolve(READING_YEAR);
    expect(await screen.findByTestId("my-year-slide-intro", {}, SLIDE_TIMEOUT)).toBeInTheDocument();
    expect(screen.getByText(/settings\.readingOverview\.myYearFavorite/)).toBeInTheDocument();
  });

  it("loads the selected year and shows its empty state", async () => {
    stats.readingOverviewYear.mockResolvedValue(EMPTY_READING_YEAR);

    render(<MyYear user={user} today={TODAY} initialYear={READING_YEAR} />);
    await openPresentation();
    await screen.findByTestId("my-year-slide-intro", {}, SLIDE_TIMEOUT);

    fireEvent.click(screen.getByRole("button", { name: "2023" }));

    expect(await screen.findByTestId("my-year-empty", {}, SLIDE_TIMEOUT)).toBeInTheDocument();
    expect(stats.readingOverviewYear).toHaveBeenCalledWith("u1", 2023);
    expect(screen.getByRole("button", { name: "2023" })).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.queryByRole("button", { name: "settings.readingOverview.myYearNext" }),
    ).not.toBeInTheDocument();
  });

  it("offers a retry when the recap fails to load", async () => {
    stats.readingOverviewYear
      .mockRejectedValueOnce(new Error("recap down"))
      .mockResolvedValueOnce(READING_YEAR);

    render(<MyYear user={user} today={TODAY} />);
    await openPresentation();

    expect(await screen.findByTestId("my-year-error", {}, SLIDE_TIMEOUT)).toBeInTheDocument();
    expect(screen.getByText("settings.readingOverview.loadError")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "settings.readingOverview.myYearRetry" }));

    expect(await screen.findByTestId("my-year-slide-intro", {}, SLIDE_TIMEOUT)).toBeInTheDocument();
    expect(stats.readingOverviewYear).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("my-year-error")).not.toBeInTheDocument();
  });

  it("rejects an unexpected payload instead of crashing", async () => {
    stats.readingOverviewYear.mockResolvedValue([{ year: 2024 }]);

    render(<MyYear user={user} today={TODAY} />);
    await openPresentation();

    expect(await screen.findByTestId("my-year-error", {}, SLIDE_TIMEOUT)).toBeInTheDocument();
    expect(screen.getByText("settings.readingOverview.loadError")).toBeInTheDocument();
  });
});
