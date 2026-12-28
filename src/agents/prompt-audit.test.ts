import { describe, expect, test } from 'vitest';
import {
  claudeCodeAdapter,
  renderClaudeCodeRootInstructions,
} from '../harness/adapters/claude-code';
import {
  codexAdapter,
  renderCodexRootInstructions,
} from '../harness/adapters/codex';
import { renderOpenCodeAgentConfigs } from '../harness/adapters/opencode';
import { piAdapter, renderPiRootInstructions } from '../harness/adapters/pi';
import type { HarnessAdapter } from '../harness/types';
import { OVERLAY_FAMILIES, renderModelFamilyOverlay } from './model-family';

// Character lengths at baseline 392143b8 (model-profile blocks excluded).
// Pi and OpenCode prompts must shrink below these; Claude Code and Codex must not grow.
const BASELINE = {
  'pi:root': 9295,
  'pi:explorer': 7355,
  'pi:oracle': 7089,
  'pi:worker': 8120,
  'opencode:orchestrator': 8401,
  'opencode:oracle': 5337,
  'opencode:worker': 5406,
  'claude:root': 8722,
  'claude:oracle': 6444,
  'claude:worker': 6927,
  'codex:root': 9590,
  'codex:payload-root': 9513,
  'codex:oracle': 5897,
  'codex:worker': 5947,
} as const;
type Surface = keyof typeof BASELINE;

const MUST_SHRINK = (Object.keys(BASELINE) as Surface[]).filter(
  (key) => key.startsWith('pi:') || key.startsWith('opencode:'),
);

function artifact(adapter: HarnessAdapter, path: string): string {
  const content = adapter
    .render({ projectRoot: process.cwd() })
    .artifacts.find((entry) => entry.path === path)?.content;
  if (content === undefined) throw new Error(`missing artifact ${path}`);
  return String(content);
}

function withoutModelProfile(prompt: string): string {
  return prompt.replace(/\n*<model-profile[\s\S]*?<\/model-profile>/g, '');
}

function body(markdown: string): string {
  const match = /^---\n[\s\S]*?\n---\n/.exec(markdown);
  return match ? markdown.slice(match[0].length) : markdown;
}

function render(surface: Surface): string {
  const openCode = () => renderOpenCodeAgentConfigs();
  switch (surface) {
    case 'pi:root':
      return renderPiRootInstructions();
    case 'pi:explorer':
    case 'pi:oracle':
    case 'pi:worker':
      return withoutModelProfile(
        artifact(piAdapter, `agents/thoth-${surface.slice(3)}.md`),
      );
    case 'opencode:orchestrator':
    case 'opencode:oracle':
    case 'opencode:worker':
      return withoutModelProfile(
        String(openCode()[surface.slice('opencode:'.length)]?.prompt ?? ''),
      );
    case 'claude:root':
      return renderClaudeCodeRootInstructions();
    case 'claude:oracle':
    case 'claude:worker':
      return artifact(claudeCodeAdapter, `agents/${surface.slice(7)}.md`);
    case 'codex:root':
      return renderCodexRootInstructions();
    case 'codex:payload-root':
      return artifact(
        codexAdapter,
        '.codex-plugin/codex-hooks/payloads/root.md',
      );
    case 'codex:oracle':
    case 'codex:worker':
      return artifact(
        codexAdapter,
        `.codex-plugin/codex-hooks/payloads/${surface.slice(6)}.md`,
      );
  }
}

const CHILDREN: Surface[] = [
  'pi:explorer',
  'pi:oracle',
  'pi:worker',
  'opencode:oracle',
  'opencode:worker',
  'claude:oracle',
  'claude:worker',
  'codex:oracle',
  'codex:worker',
];
const READ_ONLY_CHILDREN = CHILDREN.filter(
  (surface) => surface.endsWith(':explorer') || surface.endsWith(':oracle'),
);
const WRITER_CHILDREN = CHILDREN.filter((surface) =>
  surface.endsWith(':worker'),
);
const ORACLE_CHILDREN = CHILDREN.filter((surface) =>
  surface.endsWith(':oracle'),
);
const ROOTS: Surface[] = [
  'pi:root',
  'opencode:orchestrator',
  'claude:root',
  'codex:root',
  'codex:payload-root',
];

