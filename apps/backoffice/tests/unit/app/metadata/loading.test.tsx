import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n/server", () => ({
  getServerTranslations: async () => ({ t: (key: string) => key, locale: "en", setLocale: vi.fn() }),
}));

import MetadataLoading from "@/app/(app)/metadata/loading";

function shimmers(element: HTMLElement): number {
  return element.querySelectorAll(".skeleton-shimmer").length;
}

describe("MetadataLoading", () => {
  it("announces loading and mirrors the metadata page layout", async () => {
    const { container } = render(await MetadataLoading());

    expect(screen.getByText("common.loading")).toBeInTheDocument();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();

    // Series / books tabs, then one entry per view.
    expect(screen.getByTestId("loading-tabs").children).toHaveLength(2);
    expect(screen.getByTestId("loading-views").children).toHaveLength(10);

    // Search and library on one row, then cover, name and action per series.
    expect(shimmers(screen.getByTestId("loading-filters"))).toBe(2);
    expect(shimmers(screen.getByTestId("loading-rows"))).toBe(8 * 3);
  });
});
