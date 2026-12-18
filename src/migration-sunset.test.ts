import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  expiredMigrations,
  MIGRATION_SUNSET,
  MIGRATION_UNITS,
  type MigrationUnit,
} from './migration-sunset';

/** Product sources: root src/scripts and each package's src tree. */
const SOURCE_FILE =
  /^(?:(?:src|scripts)\/|(?:pi|opencode)-packages\/[^/]+\/src\/)(?:.*\/)?[^/]+\.ts$/;
const EXCLUDED = /(?:\.test\.ts$|\/(?:__fixtures__|fixtures)\/)/;
/** The registry itself names migrations without being one. */
const REGISTRY_FILE = 'src/migration-sunset.ts';

/** Exported names that look like migrations but are current product code. */
const NOT_MIGRATION: Record<string, string> = {
  'pi-packages/pi-image-gen/src/core/usage.ts:legacyNumericUsage':
    'Current desktop result contract field, not old stored state.',
  'pi-packages/pi-subagents/src/tools-panel/write.ts:retireDefinitionText':
    'Operator-initiated definition conversion in the tools panel.',
  'src/cli/pi-resources.ts:PiToolMigrationOptions':
    'Options type shared with ordinary specialist synchronization.',
};

const MARKER = /@migration-sunset (\S+) ([a-z0-9-]+)/g;
const SUSPICIOUS_EXPORT =
  /^export (?:async )?(?:function|const|class|type|interface) ([A-Za-z_$][\w$]*)/gm;
const SUSPICIOUS_NAME = /migrat|retire|legacy/i;

function sourceFiles(): string[] {
  return execFileSync(
    'git',
    // Tracked plus new untracked files, so unstaged additions are guarded too.
    [
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      'src',
      'scripts',
      'pi-packages',
      'opencode-packages',
    ],
    { encoding: 'utf8' },
  )
    .split('\n')
    .filter(
      (file) =>
        SOURCE_FILE.test(file) &&
        !EXCLUDED.test(file) &&
        file !== REGISTRY_FILE,
    );
}

const files = new Map(
  sourceFiles().map((file) => [file, readFileSync(file, 'utf8')]),
);
const markers = [...files].flatMap(([file, text]) =>
  [...text.matchAll(MARKER)].map(([, date, id]) => ({ file, date, id })),
);
const unitsById = new Map(MIGRATION_UNITS.map((unit) => [unit.id, unit]));

function covers(unit: MigrationUnit, file: string, symbol: string): boolean {
  const symbols = unit.files[file] ?? [];
  return symbols.includes('*') || symbols.includes(symbol);
}

describe('expiredMigrations', () => {
  const unit: MigrationUnit = {
    id: 'example',
    files: { 'src/example.ts': ['*'] },
    handles: 'example',
  };

  test('reports nothing before the sunset date', () => {
    expect(expiredMigrations(new Date('2027-03-16T23:59:59Z'), [unit])).toEqual(
      [],
    );
  });

  test('reports every remaining unit from the sunset date on', () => {
    expect(expiredMigrations(new Date('2027-03-17T00:00:00Z'), [unit])).toEqual(
      [unit],
    );
    expect(expiredMigrations(new Date('2028-01-01T00:00:00Z'), [unit])).toEqual(
      [unit],
    );
  });
});

describe('migration sunset guard', () => {
  test('uses one ISO sunset date', () => {
    expect(MIGRATION_SUNSET).toBe('2027-03-17');
  });

  test('registry entries are unique, documented and point at real symbols', () => {
    expect(unitsById.size).toBe(MIGRATION_UNITS.length);
    for (const unit of MIGRATION_UNITS) {
      expect(unit.id, unit.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(unit.handles.trim(), unit.id).not.toBe('');
      expect(Object.keys(unit.files).length, unit.id).toBeGreaterThan(0);
      for (const [file, symbols] of Object.entries(unit.files)) {
        const text = files.get(file);
        expect(text, `${unit.id}: ${file}`).toBeDefined();
        expect(symbols.length, `${unit.id}: ${file}`).toBeGreaterThan(0);
        for (const symbol of symbols.filter((name) => name !== '*'))
          expect(text, `${unit.id}: ${file}: ${symbol}`).toMatch(
            new RegExp(`\\b${symbol.replace(/\$/g, '\\$')}\\b`),
          );
      }
    }
  });

  test('every marker uses the sunset date and matches its registry entry', () => {
    for (const marker of markers) {
      const label = `${marker.file}: ${marker.id}`;
      expect(marker.date, label).toBe(MIGRATION_SUNSET);
      expect(
        Object.keys(unitsById.get(marker.id)?.files ?? {}),
        label,
      ).toContain(marker.file);
    }
  });

  test('every registry file has exactly one marker for its unit', () => {
    for (const unit of MIGRATION_UNITS)
      for (const file of Object.keys(unit.files))
        expect(
          markers.filter(
            (marker) => marker.id === unit.id && marker.file === file,
          ),
          `${unit.id}: ${file}`,
        ).toHaveLength(1);
  });

  test('exports named like migrations are registered or explicitly excluded', () => {
    const unregistered = [...files].flatMap(([file, text]) =>
      [...text.matchAll(SUSPICIOUS_EXPORT)]
        .map(([, symbol]) => symbol)
        .filter((symbol) => SUSPICIOUS_NAME.test(symbol))
        .filter(
          (symbol) =>
            !MIGRATION_UNITS.some((unit) => covers(unit, file, symbol)) &&
            !NOT_MIGRATION[`${file}:${symbol}`],
        )
        .map((symbol) => `${file}:${symbol}`),
    );
    expect(unregistered).toEqual([]);
  });

  test('exclusions name existing exports and give a reason', () => {
    for (const [key, reason] of Object.entries(NOT_MIGRATION)) {
      const [file, symbol] = key.split(':');
      expect(files.get(file), key).toMatch(
        new RegExp(`^export .*\\b${symbol}\\b`, 'm'),
      );
      expect(reason.trim(), key).not.toBe('');
    }
  });

  test(`no migration code remains on or after ${MIGRATION_SUNSET}`, () => {
    const expired = expiredMigrations(new Date()).map(
      ({ id, files }) => `${id} (${Object.keys(files).join(', ')})`,
    );
    expect(
      expired,
      `Migration sunset ${MIGRATION_SUNSET} reached: remove these units, their markers and registry entries`,
    ).toEqual([]);
  });
});
