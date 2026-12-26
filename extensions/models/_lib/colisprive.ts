/**
 * Colis Privé's public tracking page, read and reduced to what the tracker
 * keeps.
 *
 * Colis Privé has no API for receivers. Its tracking page is server-rendered
 * HTML: `GET /moncolis/pages/detailColis.aspx?numColis=<number>&cp=<postal
 * code>&lang=<xx>` on www.colisprive.com. Without the right postal code it
 * redirects to the search page, as it does for a number it does not know.
 *
 * The page shows the receiver's street, postal code and town. None of that is
 * kept: the parse reads only the sender's name, the parcel number, the status
 * and the timeline, and never looks at the address block.
 *
 * The terms this follows are in docs/research/colisprive-tos.md.
 *
 * @module
 */
import { parseRetryAfter } from "./http.ts";
import type { Phase } from "./status.ts";

export { parseRetryAfter };
export type { Phase };

export const COLISPRIVE_TRACK_PAGE = "https://www.colisprive.com/moncolis/pages/detailColis.aspx";

export type Language = "EN" | "NL" | "FR";

export interface TrackedEvent {
  /** The Brussels-local day, `YYYY-MM-DD`; Colis Privé gives no time. */
  at: string;
  /** Colis Privé gives no place for its events. */
  location: null;
  text: string;
}

/** The allow-listed reading of one tracking page. */
export interface ParcelReading {
  itemCode: string;
  sender: string | null;
  phase: Phase;
  text: string;
  /** Most recent first. */
  events: TrackedEvent[];
}

export class ParcelNotFound extends Error {
  constructor(itemCode: string) {
    super(
      `Colis Privé knows no parcel ${itemCode} for that postal code; check the number and ` +
        `the delivery address's postal code`,
    );
    this.name = "ParcelNotFound";
  }
}

/**
 * Colis Privé answered something other than 2xx or its not-found redirect. A
 * 429 or 503 may say, in `Retry-After`, how long to stay away;
 * `retryAfterSeconds` holds that, or null when it did not say.
 */
export class HttpError extends Error {
  constructor(readonly status: number, readonly retryAfterSeconds: number | null) {
    super(`Colis Privé answered HTTP ${status}`);
    this.name = "HttpError";
  }
}

/**
 * The parcel number alone. Links from some shops carry the postal code too,
 * as `770000000001B1000`; the page wants the number and the postal code apart.
 */
export function parcelNumber(code: string): string {
  const c = code.replace(/\s+/g, "").toUpperCase();
  return /^(\d{8,})B\d{4,5}$/.exec(c)?.[1] ?? c;
}

/** The request URL for one parcel. */
export function trackUrl(itemCode: string, postalCode: string, language: Language = "EN"): string {
  const q = new URLSearchParams({
    numColis: parcelNumber(itemCode),
    cp: postalCode.replace(/\s+/g, "").toUpperCase(),
    lang: language.toLowerCase(),
  });
  return `${COLISPRIVE_TRACK_PAGE}?${q}`;
}

const OUT = new RegExp(
  [
    "being delivered",
    "out for delivery",
    "on (its|the) way to you",
    "en cours de (distribution|livraison)",
    "onderweg naar (jou|u)\\b",
    "wordt (vandaag )?(bezorgd|geleverd)",
  ].join("|"),
  "i",
);
const RETURNING = new RegExp(
  [
    "return(ed|ing)? to (the )?sender",
    "being returned",
    "retour(né)? (vers|à|chez) (l['’])?expéditeur",
    "retourné",
    "terug naar (de )?(afzender|webshop|verzender)",
    "teruggestuurd",
  ].join("|"),
  "i",
);
/** With the sender again, or about to be. */
const TO_SENDER =
  /delivered to (the )?sender|livré (à|chez) (l['’])?expéditeur|(geleverd|bezorgd) (aan|bij) de afzender/i;
/**
 * Fetched or delivered, as something that has happened. "Will be delivered",
 * "could not be delivered" and "ready to be collected" must not match: `done`
 * ends the follow, while a status missed here only keeps it looking.
 */
const PICKED_UP = new RegExp(
  [
    "(has been|was) (successfully )?(picked up|collected)",
    "a (bien )?été (retiré|récupéré)",
    "(is|werd) (succesvol )?(opgehaald|afgehaald)",
  ].join("|"),
  "i",
);
const PICKUP = new RegExp(
  [
    "relais",
    "pick-?up point",
    "collection point",
    "parcel ?shop",
    "locker",
    "consigne",
    "point retrait",
    "afhaalpunt",
    "ophaalpunt",
    "pakketpunt",
  ].join("|"),
  "i",
);
/** See {@link PICKED_UP}; handed to Colis Privé itself is not delivered either. */
const DELIVERED = new RegExp(
  "(" + [
    "^delivered",
    "(has been|was) (successfully )?delivered",
    "^livré",
    "(a (bien )?été|est) livré",
    "^(geleverd|bezorgd|afgeleverd)",
    "\\b(is|werd) (succesvol )?(geleverd|bezorgd|afgeleverd)",
  ].join("|") + ")(?!e? (to|à|aan) colis privé)",
  "i",
);

/**
 * The tracker's phase for Colis Privé's status, read from its words in
 * English, French or Dutch. Colis Privé gives no step code; a status it words
 * in a way not foreseen here counts as in transit, which only paces the
 * follow more slowly.
 */
export function phaseOf(text: string): Phase {
  if (TO_SENDER.test(text)) return DELIVERED.test(text) ? "done" : "returning";
  if (RETURNING.test(text)) return "returning";
  if (PICKED_UP.test(text)) return "done";
  if (OUT.test(text)) return "out_for_delivery";
  if (PICKUP.test(text)) return "at_pickup_point";
  if (DELIVERED.test(text)) return "done";
  return "in_transit";
}

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "’",
  eacute: "é",
  egrave: "è",
  ecirc: "ê",
  euml: "ë",
  agrave: "à",
  acirc: "â",
  ccedil: "ç",
  icirc: "î",
  iuml: "ï",
  ocirc: "ô",
  ucirc: "û",
  ugrave: "ù",
};

/** Text of an HTML fragment: tags dropped, entities decoded, white space collapsed. */
export function textOf(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? m;
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return String.fromCodePoint(n);
    })
    .replace(/[\s\u200b]+/g, " ")
    .trim();
}

