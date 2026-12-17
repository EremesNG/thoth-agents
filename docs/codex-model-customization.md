# Codex Model Customization

Choose the model and reasoning effort in **Codex**, not in the thoth-agents
model editor. The ambient session is the root. Worker and Oracle are native
assignments, not custom agents with generated model defaults.

1. Select a model and effort available to your account in the native session.
2. For a different assignment setting, specify the requested model and effort
   and check that the active native tool supports those overrides. If it does
   not, report the limitation rather than silently substituting another model
   or reducing effort.
3. Verify the effective settings in Codex. Host policy and model availability
   still apply. A different model does not establish independent identity or
   enforce read-only access.

The CLI `model --harness=codex` operation and role-default restoration are no
longer a configuration path. The installer does not transfer preferences from
legacy role TOMLs. Review any preserved files before choosing native settings;
see [assisted setup and legacy files](codex-install.md#2-assisted-setup-and-legacy-files).
