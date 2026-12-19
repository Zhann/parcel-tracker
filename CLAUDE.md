# Parcel tracker

Swamp workflow that follows a bpost (or DHL, PostNL, or Colis Privé) parcel to the doorstep, with a terminal view of its stops left and ETA. The datastore stays local, so parcel data never leaves this machine.

Hosted on GitHub at <https://github.com/zhann/parcel-tracker>; issues and pull
requests live there, and `gh` works against it. Branches are named
`<issue-number>-short-description` (no issue: a short description), and work
lands on `main` through a pull request whose body starts with `Closes #<n>` or
`Ref #<n>`. Keep history linear: rebase, don't merge. CI
(`.github/workflows/ci.yml`) runs `deno task check` and `deno task test` on every
pull request and on `main`.

## Layout

- `extensions/models/bpost_parcel.ts` — the `@zhann/bpost-parcel` behavior:
  `snapshot`, `follow`, `archive`, `unarchive`.
- `extensions/models/_lib/bpost.ts` — the two bpost endpoints and the
  allow-list parse. Nothing about the receiver (name, street, coordinates) is
  ever written; keep it that way, and keep fixtures scrubbed.
- `extensions/models/dhl_parcel.ts` — the `@zhann/dhl-parcel` behavior, same
  methods; asks DHL's tracking API with `DHL_API_KEY` from the `default` vault.
- `extensions/models/_lib/dhl.ts` — DHL's endpoint and allow-list parse, and
  one shipment's pace by phase. Same rule: nothing about the receiver is
  written, and only the town of a location.
- `extensions/models/postnl_parcel.ts` — the `@zhann/postnl-parcel` behavior,
  same methods; no key, but PostNL answers only for barcode, country and postal
  code, and the country is read from the postal code's shape when it can be.
- `extensions/models/_lib/postnl.ts` — the endpoint PostNL's tracking page
  uses, the allow-list parse and the pace by phase. Same rule: nothing about the
  receiver is written (not even the e-mail and phone hashes), and of the sender
  only its company name.
- `extensions/models/colisprive_parcel.ts` — the `@zhann/colisprive-parcel`
  behavior, same methods; no key, and Colis Privé answers only for parcel
  number and postal code.
- `extensions/models/_lib/colisprive.ts` — Colis Privé's tracking page (HTML,
  no API), the parse and the pace by phase. Same rule: the page shows the
  delivery address and the parse never reads it; of the sender only its name.
- `extensions/models/_lib/quota.ts` — the DHL key's calls a day (`dailyBudget`,
  250), shared by all DHL shipments: every look is counted in its behavior's
  `calls` resource, follows stretch their pace to share what is left, and none
  looks once it is spent. Counts are not locked: follows that look in the same
  moment are covered, two snapshots racing for the day's last call are not.
- `extensions/models/_lib/status.ts` — the `status` schema every carrier writes,
  and the phases a parcel goes through.
- `extensions/models/_lib/http.ts` — HTTP helpers the carriers share. A carrier's
  lib never imports another carrier's, so no package ships another's code.
- `extensions/models/_lib/pace.ts` — pace and ETA from the round's stop counts.
- `extensions/models/_lib/format.ts` — times and words, shared by the report and the TUI.
- `extensions/reports/parcel_report.ts` — `@zhann/parcel-report`, the parcel at a
  glance after every method; what someone with the extension and no TUI reads.
- `workflows/workflow-follow-bpost-parcel.yaml` — snapshot, then follow.
- `workflows/workflow-follow-dhl-parcel.yaml` — the same for DHL.
- `workflows/workflow-follow-postnl-parcel.yaml` — the same for PostNL.
- `workflows/workflow-follow-colisprive-parcel.yaml` — the same for Colis Privé.
- `tui/` — the terminal view; it only talks to swamp through the CLI.
- `packages/<name>/` — one directory per published package: its `manifest.yaml`,
  and the `README.md` and `LICENSE` that ship with it. `packages_test.ts` checks
  the rules below.

