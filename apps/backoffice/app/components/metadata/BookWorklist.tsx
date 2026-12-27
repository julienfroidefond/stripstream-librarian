"use client";

import { useState } from "react";

import { getBookCoverUrl, type BookDto } from "@/lib/api";
import { browserApi } from "@/lib/api/browser";
import { useTranslation } from "@/lib/i18n/context";
import { EMPTY_BOOK_DRAFT, bookFillBody, isBookDraftEmpty, type BookDraft } from "@/lib/metadata/fill";
import { bookGaps, gapDefs, type GapDef } from "@/lib/metadata/gaps";
import { TagsField, TextField } from "./fields";
import { GapEditor } from "./GapEditor";
import { WorklistRow } from "./WorklistRow";

function BookGapEditor({ book, missing }: { book: BookDto; missing: readonly GapDef[] }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<BookDraft>(EMPTY_BOOK_DRAFT);
  const lacks = (value: string) => missing.some((gap) => gap.value === value);
  const set = (patch: Partial<BookDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const save = async () => {
    // The PATCH replaces every field: start from what is stored right now.
    const current = await browserApi.books.detail(book.id);
    await browserApi.books.update(book.id, bookFillBody(current, draft));
  };

  return (
    <GapEditor
      missing={missing}
      empty={isBookDraftEmpty(draft)}
      onSave={save}
      sheetHref={`/books/${book.id}`}
      providerOnlyNote={() => t("metadata.coverPending")}
    >
      {(pending) => (
        <>
          {lacks("no_summary") && (
            <TextField
              multiline
              label={t("metadata.missing.summary")}
              value={draft.summary}
              onChange={(summary) => set({ summary })}
              disabled={pending}
            />
          )}
          {lacks("no_author") && (
            <TagsField
              label={t("metadata.missing.authors")}
              draft={draft.authors}
              onChange={(authors) => set({ authors })}
              disabled={pending}
            />
          )}
          {lacks("no_isbn") && (
            <TextField
              label={t("metadata.missing.isbn")}
              value={draft.isbn}
              onChange={(isbn) => set({ isbn })}
              disabled={pending}
            />
          )}
          {lacks("no_publish_date") && (
            <TextField
              label={t("metadata.missing.publishDate")}
              placeholder="2001-05-24"
              value={draft.publishDate}
              onChange={(publishDate) => set({ publishDate })}
              disabled={pending}
            />
          )}
          {lacks("no_language") && (
            <TextField
              label={t("metadata.missing.language")}
              placeholder="fr"
              value={draft.language}
              onChange={(language) => set({ language })}
              disabled={pending}
            />
          )}
          {lacks("no_volume") && (
            <TextField
              numeric
              label={t("metadata.missing.volume")}
              placeholder="1"
              value={draft.volume}
              onChange={(volume) => set({ volume })}
              disabled={pending}
            />
          )}
        </>
      )}
    </GapEditor>
  );
}

interface BookWorklistProps {
  books: BookDto[];
  /** Selected view; "no_cover" is the only place a pending cover is known. */
  view: string;
  /** Library id → name. */
  libraryNames: Record<string, string>;
}

export function BookWorklist({ books, view, libraryNames }: BookWorklistProps) {
  const { t } = useTranslation();
  const [expandedId, setExpandedId] = useState<string | null>(null);

  return (
    <ul>
      {books.map((book) => {
        const values = view === "no_cover" ? [...bookGaps(book), "no_cover"] : bookGaps(book);
        const missing = gapDefs("books", values);
        return (
          <WorklistRow
            key={book.id}
            coverUrl={book.thumbnail_url ? getBookCoverUrl(book.id, book.updated_at) : null}
            title={book.title}
            subtitle={[book.series, libraryNames[book.library_id]].filter(Boolean).join(", ") || t("books.unclassified")}
            missing={missing}
            expanded={expandedId === book.id}
            onToggle={() => setExpandedId(expandedId === book.id ? null : book.id)}
          >
            <BookGapEditor key={values.join()} book={book} missing={missing} />
          </WorklistRow>
        );
      })}
    </ul>
  );
}
