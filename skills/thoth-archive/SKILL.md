---
name: thoth-archive
description: Applies declared .thoth/specs deltas and archives substantial SDD changes after an independent Oracle PASS and successful archive-stage validation.
license: MIT
compatibility: Requires Node.js >=22.19 and installed sibling thoth-sdd skill.
metadata:
  author: thoth-agents
  version: "2.0"
---

# Thoth Archive

Root archives only after the implementation writer has terminated and a current
independent Oracle PASS covers the record's named risks and regressions in what
they touch. The first final judgment uses a fresh Oracle; retries follow
`thoth-sdd`'s bounded same-gate retry rule. Complete `## Verification`
with the unchanged, matching PASS envelope, evidence for every accepted outcome,
reviewed source hashes, and `**Archive**: READY`. For every affected canonical
spec, record a SHA-256 `Source` baseline or an explicit `absent` entry. Structural
validation does not replace Oracle approval. Do not create a separate report.

Run the sibling validator with `--change .thoth/changes/<id>.md --through archive`,
then run:

```text
node "<skill-dir>/scripts/archive.mjs" --change .thoth/changes/<id>.md --date YYYY-MM-DD --json
```

The script revalidates at the `archive` stage, applies only declared requirement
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
