"use client";

import { useId, type KeyboardEvent, type ReactNode } from "react";

import { GenreInput } from "@/app/components/GenreInput";
import { TagInput } from "@/app/components/ui";
import { AGE_SCALE } from "@/lib/ages/browse";
import { useTranslation } from "@/lib/i18n/context";
import { EMPTY_TAGS, draftTags, type TagDraft } from "@/lib/metadata/fill";

export const TEXT_FIELD_CLASS =
  "w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

/** Labelled group; plain inputs go in a `<label>`, composite ones name themselves. */
export function Field({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={`min-w-0 space-y-1.5 ${wide ? "sm:col-span-2" : ""}`}>
      <span className="block text-sm text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

export function TextField({
  label,
  value,
  onChange,
  disabled,
  placeholder,
  multiline,
  numeric,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  multiline?: boolean;
  numeric?: boolean;
}) {
  const shared = {
    "aria-label": label,
    value,
    disabled,
    placeholder,
    className: TEXT_FIELD_CLASS,
  };
  return (
    <Field label={label} wide={multiline}>
      {multiline ? (
        <textarea {...shared} rows={3} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input
          {...shared}
          type="text"
          inputMode={numeric ? "numeric" : undefined}
          onChange={(event) => onChange(numeric ? event.target.value.replace(/\D/g, "") : event.target.value)}
        />
      )}
    </Field>
  );
}

export function TagsField({
  label,
  draft,
  onChange,
  disabled,
}: {
  label: string;
  draft: TagDraft;
  onChange: (draft: TagDraft) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const add = () => onChange({ values: draftTags(draft), input: "" });
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    add();
  };
  return (
    <Field label={label}>
      <TagInput
        inputLabel={label}
        values={[...draft.values]}
        input={draft.input}
        onInputChange={(input) => onChange({ ...draft, input })}
        onAdd={add}
        onRemove={(index) => onChange({ ...draft, values: draft.values.filter((_, i) => i !== index) })}
        removeLabel={(name) => t("genres.remove", { name })}
        placeholder={t("metadata.namePlaceholder")}
        onKeyDown={handleKeyDown}
        disabled={disabled}
      />
    </Field>
  );
}

export function GenresField({
  label,
  genres,
  draft,
  onChange,
  disabled,
}: {
  label: string;
  /** Known genres, offered while typing. */
  genres: readonly string[];
  draft: TagDraft;
  onChange: (draft: TagDraft) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Field label={label}>
      {draft.values.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {draft.values.map((genre) => (
            <button
              key={genre}
              type="button"
              disabled={disabled}
              aria-label={t("genres.remove", { name: genre })}
              onClick={() => onChange({ ...draft, values: draft.values.filter((g) => g !== genre) })}
              className="rounded-[6px] bg-muted px-2 py-0.5 text-[13px] text-foreground hover:text-destructive"
            >
              {genre} ×
            </button>
          ))}
        </div>
      )}
      <GenreInput
        genres={genres}
        exclude={draft.values}
        value={draft.input}
        onChange={(input) => onChange({ ...draft, input })}
        onPick={(genre) => onChange({ values: [...draft.values, genre], input: EMPTY_TAGS.input })}
        label={t("genres.add")}
        disabled={disabled}
      />
    </Field>
  );
}

export function SelectField({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <Field label={label}>
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className={TEXT_FIELD_CLASS}
      >
        <option value="">—</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Another value than the scale is set from the series page. */
export function AgeField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: number | null;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const name = useId();
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-1.5 text-sm text-muted-foreground">{label}</legend>
      <div className="flex divide-x divide-border overflow-hidden rounded-md border border-input">
        {AGE_SCALE.map((age) => (
          <label
            key={age}
            className="flex-1 cursor-pointer py-2 text-center text-sm text-foreground transition-colors hover:bg-accent/60 has-[:checked]:bg-primary has-[:checked]:font-semibold has-[:checked]:text-primary-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-ring"
          >
            <input
              type="radio"
              name={name}
              checked={value === age}
              onChange={() => onChange(age)}
              className="sr-only"
            />
            {age === 0 ? t("metadata.ageAll") : age}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
