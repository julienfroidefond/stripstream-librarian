import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";

import { getBookCoverUrl, type BookDto, type SeriesDto } from "@/lib/api";
import type { TranslationKey } from "@/lib/i18n/fr";
import type { TranslateFunction } from "@/lib/i18n/dictionaries";
import {
  defaultVisibleColumns,
  metadataColumns,
  parseVisibleColumns,
  type MetadataTableKind,
} from "@/lib/metadata/columns";
import { formatBytes, formatDateTime } from "@/lib/utils/format";
import { Badge, Icon } from "@/app/components/ui";

const HEAD_CELL =
  "px-3 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground";
const BODY_CELL = "px-3 py-2 align-middle";
const EMPTY = "—";

const SERIES_STATUS_CLASSES: Record<string, string> = {
  ongoing: "bg-info text-info-foreground",
  ended: "bg-success text-success-foreground",
  hiatus: "bg-warning text-warning-foreground",
  cancelled: "bg-error text-error-foreground",
};

const READING_STATUS_KEYS: Record<string, TranslationKey> = {
  unread: "status.unread",
  reading: "status.reading",
  read: "status.read",
};

const VOLUME_TYPE_KEYS: Record<string, TranslationKey> = {
  regular: "volumeType.regular",
  hs: "volumeType.hs",
  oneshot: "volumeType.oneshot",
  integral: "volumeType.integral",
};

interface ResolvedColumn {
  key: string;
  label: string;
}

