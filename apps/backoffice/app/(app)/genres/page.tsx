import { fetchGenreBrowse, fetchLibraries } from "@/lib/api";
import type { GenreBrowsePage, LibraryDto } from "@/lib/api";
import { getServerTranslations } from "@/lib/i18n/server";
import { GENRES_PAGE_SIZE, INITIAL_GENRE_BROWSE } from "@/lib/genres/browse";
import { GenresClient } from "./GenresClient";

export const dynamic = "force-dynamic";

const EMPTY_BROWSE: GenreBrowsePage = {
  items: [],
  total: 0,
  page: 1,
  limit: GENRES_PAGE_SIZE,
  facets: { genres: [], untagged: 0, total: 0 },
};

export default async function GenresPage() {
  const { t } = await getServerTranslations();

  const [initialBrowse, libraries] = await Promise.all([
    fetchGenreBrowse({ ...INITIAL_GENRE_BROWSE, limit: GENRES_PAGE_SIZE }).catch(() => EMPTY_BROWSE),
    fetchLibraries().catch(() => [] as LibraryDto[]),
  ]);

  return (
    <>
      <h1 className="mb-6 text-3xl font-bold text-foreground">{t("genres.title")}</h1>
      <GenresClient initialBrowse={initialBrowse} libraries={libraries} />
    </>
  );
}
