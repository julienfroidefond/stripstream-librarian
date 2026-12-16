// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { seriesApi } from "@/lib/api/browser/series";

import { exportedMethods, resolveProxyRoute } from "../helpers/proxyRoutes";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("seriesApi.updateMinAge", () => {
  it("PUTs the age to an existing proxy route", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ min_age: 16 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(seriesApi.updateMinAge("s1", 12)).resolves.toEqual({ min_age: 16 });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/series/s1/min-age");
    expect(init.method).toBe("PUT");
    expect(init.body).toBe(JSON.stringify({ min_age: 12 }));

    const file = resolveProxyRoute(url);
    expect(file).not.toBeNull();
    expect(exportedMethods(file!)).toContain("PUT");
  });
});
