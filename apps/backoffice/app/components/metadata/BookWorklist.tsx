"use client";

import { useState } from "react";

import { getBookCoverUrl, type BookDto } from "@/lib/api";
import { browserApi } from "@/lib/api/browser";
import { useTranslation } from "@/lib/i18n/context";
import { EMPTY_BOOK_DRAFT, bookFillBody, isDraftEmpty, type BookDraft } from "@/lib/metadata/fill";
import { bookGaps, gapDefs, type GapDef } from "@/lib/metadata/gaps";
import { bookSuggestionDraft, bookSuggestionFor, canSuggest } from "@/lib/metadata/suggestions";
import { SuggestionActions, SuggestionStrip } from "./AiSuggestions";
import { TagsField, TextField } from "./fields";
import { GapEditor } from "./GapEditor";
import { useSuggestedDraft, useSuggestions, type SuggestionActionsApi, type Suggestions } from "./useSuggestions";
import { WorklistRow } from "./WorklistRow";

const suggestionsApi: SuggestionActionsApi<BookDraft> = {
  empty: EMPTY_BOOK_DRAFT,
  async ask(ids, locale) {
    const { suggestions } = await browserApi.metadata.aiSuggestBooks(ids, locale);
    return suggestions.map((suggestion) => [suggestion.id, bookSuggestionDraft(suggestion)]);
  },
  async save(id, draft) {
    const current = await browserApi.books.detail(id);
    const wanted = bookSuggestionFor(current, draft);
    if (!isDraftEmpty(wanted)) await browserApi.books.update(id, bookFillBody(current, wanted));
  },
};

function BookGapEditor({
  book,
  missing,
  ai,
}: {
  book: BookDto;
  missing: readonly GapDef[];
  ai: Suggestions<BookDraft>;
}) {
  const { t } = useTranslation();
  const suggestion = ai.drafts.get(book.id);
  const [draft, setDraft] = useSuggestedDraft(EMPTY_BOOK_DRAFT, suggestion);
  const lacks = (value: string) => missing.some((gap) => gap.value === value);
  const set = (patch: Partial<BookDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const save = async () => {
    // The PATCH replaces every field: start from what is stored right now.
    const current = await browserApi.books.detail(book.id);
    await browserApi.books.update(book.id, bookFillBody(current, draft));
    ai.dismiss(book.id);
  };

  return (
    <GapEditor
      missing={missing}
      empty={isDraftEmpty(draft)}
      onSave={save}
      sheetHref={`/books/${book.id}`}
      providerOnlyNote={() => t("metadata.coverPending")}
      onSuggest={canSuggest("books", missing) ? () => ai.suggest([book.id]) : undefined}
      suggesting={ai.loading}
      suggested={suggestion !== undefined}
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
  const ai = useSuggestions(suggestionsApi);
  const rows = books.map((book) => {
    const values = view === "no_cover" ? [...bookGaps(book), "no_cover"] : bookGaps(book);
    return { book, values, missing: gapDefs("books", values) };
  });
  const askable = rows.filter(({ missing }) => canSuggest("books", missing)).map(({ book }) => book.id);

  return (
    <>
      <SuggestionActions ai={ai} ids={askable} />
      <ul className="border-t border-border">
        {rows.map(({ book, values, missing }) => (
          <WorklistRow
            key={book.id}
            coverUrl={book.thumbnail_url ? getBookCoverUrl(book.id, book.updated_at) : null}
            title={book.title}
            subtitle={[book.series, libraryNames[book.library_id]].filter(Boolean).join(", ") || t("books.unclassified")}
            missing={missing}
            expanded={expandedId === book.id}
            onToggle={() => setExpandedId(expandedId === book.id ? null : book.id)}
            suggestion={<SuggestionStrip tab="books" id={book.id} name={book.title} ai={ai} />}
          >
            <BookGapEditor key={values.join()} book={book} missing={missing} ai={ai} />
          </WorklistRow>
        ))}
      </ul>
    </>
  );
}
