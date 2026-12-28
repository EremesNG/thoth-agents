import fs from 'node:fs';
import path from 'node:path';

// The brief asks for conventional paired tags, inline CSS and no scripts.
// These are source checks, not a browser, accessibility audit or sanitizer.
const voidTags = new Set(
  'area base br col embed hr img input link meta param source track wbr'.split(
    ' ',
  ),
);
function balanced(html: string) {
  const stack: string[] = [];
  for (const tag of html.matchAll(
    /<(\/?)([\w:-]+)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g,
  )) {
    const name = tag[2].toLowerCase();
    if (tag[1]) {
      if (stack.pop() !== name) return false;
    } else if (!voidTags.has(name) && !tag[0].endsWith('/>')) stack.push(name);
  }
  return stack.length === 0;
}
function attr(tag: string, name: string) {
  return new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, 'is').exec(tag)?.[2];
}
function luminance(hex: string) {
  const [r, g, b] = [0, 2, 4].map((i) => {
    const channel = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(css: string) {
  const body = [...css.matchAll(/(?:^|[},])\s*body\s*\{([^{}]*)\}/gi)]
    .map((m) => m[1])
    .join(';');
  function color(property: string) {
    return new RegExp(
      `(?:^|;)\\s*${property}\\s*:\\s*#([0-9a-f]{6})\\b`,
      'i',
    ).exec(body)?.[1];
  }
  const text = color('color'),
    background = color('background-color');
  if (!text || !background) return false;
  const a = luminance(text),
    b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5;
}
function radioGroup(markup: string) {
  const radios = [...markup.matchAll(/<input\b[^>]*>/gi)]
    .map((m) => m[0])
    .filter(
      (tag) => attr(tag, 'type') === 'radio' && attr(tag, 'name') === 'ride',
    );
  if (
    radios.length !== 2 ||
    radios.filter((tag) => /\schecked\b/i.test(tag)).length !== 1
  )
    return false;
  const labels = [...markup.matchAll(/<label\b[^>]*>[\s\S]*?<\/label>/gi)].map(
    (m) => m[0],
  );
  return radios.every((tag) =>
    labels.some((label) => {
      const id = attr(tag, 'id');
      return (
        ((id && attr(label, 'for') === id) || label.includes(tag)) &&
        Boolean(label.replace(/<[^>]+>/g, '').trim())
      );
    }),
  );
}
function selfContained(markup: string, css: string) {
  if (
    /<(?:script|iframe|embed|object|link|base|foreignObject)\b|\son[a-z]+\s*=|\s(?:src|srcset|action|poster|formaction)\s*=|http-equiv\s*=/i.test(
      markup,
    )
  )
    return false;
  if (/@import\b/i.test(css)) return false;
  for (const m of markup.matchAll(/\b(?:href|xlink:href)\s*=\s*([^\s>]+)/gi))
    if (!/^["']#/.test(m[1])) return false;
  return !/url\(\s*(?!["']?#)[^\s]/i.test(`${css} ${markup}`);
}
export function visualChecks(source: string) {
  const html = source.replace(/<!--[\s\S]*?-->/g, '');
  const css = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((m) => m[1])
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const markup = html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const text = markup
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const nav = markup.match(/<nav\b[\s\S]*?<\/nav>/i)?.[0] ?? '';
  const svgs = [...markup.matchAll(/<svg\b[\s\S]*?<\/svg>/gi)];
  const sections = ['runs', 'trails', 'visit'];
  return [
    /^\s*<!doctype\s+html>/i.test(markup) &&
      /<html\b[^>]*\blang=["']en\b/i.test(markup) &&
      /<head\b/i.test(markup) &&
      /<body\b/i.test(markup) &&
      balanced(markup),
    /<title\b[^>]*>[^<]*night\s+ridge/i.test(markup) &&
      /<meta\b[^>]*viewport/i.test(markup) &&
      /<h1\b/i.test(markup) &&
      /<main\b/i.test(markup) &&
      /<footer\b/i.test(markup),
    !!css && selfContained(markup, css),
    sections.every(
      (id) =>
        new RegExp(`<section\\b[^>]*\\sid=["']${id}["']`, 'i').test(markup) &&
        new RegExp(`href=["']#${id}["']`, 'i').test(nav),
    ),
    ['Blue Hour', '18:40', 'Starfall', '21:10'].every((s) =>
      text.toLowerCase().includes(s.toLowerCase()),
    ),
    ['Pine Gate', 'Echo Bridge', 'Summit Hut'].every((s) =>
      text.toLowerCase().includes(s.toLowerCase()),
    ) && /2,?410\s*m/i.test(text),
    /\$\s*38/.test(text) &&
      /\$\s*19/.test(text) &&
      /weather/i.test(text) &&
      [...markup.matchAll(/<details\b[^>]*>\s*<summary\b/gi)].length >= 3,
    svgs.filter(
      ([svg]) =>
        /<title\b[^>]*>[^<]+<\/title>/i.test(svg) &&
        /<(?:path|rect|circle|polyline|polygon|line|ellipse|use)\b/i.test(svg),
    ).length >= 2,
    radioGroup(markup) && /:checked\b/.test(css),
    /@media\b[^{}]*\bwidth\b[^{}]*\{/.test(css),
    /@keyframes\s+/.test(css) &&
      /animation(?:-name)?\s*:/.test(css) &&
      /@media\b[^{}]*prefers-reduced-motion\s*:\s*reduce/.test(css),
    /:focus-visible\b[^{}]*\{[^{}]*\S/.test(css) && /:hover\b/.test(css),
    contrast(css),
  ];
}

export function readVisual(cwd: string) {
  const site = path.join(cwd, 'site');
  const file = path.join(site, 'index.html');
  try {
    if (!fs.lstatSync(site).isDirectory() || !fs.lstatSync(file).isFile())
      return undefined;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

export function retainVisual(cwd: string, temp: string) {
  const html = readVisual(cwd);
  if (html === undefined) return undefined;
  const dir = fs.mkdtempSync(path.join(temp, 'thoth-night-ridge-'));
  const file = path.join(dir, 'index.html');
  fs.writeFileSync(file, html, { flag: 'wx' });
  return file;
}
