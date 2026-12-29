import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { invalidateAfter } from "@/lib/cache";
import { ThemeToggle } from "@/app/theme-toggle";
import { JobsIndicator } from "@/app/components/JobsIndicator";
import { DownloadsIndicator } from "@/app/components/DownloadsIndicator";
import { NavIcon, Toaster } from "@/app/components/ui";
import { NavLink } from "@/app/components/NavLink";
import { NavDropdown } from "@/app/components/NavDropdown";
import type { IconName } from "@/app/components/ui/Icon";
import { LogoutButton } from "@/app/components/LogoutButton";
import { MobileNav, type MobileNavEntry } from "@/app/components/MobileNav";
import { MotionReveal } from "@/app/components/MotionReveal";
import { RouteTransition } from "@/app/components/RouteTransition";
import { ScrollProgress } from "@/app/components/motion";
import { UserSwitcher } from "@/app/components/UserSwitcher";
import { fetchUsers, fetchMetadataFields } from "@/lib/api";
import { loadAcquisitionReadiness } from "@/lib/acquisition/readiness.server";
import { AcquisitionReadinessProvider } from "@/app/components/AcquisitionReadinessProvider";
import { MetadataFieldsProvider } from "@/app/components/MetadataFieldsProvider";
import { ACTIVE_USER_COOKIE, getActiveUser } from "@/lib/auth/activeUser";
import { getServerTranslations } from "@/lib/i18n/server";
import type { TranslationKey } from "@/lib/i18n/fr";
import type { NavHref } from "@/lib/ui/navigation";

type NavLinkItem = {
  href: NavHref;
  labelKey: TranslationKey;
  icon: IconName;
  color?: string;
};

type NavGroupItem = {
  labelKey: TranslationKey;
  icon: IconName;
  color?: string;
  children: NavLinkItem[];
};

type NavEntry = NavLinkItem | NavGroupItem;

const navEntries: NavEntry[] = [
  {
    labelKey: "nav.catalog",
    icon: "books",
    color: "text-success",
    children: [
      { href: "/series", labelKey: "nav.series", icon: "series", color: "text-warning" },
      { href: "/books", labelKey: "nav.books", icon: "books", color: "text-success" },
      { href: "/authors", labelKey: "nav.authors", icon: "authors", color: "text-highlight" },
      { href: "/reading-lists", labelKey: "nav.readingLists", icon: "bookmark", color: "text-primary" },
    ],
  },
  { href: "/progress", labelKey: "nav.progress", icon: "chart", color: "text-success" },
  {
    labelKey: "nav.data",
    icon: "database",
    color: "text-info",
    children: [
      { href: "/genres", labelKey: "nav.genres", icon: "tag", color: "text-info" },
      { href: "/ages", labelKey: "nav.ages", icon: "eye", color: "text-info" },
      { href: "/metadata", labelKey: "nav.metadata", icon: "document", color: "text-info" },
    ],
  },
  { href: "/libraries", labelKey: "nav.libraries", icon: "libraries", color: "text-primary" },
  { href: "/diagnostics", labelKey: "nav.diagnostics", icon: "performance", color: "text-info" },
  { href: "/discovery", labelKey: "nav.discovery", icon: "search", color: "text-highlight" },
];

