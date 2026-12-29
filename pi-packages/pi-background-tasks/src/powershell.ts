import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

// Cold PowerShell starts can exceed 5 s on loaded hosts; keep each probe bounded.
const POWERSHELL_VALIDATION_TIMEOUT_MS = 15_000;

const flags = () => ['-NoProfile', '-NonInteractive', ...(process.platform === 'win32' ? ['-WindowStyle', 'Hidden'] : [])];
const validation = "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); @{edition=$PSVersionTable.PSEdition;major=$PSVersionTable.PSVersion.Major;minor=$PSVersionTable.PSVersion.Minor;version=$PSVersionTable.PSVersion.ToString()}|ConvertTo-Json -Compress";

export interface PowerShellConfig { executable: string; args: string[]; edition: string; version: string }

export interface PowerShellRegistrationHint { executable: string; unverified: true }

/** Registration discovers paths only; edition/version are validated at launch. */
export function resolvePowerShellConfigForRegistration(): PowerShellRegistrationHint {
  for (const executable of powerShellCandidates(findOnPath)) {
    if (existsSync(executable)) return { executable, unverified: true };
    // Bare overrides are resolved by the OS on launch; discover their path here.
    if (!/[\\/:]/.test(executable)) {
      const path = findOnPath(executable).find(existsSync);
      if (path) return { executable: path, unverified: true };
    }
  }
  throw new Error('PowerShell candidate is unavailable');
}

function lookupPowerShell(name: string): string[] {
  const lookup = spawnSync(process.platform === 'win32' ? join(process.env.SystemRoot || 'C:/Windows', 'System32', 'where.exe') : 'which',
    [name], { windowsHide: true, encoding: 'utf8', timeout: 5000 });
  return lookup.status === 0 ? String(lookup.stdout || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean) : [];
}

/** Registration runs on every startup: search PATH in process, since where.exe costs about 0.1 s there. */
function findOnPath(name: string): string[] {
  if (process.platform !== 'win32') return lookupPowerShell(name);
  const extensions = (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').toLowerCase().split(';').filter(Boolean);
  const names = extensions.some(extension => name.toLowerCase().endsWith(extension)) ? [name] : extensions.map(extension => name + extension);
  return (process.env.PATH || '').split(';').map(directory => directory.trim().replace(/^"|"$/g, '')).filter(Boolean)
    .flatMap(directory => names.map(file => join(directory, file))).filter(existsSync);
}

function powerShellCandidates(lookup = lookupPowerShell): string[] {
  const windows = process.platform === 'win32';
  const override = process.env.PI_BACKGROUND_TASKS_PWSH;
  const candidates: string[] = [];
  if (override) candidates.push(override);
  else {
    candidates.push(...lookup(windows ? 'pwsh.exe' : 'pwsh'));
    if (windows) {
      const standard = [join(process.env.ProgramFiles || 'C:/Program Files', 'PowerShell', '7', 'pwsh.exe'),
        ...(process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'pwsh.exe')] : [])];
      candidates.push(...standard.filter(existsSync));
    }
  }
  if (windows) candidates.push(join(process.env.SystemRoot || 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'));
  return [...new Set(candidates)];
}

/** Trusted shell discovery only; user commands always launch inside the Job Object. */
export function resolvePowerShellConfig(): PowerShellConfig {
  const windows = process.platform === 'win32';
  const reasons: string[] = [];
  for (const executable of powerShellCandidates()) {
    const check = spawnSync(executable, [...flags(), '-EncodedCommand', Buffer.from(validation, 'utf16le').toString('base64')],
      { windowsHide: true, encoding: 'utf8', timeout: POWERSHELL_VALIDATION_TIMEOUT_MS });
    try {
      const version = JSON.parse(String(check.stdout).trim());
      if (check.status === 0 && ((version.edition === 'Core' && Number.isInteger(version.major) && version.major >= 7)
        || (windows && version.edition === 'Desktop' && version.major === 5 && version.minor === 1))) {
        return { executable, args: flags(), edition: version.edition, version: version.version || `${version.major}.${version.minor || 0}` };
      }
      reasons.push(`${executable}: requires Core 7+${windows ? ' or Desktop 5.1' : ''}`);
    } catch { reasons.push(`${executable}: ${check.error?.message || String(check.stderr || 'validation failed').trim()}`); }
  }
  throw new Error(`PowerShell is unavailable. Install PowerShell 7 or set PI_BACKGROUND_TASKS_PWSH to a validated PowerShell executable. ${reasons.join('; ')}`);
}

export function resolvePowerShell(): string { return resolvePowerShellConfig().executable; }

/** UTF-16LE encoded source avoids cmdline quote/newline/Unicode transformations. */
export function powerShellArguments(command:string):string[] {
  const script=`[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding
$global:LASTEXITCODE = 0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
  $source = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(command, 'utf8').toString('base64')}'))
  $userCommand = [ScriptBlock]::Create($source)
  & $userCommand
  $commandSucceeded = $?
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  if (-not $commandSucceeded) { exit 1 }
  exit 0
} catch {
  [Console]::Error.WriteLine(($_ | Out-String))
  exit 1
}
`;
  return [...flags(),'-OutputFormat','Text','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')];
}
