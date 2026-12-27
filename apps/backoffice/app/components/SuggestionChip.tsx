import type { ReactNode } from "react";

export const CHIP_CLASS = "rounded-[6px] px-2 py-0.5 text-[13px] disabled:opacity-50";

/** A value the AI proposes: dashed until the user accepts it with a click. */
export function SuggestionChip({
  disabled,
  title,
  onClick,
  children,
}: {
  disabled: boolean;
  title: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={title}
      title={title}
      onClick={onClick}
      className={`${CHIP_CLASS} bg-highlight-soft text-left text-highlight outline-dashed outline-1 -outline-offset-1 outline-highlight/60 transition-colors hover:bg-highlight hover:text-highlight-foreground`}
    >
      ✓ {children}
    </button>
  );
}
