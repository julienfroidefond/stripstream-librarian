/**
 * Write seam for the genre workshop (rename / delete / assign / AI tag).
 *
 * The genres page writes six times: it renames a genre, deletes one, assigns
 * a genre to series, removes one from a series, applies an AI-suggested tag and applies an
 * AI-suggested minimum age. Each workflow used to replay the same
 * `setBusy(true)` / try / reload / toast / finally skeleton and share one
 * global `busy` flag, so renaming one genre blocked the assignment of another
 * and the concurrency rules were only covered by an end-to-end spec.
 *
 * This module owns that protocol, framework-free:
 *
 * - one write vocabulary (`GenreWrite`) routed to the browser API;
 * - the **subject** of a genre write is the genre name (the API writes per
 *   genre), the subject of an age write is the series' own age key, and a
 *   batch (all AI suggestions, or one series' suggestions) has its own subject
 *   (`batchSubject()`) held until the whole batch and its aftermath settle;
 * - distinct subjects run in parallel, writes on one subject are serialised,
 *   and an identical write (same verb, same arguments, sorted series ids) is
 *   coalesced onto the in-flight request;
 * - `busy(genre)` is true from the call until every write on that genre has
 *   settled, **including** the caller's optional aftermath;
 * - one failure policy: the write resolves `false`, `onError` surfaces the
 *   error and the next write on the same subject still runs. A batch reports
 *   at most one `onError` for the whole batch while keeping every accepted
 *   write (`outcome.succeeded`) so the caller can prune only what applied. The
 *   store never reloads the page — reconciling the browse read model
 *   (ADR 0028) is the caller's job, passed as the write's aftermath.
 */

export type GenreWrite =
  | { readonly type: "rename"; readonly from: string; readonly to: string }
  | { readonly type: "delete"; readonly name: string }
  | { readonly type: "assign"; readonly genre: string; readonly seriesIds: readonly string[] }
  | { readonly type: "unassign"; readonly genre: string; readonly seriesId: string }
  | { readonly type: "applySuggestion"; readonly genre: string; readonly seriesId: string }
  | {
      readonly type: "applyAgeSuggestion";
      readonly seriesId: string;
      readonly minAge: number;
    };

/** Subject key of a minimum-age write (its own queue, not a genre name). */
export function minAgeSubject(seriesId: string): string {
  return `min-age\u0000${seriesId}`;
}

/** Subject key of a whole AI-suggestion batch (a series or all cards). */
export function batchSubject(): string {
  return "batch\u0000";
}

/** What one `runAll` produced. `ok` means every write was accepted. */
export interface GenreBatchOutcome {
  readonly ok: boolean;
  /** Writes the server accepted. */
  readonly applied: number;
  /** Writes the server rejected. */
  readonly failed: number;
  /** The last failure, when any. */
  readonly error: unknown;
  /** The accepted writes, in input order. */
  readonly succeeded: readonly GenreWrite[];
  /** The rejected writes, in input order (kept for retry). */
  readonly failedWrites: readonly GenreWrite[];
}

/** The slice of the browser API the store writes through. */
export interface GenreActionsApi {
  rename(oldName: string, newName: string): Promise<void>;
  remove(name: string): Promise<void>;
  assign(genre: string, seriesIds: string[]): Promise<void>;
  unassign(genre: string, seriesIds: string[]): Promise<void>;
  setMinAge(seriesId: string, minAge: number): Promise<unknown>;
}

export interface GenreActionStoreOptions {
  api: GenreActionsApi;
  /**
   * Called on every failure, after the write has settled. Wire it to the
   * existing toast: the store deliberately does not swallow errors.
   */
  onError?: (error: unknown, write: GenreWrite) => void;
}

