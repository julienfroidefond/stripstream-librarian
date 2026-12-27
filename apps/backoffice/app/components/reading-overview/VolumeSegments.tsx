import type { UserReadingOverviewSeriesDto } from "@/lib/api";
import { useTranslation } from "@/lib/i18n/context";
import { pagePercent, volumeLabel } from "@/lib/progress/overview";

/** Beyond this, segments get too thin to be told apart: draw one bar instead. */
const MAX_SEGMENTS = 30;

/** One segment per volume: read (primary), open (warning, filled to the page), unread (track). */
export function VolumeSegments({ series, className = "" }: { series: UserReadingOverviewSeriesDto; className?: string }) {
  const { t } = useTranslation();
  const { volumes, books_read: read, books_reading: reading, books_total: total } = series;
  const label = t("settings.readingOverview.volumesRead", { read, total });

  if (volumes.length === 0 || volumes.length > MAX_SEGMENTS) {
    const share = (count: number) => `${total > 0 ? (count / total) * 100 : 0}%`;
    return (
      <span role="img" aria-label={label} className={`flex h-2 overflow-hidden rounded-[3px] bg-foreground/12 ${className}`}>
        <span className="h-full bg-primary" style={{ width: share(read) }} />
        <span className="h-full bg-warning" style={{ width: share(reading) }} />
      </span>
    );
  }

  return (
    <span role="img" aria-label={label} className={`flex gap-0.5 ${className}`}>
      {volumes.map((volume, index) => (
        <span
          key={index}
          data-status={volume.status}
          title={volumeLabel(volume)}
          className="h-2 max-w-8 flex-1 overflow-hidden bg-foreground/12 first:rounded-l-[3px] last:rounded-r-[3px]"
        >
          {volume.status !== "unread" && (
            <span
              className={`block h-full ${volume.status === "read" ? "bg-primary" : "bg-warning"}`}
              style={{
                width: volume.status === "read" ? "100%" : `${Math.max(12, pagePercent(volume.current_page, volume.page_count))}%`,
              }}
            />
          )}
        </span>
      ))}
    </span>
  );
}
