# Thoth workflow skills

This directory is the canonical source for the six cooperating workflow skills:
`thoth-init`, `thoth-sdd`, `thoth-constitution`, `thoth-archive`, `plan-reviewer`,
and `final-verifier`. The full plugin exposes them in each supported harness.

## Use without the plugin

1. Put all six skill directories under one skills root that your harness loads.
   Copy whole directories, preserving templates, references, scripts, and sibling
   paths. Use Node.js >=22.19 to run the bundled validators and archive command.
2. For a new project, start with [thoth-init](thoth-init/SKILL.md). It does not
   replace existing governance. Then start [thoth-sdd](thoth-sdd/SKILL.md) and
   explicitly follow its skills-only guidance where the project permits it.
3. Use native delegation when available and permitted, not named Thoth agents.
   Otherwise do direct work. For substantial changes, use [final-verifier](final-verifier/SKILL.md)
   with a fresh native reviewer or a permitted, documented self-review, then
   [thoth-archive](thoth-archive/SKILL.md) with the matching explicit mode. Plan
   review advice is optional and never supplies Oracle approval or user consent.

The full plugin always requires an independent Oracle to close substantial work.
The skills-only receipt is not an Oracle verdict; existing stricter project rules
still apply. None of the standalone steps needs plugin hooks, progress tools,
external skills, or network access for the workflow scripts.

External skills (`simplify`, `tdd`, `progressive-context-router`, and `grill-me`)
are not copied here. Full-plugin installation handles them; do not provision
skills during an active SDD phase.
