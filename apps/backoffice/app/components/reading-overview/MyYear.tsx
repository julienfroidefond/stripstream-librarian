"use client";

import { motion, useReducedMotion } from "framer-motion";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

import { CountUp } from "@/app/components/motion";
import { Icon } from "@/app/components/ui";
import { getBookCoverUrl } from "@/lib/api";
import type { UserReadingOverviewDto, UserReadingYearDto } from "@/lib/api";
import { browserApi } from "@/lib/api/browser";
import { useTranslation } from "@/lib/i18n/context";
import {
  averagePages,
  barPercent,
  bestMonth,
  isReadingYear,
  maxBooksRead,
  monthLabel,
  monthShortLabels,
  monthlySeries,
  yearOptions,
} from "@/lib/progress/year";
import { EASE_PROJECTION } from "@/lib/ui/motion";
import { formatNumber } from "@/lib/utils/format";

interface MyYearProps {
  user: UserReadingOverviewDto;
  /** Server date (`YYYY-MM-DD`, UTC): fixes the current year between SSR and hydration. */
  today: string;
  /** SSR-prefetched recap of the current UTC year for this reader (`null` when prefetch failed). */
  initialYear?: UserReadingYearDto | null;
}

type StatTone = "teal" | "amber" | "violet" | "green";

const STAT_TONES: Record<StatTone, { box: string; icon: string }> = {
  teal: { box: "bg-cyan-400/15 ring-cyan-300/25", icon: "text-cyan-200" },
  amber: { box: "bg-amber-400/15 ring-amber-300/25", icon: "text-amber-200" },
  violet: { box: "bg-violet-400/15 ring-violet-300/25", icon: "text-violet-200" },
  green: { box: "bg-emerald-400/15 ring-emerald-300/25", icon: "text-emerald-200" },
};

