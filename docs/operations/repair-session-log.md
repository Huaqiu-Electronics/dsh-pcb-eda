# Repairing Session logs that refuse to load

## Symptom

DSH refuses to open one Session and reports:

```
failed to observe session "session-…": session "session-…" contains event type
"engineering/project-selected" (seq 3) unknown to this harness and not marked
ignorable; refusing to interpret the log — it was likely written by a newer harness
```

The rest of the app is fine; only Sessions that recorded a KiCad project choice
are affected.

## Cause

Until 2026-12-13 the engineering workbench persisted a Session's project binding
as a DSH Session event, `engineering/project-selected`. A harness build only
reads event types from the catalogue it was released with, and the desktop
product consumes *published* harness packages, so that type never reached the
running app. A build that meets an unknown record refuses the **whole** log
unless the record carries `ignorable: true` — which the production
`Session.append()` cannot set.

The plugin no longer writes such events (see
`packages/dsh-engineering-workbench/src/context/binding.ts`). This page is about
the logs that already exist.

## Repair

```
node scripts/repair-session-log.mjs <sessions-root> --dry-run   # look first
node scripts/repair-session-log.mjs <sessions-root>             # then repair
```

- `<sessions-root>` is the `sessions` directory, e.g.
  `%USERPROFILE%\.huaqiu-eda\sessions` on Windows or `~/.huaqiu-eda/sessions` on
  macOS. A single log file is accepted too.
- The script walks `*.jsonl` and `*.jsonl.zstd` and stamps the offending records
  `ignorable: true`. Order, sequence numbers, payloads, encoding and the header
  frame are preserved, and the first `<file>.bak` is kept as the pristine copy.
- `--types engineering/` (the default) selects the record prefixes to neutralize;
  pass a comma-separated list to widen or narrow it.

Closed-app only: DSH appends to these files while it runs.

## Requirements

- Node 22 or newer.
- The `zstd` command line tool for a `.zstd` root (`DSH_ZSTD=<path>` overrides
  the binary). Node's built-in zstd decodes only the first frame of these
  artifacts, so the script refuses compressed logs without the real tool instead
  of silently truncating them.

## What it does not do

- It does not migrate the *binding* into the new record. A repaired Session opens
  with no stored binding and therefore resolves from the workspace's last-active
  project, which is the same answer the workspace default would give.
- It does not touch the harness catalogue. The Session log format stays the
  harness's; nothing engineering-specific belongs in it.

## Verify

Open the Session in DSH. The conversation is back; the workbench shows the
workspace's active project and re-records a binding on the next explicit
selection.
