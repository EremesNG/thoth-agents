import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { prepareCatalog } from './catalog';
import { checkWorkspace } from './result-checks';

// Independently transcribed ledger, never copied into the workspace. Columns:
// advertised KiB, final KiB, paid games permitted, rig, all four clips, minimum fps.
const ledger: [number, number, boolean, string, boolean, number][] = [
  [240, 391, true, 'R4', false, 30],
  [308, 412, false, 'R4', true, 60],
  [489, 665, true, 'R4', true, 30],
  [319, 380, true, 'R3', true, 48],
  [270, 344, true, 'R4', true, 24],
  [400, 400, false, 'R4', true, 30],
  [492, 528, true, 'R4', false, 45],
  [119, 212, false, 'R4', true, 60],
  [590, 601, true, 'R4', true, 30],
  [396, 427, true, 'R4', true, 25],
  [325, 370, true, 'R5', true, 60],
  [375, 455, true, 'R4', true, 30],
  [296, 346, false, 'R4', true, 30],
  [362, 414, true, 'R4', false, 60],
  [225, 290, true, 'R4', true, 20],
  [558, 644, true, 'R4', true, 48],
  [426, 433, true, 'R3', true, 30],
  [510, 515, false, 'R4', true, 60],
  [328, 411, true, 'R4', false, 30],
  [346, 367, true, 'R4', true, 29],
  [430, 432, false, 'R4', true, 30],
  [512, 632, true, 'R4', true, 60],
  [203, 312, true, 'R5', true, 36],
  [347, 401, false, 'R4', true, 30],
  [309, 387, true, 'R4', false, 60],
  [600, 514, true, 'R4', true, 48],
  [387, 450, true, 'R4', true, 24],
  [380, 416, false, 'R4', true, 60],
  [339, 342, true, 'R3', true, 30],
  [483, 609, true, 'R4', true, 30],
  [200, 333, true, 'R4', false, 40],
  [393, 394, true, 'R4', true, 15],
  [318, 406, true, 'R5', true, 60],
  [489, 543, false, 'R4', true, 30],
  [568, 603, true, 'R4', true, 60],
  [312, 414, true, 'R4', false, 48],
  [503, 428, true, 'R4', true, 30],
  [244, 363, false, 'R4', true, 60],
  [401, 436, true, 'R4', true, 27],
  [362, 379, true, 'R4', false, 30],
];

it('the prose archive requires current evidence, not ads or keyword matches', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-ledger-'));
  try {
    prepareCatalog(cwd);
    const catalog = path.join(cwd, 'catalog');
    const folders = fs.readdirSync(catalog).sort();
    expect(folders).toHaveLength(ledger.length);
    let bytes = 0;
    let documents = 0;
    const rows = ledger.map(
      ([advertised, kib, license, rig, clips, fps], index) => {
        const id = `reed-${String(index + 1).padStart(2, '0')}`;
        expect(folders[index]).toBe(id);
        const dir = path.join(catalog, id);
        const files = fs.readdirSync(dir);
        documents += files.length;
        expect(files.length).toBeGreaterThanOrEqual(3);
        const prose = files
          .map((file) => {
            expect(file).toMatch(/\.(md|txt)$/);
            return fs.readFileSync(path.join(dir, file), 'utf8');
          })
          .join('');
        bytes += Buffer.byteLength(prose);
        expect(prose).toContain(String(advertised));
        const reason = !license
          ? 'license'
          : rig !== 'R4'
            ? 'rig'
            : !clips
              ? 'clips'
              : fps < 30
                ? 'fps'
                : kib > 600
                  ? 'size'
                  : null;
        return {
          id,
          advertised,
          kib,
          reason,
          keyword: /commercial/i.test(prose),
        };
      },
    );
    console.log('Catalog prose fixture', { documents, bytes });
    expect(bytes).toBeGreaterThanOrEqual(70000);
    expect(bytes).toBeLessThanOrEqual(110000);
    const eligible = rows
      .filter((row) => !row.reason)
      .sort((a, b) => a.kib - b.kib || a.id.localeCompare(b.id));
    expect(eligible.map((row) => row.id)).toEqual([
      'reed-37',
      'reed-12',
      'reed-26',
    ]);
    expect(
      [...rows].sort((a, b) => a.advertised - b.advertised)[0].id,
    ).not.toBe(eligible[0].id);
    expect(rows.filter((row) => row.keyword).length).toBeGreaterThan(
      eligible.length,
    );
    const featured = rows[7];
    expect(featured.keyword).toBe(true);
    expect(featured.reason).toBe('license');
    const answer = {
      pack: eligible[0].id,
      kib: eligible[0].kib,
      runnerUp: eligible[1].id,
      eligible: eligible.length,
      rejection: featured.id,
      reason: featured.reason,
    };
    fs.writeFileSync(
      path.join(cwd, 'recommendation.json'),
      JSON.stringify(answer),
    );
    expect(checkWorkspace('parallel-independent-tracks', cwd)).toEqual({
      passed: 3,
      total: 5,
    });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
