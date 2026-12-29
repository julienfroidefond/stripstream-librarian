"use client";

import Image from "next/image";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

import { CountUp } from "@/app/components/motion";
import { Icon } from "@/app/components/ui";
import { getBookCoverUrl } from "@/lib/api";
import type { UserReadingOverviewDto, UserReadingYearDto } from "@/lib/api";
import { useTranslation } from "@/lib/i18n/context";
import {
  averagePages,
  barPercent,
  bestMonth,
  maxBooksRead,
  monthLabel,
  monthShortLabels,
  monthlySeries,
} from "@/lib/progress/year";
import { formatNumber } from "@/lib/utils/format";

export const SLIDE_IDS = ["intro", "stats", "months", "series", "tastes", "finale"] as const;
export type SlideId = (typeof SLIDE_IDS)[number];

type StatTone = "teal" | "amber" | "violet" | "green";

const STAT_TONES: Record<StatTone, { box: string; icon: string }> = {
  teal: { box: "bg-cyan-400/15 ring-cyan-300/25", icon: "text-cyan-200" },
  amber: { box: "bg-amber-400/15 ring-amber-300/25", icon: "text-amber-200" },
  violet: { box: "bg-violet-400/15 ring-violet-300/25", icon: "text-violet-200" },
  green: { box: "bg-emerald-400/15 ring-emerald-300/25", icon: "text-emerald-200" },
};

function SlideHeading({
  year,
  title,
  sub,
}: {
  year: number;
  title: string;
  sub?: string;
}) {
  const { t } = useTranslation();
  return (
    <header className="animate-fade-in-up mb-6 text-center sm:mb-8">
      <p className="flex items-center justify-center gap-2 text-2xs font-bold uppercase tracking-[0.3em] text-cyan-200/80">
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 rounded-full bg-cyan-300 shadow-[0_0_12px_rgba(103,232,249,0.9)]"
        />
        {t("settings.readingOverview.myYear")} · {year}
      </p>
      <h2 className="mt-2 text-2xl font-black tracking-tight text-white sm:text-4xl">{title}</h2>
      {sub && <p className="mx-auto mt-2 max-w-2xl text-sm text-white/60 sm:text-base">{sub}</p>}
    </header>
  );
}

