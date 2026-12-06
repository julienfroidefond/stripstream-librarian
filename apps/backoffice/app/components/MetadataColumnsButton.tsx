"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { useTranslation } from "@/lib/i18n/context";
import {
  METADATA_COLUMNS_MAX_AGE,
  defaultVisibleColumns,
  metadataColumnCookie,
  metadataColumns,
  serializeVisibleColumns,
  type MetadataTableKind,
} from "@/lib/metadata/columns";
import { Button, Icon, Modal } from "./ui";

interface MetadataColumnsButtonProps {
  kind: MetadataTableKind;
  /** Currently visible keys, read server-side from the cookie. */
  visible: string[];
}

/**
 * Sélecteur de colonnes des tables de la page Métadonnées.
 *
 * La préférence vit dans un cookie propre à la table (`metadata_columns_series`
 * / `metadata_columns_books`) : le serveur la lit au rendu, la modale l'écrit
 * puis rafraîchit le Server Component. La modale est le seul point d'entrée :
 * sur mobile, la liste passe en une colonne et le panneau défile dans l'écran.
 */
export function MetadataColumnsButton({ kind, visible }: MetadataColumnsButtonProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>(visible);
  const columns = metadataColumns(kind);

  const open = () => {
    setDraft(visible);
    setIsOpen(true);
  };

  const toggle = (key: string) => {
    setDraft((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key]
    );
  };

  const apply = () => {
    const value = serializeVisibleColumns(kind, draft);
    document.cookie = `${metadataColumnCookie(kind)}=${value};path=/;max-age=${METADATA_COLUMNS_MAX_AGE};SameSite=Lax`;
    setIsOpen(false);
    startTransition(() => router.refresh());
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={open}
        disabled={isPending}
        aria-haspopup="dialog"
        className="gap-2"
      >
        <Icon name="grid" size="sm" />
        {t("metadata.columns.button")}
        <span className="rounded-full bg-muted px-1.5 text-[11px] tabular-nums text-muted-foreground">
          {visible.length}
        </span>
      </Button>

      <Modal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        title={t("metadata.columns.title")}
        maxWidth="lg"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(defaultVisibleColumns(kind))}>
                {t("metadata.columns.reset")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setDraft(columns.map((column) => column.key))}
              >
                {t("metadata.columns.selectAll")}
              </Button>
            </div>
            <Button type="button" size="sm" onClick={apply}>
              {t("metadata.columns.apply")}
            </Button>
          </div>
        }
      >
        <div className="p-5">
          <p className="mb-4 text-sm text-muted-foreground">{t("metadata.columns.description")}</p>
          <div className="grid gap-1 sm:grid-cols-2">
            {columns.map((column) => {
              const checked = draft.includes(column.key);
              return (
                <label
                  key={column.key}
                  className={`flex min-h-11 items-center gap-3 rounded-md px-2 text-sm ${
                    column.required ? "opacity-60" : "cursor-pointer hover:bg-accent/60"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={column.required}
                    aria-label={t(column.labelKey)}
                    onChange={() => toggle(column.key)}
                    className="h-4 w-4 shrink-0 accent-primary"
                  />
                  <span className="flex-1 text-foreground">{t(column.labelKey)}</span>
                  {column.required && (
                    <span className="text-xs text-muted-foreground">{t("metadata.columns.required")}</span>
                  )}
                </label>
              );
            })}
          </div>
        </div>
      </Modal>
    </>
  );
}
