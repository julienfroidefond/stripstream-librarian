"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { Icon } from "@/app/components/ui";
import type { UserReadingOverviewDto, UserReadingYearDto } from "@/lib/api";
import { browserApi } from "@/lib/api/browser";
import { useIsMounted } from "@/lib/hooks/useIsMounted";
import { useTranslation } from "@/lib/i18n/context";
import { isReadingYear, yearOptions } from "@/lib/progress/year";
import { DURATION, EASE_OUT, EASE_PROJECTION, PERSPECTIVE } from "@/lib/ui/motion";
import {
  EmptyYear,
  ErrorState,
  RecapSkeleton,
  SLIDE_IDS,
  YearSlide,
  type SlideId,
} from "./MyYearSlides";

interface MyYearProps {
  user: UserReadingOverviewDto;
  /** Server date (`YYYY-MM-DD`, UTC): fixes the current year between SSR and hydration. */
  today: string;
  /** SSR-prefetched recap of the current UTC year for this reader (`null` when prefetch failed). */
  initialYear?: UserReadingYearDto | null;
}

type SlideDirection = 1 | -1;

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "textarea:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "[contenteditable='true']",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function YearPicker({
  years,
  selectedYear,
  disabled,
  onSelect,
}: {
  years: number[];
  selectedYear: number;
  disabled: boolean;
  onSelect: (year: number) => void;
}) {
  const { t } = useTranslation();
  const reduce = useReducedMotion();
  if (years.length <= 1) return null;

  return (
    <div
      role="group"
      aria-label={t("settings.readingOverview.myYearYearLabel")}
      className="relative flex flex-wrap items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] p-1 backdrop-blur-sm"
    >
      {years.map((year) => {
        const active = year === selectedYear;
        return (
          <button
            key={year}
            type="button"
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onSelect(year)}
            className={`relative isolate rounded-full px-3 py-1.5 text-sm font-semibold tabular-nums transition-colors duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 disabled:cursor-wait ${
              active ? "text-slate-950" : "text-white/70 hover:text-white"
            }`}
          >
            {active &&
              (reduce ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-0 -z-10 rounded-full bg-gradient-to-r from-cyan-200 to-amber-100"
                />
              ) : (
                <motion.span
                  layoutId="my-year-active-year"
                  aria-hidden="true"
                  className="absolute inset-0 -z-10 rounded-full bg-gradient-to-r from-cyan-200 to-amber-100 shadow-[0_0_24px_rgba(103,232,249,0.35)]"
                  transition={{ duration: 0.4, ease: EASE_PROJECTION }}
                />
              ))}
            {year}
          </button>
        );
      })}
    </div>
  );
}

/**
 * « Mon année » — the yearly reading recap of one reader, opened as a fullscreen
 * animated presentation.
 *
 * The page prefetches the current UTC year on the server; the recap is only
 * shown when the reader opens the presentation. Picking another year (or a
 * failed prefetch) loads it through the browser API proxy. A stale response is
 * ignored when the reader picks years faster than the network.
 */
