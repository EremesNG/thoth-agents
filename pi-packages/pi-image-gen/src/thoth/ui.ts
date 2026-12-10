// Added by thoth-agents: themed /image-gen command output and picker labels.
import { resolveIcon } from '@thoth-agents/pi-core';
import { type ImageModelRow, plainModelRowLabel } from './model-rows.js';

/** Structural subset of the Pi theme used by the command UI. */
export type CommandTheme = {
  fg(role: string, text: string): string;
  bold?(text: string): string;
};

/** The host theme when a custom UI is attached; plain text otherwise. */
export function themeFromContext(ctx: {
  ui?: { theme?: unknown };
}): CommandTheme | undefined {
  try {
    const theme = ctx.ui?.theme as CommandTheme | undefined;
    return typeof theme?.fg === 'function' ? theme : undefined;
  } catch {
    return undefined;
  }
}

/** Every method falls back to the unstyled text without a theme. */
export function createCommandStyle(theme: CommandTheme | undefined) {
  const fg = (role: string, text: string) =>
    theme ? theme.fg(role, text) : text;
  return {
    heading: (text: string) =>
      theme ? fg('accent', theme.bold ? theme.bold(text) : text) : text,
    muted: (text: string) => fg('muted', text),
    dim: (text: string) => fg('dim', text),
    ok: (text: string) => fg('success', text),
    warn: (text: string) => fg('warning', text),
    error: (text: string) => fg('error', text),
    accent: (text: string) => fg('accent', text),
    /** `id` plus a visible catalog/discovered marker. */
    modelRow(row: ImageModelRow): string {
      if (!theme) return plainModelRowLabel(row);
      return row.source === 'discovered'
        ? `${row.id} ${fg('success', `${resolveIcon('ready', '◆')} discovered`)}`
        : `${row.id} ${fg('dim', 'catalog')}`;
    },
    /** Colors the `OK:`/`WARN:`/`ERROR:` severity prefix of a doctor line. */
    doctorLine(line: string, index: number): string {
      if (!theme) return line;
      if (index === 0) return this.heading(line);
      const match = /^(OK|WARN|ERROR):( .*)$/s.exec(line);
      if (!match) return line;
      const role =
        match[1] === 'OK'
          ? 'success'
          : match[1] === 'WARN'
            ? 'warning'
            : 'error';
      return `${fg(role, `${match[1]}:`)}${match[2]}`;
    },
    lifecycle: (text: string) => fg('warning', `(${text})`),
    diagnostic: (text: string) =>
      theme ? fg('warning', `${resolveIcon('warning', '!')} ${text}`) : text,
  };
}

export type CommandStyle = ReturnType<typeof createCommandStyle>;
