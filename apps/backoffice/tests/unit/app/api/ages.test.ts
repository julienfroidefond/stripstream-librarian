// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { jsonRequest } from "./helpers";

vi.mock("@/lib/api", async () => {
  const { createApiMock } = await import("./helpers");
  return createApiMock();
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

import { revalidatePath, revalidateTag } from "next/cache";
import { POST as suggestAges } from "@/app/api/ages/ai-suggest/route";
import { POST as assignAge } from "@/app/api/ages/assign/route";
import { GET as browseAges } from "@/app/api/ages/browse/route";
import { POST as suggestBooks } from "@/app/api/metadata/ai-suggest/books/route";
import { POST as suggestSeries } from "@/app/api/metadata/ai-suggest/series/route";
import { apiFetch } from "@/lib/api";

const mockApi = vi.mocked(apiFetch);

describe("/api/ages", () => {
  it("GET browse forwards the query", async () => {
    mockApi.mockResolvedValue({ items: [] });
    await browseAges(jsonRequest("/api/ages/browse?min_age=0&page=2"));
    expect(mockApi).toHaveBeenCalledWith("/ages/browse?min_age=0&page=2");
  });

  it("POST assign expires the series and the metadata gaps", async () => {
    mockApi.mockResolvedValue([]);
    const body = { series_ids: ["s1"], min_age: null };
    await assignAge(jsonRequest("/api/ages/assign", { method: "POST", body }));
    expect(mockApi).toHaveBeenCalledWith("/ages/assign", { method: "POST", body: JSON.stringify(body) });
    expect(vi.mocked(revalidateTag)).toHaveBeenCalledWith("series:s1", { expire: 0 });
    expect(vi.mocked(revalidateTag)).toHaveBeenCalledWith("metadata-gaps", { expire: 0 });
    expect(vi.mocked(revalidatePath)).toHaveBeenCalledWith("/ages");
  });
});

describe("AI suggestion routes", () => {
  it.each([
    [suggestAges, "/ages/ai-suggest", { series_ids: ["s1"], language: "fr" }],
    [suggestSeries, "/metadata/ai-suggest/series", { ids: ["s1"], language: "fr" }],
    [suggestBooks, "/metadata/ai-suggest/books", { ids: ["b1"], language: "en" }],
  ])("%# forwards the body and writes nothing", async (route, path, body) => {
    vi.mocked(revalidateTag).mockClear();
    mockApi.mockResolvedValue({ suggestions: [] });
    expect((await route(jsonRequest(`/api${path}`, { method: "POST", body }))).status).toBe(200);
    expect(mockApi).toHaveBeenCalledWith(path, { method: "POST", body: JSON.stringify(body) });
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});