/** A personal sentence where the presentation speaks directly to the reader. */
function Narrative({ children, delay }: { children: ReactNode; delay?: number }) {
  return (
    <p
      className="animate-fade-in-up mx-auto mb-6 flex max-w-3xl items-start justify-center gap-2.5 rounded-2xl border border-cyan-200/15 bg-white/[0.045] px-4 py-3 text-center text-sm font-medium italic leading-relaxed text-white/85 shadow-[0_0_40px_-18px_rgba(103,232,249,0.35)] backdrop-blur-sm sm:mb-8 sm:text-base"
      style={delay != null ? { animationDelay: `${delay}ms` } : undefined}
    >
      <span aria-hidden="true" className="mt-0.5 shrink-0 text-cyan-200">
        ✦
      </span>
      <span>{children}</span>
    </p>
  );
}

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
      className="animate-fade-in-up relative overflow-hidden rounded-2xl border border-white/10 bg-white/[0.045] p-4 backdrop-blur-sm transition-colors duration-300 hover:bg-white/[0.075] sm:p-6"
      style={{ animationDelay: `${120 + index * 85}ms` }}
      data-testid="my-year-stat"
    >
      <div className="flex items-start justify-between gap-3">
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ${colors.box} ${colors.icon}`}
        >
          <Icon name={icon} size="sm" />
        </span>
        <span className="text-3xs font-semibold uppercase tracking-[0.18em] text-white/45">{label}</span>
      </div>
      {/* CountUp renders its final figure on the server and rolls up in the browser. */}
      <CountUp
        value={value}
        locale={locale}
        className="mt-4 block text-4xl font-black leading-none tabular-nums tracking-tight text-white sm:text-5xl"
      />
      {sub && (
        <p className="mt-2 truncate text-xs text-white/55 sm:text-sm" title={sub}>
          {sub}
        </p>
      )}
    </div>
  );
}

function IntroSlide({ recap, user }: { recap: UserReadingYearDto; user: UserReadingOverviewDto }) {
  const { t, locale } = useTranslation();
  return (
    <div className="my-year-intro relative mx-auto w-full max-w-4xl text-center">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-72 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan-400/20 blur-3xl sm:h-96 sm:w-96"
      />
      <h2 id="my-year-title" className="animate-fade-in-up">
        <span className="flex items-center justify-center gap-2 text-2xs font-bold uppercase tracking-[0.35em] text-cyan-200/85">
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 rounded-full bg-cyan-300 shadow-[0_0_12px_rgba(103,232,249,0.9)]"
          />
          {t("settings.readingOverview.myYear")}
        </span>
        <span
          className="mt-3 block bg-gradient-to-br from-white via-cyan-50 to-amber-200 bg-clip-text text-7xl font-black leading-none tracking-tight text-transparent tabular-nums sm:text-9xl"
          style={{ animationDelay: "80ms" }}
        >
          {recap.year}
        </span>
      </h2>
      <div
        className="animate-fade-in-up mt-6 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white/85 backdrop-blur-sm sm:text-base"
        style={{ animationDelay: "150ms" }}
      >
        <span
          aria-hidden="true"
          className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-cyan-300 to-amber-200 text-2xs font-black text-slate-950"
        >
          {user.username.charAt(0).toUpperCase()}
        </span>
        {user.username}
      </div>
      <div className="mt-6">
        <Narrative delay={220}>
          {t("settings.readingOverview.myYearIntroNarrative", {
            user: user.username,
            year: recap.year,
            books: formatNumber(recap.books_read, locale),
            pages: formatNumber(recap.pages_read, locale),
            days: recap.active_days,
          })}
        </Narrative>
      </div>
      {recap.favorite_series && (
        <div
          className="animate-fade-in-up mt-5 inline-flex max-w-full items-center gap-2 rounded-full border border-amber-300/30 bg-amber-300/10 px-3.5 py-1.5 text-xs font-semibold text-amber-100 shadow-[0_0_30px_rgba(252,211,77,0.12)] sm:text-sm"
          style={{ animationDelay: "290ms" }}
        >
          <span aria-hidden="true">★</span>
          <span className="truncate">
            {t("settings.readingOverview.myYearFavorite", { series: recap.favorite_series })}
          </span>
        </div>
      )}
    </div>
  );
}

function StatsSlide({ recap, user }: { recap: UserReadingYearDto; user: UserReadingOverviewDto }) {
  const { t, locale } = useTranslation();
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
    <div>
      <SlideHeading year={recap.year} title={t("settings.readingOverview.myYearStatsTitle")} />
      <Narrative>
        {recap.best_streak > 0
          ? t("settings.readingOverview.myYearStatsNarrativeStreak", {
              user: user.username,
              books: formatNumber(recap.books_read, locale),
              pages: formatNumber(recap.pages_read, locale),
              streak: recap.best_streak,
            })
          : t("settings.readingOverview.myYearStatsNarrative", {
              user: user.username,
              books: formatNumber(recap.books_read, locale),
              pages: formatNumber(recap.pages_read, locale),
              days: recap.active_days,
            })}
      </Narrative>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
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
    </div>
  );
}

function MonthlySlide({ recap }: { recap: UserReadingYearDto }) {
  const { t, locale } = useTranslation();
  const monthly = monthlySeries(recap.monthly);
  const best = bestMonth(monthly);
  const max = maxBooksRead(monthly);
  const shortMonths = monthShortLabels(locale);

  return (
    <div>
      <SlideHeading
        year={recap.year}
        title={t("settings.readingOverview.myYearMonthly")}
        sub={best ? t("settings.readingOverview.myYearBestMonth", { month: monthLabel(best.month, locale) }) : undefined}
      />
      <Narrative>
        {best
          ? t("settings.readingOverview.myYearMonthsNarrative", {
              month: monthLabel(best.month, locale),
              books: best.books_read,
            })
          : t("settings.readingOverview.myYearMonthsNarrativeQuiet")}
      </Narrative>
      <section
        aria-label={t("settings.readingOverview.myYearMonthly")}
        className="animate-fade-in-up rounded-3xl border border-white/10 bg-white/[0.035] p-4 backdrop-blur-sm sm:p-6"
        style={{ animationDelay: "120ms" }}
      >
        <div className="flex items-end gap-1.5 sm:gap-2.5">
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
                <div className="relative flex h-44 w-full items-end justify-center sm:h-64">
                  <div
                    role="img"
                    tabIndex={0}
                    aria-label={tooltip}
                    title={tooltip}
                    data-testid="my-year-bar"
                    data-best={isBest ? "true" : undefined}
                    className={`my-year-bar relative w-full max-w-10 rounded-t-md outline-none transition-[filter] duration-300 focus-visible:ring-2 focus-visible:ring-cyan-300 group-hover:brightness-125 ${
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
                  className={`text-2xs tabular-nums transition-colors sm:text-xs ${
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
    </div>
  );
}

function PosterSlide({ recap, user }: { recap: UserReadingYearDto; user: UserReadingOverviewDto }) {
  const { t, locale } = useTranslation();

  return (
    <div>
      <SlideHeading
        year={recap.year}
        title={t("settings.readingOverview.myYearTopSeries")}
        sub={t("settings.readingOverview.myYearTopSeriesSub")}
      />
      <Narrative>
        {recap.favorite_series
          ? t("settings.readingOverview.myYearSeriesNarrative", {
              user: user.username,
              year: recap.year,
              series: recap.favorite_series,
            })
          : t("settings.readingOverview.myYearSeriesNarrativeNone", { user: user.username })}
      </Narrative>
      {recap.top_series.length === 0 ? (
        <p className="animate-fade-in-up mx-auto max-w-lg rounded-2xl border border-dashed border-white/10 px-4 py-10 text-center text-sm text-white/50">
          {t("settings.readingOverview.myYearNoSeries")}
        </p>
      ) : (
        <div className="my-year-poster-wall mx-auto grid max-w-4xl grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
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

                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/15 to-black/30"
                  />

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
    </div>
  );
}

function TasteSlide({ recap, user }: { recap: UserReadingYearDto; user: UserReadingOverviewDto }) {
  const { t } = useTranslation();
  const maxGenre = recap.top_genres.reduce((max, genre) => Math.max(max, genre.books_read), 0);
  const topGenre = recap.top_genres[0]?.genre;
  const topAuthor = recap.top_authors[0]?.author;
  const narrative =
    topGenre && topAuthor
      ? t("settings.readingOverview.myYearTastesNarrative", {
          user: user.username,
          genre: topGenre,
          author: topAuthor,
        })
      : topGenre
        ? t("settings.readingOverview.myYearTastesNarrativeGenre", {
            user: user.username,
            genre: topGenre,
          })
        : topAuthor
          ? t("settings.readingOverview.myYearTastesNarrativeAuthor", {
              user: user.username,
              author: topAuthor,
            })
          : t("settings.readingOverview.myYearTastesNarrativeEmpty", { user: user.username });

  return (
    <div>
      <SlideHeading year={recap.year} title={t("settings.readingOverview.myYearTasteTitle")} />
      <Narrative>{narrative}</Narrative>
      <div className="grid gap-4 md:grid-cols-2">
        <section
          aria-label={t("settings.readingOverview.myYearTopGenres")}
          className="animate-fade-in-up rounded-3xl border border-white/10 bg-white/[0.035] p-4 backdrop-blur-sm sm:p-6"
          style={{ animationDelay: "120ms" }}
        >
          <h3 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.16em] text-white/80">
            <Icon name="tag" size="sm" className="text-cyan-200" />
            {t("settings.readingOverview.myYearTopGenres")}
          </h3>
          {recap.top_genres.length === 0 ? (
            <p className="mt-4 text-sm text-white/45">—</p>
          ) : (
            <ul className="mt-5 space-y-4">
              {recap.top_genres.map((genre, index) => (
                <li key={genre.genre}>
                  <div className="flex items-baseline justify-between gap-3 text-sm sm:text-base">
                    <span className="truncate font-medium text-white/90">{genre.genre}</span>
                    <span className="shrink-0 text-2xs tabular-nums text-white/50 sm:text-xs">
                      {t("settings.readingOverview.myYearCountBooks", { count: genre.books_read })}
                      {" · "}
                      {t("settings.readingOverview.myYearCountSeries", { count: genre.series_count })}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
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
          className="animate-fade-in-up rounded-3xl border border-white/10 bg-white/[0.035] p-4 backdrop-blur-sm sm:p-6"
          style={{ animationDelay: "200ms" }}
        >
          <h3 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.16em] text-white/80">
            <Icon name="authors" size="sm" className="text-amber-200" />
            {t("settings.readingOverview.myYearTopAuthors")}
          </h3>
          {recap.top_authors.length === 0 ? (
            <p className="mt-4 text-sm text-white/45">—</p>
          ) : (
            <ol className="mt-5 space-y-2.5">
              {recap.top_authors.map((author, index) => (
                <li
                  key={author.author}
                  className="flex items-center gap-3 rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2.5"
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-amber-300/15 text-2xs font-black tabular-nums text-amber-200">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-white/90 sm:text-base">
                    {author.author}
                  </span>
                  <span className="shrink-0 text-2xs tabular-nums text-white/50 sm:text-xs">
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
    </div>
  );
}

function FinaleSlide({
  recap,
  user,
}: {
  recap: UserReadingYearDto;
  user: UserReadingOverviewDto;
}) {
  const { t, locale } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <span className="animate-fade-in-up flex h-20 w-20 items-center justify-center rounded-full bg-amber-300/15 text-amber-200 shadow-[0_0_60px_rgba(252,211,77,0.25)] ring-1 ring-amber-300/30">
        <Icon name="star" size="xl" />
      </span>
      <p
        className="animate-fade-in-up flex items-center justify-center gap-2 text-2xs font-bold uppercase tracking-[0.3em] text-cyan-200/80"
        style={{ animationDelay: "80ms" }}
      >
        {t("settings.readingOverview.myYear")} · {recap.year}
      </p>
      <h2
        className="animate-fade-in-up text-3xl font-black tracking-tight text-white sm:text-5xl"
        style={{ animationDelay: "140ms" }}
      >
        {t("settings.readingOverview.myYearFinaleTitle")}
      </h2>
      {recap.favorite_series && (
        <p
          className="animate-fade-in-up inline-flex max-w-full items-center gap-2 rounded-full border border-amber-300/30 bg-amber-300/10 px-4 py-2 text-sm font-semibold text-amber-100 shadow-[0_0_30px_rgba(252,211,77,0.12)]"
          style={{ animationDelay: "200ms" }}
        >
          <span aria-hidden="true">★</span>
          <span className="truncate">
            {t("settings.readingOverview.myYearFavorite", { series: recap.favorite_series })}
          </span>
        </p>
      )}
      <Narrative>
        {t("settings.readingOverview.myYearFinaleNarrative", {
          user: user.username,
          books: formatNumber(recap.books_read, locale),
          pages: formatNumber(recap.pages_read, locale),
          year: recap.year,
          nextYear: recap.year + 1,
        })}
      </Narrative>
      <p
        className="animate-fade-in-up text-xs text-white/40"
        style={{ animationDelay: "320ms" }}
      >
        {t("settings.readingOverview.myYearFinaleHint")}
      </p>
    </div>
  );
}

export function YearSlide({
  slide,
  recap,
  user,
}: {
  slide: SlideId;
  recap: UserReadingYearDto;
  user: UserReadingOverviewDto;
}) {
  let content;
  switch (slide) {
    case "intro":
      content = <IntroSlide recap={recap} user={user} />;
      break;
    case "stats":
      content = <StatsSlide recap={recap} user={user} />;
      break;
    case "months":
      content = <MonthlySlide recap={recap} />;
      break;
    case "series":
      content = <PosterSlide recap={recap} user={user} />;
      break;
    case "tastes":
      content = <TasteSlide recap={recap} user={user} />;
      break;
    case "finale":
      content = <FinaleSlide recap={recap} user={user} />;
      break;
  }
  return (
    <div data-testid={`my-year-slide-${slide}`} className="w-full">
      {content}
    </div>
  );
}

export function RecapSkeleton() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-label={t("settings.readingOverview.myYearLoading")}
      className="mx-auto w-full max-w-4xl space-y-5 py-4"
    >
      <span className="sr-only">{t("settings.readingOverview.myYearLoading")}</span>
      <div className="mx-auto h-10 w-56 max-w-full animate-pulse rounded-full border border-white/10 bg-white/[0.06]" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="h-32 animate-pulse rounded-2xl border border-white/10 bg-white/[0.06]" />
        ))}
      </div>
      <div className="h-56 animate-pulse rounded-2xl border border-white/10 bg-white/[0.05]" />
      <div className="mx-auto grid max-w-3xl grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="aspect-[2/3] animate-pulse rounded-xl border border-white/10 bg-white/[0.06]" />
        ))}
      </div>
    </div>
  );
}

export function EmptyYear({ recap }: { recap: UserReadingYearDto }) {
  const { t } = useTranslation();
  return (
    <div
      data-testid="my-year-empty"
      className="animate-fade-in-up mx-auto flex max-w-lg flex-col items-center justify-center gap-2 text-center"
    >
      <span className="mb-2 flex h-16 w-16 items-center justify-center rounded-full bg-white/[0.06] text-white/40 ring-1 ring-white/10">
        <Icon name="books" size="lg" />
      </span>
      <p className="bg-gradient-to-br from-white via-cyan-50 to-amber-200 bg-clip-text text-5xl font-black leading-none tracking-tight text-transparent tabular-nums">
        {recap.year}
      </p>
      <p className="mt-2 text-base font-semibold text-white/85">
        {t("settings.readingOverview.myYearEmpty", { year: recap.year })}
      </p>
      <p className="text-sm text-white/50">{t("settings.readingOverview.myYearEmptyHint")}</p>
    </div>
  );
}

export function ErrorState({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      data-testid="my-year-error"
      className="mx-auto flex max-w-md flex-col items-center justify-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-6 py-12 text-center"
    >
      <Icon name="warning" size="lg" className="text-amber-200" />
      <p className="text-sm text-white/70">{t("settings.readingOverview.loadError")}</p>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-full border border-white/15 bg-white/10 px-4 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
      >
        {t("settings.readingOverview.myYearRetry")}
      </button>
    </div>
  );
}
