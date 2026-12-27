"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition, type FormEvent, type ReactNode } from "react";

import { Button, buttonClasses, toast } from "@/app/components/ui";
import { browserErrorMessage } from "@/lib/api/browser";
import { useTranslation } from "@/lib/i18n/context";
import type { GapDef } from "@/lib/metadata/gaps";

interface GapEditorProps {
  missing: readonly GapDef[];
  /** Nothing typed yet: there is nothing to save. */
  empty: boolean;
  onSave: () => Promise<unknown>;
  sheetHref: string;
  /** Explanation shown for the fields no form can fill. */
  providerOnlyNote: (fields: string) => string;
  /** Asks the AI for the empty fields; undefined when it cannot help with any of them. */
  onSuggest?: () => void;
  suggesting: boolean;
  /** Some of the values come from the AI and were not checked yet. */
  suggested: boolean;
  children: (pending: boolean) => ReactNode;
}

/** Form shell shared by series and books: only the empty fields, one save, then the page is read again. */
export function GapEditor({
  missing,
  empty,
  onSave,
  sheetHref,
  providerOnlyNote,
  onSuggest,
  suggesting,
  suggested,
  children,
}: GapEditorProps) {
  const { t, locale } = useTranslation();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const fillable = missing.some((gap) => gap.fillable);
  const providerOnly = missing.filter((gap) => !gap.fillable).map((gap) => t(gap.fieldKey));

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (empty || pending) return;
    startTransition(async () => {
      try {
        await onSave();
        toast(t("metadata.saved"));
        router.refresh();
      } catch (error) {
        toast(browserErrorMessage(error, t("editBook.saveError")), "error");
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {suggested && <p className="text-sm text-highlight">{t("metadata.aiPrefilled")}</p>}
      {fillable && <div className="grid gap-4 sm:grid-cols-2">{children(pending)}</div>}
      {providerOnly.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {providerOnlyNote(new Intl.ListFormat(locale, { type: "conjunction" }).format(providerOnly))}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {fillable && (
          <Button type="submit" size="sm" disabled={empty || pending}>
            {t("common.save")}
          </Button>
        )}
        {onSuggest && (
          <Button type="button" variant="outline" size="sm" disabled={suggesting || pending} onClick={onSuggest}>
            {suggesting ? t("genres.aiLoading") : t("genres.aiSuggest")}
          </Button>
        )}
        <Link href={sheetHref as any} className={buttonClasses({ variant: "ghost", size: "sm" })}>
          {t("metadata.openSheet")}
        </Link>
      </div>
    </form>
  );
}
