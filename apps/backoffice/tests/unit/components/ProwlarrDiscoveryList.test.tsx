import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProwlarrDiscoveryList } from "@/app/(app)/discovery/components/ProwlarrDiscoveryList";
import type { ProwlarrItem } from "@/app/(app)/discovery/components/SeriesAddModal";

const fetchMock = vi.fn();

const libraries = [{ id: "lib-1", name: "BD" }];

function ok(payload: unknown) {
  return { ok: true, status: 200, json: async () => payload };
}

function item(overrides: Partial<ProwlarrItem> = {}): ProwlarrItem {
  return {
    series_name: "Astérix",
    release_count: 1,
    best_seeders: 12,
    total_seeders: 12,
    categories: ["Books / Comics (7030)", "Books / Comics / BD (7030)"],
    indexers: ["IndexerA"],
    best_release_title: "Asterix T01 French PDF",
    best_download_url: "https://example.test/download",
    best_size: 50 * 1024 * 1024,
    best_publish_date: "2026-01-01T00:00:00Z",
    best_info_url: "https://example.test/info",
    best_indexer: "IndexerA",
    volumes_found: [1, 2],
    local_series_id: null,
    local_series_name: null,
    volumes_already_owned: [],
    ...overrides,
  };
}

function mockProwlarr(payload: unknown) {
  fetchMock.mockImplementation(async (url: string) => {
    if (String(url).startsWith("/api/discovery/prowlarr")) return ok(payload);
    return ok({});
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ProwlarrDiscoveryList responsive layout", () => {
  it("renders stacked mobile cards alongside the desktop table", async () => {
    mockProwlarr({
      items: [item()],
      all_indexers: ["IndexerA"],
    });

    const { container } = render(<ProwlarrDiscoveryList libraries={libraries} />);

    await waitFor(() => expect(screen.getAllByText("Asterix T01 French PDF").length).toBeGreaterThan(0));

    // Mobile: a card list (visible below md), not the squeezed 9-column table.
    const list = container.querySelector("ul.md\\:hidden");
    expect(list).not.toBeNull();
    expect(list).toHaveTextContent("Asterix T01 French PDF");
    expect(list).toHaveTextContent("IndexerA");
    expect(list).toHaveTextContent("12");
    expect(list).toHaveTextContent("50 MB");
    expect(list).toHaveTextContent("discovery.volumes");

    // Desktop: the table is hidden on mobile and scrolls horizontally.
    const tableWrapper = container.querySelector("div.hidden.md\\:block");
    expect(tableWrapper).not.toBeNull();
    const table = tableWrapper?.querySelector("table");
    expect(table).not.toBeNull();
    expect(table).toHaveClass("min-w-[860px]");
    expect(table).toHaveTextContent("Asterix T01 French PDF");
    expect(table).toHaveTextContent("1, 2");
  });

  it("shows local ownership info in the mobile card", async () => {
    mockProwlarr({
      items: [
        item({
          local_series_id: "series-1",
          local_series_name: "Astérix",
          volumes_already_owned: [1, 2],
        }),
      ],
      all_indexers: [],
    });

    const { container } = render(<ProwlarrDiscoveryList libraries={libraries} />);

    await waitFor(() => expect(screen.getAllByText("Asterix T01 French PDF").length).toBeGreaterThan(0));

    const list = container.querySelector("ul.md\\:hidden");
    expect(list).toHaveTextContent("Astérix");
    expect(list).toHaveTextContent("T1, T2 possédés");
  });
});