export interface GenreActionStore {
  /** `useSyncExternalStore` subscriber. */
  subscribe(listener: () => void): () => void;
  /** Bumped on every busy change; a stable snapshot for `useSyncExternalStore`. */
  version(): number;
  /** Whether the genre currently has a queued or in-flight write. */
  busy(genre: string): boolean;
  /**
   * Run one write. An identical write in flight is returned as is; writes on
   * the same genre are queued behind each other; distinct genres run in
   * parallel.
   *
   * `after` runs only when the API accepted the write, before the subject is
   * released: it is the caller's read reconciliation (selection transition,
   * reload, success toast). Identical coalesced calls share the first call's
   * aftermath. It must not reject; a throw is swallowed so a successful write
   * never becomes a failure.
   *
   * The promise never rejects: a write failure resolves `false` after
   * `onError`. Confirmations belong to the caller.
   */
  run(write: GenreWrite, after?: () => Promise<void> | void): Promise<boolean>;
  /**
   * Run several writes as one user action (an AI suggestion batch for one
   * series or every card). Each write keeps its own subject queue and error
   * policy, so one failure does not cancel the others. `batchSubject()` is
   * busy from the call until the batch and its aftermath have settled.
   *
   * `after` runs once when at least one write was accepted, with the whole
   * outcome (the caller prunes accepted suggestions and reloads). `onError`
   * is called at most once for the whole batch, with the last rejected write.
   * The promise never rejects.
   */
  runAll(
    writes: readonly GenreWrite[],
    after?: (outcome: GenreBatchOutcome) => Promise<void> | void,
  ): Promise<GenreBatchOutcome>;
}

/** Stable identity of one write, used to coalesce a burst of identical calls. */
function writeKey(write: GenreWrite): string {
  switch (write.type) {
    case "rename":
      return `rename\u0000${write.from}\u0000${write.to}`;
    case "delete":
      return `delete\u0000${write.name}`;
    case "assign":
      return `assign\u0000${write.genre}\u0000${[...write.seriesIds].sort().join("\u0001")}`;
    case "unassign":
      return `unassign\u0000${write.genre}\u0000${write.seriesId}`;
    case "applySuggestion":
      return `applySuggestion\u0000${write.genre}\u0000${write.seriesId}`;
    case "applyAgeSuggestion":
      return `applyAgeSuggestion\u0000${write.seriesId}\u0000${write.minAge}`;
  }
}

/** The genre a write acts on; writes on one subject are serialised. */
function subjectOf(write: GenreWrite): string {
  switch (write.type) {
    case "rename":
      return write.from;
    case "delete":
      return write.name;
    case "assign":
    case "unassign":
    case "applySuggestion":
      return write.genre;
    case "applyAgeSuggestion":
      return minAgeSubject(write.seriesId);
  }
}

interface SettledWrite {
  readonly ok: boolean;
  readonly error: unknown;
}

function emptyOutcome(): GenreBatchOutcome {
  return {
    ok: true,
    applied: 0,
    failed: 0,
    error: null,
    succeeded: [],
    failedWrites: [],
  };
}

