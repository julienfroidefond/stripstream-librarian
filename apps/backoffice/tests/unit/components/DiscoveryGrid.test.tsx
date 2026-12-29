import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DiscoveryGrid } from "@/app/(app)/discovery/components/DiscoveryGrid";
import {
  DISCOVERY_PROVIDERS,
  resolveDiscoveryProvider,
} from "@/lib/discovery/providers";

describe("DiscoveryGrid providers", () => {
  it("removes the standalone SensCritique top lists and falls back to trending BD", () => {
    render(
      <DiscoveryGrid
        initialSuggestions={[]}
        libraries={[]}
        provider="senscritique_bd"
        prowlarrConfigured={false}
      />,
    );

    for (const label of [
      "Nouveautés BD",
      "Nouveautés Manga",
      "Meilleures BD",
      "Meilleurs Manga",
      "BDPhile — Mieux notés",
      "BDPhile — Populaires",
      "BDPhile — Buzz",
      "BDTheque — Immanquables",
      "BDTheque — Immanquables BD",
      "BDTheque — Immanquables Mangas",
      "BDTheque — Immanquables Comics",
    ]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: /AniList/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /SensCritique/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nouveautés BD" })).toHaveClass("bg-primary/15");

    expect(DISCOVERY_PROVIDERS.map((provider) => provider.id)).not.toContain("senscritique");
    expect(DISCOVERY_PROVIDERS.map((provider) => provider.id)).not.toContain("senscritique_bd");
    for (const id of [
      "bdphile_best_albums",
      "bdphile_popular_albums",
      "bdphile_buzz",
      "bdtheque_immanquables",
      "bdtheque_immanquables_bd",
      "bdtheque_immanquables_manga",
      "bdtheque_immanquables_comics",
    ]) {
      expect(resolveDiscoveryProvider(id)).toBe(id);
      expect(DISCOVERY_PROVIDERS.find((provider) => provider.id === id)?.hasPeriod).toBe(false);
    }
    expect(resolveDiscoveryProvider("senscritique_bd")).toBe("sc_trending_bd");
    expect(resolveDiscoveryProvider("senscritique")).toBe("sc_trending_bd");
    expect(resolveDiscoveryProvider("sc_best_manga")).toBe("sc_best_manga");
  });
});
