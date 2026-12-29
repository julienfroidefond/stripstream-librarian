import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DiscoveryCard } from "@/app/(app)/discovery/components/DiscoveryCard";
import type { DiscoverySuggestion } from "@/app/(app)/discovery/page";

const SUGGESTION: DiscoverySuggestion = {
  provider: "senscritique",
  external_id: "sc-1",
  title: "Blacksad",
  authors: ["Díaz Canales", "Juanjo Guarnido"],
  description: "Un détective félin.\nUne enquête à New York.",
  genres: ["Polar", "Thriller"],
  cover_url: null,
  external_url: null,
  start_year: 2000,
  total_volumes: 7,
  status: "FINISHED",
  rating: 8.5,
};

const LIBRARIES = [{ id: "lib-1", name: "BD", tags: [] }];

let fetchMock: ReturnType<typeof vi.fn>;

function jsonResponse(data: unknown, ok = true): Response {
  return { ok, status: ok ? 200 : 500, json: async () => data } as unknown as Response;
}

beforeEach(() => {
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url === "/api/metadata/providers") return jsonResponse([]);
    if (url.startsWith("/api/series?")) return jsonResponse({ items: [] });
    if (url === "/api/metadata/search") return jsonResponse([]);
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderCard(suggestion: DiscoverySuggestion = SUGGESTION) {
  render(
    <DiscoveryCard
      suggestion={suggestion}
      libraries={LIBRARIES}
      onAdded={vi.fn()}
    />,
  );
}

function openDetails() {
  fireEvent.click(screen.getByRole("button", { name: /discovery\.viewDetails Blacksad/ }));
}

describe("DiscoveryCard details preview", () => {
  it("opens the full description when the cover is clicked", () => {
    renderCard();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    openDetails();

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/Un détective félin/)).toBeInTheDocument();
    expect(within(dialog).getByText("Díaz Canales, Juanjo Guarnido")).toBeInTheDocument();
    expect(within(dialog).getByText("Polar")).toBeInTheDocument();
    expect(within(dialog).getByText("Thriller")).toBeInTheDocument();
    expect(within(dialog).getByText("2000")).toBeInTheDocument();
    expect(within(dialog).getByText(/discovery\.volumes/)).toBeInTheDocument();
    expect(within(dialog).getByText("★ 8.5/10")).toBeInTheDocument();
  });

  it("defaults the rating badge to a ten-point scale for legacy cached entries", () => {
    renderCard();

    expect(screen.getByText("★ 8.5/10")).toBeInTheDocument();
  });

  it("scales the rating badge with the provider scale", () => {
    renderCard({
      ...SUGGESTION,
      provider: "bdtheque",
      rating: 4.54,
      rating_scale: 5,
    });

    expect(screen.getByText("★ 4.5/5")).toBeInTheDocument();
    openDetails();
    expect(within(screen.getByRole("dialog")).getByText("★ 4.5/5")).toBeInTheDocument();
  });

  it("shows a fallback when the series has no description", () => {
    renderCard({ ...SUGGESTION, description: null });

    openDetails();

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("discovery.noDescription")).toBeInTheDocument();
  });

  it("closes the preview when the Add button opens the add modal", async () => {
    renderCard();
    openDetails();

    const preview = screen.getByRole("dialog");
    fireEvent.click(within(preview).getByRole("button", { name: /discovery\.add/ }));

    const addButton = await screen.findByRole("button", { name: "discovery.addToLibrary" });
    expect(addButton).toBeInTheDocument();
    // The preview is gone: only the add modal remains, without the description.
    await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(1));
    expect(within(screen.getByRole("dialog")).queryByText(/Un détective félin/)).not.toBeInTheDocument();
  });
});
