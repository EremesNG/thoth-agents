---
name: thoth-archive
description: Applies declared .thoth/specs deltas and archives substantial SDD changes after focused checks, independent Oracle PASS or explicit standalone PASS, with archive-stage validation.
license: MIT
compatibility: Requires Node.js >=22.19 and installed sibling thoth-sdd skill.
metadata:
  author: thoth-agents
  version: "2.0"
---

# Thoth Archive

Root archives only after implementation is finished, any delegated writer has
terminated, and all applicable checks pass. When review is required, a current
[final-verifier](../final-verifier/SKILL.md) PASS must cover the record's named
risks and regressions in what they touch. Complete
`## Verification` with evidence for every accepted outcome (rows may group
outcomes), reviewed sources, and `**Archive**: READY`. For every affected
canonical spec keep a SHA-256 `Source` baseline or an explicit `absent` entry.
Structural validation does not establish provenance, scope, or authorization.
Do not create a separate report.

**Full plugin (default):** For a declared `root-focused` record with low risk,
exactly `- None.` under Risks and no independent review requirement, require
focused evidence without an Oracle marker, envelope, or verdict. A missing
or failed Oracle never enables this route. Otherwise require independent Oracle PASS with the
unchanged, matching PASS envelope. The first judgment uses a fresh Oracle; retries follow
`thoth-sdd`'s bounded same-gate retry rule. Run without a mode flag:

```text
node "<skill-dir>/scripts/archive.mjs" --change .thoth/changes/<id>.md --date YYYY-MM-DD --json
```

**Skills-only (explicit):** If governing rules allow, use the same command with
`--review-mode standalone-native` or `--review-mode standalone-self`, matching
`**Final review mode**:` in Decisions and the current `thoth-standalone-review`
PASS receipt in Verification. No Oracle marker or fence belongs in this record.
See the [receipt and review rules](../final-verifier/SKILL.md#skills-only-native-or-documented-self-review).
Never use a standalone flag to recover from missing or failed Oracle approval.

For a Git Oracle record the script also rechecks the [committed candidate](../thoth-sdd/references/phases/verify.md#bind-the-committed-candidate).
If it changed, stop and reverify the affected work before a fresh judgment.

In either mode the script validates at the `archive` stage, applies only declared requirement
deltas to `.thoth/specs/<capability>/spec.md`, and moves the unchanged record to
`.thoth/changes/archive/YYYY-MM-DD-<id>.md`. `--project <repository-root>` is
optional; it must match the record's project. JSON reports the change ID, archived
record path, and updated capabilities. Convert legacy active records to the flat
layout before final verification; historical archives are not changed.

Symlinked paths and collisions with a flat archive file or legacy archive
directory are refused. Handled failures roll back the move and spec updates.
Forced termination is not crash-atomic: inspect any retained
`.thoth/.archive-transaction/recovery.json` alongside the actual files before
recovery; it is a filesystem aid, not workflow state.
