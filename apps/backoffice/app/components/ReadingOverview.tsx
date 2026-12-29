"use client";

import { useState, type ReactNode } from "react";

import { ActionsMenu, ActionsMenuItem, Icon, SearchInput } from "@/app/components/ui";
import type { UserReadingOverviewDto, UserReadingYearDto } from "@/lib/api";
import { useTranslation } from "@/lib/i18n/context";
import {
  buildReadingOverviewMarkdown,
  downloadMarkdownFile,
  readingOverviewFilename,
  sortReadingSeries,
  type SeriesSort,
} from "@/lib/progress/markdown";
import { filterReadingSeries, isSeriesDone, type SeriesFilter } from "@/lib/progress/overview";
import { CurrentReads } from "./reading-overview/CurrentReads";
import { MyYear } from "./reading-overview/MyYear";
import { ReadingHistory } from "./reading-overview/ReadingHistory";
import { SeriesList } from "./reading-overview/SeriesList";
import { useSeriesView } from "./reading-overview/useSeriesView";

type Panel = SeriesFilter | "history";

function UserIdentity({ user, active }: { user: UserReadingOverviewDto; active: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <span
        aria-hidden="true"
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold transition-colors ${
          active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
        }`}
      >
        {user.username.charAt(0).toUpperCase()}
      </span>
      <span className="text-left">
        <span
          className={`block font-semibold leading-tight transition-colors ${
            active ? "text-foreground" : "text-muted-foreground group-hover:text-foreground"
          }`}
        >
          {user.username}
        </span>
        <span className="mt-1 block whitespace-nowrap text-xs tabular-nums text-muted-foreground">
          {user.books_read} {t("settings.readingOverview.booksRead")}, {user.books_reading}{" "}
          {t("settings.readingOverview.booksReading")}
        </span>
      </span>
    </>
  );
}

function UserPicker({
  users,
  selectedId,
  onSelect,
}: {
  users: UserReadingOverviewDto[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  return (
    <div role="tablist" className="flex gap-8 overflow-x-auto border-b border-border sm:gap-12">
      {users.map((user) => {
        const active = user.user_id === selectedId;
        return (
          <button
            key={user.user_id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSelect(user.user_id)}
            className="group relative flex shrink-0 items-center gap-3 pb-4 pt-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <UserIdentity user={user} active={active} />
            {active && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 bg-primary" />}
          </button>
        );
      })}
    </div>
  );
}

function PanelPicker({
  panel,
  counts,
  onSelect,
}: {
  panel: Panel;
  counts: Record<SeriesFilter, number>;
  onSelect: (panel: Panel) => void;
}) {
  const { t } = useTranslation();
  const options: { value: Panel; label: string; count?: number }[] = [
    { value: "current", label: t("settings.readingOverview.filterCurrent"), count: counts.current },
    { value: "done", label: t("settings.readingOverview.filterDone"), count: counts.done },
    { value: "all", label: t("settings.readingOverview.filterAll"), count: counts.all },
    { value: "history", label: t("settings.readingOverview.history") },
  ];

  return (
    <div role="group" aria-label={t("settings.readingOverview.filterLabel")} className="flex max-w-full gap-0.5 overflow-x-auto">
      {options.map(({ value, label, count }) => (
        <button
          key={value}
          type="button"
          aria-pressed={panel === value}
          onClick={() => onSelect(value)}
          className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-3 ${
            panel === value ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {label}
          {count != null && <span className="ml-1.5 text-xs font-normal tabular-nums opacity-80">{count}</span>}
        </button>
      ))}
    </div>
  );
}

function UserOverview({
  user,
  today,
  initialYear,
}: {
  user: UserReadingOverviewDto;
  today: string;
  initialYear: UserReadingYearDto | null;
}) {
  const { t, locale } = useTranslation();
  const [view, setView] = useSeriesView();
  const [sort, setSort] = useState<SeriesSort>("recent");
  const [query, setQuery] = useState("");

  const series = user.series_progress;
  const done = series.filter(isSeriesDone).length;
  const counts = { current: series.length - done, done, all: series.length };
  const [panel, setPanel] = useState<Panel>(counts.current > 0 ? "current" : "all");

  const exportMarkdown = () =>
    downloadMarkdownFile(readingOverviewFilename(user.username), buildReadingOverviewMarkdown(user, locale));

  const emptyMessage = query.trim()
    ? t("settings.readingOverview.noMatch")
    : panel === "current" && series.length > 0
      ? t("settings.readingOverview.noCurrent")
      : t("settings.readingOverview.noSeries");

  return (
    <div className="space-y-9">
      <MyYear user={user} today={today} initialYear={initialYear} />
      <CurrentReads books={user.currently_reading} today={today} />

      <section data-reveal>
        <div className="flex flex-wrap items-center gap-2.5 border-b border-border pb-3">
          <PanelPicker panel={panel} counts={counts} onSelect={setPanel} />
          <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
            {panel !== "history" && (
              <>
                <div className="min-w-0 flex-1 sm:w-52">
                  <SearchInput
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={t("settings.readingOverview.search")}
                    aria-label={t("settings.readingOverview.search")}
                    icon={<Icon name="search" size="sm" />}
                    className="h-9"
                  />
                </div>
                <select
                  aria-label={t("settings.readingOverview.sortLabel")}
                  value={sort}
                  onChange={(event) => setSort(event.target.value as SeriesSort)}
                  className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="recent">{t("settings.readingOverview.sortRecent")}</option>
                  <option value="rating">{t("settings.readingOverview.sortRating")}</option>
                </select>
              </>
            )}
            <ActionsMenu variant="inline" lazy label={t("settings.readingOverview.more")}>
              <ActionsMenuItem
                icon={<Icon name={view === "list" ? "grid" : "list"} size="sm" />}
                onClick={() => setView(view === "list" ? "grid" : "list")}
              >
                {view === "list" ? t("settings.readingOverview.viewGrid") : t("settings.readingOverview.viewList")}
              </ActionsMenuItem>
              <ActionsMenuItem icon={<Icon name="download" size="sm" />} onClick={exportMarkdown}>
                {t("settings.readingOverview.exportMarkdown")}
              </ActionsMenuItem>
            </ActionsMenu>
          </div>
        </div>

        {panel === "history" ? (
          <ReadingHistory user={user} today={today} />
        ) : (
          <SeriesList
            key={panel}
            series={sortReadingSeries(filterReadingSeries(series, panel, query), sort)}
            userId={user.user_id}
            view={view}
            today={today}
            emptyMessage={emptyMessage}
          />
        )}
      </section>
    </div>
  );
}

interface ReadingOverviewProps {
  initialData: UserReadingOverviewDto[];
  /** Reader selected in the backoffice (`X-As-User`): locks the overview to that user. */
  activeUserId?: string | null;
  /** Server date (`YYYY-MM-DD`): relative dates must match between SSR and hydration. */
  today: string;
  /** SSR recap of the current UTC year for the initially selected reader (`null` when prefetch failed). */
  initialYear?: UserReadingYearDto | null;
  /** Page title, laid out above the reader picker. */
  heading?: ReactNode;
}

export function ReadingOverview({
  initialData,
  activeUserId = null,
  today,
  initialYear = null,
  heading,
}: ReadingOverviewProps) {
  const { t } = useTranslation();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // While impersonating a reader, only that reader is visible: no picker.
  const users = activeUserId
    ? initialData.filter((user) => user.user_id === activeUserId)
    : initialData;

  if (users.length === 0) {
    return (
      <>
        {heading}
        <p className="py-8 text-center text-sm text-muted-foreground">{t("settings.readingOverview.noActivity")}</p>
      </>
    );
  }

  const selected = users.find((user) => user.user_id === selectedId) ?? users[0];

  return (
    <>
      <header className="mb-10 space-y-7">
        {heading}
        {users.length > 1 ? (
          <UserPicker users={users} selectedId={selected.user_id} onSelect={setSelectedId} />
        ) : (
          <div className="flex items-center gap-3">
            <UserIdentity user={selected} active />
          </div>
        )}
      </header>
      <UserOverview
        key={selected.user_id}
        user={selected}
        today={today}
        initialYear={selected.user_id === users[0].user_id ? initialYear : null}
      />
    </>
  );
}
