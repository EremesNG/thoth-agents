# Changelog

Upstream history is preserved separately in [UPSTREAM-CHANGELOG.md](UPSTREAM-CHANGELOG.md).

## [Unreleased]

## [0.2.0] - 2026-12-30

### Added

- Use any image model from Pi's registry as the default route on Pi 1.11 or later, including image models declared in `models.json`. Plugin configuration keeps priority, and a failed request is never sent to another provider.

## [0.1.1] - 2026-12-10

### Changed

- The README now credits the upstream pi-image-gen project by abhishek944 and installs the package directly, without a migration step from the upstream package.

## [0.1.0] - 2026-12-10

### Added

- Forked pi-image-gen as an optional Pi extension for image and sprite generation.
- Bundled the generation skills and a standalone MCP executable.
- Added paid-tier Gemini Nano Banana 3 to the bundled catalog with up to 8K output and native background modes, including transparent RGBA PNG generation and edits.
- Merged live Gemini and OpenRouter image models into setup and list, with offline catalog fallback and persistent model selection.
- Rendered `image_generate` and `sprite_generate` calls and results through the Thoth render kit (native Pi fallback without it), keeping inline image previews and saved paths.
- Collapsed `image_generate` success rows now lead with the saved path (relative to the session cwd when inside it, absolute otherwise, quoted when it contains spaces) so Orca and other terminals can open it; added `+N more`, the actual route and consistent route labels, removed the duplicated duration and the `(no error output)` placeholder on failures, and registered both tools with renderers at extension load so history renders as cards in frame mode.
- Themed `/image-gen` list, doctor and setup output, marking catalog and discovered models and showing discovery diagnostics.
- Published both tool definitions UI-only so subagent viewers can render them; refreshed on re-registration and withdrawn on session shutdown.

### Fixed

- Gemini Nano Banana 3 now accepts redundant `outputFormat: "png"` with `background: "transparent"`. Transparent output is always PNG; other formats are rejected before generation.
