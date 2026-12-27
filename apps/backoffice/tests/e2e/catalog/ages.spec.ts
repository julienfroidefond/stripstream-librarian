import { test, expect } from "@playwright/test";

import { uniqueName, waitForHydration } from "../helpers";
import { getSeriesMetadata } from "../support/api";
import { createMetadataSeries, removeMetadataSeries } from "../support/metadata";

/** Page Âges : âge d'une série, de la sélection, puis suggestions IA mockées. */
test.describe("âges — actions de la page", () => {
  test("une série, une sélection et des suggestions IA", async ({ page }) => {
    test.setTimeout(90_000);

    const token = uniqueName("E2E ages");
    const first = await createMetadataSeries({ name: `${token} A` });
    const second = await createMetadataSeries({ name: `${token} B` });
    const ageOf = async (seriesId: string) => (await getSeriesMetadata(seriesId)).min_age;
    const picker = (name: string) => page.getByRole("group", { name: `Minimum age of ${name}` });

    try {
      await page.goto("/ages");
      await waitForHydration(page, "main input[type=search]");
      await expect(page.locator("main h1")).toHaveText("Ages");
      await page.getByRole("button", { name: /^All series/ }).click();
      await page.getByPlaceholder("Search a series…").fill(token);
      await expect(page.getByRole("heading", { level: 2 })).toContainText("2 series");

      await picker(first.name).getByRole("button", { name: "Ages 12+" }).click();
      await expect.poll(() => ageOf(first.seriesId)).toBe(12);
      await picker(first.name).getByRole("button", { name: "Remove: Ages 12+" }).click();
      await expect.poll(() => ageOf(first.seriesId)).toBeNull();

      await page.getByRole("checkbox", { name: "Select all" }).check();
      const bar = page.getByRole("region", { name: "Selection actions" });
      await bar.getByRole("button", { name: "Ages 6+" }).click();
      await expect.poll(async () => [await ageOf(first.seriesId), await ageOf(second.seriesId)]).toEqual([6, 6]);
      // La sélection se vide une fois la liste relue : ne pas recocher avant.
      await expect(bar).toBeHidden();

      // Suggestions IA mockées : aucun appel au provider réel.
      await page.route("**/api/ages/ai-suggest", route =>
        route.fulfill({
          json: { suggestions: [{ series_id: second.seriesId, min_age: 16, reason: "Graphic violence" }] },
        }),
      );
      await page.getByRole("checkbox", { name: second.name }).check();
      await bar.getByRole("button", { name: "Suggest with AI" }).click();
      await expect(page.getByText("Graphic violence")).toBeVisible();
      expect(await ageOf(second.seriesId)).toBe(6);
      await picker(second.name).getByRole("button", { name: "Accept: Ages 16+" }).click();
      await expect.poll(() => ageOf(second.seriesId)).toBe(16);
    } finally {
      await removeMetadataSeries(first);
      await removeMetadataSeries(second);
    }
  });
});
