import { getReadingOverview, getReadingOverviewYear } from "@/lib/api";
import { getActiveUser } from "@/lib/auth/activeUser";
import { getServerTranslations } from "@/lib/i18n/server";
import { Icon } from "@/app/components/ui";
import { ReadingOverview } from "@/app/components/ReadingOverview";

export const dynamic = "force-dynamic";

export default async function ProgressPage() {
  const { t } = await getServerTranslations();
  const [{ userId: activeUserId }, overview] = await Promise.all([getActiveUser(), getReadingOverview()]);
  // UTC, like the dates returned by the API.
  const today = new Date().toISOString().slice(0, 10);
  const currentYear = Number(today.slice(0, 4));

  // The reader the overview opens on: the impersonated reader, else the first one.
  const initialReaderId = activeUserId
    ? overview.some((user) => user.user_id === activeUserId)
      ? activeUserId
      : null
    : (overview[0]?.user_id ?? null);

  // « Mon année » is an enhancement: a failed prefetch falls back to a client fetch.
  const initialYear = initialReaderId
    ? await getReadingOverviewYear(initialReaderId, currentYear).catch(() => null)
    : null;

  return (
    <ReadingOverview
      initialData={overview}
      activeUserId={activeUserId}
      today={today}
      initialYear={initialYear}
      heading={
        <h1 className="flex items-center gap-3 text-3xl font-bold text-foreground">
          <Icon name="chart" size="xl" className="text-success" />
          {t("nav.progress")}
        </h1>
      }
    />
  );
}
