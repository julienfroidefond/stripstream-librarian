"use client";

import { useState, useTransition } from "react";
import { Modal } from "./ui/Modal";
import { Button } from "./ui";

import { useTranslation } from "@/lib/i18n/context";

/** Highest recommended age the API accepts for a series (`series.min_age`). */
const MAX_AGE = 100;

export function UserAgeRestriction({
  userId,
  initialAgeLimit,
  action,
}: {
  userId: string;
  initialAgeLimit: number | null;
  action: (formData: FormData) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(initialAgeLimit?.toString() ?? "");
  const [pending, startTransition] = useTransition();
  const { t } = useTranslation();

  const trimmed = value.trim();
  const parsed = Number(trimmed);
  const invalid =
    trimmed !== "" &&
    (!Number.isInteger(parsed) || parsed < 0 || parsed > MAX_AGE);

  function save() {
    if (invalid) return;
    const fd = new FormData();
    fd.append("id", userId);
    fd.append("age_limit", trimmed);
    startTransition(async () => {
      await action(fd);
      setOpen(false);
    });
  }

  function openModal() {
    setValue(initialAgeLimit?.toString() ?? "");
    setOpen(true);
  }

  return (
    <>
      <Button type="button" variant="outline" size="xs" onClick={openModal}>
        <svg className="w-3.5 h-3.5 mr-1.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        {t("users.manageAge")}
      </Button>

      <Modal
        isOpen={open}
        onClose={() => !pending && setOpen(false)}
        title={t("users.ageRestriction")}
        maxWidth="sm"
      >
        <div className="p-5 space-y-4">
          <p className="text-sm text-muted-foreground">{t("users.ageLimitHelp")}</p>
          <label className="block">
            <span className="block mb-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              {t("users.ageLimit")}
            </span>
            <input
              type="number"
              min={0}
              max={MAX_AGE}
              step={1}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={t("users.ageLimitNone")}
              autoComplete="off"
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </label>
          {invalid && (
            <p className="text-xs text-destructive">
              {t("users.ageLimitInvalid")}
            </p>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-border/50">
            <span className="text-xs text-muted-foreground">
              {initialAgeLimit != null
                ? `≤ ${initialAgeLimit}`
                : t("users.ageLimitNone")}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" size="xs" onClick={() => setOpen(false)} disabled={pending}>
                {t("common.cancel")}
              </Button>
              <Button variant="default" size="xs" onClick={save} disabled={pending || invalid}>
                {pending ? t("settings.saving") : t("common.save")}
              </Button>
            </div>
          </div>
        </div>
      </Modal>
    </>
  );
}
