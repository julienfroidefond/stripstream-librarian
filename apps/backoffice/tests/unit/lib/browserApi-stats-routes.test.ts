// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { statsApi } from "@/lib/api/browser/stats";

import { exportedMethods, resolveProxyRoute } from "../helpers/proxyRoutes";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("statsApi.readingOverviewYear", () => {
  it("GETs the recap through an existing proxy route", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ year: 2024 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(statsApi.readingOverviewYear("u 1", 2024)).resolves.toEqual({ year: 2024 });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/reading-overview/u%201/year?year=2024");
    expect(init.method).toBe("GET");

    const file = resolveProxyRoute(url);
    expect(file).not.toBeNull();
    expect(exportedMethods(file!)).toContain("GET");
  });

  it("omits the year query when none is given", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
      new Response(JSON.stringify({ year: 2024 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    await statsApi.readingOverviewYear("u1");

    expect(fetchMock.mock.calls[0][0]).toBe("/api/reading-overview/u1/year");
  });
});
