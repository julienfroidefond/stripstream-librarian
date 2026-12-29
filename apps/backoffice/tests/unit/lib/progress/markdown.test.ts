import { describe, expect, it } from "vitest";

import type { UserReadingOverviewDto } from "@/lib/api";
import {
  buildReadingOverviewMarkdown,
  readingOverviewFilename,
  sortReadingSeries,
} from "@/lib/progress/markdown";

function series(
  name: string,
  overrides: Partial<UserReadingOverviewDto["series_progress"][number]> = {},
): UserReadingOverviewDto["series_progress"][number] {
  return {
    series_id: name.toLowerCase(),
    series_name: name,
    first_book_id: "b1",
    books_total: 5,
    books_read: 2,
    books_reading: 0,
    books_unread: 3,
    last_read_at: "2026-01-01",
    user_rating: null,
    volumes: [],
    ...overrides,
  };
}

const user: UserReadingOverviewDto = {
  user_id: "u1",
  username: "Élise",
  books_read: 10,
  books_reading: 2,
  series_in_progress: 1,
  last_read_at: "2026-01-03",
  currently_reading: [
    {
      book_id: "b1",
      title: "Tome en cours",
      series: "Série A",
      series_id: "s1",
      volume: null,
      volume_type: "regular",
      current_page: 25,
      page_count: 100,
      last_read_at: "2026-01-03",
    },
  ],
  series_progress: [
    series("Sans note", { series_id: "s0", books_reading: 1 }),
    series("Série A", { series_id: "s1", user_rating: 6 }),
    series("Série B", { series_id: "s2", user_rating: 9, books_read: 5, books_total: 5 }),
  ],
  recently_read: [
    {
      book_id: "b2",
      title: "Dernier lu",
      series: "Série B",
      series_id: "s2",
      volume: null,
      volume_type: "regular",
      current_page: 0,
      page_count: 200,
      last_read_at: "2026-01-02",
    },
  ],
  recently_read_total: 1,
};

describe("sortReadingSeries", () => {
  it("keeps the API order for recent sort", () => {
    const items = [series("A", { user_rating: 4 }), series("B", { user_rating: 9 })];
    expect(sortReadingSeries(items, "recent").map((s) => s.series_name)).toEqual(["A", "B"]);
  });

  it("sorts rating descending with unrated last and preserves ties", () => {
    const items = [
      series("Unrated"),
      series("Low", { user_rating: 4 }),
      series("High 1", { user_rating: 9 }),
      series("High 2", { user_rating: 9 }),
    ];
    expect(sortReadingSeries(items, "rating").map((s) => s.series_name)).toEqual([
      "High 1",
      "High 2",
      "Low",
      "Unrated",
    ]);
    // Does not mutate the input array.
    expect(items.map((s) => s.series_name)).toEqual(["Unrated", "Low", "High 1", "High 2"]);
  });
});

describe("buildReadingOverviewMarkdown", () => {
  it("renders sections in order with rated series sorted by rating", () => {
    const md = buildReadingOverviewMarkdown(user, "en");

    expect(md.startsWith("# Stripstream reading profile — Élise\n")).toBe(true);
    expect(md).toContain("10 book(s) read · 2 currently reading · 1 series in progress");

    const order = [
      "## Currently reading",
      "## Rated series (my tastes)",
      "## Series in progress",
      "## Recently read",
    ].map((heading) => md.indexOf(heading));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    expect(md).toContain("- **Tome en cours** — Série A — 25/100 pages (25%) — last read 2026-01-03");
    expect(md).toContain("- **Série B** — 9/10 — 5/5 read");
    expect(md).toContain("- **Série A** — 6/10 — 2/5 read");
    expect(md.indexOf("**Série B** — 9/10")).toBeLessThan(md.indexOf("**Série A** — 6/10"));
    const ratedSection = md.slice(
      md.indexOf("## Rated series"),
      md.indexOf("## Series in progress"),
    );
    expect(ratedSection).not.toContain("Sans note");
    expect(md).toContain("- **Sans note** — 2/5 read — 1 in progress — last read 2026-01-01");
    expect(md).toContain("- **Dernier lu** — Série B — 2026-01-02");
  });

  it("uses French labels and omits empty sections", () => {
    const md = buildReadingOverviewMarkdown(
      {
        ...user,
        username: "Alice",
        currently_reading: [],
        recently_read: [],
        series_progress: [series("Solo", { user_rating: 10 })],
      },
      "fr",
    );

    expect(md).toContain("# Profil de lecture Stripstream — Alice");
    expect(md).toContain("## Séries notées (mes goûts)");
    expect(md).toContain("- **Solo** — 10/10 — 2/5 lus");
    expect(md).not.toContain("## En cours de lecture");
    expect(md).not.toContain("## Séries en cours");
    expect(md).not.toContain("## Lus récemment");
  });
});

describe("readingOverviewFilename", () => {
  it("slugs usernames and falls back to profil", () => {
    expect(readingOverviewFilename("Élise Dupont")).toBe("stripstream-elise-dupont.md");
    expect(readingOverviewFilename("___")).toBe("stripstream-profil.md");
  });
});
