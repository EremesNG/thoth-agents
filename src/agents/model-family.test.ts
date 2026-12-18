import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { detectModelFamily as detectInPiSubagents } from '../../pi-packages/pi-subagents/src/model-family';
import {
  detectModelFamily,
  modelFamilyOverlayFor,
  OVERLAY_FAMILIES,
  renderModelFamilyOverlay,
} from './model-family';

const CASES = JSON.parse(
  readFileSync(new URL('./model-family-cases.json', import.meta.url), 'utf8'),
) as Array<{ id: string; family: string; note: string }>;

describe('detectModelFamily', () => {
  test.each(CASES)('$id → $family ($note)', ({ id, family }) => {
    expect(detectModelFamily(id)).toBe(family);
    // pi-subagents selects child overlays with its own copy of the detector.
    expect(detectInPiSubagents(id)).toBe(family);
  });

  test('treats a missing model as generic', () => {
    expect(detectModelFamily(undefined)).toBe('generic');
    expect(modelFamilyOverlayFor(undefined)).toBeUndefined();
  });
});

describe('model-family overlays', () => {
  test.each(
    OVERLAY_FAMILIES,
  )('%s overlay has at most four bullets', (family) => {
    const overlay = renderModelFamilyOverlay(family);
    expect(overlay).toMatch(
      new RegExp(
        `^<model-profile family="${family}">\\n[\\s\\S]+\\n</model-profile>$`,
      ),
    );
    const bullets = overlay.split('\n').filter((line) => line.startsWith('- '));
    expect(bullets.length).toBeGreaterThan(0);
    expect(bullets.length).toBeLessThanOrEqual(4);
  });

  test('generic models get no overlay', () => {
    expect(modelFamilyOverlayFor('google/gemma-4-31b-it')).toBeUndefined();
  });

  test('overlays carry no role-specific line', () => {
    for (const family of OVERLAY_FAMILIES)
      expect(renderModelFamilyOverlay(family)).not.toMatch(
        /visual intent|challenge assumptions|repository anchors|ownership proportionally/i,
      );
  });
});
