import { test, expect } from "@playwright/test";

import { escapeRegExp, uniqueName, waitForHydration } from "../helpers";
import { createMetadataSeries, removeMetadataSeries } from "../support/metadata";

test.describe("auteurs", () => {
  test("liste, recherche et fiche auteur", async ({ page }) => {
    const author = uniqueName("E2E Author");
    const series = await createMetadataSeries({ authors: [author] });

    try {
      await page.goto(`/authors?q=${encodeURIComponent(author)}`);

      await expect(page.locator("main h1")).toContainText("Authors");
      await expect(page.getByPlaceholder("Search by author name...")).toBeVisible();

      const authorLink = page.getByRole("link", { name: new RegExp(escapeRegExp(author)) });
      await expect(authorLink).toBeVisible();
      await authorLink.click();
      await page.waitForURL(/\/authors\/[^/]+$/);

      await expect(page.locator("main h1")).toHaveText(author);
      await expect(page.getByText("0 books", { exact: true }).first()).toBeVisible();

      const seriesLink = page.getByRole("link", {
        name: new RegExp(escapeRegExp(series.name)),
      });
      await expect(seriesLink).toBeVisible();
    } finally {
      await removeMetadataSeries(series);
    }
  });

  test("une recherche sans résultat affiche l'état vide", async ({ page }) => {
    await page.goto("/authors?q=zzz-e2e-no-match-42");

    await expect(page.getByText("No authors found matching your filters")).toBeVisible();
  });
});

test.describe("genres", () => {
  test("ouvre sur les séries sans genre, avec la liste des genres", async ({ page }) => {
    await page.goto("/genres");

    await expect(page.locator("main h1")).toHaveText("Genres");
    await expect(page.locator("main h2")).toContainText("No genre");
    const views = page.getByRole("navigation", { name: "Genres" });
    await expect(views.getByRole("button", { name: /^No genre/ })).toHaveAttribute("aria-pressed", "true");
    await expect(views.getByRole("button", { name: /^All series/ })).toBeVisible();
    await expect(views.getByPlaceholder("Find a genre")).toBeVisible();
  });

  test("la recherche de séries ignore la casse et les accents", async ({ page }) => {
    const token = uniqueName("E2E genre");
    const series = await createMetadataSeries({ name: `Étoile ${token}` });

    try {
      await page.goto("/genres");
      await waitForHydration(page, "main input[type=search]");
      await page.getByPlaceholder("Search a series…").fill(`etoile ${token.toLowerCase()}`);
      await expect(page.getByRole("link", { name: series.name, exact: true })).toBeVisible();
      await expect(page.locator("main h2")).toContainText("1 series");
    } finally {
      await removeMetadataSeries(series);
    }
  });
});
