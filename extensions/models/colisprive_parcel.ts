/**
 * A Colis Privé parcel, followed until it is delivered or picked up.
 *
 * One instance per parcel. `snapshot` looks once; `follow` keeps looking,
 * paced by where the parcel is (see {@link nextCheckSeconds}): hourly in
 * transit and at a pickup point, every 15 minutes once it is out for
 * delivery, and it returns when the parcel is delivered or picked up. The
 * `@zhann/follow-colisprive-parcel` workflow runs the two.
 *
 * Colis Privé answers only for the parcel number together with the delivery
 * address's postal code. A number with the postal code stuck on, as
 * `770000000001B1000`, is read as the number alone.
 *
 * Colis Privé gives events by day, without a time, and no delivery window:
 * the `status` resource's `window`, `round` and `eta` stay null.
 *
 * Nothing about the receiver is written: the page shows the delivery address,
 * and the parse never reads it (see `_lib/colisprive.ts`).
 *
 * @module
 */
import { z } from "npm:zod@4";
import {
  type FetchFn,
  HttpError,
  type Language,
  nextCheckSeconds,
  ParcelNotFound,
  trackParcel,
} from "./_lib/colisprive.ts";
import { type Status, StatusSchema } from "./_lib/status.ts";

/**
 * The behavior type, for queries over this behavior's data. `model.type` repeats
 * it as a literal, which is what the registry catalog reads.
 */
export const BEHAVIOR_TYPE = "@zhann/colisprive-parcel";

/** One parcel: its number, where it goes, and how to show it. */
const GlobalArgsSchema = z.object({
  itemCode: z.string().regex(/^[A-Za-z0-9]{8,40}$/).describe(
    "The Colis Privé parcel number, such as 770000000001. A trailing B and postal code is fine.",
  ),
  postalCode: z.string().regex(/^[A-Za-z0-9 -]{3,10}$/).describe(
    "The delivery address's postal code. Colis Privé answers nothing without it.",
  ),
  label: z.string().default("").describe(
    "A name for the parcel in the TUI. Empty shows the sender.",
  ),
  language: z.enum(["EN", "NL", "FR"]).default("EN").describe(
    "Language of Colis Privé's texts.",
  ),
});

/** The parsed global arguments of one parcel. */
type GlobalArgs = z.infer<typeof GlobalArgsSchema>;

export type { Status };

/** The slice of swamp's method context this behavior uses. */
export interface MethodContext {
  globalArgs: GlobalArgs;
  signal?: AbortSignal;
  logger: {
    info: (msg: string, props?: Record<string, unknown>) => void;
    warn: (msg: string, props?: Record<string, unknown>) => void;
  };
  writeResource: (
    specName: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise<{ name: string }>;
  readResource: (name: string) => Promise<Record<string, unknown> | null>;
}

/** What `follow` needs from the outside world, swapped out in tests. */
export interface Deps {
  fetch: FetchFn;
  now: () => Date;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** A look that hangs this long fails, and is retried like any other failure. */
const FETCH_TIMEOUT_MS = 30_000;

/** Where the code lives, so Colis Privé can see who is asking and how to reach them. */
export const REPOSITORY_URL = "https://github.com/zhann/parcel-tracker";

/**
 * Headers on every request to Colis Privé: a User-Agent naming this client,
 * its version and the repository. Nothing about whoever runs it.
 */
export function requestHeaders(): Record<string, string> {
  return {
    "accept": "text/html",
    "user-agent": `parcel-tracker/${model.version} (+${REPOSITORY_URL})`,
  };
}

/**
 * The real network, clock and an abortable sleep. Redirects are not followed:
 * Colis Privé redirects to its search page for a parcel it does not know.
 */
export const realDeps: Deps = {
  fetch: (url) =>
    fetch(url, {
      headers: requestHeaders(),
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    }),
  now: () => new Date(),
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const t = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(t);
        reject(signal!.reason);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    }),
};

const STATUS = "status";

/** Look once and write the status. Returns it, and the seconds until the next look. */
export async function checkOnce(
  ctx: MethodContext,
  deps: Deps,
  opts: { following: boolean },
): Promise<{ status: Status; handle: { name: string }; waitSeconds: number | null }> {
  const g = ctx.globalArgs;
  const parcel = await trackParcel(g.itemCode, g.postalCode, g.language as Language, deps.fetch);
  const now = deps.now();
  const prev = await ctx.readResource(STATUS) as Status | null;

  const wait = nextCheckSeconds(parcel.phase);
  const status: Status = {
    carrier: "colisprive",
    itemCode: parcel.itemCode,
    label: g.label,
    product: null,
    sender: parcel.sender,
    weightGrams: null,
    phase: parcel.phase,
    step: { name: null, knownProcessStep: null, text: parcel.text },
    window: null,
    roundName: null,
    events: parcel.events,
    round: null,
    eta: null,
    archived: prev?.archived ?? false,
    following: opts.following && wait != null,
    checkedAt: now.toISOString(),
    nextCheckAt: opts.following && wait != null
      ? new Date(now.getTime() + wait * 1000).toISOString()
      : null,
    error: null,
  };
  const handle = await ctx.writeResource("status", STATUS, status);
  return { status, handle, waitSeconds: wait };
}