function TableShell({ columns, children }: { columns: ResolvedColumn[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-sm">
        <thead className="bg-muted/50">
          <tr>
            {columns.map((column) => (
              <th key={column.key} className={HEAD_CELL}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">{children}</tbody>
      </table>
    </div>
  );
}

function Empty() {
  return <span className="text-muted-foreground">{EMPTY}</span>;
}

function SeriesStatusCell({
  status,
  knownStatuses,
}: {
  status: string | null;
  knownStatuses: Record<string, string>;
}) {
  if (!status) return <Empty />;
  const className = SERIES_STATUS_CLASSES[status] ?? "bg-muted text-muted-foreground";
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${className}`}>
      {knownStatuses[status] || status}
    </span>
  );
}

function GenresCell({ genres }: { genres: string[] }) {
  if (genres.length === 0) return <Empty />;
  const visible = genres.slice(0, 3);
  const remaining = genres.length - visible.length;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {visible.map((genre) => (
        <span key={genre} className="rounded-full bg-success/10 px-1.5 py-0.5 text-xs text-success">
          {genre}
        </span>
      ))}
      {remaining > 0 && <span className="text-xs text-muted-foreground">+{remaining}</span>}
    </div>
  );
}

function RatingCell({
  userRating,
  communityScore,
}: {
  userRating: number | null;
  communityScore: number | null;
}) {
  if (userRating != null) return <span className="font-medium text-warning">★ {userRating}</span>;
  if (communityScore != null) {
    return <span className="text-muted-foreground">★ {communityScore.toFixed(1)}</span>;
  }
  return <Empty />;
}

function SeriesCoverCell({ series, t }: { series: SeriesDto; t: TranslateFunction }) {
  const src = series.first_book_id
    ? getBookCoverUrl(series.first_book_id, series.first_book_updated_at)
    : series.cover_url;
  if (!src) return <div className="h-12 w-9 rounded-md bg-muted" />;
  return (
    <Image
      src={src}
      alt={t("books.coverOf", { name: series.name })}
      width={36}
      height={54}
      className="h-12 w-9 rounded-md bg-muted object-cover"
    />
  );
}

/** Columns to render: unknown keys dropped, required columns restored. */
function resolveColumns(
  kind: MetadataTableKind,
  visibleColumns: string[] | undefined,
  t: TranslateFunction
): ResolvedColumn[] {
  const keys = parseVisibleColumns(kind, visibleColumns ? visibleColumns.join(",") : undefined);
  const selected = new Set(keys);
  return metadataColumns(kind)
    .filter((column) => selected.has(column.key))
    .map((column) => ({ key: column.key, label: t(column.labelKey) }));
}

interface SeriesCellContext {
  t: TranslateFunction;
  knownStatuses: Record<string, string>;
  libraryNames: Record<string, string>;
}

const SERIES_CELLS: Record<string, (series: SeriesDto, ctx: SeriesCellContext) => ReactNode> = {
  cover: (series, { t }) => <SeriesCoverCell series={series} t={t} />,
  name: (series, { t }) => (
    <Link
      href={`/series/${series.series_id}`}
      className="font-medium text-foreground transition-colors hover:text-primary"
    >
      {series.name === "unclassified" ? t("books.unclassified") : series.name}
    </Link>
  ),
  library: (series, { libraryNames }) => libraryNames[series.library_id] || <Empty />,
  provider: (series) =>
    series.metadata_provider ? <Badge variant="muted">{series.metadata_provider}</Badge> : <Empty />,
  status: (series, { knownStatuses }) => (
    <SeriesStatusCell status={series.series_status} knownStatuses={knownStatuses} />
  ),
  year: (series) => series.start_year ?? <Empty />,
  age: (series, { t }) =>
    series.min_age == null
      ? <Empty />
      : series.min_age === 0
        ? t("metadata.age.allAges")
        : `${series.min_age}+`,
  genres: (series) => <GenresCell genres={series.genres} />,
  volumes: (series) => series.book_count,
  read: (series) => series.books_read_count,
  missing: (series) =>
    series.missing_count != null && series.missing_count > 0 ? (
      <Badge variant="warning">{series.missing_count}</Badge>
    ) : (
      <Empty />
    ),
  rating: (series) => <RatingCell userRating={series.user_rating} communityScore={series.community_score} />,
};

interface MetadataSeriesTableProps {
  series: SeriesDto[];
  t: TranslateFunction;
  knownStatuses: Record<string, string>;
  /** Library id → name; the library column is empty without it. */
  libraryNames?: Record<string, string>;
  /** Visible column keys; defaults to the full default selection. */
  visibleColumns?: string[];
}

export function MetadataSeriesTable({
  series,
  t,
  knownStatuses,
  libraryNames = {},
  visibleColumns,
}: MetadataSeriesTableProps) {
  const columns = resolveColumns("series", visibleColumns ?? defaultVisibleColumns("series"), t);
  const ctx: SeriesCellContext = { t, knownStatuses, libraryNames };

  return (
    <TableShell columns={columns}>
      {series.map((s) => (
        <tr key={`${s.library_id}-${s.series_id}`} className="transition-colors hover:bg-accent/50">
          {columns.map((column) => (
            <td key={column.key} className={BODY_CELL}>
              {SERIES_CELLS[column.key]?.(s, ctx)}
            </td>
          ))}
        </tr>
      ))}
    </TableShell>
  );
}

interface BooksCellContext {
  t: TranslateFunction;
  libraryNames: Record<string, string>;
  locale?: string;
}

const BOOKS_CELLS: Record<string, (book: BookDto, ctx: BooksCellContext) => ReactNode> = {
  title: (book) => (
    <Link
      href={`/books/${book.id}`}
      className="font-medium text-foreground transition-colors hover:text-primary"
    >
      {book.title}
    </Link>
  ),
  series: (book, { t }) => book.series ?? t("books.unclassified"),
  volume: (book) => book.volume ?? <Empty />,
  volumeType: (book, { t }) => (
    <span className="text-muted-foreground">{t(VOLUME_TYPE_KEYS[book.volume_type] ?? "volumeType.regular")}</span>
  ),
  authors: (book) => {
    const authors = book.authors.length > 0 ? book.authors.join(", ") : book.author;
    return authors ? <span className="text-muted-foreground">{authors}</span> : <Empty />;
  },
  library: (book, { libraryNames }) => libraryNames[book.library_id] || <Empty />,
  language: (book) =>
    book.language ? <span className="uppercase text-muted-foreground">{book.language}</span> : <Empty />,
  pages: (book) => book.page_count ?? <Empty />,
  format: (book) =>
    book.format ? <span className="uppercase text-muted-foreground">{book.format}</span> : <Empty />,
  size: (book, { locale }) =>
    book.file_size != null ? <span className="text-muted-foreground">{formatBytes(book.file_size, locale)}</span> : <Empty />,
  publishDate: (book) => book.publish_date ?? <Empty />,
  readingStatus: (book, { t }) => t(READING_STATUS_KEYS[book.reading_status] ?? "status.unread"),
  summary: (book, { t }) =>
    book.summary ? (
      <Icon name="check" size="sm" className="text-success" />
    ) : (
      <Badge variant="muted">{t("metadata.gap.noSummary")}</Badge>
    ),
  isbn: (book) => book.isbn ?? <Empty />,
  updated: (book, { locale }) => (
    <span className="whitespace-nowrap text-muted-foreground">{formatDateTime(book.updated_at, locale)}</span>
  ),
};

interface MetadataBooksTableProps {
  books: BookDto[];
  t: TranslateFunction;
  /** Library id → name; the library column is empty without it. */
  libraryNames?: Record<string, string>;
  /** Visible column keys; defaults to the full default selection. */
  visibleColumns?: string[];
  /** UI locale, used by the size and updated columns. */
  locale?: string;
}

export function MetadataBooksTable({
  books,
  t,
  libraryNames = {},
  visibleColumns,
  locale,
}: MetadataBooksTableProps) {
  const columns = resolveColumns("books", visibleColumns ?? defaultVisibleColumns("books"), t);
  const ctx: BooksCellContext = { t, libraryNames, locale };

  return (
    <TableShell columns={columns}>
      {books.map((b) => (
        <tr key={b.id} className="transition-colors hover:bg-accent/50">
          {columns.map((column) => (
            <td key={column.key} className={BODY_CELL}>
              {BOOKS_CELLS[column.key]?.(b, ctx)}
            </td>
          ))}
        </tr>
      ))}
    </TableShell>
  );
}
