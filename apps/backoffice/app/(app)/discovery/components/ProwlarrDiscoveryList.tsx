"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Button, Icon } from "@/app/components/ui";
import { useTranslation } from "@/lib/i18n/context";
import { browserApi, browserErrorMessage } from "@/lib/api/browser";
import { ApiError } from "@/lib/api/errors";
import { SeriesAddModal, type ProwlarrItem } from "./SeriesAddModal";
import { formatVolumeRange } from "@/lib/utils/format";


const PAGE_SIZE = 25;

const CHIP_SCROLL = "flex gap-1 overflow-x-auto pb-1 scrollbar-hide md:flex-wrap md:overflow-visible md:pb-0";

interface Library {
  id: string;
  name: string;
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function formatPublishDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffDays = Math.floor(diffMs / 86400000);
  if (diffDays < 0) return d.toLocaleDateString();
  if (diffDays < 1) return "auj.";
  if (diffDays < 7) return `${diffDays}j`;
  if (diffDays < 30) return `${Math.floor(diffDays / 7)}sem.`;
  if (diffDays < 365) return `${Math.floor(diffDays / 30)}mois`;
  return d.toLocaleDateString();
}

function categoryShortId(cat: string): string {
  const m = cat.match(/\((\d+)\)$/);
  return m ? m[1] : cat;
}

function seederClass(seeders: number): string {
  return seeders >= 10 ? "text-success" : seeders >= 3 ? "text-warning" : "text-error";
}

/** Release title, linked to its info page when available. */
function ProwlarrTitle({ item, className = "" }: { item: ProwlarrItem; className?: string }) {
  if (item.best_info_url) {
    return (
      <a
        href={item.best_info_url}
        target="_blank"
        rel="noopener noreferrer"
        className={`text-sm font-medium text-primary hover:underline inline-flex items-start gap-1 break-words ${className}`}
      >
        <span className="min-w-0 break-words">{item.best_release_title}</span>
        <Icon name="externalLink" size="sm" className="opacity-60 shrink-0" />
      </a>
    );
  }
  return <p className={`text-sm font-medium text-foreground break-all ${className}`}>{item.best_release_title}</p>;
}

/** "✓ Local series · T1, T2 owned" line, shown when the series already exists locally. */
function ProwlarrLocalSeries({ item }: { item: ProwlarrItem }) {
  if (!item.local_series_id) return null;
  return (
    <div className="flex flex-wrap items-center gap-1 mt-0.5">
      <Link
        href={`/series/${item.local_series_id}`}
        className="text-3xs text-success dark:text-success hover:underline"
      >
        ✓ {item.local_series_name ?? item.series_name}
      </Link>
      {item.volumes_already_owned.length > 0 && (
        <span className="text-3xs text-muted-foreground">
          · {item.volumes_already_owned.map((v) => `T${v}`).join(", ")} possédé{item.volumes_already_owned.length > 1 ? "s" : ""}
        </span>
      )}
    </div>
  );
}

function ProwlarrCategories({ item }: { item: ProwlarrItem }) {
  if (item.categories.length === 0) return null;
  return (
    <>
      {item.categories.slice(0, 2).map((cat) => (
        <span key={cat} title={cat} className="text-3xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground whitespace-nowrap">
          {categoryShortId(cat)}
        </span>
      ))}
    </>
  );
}

/** Mobile card: a readable stacked summary of the release row. */
function ProwlarrMobileCard({ item, libraries, onAdded }: {
  item: ProwlarrItem;
  libraries: Library[];
  onAdded: () => void;
}) {
  const { t } = useTranslation();
  const volumes = item.volumes_found ?? [];
  return (
    <li className="rounded-xl border border-border bg-card p-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <ProwlarrTitle item={item} />
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted-foreground">
            <span className="truncate">{item.best_indexer ?? "—"}</span>
            <span className="whitespace-nowrap">
              <span className={`font-medium ${seederClass(item.best_seeders)}`}>{item.best_seeders}</span>{" "}
              {t("discovery.prowlarrSeeders")}
            </span>
            <span className="whitespace-nowrap">{formatSize(item.best_size)}</span>
            <span className="whitespace-nowrap">{formatPublishDate(item.best_publish_date)}</span>
          </div>
          <ProwlarrLocalSeries item={item} />
        </div>
        <SeriesAddModal mode="prowlarr" item={item} libraries={libraries} onAdded={onAdded}>
          {(open) => (
            <Button variant="outline" size="sm" onClick={open} className="shrink-0">+</Button>
          )}
        </SeriesAddModal>
      </div>
      {(item.categories.length > 0 || volumes.length > 0) && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <ProwlarrCategories item={item} />
          {volumes.length > 0 && (
            <span className="text-3xs px-1.5 py-0.5 rounded bg-primary/10 text-primary whitespace-nowrap">
              {t("discovery.volumes", { count: formatVolumeRange(volumes) })}
            </span>
          )}
        </div>
      )}
    </li>
  );
}

