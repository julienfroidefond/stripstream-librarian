import Link from "next/link";
import { cookies } from "next/headers";

import {
  BookDto,
  LibraryDto,
  SeriesDto,
  fetchAllSeries,
  fetchBooks,
  fetchGapSummary,
  fetchLibraries,
  fetchSeriesGaps,
} from "@/lib/api";
import { getServerTranslations } from "@/lib/i18n/server";
import { paramInt, paramString, paramStringOr } from "@/lib/utils/searchParams";
import {
  ALL_VIEW,
  INCOMPLETE_VIEW,
  isGapTab,
  resolveView,
  toCompleteCount,
  type GapTab,
} from "@/lib/metadata/gaps";
import { metadataColumnCookie, parseVisibleColumns } from "@/lib/metadata/columns";
import { seriesStatusLabels } from "@/lib/catalog/filters";
import { MetadataColumnsButton } from "@/app/components/MetadataColumnsButton";
import { MetadataBooksTable, MetadataSeriesTable } from "@/app/components/MetadataTable";
import { BookWorklist } from "@/app/components/metadata/BookWorklist";
import { GapNav } from "@/app/components/metadata/GapNav";
import { MetadataFilters } from "@/app/components/metadata/MetadataFilters";
import { SeriesWorklist } from "@/app/components/metadata/SeriesWorklist";
import { Card, CardContent, Icon, OffsetPagination, buttonClasses } from "@/app/components/ui";

export const dynamic = "force-dynamic";

function routeQuery(params: Record<string, string | undefined>): Record<string, string> {
  const query: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value) query[key] = value;
  }
  return query;
}

export default async function MetadataPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { t, locale } = await getServerTranslations();
  const sp = await searchParams;
  const cookieStore = await cookies();

  const rawTab = paramString(sp, "tab");
  const tab: GapTab = isGapTab(rawTab) ? rawTab : "series";
  const libraryId = paramString(sp, "library");
  const searchQuery = paramStringOr(sp, "q", "");
  const page = paramInt(sp, "page", 1);
  const limit = paramInt(sp, "limit", 24);
  const asTable = paramString(sp, "view") === "table";

  const [summary, libraries] = await Promise.all([
    fetchGapSummary(libraryId).catch(() => null),
    fetchLibraries().catch(() => [] as LibraryDto[]),
  ]);
  const summaryFailed = summary === null;
  const view = resolveView(tab, paramString(sp, "gap"), summary);
  const gap = view === ALL_VIEW ? undefined : view;

  const [series, books] = await Promise.all([
    tab === "series"
      ? fetchAllSeries({
          libraryId,
          search: searchQuery || undefined,
          gap,
          page,
          limit,
        }).catch(() => ({ items: [] as SeriesDto[], total: 0, page: 1, limit }))
      : Promise.resolve(null),
    tab === "books"
      ? fetchBooks(
          libraryId,
          undefined,
          page,
          limit,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          searchQuery || undefined,
          gap,
        ).catch(() => ({ items: [] as BookDto[], total: 0, page: 1, limit }))
      : Promise.resolve(null),
  ]);

  const seriesGaps =
    series && !asTable
      ? await fetchSeriesGaps(series.items.map((item) => item.series_id)).catch(() => [])
      : [];

  const pageTotal = (series ?? books)?.total ?? 0;
  const isEmpty = (series ?? books)?.items.length === 0;
  const totalPages = Math.ceil(pageTotal / limit);
  const libraryNames = Object.fromEntries(libraries.map((library) => [library.id, library.name]));
  const visibleColumns = parseVisibleColumns(tab, cookieStore.get(metadataColumnCookie(tab))?.value);

  /** Current filters with some of them replaced; the page number always restarts. */
  const queryWith = (changes: Record<string, string | undefined>) =>
    routeQuery({
      tab,
      gap: view === INCOMPLETE_VIEW ? undefined : view,
      view: asTable ? "table" : undefined,
      library: libraryId,
      q: searchQuery || undefined,
      limit: paramString(sp, "limit"),
      ...changes,
    });

  return (
    <>
      <h1 className="mb-6 text-3xl font-bold text-foreground">{t("metadata.title")}</h1>

      <nav aria-label={t("metadata.title")} className="mb-6 flex gap-7 border-b border-border">
        {(["series", "books"] as const).map((value) => {
          const active = tab === value;
          const count = toCompleteCount(value, summary);
          return (
            <Link
              key={value}
              href={{ pathname: "/metadata", query: queryWith({ tab: value, gap: undefined }) }}
              aria-current={active ? "page" : undefined}
              className={`relative pb-3 font-semibold transition-colors ${
                active ? "text-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t(value === "series" ? "metadata.tab.series" : "metadata.tab.books")}
              {count !== null && (
                <span className="ml-1.5 text-sm font-normal tabular-nums text-muted-foreground">
                  {t("metadata.toCompleteCount", { count: String(count) })}
                </span>
              )}
              {active && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 bg-primary" />}
            </Link>
          );
        })}
      </nav>

      {summaryFailed && (
        <Card className="mb-4 border-error/40">
          <CardContent className="flex items-center gap-2 pt-6 text-sm text-error">
            <Icon name="warning" size="sm" />
            {t("metadata.summaryError")}
          </CardContent>
        </Card>
      )}

      <div className="grid items-start gap-x-8 gap-y-4 md:grid-cols-[200px_minmax(0,1fr)]">
        <GapNav
          tab={tab}
          view={view}
          summary={summary}
          queryFor={(value) => queryWith({ gap: value === INCOMPLETE_VIEW ? undefined : value })}
          t={t}
        />

        <div className="min-w-0">
          <MetadataFilters
            // Another view or tab restarts from the URL, the typed text included.
            key={`${tab}:${view}:${asTable}`}
            query={queryWith({ q: undefined, library: undefined })}
            search={searchQuery}
            libraryId={libraryId ?? ""}
            libraries={libraries}
          >
            {asTable && <MetadataColumnsButton kind={tab} visible={visibleColumns} />}
            <Link
              href={{ pathname: "/metadata", query: queryWith({ view: asTable ? undefined : "table" }) }}
              className={buttonClasses({ variant: "outline", size: "sm" })}
            >
              {t(asTable ? "metadata.listView" : "metadata.tableView")}
            </Link>
          </MetadataFilters>

          {isEmpty ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              {t(searchQuery || libraryId || view === ALL_VIEW ? "metadata.emptyFiltered" : "metadata.empty")}
            </p>
          ) : (
            <>
              {asTable && (
                <Card>
                  <CardContent className="p-0">
                    {series && (
                      <MetadataSeriesTable
                        series={series.items}
                        t={t}
                        knownStatuses={seriesStatusLabels(t)}
                        libraryNames={libraryNames}
                        visibleColumns={visibleColumns}
                      />
                    )}
                    {books && (
                      <MetadataBooksTable
                        books={books.items}
                        t={t}
                        libraryNames={libraryNames}
                        visibleColumns={visibleColumns}
                        locale={locale}
                      />
                    )}
                  </CardContent>
                </Card>
              )}
              {!asTable && series && (
                <SeriesWorklist series={series.items} gaps={seriesGaps} view={view} libraryNames={libraryNames} />
              )}
              {!asTable && books && <BookWorklist books={books.items} view={view} libraryNames={libraryNames} />}

              <OffsetPagination
                currentPage={page}
                totalPages={totalPages}
                pageSize={limit}
                totalItems={pageTotal}
              />
            </>
          )}
        </div>
      </div>
    </>
  );
}
