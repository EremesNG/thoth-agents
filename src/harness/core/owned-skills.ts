export const THOTH_OWNED_SKILL_NAMES = [
  'thoth-init',
  'thoth-sdd',
  'thoth-constitution',
  'thoth-archive',
  'plan-reviewer',
  'final-verifier',
] as const;

/** Codex-only skills: sourced from codex-skills/, outside Pi's ./skills root. */
export const CODEX_ONLY_SKILL_NAMES = ['thoth-codex-agents'] as const;

export type ThothOwnedSkillName = (typeof THOTH_OWNED_SKILL_NAMES)[number];
