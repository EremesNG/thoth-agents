# Codex Surface Validation

Restart Codex after installation. Check native activation separately from any
assisted CLI setup. These are expected observations, not a live test result.

| Surface | Expected state |
| --- | --- |
| `/plugins` | `thoth-agents@thoth-plugins` installed and enabled from `EremesNG/thoth-plugins` |
| Skills | Six packaged workflow skills; check the four external skills separately after assisted setup |
| `/hooks` | Trusted `SessionStart` and `PostToolUse` handlers; Node >=22.19 on Codex's PATH |
| Native session | Root instructions active; Worker and Oracle instructions available for native assignments |
| Global files | No new role TOMLs, global `AGENTS.md` block, request-input override or thread tuning required; CLI trust writes only with consent |
| Project `.thoth/` | `$thoth-init` creates only missing governance and preserves existing content on rerun |

For read-only diagnostics:

```bash
npx thoth-agents@latest status --harness=codex
npx thoth-agents@latest doctor --agent=codex
```

A missing CLI completion record is not proof that the native plugin is absent.
Check modified or untrusted handlers in `/hooks`. Inspect any preserved legacy
files, especially duplicate root instructions, before relying on the session.
See [installation and recovery](codex-install.md#2-assisted-setup-and-legacy-files).

## Known enforcement gaps

- A simple lookup should need no child. To check delegation, explicitly request
  a bounded task and verify the terminal result against the native spawn ID or
  task path. Do not rely on a role label, mailbox event or custom `agent_type`.
- Oracle must be independent and instructed not to mutate, delegate or approve
  its own work. That instruction is not technical isolation. Reject mutation,
  unverifiable attribution or missing required controls.
- For a gate, verify the verdict and record binding separately from identity.
  If no verdict is delivered, use the bundled validator on the original result;
  never treat an invalid verdict as absent. See [gate delivery](codex-install.md#delegation-and-proportional-sdd).
