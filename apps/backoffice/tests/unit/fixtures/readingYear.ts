import type { UserReadingYearDto } from "@/lib/api";

/** Yearly reading recap returned by `GET /admin/reading-overview/{user}/year`. */
export const READING_YEAR: UserReadingYearDto = {
  year: 2024,
  available_years: [2024, 2023],
  books_read: 12,
  pages_read: 3456,
  active_days: 87,
  best_streak: 9,
  series_read: 4,
  series_completed: 2,
  favorite_series: "Frieren",
  monthly: [
    { month: 1, books_read: 2, pages_read: 400 },
    { month: 2, books_read: 0, pages_read: 0 },
    { month: 3, books_read: 0, pages_read: 0 },
    { month: 4, books_read: 4, pages_read: 1200 },
    { month: 5, books_read: 0, pages_read: 0 },
    { month: 6, books_read: 0, pages_read: 0 },
    { month: 7, books_read: 0, pages_read: 0 },
    { month: 8, books_read: 0, pages_read: 0 },
    { month: 9, books_read: 0, pages_read: 0 },
    { month: 10, books_read: 1, pages_read: 250 },
    { month: 11, books_read: 2, pages_read: 706 },
    { month: 12, books_read: 3, pages_read: 900 },
  ],
  top_series: [
    {
      series_id: "s1",
      series_name: "Frieren",
      cover_book_id: "b1",
      books_read: 6,
      pages_read: 1200,
      user_rating: 9,
    },
    {
      series_id: "s2",
      series_name: "Berserk",
      cover_book_id: null,
      books_read: 4,
      pages_read: 900,
      user_rating: 8,
    },
  ],
  top_genres: [
    { genre: "Fantasy", books_read: 8, series_count: 2 },
    { genre: "Aventure", books_read: 4, series_count: 1 },
  ],
  top_authors: [
    { author: "Kentaro Miura", books_read: 4, series_count: 1 },
    { author: "Kanehito Yamada", books_read: 6, series_count: 1 },
  ],
};

/** Recap of a year without any finished book, with a previous year still selectable. */
export const EMPTY_READING_YEAR: UserReadingYearDto = {
  ...READING_YEAR,
  year: 2023,
  available_years: [2024, 2023],
  books_read: 0,
  pages_read: 0,
  active_days: 0,
  best_streak: 0,
  series_read: 0,
  series_completed: 0,
  favorite_series: null,
  monthly: Array.from({ length: 12 }, (_, index) => ({
    month: index + 1,
    books_read: 0,
    pages_read: 0,
  })),
  top_series: [],
  top_genres: [],
  top_authors: [],
};
