"use client";

import { useState, useTransition } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Icon, NavIcon } from "./ui";
import type { IconName } from "./ui/Icon";
import { useTranslation } from "@/lib/i18n/context";
import { browserApi } from "@/lib/api/browser";
import { useIsMounted } from "@/lib/hooks/useIsMounted";
import type { NavHref } from "@/lib/ui/navigation";
import type { UserDto } from "@/lib/api";
import { DURATION, EASE_OUT, EASE_PROJECTION, springSnap } from "@/lib/ui/motion";

export type MobileNavLink = {
  href: NavHref;
  label: string;
  icon: IconName;
  color?: string;
};

export type MobileNavGroup = {
  label: string;
  icon: IconName;
  color?: string;
  items: MobileNavLink[];
};

export type MobileNavEntry = MobileNavLink | MobileNavGroup;

function isActivePath(pathname: string, href: string) {
  return pathname === href || (href !== "/" && pathname.startsWith(href));
}

const HamburgerIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
    <path d="M3 6h18M3 12h18M3 18h18" strokeLinecap="round" />
  </svg>
);

const XIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
    <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
  </svg>
);

export function MobileNav({ entries, users, activeUserId, setActiveUserAction }: {
  entries: MobileNavEntry[];
  users: UserDto[];
  activeUserId: string | null;
  setActiveUserAction: (formData: FormData) => Promise<void>;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const mounted = useIsMounted();
  const reduce = useReducedMotion();
  const [, startTransition] = useTransition();

  async function handleLogout() {
    try {
      await browserApi.auth.logout();
    } catch {
      // Best-effort: still leave the UI even if the server call fails.
    }
    router.push("/login");
    router.refresh();
  }

  function select(userId: string | null) {
    startTransition(async () => {
      const fd = new FormData();
      fd.append("user_id", userId ?? "");
      await setActiveUserAction(fd);
    });
  }

  function toggleDrawer() {
    if (!isOpen) setExpandedGroups({});
    setIsOpen((open) => !open);
  }

  function isGroupExpanded(entry: MobileNavGroup) {
    const override = expandedGroups[entry.label];
    if (override !== undefined) return override;
    return entry.items.some((item) => isActivePath(pathname, item.href));
  }

  function toggleGroup(entry: MobileNavGroup) {
    const expanded = isGroupExpanded(entry);
    setExpandedGroups((prev) => ({ ...prev, [entry.label]: !expanded }));
  }

  function renderLink(item: MobileNavLink, nested = false) {
    const active = isActivePath(pathname, item.href);
    return (
      <Link
        key={item.href}
        href={item.href}
        aria-current={active ? "page" : undefined}
        className={`flex items-center gap-3 rounded-lg transition-colors duration-200 active:scale-[0.98] ${
          nested ? "px-3 py-2.5 text-sm" : "px-3 py-3"
        } ${
          active
            ? "text-primary bg-primary/10 hover:bg-primary/15"
            : "text-muted-foreground hover:text-foreground hover:bg-accent"
        }`}
        onClick={() => setIsOpen(false)}
      >
        <NavIcon name={item.icon} className={item.color} />
        <span className="font-medium">{item.label}</span>
      </Link>
    );
  }

  function renderGroup(entry: MobileNavGroup, index: number) {
    const expanded = isGroupExpanded(entry);
    const panelId = `mobile-nav-group-${index}`;

    return (
      <div key={entry.label} className="flex flex-col">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => toggleGroup(entry)}
          className="flex items-center gap-3 px-3 py-3 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-colors duration-200 active:scale-[0.98]"
        >
          <NavIcon name={entry.icon} className={entry.color} />
          <span className="font-medium">{entry.label}</span>
          <Icon
            name="chevronDown"
            size="sm"
            className={`ml-auto opacity-60 transition-transform duration-200 ${expanded ? "rotate-180" : ""}`}
          />
        </button>
        {expanded && (
          <div id={panelId} className="mt-1 ml-4 flex flex-col gap-1 border-l border-border/40 pl-3">
            {entry.items.map((item) => renderLink(item, true))}
          </div>
        )}
      </div>
    );
  }

  const overlay = (
    <AnimatePresence>
      {/* Backdrop */}
      {isOpen && (
        <motion.div
          key="backdrop"
          className="fixed inset-0 z-[60] bg-background/80 backdrop-blur-sm md:hidden"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={reduce ? { duration: 0 } : { duration: DURATION.base, ease: EASE_OUT }}
          onClick={() => setIsOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Drawer */}
      {isOpen && (
        <motion.div
          key="drawer"
          className="
            fixed inset-y-0 left-0 z-[70] w-64
            bg-background/95 backdrop-blur-xl
            border-r border-border/60
            flex flex-col
            md:hidden
          "
          initial={{ x: "-100%" }}
          animate={{ x: 0 }}
          exit={{ x: "-100%" }}
          transition={reduce ? { duration: 0 } : springSnap}
        >
          <div className="h-16 border-b border-border/40 flex items-center px-4">
            <span className="text-sm font-semibold text-muted-foreground tracking-wide uppercase">{t("nav.navigation")}</span>
          </div>

          <nav className="flex flex-col gap-1 p-3 flex-1 overflow-y-auto overscroll-contain stagger-children">
            {entries.map((entry, index) =>
              "items" in entry ? renderGroup(entry, index) : renderLink(entry)
            )}

            <div className="border-t border-border/40 mt-2 pt-2 space-y-1">
              {users.length > 0 && (
                <>
                  <p className="px-3 pt-1 text-xs font-semibold text-muted-foreground uppercase tracking-wide">{t("users.title")}</p>
                  <button
                    onClick={() => { select(null); setIsOpen(false); }}
                    className={`w-full flex items-center gap-3 px-3 py-3 rounded-lg transition-colors duration-200 active:scale-[0.98] ${
                      !activeUserId ? "text-foreground bg-accent font-medium" : "text-muted-foreground hover:text-foreground hover:bg-accent"
                    }`}
                  >
                    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                        d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                    </svg>
                    <span>Admin</span>
                  </button>
                  {users.map((user) => (
                    <button
                      key={user.id}
                      onClick={() => { select(user.id); setIsOpen(false); }}
                      className={`w-full flex items-center gap-3 px-3 py-3 rounded-lg transition-colors duration-200 active:scale-[0.98] ${
                        activeUserId === user.id ? "text-foreground bg-accent font-medium" : "text-muted-foreground hover:text-foreground hover:bg-accent"
                      }`}
                    >
                      <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                          d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                      </svg>
                      <span className="truncate">{user.username}</span>
                    </button>
                  ))}
                </>
              )}
              <div className="border-t border-border/40 mt-2 pt-2">
                <button
                  onClick={() => { setIsOpen(false); handleLogout(); }}
                  className="w-full flex items-center gap-3 px-3 py-3 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-colors duration-200 active:scale-[0.98]"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                    <polyline points="16 17 21 12 16 7" />
                    <line x1="21" y1="12" x2="9" y2="12" />
                  </svg>
                  <span className="font-medium">{t("auth.logout")}</span>
                </button>
              </div>
            </div>
          </nav>
        </motion.div>
      )}
    </AnimatePresence>
  );

  return (
    <>
      {/* Hamburger button — reste dans le header */}
      <button
        className="md:hidden p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
        onClick={toggleDrawer}
        aria-label={isOpen ? t("nav.closeMenu") : t("nav.openMenu")}
        aria-expanded={isOpen}
      >
        <span className="relative flex h-5 w-5 items-center justify-center">
          <AnimatePresence initial={false}>
            <motion.span
              key={isOpen ? "close" : "open"}
              className="absolute inset-0 flex items-center justify-center"
              initial={{ opacity: 0, rotate: isOpen ? -90 : 90, scale: 0.6 }}
              animate={{ opacity: 1, rotate: 0, scale: 1 }}
              exit={{ opacity: 0, rotate: isOpen ? 90 : -90, scale: 0.6 }}
              transition={reduce ? { duration: 0 } : { duration: DURATION.fast, ease: EASE_PROJECTION }}
            >
              {isOpen ? <XIcon /> : <HamburgerIcon />}
            </motion.span>
          </AnimatePresence>
        </span>
      </button>

      {/* Backdrop + Drawer portés directement sur document.body,
          hors du header et de son backdrop-filter */}
      {mounted && createPortal(overlay, document.body)}
    </>
  );
}
