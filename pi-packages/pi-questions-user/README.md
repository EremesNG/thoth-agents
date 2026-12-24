# @thoth-agents/pi-questions-user

First-party `ask_user_question` for Pi. MIT; Node >=22.19.0, Pi peers >=1.5.0;
development SDK/TUI 1.11.0. The tool is registered with `exposure: 'model-only'`.

## Install

```sh
pi install npm:@thoth-agents/pi-questions-user
```

## Shared question service

In UI sessions, this extension also provides its framed questionnaire, previews,
and editor dock to other Thoth packages through pi-core's versioned question
service. It registers on `session_start` and withdraws its own provider on
shutdown; headless sessions do not register one.

Service callers can set per-question `allowCustom: false` to hide free-text
answers and option notes. Requests return structured `answered`, `cancelled`,
or `unavailable` results. Aborting disposes the dock and resolves as `cancelled`;
if the dock cannot mount (including RPC contexts), the service returns
`unavailable` so the caller can choose its fallback. The service itself does not
open sequential dialogs.

Model calls always offer free text. Unlike service requests, the model tool
falls back to sequential select/input when custom UI is unavailable.

## Parameters

```json
{
  "questions": [
    {
      "header": "Approach",
      "question": "Which approach should we use?",
      "options": [
        {
          "label": "Safe approach",
          "description": "Small, reviewable changes",
          "preview": "## Plan\nStart with tests.",
          "recommended": true
        },
        { "label": "Defer" }
      ]
    }
  ]
}
```

Supply at least one question with a short `header` for its tab and a self-contained
`question`. Each option's `label` is the answer; use optional `description` for
a short explanation and `preview` for Markdown details. There are no declared
maximum question or option counts.

Set `multiple: true` to allow multiple picks and combine them with free text.
Set `recommended: true` to show a `★ recommended` badge (several options may be
marked in a multi-select question). Do not append a recommendation suffix.
Nothing is preselected. The tool adds **Type your own answer** automatically
and uses fixed English controls. Omit `options` or pass an empty list for free
text only. For a yes/no question, offer explicit Yes and No options.

The sequential fallback uses select/input dialogs with numbered options,
descriptions and per-option notes, but no rendered Markdown previews.

## Results

Read the answers in the model-visible tool result text:

```text
User has answered your questions: "Which approach should we use?"="Safe approach (note: Start today)". You can now continue with the user's answers in mind.
```

Each question gets a `"question"="answer"` pair. Selected option labels and
custom text join with `, `; a note on a selected option appears as
`<label> (note: <text>)`. Missing answers appear as `Unanswered`. Dismissing the
questionnaire discards answers and returns `The user dismissed the questions without answering.`

Invalid input in a UI session returns `invalid_questions` with validation
issues, without opening a dialog. A forced headless call returns `no_ui`; aborts
return `aborted`. Dismissals and errors are not confirmed empty answers.

## Pure state API (`src/answers.ts`)

Validate with `validateQuestions` before creating state. Initial answers are
empty, and transitions return a new state without mutating their inputs.
State uses positions for questions and options.

```ts
createState(questionnaire: Questionnaire): AnswerState
selectOption(state: AnswerState, index: number, option: number): AnswerState
toggleOption(state: AnswerState, index: number, option: number): AnswerState
setCustomText(state: AnswerState, index: number, text: string): AnswerState
setOptionNote(state: AnswerState, index: number, option: number, note: string): AnswerState
markSkipped(state: AnswerState, index: number): AnswerState
buildResult(state: AnswerState, options?: ResultOptions): QuestionResult
```

- `selectOption` is for single-choice; it replaces prior picks and custom text.
- `toggleOption` is for multi; it preserves custom text and orders picks by metadata.
- `setCustomText` replaces single picks and combines with multi picks. Blank text
  removes custom text.
- Notes do not make a question answered; blank notes remove annotations.
  Option notes may be attached to unselected options.
- `markSkipped` clears picks and custom text but retains notes.
- `buildResult` emits text for the model and ordered question summaries for Pi's
  renderer. Dismissal and errors omit those summaries.

## Custom-UI seam and lifecycle

