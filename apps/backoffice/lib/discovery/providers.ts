export interface DiscoveryProvider {
  id: string;
  label: string;
  description: string;
  hasPeriod: boolean;
}

export const DISCOVERY_PROVIDERS: DiscoveryProvider[] = [
  { id: "sc_trending_bd", label: "Nouveautés BD", description: "", hasPeriod: true },
  { id: "sc_trending_manga", label: "Nouveautés Manga", description: "", hasPeriod: true },
  { id: "sc_best_bd", label: "Meilleures BD", description: "", hasPeriod: true },
  { id: "sc_best_manga", label: "Meilleurs Manga", description: "", hasPeriod: true },
  { id: "anilist", label: "AniList", description: "Top Manga", hasPeriod: false },
];

export const DEFAULT_DISCOVERY_PROVIDER = "sc_trending_bd";

export function resolveDiscoveryProvider(provider?: string | null): string {
  return DISCOVERY_PROVIDERS.some((candidate) => candidate.id === provider)
    ? (provider as string)
    : DEFAULT_DISCOVERY_PROVIDER;
}

export const DISCOVERY_PERIODS = [
  { id: "month", label: "Mois" },
  { id: "year", label: "Année" },
  { id: "all", label: "Tous les temps" },
];
