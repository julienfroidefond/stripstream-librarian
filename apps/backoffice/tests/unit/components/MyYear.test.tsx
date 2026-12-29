import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const stats = vi.hoisted(() => ({ readingOverviewYear: vi.fn() }));

vi.mock("@/lib/api/browser", () => ({ browserApi: { stats } }));

import { MyYear } from "@/app/components/reading-overview/MyYear";
import type { UserReadingOverviewDto } from "@/lib/api";
import { EMPTY_READING_YEAR, READING_YEAR } from "../fixtures/readingYear";

const TODAY = "2024-01-10";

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

describe("MyYear", () => {
  it("renders the recap prefetched on the server without fetching again", () => {
    render(<MyYear user={user} today={TODAY} initialYear={READING_YEAR} />);

    expect(stats.readingOverviewYear).not.toHaveBeenCalled();
    expect(screen.getByTestId("my-year")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("2024");

    const statCards = screen.getAllByTestId("my-year-stat");
    expect(statCards).toHaveLength(4);
    expect(within(statCards[0]).getByText("12")).toBeInTheDocument();
    expect(within(statCards[1]).getByText("3,456")).toBeInTheDocument();
    expect(within(statCards[2]).getByText("87")).toBeInTheDocument();
    expect(within(statCards[3]).getByText("2")).toBeInTheDocument();

    const bars = screen.getAllByTestId("my-year-bar");
    expect(bars).toHaveLength(12);
    expect(bars.filter((bar) => bar.getAttribute("data-best") === "true")).toHaveLength(1);
    expect(bars[3]).toHaveAttribute("data-best", "true");

    const poster = screen.getByRole("link", { name: /Frieren/ });
    expect(poster).toHaveAttribute("href", "/series/s1");
    expect(within(poster).getByText("★ 9/10")).toBeInTheDocument();
    expect(within(poster).getByText(/myYearFavoriteBadge/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Berserk/ })).toBeInTheDocument();

    expect(screen.getByText("Fantasy")).toBeInTheDocument();
    expect(screen.getByText("Kentaro Miura")).toBeInTheDocument();
  });

  it("shows a skeleton while fetching, then the recap", async () => {
    let resolve!: (value: typeof READING_YEAR) => void;
    stats.readingOverviewYear.mockReturnValue(
      new Promise<typeof READING_YEAR>((r) => {
        resolve = r;
      }),
    );

    render(<MyYear user={user} today={TODAY} />);

    expect(
      screen.getByRole("status", { name: "settings.readingOverview.myYearLoading" }),
    ).toBeInTheDocument();
    expect(stats.readingOverviewYear).toHaveBeenCalledWith("u1", 2024);

    resolve(READING_YEAR);
    expect(await screen.findByText("Frieren")).toBeInTheDocument();
  });

  it("loads the selected year and shows its empty state", async () => {
    stats.readingOverviewYear.mockResolvedValue(EMPTY_READING_YEAR);

    render(<MyYear user={user} today={TODAY} initialYear={READING_YEAR} />);

    fireEvent.click(screen.getByRole("button", { name: "2023" }));

    expect(await screen.findByTestId("my-year-empty")).toBeInTheDocument();
    expect(stats.readingOverviewYear).toHaveBeenCalledWith("u1", 2023);
    expect(screen.getByRole("button", { name: "2023" })).toHaveAttribute("aria-pressed", "true");
  });

  it("offers a retry when the recap fails to load", async () => {
    stats.readingOverviewYear
      .mockRejectedValueOnce(new Error("recap down"))
      .mockResolvedValueOnce(READING_YEAR);

    render(<MyYear user={user} today={TODAY} />);

    expect(await screen.findByTestId("my-year-error")).toBeInTheDocument();
    expect(screen.getByText("settings.readingOverview.loadError")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "settings.readingOverview.myYearRetry" }));

    expect(await screen.findByText("Frieren")).toBeInTheDocument();
    expect(stats.readingOverviewYear).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByTestId("my-year-error")).not.toBeInTheDocument());
  });

  it("rejects an unexpected payload instead of crashing", async () => {
    stats.readingOverviewYear.mockResolvedValue([{ year: 2024 }]);

    render(<MyYear user={user} today={TODAY} />);

    expect(await screen.findByTestId("my-year-error")).toBeInTheDocument();
    expect(screen.getByText("settings.readingOverview.loadError")).toBeInTheDocument();
  });
});
