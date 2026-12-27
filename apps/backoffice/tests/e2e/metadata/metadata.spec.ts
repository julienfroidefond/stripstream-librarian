import { test, expect } from "@playwright/test";

import { uniqueName } from "../helpers";
import { getSeriesMetadata } from "../support/api";
import { createMetadataSeries, removeMetadataSeries } from "../support/metadata";

test.describe("métadonnées — fiches à compléter", () => {
  test("bascule entre séries et livres", async ({ page }) => {
    await page.goto("/metadata");
    const main = page.locator("main");

    await expect(main.locator("h1")).toContainText("Metadata");
    await expect(main.getByRole("link", { name: /^All series/ })).toBeVisible();

    await main.getByRole("link", { name: /^Books/ }).click();
    await expect(page).toHaveURL(/tab=books/);
    await expect(main.getByRole("link", { name: /^All books/ })).toBeVisible();

    await main.getByRole("link", { name: /^Series/ }).click();
    await expect(page).toHaveURL(/tab=series/);
    await expect(main.getByRole("link", { name: /^All series/ })).toBeVisible();
  });

  test("la recherche se combine avec le champ choisi et la vue tableau", async ({ page }) => {
    await page.goto("/metadata?gap=all");
    const main = page.locator("main");

    await main.getByRole("link", { name: "Table view" }).click();
    await expect(page).toHaveURL(/view=table/);
    await expect(main.getByRole("columnheader", { name: "Name" })).toBeVisible();

    await main.getByRole("link", { name: /^Description/ }).click();
    await expect(page).toHaveURL(/gap=no_description/);

    await page.getByPlaceholder("Search a title, series or author…").fill("zzz-e2e-no-match-42");
    await expect(page).toHaveURL(/q=zzz-e2e-no-match-42/);
    await expect(page).toHaveURL(/gap=no_description/);
    await expect(page.getByText("Nothing matches this filter.")).toBeVisible();
  });

  test("complète une série depuis la liste", async ({ page }) => {
    const series = await createMetadataSeries({ name: uniqueName("E2E To Complete") });
    try {
      await page.goto(`/metadata?gap=no_year&q=${encodeURIComponent(series.name)}`);
      await page.getByRole("button", { name: new RegExp(`^${series.name}`) }).click();
      await page.getByRole("textbox", { name: "Year" }).fill("1984");
      await page.getByRole("button", { name: "Save", exact: true }).click();

      await expect.poll(async () => (await getSeriesMetadata(series.seriesId)).start_year).toBe(1984);
      // Complétée pour ce champ : elle quitte la liste.
      await expect(page.getByText("Nothing matches this filter.")).toBeVisible();
    } finally {
      await removeMetadataSeries(series);
    }
  });
});
