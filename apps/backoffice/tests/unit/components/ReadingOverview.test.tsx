import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ReadingOverview } from "@/app/components/ReadingOverview";
import type { UserReadingOverviewDto } from "@/lib/api";
import { READING_YEAR } from "../fixtures/readingYear";

const TODAY = "2024-01-10";
const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  window.localStorage.clear();
});

const overview: UserReadingOverviewDto[] = [
  {
    user_id: "u1",
    username: "Alice",
    books_read: 3,
    books_reading: 1,
    series_in_progress: 1,
    last_read_at: "2024-01-01",
    currently_reading: [
      {
        book_id: "b1",
        title: "Book1",
        series: "Series1",
        series_id: "s1",
        volume: null,
        volume_type: "regular",
        current_page: 5,
        page_count: 10,
        last_read_at: "2024-01-01",
      },
      {
        book_id: "b2",
        title: "Book2",
        series: null,
        series_id: null,
        volume: null,
        volume_type: "regular",
        current_page: 0,
        page_count: 0,
        last_read_at: null,
      },
    ],
    series_progress: [
      {
        series_id: "s1",
        series_name: "Serie1",
        first_book_id: "b1",
        books_total: 3,
        books_read: 2,
        books_reading: 1,
        books_unread: 0,
        last_read_at: "2024-01-02",
        user_rating: 8,
        volumes: [
          { volume: 1, volume_type: "regular", status: "read", current_page: 0, page_count: 20 },
          { volume: 2, volume_type: "regular", status: "read", current_page: 0, page_count: 20 },
          { volume: 3, volume_type: "regular", status: "reading", current_page: 10, page_count: 20 },
        ],
      },
      {
        series_id: null,
        series_name: "Unclassified",
        first_book_id: null,
        books_total: 0,
        books_read: 0,
        books_reading: 0,
        books_unread: 0,
        last_read_at: null,
        user_rating: null,
        volumes: [],
      },
    ],
    recently_read: [
      {
        book_id: "b9",
        title: "R1",
        series: "S",
        series_id: "s1",
        volume: null,
        volume_type: "regular",
        current_page: 0,
        page_count: 100,
        last_read_at: "2024-01-03",
      },
      {
        book_id: "b10",
        title: "R2",
        series: null,
        series_id: null,
        volume: null,
        volume_type: "regular",
        current_page: 0,
        page_count: 0,
        last_read_at: null,
      },
    ],
    recently_read_total: 2,
  },
  {
    user_id: "u2",
    username: "Bob",
    books_read: 0,
    books_reading: 0,
    series_in_progress: 0,
    last_read_at: null,
    currently_reading: [],
    recently_read: [],
    recently_read_total: 0,
    series_progress: [],
  },
];

const serieBooks = [
  { book_id: "b1", title: "V1", volume: 1, volume_type: "regular", status: "read", current_page: 0, page_count: 100, last_read_at: "2024-01-02" },
  { book_id: "b2", title: "V2", volume: null, volume_type: "hs", status: "reading", current_page: 10, page_count: 20, last_read_at: null },
  { book_id: "b3", title: "V3", volume: 2, volume_type: "oneshot", status: "unread", current_page: 0, page_count: 50, last_read_at: "x" },
  { book_id: "b4", title: "V4", volume: 3, volume_type: "integral", status: "read", current_page: 0, page_count: 0, last_read_at: null },
];

function mockSeriesBooks(payload: unknown = serieBooks) {
  fetchMock.mockResolvedValue({ ok: true, json: async () => payload });
}

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const chooseInMenu = (item: string) => {
  press("settings.readingOverview.more");
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
};
const showAllSeries = () => press(/filterAll/);

