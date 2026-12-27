import { fetchAgeBrowse, fetchLibraries } from "@/lib/api";
import type { AgeBrowsePage, LibraryDto } from "@/lib/api";
import { AGES_PAGE_SIZE, INITIAL_AGE_BROWSE } from "@/lib/ages/browse";
import { getServerTranslations } from "@/lib/i18n/server";
import { AgesClient } from "./AgesClient";

export const dynamic = "force-dynamic";

const EMPTY_BROWSE: AgeBrowsePage = {
  items: [],
  total: 0,
  page: 1,
  limit: AGES_PAGE_SIZE,
  facets: { ages: [], no_min_age: 0, total: 0 },
};

export default async function AgesPage() {
  const { t } = await getServerTranslations();

  const [initialBrowse, libraries] = await Promise.all([
    fetchAgeBrowse({ ...INITIAL_AGE_BROWSE, limit: AGES_PAGE_SIZE }).catch(() => EMPTY_BROWSE),
    fetchLibraries().catch(() => [] as LibraryDto[]),
  ]);

  return (
    <>
      <h1 className="mb-6 text-3xl font-bold text-foreground">{t("ages.title")}</h1>
      <AgesClient initialBrowse={initialBrowse} libraries={libraries} />
    </>
  );
}