/** The text of the `tdText` cell after a `<div class="<name>">`, or null. */
function cell(html: string, name: string): string | null {
  const m = new RegExp(
    `<div class="${name}">\\s*<div class="tdTitre">[\\s\\S]*?</div>\\s*` +
      `<div class="tdText">([\\s\\S]*?)</div>`,
  ).exec(html);
  return m ? textOf(m[1]) : null;
}

/** `DD/MM/YYYY`, with a time if Colis Privé ever gives one, as `YYYY-MM-DD[THH:MM]`. */
function stampOf(raw: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?$/.exec(raw);
  if (!m) return null;
  const [, d, mo, y, h, mi] = m;
  return h ? `${y}-${mo}-${d}T${h}:${mi}` : `${y}-${mo}-${d}`;
}

/**
 * Read one tracking page. Throws {@link ParcelNotFound} on a page without a
 * parcel. The address block (`divDesti`) is never read.
 */
export function parsePage(html: string, itemCode: string): ParcelReading {
  if (!html.includes('id="ctl00_CDC_pnResultatColis"')) throw new ParcelNotFound(itemCode);

  const title = /<h1 class="box-title">[\s\S]*?<span>([\s\S]*?)<\/span>/.exec(html);
  const sender = title ? textOf(title[1]) : "";
  const number = cell(html, "divColis")?.replace(/\s+/g, "");
  const status = cell(html, "divStatut") ?? "";

  const events: TrackedEvent[] = [];
  for (const row of html.matchAll(/<tr\s+class="bandeauText">([\s\S]*?)<\/tr>/g)) {
    const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => textOf(c[1]));
    const at = stampOf(cells[0] ?? "");
    if (at && cells[1]) events.push({ at, location: null, text: cells[1] });
  }
  const text = status || events[0]?.text || "";

  return {
    itemCode: number || parcelNumber(itemCode),
    sender: sender || null,
    phase: phaseOf(text),
    text,
    events,
  };
}

export type FetchFn = (url: string) => Promise<Response>;

/**
 * Fetch and read one parcel. `fetchFn` must not follow redirects: a redirect
 * is how Colis Privé says it knows no such parcel.
 */
export async function trackParcel(
  itemCode: string,
  postalCode: string,
  language: Language,
  fetchFn: FetchFn,
): Promise<ParcelReading> {
  const res = await fetchFn(trackUrl(itemCode, postalCode, language));
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel();
    throw new ParcelNotFound(parcelNumber(itemCode));
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new HttpError(res.status, parseRetryAfter(res.headers.get("retry-after")));
  }
  return parsePage(await res.text(), itemCode);
}

/**
 * Seconds until the next look, by phase. Colis Privé gives days, not times,
 * and no window, so there is little to gain from looking often: hourly in
 * transit and at a pickup point, every 15 minutes on the day it is out for
 * delivery, to see it arrive.
 */
export function nextCheckSeconds(phase: Phase): number | null {
  switch (phase) {
    case "done":
      return null;
    case "out_for_delivery":
      return 900;
    default:
      return 3600;
  }
}
