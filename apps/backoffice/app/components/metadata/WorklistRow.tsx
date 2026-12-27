"use client";

import Image from "next/image";
import type { ReactNode } from "react";

import { Icon } from "@/app/components/ui";
import { useTranslation } from "@/lib/i18n/context";
import type { GapDef } from "@/lib/metadata/gaps";

interface WorklistRowProps {
  coverUrl: string | null;
  title: string;
  subtitle: string;
  missing: readonly GapDef[];
  expanded: boolean;
  onToggle: () => void;
  /** Main action of the row, next to the toggle. */
  action?: ReactNode;
  /** What the AI proposes, under the row while it is collapsed: the editor shows it otherwise. */
  suggestion?: ReactNode;
  /** Editor shown under the row while it is expanded. */
  children: ReactNode;
}

/** One series or book to complete: what it is, what it is missing, and its editor. */
export function WorklistRow({
  coverUrl,
  title,
  subtitle,
  missing,
  expanded,
  onToggle,
  action,
  suggestion,
  children,
}: WorklistRowProps) {
  const { t } = useTranslation();
  return (
    <li className="border-b border-border">
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          className="group grid min-w-0 flex-1 grid-cols-[40px_minmax(0,1fr)] items-center gap-x-4 gap-y-1.5 rounded-lg py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring lg:grid-cols-[40px_minmax(0,1fr)_minmax(0,1.25fr)]"
        >
          <span className="relative row-span-2 block h-[60px] w-10 overflow-hidden rounded-[5px] bg-muted lg:row-span-1">
            {coverUrl && <Image src={coverUrl} alt="" fill sizes="40px" className="object-cover" />}
          </span>
          <span className="min-w-0 self-end lg:self-center">
            <span className="block truncate font-semibold text-foreground transition-colors group-hover:text-primary">
              {title}
            </span>
            <span className="block truncate text-sm text-muted-foreground">{subtitle}</span>
          </span>
          <span className="flex min-w-0 flex-wrap items-center gap-1.5 self-start lg:self-center">
            {missing.length === 0 ? (
              <span className="text-sm text-muted-foreground">{t("metadata.complete")}</span>
            ) : (
              missing.map((gap) => (
                <span
                  key={gap.value}
                  className="whitespace-nowrap rounded-[6px] bg-warning-soft px-2 py-0.5 text-[13px] text-warning"
                >
                  {t(gap.fieldKey)}
                </span>
              ))
            )}
          </span>
        </button>
        {action}
        <Icon
          name={expanded ? "chevronUp" : "chevronDown"}
          size="sm"
          mono
          className="pointer-events-none hidden shrink-0 text-muted-foreground sm:block"
        />
      </div>
      {!expanded && suggestion}
      {expanded && <div className="pb-6 pt-1 sm:pl-14">{children}</div>}
    </li>
  );
}
