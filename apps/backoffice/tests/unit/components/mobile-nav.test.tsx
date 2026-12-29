import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MobileNav, type MobileNavEntry } from "@/app/components/MobileNav";

const pathname = vi.hoisted(() => ({ current: "/" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => pathname.current,
}));

const entries: MobileNavEntry[] = [
  { href: "/", label: "Dashboard", icon: "dashboard" },
  {
    label: "Catalog",
    icon: "books",
    color: "text-success",
    items: [
      { href: "/series", label: "Series", icon: "series", color: "text-warning" },
      { href: "/books", label: "Books", icon: "books", color: "text-success" },
    ],
  },
  { href: "/progress", label: "Progress", icon: "chart", color: "text-success" },
  {
    label: "Data",
    icon: "database",
    color: "text-info",
    items: [{ href: "/genres", label: "Genres", icon: "tag", color: "text-info" }],
  },
  { href: "/settings", label: "Settings", icon: "settings" },
];

function renderNav() {
  render(
    <MobileNav
      entries={entries}
      users={[]}
      activeUserId={null}
      setActiveUserAction={vi.fn(async () => {})}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: "nav.openMenu" }));
  return screen.getByRole("navigation");
}

describe("MobileNav", () => {
  beforeEach(() => {
    pathname.current = "/";
  });

  it("groups children under collapsible top-level sections", () => {
    const nav = renderNav();

    const catalog = screen.getByRole("button", { name: "Catalog" });
    const data = screen.getByRole("button", { name: "Data" });

    expect(catalog).toHaveAttribute("aria-expanded", "false");
    expect(data).toHaveAttribute("aria-expanded", "false");
    expect(nav).toHaveTextContent("Progress");
    expect(screen.queryByRole("link", { name: "Series" })).not.toBeInTheDocument();

    fireEvent.click(catalog);

    expect(catalog).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Series" })).toHaveAttribute("href", "/series");
    expect(screen.getByRole("link", { name: "Books" })).toHaveAttribute("href", "/books");
    expect(data).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(catalog);

    expect(catalog).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "Series" })).not.toBeInTheDocument();
  });

  it("auto-expands the group containing the active route", () => {
    pathname.current = "/genres";

    renderNav();

    const data = screen.getByRole("button", { name: "Data" });
    expect(data).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Genres" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Catalog" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );

    fireEvent.click(data);

    expect(data).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "Genres" })).not.toBeInTheDocument();
  });

  it("closes the drawer when navigating", () => {
    renderNav();

    fireEvent.click(screen.getByRole("button", { name: "Catalog" }));
    fireEvent.click(screen.getByRole("link", { name: "Books" }));

    expect(screen.getByRole("button", { name: "nav.openMenu" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
  });
});