export function ProwlarrDiscoveryList({ libraries, nocache = false }: { libraries: Library[]; nocache?: boolean }) {
  const { t } = useTranslation();
  const [items, setItems] = useState<ProwlarrItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addedSet, setAddedSet] = useState<Set<string>>(new Set());
  const [filterCategory, setFilterCategory] = useState<string>("all");
  const [filterIndexer, setFilterIndexer] = useState<string>("all");
  const [allIndexers, setAllIndexers] = useState<string[]>([]);
  const [filterSearch, setFilterSearch] = useState("");
  const [sort, setSort] = useState<"seeders" | "date">("seeders");
  const [hideMine, setHideMine] = useState(false);
  const [page, setPage] = useState(1);

  useEffect(() => {
    async function fetchData() {
      setLoading(true);
      setError(null);
      try {
        const data = await browserApi.discovery.prowlarr({
          sort,
          nocache,
          indexer: filterIndexer !== "all" ? filterIndexer : undefined,
          category:
            filterCategory !== "all" ? categoryShortId(filterCategory) : undefined,
        });
        setItems(data.items ?? []);
        if (data.all_indexers?.length) setAllIndexers(data.all_indexers);
      } catch (error) {
        setError(
          error instanceof ApiError
            ? browserErrorMessage(error, `Error ${error.status}`)
            : "Network error"
        );
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, [sort, nocache, filterIndexer, filterCategory]);

  function handleAdded(seriesName: string) {
    setAddedSet((prev) => new Set(prev).add(seriesName));
  }

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Icon name="spinner" size="lg" className="animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center py-8 text-muted-foreground text-sm">{error}</div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="text-center py-12 text-muted-foreground">{t("discovery.noResults")}</div>
    );
  }

  const allCategories = [...new Set(items.flatMap((i) => i.categories))].sort();

  const filteredItems = items
    .filter((i) => !addedSet.has(i.best_release_title))
    .filter((i) => !hideMine || !i.local_series_id)
    .filter((i) => !filterSearch || i.best_release_title.toLowerCase().includes(filterSearch.toLowerCase()));

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const visibleItems = filteredItems.slice(pageStart, pageStart + PAGE_SIZE);

  return (
    <div className="space-y-3">
      {/* Provider (primary filter — upstream) */}
      {allIndexers.length > 0 && (
        <div className={CHIP_SCROLL}>
          <button
            onClick={() => { setFilterIndexer("all"); setPage(1); }}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors shrink-0 ${
              filterIndexer === "all"
                ? "bg-primary/15 text-primary border-primary/30"
                : "bg-card text-muted-foreground border-border hover:border-primary/30"
            }`}
          >
            {t("discovery.prowlarrAllProviders")}
          </button>
          {allIndexers.map((indexer) => {
            const isActive = filterIndexer === indexer;
            return (
              <button
                key={indexer}
                onClick={() => { setFilterIndexer(isActive ? "all" : indexer); setPage(1); }}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors shrink-0 ${
                  isActive
                    ? "bg-primary/15 text-primary border-primary/30"
                    : "bg-card text-muted-foreground border-border hover:border-primary/30"
                }`}
              >
                {indexer}
              </button>
            );
          })}
        </div>
      )}
      {/* Secondary filters */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={filterSearch}
          onChange={(e) => { setFilterSearch(e.target.value); setPage(1); }}
          placeholder={t("common.search")}
          className="text-sm border border-border rounded-lg px-3 py-1.5 bg-background w-full sm:w-48"
        />
        <button
          onClick={() => { setHideMine((v) => !v); setPage(1); }}
          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
            hideMine
              ? "bg-success/15 text-success border-success/30"
              : "bg-card text-muted-foreground border-border hover:border-primary/30"
          }`}
        >
          {t("discovery.prowlarrHideMine")}
        </button>
        <div className="flex gap-0.5">
          {(["seeders", "date"] as const).map((s) => (
            <button
              key={s}
              onClick={() => { setSort(s); setPage(1); }}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                sort === s
                  ? "bg-primary/15 text-primary border-primary/30"
                  : "bg-card text-muted-foreground border-border hover:border-primary/30"
              }`}
            >
              {s === "seeders" ? t("discovery.prowlarrSortSeeders") : t("discovery.prowlarrSortDate")}
            </button>
          ))}
        </div>
        <div className={`${CHIP_SCROLL} w-full`}>
          <button
            onClick={() => { setFilterCategory("all"); setPage(1); }}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors shrink-0 ${
              filterCategory === "all"
                ? "bg-primary/15 text-primary border-primary/30"
                : "bg-card text-muted-foreground border-border hover:border-primary/30"
            }`}
          >
            {t("common.all")} ({filteredItems.length})
          </button>
          {allCategories.map((cat) => {
            const isActive = filterCategory === cat;
            return (
              <button
                key={cat}
                onClick={() => { setFilterCategory(isActive ? "all" : cat); setPage(1); }}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors shrink-0 ${
                  isActive
                    ? "bg-primary/15 text-primary border-primary/30"
                    : "bg-card text-muted-foreground border-border hover:border-primary/30"
                }`}
              >
                {cat} · {items.filter((i) => !addedSet.has(i.best_release_title) && i.categories.includes(cat)).length}
              </button>
            );
          })}
        </div>
      </div>

    {/* Mobile: stacked cards */}
    <ul className="md:hidden space-y-2">
      {visibleItems.map((item) => (
        <ProwlarrMobileCard
          key={item.best_release_title}
          item={item}
          libraries={libraries}
          onAdded={() => handleAdded(item.best_release_title)}
        />
      ))}
    </ul>

    {/* Desktop: table */}
    <div className="hidden md:block border border-border rounded-xl overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th className="text-left px-3 py-2.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider w-8">#</th>
              <th className="text-left px-3 py-2.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t("discovery.prowlarrSeries")}</th>
              <th className="text-left px-3 py-2.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t("discovery.prowlarrProvider")}</th>
              <th className="text-left px-3 py-2.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t("discovery.prowlarrCategories")}</th>
              <th className="text-center px-3 py-2.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t("discovery.volumes", { count: "" })}</th>
              <th className="text-right px-3 py-2.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t("discovery.prowlarrSeeders")}</th>
              <th className="text-right px-3 py-2.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t("discovery.prowlarrSize")}</th>
              <th className="text-right px-3 py-2.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t("discovery.prowlarrDate")}</th>
              <th className="text-right px-3 py-2.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider w-24"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {visibleItems.map((item, idx) => (
              <ProwlarrRow key={item.best_release_title} item={item} idx={pageStart + idx} libraries={libraries} onAdded={() => handleAdded(item.best_release_title)} />
            ))}
          </tbody>
        </table>
      </div>
    </div>

    {totalPages > 1 && (
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground">
          {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, filteredItems.length)} / {filteredItems.length}
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setPage(1)}
            disabled={currentPage === 1}
            className="h-8 min-w-8 px-2 rounded-md border border-border bg-card text-muted-foreground hover:border-primary/30 disabled:opacity-30 disabled:cursor-not-allowed"
          >
            «
          </button>
          <button
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={currentPage === 1}
            className="h-8 min-w-8 px-2 rounded-md border border-border bg-card text-muted-foreground hover:border-primary/30 disabled:opacity-30 disabled:cursor-not-allowed"
          >
            ‹
          </button>
          <span className="px-2 text-muted-foreground tabular-nums">{currentPage} / {totalPages}</span>
          <button
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={currentPage === totalPages}
            className="h-8 min-w-8 px-2 rounded-md border border-border bg-card text-muted-foreground hover:border-primary/30 disabled:opacity-30 disabled:cursor-not-allowed"
          >
            ›
          </button>
          <button
            onClick={() => setPage(totalPages)}
            disabled={currentPage === totalPages}
            className="h-8 min-w-8 px-2 rounded-md border border-border bg-card text-muted-foreground hover:border-primary/30 disabled:opacity-30 disabled:cursor-not-allowed"
          >
            »
          </button>
        </div>
      </div>
    )}
    </div>
  );
}

