# @thoth-agents/pi-sticky-prompt

An optional Pi extension for fullscreen scrollback. When you scroll past the start of a user message, `↥` and its first line appear over the first chat row. A later prompt lower in the viewport does not take over until its start reaches the top. Left-click the line to scroll back to the original message without changing focus or switching branches. The line disappears at the prompt start and at the live bottom.

From the repository root, after installing workspace dependencies:

```sh
pnpm --filter @thoth-agents/pi-sticky-prompt build
pi -e ./pi-packages/pi-sticky-prompt/dist/index.ts
```

Use Pi's fullscreen TUI and a terminal with mouse reporting for clicks. No Thoth theme or sidebar is required. The extension uses the current theme and the rendered chat width, leaving the sidebar and scrollbar alone. It adds no commands, key bindings or settings.

## Compatibility

Tested with Pi 1.11.0; also reads the child-line layout of Pi 1.9. The extension relies on private fullscreen frame and child-line caches, not terminal scrollback. It skips unknown layouts, search, overlays and image rows. Only native user message cards supply anchors; custom transcript renderers may not expose them. If Pi changes its renderer, omit `-e` to run without the extension.

## Origin and license

Selective MIT fork of [pi-prompt-jump 0.3.1](https://github.com/rrrrrrrrrricoxi/pi-prompt-jump/tree/2ea4dab7d5d383992b31869392773573691b08d7). Adapted `navigation.ts`, the user-card check from `host.ts`, and strip formatting and click navigation from `controller.ts`. Frame-based positioning and mouse dispatch replace upstream layout ownership. No picker, template lookup or shortcut registration is included. See [LICENSE](./LICENSE) for the original copyright and permission notice.
