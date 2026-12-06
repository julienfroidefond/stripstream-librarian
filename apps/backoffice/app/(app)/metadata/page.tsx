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
} from "@/lib/api";
import { getServerTranslations } from "@/lib/i18n/server";
import { paramInt, paramString, paramStringOr } from "@/lib/utils/searchParams";
import { gapsForTab, isGapTab, isValidGap, totalCountKey, type GapTab } from "@/lib/metadata/gaps";
import { metadataColumnCookie, parseVisibleColumns } from "@/lib/metadata/columns";
import { LiveSearchForm, type LiveSearchField } from "@/app/components/LiveSearchForm";
import { hasActiveFilters, libraryOptions, seriesStatusLabels } from "@/lib/catalog/filters";
import { MetadataColumnsButton } from "@/app/components/MetadataColumnsButton";
import { MetadataBooksTable, MetadataSeriesTable } from "@/app/components/MetadataTable";
import { Card, CardContent, Icon, OffsetPagination, PendingCount } from "@/app/components/ui";

export const dynamic = "force-dynamic";

function routeQuery(params: Record<string, string | undefined>): Record<string, string> {
  const query: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value) query[key] = value;
  }
  return query;
}

function chipClass(active: boolean): string {
  return `inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors ${
    active
      ? "border-primary bg-primary/10 text-foreground"
      : "border-border/60 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
  }`;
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
  const rawGap = paramString(sp, "gap");
  const gap = isValidGap(tab, rawGap) ? rawGap : undefined;

  const [summary, libraries] = await Promise.all([
    fetchGapSummary(libraryId).catch(() => null),
    fetchLibraries().catch(() => [] as LibraryDto[]),
  ]);
  const summaryFailed = summary === null;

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

  const items: (SeriesDto | BookDto)[] = tab === "series" ? series?.items ?? [] : books?.items ?? [];
  const pageTotal = tab === "series" ? series?.total ?? 0 : books?.total ?? 0;
  const totalPages = Math.ceil(pageTotal / limit);
  const total = summary ? summary[totalCountKey(tab)] : 0;
  const visibleColumns = parseVisibleColumns(tab, cookieStore.get(metadataColumnCookie(tab))?.value);
  const libraryNames = Object.fromEntries(libraries.map((library) => [library.id, library.name]));

  const gaps = gapsForTab(tab);

  const knownStatuses = seriesStatusLabels(t);

  const filterValues: Record<string, string> = { q: searchQuery, library: libraryId || "" };
  const filterFields: LiveSearchField[] = [
    { name: "q", type: "text", label: t("common.search"), placeholder: t("metadata.gapsSearchPlaceholder") },
    { name: "library", type: "select", label: t("books.library"), options: libraryOptions(t, libraries) },
  ];
  // `gap` comes from the summary cards, not from the form.
  const hasFilter = Boolean(gap) || hasActiveFilters(filterValues, filterFields);

  return (
    <>
      <div className="mb-6">
        <h1 className="text-3xl font-bold text-foreground flex items-center gap-3">
          <Icon name="database" size="xl" className="text-warning" />
          {t("metadata.title")}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("metadata.subtitle")}</p>
      </div>

      <div className="mb-6 flex gap-1 border-b border-border/60">
        {(["series", "books"] as const).map((value) => (
          <Link
            key={value}
            href={{ pathname: "/metadata", query: routeQuery({ tab: value, library: libraryId, q: searchQuery || undefined }) }}
            className={`-mb-px inline-flex items-center gap-2 border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
              tab === value
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icon name={value === "series" ? "series" : "books"} size="sm" />
            {t(value === "series" ? "metadata.tab.series" : "metadata.tab.books")}
          </Link>
        ))}
      </div>

      <LiveSearchForm
        className="mb-6"
        basePath="/metadata"
        hiddenValues={{ tab }}
        initialValues={filterValues}
        fields={filterFields}
      />

      {summaryFailed && (
        <Card className="mb-4 border-error/40">
          <CardContent className="flex items-center gap-2 pt-6 text-sm text-error">
            <Icon name="warning" size="sm" />
            {t("metadata.summaryError")}
          </CardContent>
        </Card>
      )}

      <div className="mb-4 flex flex-wrap gap-2">
        <Link
          href={{ pathname: "/metadata", query: routeQuery({ tab, library: libraryId, q: searchQuery || undefined }) }}
          className={chipClass(!gap)}
        >
          <Icon name="layers" size="sm" />
          {t("metadata.gap.all")}
          <PendingCount count={total} />
        </Link>
        {gaps.map((def) => (
          <Link
            key={def.value}
            href={{
              pathname: "/metadata",
              query: routeQuery({ tab, gap: def.value, library: libraryId, q: searchQuery || undefined }),
            }}
            className={chipClass(gap === def.value)}
          >
            <Icon name={def.icon} size="sm" />
            {t(def.labelKey)}
            <PendingCount count={summary ? summary[def.countKey] : 0} />
          </Link>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {t("metadata.resultCount", { count: String(pageTotal), plural: pageTotal !== 1 ? "s" : "" })}
        </p>
        <MetadataColumnsButton kind={tab} visible={visibleColumns} />
      </div>

      {items.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-sm text-muted-foreground">
            {hasFilter ? t("metadata.emptyFiltered") : t("metadata.empty")}
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardContent className="p-0">
              {tab === "series" ? (
                <MetadataSeriesTable
                  series={items as SeriesDto[]}
                  t={t}
                  knownStatuses={knownStatuses}
                  libraryNames={libraryNames}
                  visibleColumns={visibleColumns}
                />
              ) : (
                <MetadataBooksTable
                  books={items as BookDto[]}
                  t={t}
                  libraryNames={libraryNames}
                  visibleColumns={visibleColumns}
                  locale={locale}
                />
              )}
            </CardContent>
          </Card>

          <OffsetPagination
            currentPage={page}
            totalPages={totalPages}
            pageSize={limit}
            totalItems={pageTotal}
          />
        </>
      )}
    </>
  );
}