function StatCard({
  icon,
  label,
  value,
  sub,
  tone,
  locale,
  index,
}: {
  icon: "books" | "document" | "calendar" | "series";
  label: string;
  value: number;
  sub?: string;
  tone: StatTone;
  locale: string;
  index: number;
}) {
  const colors = STAT_TONES[tone];
  return (
    <div
      className="animate-fade-in-up relative overflow-hidden rounded-2xl border border-white/10 bg-white/[0.045] p-4 backdrop-blur-sm transition-colors duration-300 hover:bg-white/[0.075] sm:p-5"
      style={{ animationDelay: `${120 + index * 85}ms` }}
      data-testid="my-year-stat"
    >
      <div className="flex items-start justify-between gap-3">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ${colors.box} ${colors.icon}`}>
          <Icon name={icon} size="sm" />
        </span>
        <span className="text-3xs font-semibold uppercase tracking-[0.18em] text-white/45">{label}</span>
      </div>
      {/* CountUp renders its final figure on the server and rolls up in the browser. */}
      <CountUp
        value={value}
        locale={locale}
        className="mt-3 block text-3xl font-black leading-none tabular-nums tracking-tight text-white sm:text-4xl"
      />
      {sub && <p className="mt-1.5 truncate text-xs text-white/55" title={sub}>{sub}</p>}
    </div>
  );
}

function YearPicker({
  years,
  selectedYear,
  disabled,
  onSelect,
}: {
  years: number[];
  selectedYear: number;
  disabled: boolean;
  onSelect: (year: number) => void;
}) {
  const { t } = useTranslation();
  const reduce = useReducedMotion();
  if (years.length <= 1) return null;

  return (
    <div
      role="group"
      aria-label={t("settings.readingOverview.myYearYearLabel")}
      className="relative flex flex-wrap items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] p-1 backdrop-blur-sm"
    >
      {years.map((year) => {
        const active = year === selectedYear;
        return (
          <button
            key={year}
            type="button"
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onSelect(year)}
            className={`relative isolate rounded-full px-3 py-1.5 text-sm font-semibold tabular-nums transition-colors duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 disabled:cursor-wait ${
              active ? "text-slate-950" : "text-white/70 hover:text-white"
            }`}
          >
            {active &&
              (reduce ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-0 -z-10 rounded-full bg-gradient-to-r from-cyan-200 to-amber-100"
                />
              ) : (
                <motion.span
                  layoutId="my-year-active-year"
                  aria-hidden="true"
                  className="absolute inset-0 -z-10 rounded-full bg-gradient-to-r from-cyan-200 to-amber-100 shadow-[0_0_24px_rgba(103,232,249,0.35)]"
                  transition={{ duration: 0.4, ease: EASE_PROJECTION }}
                />
              ))}
            {year}
          </button>
        );
      })}
    </div>
  );
}

function MonthlyChart({ recap }: { recap: UserReadingYearDto }) {
  const { t, locale } = useTranslation();
  const monthly = monthlySeries(recap.monthly);
  const best = bestMonth(monthly);
  const max = maxBooksRead(monthly);
  const shortMonths = monthShortLabels(locale);

  return (
    <section
      aria-label={t("settings.readingOverview.myYearMonthly")}
      className="rounded-2xl border border-white/10 bg-white/[0.035] p-4 backdrop-blur-sm sm:p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold uppercase tracking-[0.16em] text-white/80">
          {t("settings.readingOverview.myYearMonthly")}
        </h3>
        {best && (
          <span className="text-xs font-medium text-amber-200/90">
            {t("settings.readingOverview.myYearBestMonth", { month: monthLabel(best.month, locale) })}
          </span>
        )}
      </div>

      <div className="mt-6 flex items-end gap-1.5 sm:gap-2.5">
        {monthly.map((row, index) => {
          const isBest = best?.month === row.month;
          const height = row.books_read <= 0 ? 3 : barPercent(row.books_read, max);
          const fullMonth = monthLabel(row.month, locale);
          const tooltip = t("settings.readingOverview.myYearMonthTooltip", {
            month: fullMonth,
            books: row.books_read,
            pages: row.pages_read,
          });
          return (
            <div key={row.month} className="group flex min-w-0 flex-1 flex-col items-center gap-2">
              <div className="relative flex h-36 w-full items-end justify-center sm:h-44">
                <div
                  role="img"
                  tabIndex={0}
                  aria-label={tooltip}
                  title={tooltip}
                  data-testid="my-year-bar"
                  data-best={isBest ? "true" : undefined}
                  className={`my-year-bar relative w-full max-w-7 rounded-t-md outline-none transition-[filter] duration-300 focus-visible:ring-2 focus-visible:ring-cyan-300 group-hover:brightness-125 ${
                    row.books_read <= 0
                      ? "bg-white/15"
                      : isBest
                        ? "bg-gradient-to-t from-amber-500 via-amber-300 to-cyan-100 shadow-[0_0_22px_rgba(253,224,71,0.35)]"
                        : "bg-gradient-to-t from-primary/55 via-cyan-400/80 to-cyan-200/90"
                  }`}
                  style={{ height: `${height}%`, "--bar-delay": `${180 + index * 55}ms` } as CSSProperties}
                >
                  <span className="pointer-events-none absolute left-1/2 top-0 z-20 hidden -translate-x-1/2 -translate-y-[calc(100%+10px)] whitespace-nowrap rounded-lg border border-white/15 bg-slate-950/95 px-2 py-1 text-2xs font-medium text-white shadow-xl group-hover:block group-focus-within:block">
                    {tooltip}
                  </span>
                </div>
              </div>
              <span
                className={`text-3xs tabular-nums transition-colors ${
                  isBest ? "font-bold text-amber-200" : "text-white/45 group-hover:text-white/80"
                }`}
              >
                {shortMonths[index]}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function PosterWall({ recap }: { recap: UserReadingYearDto }) {
  const { t, locale } = useTranslation();

  return (
    <section aria-label={t("settings.readingOverview.myYearTopSeries")}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h3 className="text-lg font-bold text-white">{t("settings.readingOverview.myYearTopSeries")}</h3>
        <p className="text-xs text-white/50">{t("settings.readingOverview.myYearTopSeriesSub")}</p>
      </div>

      {recap.top_series.length === 0 ? (
        <p className="mt-4 rounded-2xl border border-dashed border-white/10 px-4 py-8 text-center text-sm text-white/50">
          {t("settings.readingOverview.myYearNoSeries")}
        </p>
      ) : (
        <div className="my-year-poster-wall mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
          {recap.top_series.map((series, index) => {
            const favorite = series.user_rating != null && series.series_name === recap.favorite_series;
            return (
              <Link
                key={series.series_id}
                href={`/series/${series.series_id}`}
                title={series.series_name}
                className="my-year-poster group relative block rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950"
                style={{ "--poster-index": index } as CSSProperties}
              >
                <div
                  className={`relative aspect-[2/3] overflow-hidden rounded-xl bg-slate-900 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.9)] ring-1 transition-[translate,box-shadow,--tw-ring-color] duration-500 ease-projection group-hover:-translate-y-1.5 group-hover:shadow-[0_28px_55px_-20px_rgba(0,0,0,0.95)] ${
                    favorite
                      ? "ring-amber-300/70 group-hover:ring-amber-200"
                      : "ring-white/15 group-hover:ring-white/40"
                  }`}
                >
                  {series.cover_book_id ? (
                    <Image
                      src={getBookCoverUrl(series.cover_book_id)}
                      alt={t("settings.readingOverview.myYearPosterAlt", { series: series.series_name })}
                      fill
                      sizes="(max-width: 640px) 45vw, (max-width: 1024px) 30vw, 220px"
                      className="object-cover transition-transform duration-700 ease-projection group-hover:scale-[1.06]"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center bg-gradient-to-br from-slate-700 via-slate-800 to-slate-950 text-white/25">
                      <Icon name="series" size="xl" />
                    </div>
                  )}

                  <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/15 to-black/30" />

                  <span className="absolute left-2 top-2 flex h-7 min-w-7 items-center justify-center rounded-lg border border-white/15 bg-black/55 px-1.5 text-xs font-black tabular-nums text-white backdrop-blur-md">
                    #{index + 1}
                  </span>
                  {series.user_rating != null && (
                    <span
                      title={t("settings.readingOverview.myYearRating", { rating: series.user_rating })}
                      className="absolute right-2 top-2 rounded-full bg-amber-300/95 px-2 py-0.5 text-2xs font-black tabular-nums text-slate-950 shadow-lg"
                    >
                      ★ {series.user_rating}/10
                    </span>
                  )}

                  <div className="absolute inset-x-0 bottom-0 p-2.5 sm:p-3">
                    {favorite && (
                      <span className="mb-1.5 inline-flex items-center gap-1 rounded-full bg-amber-300 px-2 py-0.5 text-3xs font-black uppercase tracking-wider text-slate-950 shadow-lg">
                        ★ {t("settings.readingOverview.myYearFavoriteBadge")}
                      </span>
                    )}
                    <p className="line-clamp-2 text-sm font-bold leading-tight text-white sm:text-[0.95rem]">
                      {series.series_name}
                    </p>
                    <p className="mt-1 truncate text-2xs text-white/65">
                      {t("settings.readingOverview.myYearSeriesVolumes", { count: series.books_read })}
                      {" · "}
                      {t("settings.readingOverview.myYearSeriesPages", {
                        pages: formatNumber(series.pages_read, locale),
                      })}
                    </p>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}

function TastePanels({ recap }: { recap: UserReadingYearDto }) {
  const { t } = useTranslation();
  const maxGenre = recap.top_genres.reduce((max, genre) => Math.max(max, genre.books_read), 0);

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section
        aria-label={t("settings.readingOverview.myYearTopGenres")}
        className="rounded-2xl border border-white/10 bg-white/[0.035] p-4 backdrop-blur-sm sm:p-5"
      >
        <h3 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.16em] text-white/80">
          <Icon name="tag" size="sm" className="text-cyan-200" />
          {t("settings.readingOverview.myYearTopGenres")}
        </h3>
        {recap.top_genres.length === 0 ? (
          <p className="mt-4 text-sm text-white/45">—</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {recap.top_genres.map((genre, index) => (
              <li key={genre.genre}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate font-medium text-white/90">{genre.genre}</span>
                  <span className="shrink-0 text-2xs tabular-nums text-white/50">
                    {t("settings.readingOverview.myYearCountBooks", { count: genre.books_read })}
                    {" · "}
                    {t("settings.readingOverview.myYearCountSeries", { count: genre.series_count })}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="my-year-grow-x h-full rounded-full bg-gradient-to-r from-primary to-cyan-300"
                    style={{
                      width: `${barPercent(genre.books_read, maxGenre, 6)}%`,
                      "--bar-delay": `${140 + index * 70}ms`,
                    } as CSSProperties}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        aria-label={t("settings.readingOverview.myYearTopAuthors")}
        className="rounded-2xl border border-white/10 bg-white/[0.035] p-4 backdrop-blur-sm sm:p-5"
      >
        <h3 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.16em] text-white/80">
          <Icon name="authors" size="sm" className="text-amber-200" />
          {t("settings.readingOverview.myYearTopAuthors")}
        </h3>
        {recap.top_authors.length === 0 ? (
          <p className="mt-4 text-sm text-white/45">—</p>
        ) : (
          <ol className="mt-4 space-y-2.5">
            {recap.top_authors.map((author, index) => (
              <li
                key={author.author}
                className="flex items-center gap-3 rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-amber-300/15 text-2xs font-black tabular-nums text-amber-200">
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-white/90">{author.author}</span>
                <span className="shrink-0 text-2xs tabular-nums text-white/50">
                  {t("settings.readingOverview.myYearCountBooks", { count: author.books_read })}
                  {" · "}
                  {t("settings.readingOverview.myYearCountSeries", { count: author.series_count })}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function RecapSkeleton() {
  const { t } = useTranslation();
  return (
    <div role="status" aria-label={t("settings.readingOverview.myYearLoading")} className="mt-8 space-y-5">
      <span className="sr-only">{t("settings.readingOverview.myYearLoading")}</span>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="h-28 animate-pulse rounded-2xl border border-white/10 bg-white/[0.06]" />
        ))}
      </div>
      <div className="h-52 animate-pulse rounded-2xl border border-white/10 bg-white/[0.05]" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="aspect-[2/3] animate-pulse rounded-xl border border-white/10 bg-white/[0.06]" />
        ))}
      </div>
    </div>
  );
}

/**
 * « Mon année » — the animated yearly reading recap of one reader.
 *
 * The page prefetches the current UTC year on the server; picking another year
 * (or a failed prefetch) loads it through the browser API proxy. A stale
 * response is ignored when the reader picks years faster than the network.
 */
export function MyYear({ user, today, initialYear = null }: MyYearProps) {
  const { t, locale } = useTranslation();
  const currentYear = Number(today.slice(0, 4)) || new Date().getUTCFullYear();

  const [recap, setRecap] = useState<UserReadingYearDto | null>(initialYear);
  const [requestedYear, setRequestedYear] = useState<number>(initialYear?.year ?? currentYear);
  const [loading, setLoading] = useState<boolean>(initialYear == null);
  const [failed, setFailed] = useState<boolean>(false);
  const requestId = useRef(0);
  const initialLoadStarted = useRef(false);

  const load = useCallback(
    async (year: number) => {
      const id = ++requestId.current;
      setRequestedYear(year);
      setLoading(true);
      setFailed(false);
      try {
        const data = await browserApi.stats.readingOverviewYear(user.user_id, year);
        if (id !== requestId.current) return;
        if (!isReadingYear(data)) throw new Error("invalid reading year payload");
        setRecap(data);
        setRequestedYear(data.year);
      } catch {
        if (id !== requestId.current) return;
        setFailed(true);
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [user.user_id],
  );

  useEffect(() => {
    return () => {
      // Invalidate any in-flight response when the reader (or page) unmounts.
      requestId.current += 1;
    };
  }, []);

  useEffect(() => {
    if (initialYear != null || initialLoadStarted.current) return;
    initialLoadStarted.current = true;
    void load(currentYear);
  }, [initialYear, currentYear, load]);

  const displayYear = loading ? requestedYear : (recap?.year ?? requestedYear);
  const years = yearOptions(recap?.available_years ?? [], currentYear, displayYear);

  const body = () => {
    if (failed) {
      return (
        <div
          data-testid="my-year-error"
          className="mt-8 flex flex-col items-center justify-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-6 py-12 text-center"
        >
          <Icon name="warning" size="lg" className="text-amber-200" />
          <p className="text-sm text-white/70">{t("settings.readingOverview.loadError")}</p>
          <button
            type="button"
            onClick={() => void load(requestedYear)}
            className="rounded-full border border-white/15 bg-white/10 px-4 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
          >
            {t("settings.readingOverview.myYearRetry")}
          </button>
        </div>
      );
    }

    if (loading || !recap) return <RecapSkeleton />;

    if (recap.books_read === 0) {
      return (
        <div
          data-testid="my-year-empty"
          className="animate-fade-in-up mt-8 flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/10 bg-white/[0.03] px-6 py-14 text-center"
        >
          <span className="mb-1 flex h-14 w-14 items-center justify-center rounded-full bg-white/[0.06] text-white/40 ring-1 ring-white/10">
            <Icon name="books" size="lg" />
          </span>
          <p className="text-base font-semibold text-white/85">
            {t("settings.readingOverview.myYearEmpty", { year: recap.year })}
          </p>
          <p className="text-sm text-white/50">{t("settings.readingOverview.myYearEmptyHint")}</p>
        </div>
      );
    }

    const monthly = monthlySeries(recap.monthly);
    const best = bestMonth(monthly);
    const avgPages = averagePages(recap.pages_read, recap.books_read);

    const stats: {
      icon: "books" | "document" | "calendar" | "series";
      label: string;
      value: number;
      sub?: string;
      tone: StatTone;
    }[] = [
      {
        icon: "books",
        label: t("settings.readingOverview.myYearStatBooks"),
        value: recap.books_read,
        sub: best
          ? t("settings.readingOverview.myYearBestMonth", { month: monthLabel(best.month, locale) })
          : undefined,
        tone: "teal",
      },
      {
        icon: "document",
        label: t("settings.readingOverview.myYearStatPages"),
        value: recap.pages_read,
        sub:
          avgPages > 0
            ? t("settings.readingOverview.myYearStatPagesSub", { count: avgPages })
            : undefined,
        tone: "amber",
      },
      {
        icon: "calendar",
        label: t("settings.readingOverview.myYearStatDays"),
        value: recap.active_days,
        sub:
          recap.best_streak > 0
            ? t("settings.readingOverview.myYearStatDaysSub", { count: recap.best_streak })
            : undefined,
        tone: "violet",
      },
      {
        icon: "series",
        label: t("settings.readingOverview.myYearStatSeries"),
        value: recap.series_completed,
        sub:
          recap.series_read > 0
            ? t("settings.readingOverview.myYearStatSeriesSub", { count: recap.series_read })
            : undefined,
        tone: "green",
      },
    ];

    return (
      <div className="mt-7 space-y-8">
        <div className="animate-fade-in-up flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-2xl text-sm text-white/70 sm:text-base">
            {t("settings.readingOverview.myYearSummary", {
              books: formatNumber(recap.books_read, locale),
              pages: formatNumber(recap.pages_read, locale),
              days: recap.active_days,
            })}
          </p>
          {recap.favorite_series && (
            <span className="inline-flex items-center gap-2 rounded-full border border-amber-300/30 bg-amber-300/10 px-3 py-1.5 text-xs font-semibold text-amber-100 shadow-[0_0_30px_rgba(252,211,77,0.12)]">
              <span aria-hidden="true">★</span>
              {t("settings.readingOverview.myYearFavorite", { series: recap.favorite_series })}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 sm:gap-4">
          {stats.map((stat, index) => (
            <StatCard
              key={stat.label}
              icon={stat.icon}
              label={stat.label}
              value={stat.value}
              sub={stat.sub}
              tone={stat.tone}
              locale={locale}
              index={index}
            />
          ))}
        </div>

        <MonthlyChart recap={recap} />
        <PosterWall recap={recap} />
        <TastePanels recap={recap} />
      </div>
    );
  };

  return (
    <section
      data-testid="my-year"
      aria-labelledby="my-year-title"
      className="my-year my-year-grain isolate relative overflow-hidden rounded-3xl border border-white/10 text-white shadow-[0_30px_70px_-32px_rgba(2,8,20,0.75)]"
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <span className="my-year-aurora my-year-aurora-1" />
        <span className="my-year-aurora my-year-aurora-2" />
        <span className="my-year-aurora my-year-aurora-3" />
        <span className="absolute inset-0 bg-[radial-gradient(120%_90%_at_50%_0%,transparent_40%,rgba(2,6,14,0.55)_100%)]" />
      </div>

      <div className="relative z-10 p-5 sm:p-7 lg:p-9">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <h2 id="my-year-title" className="min-w-0">
            <span className="flex items-center gap-2 text-2xs font-bold uppercase tracking-[0.3em] text-cyan-200/85">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-cyan-300 shadow-[0_0_12px_rgba(103,232,249,0.9)]" />
              {t("settings.readingOverview.myYear")}
            </span>
            <span className="mt-1.5 block bg-gradient-to-br from-white via-cyan-50 to-amber-200 bg-clip-text text-5xl font-black leading-none tracking-tight text-transparent tabular-nums sm:text-6xl">
              {displayYear}
            </span>
          </h2>
          <YearPicker
            years={years}
            selectedYear={displayYear}
            disabled={loading}
            onSelect={(year) => {
              if (year === recap?.year && !failed && !loading) return;
              void load(year);
            }}
          />
        </header>

        {body()}
      </div>
    </section>
  );
}