export function MyYear({ user, today, initialYear = null }: MyYearProps) {
  const { t } = useTranslation();
  const currentYear = Number(today.slice(0, 4)) || new Date().getUTCFullYear();
  const reduce = useReducedMotion();
  const mounted = useIsMounted();

  const [open, setOpen] = useState(false);
  const [recap, setRecap] = useState<UserReadingYearDto | null>(initialYear);
  const [requestedYear, setRequestedYear] = useState<number>(initialYear?.year ?? currentYear);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [slideIndex, setSlideIndex] = useState(0);
  const [direction, setDirection] = useState<SlideDirection>(1);
  const requestId = useRef(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const load = useCallback(
    async (year: number) => {
      const id = ++requestId.current;
      setRequestedYear(year);
      setLoading(true);
      setFailed(false);
      setSlideIndex(0);
      setDirection(1);
      try {
        const data = await browserApi.stats.readingOverviewYear(user.user_id, year);
        if (id !== requestId.current) return;
        if (!isReadingYear(data)) throw new Error("invalid reading year payload");
        setRecap(data);
        setRequestedYear(data.year);
      } catch {
        if (id !== requestId.current) return;
        setFailed(true);
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [user.user_id],
  );

  useEffect(() => {
    return () => {
      // Invalidate any in-flight response when the reader (or page) unmounts.
      requestId.current += 1;
    };
  }, []);

  const displayYear = loading || failed ? requestedYear : (recap?.year ?? requestedYear);
  const years = yearOptions(recap?.available_years ?? [], currentYear, displayYear);

  const hasRecap = recap != null && !loading && !failed;
  const isEmpty = hasRecap && recap.books_read === 0;
  const canNavigate = hasRecap && !isEmpty;
  const slideCount = canNavigate ? SLIDE_IDS.length : 0;
  const safeSlideIndex = canNavigate ? Math.min(slideIndex, slideCount - 1) : 0;
  const activeSlide: SlideId = SLIDE_IDS[safeSlideIndex] ?? "intro";
  const isLastSlide = canNavigate && safeSlideIndex === slideCount - 1;

  const close = useCallback(() => setOpen(false), []);

  const openPresentation = () => {
    setOpen(true);
    setSlideIndex(0);
    setDirection(1);
    if (!loading && (recap == null || failed)) void load(requestedYear);
  };

  const goToSlide = useCallback(
    (index: number) => {
      if (!canNavigate) return;
      const next = Math.max(0, Math.min(index, slideCount - 1));
      if (next === safeSlideIndex) return;
      setDirection(next > safeSlideIndex ? 1 : -1);
      setSlideIndex(next);
    },
    [canNavigate, safeSlideIndex, slideCount],
  );

  const goNext = useCallback(() => {
    if (!canNavigate) return;
    if (isLastSlide) {
      close();
      return;
    }
    goToSlide(safeSlideIndex + 1);
  }, [canNavigate, close, goToSlide, isLastSlide, safeSlideIndex]);

  const goPrevious = useCallback(() => {
    if (!canNavigate) return;
    goToSlide(safeSlideIndex - 1);
  }, [canNavigate, goToSlide, safeSlideIndex]);

  // Lock the page scroll, focus the presentation and restore the trigger on close.
  useEffect(() => {
    if (!open) return;
    const previousFocus =
      triggerRef.current ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, [open]);

  // Keyboard navigation: Escape closes, arrows move between slides, Tab stays trapped.
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key === "ArrowRight" || event.key === "PageDown") {
        if (!canNavigate) return;
        event.preventDefault();
        goNext();
        return;
      }
      if (event.key === "ArrowLeft" || event.key === "PageUp") {
        if (!canNavigate) return;
        event.preventDefault();
        goPrevious();
        return;
      }
      if (event.key === "Home" && canNavigate) {
        event.preventDefault();
        goToSlide(0);
        return;
      }
      if (event.key === "End" && canNavigate) {
        event.preventDefault();
        goToSlide(SLIDE_IDS.length - 1);
        return;
      }
      if (event.key !== "Tab") return;

      const panel = panelRef.current;
      if (!panel) return;
      const elements = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      if (elements.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = elements[0];
      const last = elements[elements.length - 1];
      const active = document.activeElement;
      const outside = !panel.contains(active);

      if (event.shiftKey && (active === first || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, close, canNavigate, goNext, goPrevious, goToSlide]);

  const slideVariants = {
    enter: (dir: SlideDirection) =>
      reduce
        ? { opacity: 0 }
        : {
            opacity: 0,
            x: dir > 0 ? 140 : -140,
            scale: 0.94,
            rotateY: dir > 0 ? -10 : 10,
            filter: "blur(12px)",
            transition: { duration: DURATION.base, ease: EASE_PROJECTION },
          },
    center: {
      opacity: 1,
      x: 0,
      scale: 1,
      rotateY: 0,
      filter: "blur(0px)",
      transition: reduce ? { duration: 0 } : { duration: DURATION.fast, ease: EASE_OUT },
    },
    exit: (dir: SlideDirection) =>
      reduce
        ? { opacity: 0, transition: { duration: 0 } }
        : {
            opacity: 0,
            x: dir > 0 ? -140 : 140,
            scale: 1.04,
            rotateY: dir > 0 ? 10 : -10,
            filter: "blur(12px)",
            transition: { duration: DURATION.fast, ease: EASE_OUT },
          },
  };

  let screenKey: string;
  let screen: ReactNode;
  if (loading) {
    screenKey = `loading-${requestedYear}`;
    screen = <RecapSkeleton />;
  } else if (failed) {
    screenKey = `error-${requestedYear}`;
    screen = <ErrorState onRetry={() => void load(requestedYear)} />;
  } else if (!recap) {
    screenKey = `loading-${requestedYear}`;
    screen = <RecapSkeleton />;
  } else if (isEmpty) {
    screenKey = `empty-${recap.year}`;
    screen = <EmptyYear recap={recap} />;
  } else {
    screenKey = `${recap.year}-${activeSlide}`;
    screen = <YearSlide slide={activeSlide} recap={recap} user={user} />;
  }

  const overlay = (
    <AnimatePresence>
      {open && (
        <motion.div
          key="my-year-presentation"
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label={t("settings.readingOverview.myYearDialogLabel", { year: displayYear })}
          tabIndex={-1}
          data-testid="my-year-presentation"
          initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 1.04 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 1.03 }}
          transition={reduce ? { duration: 0 } : { duration: DURATION.base, ease: EASE_PROJECTION }}
          className="my-year my-year-grain fixed inset-0 z-[100] isolate overflow-hidden text-white outline-none"
        >
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <span className="my-year-aurora my-year-aurora-1" />
            <span className="my-year-aurora my-year-aurora-2" />
            <span className="my-year-aurora my-year-aurora-3" />
            <span className="absolute inset-0 bg-[radial-gradient(120%_90%_at_50%_0%,transparent_40%,rgba(2,6,14,0.55)_100%)]" />
          </div>

          <div className="relative z-10 flex h-full flex-col">
            <header className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-8 sm:py-5">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-cyan-300 shadow-[0_0_12px_rgba(103,232,249,0.9)]"
                />
                <span className="text-2xs font-bold uppercase tracking-[0.3em] text-cyan-200/85">
                  {t("settings.readingOverview.myYear")}
                </span>
                <span className="ml-1 hidden text-sm font-bold tabular-nums text-white/70 sm:inline">
                  {displayYear}
                </span>
              </div>
              <div className="ml-auto flex items-center gap-2">
                <YearPicker
                  years={years}
                  selectedYear={displayYear}
                  disabled={loading}
                  onSelect={(year) => {
                    if (year === recap?.year && !failed && !loading) return;
                    void load(year);
                  }}
                />
                <button
                  type="button"
                  onClick={close}
                  aria-label={t("settings.readingOverview.myYearClose")}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-white/75 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
                >
                  <Icon name="x" size="sm" />
                </button>
              </div>
            </header>

            <div
              data-testid="my-year-stage"
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-2 sm:px-8"
            >
              <AnimatePresence mode="wait" custom={direction} initial={false}>
                <motion.div
                  key={screenKey}
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="mx-auto flex min-h-full w-full max-w-6xl flex-col justify-center py-3"
                  style={{ transformPerspective: PERSPECTIVE }}
                >
                  {screen}
                </motion.div>
              </AnimatePresence>
            </div>

            <footer className="flex min-h-[4.5rem] items-center justify-between gap-3 px-4 py-4 sm:px-8 sm:py-5">
              {canNavigate ? (
                <>
                  <button
                    type="button"
                    disabled={safeSlideIndex === 0}
                    onClick={goPrevious}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3 py-2 text-sm font-semibold text-white/80 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 disabled:cursor-not-allowed disabled:opacity-35 sm:px-4"
                  >
                    <Icon name="chevronLeft" size="sm" />
                    {t("settings.readingOverview.myYearPrevious")}
                  </button>

                  <div
                    role="group"
                    aria-label={t("settings.readingOverview.myYearSlideOf", {
                      index: safeSlideIndex + 1,
                      total: slideCount,
                    })}
                    className="flex items-center gap-2"
                  >
                    {SLIDE_IDS.map((slideId, index) => (
                      <button
                        key={slideId}
                        type="button"
                        onClick={() => goToSlide(index)}
                        aria-label={t("settings.readingOverview.myYearGoToSlide", { index: index + 1 })}
                        aria-current={index === safeSlideIndex ? "step" : undefined}
                        className={`h-2 rounded-full transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${
                          index === safeSlideIndex
                            ? "w-7 bg-gradient-to-r from-cyan-200 to-amber-100 shadow-[0_0_16px_rgba(103,232,249,0.45)]"
                            : "w-2 bg-white/25 hover:bg-white/45"
                        }`}
                      />
                    ))}
                    <span className="ml-1.5 hidden text-2xs font-medium tabular-nums text-white/45 sm:inline">
                      {safeSlideIndex + 1} / {slideCount}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={goNext}
                    className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-cyan-200 to-amber-100 px-3 py-2 text-sm font-bold text-slate-950 shadow-[0_0_24px_rgba(103,232,249,0.28)] transition-transform hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 sm:px-4"
                  >
                    {isLastSlide
                      ? t("settings.readingOverview.myYearFinish")
                      : t("settings.readingOverview.myYearNext")}
                    <Icon name={isLastSlide ? "check" : "chevronRight"} size="sm" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={close}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-4 py-2 text-sm font-semibold text-white/80 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
                >
                  {t("settings.readingOverview.myYearClose")}
                </button>
              )}
            </footer>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={openPresentation}
        aria-haspopup="dialog"
        data-testid="my-year-trigger"
        className="my-year my-year-grain group relative isolate block w-full overflow-hidden rounded-3xl border border-white/10 p-5 text-left text-white shadow-[0_30px_70px_-32px_rgba(2,8,20,0.75)] outline-none transition-[transform,box-shadow] duration-500 ease-projection hover:-translate-y-0.5 hover:shadow-[0_36px_80px_-32px_rgba(2,8,20,0.9)] focus-visible:ring-2 focus-visible:ring-cyan-300 sm:p-7"
      >
        <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <span className="my-year-aurora my-year-aurora-1" />
          <span className="my-year-aurora my-year-aurora-2" />
          <span className="my-year-aurora my-year-aurora-3" />
          <span className="absolute inset-0 bg-[radial-gradient(120%_90%_at_50%_0%,transparent_40%,rgba(2,6,14,0.55)_100%)]" />
        </span>

        <span className="relative z-10 flex flex-wrap items-center justify-between gap-5">
          <span className="min-w-0">
            <span className="flex items-center gap-2 text-2xs font-bold uppercase tracking-[0.3em] text-cyan-200/85">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-cyan-300 shadow-[0_0_12px_rgba(103,232,249,0.9)]"
              />
              {t("settings.readingOverview.myYear")}
            </span>
            <span className="mt-1.5 block bg-gradient-to-br from-white via-cyan-50 to-amber-200 bg-clip-text text-4xl font-black leading-none tracking-tight text-transparent tabular-nums sm:text-5xl">
              {recap?.year ?? currentYear}
            </span>
            <span className="mt-2.5 block max-w-xl text-sm text-white/60">
              {t("settings.readingOverview.myYearOpenHint")}
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-2 rounded-full bg-gradient-to-r from-cyan-200 to-amber-100 px-4 py-2.5 text-sm font-bold text-slate-950 shadow-[0_0_30px_rgba(103,232,249,0.3)] transition-transform duration-300 group-hover:scale-[1.03]">
            <Icon name="play" size="sm" />
            {t("settings.readingOverview.myYearOpen")}
          </span>
        </span>
      </button>

      {mounted && createPortal(overlay, document.body)}
    </>
  );
}
