import fs from 'node:fs';
import { expect, it } from 'vitest';
import { chooseSpecialist, parseSpecialists } from './specialists';

it('sets model and effort for the named roles only', () => {
  const choices = parseSpecialists(
    'designer=anthropic/claude-sonnet-5-6:medium, worker=openai-codex/gpt-6.3-astra:medium',
  );
  expect([...choices.keys()]).toEqual(['thoth-designer', 'thoth-worker']);
  const shipped = fs.readFileSync(
    new URL('../../pi/agents/thoth-designer.md', import.meta.url),
    'utf8',
  );
  const choice = choices.get('thoth-designer');
  if (!choice) throw new Error('missing choice');
  const text = chooseSpecialist(shipped, choice);
  expect(text).toMatch(/^model: "anthropic\/claude-sonnet-5-6"$/m);
  expect(text).toMatch(/^effort: "medium"$/m);
  expect(text.split('\n')).toHaveLength(shipped.split('\n').length);
  expect(parseSpecialists(undefined).size).toBe(0);
});

it.each([
  'worker',
  'worker=gpt:medium',
  'worker=a/b',
  'worker=a/b:huge',
])('rejects %s instead of running with the wrong model', (value) => {
  expect(() => parseSpecialists(value)).toThrow(/role=provider\/model:effort/);
});
