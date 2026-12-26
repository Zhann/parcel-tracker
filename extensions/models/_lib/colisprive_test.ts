import { assert, assertEquals, assertRejects, assertThrows } from "jsr:@std/assert@1.0.13";
import {
  HttpError,
  nextCheckSeconds,
  ParcelNotFound,
  parcelNumber,
  parsePage,
  phaseOf,
  textOf,
  trackParcel,
  trackUrl,
} from "./colisprive.ts";

/**
 * Colis Privé's Dutch tracking page for a parcel out for delivery, with its
 * scripts and view state dropped and the number and address made up.
 */
const page = await Deno.readTextFile(
  new URL("../fixtures/colisprive_out_for_delivery.html", import.meta.url),
);
const CODE = "770000000001";

Deno.test("parsePage reads a parcel out for delivery", () => {
  const p = parsePage(page, CODE);
  assertEquals(p.itemCode, CODE);
  assertEquals(p.sender, "AMAZON BE");
  assertEquals(p.phase, "out_for_delivery");
  assertEquals(p.text, "Jouw pakket is onderweg naar jou.");
  assertEquals(p.events.length, 4);
  assertEquals(p.events[0], {
    at: "2026-12-19",
    location: null,
    text: "Jouw pakket is onderweg naar jou.",
  });
  assertEquals(p.events.at(-1), {
    at: "2026-12-18",
    location: null,
    text: "Jouw pakket wordt klaargemaakt door de webshop en wordt binnenkort overgeleverd " +
      "aan Colis Privé.",
  });
});

Deno.test("nothing of the delivery address survives the parse", () => {
  assert(page.includes("VOORBEELDSTRAAT"), "the fixture shows an address");
  const kept = JSON.stringify(parsePage(page, CODE));
  for (const leak of ["VOORBEELDSTRAAT", "BRUSSEL", "1000", "Bezorgadres"]) {
    assert(!kept.includes(leak), `${leak} leaked`);
  }
});

Deno.test("a page without a parcel is not found", () => {
  assertThrows(() => parsePage("<html><body>Pakketnummer</body></html>", CODE), ParcelNotFound);
});

Deno.test("parcelNumber drops the postal code some links carry, and only that", () => {
  assertEquals(parcelNumber("770000000001B1000"), CODE);
  assertEquals(parcelNumber(" 770 000 000 001 "), CODE);
  assertEquals(parcelNumber("770000000001b75001"), CODE);
  assertEquals(parcelNumber("CP12345678B1000X"), "CP12345678B1000X");
});

Deno.test("trackUrl asks for the number and postal code apart", () => {
  assertEquals(
    trackUrl("770000000001B1000", "1000", "NL"),
    "https://www.colisprive.com/moncolis/pages/detailColis.aspx" +
      "?numColis=770000000001&cp=1000&lang=nl",
  );
});

Deno.test("phaseOf reads Colis Privé's words in English, French and Dutch", () => {
  const cases: [string, string][] = [
    ["Your package has been prepared by your webmerchant.", "in_transit"],
    ["Votre colis est arrivé sur notre agence régionale de distribution.", "in_transit"],
    ["Your parcel is being delivered by the driver.", "out_for_delivery"],
    ["Votre colis est en cours de distribution par le livreur", "out_for_delivery"],
    ["Jouw pakket is onderweg naar jou.", "out_for_delivery"],
    ["Your parcel has been delivered.", "done"],
    ["Votre colis a été livré.", "done"],
    ["Jouw pakket is geleverd.", "done"],
    ["Votre colis est disponible dans votre point relais.", "at_pickup_point"],
    ["Jouw pakket ligt klaar in het afhaalpunt.", "at_pickup_point"],
    ["Votre colis a été retiré au point relais.", "done"],
    ["Jouw pakket is opgehaald in het afhaalpunt.", "done"],
    ["Your parcel is being returned to the sender.", "returning"],
    ["Jouw pakket wordt teruggestuurd naar de webshop.", "returning"],
    ["Votre colis a été livré à l'expéditeur.", "done"],
    ["Something nobody foresaw.", "in_transit"],
  ];
  for (const [text, phase] of cases) assertEquals(phaseOf(text), phase, text);
});

