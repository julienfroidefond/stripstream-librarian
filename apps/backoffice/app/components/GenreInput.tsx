"use client";

import { useId, useState, type KeyboardEvent } from "react";

import { genreOptions } from "@/lib/genres/browse";
import { useTranslation } from "@/lib/i18n/context";

interface GenreInputProps {
  /** Known genres, offered while typing. */
  genres: readonly string[];
  /** Genres already set, left out of the options. */
  exclude?: readonly string[];
  value: string;
  onChange: (value: string) => void;
  onPick: (genre: string) => void;
  onCancel?: () => void;
  label: string;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Side the options open on; `top` for a bar stuck to the bottom of the screen. */
  placement?: "bottom" | "top";
  className?: string;
}

/**
 * Genre field with completion. Enter picks the highlighted option (an existing
 * genre first), so a half-typed name never creates a duplicate by accident.
 */
export function GenreInput({
  genres,
  exclude,
  value,
  onChange,
  onPick,
  onCancel,
  label,
  disabled,
  autoFocus,
  placement = "bottom",
  className = "",
}: GenreInputProps) {
  const { t } = useTranslation();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const options = genreOptions(genres, value, exclude);
  const expanded = open && options.length > 0;

  const pick = (genre: string) => {
    setActive(0);
    onPick(genre);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (options.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((active + step + options.length) % options.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      // An empty field picks nothing: Enter must not add the first genre by surprise.
      const option = options[active] ?? options[0];
      if (option && (value.trim() || active > 0)) pick(option.name);
    } else if (event.key === "Escape") {
      if (onCancel) onCancel();
      else setOpen(false);
    }
  };

  return (
    <div className={`relative ${className}`}>
      <input
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded ? `${listId}-${active}` : undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        disabled={disabled}
        placeholder={label}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={handleKeyDown}
        className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      />
      {expanded && (
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          className={`absolute left-0 z-30 max-h-64 w-full min-w-48 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg ${
            placement === "top" ? "bottom-full mb-1" : "top-full mt-1"
          }`}
        >
          {options.map((option, index) => (
            <li
              key={option.name}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              // `mousedown` is cancelled so the click lands before the field loses focus.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(option.name)}
              onMouseEnter={() => setActive(index)}
              className={`cursor-pointer truncate rounded-md px-2.5 py-1.5 text-sm text-popover-foreground ${
                index === active ? "bg-accent" : ""
              }`}
            >
              {option.isNew ? t("genres.create", { name: option.name }) : option.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
