import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { describe, expect, test } from 'vitest';
import { THOTH_OWNED_SKILL_NAMES } from './core/owned-skills';
import { generateIntegrationPackages } from './generate-integration-packages';

function runInit(script: string, project: string, cwd = process.cwd()) {
  return spawnSync(process.execPath, [script, '--project', project, '--json'], {
    windowsHide: true,
    cwd,
    encoding: 'utf8',
  });
}

function frontmatter(skillsRoot: string, skillName: string): string {
  const skill = readFileSync(join(skillsRoot, skillName, 'SKILL.md'), 'utf8');
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(skill)?.[1];
  expect(match, `${skillName} frontmatter`).toBeDefined();
  return match ?? '';
}

function field(source: string, name: string): string {
  const raw = new RegExp(`^${name}:\\s*(.+?)\\s*$`, 'm')
    .exec(source)?.[1]
    .trim();
  expect(raw, `${name} field`).toBeDefined();
  if (!raw) return '';
  const quote = raw[0];
  return (quote === '"' || quote === "'") && raw.endsWith(quote)
    ? raw.slice(1, -1)
    : raw;
}

function filesBelow(root: string, current = root): string[] {
  return readdirSync(current, { withFileTypes: true }).flatMap((entry) => {
    const path = join(current, entry.name);
    return entry.isDirectory() ? filesBelow(root, path) : relative(root, path);
  });
}