Deno.test("phaseOf only ends a follow on something that has happened", () => {
  const cases: [string, string][] = [
    // Colis Privé's first status for a new parcel, in full.
    [
      "Your package has been prepared by your webmerchant. It will soon be delivered to " +
      "Colis Privé.",
      "in_transit",
    ],
    ["Your parcel has been delivered to Colis Privé.", "in_transit"],
    ["Your parcel will be delivered tomorrow.", "in_transit"],
    ["Your parcel could not be delivered.", "in_transit"],
    ["Your parcel has not been delivered.", "in_transit"],
    ["Votre colis sera livré demain.", "in_transit"],
    ["Votre colis n'a pas pu être livré.", "in_transit"],
    ["Votre colis n'a pas été livré.", "in_transit"],
    ["Jouw pakket kon niet worden geleverd.", "in_transit"],
    ["Jouw pakket is niet geleverd.", "in_transit"],
    ["Your parcel has not been collected from the pickup point.", "at_pickup_point"],
    ["Votre colis n'a pas été retiré au point relais.", "at_pickup_point"],
    ["Jouw pakket kan worden opgehaald in het afhaalpunt.", "at_pickup_point"],
    ["Your parcel will be delivered to the sender.", "returning"],
    ["Votre colis sera livré à l'expéditeur.", "returning"],
    ["Your parcel has been successfully delivered.", "done"],
    ["Votre colis a bien été livré.", "done"],
    ["Your parcel has been collected from the pickup point.", "done"],
    ["Your parcel has been delivered to the sender.", "done"],
    ["Jouw pakket is bezorgd bij de afzender.", "done"],
  ];
  for (const [text, phase] of cases) assertEquals(phaseOf(text), phase, text);
});

Deno.test("textOf drops tags and decodes entities", () => {
  assertEquals(textOf(" A&amp;B<br />&#233;t&eacute;&#160;x\n  y "), "A&B été x y");
});

Deno.test("a redirect is a parcel Colis Privé does not know", async () => {
  await assertRejects(
    () =>
      trackParcel(CODE, "1000", "EN", () =>
        Promise.resolve(
          new Response(null, { status: 302, headers: { location: "/moncolis/Default.aspx" } }),
        )),
    ParcelNotFound,
  );
});

Deno.test("an error answer keeps its status and Retry-After", async () => {
  const err = await assertRejects(
    () =>
      trackParcel(
        CODE,
        "1000",
        "EN",
        () =>
          Promise.resolve(new Response("busy", { status: 429, headers: { "retry-after": "600" } })),
      ),
    HttpError,
  );
  assertEquals(err.status, 429);
  assertEquals(err.retryAfterSeconds, 600);
});

Deno.test("trackParcel reads the page it fetched", async () => {
  const urls: string[] = [];
  const p = await trackParcel(CODE, "1000", "NL", (url) => {
    urls.push(url);
    return Promise.resolve(new Response(page, { headers: { "content-type": "text/html" } }));
  });
  assertEquals(p.phase, "out_for_delivery");
  assertEquals(urls, [trackUrl(CODE, "1000", "NL")]);
});

Deno.test("nextCheckSeconds looks hourly, every 15 minutes out for delivery, and stops when done", () => {
  assertEquals(nextCheckSeconds("in_transit"), 3600);
  assertEquals(nextCheckSeconds("at_pickup_point"), 3600);
  assertEquals(nextCheckSeconds("returning"), 3600);
  assertEquals(nextCheckSeconds("out_for_delivery"), 900);
  assertEquals(nextCheckSeconds("done"), null);
});
