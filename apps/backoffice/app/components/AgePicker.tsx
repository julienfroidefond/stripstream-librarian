"use client";

import { AGE_SCALE, ageLabel } from "@/lib/ages/browse";
import { useTranslation } from "@/lib/i18n/context";

interface AgePickerProps {
  /** Accessible name of the group. */
  label: string;
  value: number | null;
  /** Age proposed by the AI: dashed until it is picked. */
  suggested?: number;
  disabled?: boolean;
  /** Receives `null` when the current age is picked again: it clears it. */
  onPick: (age: number | null) => void;
  className?: string;
}

/** The age scale in one row; a stored or suggested value outside of it gets its own segment. */
export function AgePicker({ label, value, suggested, disabled, onPick, className = "" }: AgePickerProps) {
  const { t } = useTranslation();
  const extra = [value, suggested].filter((age): age is number => age != null);
  const ages = [...new Set([...AGE_SCALE, ...extra])].sort((a, b) => a - b);

  return (
    <div
      role="group"
      aria-label={label}
      className={`flex divide-x divide-border overflow-hidden rounded-md border border-input ${className}`}
    >
      {ages.map((age) => {
        const current = age === value;
        const proposed = age === suggested && !current;
        const name = ageLabel(age, t);
        const title = current ? t("ages.clear", { age: name }) : proposed ? t("ages.accept", { age: name }) : name;
        const look = current
          ? "bg-primary font-semibold text-primary-foreground"
          : proposed
            ? "bg-highlight-soft font-semibold text-highlight outline-dashed outline-1 -outline-offset-2 outline-highlight hover:bg-highlight hover:text-highlight-foreground"
            : "text-foreground hover:bg-accent/60";
        return (
          <button
            key={age}
            type="button"
            disabled={disabled}
            aria-pressed={current}
            aria-label={title}
            title={title}
            onClick={() => onPick(current ? null : age)}
            className={`min-w-0 flex-1 whitespace-nowrap px-1 py-1.5 text-center text-sm tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50 ${look}`}
          >
            {proposed && "✓ "}
            {age === 0 ? t("metadata.ageAll") : age}
          </button>
        );
      })}
    </div>
  );
}
