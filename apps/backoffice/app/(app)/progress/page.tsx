import { getReadingOverview } from "@/lib/api";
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

  return (
    <ReadingOverview
      initialData={overview}
      activeUserId={activeUserId}
      today={today}
      heading={
        <h1 className="flex items-center gap-3 text-3xl font-bold text-foreground">
          <Icon name="chart" size="xl" className="text-success" />
          {t("nav.progress")}
        </h1>
      }
    />
  );
}
