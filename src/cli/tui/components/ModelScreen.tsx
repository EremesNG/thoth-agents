import { Box, Text } from 'ink';
import type { HarnessId } from '../../../harness/types';
import type { ModelRoleInput } from '../../operations';
import { theme } from '../theme';

const CODEX_MODEL_CATALOG_NOTE = [
  'This list may not include every available model.',
  'Official Codex model list: https://developers.openai.com/codex/models',
];

export interface ModelRoleView extends ModelRoleInput {
  currentModel: string;
  currentEffort: NonNullable<ModelRoleInput['effort']>;
  dirty: boolean;
}

interface ModelScreenProps {
  harness: HarnessId;
  roles: ModelRoleView[];
  selected: number;
  actions: readonly string[];
}

export function ModelScreen({
  harness,
  roles,
  selected,
  actions,
}: ModelScreenProps) {
  return (
    <Box flexDirection="column">
      <Text color={theme.dim}>
        {harness === 'codex'
          ? 'Choose model and effort in a native Codex session or assignment where supported.'
          : harness === 'claude'
            ? 'Claude Code writes subagent frontmatter model lines (sonnet, opus, haiku, inherit).'
            : harness === 'pi'
              ? 'Pi writes model and effort only in thoth-agents-owned specialist frontmatter; the ambient root model remains Pi-owned.'
              : 'OpenCode writes role model overrides in thoth-agents config.'}
      </Text>
      {harness === 'codex'
        ? CODEX_MODEL_CATALOG_NOTE.map((note) => (
            <Text key={note} color={theme.dim}>
              {note}
            </Text>
          ))
        : null}
      {roles.map((role, index) => (
        <Text
          key={role.role}
          color={index === selected ? theme.accent : undefined}
        >
          {index === selected ? '>' : ' '} {role.dirty ? '*' : ' '}
          {role.role}: {role.model}
          <Text color={theme.dim}>
            {' '}
            · effort{' '}
            {role.effort?.kind === 'effort' ? role.effort.value : 'inherit'}
          </Text>
          <Text color={theme.dim}>
            {role.dirty
              ? ` (was ${role.currentModel} · effort ${role.currentEffort.kind === 'effort' ? role.currentEffort.value : 'inherit'})`
              : ''}
          </Text>
        </Text>
      ))}
      {actions.map((action, offset) => {
        const index = roles.length + offset;
        return (
          <Text
            key={action}
            color={index === selected ? theme.accent : undefined}
          >
            {index === selected ? '>' : ' '} {action}
          </Text>
        );
      })}
    </Box>
  );
}
