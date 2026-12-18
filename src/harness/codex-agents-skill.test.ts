import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const ROOT = process.cwd();
const SOURCE = join(ROOT, 'codex-skills', 'thoth-codex-agents', 'SKILL.md');
const GENERATED = join(
  ROOT,
  'plugin',
  'codex-skills',
  'thoth-codex-agents',
  'SKILL.md',
);
const skill = readFileSync(SOURCE, 'utf8').replace(/\r\n/g, '\n');
const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(skill)?.[1] ?? '';
const body = skill.slice(frontmatter.length);

function field(name: string): string {
  return (
    new RegExp(`^${name}:\\s*(.+?)\\s*$`, 'm').exec(frontmatter)?.[1] ?? ''
  );
}

// Exact TOML values the skill must write; root and payloads stay authoritative.
const ROLES = {
  'thoth-explorer': {
    family: 'luna',
    effort: 'max',
    description:
      'Thoth read-only discovery: repository flow and vendor or web research.',
    instructions:
      "You are thoth-explorer, Thoth's read-only discovery role. Follow the Thoth role instructions, scope and skills in your assignment. Do not edit files.",
  },
  'thoth-worker': {
    family: 'sol',
    effort: 'medium',
    description:
      'Thoth bounded implementation: design, logic, implementation and tests.',
    instructions:
      "You are thoth-worker, Thoth's implementation role. Follow the Thoth role instructions, scope and skills in your assignment.",
  },
  'thoth-oracle': {
    family: 'astra',
    effort: 'high',
    description:
      'Thoth independent review: SDD gates, hard diagnosis and risk judgment.',
    instructions:
      "You are thoth-oracle, Thoth's independent reviewer. Follow the Thoth role instructions, scope and skills in your assignment. Do not edit files, run mutating commands, delegate, or approve your own work.",
  },
} as const;

describe('thoth-codex-agents skill', () => {
  test('is a valid Codex-only Agent Skill shipped unchanged in the Codex tree', () => {
    expect(field('name')).toBe('thoth-codex-agents');
    const description = field('description');
    expect(description).toMatch(/Codex/);
    expect(description).toMatch(/thoth-explorer.*thoth-worker.*thoth-oracle/);
    expect(description.length).toBeLessThanOrEqual(1024);
    expect(field('license')).toBe('MIT');
    expect(field('compatibility')).toMatch(/Codex/);
    expect(readFileSync(GENERATED, 'utf8').replace(/\r\n/g, '\n')).toBe(skill);
  });

  test('S-2: asks scope, then family and effort per role with recommendations', () => {
    expect(body).toContain('request_user_input');
    expect(body).toMatch(/global[^\n]*`~\/\.codex\/agents\/`/i);
    expect(body).toMatch(/project[^\n]*`\.codex\/agents\/`/i);
    // Live S-9: Codex skips project config in untrusted projects and protects
    // `.codex/` under the workspace-write sandbox.
    expect(body).toMatch(/only in projects Codex trusts/);
    expect(body).toMatch(/protects `\.codex\/`[^.]*approv/);
    for (const [name, role] of Object.entries(ROLES))
      expect(body, name).toMatch(
        new RegExp(`\\| \`${name}\` \\| ${role.family} \\| ${role.effort} \\|`),
      );
    expect(body).toMatch(/families?[^\n]*luna, sol(?:,| and) astra/i);
  });

  test('S-3: resolves families from the client model list without versioned ids', () => {
    expect(body).not.toMatch(/gpt-\d/);
    expect(body).not.toMatch(/\d+\.\d+-(?:luna|sol|astra)/);
    expect(body).toContain('`~/.codex/models_cache.json`');
    expect(body).toMatch(/`visibility` is `list`/);
    expect(body).toMatch(/highest version/i);
    expect(body).toContain('`supported_reasoning_levels`');
    expect(body).toMatch(/cannot resolve[^\n]*ask the user/i);
  });

  test('S-4: writes only the three role files with the agreed fields', () => {
    for (const [name, role] of Object.entries(ROLES)) {
      expect(body, name).toContain(`\`${name}.toml\``);
      expect(body, name).toContain(`name = "${name}"`);
      expect(body, name).toContain(`description = "${role.description}"`);
      expect(body, name).toContain(
        `developer_instructions = "${role.instructions.replaceAll('"', '\\"')}"`,
      );
    }
    expect(body).toMatch(
      /only[^\n]*`thoth-explorer\.toml`, `thoth-worker\.toml` and `thoth-oracle\.toml`/i,
    );
    for (const key of [
      'sandbox_mode',
      'approval_policy',
      'model_provider',
      'mcp_servers',
    ])
      expect(body).toMatch(new RegExp(`never[^\\n]*\`${key}\``, 'i'));
    expect(body).toMatch(/do not create a read-only sandbox/i);
    expect(body).toMatch(/before replacing[^\n]*show the change/i);
    expect(body).toMatch(/\.bak-<timestamp>/);
    expect(body).toMatch(/never[^\n]*`config\.toml`/i);
  });

  test('S-5: edits existing role files in place', () => {
    expect(body).toMatch(/current model and effort/i);
    expect(body).toMatch(/only the roles the user changes/i);
    expect(body).toMatch(/preserve[^\n]*other keys/i);
    expect(body).toMatch(/never[^\n]*other agent files/i);
  });

  test('S-5: changes only the fields the user selects (final FAIL R-1)', () => {
    // Keep/change is asked per field, so an effort-only edit keeps the model.
    expect(body).toMatch(/keep or change the model and the effort separately/i);
    expect(body).toMatch(
      /resolve the newest model only for a role whose family the user changes/i,
    );
    expect(body).toMatch(
      /kept model, validate the new effort against that exact model/i,
    );
    expect(body).toMatch(/never upgrade a kept model/i);
  });

  test('S-5: creates a missing role on re-invocation only when selected (final FAIL round 2)', () => {
    expect(body).not.toMatch(/set up missing roles fully/i);
    expect(body).toMatch(/if no role file exists, set up all three/i);
    expect(body).toMatch(
      /otherwise, offer each absent role as an optional addition and create it only if the user selects it/i,
    );
    expect(body).toMatch(/a skipped mismatched file is not absent/i);
  });

  test('S-4: leaves files whose name does not match the filename untouched (final FAIL R-1)', () => {
    expect(body).toMatch(
      /`name` is missing or differs from the filename stem[^.]*leave that file untouched/i,
    );
    expect(body).toMatch(/built-in agent such as `worker`/);
  });
});