export function createGenreActionStore({
  api,
  onError,
}: GenreActionStoreOptions): GenreActionStore {
  const listeners = new Set<() => void>();
  /** Identical writes currently queued or running, by `writeKey`. */
  const inFlight = new Map<string, Promise<SettledWrite>>();
  /** Returned promises of `run`, so coalesced callers share one identity. */
  const runInFlight = new Map<string, Promise<boolean>>();
  /** Tail of the queue per subject (genre name, age or batch). */
  const locks = new Map<string, Promise<void>>();
  /** Number of queued or running writes per subject. */
  const pending = new Map<string, number>();
  /** The batch in flight, if any: a second call joins the same work. */
  let runningBatch: Promise<GenreBatchOutcome> | null = null;
  let revision = 0;

  function notify() {
    for (const listener of Array.from(listeners)) listener();
  }

  function bump(subject: string, delta: number) {
    const next = (pending.get(subject) ?? 0) + delta;
    if (next > 0) pending.set(subject, next);
    else pending.delete(subject);
    revision += 1;
    notify();
  }

  function report(error: unknown, write: GenreWrite) {
    try {
      onError?.(error, write);
    } catch {
      // A broken toast must not break the subject's queue.
    }
  }

  async function dispatch(write: GenreWrite): Promise<void> {
    switch (write.type) {
      case "rename":
        await api.rename(write.from, write.to);
        break;
      case "delete":
        await api.remove(write.name);
        break;
      case "assign":
        await api.assign(write.genre, [...write.seriesIds]);
        break;
      case "unassign":
        await api.unassign(write.genre, [write.seriesId]);
        break;
      case "applySuggestion":
        await api.assign(write.genre, [write.seriesId]);
        break;
      case "applyAgeSuggestion":
        await api.setMinAge(write.seriesId, write.minAge);
        break;
    }
  }

  async function perform(
    write: GenreWrite,
    after?: () => Promise<void> | void,
  ): Promise<SettledWrite> {
    try {
      await dispatch(write);
    } catch (error) {
      return { ok: false, error };
    }

    try {
      await after?.();
    } catch {
      // The API already accepted the write; the caller's read policy owns its
      // own errors (the page reload toasts them). Keep the queue alive.
    }
    return { ok: true, error: null };
  }

  /** Queue and run one write on its subject; the caller owns error reporting. */
  function start(
    write: GenreWrite,
    after?: () => Promise<void> | void,
  ): Promise<SettledWrite> {
    const key = writeKey(write);
    const running = inFlight.get(key);
    if (running) return running;

    const subject = subjectOf(write);
    const previous = locks.get(subject) ?? Promise.resolve();
    // Run after the previous write on this subject, whether it succeeded or
    // failed: one rejection must not cancel the queue behind it.
    const result = previous.then(
      () => perform(write, after),
      () => perform(write, after),
    );
    const tail = result.then(() => undefined, () => undefined);
    locks.set(subject, tail);
    // Register before notifying, so a listener reacting to the busy state
    // cannot start a second request for the same write.
    inFlight.set(key, result);
    bump(subject, 1);

    void result.then(() => {
      if (inFlight.get(key) === result) inFlight.delete(key);
      if (locks.get(subject) === tail) locks.delete(subject);
      bump(subject, -1);
    });

    return result;
  }

  function run(write: GenreWrite, after?: () => Promise<void> | void): Promise<boolean> {
    const key = writeKey(write);
    const running = runInFlight.get(key);
    if (running) return running;

    const promise = start(write, after).then(settled => {
      if (!settled.ok) report(settled.error, write);
      return settled.ok;
    });
    runInFlight.set(key, promise);
    void promise.then(() => {
      if (runInFlight.get(key) === promise) runInFlight.delete(key);
    });
    return promise;
  }

  async function performBatch(
    writes: readonly GenreWrite[],
    batchKey: string,
    after?: (outcome: GenreBatchOutcome) => Promise<void> | void,
  ): Promise<GenreBatchOutcome> {
    try {
      const settled = await Promise.all(writes.map(write => start(write)));
      const succeeded: GenreWrite[] = [];
      const failedWrites: GenreWrite[] = [];
      let error: unknown = null;
      settled.forEach((result, index) => {
        if (result.ok) {
          succeeded.push(writes[index]);
        } else {
          failedWrites.push(writes[index]);
          error = result.error;
        }
      });
      const outcome: GenreBatchOutcome = {
        ok: failedWrites.length === 0,
        applied: succeeded.length,
        failed: failedWrites.length,
        error,
        succeeded,
        failedWrites,
      };
      if (outcome.failed > 0) {
        report(outcome.error, failedWrites[failedWrites.length - 1]);
      }
      if (outcome.applied > 0) {
        try {
          await after?.(outcome);
        } catch {
          // Same contract as `run`: the batch is already accepted.
        }
      }
      return outcome;
    } finally {
      runningBatch = null;
      bump(batchKey, -1);
    }
  }

  function runAll(
    writes: readonly GenreWrite[],
    after?: (outcome: GenreBatchOutcome) => Promise<void> | void,
  ): Promise<GenreBatchOutcome> {
    if (writes.length === 0) return Promise.resolve(emptyOutcome());
    if (runningBatch) return runningBatch;

    const batchKey = batchSubject();
    bump(batchKey, 1);
    const promise = performBatch(writes, batchKey, after);
    runningBatch = promise;
    return promise;
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    version() {
      return revision;
    },
    busy(genre) {
      return (pending.get(genre) ?? 0) > 0;
    },
    run,
    runAll,
  };
}