## Validation

```bash
deno task check   # fmt, lint, type-check
deno task test    # no network
swamp workflow validate @zhann/follow-bpost-parcel
swamp workflow validate @zhann/follow-dhl-parcel
swamp workflow validate @zhann/follow-postnl-parcel
swamp workflow validate @zhann/follow-colisprive-parcel
```

Never point `.swamp.yaml` at a shared datastore.

## Publishing

Five packages go to swamp-club, each from `packages/<name>/manifest.yaml`, with
the `README.md` and `LICENSE` beside it:

- `@zhann/parcel-report` — the `@zhann/parcel-report` report and the libs it
  imports. A report name can live in only one installed package, so every carrier
  depends on this one rather than ship their own copy.
- `@zhann/bpost-parcel` — the bpost behavior and `@zhann/follow-bpost-parcel`.
- `@zhann/dhl-parcel` — the DHL behavior and `@zhann/follow-dhl-parcel`.
- `@zhann/postnl-parcel` — the PostNL behavior and `@zhann/follow-postnl-parcel`.
  PostNL's terms allow personal use only, and the README says so
  (docs/research/postnl-tos.md).
- `@zhann/colisprive-parcel` — the Colis Privé behavior and
  `@zhann/follow-colisprive-parcel`. Colis Privé's terms allow personal,
  non-commercial use only, and the README says so
  (docs/research/colisprive-tos.md).

Every carrier package lists `@zhann/parcel-report` under `dependencies`, and
none brings another carrier. Push `@zhann/parcel-report` first when it
changes: the dry run does not check that a dependency is on the registry. The
shared `_lib/` modules are bundled into every package that imports them, so a
change to `status.ts` or `format.ts` means a new version of every package.

Every workflow name and behavior type carries the `@zhann/` prefix, or the push
refuses it. A new version of a carrier package bumps `version` in its manifest
and `model.version` together, with an `upgrades` entry ending at that version.
Then follow the `swamp` skill's publishing guide: each push wants a review report
bound to the exact code.

<!-- BEGIN swamp managed section - DO NOT EDIT -->
# Project

