import { getServerTranslations } from "@/lib/i18n/server";
import { Skeleton } from "@/app/components/ui";

const USER_TABS = 3;
const CURRENT_READS = 7;
const SERIES_ROWS = 6;
const MY_YEAR_STATS = 4;
const MY_YEAR_POSTERS = 4;

export default async function ProgressLoading() {
  const { t } = await getServerTranslations();

  return (
    <div aria-busy="true">
      <span className="sr-only">{t("common.loading")}</span>

      <div className="mb-10 space-y-7">
        <div data-testid="loading-header" className="flex items-center gap-3">
          <Skeleton className="h-8 w-8 rounded-lg" />
          <Skeleton className="h-9 w-40" />
        </div>
        <div data-testid="loading-user-tabs" className="flex gap-8 overflow-hidden border-b border-border pb-4 sm:gap-12">
          {Array.from({ length: USER_TABS }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-44 shrink-0 rounded-lg" />
          ))}
        </div>
      </div>

      <div data-testid="loading-my-year" className="mb-9 rounded-3xl border border-border p-5 sm:p-7">
        <Skeleton className="h-10 w-40" />
        <div className="mt-7 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: MY_YEAR_STATS }).map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="mt-5 h-52 rounded-2xl" />
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: MY_YEAR_POSTERS }).map((_, i) => (
            <Skeleton key={i} className="aspect-[2/3] rounded-xl" />
          ))}
        </div>
      </div>

      <div data-testid="loading-currently-reading">
        <Skeleton className="mb-3 h-5 w-32" />
        <div className="flex gap-4 overflow-hidden sm:grid sm:grid-cols-5 lg:grid-cols-7">
          {Array.from({ length: CURRENT_READS }).map((_, i) => (
            <div key={i} className={`w-28 shrink-0 sm:w-auto ${i < 5 ? "" : "sm:hidden lg:block"}`}>
              <Skeleton className="aspect-[2/3] w-full rounded-lg" />
              <Skeleton className="mt-2.5 h-3.5 w-5/6" />
              <Skeleton className="mt-1.5 h-3 w-2/3" />
            </div>
          ))}
        </div>
      </div>

      <div data-testid="loading-series" className="mt-9">
        <div className="flex gap-2 border-b border-border pb-3">
          <Skeleton className="h-9 w-72 max-w-full rounded-lg" />
        </div>
        {Array.from({ length: SERIES_ROWS }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 border-b border-border py-2.5 last:border-0">
            <Skeleton className="h-[3.75rem] w-10 shrink-0 rounded" />
            <div className="min-w-0 flex-1">
              <Skeleton className="h-4 w-2/5" />
              <Skeleton className="mt-2 h-3 w-1/4" />
            </div>
            <Skeleton className="hidden h-2.5 w-1/3 md:block" />
          </div>
        ))}
      </div>
    </div>
  );
}
