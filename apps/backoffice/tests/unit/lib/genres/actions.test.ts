// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import {
  batchSubject,
  createGenreActionStore,
  minAgeSubject,
  type GenreActionsApi,
  type GenreBatchOutcome,
  type GenreWrite,
} from "@/lib/genres/actions";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeApi(): GenreActionsApi {
  return {
    rename: vi.fn(async (_oldName: string, _newName: string): Promise<void> => {}),
    remove: vi.fn(async (_name: string): Promise<void> => {}),
    assign: vi.fn(async (_genre: string, _seriesIds: string[]): Promise<void> => {}),
    unassign: vi.fn(async (_genre: string, _seriesIds: string[]): Promise<void> => {}),
    setMinAge: vi.fn(async (_seriesId: string, _minAge: number) => ({ min_age: _minAge })),
  };
}

describe("createGenreActionStore", () => {
  it("keeps the subject busy from the call until the write settles", async () => {
    const api = makeApi();
    const call = deferred();
    vi.mocked(api.rename).mockReturnValueOnce(call.promise);
    const store = createGenreActionStore({ api });

    const written = store.run({ type: "rename", from: "Action", to: "Aventure" });

    expect(store.busy("Action")).toBe(true);
    // The write acts on the old name: the new one is not a subject yet.
    expect(store.busy("Aventure")).toBe(false);

    call.resolve();
    await expect(written).resolves.toBe(true);

    expect(store.busy("Action")).toBe(false);
    expect(api.rename).toHaveBeenCalledWith("Action", "Aventure");
  });

  it("runs distinct genres in parallel", async () => {
    const api = makeApi();
    const first = deferred();
    const second = deferred();
    vi.mocked(api.remove)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const store = createGenreActionStore({ api });

    const a = store.run({ type: "delete", name: "Action" });
    const b = store.run({ type: "delete", name: "Aventure" });

    await Promise.resolve();
    expect(api.remove).toHaveBeenCalledTimes(2);
    expect(store.busy("Action")).toBe(true);
    expect(store.busy("Aventure")).toBe(true);

    first.resolve();
    await expect(a).resolves.toBe(true);
    expect(store.busy("Action")).toBe(false);
    expect(store.busy("Aventure")).toBe(true);

    second.resolve();
    await expect(b).resolves.toBe(true);
    expect(store.busy("Aventure")).toBe(false);
  });

  it("serialises two different writes on one genre", async () => {
    const api = makeApi();
    const first = deferred();
    vi.mocked(api.rename).mockReturnValueOnce(first.promise);
    vi.mocked(api.remove).mockResolvedValueOnce(undefined);
    const store = createGenreActionStore({ api });

    const rename = store.run({ type: "rename", from: "Action", to: "Aventure" });
    const remove = store.run({ type: "delete", name: "Action" });

    await Promise.resolve();
    expect(api.rename).toHaveBeenCalledTimes(1);
    expect(api.remove).not.toHaveBeenCalled();
    expect(store.busy("Action")).toBe(true);

    first.resolve();
    await expect(rename).resolves.toBe(true);
    await expect(remove).resolves.toBe(true);
    expect(api.remove).toHaveBeenCalledWith("Action");
    expect(store.busy("Action")).toBe(false);
  });

  it("removes a genre from one series, queued behind other writes on that genre", async () => {
    const api = makeApi();
    const adding = deferred();
    vi.mocked(api.assign).mockReturnValueOnce(adding.promise);
    const store = createGenreActionStore({ api });

    const added = store.run({ type: "assign", genre: "Action", seriesIds: ["s1"] });
    const removed = store.run({ type: "unassign", genre: "Action", seriesId: "s1" });
    await Promise.resolve();
    expect(api.unassign).not.toHaveBeenCalled();
    expect(store.busy("Action")).toBe(true);

    adding.resolve();
    await expect(Promise.all([added, removed])).resolves.toEqual([true, true]);
    expect(api.unassign).toHaveBeenCalledWith("Action", ["s1"]);
    expect(api.remove).not.toHaveBeenCalled();
  });

  it("coalesces an identical write onto the in-flight request", async () => {
    const api = makeApi();
    const call = deferred();
    vi.mocked(api.assign).mockReturnValueOnce(call.promise);
    const store = createGenreActionStore({ api });

    const first = store.run({ type: "assign", genre: "Action", seriesIds: ["s2", "s1"] });
    const second = store.run({ type: "assign", genre: "Action", seriesIds: ["s1", "s2"] });

    expect(second).toBe(first);
    await Promise.resolve();
    expect(api.assign).toHaveBeenCalledTimes(1);

    call.resolve();
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);
    expect(api.assign).toHaveBeenCalledWith("Action", ["s2", "s1"]);
  });

  it("reports a failure and still runs the queued write", async () => {
    const api = makeApi();
    const first = deferred();
    const error = new Error("boom");
    vi.mocked(api.rename).mockReturnValueOnce(first.promise);
    vi.mocked(api.remove).mockResolvedValueOnce(undefined);
    const onError = vi.fn();
    const store = createGenreActionStore({ api, onError });

    const failed = store.run({ type: "rename", from: "Action", to: "Aventure" });
    const queued = store.run({ type: "delete", name: "Action" });

    await Promise.resolve();
    first.reject(error);

    await expect(failed).resolves.toBe(false);
    expect(onError).toHaveBeenCalledWith(error, {
      type: "rename",
      from: "Action",
      to: "Aventure",
    });
    await expect(queued).resolves.toBe(true);
    expect(api.remove).toHaveBeenCalledWith("Action");
    expect(store.busy("Action")).toBe(false);
  });

  it("keeps the subject busy until the aftermath settles", async () => {
    const api = makeApi();
    const write = deferred();
    const aftermath = deferred();
    vi.mocked(api.rename).mockReturnValueOnce(write.promise);
    const store = createGenreActionStore({ api });
    const after = vi.fn(() => aftermath.promise);

    const settled = store.run({ type: "rename", from: "Action", to: "Aventure" }, after);
    await Promise.resolve();
    write.resolve();
    for (let i = 0; i < 10 && after.mock.calls.length === 0; i++) {
      await Promise.resolve();
    }

    expect(after).toHaveBeenCalledTimes(1);
    expect(store.busy("Action")).toBe(true);

    aftermath.resolve();
    await expect(settled).resolves.toBe(true);
    expect(store.busy("Action")).toBe(false);
  });

  it("does not run the aftermath when the write fails", async () => {
    const api = makeApi();
    const onError = vi.fn();
    vi.mocked(api.rename).mockRejectedValueOnce(new Error("boom"));
    const store = createGenreActionStore({ api, onError });
    const after = vi.fn();

    await expect(
      store.run({ type: "rename", from: "Action", to: "Aventure" }, after),
    ).resolves.toBe(false);

    expect(after).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(store.busy("Action")).toBe(false);
  });

  it("does not turn an accepted write into a failure when the aftermath throws", async () => {
    const api = makeApi();
    vi.mocked(api.rename).mockResolvedValueOnce(undefined);
    const store = createGenreActionStore({ api });
    const after = vi.fn(async () => {
      throw new Error("refresh failed");
    });

    await expect(
      store.run({ type: "rename", from: "Action", to: "Aventure" }, after),
    ).resolves.toBe(true);

    expect(after).toHaveBeenCalledTimes(1);
    expect(store.busy("Action")).toBe(false);
  });

  it("routes an AI suggestion to a one-series assignment under the genre", async () => {
    const api = makeApi();
    vi.mocked(api.assign).mockResolvedValueOnce(undefined);
    const store = createGenreActionStore({ api });

    const written = store.run({
      type: "applySuggestion",
      genre: "Action",
      seriesId: "s1",
    });

    expect(store.busy("Action")).toBe(true);
    expect(store.busy("s1")).toBe(false);
    await expect(written).resolves.toBe(true);
    expect(api.assign).toHaveBeenCalledWith("Action", ["s1"]);
    expect(store.busy("Action")).toBe(false);
  });

  it("routes an AI age suggestion to the series minimum age under its own subject", async () => {
    const api = makeApi();
    const store = createGenreActionStore({ api });

    const written = store.run({
      type: "applyAgeSuggestion",
      seriesId: "s1",
      minAge: 12,
    });

    expect(store.busy(minAgeSubject("s1"))).toBe(true);
    expect(store.busy("s1")).toBe(false);
    await expect(written).resolves.toBe(true);
    expect(api.setMinAge).toHaveBeenCalledWith("s1", 12);
    expect(store.busy(minAgeSubject("s1"))).toBe(false);
  });

  it("coalesces identical AI age suggestions and reports failures", async () => {
    const api = makeApi();
    const call = deferred<unknown>();
    vi.mocked(api.setMinAge).mockReturnValueOnce(call.promise);
    const onError = vi.fn();
    const store = createGenreActionStore({ api, onError });

    const first = store.run({ type: "applyAgeSuggestion", seriesId: "s1", minAge: 16 });
    const second = store.run({ type: "applyAgeSuggestion", seriesId: "s1", minAge: 16 });

    expect(second).toBe(first);
    await Promise.resolve();
    expect(api.setMinAge).toHaveBeenCalledTimes(1);
    call.reject(new Error("boom"));

    await expect(first).resolves.toBe(false);
    expect(onError).toHaveBeenCalledWith(expect.any(Error), {
      type: "applyAgeSuggestion",
      seriesId: "s1",
      minAge: 16,
    });
    expect(store.busy(minAgeSubject("s1"))).toBe(false);
  });

  it("notifies subscribers on every busy change", async () => {
    const api = makeApi();
    const call = deferred();
    vi.mocked(api.rename).mockReturnValueOnce(call.promise);
    const store = createGenreActionStore({ api });
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    const version = store.version();

    const written = store.run({ type: "rename", from: "Action", to: "Aventure" });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.version()).toBeGreaterThan(version);

    call.resolve();
    await expect(written).resolves.toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    vi.mocked(api.remove).mockResolvedValueOnce(undefined);
    await store.run({ type: "delete", name: "Aventure" });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("hands the API a mutable copy of the series ids", async () => {
    const api = makeApi();
    const seriesIds = ["s1", "s2"] as const;
    let received: string[] | null = null;
    vi.mocked(api.assign).mockImplementationOnce(async (_genre, ids) => {
      received = ids;
    });
    const store = createGenreActionStore({ api });

    await store.run({ type: "assign", genre: "Action", seriesIds });

    expect(received).toEqual(["s1", "s2"]);
    expect(received).not.toBe(seriesIds);
  });

  it("runs a batch, reports one failure and returns every accepted write", async () => {
    const api = makeApi();
    const error = new Error("boom");
    vi.mocked(api.assign)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(error);
    vi.mocked(api.setMinAge).mockResolvedValueOnce({ min_age: 12 });
    const onError = vi.fn();
    const store = createGenreActionStore({ api, onError });
    const writes: GenreWrite[] = [
      { type: "applySuggestion", genre: "Action", seriesId: "s1" },
      { type: "applySuggestion", genre: "Aventure", seriesId: "s1" },
      { type: "applyAgeSuggestion", seriesId: "s1", minAge: 12 },
    ];
    const after = vi.fn();

    const outcome = await store.runAll(writes, after);

    expect(outcome).toEqual({
      ok: false,
      applied: 2,
      failed: 1,
      error,
      succeeded: [writes[0], writes[2]],
      failedWrites: [writes[1]],
    });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(error, writes[1]);
    expect(after).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledWith(outcome);
    expect(store.busy(batchSubject())).toBe(false);
    expect(store.busy("Action")).toBe(false);
    expect(store.busy("Aventure")).toBe(false);
    expect(store.busy(minAgeSubject("s1"))).toBe(false);
  });

  it("keeps the batch busy until its aftermath settles", async () => {
    const api = makeApi();
    const write = deferred();
    const aftermath = deferred();
    vi.mocked(api.assign).mockReturnValueOnce(write.promise);
    const store = createGenreActionStore({ api });
    const after = vi.fn((_outcome: GenreBatchOutcome) => aftermath.promise);

    const batch = store.runAll(
      [{ type: "applySuggestion", genre: "Action", seriesId: "s1" }],
      after,
    );

    expect(store.busy(batchSubject())).toBe(true);
    expect(store.busy("Action")).toBe(true);
    write.resolve();
    for (let i = 0; i < 10 && after.mock.calls.length === 0; i++) {
      await Promise.resolve();
    }
    expect(after).toHaveBeenCalledTimes(1);
    expect(store.busy(batchSubject())).toBe(true);

    aftermath.resolve();
    await expect(batch).resolves.toMatchObject({ ok: true, applied: 1 });
    expect(store.busy(batchSubject())).toBe(false);
  });

  it("skips the batch aftermath when every write fails", async () => {
    const api = makeApi();
    const firstError = new Error("first");
    const secondError = new Error("second");
    vi.mocked(api.assign)
      .mockRejectedValueOnce(firstError)
      .mockRejectedValueOnce(secondError);
    const onError = vi.fn();
    const store = createGenreActionStore({ api, onError });
    const writes: GenreWrite[] = [
      { type: "applySuggestion", genre: "Action", seriesId: "s1" },
      { type: "applySuggestion", genre: "Aventure", seriesId: "s1" },
    ];
    const after = vi.fn();

    const outcome = await store.runAll(writes, after);

    expect(outcome).toEqual({
      ok: false,
      applied: 0,
      failed: 2,
      error: secondError,
      succeeded: [],
      failedWrites: writes,
    });
    expect(after).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(secondError, writes[1]);
    expect(store.busy(batchSubject())).toBe(false);
  });

  it("returns an empty batch outcome without writing or running its aftermath", async () => {
    const api = makeApi();
    const store = createGenreActionStore({ api });
    const after = vi.fn();

    await expect(store.runAll([], after)).resolves.toEqual({
      ok: true,
      applied: 0,
      failed: 0,
      error: null,
      succeeded: [],
      failedWrites: [],
    });

    expect(api.assign).not.toHaveBeenCalled();
    expect(api.setMinAge).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
    expect(store.busy(batchSubject())).toBe(false);
  });

  it("joins a batch already in flight instead of starting a second one", async () => {
    const api = makeApi();
    const call = deferred();
    vi.mocked(api.assign).mockReturnValueOnce(call.promise);
    const store = createGenreActionStore({ api });
    const writes: GenreWrite[] = [
      { type: "applySuggestion", genre: "Action", seriesId: "s1" },
    ];

    const first = store.runAll(writes);
    const second = store.runAll(writes);

    expect(second).toBe(first);
    await Promise.resolve();
    expect(api.assign).toHaveBeenCalledTimes(1);
    call.resolve();
    await expect(first).resolves.toMatchObject({ ok: true, applied: 1 });
    await expect(second).resolves.toMatchObject({ ok: true, applied: 1 });
    expect(store.busy(batchSubject())).toBe(false);
  });
});
