import { fetchLibraries, apiFetch } from "@/lib/api";
import { loadAcquisitionReadiness } from "@/lib/acquisition/readiness.server";
import { resolveDiscoveryProvider } from "@/lib/discovery/providers";
import { getServerTranslations } from "@/lib/i18n/server";
import { Icon } from "@/app/components/ui";
import { DiscoveryGrid } from "./components/DiscoveryGrid";

export const dynamic = "force-dynamic";

export interface DiscoverySuggestion {
  provider: string;
  external_id: string;
  title: string;
  authors: string[];
  description: string | null;
  genres: string[];
  cover_url: string | null;
  external_url: string | null;
  start_year: number | null;
  total_volumes: number | null;
  status: string | null;
  rating: number | null;
  rating_scale?: number | null;
}

export default async function DiscoveryPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { t } = await getServerTranslations();
  const params = await searchParams;
  const provider = resolveDiscoveryProvider(
    typeof params.provider === "string" ? params.provider : undefined
  );

  const [libraries, trending, readiness] = await Promise.all([
    fetchLibraries().catch(() => []),
    apiFetch<DiscoverySuggestion[]>(`/discovery/trending?provider=${provider}&limit=100`).catch(() => []),
    loadAcquisitionReadiness(),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Icon name="search" size="xl" className="text-error" />
        <h1 className="text-3xl font-bold text-foreground">{t("discovery.title")}</h1>
      </div>

      <DiscoveryGrid
        initialSuggestions={trending}
        libraries={libraries}
        provider={provider}
        prowlarrConfigured={readiness.prowlarr}
      />
    </div>
  );
}