/** Consecutive failed looks after which `follow` gives up. */
export const MAX_FAILURES = 30;

/** Seconds before a failed look is tried again, unless Colis Privé asks for longer. */
export const RETRY_SECONDS = 300;

/**
 * Look, wait, look again until the parcel is done or the deadline passes. A
 * transient failure (network, Colis Privé 5xx or 429) is logged, shown as the
 * status's `error` and retried five minutes later, or after Colis Privé's
 * `Retry-After` when that is longer; the next good look clears it. A parcel
 * Colis Privé does not know, or {@link MAX_FAILURES} failures in a row, end
 * the follow with the error on a status that is no longer following.
 */
export async function follow(
  ctx: MethodContext,
  deps: Deps,
  maxHours: number,
): Promise<{ name: string }[]> {
  ctx.logger.info("following {code} for up to {h} hours", {
    code: ctx.globalArgs.itemCode,
    h: maxHours,
  });
  const deadline = deps.now().getTime() + maxHours * 3600_000;
  let failures = 0;
  let last: Status | null = null;
  let handle: { name: string } = { name: STATUS };

  while (true) {
    let waitSeconds: number | null;
    try {
      const looked = await checkOnce(ctx, deps, { following: true });
      handle = looked.handle;
      last = looked.status;
      failures = 0;
      waitSeconds = looked.waitSeconds;
      ctx.logger.info("{phase}: {text}", { phase: last.phase, text: last.step.text });
    } catch (err) {
      if (ctx.signal?.aborted) throw err;
      const error = err instanceof Error ? err.message : String(err);
      const fatal = err instanceof ParcelNotFound || ++failures >= MAX_FAILURES;
      const retryAfter = err instanceof HttpError ? err.retryAfterSeconds : null;
      waitSeconds = Math.max(RETRY_SECONDS, retryAfter ?? 0);
      ctx.logger.warn("look {n} failed: {error}; trying again in {wait} s", {
        n: failures,
        error,
        wait: waitSeconds,
      });
      last ??= await ctx.readResource(STATUS) as Status | null;
      if (last) {
        last = fatal ? { ...last, error, following: false, nextCheckAt: null } : {
          ...last,
          error,
          nextCheckAt: new Date(deps.now().getTime() + waitSeconds * 1000).toISOString(),
        };
        handle = await ctx.writeResource("status", STATUS, last);
      }
      if (fatal) throw err;
    }

    if (waitSeconds == null) break;
    if (deps.now().getTime() + waitSeconds * 1000 > deadline) {
      ctx.logger.info("stopping: followed for {h} hours", { h: maxHours });
      break;
    }
    await deps.sleep(waitSeconds * 1000, ctx.signal);
  }

  if (last?.following) {
    last = { ...last, following: false, nextCheckAt: null };
    handle = await ctx.writeResource("status", STATUS, last);
  }
  return [handle];
}

async function setArchived(ctx: MethodContext, archived: boolean) {
  const status = await ctx.readResource(STATUS) as Status | null;
  if (!status) throw new Error("no status yet: run snapshot or follow first");
  const handle = await ctx.writeResource("status", STATUS, { ...status, archived });
  ctx.logger.info(archived ? "archived {code}" : "unarchived {code}", { code: status.itemCode });
  return handle;
}

/**
 * The `@zhann/colisprive-parcel` behavior: one instance per parcel, with the
 * `snapshot`, `follow`, `archive` and `unarchive` methods.
 */
export const model = {
  type: "@zhann/colisprive-parcel",
  version: "2026.12.19.1",
  reports: ["@zhann/parcel-report"],
  globalArguments: GlobalArgsSchema,
  resources: {
    status: {
      description: "The parcel as last seen: Colis Privé's status, the timeline by day, " +
        "and whether a follow is running.",
      schema: StatusSchema,
      lifetime: "infinite",
      garbageCollection: 20,
    },
  },
  methods: {
    snapshot: {
      description: "Look at the parcel once and write its status.",
      arguments: z.object({}),
      execute: async (_args: Record<string, never>, ctx: MethodContext) => {
        const { status, handle } = await checkOnce(ctx, realDeps, { following: false });
        ctx.logger.info("{phase}: {text}", { phase: status.phase, text: status.step.text });
        return { dataHandles: [handle] };
      },
    },
    follow: {
      description: "Keep looking at the parcel, paced by where it is, until it is " +
        "delivered or picked up, or maxHours pass.",
      arguments: z.object({
        maxHours: z.number().positive().max(24 * 30).default(120).describe(
          "Give up after this many hours.",
        ),
      }),
      execute: async (args: { maxHours: number }, ctx: MethodContext) => ({
        dataHandles: await follow(ctx, realDeps, args.maxHours),
      }),
    },
    archive: {
      description: "Hide the parcel from the TUI's list.",
      arguments: z.object({}),
      execute: async (_args: Record<string, never>, ctx: MethodContext) => ({
        dataHandles: [await setArchived(ctx, true)],
      }),
    },
    unarchive: {
      description: "Show an archived parcel in the TUI's list again.",
      arguments: z.object({}),
      execute: async (_args: Record<string, never>, ctx: MethodContext) => ({
        dataHandles: [await setArchived(ctx, false)],
      }),
    },
  },
};
