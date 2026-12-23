/**
 * Pure mapping between AI suggestion cards and genre writes.
 *
 * A card shows one series' proposed tags and optional minimum age. Applying
 * one chip, saving one series or saving every card all go through the same
 * `GenreWrite` vocabulary; only the writes the server accepted are pruned
 * from the cards, so a failed tag or age stays visible for retry.
 */
import type { GenreWrite } from "./actions";

export interface SuggestionLike {
  readonly series_id: string;
  readonly tags: readonly string[];
  /** Recommended minimum age in years (0 = all ages), null when unknown. */
  readonly min_age: number | null;
}

/** Writes for one card: one tag assignment per tag, then its age when known. */
export function suggestionWrites(suggestion: SuggestionLike): GenreWrite[] {
  const writes: GenreWrite[] = suggestion.tags.map(genre => ({
    type: "applySuggestion",
    genre,
    seriesId: suggestion.series_id,
  }));
  if (suggestion.min_age !== null) {
    writes.push({
      type: "applyAgeSuggestion",
      seriesId: suggestion.series_id,
      minAge: suggestion.min_age,
    });
  }
  return writes;
}

/** Writes for a whole list of cards, in card order. */
export function suggestionsWrites(suggestions: readonly SuggestionLike[]): GenreWrite[] {
  return suggestions.flatMap(suggestionWrites);
}

/**
 * Drop writes the server accepted from the cards; remove cards left with
 * neither tag nor age. Failed writes and untouched cards stay as they were.
 */
export function pruneAppliedSuggestions<T extends SuggestionLike>(
  suggestions: readonly T[],
  applied: readonly GenreWrite[],
): T[] {
  const appliedTags = new Set<string>();
  const appliedAges = new Set<string>();
  for (const write of applied) {
    if (write.type === "applySuggestion") {
      appliedTags.add(`${write.seriesId}\u0000${write.genre}`);
    } else if (write.type === "applyAgeSuggestion") {
      appliedAges.add(write.seriesId);
    }
  }
  if (appliedTags.size === 0 && appliedAges.size === 0) return [...suggestions];

  const next: T[] = [];
  for (const suggestion of suggestions) {
    const tags = suggestion.tags.filter(
      tag => !appliedTags.has(`${suggestion.series_id}\u0000${tag}`),
    );
    const min_age = appliedAges.has(suggestion.series_id) ? null : suggestion.min_age;
    if (tags.length === suggestion.tags.length && min_age === suggestion.min_age) {
      next.push(suggestion);
      continue;
    }
    if (tags.length === 0 && min_age === null) continue;
    next.push({ ...suggestion, tags, min_age } as T);
  }
  return next;
}
