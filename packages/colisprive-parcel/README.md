# @zhann/colisprive-parcel

Follows a Colis Privé parcel until it is delivered or picked up, in Belgium or France.

It reads Colis Privé's own tracking page, needs no account or API key, and never writes the delivery
address the page shows: the parse reads only the sender's name, the parcel number, the status and
the timeline.

Unofficial: not made by, endorsed by or affiliated with Colis Privé or Paack. It is meant for
following your own parcels, which Colis Privé's terms allow ("usage personnel et privé"); see
[Colis Privé's terms](#colis-privés-terms) below.

For bpost, DHL or PostNL parcels, pull `@zhann/bpost-parcel`, `@zhann/dhl-parcel` or
`@zhann/postnl-parcel` instead (or as well); they show the same report.

## Follow a parcel

Colis Privé answers only for the parcel number together with the delivery address's postal code. A
number with the postal code stuck on, as some shops' links carry it (`770000000001B1000`), is fine.

```bash
swamp extension pull @zhann/colisprive-parcel
swamp workflow run @zhann/follow-colisprive-parcel \
  --input code=<parcel number> --input postcode=<postal code> --input label=<name>
```

The `@zhann/follow-colisprive-parcel` workflow looks once, so a wrong number or postal code fails
straight away, then keeps looking until the parcel is delivered or picked up. `--input language=NL`
(or `FR`) asks for Colis Privé's texts in that language.

## Pacing

Colis Privé gives events by day, without a time, and no delivery window, so `follow` looks hourly in
transit and at a pickup point, and every 15 minutes once the parcel is out for delivery. A failed
look is tried again 5 minutes later, or after Colis Privé's `Retry-After` when that is longer; a
parcel Colis Privé does not know, or 30 failed looks in a row, end the follow. The run lasts as long
as the parcel's journey (`maxHours`, 120 by default). Every request says who is asking:
`parcel-tracker/<version> (+https://github.com/zhann/parcel-tracker)`.

Colis Privé gives no step code, so the phase is read from its words, in English, French or Dutch. A
status worded in a way not foreseen counts as in transit, which only paces the follow more slowly.

## Where is it now?

Each parcel is a behavior named `colisprive-<number>`. `snapshot` looks once and prints the
`@zhann/parcel-report` report, which comes with this package as a dependency and runs after every
method:

```bash
swamp behavior run colisprive-<number> snapshot
```

```text
## Books — out for delivery

Your parcel is being delivered by the driver.

- **Checked** 15:26 · not following

### Timeline

- 19/12 · Your parcel is being delivered by the driver.
- 19/12 · Your parcel is well received by a Colis Privé branch. It will be sent to its final destination.
- 19/12 · Your parcel has arrived at our regional distribution office.
- 18/12 · Your package has been prepared by your webmerchant. It will soon be delivered to Colis Privé.
```

The `status` resource holds everything behind the report:

```bash
swamp report get @zhann/parcel-report --behavior colisprive-<number> --markdown
swamp data query 'modelType == "@zhann/colisprive-parcel" && specName == "status"' \
  --select content --json
```

Hide a delivered parcel with `swamp behavior run colisprive-<number> archive`.

## Colis Privé's terms

Colis Privé's Belgian legal notice forbids using its site "à d'autres fins que pour usage personnel
et privé, dans un but non commercial", and its terms list following a parcel by number and postal
code as a free service. So:

- **Your own parcels only**, for yourself, not for a business.
- **Don't pass the data on**: no sharing the report, no feeding it into a service for others.

Its terms also forbid anything that slows the site down; keep the pacing as it is. The tracking
host's `robots.txt` disallows every path for crawlers. This is not a crawler, but Colis Privé may
still block clients of its tracking page.

Colis Privé becomes Paack from January 2027. It says tracking stays available "dans les conditions
habituelles", but if the page moves or changes, this package stops reading it until it is updated.

This is a summary, not legal advice. The full reading is in the repository's
[docs/research/colisprive-tos.md](https://github.com/zhann/parcel-tracker/blob/main/docs/research/colisprive-tos.md).

## Upgrade

Run `swamp extension update` with no name. It updates every extension the repo has pulled, so this
package and `@zhann/parcel-report` move up together, and it asks nothing:

```bash
swamp extension update --check   # what is behind
swamp extension update
```

Pulling or updating `@zhann/colisprive-parcel` by name upgrades this package only. The report stays
at the version it had until it is pulled or updated by its own name.

## Keep the datastore local

The data says where you live and when you are home. Keep the repo on its local datastore rather than
a shared one.
