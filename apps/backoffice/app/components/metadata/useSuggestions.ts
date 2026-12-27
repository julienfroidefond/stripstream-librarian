"use client";

import { useRouter } from "next/navigation";
import { useState, type Dispatch, type SetStateAction } from "react";

import { toast } from "@/app/components/ui";
import { browserErrorMessage } from "@/lib/api/browser";
import { useTranslation } from "@/lib/i18n/context";
import type { Locale } from "@/lib/i18n/types";
import { completeDraft, isDraftEmpty, pickFields, type BookDraft, type SeriesDraft } from "@/lib/metadata/fill";
import { AI_MAX_ITEMS } from "@/lib/metadata/suggestions";

type Draft = SeriesDraft | BookDraft;

/** What differs between series and books. */
export interface SuggestionActionsApi<D extends Draft> {
  readonly empty: D;
  ask(ids: readonly string[], locale: Locale): Promise<[id: string, draft: D][]>;
  /** Writes the proposed values the item still lacks. */
  save(id: string, draft: D): Promise<void>;
}

export interface Suggestions<D extends Draft> {
  readonly drafts: ReadonlyMap<string, D>;
  readonly loading: boolean;
  saving(id: string): boolean;
  suggest(ids: readonly string[]): void;
  /** One request for the next items the AI has not looked at yet. */
  suggestNext(ids: readonly string[]): void;
  /** Accept the whole suggestion, or a single field of it. */
  accept(ids: readonly string[], field?: string): Promise<void>;
  dismiss(id: string): void;
}

/** AI suggestions of a worklist: nothing is written until the user accepts. */
export function useSuggestions<D extends Draft>(api: SuggestionActionsApi<D>): Suggestions<D> {
  const { t, locale } = useTranslation();
  const router = useRouter();
  const [drafts, setDrafts] = useState<ReadonlyMap<string, D>>(new Map());
  const [asked, setAsked] = useState<ReadonlySet<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());

  const suggest = async (ids: readonly string[]) => {
    if (loading || ids.length === 0) return;
    setLoading(true);
    try {
      const received = await api.ask(ids, locale);
      setDrafts((current) => new Map([...current, ...received]));
      setAsked((current) => new Set([...current, ...ids]));
      if (received.length === 0) toast(t("metadata.aiNothing"), "info");
    } catch (error) {
      toast(browserErrorMessage(error, t("metadata.aiError")), "error");
    } finally {
      setLoading(false);
    }
  };

  const accept = async (ids: readonly string[], field?: string) => {
    const targets = ids.filter((id) => drafts.has(id) && !saving.has(id));
    if (targets.length === 0) return;
    setSaving((current) => new Set([...current, ...targets]));
    const accepted: string[] = [];
    let failure: unknown = null;
    // One after the other: each save reads the item, then replaces it.
    for (const id of targets) {
      const draft = drafts.get(id) as D;
      try {
        await api.save(id, field ? pickFields(draft, api.empty, (name) => name === field) : draft);
        accepted.push(id);
      } catch (error) {
        failure = error;
      }
    }
    setDrafts((current) => {
      const next = new Map(current);
      for (const id of accepted) {
        const draft = next.get(id);
        const rest = draft && field ? pickFields(draft, api.empty, (name) => name !== field) : api.empty;
        if (isDraftEmpty(rest)) next.delete(id);
        else next.set(id, rest);
      }
      return next;
    });
    setSaving((current) => new Set([...current].filter((id) => !targets.includes(id))));
    if (failure !== null) toast(browserErrorMessage(failure, t("genres.aiSaveError")), "error");
    else toast(t("metadata.saved"));
    if (accepted.length > 0) router.refresh();
  };

  return {
    drafts,
    loading,
    saving: (id) => saving.has(id),
    suggest: (ids) => void suggest(ids),
    suggestNext: (ids) => {
      const next = ids.filter((id) => !asked.has(id));
      void suggest((next.length > 0 ? next : ids).slice(0, AI_MAX_ITEMS));
    },
    accept,
    dismiss: (id) => setDrafts((current) => new Map([...current].filter(([key]) => key !== id))),
  };
}

/** Editor draft that takes in the suggestion when it arrives, without replacing what was typed. */
export function useSuggestedDraft<D extends Draft>(
  empty: D,
  suggestion: D | undefined,
): [D, Dispatch<SetStateAction<D>>] {
  const [draft, setDraft] = useState<D>(suggestion ?? empty);
  const [seen, setSeen] = useState(suggestion);
  if (seen !== suggestion) {
    setSeen(suggestion);
    if (suggestion) setDraft(completeDraft(draft, suggestion));
  }
  return [draft, setDraft];
}