`createQuestionTool(uiHook?: QuestionUIHook)` in `src/index.ts` defaults to the
native TUI questionnaire via `src/custom-ui.ts#getQuestionUIFactory`. Previews
appear below the options at every width. Several questions or any multi-select
show header tabs and a final **Submit** tab. Narrow terminals show only
`‹ Question N of M · Header ›` or `‹ Review ›` instead. The review lists
`Header: answer` rows and shows `(not answered)` for missing answers. A lone
single-choice question submits on selection. The panel keeps one height and one
blank-line rhythm across all tabs, set by the tallest unanswered question (a
preview counts for at most eight rows) under the 45% cap; only a terminal resize
changes it. The whole option list takes priority over the preview,
which shrinks or collapses to its title rule; narrow panels also shorten the
recommended badge to `★` and drop the multi-select reminder when rows are short.

The expanded questionnaire replaces the editor through pi-core's shared editor
slot; it is not an overlay and does not cover the chat. Native scrollback works in
inline mode; fullscreen `PageUp`/`PageDown` continue scrolling the transcript.
`Ctrl+]` collapses it to a one-line dock above the restored editor and returns
keyboard input to the editor. Typing and `Enter` work normally there (`Enter`
during an active run queues a steering message; it does not answer the question).
`Ctrl+]` from the editor or a history/detail overlay expands it again, restoring
its answers, tab, cursor, scroll positions and editor drafts. The open tool-call
card marks the question as collapsed until it is expanded or completed.

Closing subagents, task-list or background history, or the work-panel detail card,
returns input to the expanded question or otherwise the editor. Collapsing,
answering, cancelling or aborting never takes focus from a visible foreign overlay.

The registered tool includes call/result renderers using the pi-core render kit
when available, with native Pi rendering as fallback. UI sessions publish the
tool definition to the pi-core tool registry on `session_start`; shutdown
withdraws only that session's publication. Headless sessions do not publish it.

`QuestionUIHook(session: QuestionUISession): QuestionUIFactory | undefined` receives
initial `state`, optional `signal`, `onStateChange(state)` and the optional
`onCollapseChange(collapsed)` focus/presentation callback. The component reports
state after transitions and listens to the signal for native teardown.
`QuestionUIFactory` uses Pi's
native `(tui, theme, keybindings, done)` signature and returns a component (or promise).
Call `done(buildResult(state))` to submit,
`done(buildResult(state, {cancelled: true}))` to cancel, or
`done(buildResult(state, {cancelled: true, error: "aborted"}))` on abort. The default
component calls `done` at most once to restore Pi's editor and removes its abort
listener on completion/disposal.

**Undefined means custom UI unavailable, not user cancellation.** A UI hook
returning no factory, unavailable editor-slot hooks (as in RPC mode), or its
undefined completion sentinel runs the sequential select/input fallback. Unexpected host errors propagate
rather than masquerading as user cancellation. Dialogs receive the abort signal and
are raced against it so the tool settles even when a host ignores cancellation.

The extension removes only `ask_user_question` from active tools in
`before_agent_start` when `ctx.hasUI` is false, without changing other tool choices.
Forced calls still return `no_ui`. UI-enabled sessions do not override an
operator's explicit tool loadout.

### Keyboard controls

- In **Submit**, `Enter` submits, `Esc` dismisses, and `Tab` / `Shift+Tab`
  return to editing.
- Scroll an overflowing preview with `[` / `]`, `PgUp` / `PgDn`, or
  `Shift+↑` / `Shift+↓`. Press `p` to read the focused option's description and
  preview over the whole panel; `p`, `Enter` or `Esc` returns.
- Narrow footers show only the essential keys. Press `?` for the full list; any
  key closes it.
- Press `n` to add a note to the focused option. Saving a note on an unpicked
  option picks it. Press `x` to clear the answer.
- `Ctrl+]` collapses or expands the questionnaire. While collapsed, other
  input (including `Esc`) belongs to the editor or focused overlay. To dismiss,
  expand and press `Esc` outside a text or note editor.

## Verification

```sh
pnpm --filter @thoth-agents/pi-questions-user run typecheck
pnpm --filter @thoth-agents/pi-questions-user run test
pnpm exec biome ci pi-packages/pi-questions-user
```

Tests use Vitest's terminating offline Node runner, fake native UI boundaries,
and real SDK/TUI 1.11.0 focus and open-tool-row invalidation regressions.
