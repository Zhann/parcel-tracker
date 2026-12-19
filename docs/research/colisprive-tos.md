# Colis Privé terms vs. the parcel tracker

Does following a Colis Privé parcel through its public tracking page break
Colis Privé's terms, and would publishing `@zhann/colisprive-parcel`?

All pages were fetched on **2026-12-19**. Colis Privé becomes Paack from
January 2027 (see [§6](#6-paack)), so re-check before relying on this.

> **Not legal advice.** This compares the project with the text Colis Privé
> publishes. It is not a lawyer's opinion. For anything past personal use, ask
> a lawyer or Colis Privé.

## Verdict

- **Personal use is explicitly allowed.** The Belgian legal notice forbids use
  "à d'autres fins que pour usage personnel et privé, dans un but non
  commercial", and the terms (CGU 5.1) list "Suivre un Colis en renseignant un
  numéro de Colis et son code postal" as a free service needing no account.
- **Automated access is not addressed.** Nothing on bots, scraping, extraction
  or database rights. The nearest clause, CGU 6.5(i), forbids "tout acte de
  nature à interrompre, suspendre, ralentir ou empêcher le fonctionnement du
  Site et des Services"; an hourly look at one page does none of that.
- **robots.txt on the tracking host disallows everything** for every crawler.
  That is a stronger signal than PostNL's path-only disallow (see below).
- **Publishing the extension is defensible but greyer than PostNL's.** The
  package holds no data and no Colis Privé content (the fixture is scrubbed and
  is not shipped), and each user follows only their own parcels. What is left
  is the blanket robots.txt, the trademark clauses (the package uses the name
  only to say which carrier it reads), and the coming move to Paack.
- **Company or commercial use is forbidden**: "dans un but non commercial".

## What the project does

- It sends `GET`s to
  `https://www.colisprive.com/moncolis/pages/detailColis.aspx?numColis=<number>&cp=<postal code>&lang=<xx>`,
  without cookies, with `accept: text/html` and a User-Agent naming the client,
  its version and the repository
  ([`extensions/models/_lib/colisprive.ts`](../../extensions/models/_lib/colisprive.ts),
  [`extensions/models/colisprive_parcel.ts`](../../extensions/models/colisprive_parcel.ts)).
  It does not follow redirects: a redirect to the search page is how Colis
  Privé answers for a wrong number or postal code, and the follow stops on it.
- It looks every 3600 s in transit and at a pickup point, every 900 s once out
  for delivery, retries a failure after 300 s (or Colis Privé's
  `Retry-After`), and stops when the parcel is delivered or picked up
  (`nextCheckSeconds`). Each behavior instance follows one parcel.
- The page shows the delivery address (street, postal code, town). The parse
  never reads that block: it keeps the sender's name, the parcel number, the
  status text and the dated timeline, and nothing else.
- It never posts the page's forms (rescheduling, complaints).

## Findings per source

### 1. robots.txt

`https://www.colisprive.com/robots.txt`, the tracking host:

```text
User-agent: *
Disallow: /
```

`colisprive.be` and `colisprive.fr` disallow only a few paths (their legal
pages, `/wp-admin/`) and do not touch tracking. robots.txt is a crawler
convention, not terms: "These rules are not a form of access authorization"
([RFC 9309 §1](https://www.rfc-editor.org/rfc/rfc9309.txt)), and the tracker
is not a crawler; it looks up one known parcel. Still, a blanket disallow on
the host is a plain signal that Colis Privé wants no automated clients there.

### 2. Which terms govern the tracking page

The tracking page (`www.colisprive.com/moncolis/`) links no terms of its own;
it is embedded in `colisprive.be` and `colisprive.fr` as an iframe. The
Belgian pages were read:

- <https://colisprive.be/mentions-legales/> ("En vigueur au 2 août 2024.")
- <https://colisprive.be/cgu/> ("En vigueur au 2 août 2024.")
- <https://colisprive.be/politique-de-confidentialite/> (updated 26-08-2026)

Both define the "Site" as colisprive.be, so neither expressly covers the
`colisprive.com` host. The French legal pages answered HTTP 403 and were not
read.

### 3. Legal notice and terms

- Use: "à d'autres fins que pour usage personnel et privé, dans un but non
  commercial, est strictement interdit".
- CGU 5.1: tracking by "un numéro de Colis et son code postal" is free and
  needs no account.
- CGU 6.1: "ne pas utiliser le Site à des fins autres que celles pour
  lesquelles il a été conçu."
- CGU 6.5(i): no act "de nature à interrompre, suspendre, ralentir ou empêcher
  le fonctionnement du Site et des Services".
- Trademarks and content: "la propriété exclusive de la société Colis Privé
  Group"; CGU 8.2 forbids "Toute reproduction ou utilisation de ces marques"
  without prior consent; CGU 8.3 grants no licence. The package names Colis
  Privé only to say which carrier it reads, and copies no logo or page content.
- Blocking: CGU 4.3 reserves changing the site at any time; CGU 4.4 covers
  closing accounts. Nothing on blocking anonymous clients, which it can do
  anyway.
- Law: "Les CGU sont soumises au droit belge", before the courts of Brussels
  (CGU 11, 12).
- Automated access, scraping, databases: **not addressed**.

### 4. Privacy policy

Colis Privé keeps tracking data "9 mois à compter de la dernière action sur le
colis" and collects "le numéro de colis, le code postal associé au colis" from
the tracking form. Nothing about third-party clients.

### 5. Official API

None found for receivers. The terms describe tracking only through the web
form, and accounts for e-merchants and distributors.

### 6. Paack

Every page carries "Starting January 2027 … becomes Paack". Colis Privé's
announcement of 16 October 2026 says the new identity "sera progressivement
déployée à partir de janvier 2027" and "Pour les destinataires, les services
de livraison et de suivi des colis restent accessibles dans les conditions
habituelles". It names no new tracking URL. If the page moves or its markup
changes, the parse finds no parcel and the follow stops with "knows no
parcel"; fixing that means a new version of the package.

## Per scenario

| | Allowed | Forbidden | Grey |
|---|---|---|---|
| **1. Personal use** | "usage personnel et privé"; CGU 5.1 | — | robots.txt disallows the whole host |
| **2. Company use** | — | "dans un but non commercial" | — |
| **3. Publish `@zhann/colisprive-parcel`** | each user's own personal use; no data in the package | — | robots.txt; trademarks (name only); Colis Privé may block the client or ask for a takedown |
| **4. Share data, sell, customer-facing** | — | non-commercial only | — |

## Keeping it on the right side

- Keep the cadence and the stop on delivery and on unknown parcels.
- Never read the address block; never post the page's forms.
- Say in the README that it is unofficial, for your own parcels and not for a
  business, and that the data may not be passed on. (Done.)
- If Colis Privé or Paack objects, deprecate the package and stop.