This repository is managed with [swamp](https://github.com/swamp-club/swamp).

## Rules

1. **Search before you build.** When automating AWS, APIs, or any external service: (a) search community extensions with `swamp extension search <query>` — prefer `@swamp/*` official extensions first, (b) search local/installed types with `swamp behavior type search <query>`, (c) if a community extension exists, install it with `swamp extension pull <package>` instead of building from scratch, (d) extend an existing type if it covers the domain but lacks the method you need, (e) only create a custom extension behavior in `extensions/models/` as a last resort. Use the `swamp` skill for guidance. The `command/shell` behavior is ONLY for ad-hoc one-off shell commands, NEVER for wrapping CLI tools or building integrations.
2. **Extend, don't be clever.** When a behavior covers the domain but lacks the method you need, extend it with `export const extension` — don't bypass it with shell scripts, CLI tools, or multi-step hacks. One method, one purpose. Use `swamp behavior type describe <type> --json` to check available methods.
3. **Use the data model.** Once data exists in a behavior (via `lookup`, `start`, `sync`, etc.), reference it with CEL expressions. Don't re-fetch data that's already available.
4. **CEL expressions everywhere.** Wire behaviors together with CEL expressions. Always prefer `data.latest("<name>", "<dataName>").attributes.<field>` over the deprecated `model.<name>.resource.<spec>.<instance>.attributes.<field>` pattern.
5. **Verify before destructive operations.** Always `swamp behavior get <name> --json` and verify resource IDs before running delete/stop/destroy methods.
6. **Prefer fan-out methods over loops.** When operating on multiple targets, use a single method that handles all targets internally (factory pattern) rather than looping N separate `swamp behavior run` calls against the same behavior. Multiple parallel calls against the same behavior contend on the per-behavior lock, causing timeouts. A single fan-out method acquires the lock once and produces all outputs in one execution. Check `swamp behavior type describe` for methods that accept filters or produce multiple outputs.
7. **Extension npm deps are bundled; pin them.** Swamp's bundler inlines all npm packages (except zod) into extension bundles at bundle time. When the extension has a `deno.json`, the `deno.lock` beside it decides which versions are bundled; otherwise the registry's current release does. Always pin explicit versions in `npm:` and `jsr:` import specifiers (e.g., `npm:lodash-es@4.17.21`) — `swamp extension push` warns on unpinned and range specifiers.
8. **Reports for reusable data pipelines.** When the task involves building a repeatable pipeline to transform, aggregate, or analyze behavior output (security reports, cost analysis, compliance checks, summaries), create a report extension. Use the `swamp` skill for guidance.
9. **"Workflow" means a swamp workflow.** In this repository the word "workflow" (and "create/run/execute/validate/debug workflow", "automate", "orchestrate", "automated/nightly job") refers to a swamp workflow — a declarative YAML DAG of behavior-method steps authored via `swamp workflow create`. Load and follow the `swamp` skill for these requests. Do NOT interpret these as a request to build an agent task list, spin up worktrees, or schedule a cron/remote agent. Only use those orchestration mechanisms when the user explicitly names one (e.g. "task list", "subagent", "worktree", "cron", "remote agent") or explicitly asks you to do the work yourself step by step rather than author a swamp workflow.
10. **Use swamp, don't bypass it.** Always work through swamp commands — don't go around them with raw shell tools. Use `swamp data query` to find data, not `grep`/`find` on `.swamp/` files. Use behavior methods to interact with resources, not `curl`/`aws`/`gcloud`/`kubectl` when a behavior type already wraps that API — check with `swamp behavior type search`. Use `swamp help` for CLI discovery, not guesswork. Composing with swamp output is fine (e.g. piping `--json` through `jq`) — the anti-pattern is bypassing swamp entirely.
11. **Inspect reports after failures.** When a behavior method or workflow run fails, inspect its generated reports before retrying or changing definitions. Reports run even on failure and capture structured diagnostics — error messages, execution status, arguments, and data output pointers. Use `swamp report get @swamp/method-summary --model <model> --json` for method failures or `swamp report get @swamp/workflow-summary --workflow <workflow> --json` for workflow failures. Run `swamp help report get` to confirm current retrieval syntax.

## Skills

**IMPORTANT:** Always load swamp skills, even when in plan mode. The skills provide
essential context for working with this repository.

- `swamp` - Swamp CLI — behaviors, workflows, data, vaults, extensions, publishing, repos, reports, issues, and troubleshooting
- `swamp-getting-started` - Interactive onboarding for new swamp users

## Getting Started

If you were asked to read a task brief under `tasks/` (a file whose first
line is `<!-- swamp start brief v1 -->`), read that brief, then invoke the
`swamp-getting-started` skill and follow it from its brief entry point.

If the user is new to swamp or asks to get started, or a swamp command you
run shows this repository has no behaviors yet, invoke the
`swamp-getting-started` skill. It checks for existing behaviors itself and walks
new users through an interactive onboarding tutorial.

Otherwise, use the `swamp` skill to work with swamp behaviors.

## Commands

Use `swamp --help` to see available commands. For a machine-readable JSON
schema of the CLI (commands, options, arguments) intended for agent
consumption, run `swamp help [<command>...]` — e.g. `swamp help` returns
the full tree, and `swamp help behavior run` scopes to a subtree.

Behaviors (formerly models) are managed with `swamp behavior` — e.g.
`swamp behavior run <name> <method>` (or
`swamp behavior run @<type> <method> <name>` to run against a type
directly). Every `swamp model …` spelling remains supported.
<!-- END swamp managed section -->