function ProwlarrRow({ item, idx, libraries, onAdded }: {
  item: ProwlarrItem;
  idx: number;
  libraries: Library[];
  onAdded: () => void;
}) {
  return (
    <tr className="hover:bg-muted/30 transition-colors">
      <td className="px-3 py-2 text-muted-foreground text-xs">{idx + 1}</td>
      <td className="px-3 py-2">
        <div>
          <ProwlarrTitle item={item} />
          <ProwlarrLocalSeries item={item} />
        </div>
      </td>
      <td className="px-3 py-2 text-xs text-muted-foreground">
        {item.best_indexer ?? "—"}
      </td>
      <td className="px-3 py-2">
        <div className="flex flex-wrap gap-1">
          <ProwlarrCategories item={item} />
        </div>
      </td>
      <td className="px-3 py-2 text-center text-xs text-muted-foreground">{formatVolumeRange(item.volumes_found ?? [])}</td>
      <td className="px-3 py-2 text-right">
        <span className={`font-medium ${seederClass(item.best_seeders)}`}>
          {item.best_seeders}
        </span>
      </td>
      <td className="px-3 py-2 text-right text-muted-foreground text-xs">{formatSize(item.best_size)}</td>
      <td className="px-3 py-2 text-right text-muted-foreground text-xs">{formatPublishDate(item.best_publish_date)}</td>
      <td className="px-3 py-2 text-right">
        <SeriesAddModal mode="prowlarr" item={item} libraries={libraries} onAdded={onAdded}>
          {(open) => (
            <Button variant="outline" size="xs" onClick={open}>+</Button>
          )}
        </SeriesAddModal>
      </td>
    </tr>
  );
}
