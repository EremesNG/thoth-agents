import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { loadSubagentsFromDir } from '../src/config.js';
import {
  appendModelFamilyInstructions,
  detectModelFamily,
} from '../src/model-family.js';

const overlays = {
  openai: '<model-profile family="openai">\n- Test\n</model-profile>',
  claude: 'Claude instructions',
  gemini: 'Gemini instructions',
};

it('loads only string family fields and keeps them separate from the body', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subagent-families-'));
  try {
    const write = (name: string, fields: string) =>
      fs.writeFileSync(
        path.join(dir, `${name}.md`),
        `---\n${fields}\n---\nBody\n`,
      );
    write(
      'all',
      Object.entries(overlays)
        .map(
          ([family, text]) => `model_family_${family}: ${JSON.stringify(text)}`,
        )
        .join('\n'),
    );
    write('legacy', 'description: No family fields');
    write(
      'mixed',
      'model_family_openai: false\nmodel_family_claude: [bad]\nmodel_family_gemini: Gemini instructions',
    );
    const [all, legacy, mixed] = loadSubagentsFromDir(dir, 'project');
    expect(all.instructions).toBe('Body');
    expect(all.modelFamilyInstructions).toEqual(overlays);
    expect(legacy).not.toHaveProperty('modelFamilyInstructions');
    expect(mixed.modelFamilyInstructions).toEqual({ gemini: overlays.gemini });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it('matches the shared model-id cases and appends only the serving family', () => {
  const cases = JSON.parse(
    fs.readFileSync(
      new URL('../../../src/agents/model-family-cases.json', import.meta.url),
      'utf8',
    ),
  );
  const body = 'Body\n';
  for (const { id, family } of cases) {
    expect(detectModelFamily(id), id).toBe(family);
    const overlay = overlays[family as keyof typeof overlays];
    expect(appendModelFamilyInstructions(body, overlays, id), id).toBe(
      overlay ? `${body}\n\n${overlay}` : body,
    );
  }
  expect(appendModelFamilyInstructions(body, overlays, undefined)).toBe(body);
  expect(appendModelFamilyInstructions(body, {}, 'gpt-5')).toBe(body);
});