export default async function AppLayout({ children }: { children: ReactNode }) {
  const { t } = await getServerTranslations();
  const { userId: activeUserId } = await getActiveUser();
  const [users, readiness, metadataFields] = await Promise.all([
    fetchUsers().catch(() => []),
    loadAcquisitionReadiness(),
    fetchMetadataFields().catch(() => null),
  ]);

  async function setActiveUserAction(formData: FormData) {
    "use server";
    const userId = formData.get("user_id") as string;
    const store = await cookies();
    if (userId) {
      store.set(ACTIVE_USER_COOKIE, userId, { path: "/", httpOnly: false, sameSite: "lax" });
    } else {
      store.delete(ACTIVE_USER_COOKIE);
    }
    invalidateAfter({ type: "activeUser.changed" });
  }

  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[60] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
      >
        {t("common.skipToContent")}
      </a>

      <header
        className="sticky top-0 z-50 w-full border-b border-border/40 bg-background/70 backdrop-blur-xl backdrop-saturate-150 supports-[backdrop-filter]:bg-background/60"
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        <div className="container mx-auto grid grid-cols-[auto_1fr_auto] h-12 items-center gap-2 px-4">
          {/* Logo */}
          <Link
            href="/"
            className="flex items-center gap-3 hover:opacity-80 transition-opacity duration-200 shrink-0"
          >
            <Image src="/logo-mark-light.png" alt="StripStream" width={32} height={32} className="dark:hidden" />
            <Image src="/logo-mark-dark.png" alt="StripStream" width={32} height={32} className="hidden dark:block" />
            <div className="flex items-baseline gap-2">
              <span className="text-lg font-bold tracking-tight text-foreground">StripStream</span>
              <span className="text-sm text-muted-foreground font-medium hidden xl:inline">
                {t("common.backoffice")}
              </span>
            </div>
          </Link>

          {/* Nav items — desktop only */}
          <nav className="hidden md:flex items-center justify-center gap-1">
            {navEntries.map((entry) =>
              "children" in entry ? (
                <NavDropdown
                  key={entry.labelKey}
                  label={t(entry.labelKey)}
                  icon={entry.icon}
                  color={entry.color}
                  items={entry.children.map((child) => ({
                    href: child.href,
                    label: t(child.labelKey),
                    icon: child.icon,
                    color: child.color,
                  }))}
                />
              ) : (
                <NavLink key={entry.href} href={entry.href} title={t(entry.labelKey)}>
                  <NavIcon
                    name={entry.icon}
                    className={`${entry.color ?? ""} transition-transform duration-200 ease-out group-hover:scale-110`}
                  />
                  <span className="ml-2 hidden xl:inline">{t(entry.labelKey)}</span>
                </NavLink>
              )
            )}
          </nav>

          {/* Actions */}
          <div className="flex items-center gap-1.5 justify-end">
            <div className="hidden md:block">
              <UserSwitcher
                users={users}
                activeUserId={activeUserId}
                setActiveUserAction={setActiveUserAction}
              />
            </div>
            {readiness.downloads && <DownloadsIndicator />}
            <JobsIndicator />
            <ThemeToggle />
            <div className="hidden md:flex items-center">
              <Link
                href="/settings"
                title={t("nav.settings")}
                className="h-9 w-9 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors duration-200"
              >
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </Link>
              <LogoutButton />
            </div>
            <MobileNav
              entries={[
                { href: "/", label: t("nav.dashboard"), icon: "dashboard" },
                ...navEntries.map((entry): MobileNavEntry =>
                  "children" in entry
                    ? {
                        label: t(entry.labelKey),
                        icon: entry.icon,
                        color: entry.color,
                        items: entry.children.map((child) => ({
                          href: child.href,
                          label: t(child.labelKey),
                          icon: child.icon,
                          color: child.color,
                        })),
                      }
                    : {
                        href: entry.href,
                        label: t(entry.labelKey),
                        icon: entry.icon,
                        color: entry.color,
                      }
                ),
                { href: "/settings", label: t("nav.settings"), icon: "settings" },
              ]}
              users={users}
              activeUserId={activeUserId}
              setActiveUserAction={setActiveUserAction}
            />
          </div>
        </div>

        {/* Fil de progression de lecture, posé sur le bord bas de l'en-tête. */}
        <ScrollProgress className="absolute inset-x-0 bottom-0 h-[2px] bg-gradient-to-r from-primary via-highlight to-warning" />
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="container mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-16 focus:outline-none"
        style={{
          paddingLeft: "max(1rem, env(safe-area-inset-left))",
          paddingRight: "max(1rem, env(safe-area-inset-right))",
          paddingBottom: "max(4rem, env(safe-area-inset-bottom))",
        }}
      >
        <AcquisitionReadinessProvider readiness={readiness}>
          <MetadataFieldsProvider catalog={metadataFields}>
            <RouteTransition>{children}</RouteTransition>
          </MetadataFieldsProvider>
        </AcquisitionReadinessProvider>
      </main>

      <Toaster />
      <MotionReveal />
    </>
  );
}

