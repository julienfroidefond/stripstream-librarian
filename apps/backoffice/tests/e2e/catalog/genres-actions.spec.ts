import { test, expect, type Page } from "@playwright/test";

import { escapeRegExp, uniqueName, waitForHydration } from "../helpers";
import { getSeriesMetadata } from "../support/api";
import {
  createMetadataSeries,
  METADATA_LIBRARY_NAME,
  removeMetadataSeries,
} from "../support/metadata";

/**
 * Page Genres : ajout et retrait d'un genre sur une série, sélection globale,
 * suggestions IA mockées, vue par genre et par bibliothèque, puis renommage et
 * suppression d'un genre depuis son en-tête.
 *
 * La page ne lit plus `/genres/untagged-series` ni `/series?genre=` : toute la
 * liste et ses facettes viennent de `GET /genres/browse` (ADR 0028). Les
 * attentes de réponse portent donc sur ce contrat.
 */

function browseResponse(
  page: Page,
  predicate: (params: URLSearchParams) => boolean,
): Promise<unknown> {
  return page.waitForResponse((response) => {
    const url = new URL(response.url());
    if (!url.pathname.endsWith("/api/genres/browse")) return false;
    return predicate(url.searchParams);
  });
}

test.describe("genres — actions de la page", () => {
  test("ajout, retrait, sélection et suggestions IA", async ({ page }) => {
    test.setTimeout(120_000);

    const token = uniqueName("E2E genre actions");
    const first = await createMetadataSeries({ name: `${token} A` });
    const second = await createMetadataSeries({ name: `${token} B` });
    const manualGenre = uniqueName("E2E Manual Genre");
    const bulkGenre = uniqueName("E2E Bulk Genre");
    const aiGenre = uniqueName("E2E AI Genre");
    const genresOf = async (seriesId: string) => (await getSeriesMetadata(seriesId)).genres;

    try {
      await page.goto("/genres");
      await waitForHydration(page, "main input[type=search]");
      await expect(page.locator("main h1")).toHaveText("Genres");

      const searched = browseResponse(
        page,
        params => params.get("untagged") === "true" && params.get("q") === token,
      );
      await page.getByPlaceholder("Search a series…").fill(token);
      await searched;
      const firstRow = page.getByRole("listitem").filter({ hasText: first.name });
      const secondRow = page.getByRole("listitem").filter({ hasText: second.name });
      await expect(secondRow).toBeVisible();

      // Ajout sur une ligne : la série reste en place, son genre se retire d'un clic.
      await firstRow.getByRole("button", { name: `Add a genre to ${first.name}` }).click();
      await firstRow.getByRole("combobox").fill(manualGenre);
      await firstRow.getByRole("combobox").press("Enter");
      await expect.poll(() => genresOf(first.seriesId)).toEqual([manualGenre]);
      await firstRow.getByRole("button", { name: `Remove ${manualGenre} from ${first.name}` }).click();
      await expect.poll(() => genresOf(first.seriesId)).toEqual([]);

      // Sélection globale : un seul ajout pour les deux séries.
      await page.getByRole("checkbox", { name: "Select all" }).check();
      const bar = page.getByRole("region", { name: "Selection actions" });
      await expect(bar).toContainText("2 selected");
      await bar.getByRole("combobox").fill(bulkGenre);
      await bar.getByRole("button", { name: "Add", exact: true }).click();
      await expect.poll(() => genresOf(first.seriesId)).toEqual([bulkGenre]);
      await expect.poll(() => genresOf(second.seriesId)).toEqual([bulkGenre]);

      // Suggestions IA mockées : aucun appel au provider réel.
      await page.route("**/api/genres/ai-suggest", route =>
        route.fulfill({
          json: {
            suggestions: [
              { series_id: first.seriesId, name: first.name, tags: [aiGenre], min_age: 16 },
              { series_id: second.seriesId, name: second.name, tags: [aiGenre], min_age: 12 },
            ],
          },
        }),
      );
      await bar.getByRole("button", { name: "Suggest with AI" }).click();
      await firstRow.getByRole("button", { name: `Accept ${aiGenre}` }).click();
      await expect.poll(() => genresOf(first.seriesId)).toEqual([bulkGenre, aiGenre]);
      expect(await genresOf(second.seriesId)).toEqual([bulkGenre]);

      await page.getByRole("button", { name: "Accept 3 suggestions" }).click();
      await expect
        .poll(async () => {
          const [a, b] = await Promise.all([
            getSeriesMetadata(first.seriesId),
            getSeriesMetadata(second.seriesId),
          ]);
          return [a.min_age, b.min_age, b.genres];
        })
        .toEqual([16, 12, [bulkGenre, aiGenre]]);
      await expect(page.getByRole("button", { name: /^Accept/ })).toHaveCount(0);
    } finally {
      await removeMetadataSeries(first);
      await removeMetadataSeries(second);
    }
  });

  test("affiche un genre, filtré par bibliothèque", async ({ page }) => {
    test.setTimeout(90_000);

    const genre = uniqueName("E2E Filter Genre");
    const series = await createMetadataSeries({ genres: [genre] });

    try {
      await page.goto("/genres");
      await waitForHydration(page, "main input[type=search]");
      const genres = page.getByRole("navigation", { name: "Genres" });
      await genres.getByPlaceholder("Find a genre").fill(genre);

      const shown = browseResponse(page, params => params.getAll("genres").includes(genre));
      await genres.getByRole("button", { name: new RegExp(`^${escapeRegExp(genre)}`) }).click();
      await shown;
      await expect(page.locator("main h2")).toContainText(genre);
      await expect(page.getByRole("link", { name: series.name, exact: true })).toBeVisible();

      const scoped = browseResponse(
        page,
        params => params.getAll("genres").includes(genre) && params.getAll("library_ids").includes(series.libraryId),
      );
      await page.getByRole("combobox", { name: "Library" }).selectOption({ label: METADATA_LIBRARY_NAME });
      await scoped;
      await expect(page.getByRole("link", { name: series.name, exact: true })).toBeVisible();
    } finally {
      await removeMetadataSeries(series);
    }
  });

  test("renomme puis supprime un genre depuis son en-tête", async ({ page }) => {
    test.setTimeout(90_000);

    const genre = uniqueName("E2E Rename Genre");
    const renamed = uniqueName("E2E Renamed Genre");
    const series = await createMetadataSeries({ genres: [genre] });

    try {
      await page.goto("/genres");
      await waitForHydration(page, "main input[type=search]");
      const genres = page.getByRole("navigation", { name: "Genres" });
      await genres.getByRole("button", { name: new RegExp(`^${escapeRegExp(genre)}`) }).click();
      const heading = page.locator("main h2");
      await expect(heading).toContainText(genre);

      await page.getByRole("button", { name: "Rename", exact: true }).click();
      await page.getByRole("textbox", { name: "New name" }).fill(renamed);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect.poll(async () => (await getSeriesMetadata(series.seriesId)).genres).toEqual([renamed]);
      await expect(heading).toContainText(renamed);

      page.once("dialog", dialog => dialog.accept());
      await page.getByRole("button", { name: "Delete", exact: true }).click();
      await expect.poll(async () => (await getSeriesMetadata(series.seriesId)).genres).toEqual([]);
      await expect(heading).toContainText("All series");
    } finally {
      await removeMetadataSeries(series);
    }
  });
});