describe('bundled thoth-init', () => {
  test('initializes the minimum .thoth governance graph offline and idempotently', () => {
    const packageRoot = mkdtempSync(join(tmpdir(), 'thoth-bundle-'));
    const project = mkdtempSync(join(tmpdir(), 'thoth-project-'));
    const unrelatedCwd = mkdtempSync(join(tmpdir(), 'thoth-cwd-'));

    try {
      writeFileSync(
        join(packageRoot, 'package.json'),
        `${JSON.stringify({ name: 'thoth-agents', version: '0.3.0' })}\n`,
      );
      generateIntegrationPackages({ projectRoot: packageRoot });
      const script = join(
        packageRoot,
        'plugin',
        'skills',
        'thoth-init',
        'scripts',
        'init.mjs',
      );
      const first = runInit(script, project, unrelatedCwd);

      expect(first.status, first.stderr).toBe(0);
      const firstReport = JSON.parse(first.stdout);
      expect(firstReport).toMatchObject({
        status: 'ready',
        project,
      });
      for (const reportedPath of [
        ...firstReport.created,
        ...firstReport.preserved,
      ]) {
        expect(relative(project, reportedPath).split(/[\\/]/)[0]).toBe(
          '.thoth',
        );
      }
      for (const path of [
        join('.thoth', 'changes'),
        join('.thoth', 'changes', 'archive'),
        join('.thoth', 'specs'),
        join('.thoth', 'constitution.md'),
      ]) {
        expect(existsSync(join(project, path)), path).toBe(true);
      }
      expect(existsSync(join(project, 'openspec'))).toBe(false);
      const constitutionValidation = spawnSync(
        process.execPath,
        [
          join(
            packageRoot,
            'plugin',
            'skills',
            'thoth-constitution',
            'scripts',
            'validate.mjs',
          ),
          '--constitution',
          join(project, '.thoth', 'constitution.md'),
          '--json',
        ],
        { windowsHide: true, cwd: unrelatedCwd, encoding: 'utf8' },
      );
      expect(constitutionValidation.status, constitutionValidation.stderr).toBe(
        0,
      );
      const governance = readFileSync(
        join(project, '.thoth', 'constitution.md'),
        'utf8',
      );
      expect(governance).toContain('Native authority and human choice');
      expect(governance).toContain('Root works directly by default');
      expect(governance).toMatch(
        /Worker for bounded\s+design and implementation/,
      );
      expect(governance).toMatch(/independent read-only Oracle/);
      expect(governance).toMatch(/Pi\s+ships Explorer/);
      expect(governance).toMatch(/Designer on Pi and OpenCode/);
      expect(governance).toMatch(
        /two or more independent parts worth several minutes each/,
      );

      const second = runInit(script, project, unrelatedCwd);
      expect(second.status, second.stderr).toBe(0);
      expect(JSON.parse(second.stdout)).toMatchObject({
        status: 'ready',
        created: [],
      });
    } finally {
      rmSync(packageRoot, { recursive: true, force: true });
      rmSync(project, { recursive: true, force: true });
      rmSync(unrelatedCwd, { recursive: true, force: true });
    }
  });

  test('preserves an existing constitution byte-for-byte', () => {
    const project = mkdtempSync(join(tmpdir(), 'thoth-preserve-'));
    const script = join(
      process.cwd(),
      'skills',
      'thoth-init',
      'scripts',
      'init.mjs',
    );
    const constitutionPath = join(project, '.thoth', 'constitution.md');

    try {
      mkdirSync(join(project, '.thoth'), { recursive: true });
      writeFileSync(constitutionPath, '# Project-owned constitution\r\n');
      const result = runInit(script, project);

      expect(result.status, result.stderr).toBe(0);
      expect(readFileSync(constitutionPath, 'utf8')).toBe(
        '# Project-owned constitution\r\n',
      );
      expect(JSON.parse(result.stdout).preserved).toContain(constitutionPath);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  test('preflights conflicting and linked topology before writing', () => {
    const script = join(
      process.cwd(),
      'skills',
      'thoth-init',
      'scripts',
      'init.mjs',
    );
    const collisionProject = mkdtempSync(join(tmpdir(), 'thoth-collision-'));
    const linkedProject = mkdtempSync(join(tmpdir(), 'thoth-linked-'));
    const linkedTarget = mkdtempSync(join(tmpdir(), 'thoth-linked-target-'));

    try {
      mkdirSync(join(collisionProject, '.thoth'));
      writeFileSync(join(collisionProject, '.thoth', 'changes'), 'collision\n');
      const collision = runInit(script, collisionProject);
      expect(collision.status).not.toBe(0);
      expect(collision.stderr).toContain('must be a directory');
      expect(readdirSync(join(collisionProject, '.thoth'))).toEqual([
        'changes',
      ]);

      symlinkSync(linkedTarget, join(linkedProject, '.thoth'), 'junction');
      const linked = runInit(script, linkedProject);
      expect(linked.status).not.toBe(0);
      expect(linked.stderr).toContain('symlinked ancestor');
      expect(readdirSync(linkedTarget)).toEqual([]);
    } finally {
      rmSync(collisionProject, { recursive: true, force: true });
      rmSync(linkedProject, { recursive: true, force: true });
      rmSync(linkedTarget, { recursive: true, force: true });
    }
  });
});

describe('canonical workflow bundle contracts', () => {
  test('distinguishes record REJECT and implementation FAIL in verify guidance', () => {
    const guidance = readFileSync(
      'skills/thoth-sdd/references/phases/verify.md',
      'utf8',
    ).replace(/\s+/g, ' ');
    for (const rule of [
      'Plan review OKAY/REJECT judges the record; root repairs a validated REJECT.',
      'Final verification PASS/FAIL judges the implementation.',
      'A mode or binding mismatch is invalid: use the format-only repair path, never route it as findings or count it as a FAIL/REJECT round.',
      'On a validated FAIL, root records remaining acceptance-linked work in the substantial record when one exists, otherwise in the brief in-session small plan',
      'The writer cannot approve the repair.',
      'Retry independent verification, scoped to the prior findings ledger and repair-diff regressions.',
      'Material changes in intent, scope or risk reopen understanding, classification and planning before further implementation',
    ])
      expect.soft(guidance).toContain(rule);
  });

  test('describes the seven phases and record-bound gate retry limits', () => {
    const sdd = readFileSync('skills/thoth-sdd/SKILL.md', 'utf8').replace(
      /\s+/g,
      ' ',
    );
    expect(sdd).toContain(
      'explore → resolve uncertainty → classify → plan → implement task by task → verify → archive',
    );
    expect(sdd).toContain('original request and `git diff` alone');
    expect(sdd).toContain(
      '--change .thoth/changes/<id>.md --through <explore|plan|verify|archive>',
    );
    expect(sdd).toContain(
      'three consecutive REJECT or FAIL rounds on one gate',
    );
    expect(sdd).toContain('prior findings ledger and repair-diff regressions');
    expect(readdirSync('skills/thoth-sdd/references/phases').sort()).toEqual([
      'explore.md',
      'implement.md',
      'plan.md',
      'resolve.md',
      'verify.md',
    ]);
  });

  test('keeps authorization and unanswered decisions consistent across canonical skills', () => {
    const readSkill = (path: string) =>
      readFileSync(`skills/${path}`, 'utf8')
        .replace(/[`]/g, '')
        .replace(/\s+/g, ' ');
    for (const path of [
      'thoth-sdd/SKILL.md',
      'thoth-sdd/references/phases/plan.md',
      'plan-reviewer/SKILL.md',
      'thoth-constitution/templates/constitution.md',
    ]) {
      const guidance = readSkill(path);
      expect(guidance, path).toMatch(
        /unless the request or goal already authorizes implementation/i,
      );
      expect(guidance, path).toMatch(
        /Implement.*Review plan, then implement if OKAY.*Stop/i,
      );
      expect(guidance, path).toMatch(
        /conditional (?:implementation )?consent/i,
      );
      expect(guidance, path).toMatch(
        /(?:without an answer|unanswered).*?(?:never authorizes implementation|authorization pending)/i,
      );
      expect(guidance, path).not.toMatch(
        /always offers?|answerless|EXPLICIT_(?:SKIP|REVIEW)|DEFAULT_REVIEW_AFTER_3/i,
      );
    }
    for (const path of [
      'thoth-sdd/SKILL.md',
      'thoth-constitution/templates/constitution.md',
    ]) {
      const guidance = readSkill(path);
      expect(guidance, path).toMatch(
        /(?=.*technical, reversible, in-scope)(?=.*recommendation)(?=.*assumption)/i,
      );
      expect(guidance, path).toMatch(
        /human-owned.*stay pending and reported while independent work continues/i,
      );
      expect(guidance, path).toMatch(
        /cancellation, denial, and Stop.*prevail/i,
      );
    }
    expect(readSkill('thoth-sdd/references/phases/implement.md')).not.toMatch(
      /Commit:|record its SHA/i,
    );
    expect(readSkill('thoth-archive/SKILL.md')).not.toContain(
      '--through archive',
    );
  });

  test('guides root progress from SDD stages into implementation tasks', () => {
    const guidance = readFileSync('skills/thoth-sdd/SKILL.md', 'utf8').replace(
      /\s+/g,
      ' ',
    );
    expect(guidance).toContain('Root uses the harness progress tool');
    for (const tool of ['todo', 'TodoWrite', 'todowrite', 'update_plan']) {
      expect(guidance).toContain(`\`${tool}\``);
    }
    expect(guidance).toContain('explore/resolve/classify/plan');
    expect(guidance).toContain(
      "replace stage items with the record's task rows plus final verification and archive",
    );
    expect(guidance).toContain('complete each stage/task immediately');
    expect(guidance).toContain(
      'Pi `todo` may hold several in_progress items for concurrently active stages or tasks (e.g. parallel delegated units); Claude `TodoWrite`, OpenCode `todowrite` and Codex `update_plan` keep one in_progress item; complete each stage/task immediately.',
    );
    expect(guidance).toContain('one list per change');
    expect(guidance).toContain(
      'prefix items with the change ID when several changes are active',
    );
  });

  test('publishes the six Agent Skills from canonical and generated roots', () => {
    const packageRoot = mkdtempSync(join(tmpdir(), 'thoth-skill-metadata-'));

    try {
      writeFileSync(
        join(packageRoot, 'package.json'),
        `${JSON.stringify({ name: 'thoth-agents', version: '0.3.0' })}\n`,
      );
      generateIntegrationPackages({ projectRoot: packageRoot });
      expect(THOTH_OWNED_SKILL_NAMES).toEqual([
        'thoth-init',
        'thoth-sdd',
        'thoth-constitution',
        'thoth-archive',
        'plan-reviewer',
        'final-verifier',
      ]);

      const activationBoundaries = {
        'thoth-init': [
          'Use',
          'initialize',
          '.thoth',
          'without modifying existing',
        ],
        'thoth-sdd': [
          'Use',
          'any change',
          'proportional',
          'classification',
          'single',
          'substantial',
        ],
        'thoth-constitution': ['Use only', 'explicit', 'creation', 'amendment'],
        'thoth-archive': [
          'independent Oracle PASS',
          'substantial',
          'archive-stage validation',
        ],
        'plan-reviewer': [
          'Use only',
          'optional',
          'substantial ready',
          'independent',
          'blocker-only',
          'does not authorize implementation',
        ],
        'final-verifier': ['final verification', 'Oracle', 'standalone'],
      };

      for (const skillsRoot of [
        join(process.cwd(), 'skills'),
        join(packageRoot, 'plugin', 'skills'),
      ]) {
        expect(
          readdirSync(skillsRoot, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name)
            .sort(),
        ).toEqual([...THOTH_OWNED_SKILL_NAMES].sort());
        for (const skillName of THOTH_OWNED_SKILL_NAMES) {
          const metadata = frontmatter(skillsRoot, skillName);
          expect(field(metadata, 'name')).toBe(skillName);
          const description = field(metadata, 'description');
          expect(description.length).toBeGreaterThan(0);
          expect(description.length).toBeLessThanOrEqual(1024);
          for (const boundary of activationBoundaries[skillName]) {
            expect(description, `${skillName} activation boundary`).toContain(
              boundary,
            );
          }
          expect(field(metadata, 'license')).toBe('MIT');
          expect(field(metadata, 'compatibility').length).toBeLessThanOrEqual(
            500,
          );
        }
      }
    } finally {
      rmSync(packageRoot, { recursive: true, force: true });
    }
  });

  test('routes skills-only final review without downgrading the plugin gate', () => {
    const skill = (path: string) => readFileSync(`skills/${path}`, 'utf8');
    const verify = skill('thoth-sdd/references/phases/verify.md');
    expect(verify).toContain('final-verifier/SKILL.md');
    expect(verify).toContain('fresh independent read-only Oracle');
    const verifier = skill('final-verifier/SKILL.md');
    expect(verifier).toContain('fresh, independent read-only native reviewer');
    expect(verifier).toContain('recordPrefixSha256');
    expect(verifier).toContain('```thoth-standalone-review');
    expect(verifier).not.toContain('```thoth-result');
    expect(skill('thoth-archive/SKILL.md')).toContain('--review-mode');
    expect(skill('thoth-constitution/templates/constitution.md')).toContain(
      'standalone-self',
    );
    expect(skill('plan-reviewer/SKILL.md')).toContain('`NOT_REQUESTED`');
  });

  test('closes a skills-only change using the packaged final-verifier example', () => {
    const root = mkdtempSync(join(tmpdir(), 'thoth standalone '));
    const skills = join(root, 'skills');
    const project = join(root, 'project');
    try {
      cpSync(join(process.cwd(), 'plugin', 'skills'), skills, {
        recursive: true,
      });
      mkdirSync(project);
      const init = runInit(
        join(skills, 'thoth-init/scripts/init.mjs'),
        project,
      );
      expect(init.status, init.stderr).toBe(0);

      const recordPath = '.thoth/changes/example.md';
      const record = join(project, recordPath);
      const source = 'reviewed fixture\n';
      writeFileSync(join(project, 'source.txt'), source);
      const sourceDigest = createHash('sha256').update(source).digest('hex');
      const plan = `# Change: example

**Classification**: substantial
**Scope**: local
**Uncertainty**: low
**Risk**: high

## Log

Deliver the example behavior.

## Specs

### Intent

Deliver a passing example.

### Non-goals

No unrelated edits.

### Acceptance

- S-1: The source fixture contains the expected line.

## Decisions

**Final review mode**: standalone-self

## Risks

- R-1: The expected line could be missing (S-1).

## Deltas

- None.

## Plan

Check the expected line in the source fixture.

- [x] S-1: Verify the line in the source fixture.

`;
      const verification = `## Authorization

**Plan review**: NOT_REQUESTED
**Implementation**: AUTHORIZED

## Verification

- S-1: PASS | Read source.txt | Expected line present.
- Source: source.txt | sha256:${sourceDigest}
`;
      writeFileSync(record, plan + verification);
      const run = (args: string[]) =>
        spawnSync(process.execPath, args, { cwd: project, encoding: 'utf8' });
      const flags = ['--review-mode', 'standalone-self'];
      for (const stage of ['plan', 'verify']) {
        const result = run([
          join(skills, 'thoth-sdd/scripts/validate.mjs'),
          '--change',
          recordPath,
          '--through',
          stage,
          '--json',
          ...flags,
        ]);
        expect(result.status, result.stdout || result.stderr).toBe(0);
      }

      const guide = readFileSync(
        join(skills, 'final-verifier/SKILL.md'),
        'utf8',
      );
      const digestCode = guide.match(
        /^node --input-type=module -e "([^"]+)"/m,
      )?.[1];
      expect(digestCode).toBeDefined();
      const digest = run([
        '--input-type=module',
        '-e',
        digestCode ?? '',
        join(skills, 'thoth-sdd/scripts/record-digest.mjs'),
        recordPath,
      ]);
      expect(digest.status, digest.stderr).toBe(0);
      expect(digest.stdout.trim()).toBe(
        createHash('sha256').update(plan).digest('hex'),
      );
      const receipt = guide.match(
        /\*\*Standalone review\*\*:\n\n```thoth-standalone-review\n[\s\S]*?\n```/,
      )?.[0];
      expect(receipt).toBeDefined();
      const completed = `${plan}${verification}\n${receipt
        ?.replace('standalone-native', 'standalone-self')
        .replace('.thoth/changes/<id>.md', recordPath)
        .replace('<64 lowercase hex>', digest.stdout.trim())
        .replace(/^Reviewer: .+$/m, 'Reviewer: Implementing root')
        .replace(
          /^Basis: .+$/m,
          'Basis: The skills-only harness lacks delegation; local rules permit self-review.',
        )
        .replace(
          /^Evidence: .+$/m,
          'Evidence: The expected line in source.txt was read and matched.',
        )}\n\n**Archive**: READY\n`;
      writeFileSync(record, completed);

      const archiveArgs = [
        join(skills, 'thoth-archive/scripts/archive.mjs'),
        '--change',
        recordPath,
        '--date',
        '2026-09-28',
        '--json',
      ];
      expect(run(archiveArgs).status).toBe(1);
      expect(readFileSync(record, 'utf8')).toBe(completed);
      const archived = run([...archiveArgs, ...flags]);
      expect(archived.status, archived.stdout || archived.stderr).toBe(0);
      expect(existsSync(record)).toBe(false);
      expect(
        readFileSync(
          join(project, '.thoth/changes/archive/2026-09-28-example.md'),
          'utf8',
        ),
      ).toBe(completed);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('names root as record writer throughout planning, repair, and execution guidance', () => {
    const readSkill = (path: string) =>
      readFileSync(`skills/${path}`, 'utf8').replace(/\s+/g, ' ');
    for (const [phase, rule] of [
      ['plan', 'Root alone creates, edits, validates and corrects'],
      ['verify', 'root records evidence for every S-n'],
      [
        'implement',
        'Root alone writes the record; implementation writers start only after authorization and never write `.thoth/changes/`.',
      ],
    ]) {
      expect(
        readSkill(`thoth-sdd/references/phases/${phase}.md`),
        phase,
      ).toContain(rule);
    }
    expect(readSkill('thoth-sdd/templates/change.md')).toContain(
      'Owner names the role executing the task unit; root always writes the record.',
    );
    expect(readSkill('plan-reviewer/SKILL.md')).toContain(
      'On validated plan-review `REJECT`, root repairs the same record and reruns affected checks.',
    );
  });

  test('bounds Oracle consults in implement guidance', () => {
    const guidance = readFileSync(
      'skills/thoth-sdd/references/phases/implement.md',
      'utf8',
    ).replace(/\s+/g, ' ');
    expect(guidance).toMatch(
      /hard or high-risk.*after orientation.*before the first substantive write.*stuck or changing approach/i,
    );
    expect(guidance).toContain(
      'goal, current approach, anchored evidence, failed attempts and one decision question',
    );
    expect(guidance).toMatch(
      /empirical failure or primary-source contradiction.*reconcile once.*native continuation.*fresh Oracle.*advice and conflicting evidence/i,
    );
    expect(guidance).toMatch(
      /never satisfies or replaces a gate.*proceed and report.*gates fail closed/i,
    );
  });

  test('runs independent parts together and small work directly without weakening independent review', () => {
    const readGuidance = (path: string) =>
      readFileSync(`skills/thoth-sdd/${path}.md`, 'utf8').replace(/\s+/g, ' ');
    const sdd = readGuidance('SKILL');
    const explore = readGuidance('references/phases/explore');
    const plan = readGuidance('references/phases/plan');
    const implement = readGuidance('references/phases/implement');
    const verify = readGuidance('references/phases/verify');

    expect(sdd).toContain('Root owns user intent');
    for (const guidance of [sdd, implement]) {
      expect(guidance).toMatch(
        /root works directly by default on small, sequential or coupled work, in any phase/i,
      );
      expect(guidance).toMatch(
        /two or more independent parts worth several minutes each, run them at the same time when that finishes sooner/i,
      );
      expect(guidance).toMatch(
        /none needs another's output and none writes the same file, generated artifact or shared state/i,
      );
      expect(guidance).toMatch(/no minimum count/i);
      expect(guidance).not.toMatch(/when worthwhile|at least \d+ children/i);
    }
    expect(sdd).toMatch(
      /never delegate just to double-check your work; required Oracle gates apply/i,
    );
    expect(sdd).toMatch(/root owns .*integration and final acceptance/i);
    expect(sdd).toMatch(
      /one independently testable part per Worker, never a whole feature/i,
    );
    expect(plan).toMatch(/which tasks can overlap and which must wait/i);
    for (const guidance of [plan, readGuidance('templates/change')])
      expect(guidance).toMatch(/`Needs`.*`Produces`.*`Writes`/i);
    expect(plan).toMatch(
      /rows without a mutual need or a shared write can run together/i,
    );
    expect(plan).toMatch(
      /crosses several layers, make the first task connect the whole path end to end/i,
    );
    expect(implement).toMatch(
      /launch ready independent assignments together in one message/i,
    );
    expect(implement).toMatch(/end the turn only when nothing else is ready/i);
    expect(implement).toMatch(
      /check the behavior and its wiring, not only that files exist/i,
    );
    expect(implement).toMatch(/return oversized assignments .*before editing/i);
    expect(implement).toMatch(
      /dependent assignment starts only after root accepts/i,
    );
    expect(implement).toMatch(/payment gateway/i);
    expect([sdd, plan, implement].join(' ')).not.toMatch(
      /prefer one subagent|both parts are sizeable|entire broad integration without/i,
    );
    expect(sdd).toContain('[explore phase](references/phases/explore.md)');
    for (const rule of [
      /start discovery directly, web and dependency\/vendor sources included/i,
      /broad or noisy, or would delay several minutes of other ready work, hand the rest to the read-only explorer/i,
      /quick lookups stay direct/i,
      /explicit direct-work or no-delegation instructions win/i,
      /question, the relevant verbatim request.*scope, starting points, what to return, required `SKILLS` or `none`, and `MEMORY`/i,
    ])
      expect.soft(explore).toMatch(rule);
    expect(explore).toMatch(
      /read-only explorer.*Pi Explorer.*native explorer/is,
    );
    for (const guidance of [sdd, implement])
      expect(guidance).toMatch(
        /Pi and OpenCode.*Designer.*visual or creative result decides success/i,
      );
    expect(explore).not.toMatch(
      /specific discovery ownership|known-source question|unlocated discovery path/i,
    );
    for (const guidance of [sdd, implement]) {
      for (const rule of [
        /before the first implementation edit or writer dispatch, root states[^.]*classification[^.]*resume-test reason[^.]*scope, owner, focused verification/i,
        /read-only answers and quick lookups need no checkpoint/i,
        /root works directly by default/i,
        /size, domain, price or phase alone never decide/i,
        /keep behavior, tests and docs together/i,
        /concurrent writers require agreed interfaces and disjoint edits/i,
        /honor explicit delegation requests/i,
        /substantial work[^.]*record and ready decision/i,
      ])
        expect.soft(guidance).toMatch(rule);
      expect(guidance).toMatch(/locate unknown causes first/i);
      expect(guidance).toMatch(
        /Worker.*visual quality.*logic or correctness.*authoritative rules in UI code/i,
      );
      expect(guidance).toMatch(/keep cohesive work with one owner/i);
      expect(guidance).toMatch(
        /explicit direct-work or no-delegation instructions win/i,
      );
      expect(guidance).toMatch(/preserve operator-selected model and effort/i);
    }
    for (const guidance of [sdd, verify]) {
      expect(guidance).toMatch(
        /first final judgment uses a fresh.*independent.*Oracle.*even if root wrote the change/i,
      );
      expect.soft(guidance).toMatch(/root repairs directly by default/i);
      expect
        .soft(guidance)
        .toMatch(/delegate only under the same ownership criteria/i);
      expect.soft(guidance).toMatch(/the writer cannot approve the repair/i);
      expect(guidance).toMatch(/no writer approves their own work/i);
      expect(guidance).toMatch(
        /independent review as unavailable only if the user prohibits delegation or review, or no Oracle is available/i,
      );
      expect(guidance).toMatch(
        /prior findings ledger and repair-diff regressions/i,
      );
      expect(guidance).toMatch(
        /same-gate retry.*native continuation.*fresh Oracle the ledger/i,
      );
      expect(guidance).toMatch(
        /three consecutive REJECT or FAIL rounds on one gate/i,
      );
    }
  });

  test('requires Oracle to recheck reported evidence in final verification', () => {
    const verify = readFileSync(
      'skills/thoth-sdd/references/phases/verify.md',
      'utf8',
    ).replace(/\s+/g, ' ');
    expect
      .soft(verify)
      .toMatch(/treats evidence reported by root or the writer as claims/i);
    expect
      .soft(verify)
      .toMatch(/reruns or inspects the decisive checks itself/i);
    expect
      .soft(verify)
      .toMatch(
        /prefer focused checks over full suites unless a risk requires/i,
      );
    expect
      .soft(verify)
      .toMatch(/outside the scope of cited S-n\/R-n.*nonblocking cautions/i);
  });

  test('requires delivery verdicts with a compact fallback before acting on any Oracle gate', () => {
    const sdd = readFileSync('skills/thoth-sdd/SKILL.md', 'utf8').replace(
      /\s+/g,
      ' ',
    );
    const plan = readFileSync('skills/plan-reviewer/SKILL.md', 'utf8').replace(
      /\s+/g,
      ' ',
    );
    const verify = readFileSync(
      'skills/thoth-sdd/references/phases/verify.md',
      'utf8',
    ).replace(/\s+/g, ' ');

    expect(sdd).toContain('## Specialist result validation');
    expect(sdd).toContain('node "<skill-dir>/scripts/validate-result.mjs"');
    expect(sdd).not.toContain('--role');
    expect(sdd).toContain('--review-kind');
    expect(sdd).toContain('--record-sha256');
    expect(sdd).toContain('--input');
    for (const guidance of [sdd, verify]) {
      expect(guidance).toContain('`mode:"no-record"`');
      expect(guidance).toContain('root passes `--no-record`');
      expect(guidance).toContain(
        'Oracle omits both `reviewedRecord` and `reviewedRecordSha256`.',
      );
      expect(guidance).toContain(
        'Do not combine `--no-record` with `--record-sha256` or plan-review.',
      );
    }
    const validation = sdd
      .split('## Specialist result validation')[1]
      .split('## Gates and CLI')[0];
    for (const rule of [
      'harness-delivered `thoth-gate-verdict` for every verdict before approval, repair routing, or counting a retry round',
      'exactly one per delivered result',
      'duplicates or one inside the envelope fence are invalid',
      'Require `valid:true` and the assigned `kind` and mode on every verdict',
      'Plan review summaries always use `mode:"record"`, even without record binding. Accept `record` null or the assigned record; ignore `recordDigest`.',
      'Record-bound final verification requires the assigned `record`, `mode:"record"`',
      '`recordDigest:"match"`',
      'Only validated `OKAY` or `PASS` approves its gate.',
      'Never re-emit the envelope to validate it',
      'Only when no verdict was delivered',
      'unchanged native result',
      'prints only the compact summary',
      '`recordDigest:"unavailable"`',
      'independently calculate the record-prefix SHA-256',
      'compare it with `recordSha256`',
      'without rerunning the validator',
      'Exit **0**',
      'Exit **1**',
      'Exit **2**',
    ])
      expect(validation).toContain(rule);
    expect(validation).not.toContain('piping is impractical');
    expect(sdd).toContain('one format-only repair request per assignment');
    expect(sdd).toContain('must not change findings or verdict');
    expect(sdd).toContain('contract failure, not an Oracle `BLOCKED` judgment');
    expect(sdd).toContain('including mode or binding mismatch');
    expect(sdd).toContain(
      'cannot approve the gate, route implementation/plan repairs, or count as a FAIL/REJECT round',
    );
    expect(sdd).toContain('leaves the gate unresolved');
    expect(sdd).toContain('installation drift');
    expect(sdd).toContain('ordinary delegations proceed');
    expect(sdd).toContain('custom agents');
    // A root-assigned Codex thoth-oracle gate is an Oracle gate; others never approve.
    expect(sdd.replace(/\s+/g, ' ')).toContain(
      'A gate root assigns to a Thoth role agent, including a user-created Codex `thoth-oracle`, is an Oracle gate result.',
    );
    expect(sdd).toContain('judged on content');
    expect(sdd).toContain('diagnosis` and `advice` never authorize');

    expect(plan).toContain('`thoth-result`');
    expect(plan).toContain('`review.kind: "plan-review"`');
    expect(plan).toContain('`review.verdict: "OKAY" | "REJECT"`');
    expect(plan).toContain('at most three blocking findings');
    expect(plan).toContain('harness-delivered `thoth-gate-verdict`');
    expect(plan).toContain('only when no verdict was delivered');
    expect(plan).toContain('`record` null or the assigned record');
    expect(plan).toContain('ignore `mode` and `recordDigest`');
    expect(plan).not.toContain('assigned `record`, and `mode:"record"`');
    expect(plan).toContain('Root records plan-review `OKAY`');
    expect(plan).not.toContain('Return `[OKAY]`');

    expect(verify).toContain('`review.kind: "final-verification"`');
    expect(verify).toContain('`review.verdict: "PASS" | "FAIL" | "BLOCKED"`');
    expect(verify).toContain('`reviewedRecord`');
    expect(verify).toContain('`reviewedRecordSha256`');
    expect(verify).toContain('harness-delivered `thoth-gate-verdict`');
    expect(verify).toContain('only when no verdict was delivered');
    expect(verify).toContain('whose digest matches');
    expect(verify).toContain(
      'Check assigned mode and binding on every verdict before approving, routing repairs, or counting a retry round.',
    );
    expect(verify).toContain(
      'sole authority for the verdict and reviewed digest',
    );
  });

  test.each([
    [
      'plan-reviewer/SKILL.md',
      'Can this exact plan satisfy its stated acceptance within its ownership/dependency/check boundaries? Return actual execution blockers and smallest repairs; do not redesign a feasible plan.',
    ],
    [
      'thoth-sdd/references/phases/verify.md',
      'Judge only the named R-n risks and regressions in what they touch; root closes other S-n outcomes with focused-check evidence.',
    ],
  ])('scopes the gate in %s', (path, question) => {
    const guidance = readFileSync(`skills/${path}`, 'utf8').replace(
      /\s+/g,
      ' ',
    );
    expect(guidance).toContain(question);
    expect(guidance).toContain('at most three blocking findings');
    expect(guidance).toContain('citing S-n or R-n');
    expect(guidance).toContain(
      'prior findings ledger and repair-diff regressions',
    );
    if (path.includes('plan-reviewer')) {
      expect(guidance).toContain('challenge the R-n list');
    }
  });

  test('requires independent native Codex attribution before using even a valid verdict', () => {
    const review =
      readFileSync('skills/thoth-sdd/SKILL.md', 'utf8')
        .split('### Codex review')[1]
        ?.split('###')[0]
        .replace(/\s+/g, ' ') ?? '';
    for (const rule of [
      /listed `thoth-oracle`.*spawn tool can select.*else the native default child/,
      /absolute.*SKILL\.md/,
      /fresh.*distinct from every author/,
      /assignment message.*Do not edit.*run mutating commands.*delegate.*approve your own work/,
      /inherited write access.*not a sandbox/,
      /Block.*known mutation.*required technical isolation/,
      /`fork_context: false`.*returned thread ID.*`wait_agent`.*`completed`/,
      /path.*native.*mapping.*ambiguous/,
      /`fork_turns: "none"`.*returned task path.*native `FINAL_ANSWER` sender.*exactly/,
      /mailbox activity.*quoted text.*role claims/,
      /stale.*duplicate.*mismatched.*invalid.*never fall back/,
    ])
      expect.soft(review).toMatch(rule);
  });

  test('declares the Codex v1 verdict path and v2 compact fallback', () => {
    const sdd = readFileSync('skills/thoth-sdd/SKILL.md', 'utf8').replace(
      /\s+/g,
      ' ',
    );
    for (const rule of [
      'Codex verdicts arrive only with multi-agent v1 `wait_agent` results when plugin hooks are enabled and trusted',
      '`agent` is the status-map key, not proof of Oracle provenance.',
      "Multi-agent v2 delivers the Oracle's `FINAL_ANSWER` as an inter-agent message with no hook, so no verdict arrives and root uses the explicit compact fallback below on the unchanged result.",
      'Only when no verdict was delivered (hook unavailable/untrusted, a Codex multi-agent v2 delivery, or a Claude background run without hand-back)',
    ])
      expect(sdd).toContain(rule);
  });

  test('describes frozen OpenCode verdicts on both native completion wrappers', () => {
    const sdd = readFileSync('skills/thoth-sdd/SKILL.md', 'utf8').replace(
      /\s+/g,
      ' ',
    );
    expect(sdd).toContain(
      'OpenCode appends one frozen `thoth-gate-verdict` line to each background Oracle gate completion report, stable across requests and plugin reloads.',
    );
    expect(sdd).toContain(
      '`<subagent sessionID=... state="completed">` on 2.3.0',
    );
    expect(sdd).toContain('`<background-result kind="subagent" ...>` on 2.4.3');
  });

  test('describes Claude hand-back delivery without foreground-only gate requirements in canonical and generated assets', () => {
    const skills = [
      'thoth-sdd/SKILL.md',
      'thoth-sdd/references/phases/verify.md',
      'plan-reviewer/SKILL.md',
    ];
    for (const path of [
      'src/agents/prompt-dialects.ts',
      'plugin/agents/orchestrator.md',
      ...['skills', 'plugin/skills'].flatMap((root) =>
        skills.map((path) => `${root}/${path}`),
      ),
      ...['agents-and-delegation', 'harness-packaging', 'testing'].map(
        (name) => `docs/agent/${name}.md`,
      ),
    ]) {
      const text = readFileSync(path, 'utf8').replace(/\s+/g, ' ');
      expect(text, path).toContain('Subagent hand-back');
      expect(text, path).toContain('foreground or background');
      expect(text, path).toContain('`agentId`');
      expect(text, path).toMatch(
        /content carries the report|`Agent` report content/,
      );
      expect(text, path).toMatch(/compact (?:CLI )?fallback/);
      expect(text, path).not.toMatch(
        /(?:run (?:Oracle )?(?:gate assignments|gate Oracles|gates) in the foreground|gates (?:must )?run in the foreground|gate assignments must use foreground|only completed foreground|completed foreground `Agent` results only|background (?:`Agent` )?runs get no (?:delivery )?verdict)/i,
      );
    }
  });

  test('requires unchanged final-verification envelope bookkeeping before archiving', () => {
    for (const path of [
      'skills/thoth-sdd/SKILL.md',
      'skills/thoth-sdd/references/phases/verify.md',
    ]) {
      const guidance = readFileSync(path, 'utf8').replace(/\s+/g, ' ');
      expect(guidance, path).toContain(
        '`verify` → fresh first final Oracle → root validates and embeds PASS → `archive.mjs` validates and archives',
      );
      expect(guidance, path).toContain(
        'unchanged final-verification envelope under `**Oracle envelope**:`',
      );
      expect(guidance, path).toContain(
        'post-PASS bookkeeping in Verification; no new review',
      );
      expect(guidance, path).toContain(
        'Plan-review envelopes are not embedded',
      );
      expect(guidance, path).toContain(
        'Archive validation requires exactly one valid PASS envelope matching the record path and prefix digest',
      );
      expect(guidance, path).toContain(
        'sole authority for the verdict and reviewed digest',
      );
      expect(guidance, path).not.toMatch(
        /`\*\*(?:Verdict|Reviewed record SHA-256|Reviewer|Independent from implementer)\*\*/i,
      );
    }
    expect(readFileSync('skills/thoth-archive/SKILL.md', 'utf8')).toContain(
      'unchanged, matching PASS envelope',
    );
  });

  test('keeps generated assets byte-identical and relative references resolvable', () => {
    const packageRoot = mkdtempSync(join(tmpdir(), 'thoth-contracts-'));

    try {
      writeFileSync(
        join(packageRoot, 'package.json'),
        `${JSON.stringify({ name: 'thoth-agents', version: '0.3.0' })}\n`,
      );
      generateIntegrationPackages({ projectRoot: packageRoot });
      const canonicalRoot = join(process.cwd(), 'skills');
      const generatedRoots = [
        join(packageRoot, 'plugin', 'skills'),
        join(process.cwd(), 'plugin', 'skills'),
      ];

      for (const skillName of THOTH_OWNED_SKILL_NAMES) {
        const canonicalSkillRoot = join(canonicalRoot, skillName);
        const canonicalFiles = filesBelow(canonicalSkillRoot).sort();
        for (const generatedRoot of generatedRoots) {
          const generatedSkillRoot = join(generatedRoot, skillName);
          expect(
            filesBelow(generatedSkillRoot).sort(),
            generatedSkillRoot,
          ).toEqual(canonicalFiles);
          for (const file of canonicalFiles) {
            expect(
              readFileSync(join(generatedSkillRoot, file)),
              `${skillName}/${file}`,
            ).toEqual(readFileSync(join(canonicalSkillRoot, file)));
          }
        }

        const skill = readFileSync(
          join(canonicalSkillRoot, 'SKILL.md'),
          'utf8',
        );
        const relativeAssets = [
          ...skill.matchAll(/`<skill-dir>\/([^`{}]+)`/g),
          ...skill.matchAll(/\]\((?!https?:)([^)#]+)(?:#[^)]+)?\)/g),
        ].map((match) => match[1]);
        for (const asset of relativeAssets) {
          expect(existsSync(join(canonicalSkillRoot, asset)), asset).toBe(true);
        }
      }

      const initSkill = readFileSync(
        join(canonicalRoot, 'thoth-init', 'SKILL.md'),
        'utf8',
      );
      expect(initSkill).toContain('node "<skill-dir>/scripts/init.mjs"');
      expect(initSkill).toContain('`.thoth/changes/archive/`');
      expect(initSkill).toMatch(
        /preserve an existing\s+constitution and all existing `\.thoth` change\/spec history byte-for-byte/i,
      );
      const sddSkill = readFileSync(
        join(canonicalRoot, 'thoth-sdd', 'SKILL.md'),
        'utf8',
      );
      expect(sddSkill).toContain('`.thoth/changes/<id>.md`');
      expect(sddSkill).toMatch(/file count never classifies/i);
      expect(sddSkill).toMatch(/apply these rules across all workflow stages/i);
      const withoutExemptPhrases = (wording: string) =>
        wording.replace(
          /\b(?:direct work|direct-work|full role scope)\b/gi,
          '',
        );
      const rejectedRoute =
        /\b(?:Direct|Accelerated|Full)\s+(?:route|work|is)/i;
      for (const [wording, rejected] of [
        ['Direct is the route for tiny changes', true],
        ['accelerated', false],
        ['"route":"full"', false],
        ['Full routes remain available', true],
        ['Full workflows remain available', true],
        ['direct workforce', true],
        ['full role scopes', false],
        ['direct work; Full routes remain available', true],
      ] as const) {
        expect
          .soft(rejectedRoute.test(withoutExemptPhrases(wording)), wording)
          .toBe(rejected);
      }
      for (const currentWording of [
        'During planning, specialists supply context within their full role scope; root never assigns them to create, modify or correct SDD files.',
        'Explicit direct-work or no-delegation instructions win.',
        'DIRECT WORK, DIRECT-WORK, FULL ROLE SCOPE.',
      ]) {
        expect(withoutExemptPhrases(currentWording)).not.toMatch(rejectedRoute);
      }
      expect(withoutExemptPhrases(sddSkill)).not.toMatch(rejectedRoute);

      const changeTemplate = readFileSync(
        join(canonicalRoot, 'thoth-sdd', 'templates', 'change.md'),
        'utf8',
      );
      expect(changeTemplate).toContain('- [ ] S-n: <one outcome>');
      expect(changeTemplate).toContain('- [ ] S-1: TBD');
      expect(changeTemplate).toContain('  - Owner:');
      expect(changeTemplate).toContain('  - Writes:');
      expect(changeTemplate).toContain('  - Check:');
    } finally {
      rmSync(packageRoot, { recursive: true, force: true });
    }
  });
});