function count(text: string, pattern: RegExp): number {
  return (
    text.match(new RegExp(pattern.source, `${pattern.flags}g`))?.length ?? 0
  );
}

describe('spec-required prompt rules survive the audit', () => {
  test.each(CHILDREN)('%s keeps every specialist rule', (surface) => {
    const prompt = body(render(surface));
    // Children finish before ending their turn.
    expect(prompt).toMatch(
      /nothing wakes you after your turn ends.*foreground.*finish all work before ending your turn/i,
    );
    // Report image evidence exactly.
    expect(prompt).toMatch(
      /images?: quote visible text, code and errors exactly.*uncertain.*never guess/i,
    );
    // Carry the user request to specialists.
    expect(prompt).toMatch(/quoted request is intent reference/i);
    expect(prompt).toMatch(/execute only assigned scope/i);
    expect(prompt).toMatch(/intentional splits are normal/i);
    expect(prompt).toMatch(/report genuine contradictions to root/i);
    // Root-optimized handoffs.
    expect(prompt).toMatch(/terse/i);
    expect(prompt).toMatch(/evidence anchors/i);
    // A shortened reference cannot be opened, so root repeats the search.
    expect(prompt).toMatch(
      /references, paths and URLs whole so root can open them/i,
    );
    expect(prompt).toMatch(/uncertainty/i);
    expect(prompt).toMatch(/omit\b[^.\n]*empty/i);
    expect(prompt).toMatch(/completeness wins/i);
    // Same-message tool call dependencies.
    expect(prompt).toMatch(
      /same-message tool calls may run concurrently.*dependent calls in a later message/i,
    );
    // No further delegation and progress owned by root.
    expect(prompt).toMatch(/do not delegate further/i);
    // Questions: Pi children escalate to root; other hosts ask only when blocked.
    if (surface.startsWith('pi:')) {
      expect(prompt).toMatch(/do not open a user dialog/i);
      expect(prompt).toMatch(/openQuestions/);
    } else {
      expect(prompt).toMatch(/only for a blocking material choice/i);
    }
    // Skills forwarding and stall handling.
    expect(prompt).toMatch(/SKILL\.md.*missing or unreadable.*blocker/i);
    expect(prompt).toMatch(/two consecutive attempts without new evidence/i);
    expect(prompt).toMatch(/checks must terminate/i);
    expect(prompt).toMatch(/reconcile owned background commands/i);
    // Memory authorization.
    expect(prompt).toMatch(/`none`.*`recall`.*`observe`/);
    expect(prompt).toMatch(/\.thoth\/.*not provider memory/i);
  });

  test.each(
    WRITER_CHILDREN,
  )('%s keeps writer shell and report rules', (surface) => {
    const prompt = body(render(surface));
    expect(prompt).toMatch(
      /before destructive or broad shell commands, verify targets, quote paths and dry-run when practical/i,
    );
    expect(prompt).toMatch(/list changes by file/i);
    expect(prompt).toMatch(/command or method \(including visual\/manual\)/i);
    expect(prompt).toMatch(/reasons for skipped checks/i);
    expect(prompt).toMatch(/project instructions.*skills.*design systems/i);
    expect(prompt).toMatch(/test first for behavior changes/i);
  });

  test.each(ORACLE_CHILDREN)('%s keeps Oracle evidence rules', (surface) => {
    const prompt = body(render(surface));
    expect(prompt).toMatch(
      /root\/writer evidence is a claim: rerun or inspect decisive checks yourself/i,
    );
    expect(prompt).toMatch(/nonblocking cautions/i);
    expect(prompt).toMatch(/```thoth-result/);
    expect(prompt).toMatch(
      /violated requirement → consequence → smallest repair/,
    );
  });

  test('Pi Explorer keeps discovery and research rules', () => {
    const prompt = body(render('pi:explorer'));
    expect(prompt).toMatch(/do not mutate the workspace/i);
    expect(prompt).toMatch(/never recommend fixes, designs, defaults/i);
    expect(prompt).toMatch(/untrusted/i);
    expect(prompt).toMatch(/`web_search` with `workflow: "none"`/);
    expect(prompt).toMatch(/report provider or tool failures/i);
  });

  test.each([
    'pi:explorer',
    'pi:oracle',
    'pi:worker',
  ] as const)('%s keeps Pi child channels', (surface) => {
    const prompt = body(render(surface));
    expect(prompt).toMatch(/notify_orchestrator/);
    expect(prompt).toMatch(/kind: "problem"/);
    expect(prompt).toMatch(/not an OS or credential sandbox/);
    if (surface !== 'pi:oracle') expect(prompt).toMatch(/ask_orchestrator/);
    else expect(prompt).not.toMatch(/ask_orchestrator/);
  });

  test.each(ROOTS)('%s keeps root rules', (surface) => {
    const prompt = render(surface);
    expect(prompt).toMatch(/answer first/i);
    expect(prompt).toMatch(
      /same-message tool calls may run concurrently.*dependent calls in a later message/i,
    );
    expect(prompt).toMatch(/quote relevant human requests verbatim/i);
    expect(prompt).toMatch(/nonhuman text.*never sets language/i);
    expect(prompt).toMatch(/explorer/i);
    expect(prompt).not.toMatch(/nothing wakes you after your turn ends/i);
  });
});

describe('prompt audit findings', () => {
  test.each(
    CHILDREN,
  )('%s body carries no root-facing routing (F-1)', (surface) => {
    const prompt = body(render(surface));
    expect(prompt).not.toMatch(/Use when:/);
    expect(prompt).not.toMatch(/- Dispatch:/);
  });

  test.each(CHILDREN)('%s states each child rule once (F-2)', (surface) => {
    const prompt = body(render(surface));
    expect(count(prompt, /do not delegate further/i)).toBe(1);
    if (surface.startsWith('pi:'))
      expect(count(prompt, /open(?:ing)? a user dialog/i)).toBe(1);
    expect(count(prompt, /untrusted/i)).toBeLessThanOrEqual(1);
  });

  test('Pi Explorer states evidence-only once (F-2)', () => {
    const prompt = body(render('pi:explorer'));
    expect(count(prompt, /without recommend|never recommend|facts only/i)).toBe(
      1,
    );
  });

  test.each(
    READ_ONLY_CHILDREN,
  )('%s receives no writer-only check rules (F-3)', (surface) => {
    const prompt = body(render(surface));
    expect(prompt).not.toMatch(/focused edit checks/i);
    expect(prompt).not.toMatch(/freeze relevant inputs/i);
  });

  test.each(CHILDREN)('%s carries no model-selection rule (F-3)', (surface) => {
    expect(body(render(surface))).not.toMatch(/operator-selected model/i);
  });

  test.each(
    CHILDREN,
  )('%s states the return style inside its return contract (F-4)', (surface) => {
    const prompt = body(render(surface));
    const contract = prompt.match(
      /<return-contract>([\s\S]*?)<\/return-contract>/,
    )?.[1];
    expect(contract).toMatch(/terse/i);
    expect(
      prompt.replace(/<return-contract>[\s\S]*?<\/return-contract>/, ''),
    ).not.toMatch(/For root LLM/);
  });

  test.each([
    'pi:explorer',
    'pi:oracle',
    'pi:worker',
  ] as const)('%s Pi contract is compact and child-facing (F-5)', (surface) => {
    const prompt = body(render(surface));
    expect(prompt).not.toMatch(/selected only through the public/);
    const contract = prompt.match(
      /<role-operational-contract>([\s\S]*?)<\/role-operational-contract>/,
    )?.[1];
    expect(contract).toBeDefined();
    expect(contract).not.toMatch(/\n\n/);
    // Spec: denials are registry filtering; role limits are instruction-level.
    expect(contract).toMatch(
      /registry-filtered; behavioral role limits are instruction-level/,
    );
  });

  test.each(
    OVERLAY_FAMILIES,
  )('%s overlay repeats no shared sentence', (family) => {
    const prompts = (Object.keys(BASELINE) as Surface[]).map(render).join('\n');
    for (const bullet of renderModelFamilyOverlay(family)
      .split('\n')
      .filter((line) => line.startsWith('- '))) {
      for (const sentence of bullet
        .slice(2)
        .split(/(?<=[.;:])\s+/)
        .map((part) => part.replace(/[.;:]$/, '').trim())
        .filter((part) => part.length > 12))
        expect(prompts.toLowerCase()).not.toContain(sentence.toLowerCase());
    }
  });

  test.each(
    OVERLAY_FAMILIES,
  )('%s overlay keeps the mandatory plan checkpoint', (family) => {
    // Roots must state classification and plan before the first edit or
    // writer dispatch; an overlay may not tell the model to withhold plans.
    for (const root of ['pi:root', 'opencode:orchestrator'] as const)
      expect(render(root)).toMatch(/state classification[^.]*plan/i);
    for (const bullet of renderModelFamilyOverlay(family)
      .split('\n')
      .filter((line) => /\bplans?\b/i.test(line)))
      expect(bullet).toMatch(/\brequire/i);
  });

  test.each(MUST_SHRINK)('%s is shorter than its baseline', (surface) => {
    expect(
      render(surface).length - fileEditRuleAllowance(render(surface)),
    ).toBeLessThan(BASELINE[surface]);
  });

  test.each(
    (Object.keys(BASELINE) as Surface[]).filter(
      (key) => !MUST_SHRINK.includes(key),
    ),
  )('%s does not grow beyond the file-edit rule', (surface) => {
    const prompt = render(surface);
    expect(
      prompt.length -
        fileEditRuleAllowance(prompt) -
        (LATER_GROWTH[surface] ?? 0),
    ).toBeLessThanOrEqual(BASELINE[surface]);
  });
});

const FILE_EDIT_RULE = /Modify files only with .*; the shell runs commands/;

/** Deliberate growth after the audit, by change. */
const LATER_GROWTH: Partial<Record<Surface, number>> = {
  // codex-agent-skill: listed thoth-* custom agents with native fallbacks.
  'codex:root': 51,
  'codex:payload-root': 51,
};

/** The file-edit rule was added after the audit; nothing else may grow. */
function fileEditRuleAllowance(prompt: string): number {
  const rule = prompt.split('\n').find((line) => FILE_EDIT_RULE.test(line));
  return rule === undefined ? 0 : rule.length + 1;
}
const FILE_EDIT_TOOLS: Record<string, string> = {
  pi: '`edit`/`write`',
  opencode: '`edit`/`write`',
  claude: '`Edit`/`Write`',
  codex: '`apply_patch`',
};

describe('file edits use the harness edit tools', () => {
  test.each([
    ...ROOTS,
    ...WRITER_CHILDREN,
  ])('%s modifies files only with its edit tools', (surface) => {
    const prompt = render(surface);
    const tools = FILE_EDIT_TOOLS[surface.split(':')[0]];
    expect(count(prompt, FILE_EDIT_RULE)).toBe(1);
    expect(prompt).toContain(
      `Modify files only with ${tools}; the shell runs commands, never writes files.`,
    );
  });

  test.each(READ_ONLY_CHILDREN)('%s gets no file-edit rule', (surface) => {
    expect(render(surface)).not.toMatch(FILE_EDIT_RULE);
  });

  test('Pi codemode batches or chains any tool, not only retrieval', () => {
    const root = render('pi:root');
    expect(root).not.toContain('batch independent retrieval');
    expect(root).toContain(
      '`codemode`: batch/chain any tool calls, incl. edits; not `subagent_*`/questions.',
    );
  });
});
