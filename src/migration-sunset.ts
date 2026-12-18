/**
 * Migration code sunset registry.
 *
 * Every unit that only exists to detect, convert, clean up, preserve or report
 * state from an earlier thoth-agents version or layout carries one
 * `@migration-sunset <date> <id>` marker in each listed file and an entry here.
 * On and after MIGRATION_SUNSET, src/migration-sunset.test.ts fails until the
 * listed code, its markers and its entries are removed (callers included).
 * See docs/agent/testing.md#migration-sunset.
 */
export const MIGRATION_SUNSET = '2027-03-17';

export interface MigrationUnit {
  /** Kebab-case id used by the source markers. */
  id: string;
  /**
   * Repository-relative files mapped to the top-level symbols that hold the
   * migration code (whole symbol or branches), or `*` for the whole module.
   */
  files: Readonly<Record<string, readonly string[]>>;
  /** Legacy state handled and where it came from. */
  handles: string;
}

export const MIGRATION_UNITS: readonly MigrationUnit[] = [
  {
    id: 'codex-marketplace',
    files: {
      'src/cli/codex-plugin-install.ts': [
        'LEGACY_MARKETPLACE_SOURCE',
        'LEGACY_MARKETPLACE_NAMES',
        'CodexLegacyCleanupRoot',
      ],
    },
    handles:
      'Old Codex plugin ids, marketplace provenance and cache/snapshot roots.',
  },
  {
    id: 'claude-marketplace',
    files: {
      'src/cli/claude-code-install.ts': [
        'LEGACY_MARKETPLACE_SOURCE',
        'LEGACY_MARKETPLACE_NAMES',
      ],
    },
    handles: 'Old Claude Code marketplace and plugin identity warnings.',
  },
  {
    id: 'codex-roles',
    files: {
      'src/cli/codex-paths.ts': ['LEGACY_ROLE_NAMES'],
      'src/cli/codex-install.ts': ['legacyEfforts', 'buildCodexSetupPlan'],
    },
    handles:
      'Retired Codex role TOMLs: digests, preferences and backups (role TOMLs retired for native delegation).',
  },
  {
    id: 'codex-root-trust',
    files: { 'src/cli/codex-install.ts': ['buildCodexSetupPlan'] },
    handles:
      'Old subagent_start hook trust, root markers and interrupted journal warnings.',
  },
  {
    id: 'codex-capacity',
    files: { 'src/cli/codex-install.ts': ['buildCodexSetupPlan'] },
    handles:
      'Restoring the prior Codex thread count after the managed value 6.',
  },
  {
    id: 'codex-retired-flag',
    files: {
      'src/cli/codex-install.ts': [
        'CODEX_MODEL_GUIDANCE',
        'CODEX_REPLACEMENT_RETIRED',
      ],
    },
    handles: 'Retired replacement flag and role model guidance.',
  },
  {
    id: 'codex-frozen-agents',
    files: {
      'src/harness/adapters/codex-legacy-agents.ts': ['*'],
      'src/harness/adapters/codex.ts': ['renderLegacyCodexAgentArtifacts'],
    },
    handles: 'Frozen 0.7.0 Codex agent TOMLs for ownership attribution.',
  },
  {
    id: 'integration-layout',
    files: {
      'src/harness/generate-integration-packages.ts': [
        'LEGACY_INTEGRATIONS_ROOT',
        'LEGACY_INTEGRATION_ROOTS',
      ],
    },
    handles: 'Old integrations/{codex,claude-code} package layout.',
  },
  {
    id: 'model-state',
    files: { 'src/cli/managed-state-io.ts': ['isLegacyManagedModelState'] },
    handles: 'Released pre-digest managed model state ({version, models}).',
  },
  {
    id: 'retired-roles',
    files: { 'src/config/retired-role.ts': ['*'] },
    handles:
      'Ignored Librarian and Designer roles everywhere and Explorer outside Pi.',
  },
  {
    id: 'retired-profiles',
    files: { 'src/opencode/profiles/store.ts': ['parseNamedModelProfile'] },
    handles: 'Retired role keys kept out of OpenCode runtime profiles.',
  },
  {
    id: 'openai-pairs',
    files: {
      'src/config/constants.ts': [
        'LEGACY_OPENAI_PRESET',
        'PREVIOUS_OPENAI_PAIRS',
        'previousOpenAIPresets',
      ],
    },
    handles: 'Previous GPT-6/6.1 default pairs for upgrade comparison.',
  },
  {
    id: 'opencode-presets',
    files: { 'src/cli/opencode-profiles.ts': ['withoutLegacyPresets'] },
    handles: 'Legacy preset/presets OpenCode config keys.',
  },
  {
    id: 'opencode-roster',
    files: { 'src/cli/operations/opencode.ts': ['hasLegacySevenAgentRoster'] },
    handles: 'Inline seven-agent OpenCode roster without a managed profile.',
  },
  {
    id: 'opencode-plugin',
    files: { 'src/cli/config-io.ts': ['mergeOpenCodeMainConfig'] },
    handles: 'Singular OpenCode plugin entry migrated to plugins.',
  },
  {
    id: 'opencode-skills',
    files: {
      'src/cli/owned-skills.ts': [
        'LegacyOpenCodeSkillMove',
        'getLegacyOpenCodeSkillBackupRoot',
        'inspectLegacyOpenCodeSkills',
        'legacyOpenCodeSkillNotice',
      ],
      'src/cli/opencode-skill-consent.ts': ['*'],
    },
    handles: 'Shadow OpenCode skill copies: consent, move and backup.',
  },
  {
    id: 'pi-root-skills',
    files: { 'src/cli/pi-migration.ts': ['*'] },
    handles:
      'Pi APPEND_SYSTEM block, copied skills and .thoth-agents-legacy.bak (2026-09).',
  },
  {
    id: 'pi-replaced-packages',
    files: {
      'src/cli/pi-install.ts': [
        'PI_REPLACED_PACKAGES',
        'findPiReplacedPackages',
      ],
    },
    handles:
      'rpiv questions/todo and Upstash Context7 packages replaced in 2026-10/11.',
  },
  {
    id: 'pi-retired-defs',
    files: {
      'src/cli/pi-retired-tools.ts': ['*'],
      'src/cli/pi-resources.ts': [
        'PI_RETIRED_MIGRATION_PLANNED',
        'retiredPiSettingsWarnings',
        'readRetiredSources',
        'retirePiSources',
      ],
    },
    handles:
      'Retired Pi Librarian (v0.18.0) and Designer (v0.21.0) definitions and backups.',
  },
  {
    id: 'pi-obsolete',
    files: { 'src/cli/pi-resources.ts': ['OBSOLETE_PI_SPECIALIST_NAMES'] },
    handles: 'Obsolete thoth-quick and thoth-deep Pi specialists.',
  },
  {
    id: 'pi-model-shape',
    files: { 'src/cli/pi-resources.ts': ['preserveOverrides'] },
    handles: 'Thinking aliases, thoth-model-inherit and previous Pi defaults.',
  },
  {
    id: 'pi-tool-aliases',
    files: {
      'src/cli/pi-resources.ts': ['RENAMED_TOOLS', 'migrateManagedTools'],
    },
    handles: 'Renamed background, Antigravity, Codex and memory tool grants.',
  },
  {
    id: 'pi-context7',
    files: {
      'src/cli/pi-resources.ts': ['migrateContext7Grants'],
      'src/cli/pi-tool-config.ts': [
        'RETIRED_CONTEXT7_GRANTS',
        'assertPiProxySafe',
      ],
    },
    handles: 'Direct Context7 grants migrated to the MCP proxy.',
  },
  {
    id: 'pi-worker-tools',
    files: {
      'src/cli/pi-resources.ts': ['appendWorkerGrants', 'migratePiWorkerTools'],
      'src/cli/pi-tool-config.ts': [
        'parseToolsField',
        'readPiSpecialistToolOverrides',
      ],
    },
    handles:
      'Retired specialist grants transferred to Worker and retired parsing.',
  },
  {
    id: 'pi-project-tools',
    files: {
      'src/cli/pi-project-tools.ts': [
        'PiProjectToolMigrationOptions',
        'migratePiProjectTools',
      ],
    },
    handles: 'Designer project subagents.json overlays merged into Worker.',
  },
  {
    id: 'image-settings',
    files: {
      'pi-packages/pi-image-gen/src/settings-migrate.ts': ['*'],
      'pi-packages/pi-image-gen/src/config.ts': [
        'validateImageConfigVersion',
        'loadImageGenSettings',
      ],
      'pi-packages/pi-image-gen/src/types/desktop.ts': ['ImageGenSettings'],
    },
    handles:
      'Unversioned/v1 pi-image-gen defaults migrated to v2 (2026-12-10).',
  },
  {
    id: 'bg-shell',
    files: {
      'pi-packages/pi-background-tasks/src/registry.ts': ['inspectMeta'],
    },
    handles: 'Persisted boolean or missing background-task shell values.',
  },
  {
    id: 'subagent-history',
    files: {
      'pi-packages/pi-subagents/src/thread-view.ts': [
        'closesLegacyAttempt',
        'normalizeLegacyAttemptPrefix',
      ],
      'pi-packages/pi-subagents/src/render/problem-message.ts': [
        'legacyReport',
      ],
    },
    handles: 'Older subagent attempts and messages without structured details.',
  },
  {
    id: 'agy-acp-bin',
    files: {
      'pi-packages/pi-antigravity-bridge/src/config.ts': ['removeLegacyAcpBin'],
    },
    handles: 'Old Antigravity acp.bin config key.',
  },
  {
    id: 'agy-workspace-hooks',
    files: {
      'pi-packages/pi-antigravity-bridge/src/approval-hook.ts': [
        'sweepWorkspaceGateGroups',
      ],
    },
    handles:
      'Gate groups that bridge 1.6.x staged in workspace .agents/hooks.json.',
  },
];

/** Units still present on or after the sunset date (UTC). */
export function expiredMigrations(
  now: Date,
  units: readonly MigrationUnit[] = MIGRATION_UNITS,
): readonly MigrationUnit[] {
  return now.getTime() >= Date.parse(`${MIGRATION_SUNSET}T00:00:00Z`)
    ? units
    : [];
}
