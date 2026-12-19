import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1.0.13";
import {
  BEHAVIOR_TYPE,
  checkOnce,
  type Deps,
  follow,
  MAX_FAILURES,
  type MethodContext,
  model,
  REPOSITORY_URL,
  requestHeaders,
  RETRY_SECONDS,
  type Status,
} from "./colisprive_parcel.ts";
import { ParcelNotFound } from "./_lib/colisprive.ts";

const CODE = "770000000001";
const OUT = await Deno.readTextFile(
  new URL("./fixtures/colisprive_out_for_delivery.html", import.meta.url),
);

/** The fixture's page, with another status on top. */
function saying(text: string) {
  return OUT.replace(
    /(<div class="divStatut">\s*<div class="tdTitre">[\s\S]*?<\/div>\s*<div class="tdText">)[\s\S]*?(<\/div>)/,
    `$1${text}$2`,
  );
}

const SORTED = saying("Jouw pakket is toegekomen bij onze regionale bezorgpartner.");
const DELIVERED = saying("Jouw pakket is geleverd.");

/** One scripted answer per look: a page, "unknown" a redirect, "fail" a bare 502, "busy" a 429. */
type Look = string;

function fakeWorld(script: Look[], start = "2026-12-19T07:00:00Z") {
  let clock = Date.parse(start);
  let i = 0;
  const sleeps: number[] = [];
  const urls: string[] = [];
  const deps: Deps = {
    now: () => new Date(clock),
    sleep: (ms) => {
      sleeps.push(ms / 1000);
      clock += ms;
      return Promise.resolve();
    },
    fetch: (url) => {
      urls.push(url);
      const look = script[Math.min(i++, script.length - 1)];
      if (look === "fail") return Promise.resolve(new Response("down", { status: 502 }));
      if (look === "unknown") {
        return Promise.resolve(
          new Response(null, { status: 302, headers: { location: "/moncolis/Default.aspx" } }),
        );
      }
      if (look === "busy") {
        return Promise.resolve(
          new Response("slow down", { status: 429, headers: { "retry-after": "900" } }),
        );
      }
      return Promise.resolve(new Response(look, { headers: { "content-type": "text/html" } }));
    },
  };
  return { deps, sleeps, urls };
}

function fakeContext(args: Partial<MethodContext["globalArgs"]> = {}) {
  const store = new Map<string, Record<string, unknown>[]>();
  const logs: string[] = [];
  const ctx: MethodContext = {
    globalArgs: {
      itemCode: CODE,
      postalCode: "1000",
      label: "Books",
      language: "NL",
      ...args,
    },
    logger: {
      info: (m, p) => logs.push(`info ${m} ${JSON.stringify(p)}`),
      warn: (m, p) => logs.push(`warn ${m} ${JSON.stringify(p)}`),
    },
    writeResource: (_spec, name, data) => {
      store.set(name, [...(store.get(name) ?? []), structuredClone(data)]);
      return Promise.resolve({ name });
    },
    readResource: (name) => Promise.resolve(store.get(name)?.at(-1) ?? null),
  };
  const statuses = () => (store.get("status") ?? []) as Status[];
  return { ctx, statuses, logs };
}

Deno.test("the model's literal type is the one its data is queried by", () => {
  assertEquals(model.type, BEHAVIOR_TYPE);
});

Deno.test("a look asks for the number and postal code, and writes a Colis Privé status", async () => {
  const { ctx, statuses } = fakeContext({ itemCode: `${CODE}B1000` });
  const { deps, urls } = fakeWorld([OUT]);
  const { status } = await checkOnce(ctx, deps, { following: false });
  assert(urls[0].endsWith(`?numColis=${CODE}&cp=1000&lang=nl`), urls[0]);
  assertEquals(status.carrier, "colisprive");
  assertEquals(status.itemCode, CODE);
  assertEquals(status.label, "Books");
  assertEquals(status.sender, "AMAZON BE");
  assertEquals(status.phase, "out_for_delivery");
  assertEquals(status.step.text, "Jouw pakket is onderweg naar jou.");
  assertEquals(status.events[0].at, "2026-12-19");
  assertEquals(status.window, null);
  assertEquals(status.following, false);
  assertEquals(status.nextCheckAt, null);
  assertEquals(status.round, null);
  assertEquals(status.eta, null);
  assertEquals(statuses().length, 1);
});

Deno.test("follow paces by phase and ends at delivery", async () => {
  const { ctx, statuses } = fakeContext();
  const { deps, sleeps } = fakeWorld([SORTED, SORTED, OUT, OUT, DELIVERED]);
  await follow(ctx, deps, 24);
  assertEquals(sleeps, [3600, 3600, 900, 900]);
  const last = statuses().at(-1)!;
  assertEquals(last.phase, "done");
  assertEquals(last.following, false);
  assertEquals(last.nextCheckAt, null);
  assertEquals(statuses().find((s) => s.phase === "out_for_delivery")?.following, true);
});

Deno.test("follow keeps the archived flag it finds", async () => {
  const { ctx, statuses } = fakeContext();
  await ctx.writeResource("status", "status", { archived: true });
  await follow(ctx, fakeWorld([DELIVERED]).deps, 24);
  assertEquals(statuses().at(-1)!.archived, true);
});

Deno.test("follow retries failures five minutes apart, shows the error, then gives up", async () => {
  const { ctx, statuses } = fakeContext();
  const { deps, sleeps } = fakeWorld([SORTED, "fail"]);
  await assertRejects(() => follow(ctx, deps, 24 * 30));
  assertEquals(sleeps, [3600, ...Array(MAX_FAILURES - 1).fill(RETRY_SECONDS)]);
  assertEquals(RETRY_SECONDS, 300);
  const last = statuses().at(-1)!;
  assertEquals(last.error, "Colis Privé answered HTTP 502");
  assertEquals(last.following, false);
});

Deno.test("the next good look clears the error", async () => {
  const { ctx, statuses } = fakeContext();
  await follow(ctx, fakeWorld([SORTED, "fail", DELIVERED]).deps, 24);
  assertEquals(statuses().some((s) => s.error), true);
  assertEquals(statuses().at(-1)!.error, null);
});

Deno.test("follow stays away as long as Colis Privé's Retry-After asks", async () => {
  const { ctx } = fakeContext();
  const { deps, sleeps } = fakeWorld(["busy", DELIVERED]);
  await follow(ctx, deps, 24);
  assertEquals(sleeps, [900]);
});

Deno.test("follow stops at a parcel Colis Privé does not know", async () => {
  const { ctx } = fakeContext();
  await assertRejects(() => follow(ctx, fakeWorld(["unknown"]).deps, 24), ParcelNotFound);
});

Deno.test("follow stops at the deadline", async () => {
  const { ctx, statuses } = fakeContext();
  const { deps, sleeps } = fakeWorld([SORTED]);
  await follow(ctx, deps, 3);
  assertEquals(sleeps, [3600, 3600, 3600]); // the look at 3:00 is not past it
  assertEquals(statuses().at(-1)!.following, false);
});

Deno.test("requests name the client and its version, and nothing about the user", () => {
  const h = requestHeaders();
  assertEquals(h["user-agent"], `parcel-tracker/${model.version} (+${REPOSITORY_URL})`);
  assertEquals(Object.keys(h).sort(), ["accept", "user-agent"]);
});
