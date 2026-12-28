import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LEGACY_OPENAI_PRESET } from '../config/constants';
import {
  effectiveOpenCodeProfile,
  openCodeProfileStore,
  syncOpenCodeProfile,
} from './opencode-profiles';
import { MODEL_MAPPINGS } from './providers';

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'thoth-cli-profiles-'));
  vi.stubEnv('OPENCODE_CONFIG_DIR', root);
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

function configure(config: unknown) {
  fs.writeFileSync(
    path.join(root, 'thoth-agents.json'),
    JSON.stringify(config),
  );
}

it('matches runtime scalar and array pairs through root and profile inheritance', () => {
  const config = {
    agents: {
      worker: {
        model: ['p/base', { id: 'p/backup', variant: 'low' }],
        variant: 'high',
      },
      oracle: { model: [{ id: 'p/oracle', variant: 'low' }], variant: 'high' },
      orchestrator: { variant: 'low' },
    },
  };
  configure(config);
  expect(effectiveOpenCodeProfile().agents).toMatchObject({
    worker: { model: 'p/base' },
    oracle: { model: 'p/oracle', variant: 'low' },
    orchestrator: { model: 'openai/gpt-6.2-sol', variant: 'low' },
  });
  expect(effectiveOpenCodeProfile().agents.worker).not.toHaveProperty(
    'variant',
  );
  const store = openCodeProfileStore();
  store.save('global', 'custom', {
    agents: {
      worker: { variant: 'max' },
      oracle: { model: 'p/new' },
    },
  });
  store.setGlobalActive('custom');
  expect(effectiveOpenCodeProfile().agents.worker).toEqual({
    model: 'p/base',
    variant: 'max',
  });
  expect(effectiveOpenCodeProfile().agents.oracle).toEqual({
    model: 'p/new',
  });
});

it('warns when reading a mixed legacy profile and root config without changing Worker choices', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const store = openCodeProfileStore();
    const file = store.paths.global;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        active: 'mixed',
        profiles: {
          mixed: {
            agents: {
              librarian: null,
              explorer: { variant: 'max' },
              designer: { variant: 'low' },
              worker: { variant: 'high' },
            },
          },
        },
      }),
    );
    configure({
      agents: {
        librarian: { model: 'ignored/model' },
        explorer: { model: 'retired/explorer' },
        designer: { model: 'custom/art' },
        worker: { model: 'custom/worker' },
      },
    });
    const profile = effectiveOpenCodeProfile();
    expect(profile.agents.worker).toEqual({
      model: 'custom/worker',
      variant: 'high',
    });
    expect(profile.agents.designer).toEqual({
      model: 'custom/art',
      variant: 'low',
    });
    for (const role of ['librarian', 'explorer']) {
      expect(profile.agents).not.toHaveProperty(role);
      for (const file of ['profiles[.]json', 'thoth-agents[.]json']) {
        expect(warn).toHaveBeenCalledWith(
          expect.stringMatching(
            new RegExp(`${role}.*not transferred.*${file}`),
          ),
        );
      }
    }
  } finally {
    warn.mockRestore();
  }
});

it('advances previous shipped pairs in openai and the active agents roster, preserving overrides and unrelated profiles', () => {
  const store = openCodeProfileStore();
  const previous = {
    agents: Object.fromEntries(
      // Explorer ships only on Pi; OpenCode profiles hold the shared roster.
      Object.entries(LEGACY_OPENAI_PRESET)
        .filter(([role]) => role !== 'explorer')
        .map(([role, value]) => [
          role,
          { model: `openai/${value.model}`, variant: value.effort },
        ]),
    ),
  };
  store.save('global', 'openai', previous);
  const applied = structuredClone(previous);
  applied.agents.oracle = { model: 'openai/gpt-6.1-sol', variant: 'xhigh' };
  applied.agents.worker = { model: 'custom/worker', variant: 'high' };
  // Same legacy model, different effort is also an operator override.
  applied.agents.orchestrator.variant = 'low';
  store.save('global', 'agents', applied);
  store.save('global', 'personal', previous);
  store.setGlobalActive('agents');
  syncOpenCodeProfile();
  const document = store.read('global');
  expect(document.active).toBe('agents');
  expect(document.profiles.openai.agents).toEqual(MODEL_MAPPINGS.openai);
  expect(document.profiles.agents.agents.oracle).toEqual({
    model: 'openai/gpt-6.3-astra',
    variant: 'high',
  });
  expect(document.profiles.agents.agents.worker).toEqual({
    model: 'custom/worker',
    variant: 'high',
  });
  expect(document.profiles.agents.agents.orchestrator).toEqual(
    applied.agents.orchestrator,
  );
  expect(document.profiles.personal).toEqual(previous);
});
