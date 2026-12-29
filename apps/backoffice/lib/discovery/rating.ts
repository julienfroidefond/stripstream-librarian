/** Affiche la note d'une suggestion selon l'échelle du provider (10 par défaut pour les anciens caches). */
export function discoveryRatingLabel(rating: number, ratingScale?: number | null): string {
  return `${rating.toFixed(1)}/${ratingScale ?? 10}`;
}
