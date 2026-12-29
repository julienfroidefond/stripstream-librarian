import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { READING_YEAR } from "../../fixtures/readingYear";

const api = vi.hoisted(() => ({
  getReadingOverview: vi.fn(),
  getReadingOverviewYear: vi.fn(),
  getBookCoverUrl: vi.fn((bookId: string) => `/covers/${bookId}.webp`),
}));
const activeUser = vi.hoisted(() => ({ getActiveUser: vi.fn() }));

vi.mock("@/lib/api", () => api);
vi.mock("@/lib/auth/activeUser", () => activeUser);
vi.mock("@/lib/i18n/server", () => ({
  getServerTranslations: async () => ({ t: (key: string) => key, locale: "en", setLocale: vi.fn() }),
}));

import ProgressPage from "@/app/(app)/progress/page";

const overview = [
  {
    user_id: "u1",
    username: "Alice",
    books_read: 3,
    books_reading: 1,
    series_in_progress: 1,
    last_read_at: "2024-01-01",
    user_rating: null,
    currently_reading: [
      {
        book_id: "b1",
        title: "Book1",
        series: "Series1",
        series_id: "s1",
        volume: 1,
        volume_type: "regular",
        current_page: 5,
        page_count: 10,
        last_read_at: "2024-01-01",
      },
    ],
    series_progress: [],
    recently_read: [],
    recently_read_total: 0,
  },
];

const currentYear = new Date().getUTCFullYear();
const fetchMock = vi.fn();

beforeEach(() => {
  api.getReadingOverview.mockReset();
  api.getReadingOverviewYear.mockReset().mockResolvedValue(READING_YEAR);
  api.getBookCoverUrl.mockClear();
  activeUser.getActiveUser.mockReset().mockResolvedValue({ userId: null, hasActiveUser: false });
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  window.localStorage.clear();
});

describe("ProgressPage", () => {
  it("renders the server-fetched overview and yearly recap launcher in the initial markup", async () => {
    api.getReadingOverview.mockResolvedValue(overview);

    render(await ProgressPage());

    expect(api.getReadingOverview).toHaveBeenCalledTimes(1);
    expect(api.getReadingOverviewYear).toHaveBeenCalledWith("u1", currentYear);
    expect(screen.getByText("nav.progress")).toBeInTheDocument();
    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("Series1")).toBeInTheDocument();
    expect(screen.getByTestId("my-year-trigger")).toBeInTheDocument();
    expect(screen.queryByText("Frieren")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByText("Chargement…")).not.toBeInTheDocument();
  });

  it("renders the empty state when there is no reading activity", async () => {
    api.getReadingOverview.mockResolvedValue([]);

    render(await ProgressPage());

    expect(screen.getByText("settings.readingOverview.noActivity")).toBeInTheDocument();
    expect(api.getReadingOverviewYear).not.toHaveBeenCalled();
  });

  it("locks the overview and the yearly recap to the selected reader", async () => {
    activeUser.getActiveUser.mockResolvedValue({ userId: "u1", hasActiveUser: true });
    api.getReadingOverview.mockResolvedValue([
      ...overview,
      { ...overview[0], user_id: "u2", username: "Bob", currently_reading: [] },
    ]);

    render(await ProgressPage());

    expect(api.getReadingOverviewYear).toHaveBeenCalledWith("u1", currentYear);
    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.queryByText("Bob")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });

  it("keeps the overview when the yearly recap prefetch fails and lets the client retry", async () => {
    api.getReadingOverview.mockResolvedValue(overview);
    api.getReadingOverviewYear.mockRejectedValue(new Error("recap down"));
    fetchMock.mockResolvedValue({ ok: true, json: async () => READING_YEAR });

    render(await ProgressPage());

    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("my-year-trigger"));

    expect(
      screen.getByRole("status", { name: "settings.readingOverview.myYearLoading" }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/reading-overview/u1/year?year=${currentYear}`,
      expect.objectContaining({ method: "GET" }),
    );
    expect(
      await screen.findByTestId("my-year-slide-intro", {}, { timeout: 4000 }),
    ).toBeInTheDocument();
  });

  it("propagates server fetch failures to the error boundary", async () => {
    api.getReadingOverview.mockRejectedValue(new Error("api down"));

    await expect(ProgressPage()).rejects.toThrow("api down");
    await waitFor(() => expect(api.getReadingOverviewYear).not.toHaveBeenCalled());
  });
});
