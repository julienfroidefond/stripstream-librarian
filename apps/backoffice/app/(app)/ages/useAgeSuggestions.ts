"use client";

import { useState } from "react";

import { toast } from "@/app/components/ui";
import type { AgeSuggestion } from "@/lib/api";
import { browserApi, browserErrorMessage } from "@/lib/api/browser";
import { useTranslation } from "@/lib/i18n/context";

/** `POST /ages/ai-suggest` accepts 1 to 25 series. */
export const AI_MAX_SERIES = 25;

/** Ages proposed by the AI, kept until they are accepted or dismissed. */
export function useAgeSuggestions() {
  const { t, locale } = useTranslation();
  const [suggestions, setSuggestions] = useState<readonly AgeSuggestion[]>([]);
  /** Series the AI already looked at: the next run moves on to the following ones. */
  const [asked, setAsked] = useState<ReadonlySet<string>>(new Set());
  const [loading, setLoading] = useState(false);

  const drop = (seriesIds: readonly string[]) =>
    setSuggestions((current) => current.filter((s) => !seriesIds.includes(s.series_id)));

  const suggest = async (seriesIds: readonly string[]) => {
    if (loading || seriesIds.length === 0) return;
    setLoading(true);
    try {
      const { suggestions: received } = await browserApi.ages.aiSuggest(seriesIds, locale);
      setSuggestions((current) => [
        ...current.filter((s) => !seriesIds.includes(s.series_id)),
        ...received,
      ]);
      setAsked((current) => new Set([...current, ...seriesIds]));
      if (received.length === 0) toast(t("ages.aiNothing"), "info");
    } catch (error) {
      toast(browserErrorMessage(error, t("ages.aiError")), "error");
    } finally {
      setLoading(false);
    }
  };

  const suggestNext = (seriesIds: readonly string[]) => {
    const next = seriesIds.filter((seriesId) => !asked.has(seriesId));
    void suggest((next.length > 0 ? next : seriesIds).slice(0, AI_MAX_SERIES));
  };

  return { suggestions, loading, suggest, suggestNext, drop };
}
