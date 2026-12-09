import {
  type FileHandle,
  mkdir,
  mkdtemp,
  open,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../shared/config.ts';
import { applyLiveSettings } from '../shared/live-settings.ts';
import { WelcomeComponent } from './index.ts';
import { fetchRecentSessions } from './resources.ts';

let root: string;
let cwd: string;
let sessionDir: string;
const now = new Date('2026-06-01T12:00:00Z');

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'thoth-welcome-'));
  cwd = join(root, 'project');
  vi.stubEnv('PI_CODING_AGENT_DIR', join(root, 'agent'));
  vi.setSystemTime(now);
  sessionDir = SessionManager.create(cwd).getSessionDir();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

function header(project = cwd, overrides?: { id: unknown }): string {
  return JSON.stringify({
    type: 'session',
    version: 3,
    id: 'session-id',
    cwd: project,
    timestamp: '2026-05-01T12:00:00Z',
    ...overrides,
  });
}

function message(content: unknown): string {
  return JSON.stringify({
    type: 'message',
    message: { role: 'user', content, timestamp: 0 },
  });
}

async function writeSession(
  filename: string,
  minutesAgo: number,
  lines: string[],
): Promise<void> {
  const path = join(sessionDir, filename);
  await mkdir(sessionDir, { recursive: true });
  await writeFile(path, `${lines.join('\n')}\n`);
  const modified = new Date(now.getTime() - minutesAgo * 60_000);
  await utimes(path, modified, modified);
}

function named(name?: string): string {
  return JSON.stringify({ type: 'session_info', name });
}

const oversizedLine = '!'.repeat(128 * 1024);

describe('fetchRecentSessions', () => {
  it('shows only the four newest files by mtime and uses that timestamp for the displayed age', async () => {
    await writeSession('a.jsonl', 5, [header(), message('five')]);
    await writeSession('b.jsonl', 1, [header(), message('one')]);
    await writeSession('c.jsonl', 3, [header(), message('three')]);
    await writeSession('d.jsonl', 2, [header(), message('two')]);
    await writeSession('e.jsonl', 4, [header(), message('four')]);

    expect(await fetchRecentSessions(cwd)).toEqual([
      { name: 'one', timeAgo: '1m ago' },
      { name: 'two', timeAgo: '2m ago' },
      { name: 'three', timeAgo: '3m ago' },
      { name: 'four', timeAgo: '4m ago' },
    ]);
  });

  it('uses the first user text without scanning a large middle section', async () => {
    await writeSession('large.jsonl', 1, [
      header(),
      message([{ type: 'image' }]),
      message([
        { type: 'text', text: 'First\trequest' },
        { type: 'image' },
        { type: 'text', text: 'with context' },
      ]),
      oversizedLine,
      named('outside the preview windows'),
      oversizedLine,
    ]);

    const handle = await open(join(sessionDir, 'large.jsonl'), 'r');
    const fileHandle = Object.getPrototypeOf(handle) as FileHandle;
    await handle.close();
    const read = vi.spyOn(fileHandle, 'read');
    const readFile = vi.spyOn(fileHandle, 'readFile');
    try {
      expect(await fetchRecentSessions(cwd)).toEqual([
        { name: 'First request with context', timeAgo: '1m ago' },
      ]);
      const reads = await Promise.all(
        read.mock.results.map(({ value }) => value),
      );
      const totalBytes = reads.reduce(
        (sum, { bytesRead }) => sum + bytesRead,
        0,
      );
      expect(totalBytes).toBeGreaterThan(0);
      // Budget: 64 KiB per window plus one byte for the suffix boundary.
      expect(totalBytes).toBeLessThanOrEqual(2 * 64 * 1024 + 1);
      expect(readFile).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
      readFile.mockRestore();
    }
  });

  it('uses the earliest user text in the suffix after an oversized image-only entry', async () => {
    await writeSession('image-first.jsonl', 1, [
      header(),
      message([
        { type: 'image', mimeType: 'image/png', data: 'A'.repeat(256 * 1024) },
      ]),
      message([{ type: 'text', text: 'First text after the image' }]),
      message('Later text'),
    ]);

    expect(await fetchRecentSessions(cwd)).toEqual([
      { name: 'First text after the image', timeAgo: '1m ago' },
    ]);
  });

  it('uses the latest name from a large session tail', async () => {
    await writeSession('renamed.jsonl', 1, [
      header(),
      named('Original title'),
      message('First request'),
      oversizedLine,
      named('Earlier rename'),
      named('Latest rename'),
    ]);

    expect(await fetchRecentSessions(cwd)).toEqual([
      { name: 'Latest rename', timeAgo: '1m ago' },
    ]);
  });

  it('falls back to the first user text after an explicit name clear in the tail', async () => {
    await writeSession('cleared.jsonl', 2, [
      header(),
      named('Original title'),
      message('First request'),
      oversizedLine,
      named(),
    ]);

    expect(await fetchRecentSessions(cwd)).toEqual([
      { name: 'First request', timeAgo: '2m ago' },
    ]);
  });

  it('skips invalid, foreign, nested, and non-JSONL entries without losing older valid sessions', async () => {
    await writeSession('broken.jsonl', 1, ['{broken']);
    await writeSession('not-a-session.jsonl', 2, [message('No header')]);
    await writeSession('foreign.jsonl', 3, [header(join(root, 'other'))]);
    await writeSession('no-cwd.jsonl', 4, [header('')]);
    await writeSession('ignore.json', 5, [header()]);
    await mkdir(join(sessionDir, 'nested.jsonl'));
    await writeSession('nested.jsonl/inner.jsonl', 6, [header()]);
    await writeSession('valid.jsonl', 7, [header()]);

    expect(await fetchRecentSessions(cwd)).toEqual([
      { name: '(no messages)', timeAgo: '7m ago' },
    ]);
  });

  it('backfills all four slots when newer session headers have invalid IDs', async () => {
    for (const [index, id] of [undefined, '', 42, null].entries()) {
      await writeSession(`invalid-${index}.jsonl`, index + 1, [
        header(cwd, { id }),
        message('Not a valid session'),
      ]);
    }
    for (const age of [5, 6, 7, 8]) {
      await writeSession(`valid-${age}.jsonl`, age, [
        header(),
        message(`Session ${age}`),
      ]);
    }

    expect(await fetchRecentSessions(cwd)).toEqual([
      { name: 'Session 5', timeAgo: '5m ago' },
      { name: 'Session 6', timeAgo: '6m ago' },
      { name: 'Session 7', timeAgo: '7m ago' },
      { name: 'Session 8', timeAgo: '8m ago' },
    ]);
  });

  it('returns no sessions when the session directory is missing', async () => {
    expect(await fetchRecentSessions(cwd)).toEqual([]);
  });

  it('keeps the full title so a live icon change can update the ellipsis', async () => {
    await writeSession('named.jsonl', 1, [header(), named('a'.repeat(60))]);
    const config = loadConfig('missing-live-settings-fixture.json');
    const sessions = await fetchRecentSessions(cwd, 4, 'nerd');
    const welcome = new WelcomeComponent({}, config, {
      version: '1.0',
      resources: {},
      providers: [],
      sessions,
    });
    expect(welcome.render(200).join('\n')).toContain(`${'a'.repeat(44)}…`);
    applyLiveSettings(config, { icons: 'ascii' }, { requestRender() {} });
    expect(welcome.render(200).join('\n')).toContain(`${'a'.repeat(44)}...`);
  });
});
