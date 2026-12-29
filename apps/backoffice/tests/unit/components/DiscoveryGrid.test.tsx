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

    for (const label of ["Nouveautés BD", "Nouveautés Manga", "Meilleures BD", "Meilleurs Manga", "AniList"]) {
      expect(screen.getByRole("button", { name: new RegExp(label) })).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: /SensCritique/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nouveautés BD" })).toHaveClass("bg-primary/15");

    expect(DISCOVERY_PROVIDERS.map((provider) => provider.id)).not.toContain("senscritique");
    expect(DISCOVERY_PROVIDERS.map((provider) => provider.id)).not.toContain("senscritique_bd");
    expect(resolveDiscoveryProvider("senscritique_bd")).toBe("sc_trending_bd");
    expect(resolveDiscoveryProvider("senscritique")).toBe("sc_trending_bd");
    expect(resolveDiscoveryProvider("sc_best_manga")).toBe("sc_best_manga");
  });
});