describe("ReadingOverview", () => {
  it("renders the selected user's overview and expands series volumes", async () => {
    mockSeriesBooks();
    render(<ReadingOverview today={TODAY} initialData={overview} initialYear={READING_YEAR} />);

    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("Bob")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Alice/ })).toHaveAttribute("aria-selected", "true");
    // Current reads: series name, or the title of a book without a series.
    expect(screen.getByText("Series1")).toBeInTheDocument();
    expect(screen.getByText("Book2")).toBeInTheDocument();
    expect(screen.getByText("Serie1")).toBeInTheDocument();
    showAllSeries();
    expect(screen.getByText("Unclassified")).toBeInTheDocument();
    expect(screen.queryByText("Chargement…")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Serie1"));
    expect(screen.getAllByTestId("volume-skeleton").length).toBeGreaterThan(0);
    expect(await screen.findByText("V1")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/reading-overview/u1/series-books?series_id=s1",
      expect.objectContaining({ method: "GET" })
    );
    expect(screen.getByText("T1")).toBeInTheDocument();
    expect(screen.getByText("OS")).toBeInTheDocument();
    expect(screen.getByText("Int 3")).toBeInTheDocument();
    expect(screen.getByText(/10\/20/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("Serie1"));
    expect(screen.queryByText("V1")).not.toBeInTheDocument();

    // Re-expanding reuses the already-loaded books.
    fireEvent.click(screen.getByText("Serie1"));
    expect(screen.getByText("V1")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("Unclassified"));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/reading-overview/u1/series-books",
        expect.objectContaining({ method: "GET" })
      ),
    );

    fireEvent.click(screen.getByRole("tab", { name: /Bob/ }));
    expect(await screen.findByText("settings.readingOverview.noSeries")).toBeInTheDocument();
    expect(screen.queryByText("Series1")).not.toBeInTheDocument();
  });

  it("switches the series statuses between list and grid views", async () => {
    mockSeriesBooks();
    render(<ReadingOverview today={TODAY} initialData={overview} initialYear={READING_YEAR} />);

    expect(screen.getByTestId("series-list")).toBeInTheDocument();
    expect(screen.queryByTestId("series-grid")).not.toBeInTheDocument();

    chooseInMenu("settings.readingOverview.viewGrid");
    expect(screen.getByTestId("series-grid")).toBeInTheDocument();
    expect(screen.queryByTestId("series-list")).not.toBeInTheDocument();
    expect(screen.getByText("Serie1")).toBeInTheDocument();
    expect(window.localStorage.getItem("stripstream:reading-overview:series-view")).toBe("grid");

    // Cards stay expandable to reveal the series volumes.
    fireEvent.click(screen.getByText("Serie1"));
    expect(await screen.findByText("V1")).toBeInTheDocument();

    chooseInMenu("settings.readingOverview.viewList");
    expect(screen.getByTestId("series-list")).toBeInTheDocument();
    expect(screen.queryByTestId("series-grid")).not.toBeInTheDocument();
    expect(window.localStorage.getItem("stripstream:reading-overview:series-view")).toBe("list");
  });

  it("restores the persisted series view from localStorage", async () => {
    window.localStorage.setItem("stripstream:reading-overview:series-view", "grid");
    render(<ReadingOverview today={TODAY} initialData={overview} initialYear={READING_YEAR} />);

    expect(await screen.findByTestId("series-grid")).toBeInTheDocument();
    expect(screen.queryByTestId("series-list")).not.toBeInTheDocument();
  });

  it("hydrates the server-rendered list then applies the persisted grid view", async () => {
    window.localStorage.setItem("stripstream:reading-overview:series-view", "grid");

    const html = renderToString(<ReadingOverview today={TODAY} initialData={overview} initialYear={READING_YEAR} />);
    expect(html).toContain('data-testid="series-list"');
    expect(html).not.toContain('data-testid="series-grid"');

    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);

    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previousActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    let root: ReturnType<typeof hydrateRoot> | null = null;

    try {
      await act(async () => {
        root = hydrateRoot(container, <ReadingOverview today={TODAY} initialData={overview} initialYear={READING_YEAR} />);
      });

      await waitFor(() => {
        expect(container.querySelector('[data-testid="series-grid"]')).not.toBeNull();
      });
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
      actEnvironment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
      consoleError.mockRestore();
    }
  });

  it("collapses long series lists behind a show-all toggle", async () => {
    const series = Array.from({ length: 14 }, (_, i) => ({
      series_id: `s${i}`,
      series_name: `Series ${i}`,
      books_total: 1,
      books_read: 0,
      books_reading: 0,
      books_unread: 1,
      last_read_at: null,
      first_book_id: null,
      user_rating: null,
      volumes: [],
    }));
    render(
      <ReadingOverview today={TODAY} initialData={[{ ...overview[1], series_progress: series }]} initialYear={READING_YEAR} />,
    );

    expect(screen.getByText("Series 11")).toBeInTheDocument();
    expect(screen.queryByText("Series 12")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText(/settings\.readingOverview\.showAll/));
    expect(screen.getByText("Series 13")).toBeInTheDocument();
    fireEvent.click(screen.getByText("settings.readingOverview.showLess"));
    expect(screen.queryByText("Series 13")).not.toBeInTheDocument();
  });

  it("dims unread volumes and keeps read/reading markers", async () => {
    mockSeriesBooks();
    render(<ReadingOverview today={TODAY} initialData={overview} initialYear={READING_YEAR} />);

    fireEvent.click(screen.getByText("Serie1"));
    expect(await screen.findByText("V3")).toBeInTheDocument();

    expect(screen.getByText("V3").closest("a")?.querySelector(".opacity-45")).not.toBeNull();
    expect(screen.getByText("V1").closest("a")?.querySelector(".opacity-45")).toBeNull();
    expect(screen.getByText("V2").closest("a")?.textContent).toContain("10/20");
  });

  it("applies the shared reveal and stagger animations", () => {
    const { container } = render(<ReadingOverview today={TODAY} initialData={overview} initialYear={READING_YEAR} />);

    expect(container.querySelectorAll("[data-reveal]")).toHaveLength(2);
    expect(container.querySelector(".stagger-deal")).not.toBeNull();
  });

  it("shows an error when series books fail to load", async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) });
    render(<ReadingOverview today={TODAY} initialData={overview} initialYear={READING_YEAR} />);

    fireEvent.click(screen.getByText("Serie1"));
    expect(await screen.findByText("settings.readingOverview.loadError")).toBeInTheDocument();
  });

  it("shows an empty state when there is no activity", () => {
    render(<ReadingOverview today={TODAY} initialData={[]} initialYear={READING_YEAR} />);
    expect(screen.getByText("settings.readingOverview.noActivity")).toBeInTheDocument();
  });

  it("displays the user's rating and sorts series by rating", () => {
    const series = [
      { ...overview[0].series_progress[0], series_id: "s1", series_name: "Low", user_rating: 4 },
      { ...overview[0].series_progress[0], series_id: "s2", series_name: "Unrated", user_rating: null },
      { ...overview[0].series_progress[0], series_id: "s3", series_name: "High", user_rating: 9 },
    ];
    render(<ReadingOverview today={TODAY} initialData={[{ ...overview[0], series_progress: series }]} initialYear={READING_YEAR} />);
    showAllSeries();

    expect(screen.getByTitle("settings.readingOverview.myRating: 9/10")).toBeInTheDocument();
    expect(screen.getByTitle("settings.readingOverview.myRating: 4/10")).toBeInTheDocument();
    expect(screen.getAllByTitle(/myRating/)).toHaveLength(2);

    const list = screen.getByTestId("series-list");
    const names = () => Array.from(list.querySelectorAll("li")).map((li) => li.textContent ?? "");
    expect(names()[0]).toContain("Low");

    fireEvent.change(screen.getByLabelText("settings.readingOverview.sortLabel"), {
      target: { value: "rating" },
    });
    const sorted = names();
    expect(sorted[0]).toContain("High");
    expect(sorted[1]).toContain("Low");
    expect(sorted[2]).toContain("Unrated");
  });

  it("exports the reading overview as a Markdown file", async () => {
    const createObjectURL = vi.fn((_blob: Blob) => "blob:stripstream");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revokeObjectURL });
    let downloadedName = "";
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        downloadedName = this.download;
      });

    try {
      render(<ReadingOverview today={TODAY} initialData={overview} initialYear={READING_YEAR} />);

      chooseInMenu("settings.readingOverview.exportMarkdown");

      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(downloadedName).toBe("stripstream-alice.md");
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:stripstream");
      expect(clickSpy).toHaveBeenCalledTimes(1);
      const blob = createObjectURL.mock.calls[0][0];
      expect(blob.type).toBe("text/markdown;charset=utf-8");
      const content = await blob.text();
      expect(content).toContain("# Stripstream reading profile — Alice");
      expect(content).toContain("## Rated series (my tastes)");
      expect(content).toContain("**Serie1** — 8/10");
    } finally {
      clickSpy.mockRestore();
      delete (URL as { createObjectURL?: unknown }).createObjectURL;
      delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
    }
  });

  it("filters the series by state and by an accent-insensitive search", () => {
    const base = overview[0].series_progress[0];
    const series = [
      { ...base, series_id: "s1", series_name: "Élan", books_read: 1, books_total: 3 },
      { ...base, series_id: "s2", series_name: "Finished", books_read: 3, books_reading: 0, volumes: [] },
    ];
    render(<ReadingOverview today={TODAY} initialData={[{ ...overview[0], series_progress: series }]} initialYear={READING_YEAR} />);

    expect(screen.getByText("Élan")).toBeInTheDocument();
    expect(screen.queryByText("Finished")).not.toBeInTheDocument();

    press(/filterDone/);
    expect(screen.queryByText("Élan")).not.toBeInTheDocument();
    expect(screen.getByText("Finished")).toBeInTheDocument();

    showAllSeries();
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "elan" } });
    expect(screen.getByText("Élan")).toBeInTheDocument();
    expect(screen.queryByText("Finished")).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByText("settings.readingOverview.noMatch")).toBeInTheDocument();
  });

  it("draws one segment per volume and falls back to a single bar for long series", () => {
    const base = overview[0].series_progress[0];
    const long = Array.from({ length: 31 }, (_, i) => ({ ...base.volumes[0], volume: i + 1 }));
    const { container } = render(
      <ReadingOverview
        today={TODAY}
        initialData={[
          {
            ...overview[0],
            series_progress: [
              { ...base, books_read: 2, books_total: 3 },
              { ...base, series_id: "s2", series_name: "Long", books_read: 31, books_total: 32, volumes: long },
            ],
          },
        ]}
        initialYear={READING_YEAR}
      />,
    );

    const statuses = Array.from(container.querySelectorAll("[data-status]")).map((el) => el.getAttribute("data-status"));
    expect(statuses).toEqual(["read", "read", "reading"]);
    expect(screen.getAllByRole("img", { name: /volumesRead/ })).toHaveLength(2);
  });

  it("moves the finished books to the history panel", () => {
    render(<ReadingOverview today={TODAY} initialData={overview} initialYear={READING_YEAR} />);
    expect(screen.queryByText("R2")).not.toBeInTheDocument();

    press("settings.readingOverview.history");
    expect(screen.getByText("settings.readingOverview.undated")).toBeInTheDocument();
    expect(screen.getByText("R2")).toBeInTheDocument();
    expect(screen.getByTitle("R1")).toHaveAttribute("href", "/books/b9");
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.queryByTestId("series-list")).not.toBeInTheDocument();
    // Every read book is already loaded: no "show more" button.
    expect(screen.queryByRole("button", { name: "settings.readingOverview.loadMore" })).not.toBeInTheDocument();
  });

  it("loads the next page of reading history on demand", async () => {
    const user = {
      ...overview[0],
      recently_read: overview[0].recently_read.slice(0, 1),
      recently_read_total: 3,
    };
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        items: [
          {
            book_id: "b10",
            title: "R2",
            series: null,
            series_id: null,
            volume: null,
            volume_type: "regular",
            current_page: 0,
            page_count: 0,
            last_read_at: null,
          },
          {
            book_id: "b11",
            title: "R3",
            series: "S2",
            series_id: "s2",
            volume: 1,
            volume_type: "regular",
            current_page: 0,
            page_count: 40,
            last_read_at: "2023-12-20",
          },
        ],
        total: 3,
        page: 2,
        limit: 30,
      }),
    });
    render(<ReadingOverview today={TODAY} initialData={[user]} initialYear={READING_YEAR} />);

    press("settings.readingOverview.history");
    expect(screen.queryByText("R2")).not.toBeInTheDocument();
    const loadMore = screen.getByRole("button", { name: "settings.readingOverview.loadMore" });
    fireEvent.click(loadMore);

    expect(await screen.findByText("R2")).toBeInTheDocument();
    expect(screen.getByText("S2")).toBeInTheDocument();
    expect(screen.getByTitle("R3")).toHaveAttribute("href", "/books/b11");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/reading-overview/u1/history?page=2",
      expect.objectContaining({ method: "GET" }),
    );
    // All books are now loaded: the button disappears.
    expect(screen.queryByRole("button", { name: "settings.readingOverview.loadMore" })).not.toBeInTheDocument();
  });

  it("keeps the history and shows an error when loading more fails", async () => {
    const user = {
      ...overview[0],
      recently_read: overview[0].recently_read.slice(0, 1),
      recently_read_total: 3,
    };
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({}) });
    render(<ReadingOverview today={TODAY} initialData={[user]} initialYear={READING_YEAR} />);

    press("settings.readingOverview.history");
    fireEvent.click(screen.getByRole("button", { name: "settings.readingOverview.loadMore" }));

    expect(await screen.findByText("settings.readingOverview.loadError")).toBeInTheDocument();
    expect(screen.getByTitle("R1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "settings.readingOverview.loadMore" })).toBeEnabled();
  });

  it("limits a long expanded series to the current volumes until asked for all", async () => {
    mockSeriesBooks(
      Array.from({ length: 40 }, (_, i) => ({
        ...serieBooks[0],
        book_id: `v${i + 1}`,
        title: `Vol ${i + 1}`,
        volume: i + 1,
        status: i < 20 ? "read" : "unread",
      })),
    );
    render(<ReadingOverview today={TODAY} initialData={overview} initialYear={READING_YEAR} />);

    fireEvent.click(screen.getByText("Serie1"));
    expect(await screen.findByText("Vol 21")).toBeInTheDocument();
    expect(screen.getAllByText(/^Vol /)).toHaveLength(8);

    press(/showAllVolumes/);
    expect(screen.getAllByText(/^Vol /)).toHaveLength(40);
    press("settings.readingOverview.showLess");
    expect(screen.getAllByText(/^Vol /)).toHaveLength(8);
  });

  it("shows only the selected reader without the picker when a reader is active", () => {
    render(<ReadingOverview today={TODAY} initialData={overview} activeUserId="u2" initialYear={READING_YEAR} />);

    expect(screen.getByText("Bob")).toBeInTheDocument();
    expect(screen.queryByText("Alice")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });

  it("shows no activity when the active reader has no overview entry", () => {
    render(<ReadingOverview today={TODAY} initialData={overview} activeUserId="missing" initialYear={READING_YEAR} />);

    expect(screen.getByText("settings.readingOverview.noActivity")).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });
});
