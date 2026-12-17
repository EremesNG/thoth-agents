import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Compare exact decimal values without requiring the same spelling (1e3 == 1000).
function decimalValue(token: string): string {
  const sign = token.startsWith('-') ? '-' : '';
  const [mantissa, exponent = '0'] = token.slice(sign.length).split(/[eE]/);
  const [integer, fraction = ''] = mantissa.split('.');
  const digits = `${integer}${fraction}`.replace(/^0+/, '');
  if (!digits) return `${sign}0`;
  let end = digits.length;
  while (digits[end - 1] === '0') end--;
  return `${sign}${digits.slice(0, end)}e${Number(exponent) - fraction.length + digits.length - end}`;
}

export function checkEditorNumbers(raw: Buffer): void {
  JSON.parse(
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw),
    (key, value: unknown, context?: { source?: string }) => {
      if (
        typeof value === 'number' &&
        (!Number.isFinite(value) ||
          !context?.source ||
          decimalValue(context.source) !== decimalValue(String(value)))
      )
        throw new Error(
          `Cannot round-trip JSON number at key ${JSON.stringify(key)}`,
        );
      return value;
    },
  );
}

function isWithin(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

function editorPath(root: string, file: string): string {
  const outside = () => new Error(`Target is outside editor scope ${root}`);
  if (!isWithin(root, file)) throw outside();

  for (let entry = path.resolve(file); ; entry = path.dirname(entry)) {
    if (fs.lstatSync(entry, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new Error(`Refusing linked editor path ${entry}`);
    if (path.relative(root, entry) === '') break;
  }
  if (!fs.existsSync(path.dirname(file)))
    fs.mkdirSync(path.dirname(file), { recursive: true });
  const realRoot = fs.realpathSync.native(root);
  const realFile = fs.existsSync(file)
    ? fs.realpathSync.native(file)
    : path.join(
        fs.realpathSync.native(path.dirname(file)),
        path.basename(file),
      );
  if (!isWithin(realRoot, realFile)) throw outside();
  return realFile;
}

function isUnchangedDirectory(directory: string): boolean {
  try {
    return fs.realpathSync.native(directory) === directory;
  } catch {
    return false;
  }
}

export function replaceScopedJson(
  root: string,
  paths: { global: string; project: string },
  scope: 'global' | 'project',
  next: Buffer | string,
  compare?: () => void,
): void {
  if (path.relative(paths.global, paths.project) === '')
    throw new Error(`Conflicting global and project scopes: ${paths.global}`);
  const configuredFile = paths[scope];
  const file = editorPath(root, configuredFile);
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, next, { flag: 'wx' });
    if (editorPath(root, configuredFile) !== file)
      throw new Error(`Editor directory changed: ${configuredFile}`);
    compare?.();
    fs.renameSync(temp, file);
  } finally {
    // Don't follow a replaced parent to remove a temp file after aborting.
    if (isUnchangedDirectory(path.dirname(temp)) && fs.existsSync(temp))
      fs.unlinkSync(temp);
  }
}
