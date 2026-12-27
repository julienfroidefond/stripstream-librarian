import { Skeleton } from "@/app/components/ui";
import { getServerTranslations } from "@/lib/i18n/server";

/**
 * Instant loading boundary for the metadata page.
 *
 * Changing view or tab re-renders the whole server segment. Without a
 * `loading.tsx`, the UI stays frozen on the previous screen until the new RSC
 * payload arrives. This skeleton gives immediate feedback (and enables the
 * prefetch/streaming boundary) so clicks never feel stuck.
 */
export default async function MetadataLoading() {
  const { t } = await getServerTranslations();

  return (
    <div aria-busy="true">
      <span className="sr-only">{t("common.loading")}</span>

      <Skeleton className="mb-6 h-9 w-56" />
      <div data-testid="loading-tabs" className="mb-6 flex gap-7 border-b border-border pb-3">
        <Skeleton className="h-5 w-36" />
        <Skeleton className="h-5 w-36" />
      </div>

      <div className="grid items-start gap-x-8 gap-y-4 md:grid-cols-[200px_minmax(0,1fr)]">
        {/* "To complete", one entry per field, "all". */}
        <div data-testid="loading-views" className="flex gap-2 overflow-hidden md:flex-col">
          {Array.from({ length: 10 }).map((_, i) => (
            <Skeleton key={i} className="h-7 w-28 shrink-0 md:w-full" />
          ))}
        </div>

        <div className="min-w-0">
          <div data-testid="loading-filters" className="mb-2 flex gap-2">
            <Skeleton className="h-9 flex-1" />
            <Skeleton className="h-9 w-36" />
          </div>
          <div data-testid="loading-rows">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="flex items-center gap-4 border-b border-border py-2.5">
                <Skeleton className="h-[60px] w-10 shrink-0" />
                <Skeleton className="h-5 w-1/3" />
                <Skeleton className="ml-auto h-9 w-24" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
