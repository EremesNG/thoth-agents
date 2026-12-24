// Secret redaction for free text: stderr tails, error messages, log string
// values. Based on pi-antigravity-acp-provider's errors.redact (MIT). No length
// cap here on purpose: callers already bound their own output sizes (8192
// stderr tails, MAX_STRING truncation), and a cap inside this function would
// silently shorten their output. Input can be hostile, so every pattern must
// stay linear: bound any run that many start positions could rescan.

const FIELD = String.raw`(?:access|refresh|id)[-_]?token|client[-_]?secret|api[-_]?key|passw(?:or)?d|passphrase`;
const HEADER = String.raw`authorization|set-cookie|cookie`;

const SECRET_PATTERNS: Array<[RegExp, string]> = [
	// API-key prefixes: Google (AIza), OpenAI-style (sk-), npm, GitHub. The
	// left word-boundary stops mid-word matches ("desk-123456789012").
	[/\b(?:AIza|sk-|npm_|gh[opurs]_)[A-Za-z0-9_-]{12,}/gu, "<redacted>"],
	// Google OAuth: access ya29., refresh 1//, authorization code 4/0A, client secret.
	[/\b(?:ya29\.|1\/\/)[A-Za-z0-9._~+/-]{12,}/gu, "<redacted>"],
	[/\b(?:4(?:\/|%(?:25)?2[Ff])0A|GOCSPX-)[A-Za-z0-9_-]{10,}/gu, "<redacted>"],
	// JWTs, and encrypted ones with their two extra parts. The header cap bounds
	// rescans; a payload can be empty or of any size.
	[/\beyJ[A-Za-z0-9_-]{8,256}\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]+){0,2}/gu, "<redacted>"],
	// URL userinfo, except the conventional git@ user.
	[/\b([a-z][a-z0-9+.-]{0,15}:\/\/)(?!git@)[^/?#\s"'<>]+@/giu, "$1<redacted>@"],
];

// Bearer values elsewhere. Short or digit-free words are prose. This runs last: the
// word after Bearer can be a credential name, which must still give its value away.
const TOKEN = String.raw`(?=[A-Za-z0-9._~+/-]{0,512}\d|[A-Za-z0-9._~+/-]{24})[A-Za-z0-9._~+/-]`;
const BEARER_VALUE = new RegExp(String.raw`\b(Bearer\s{1,8})${TOKEN}{12,}=*`, "giu");
const BEARER_HERE = new RegExp(String.raw`Bearer\s{1,8}${TOKEN}{12}`, "iuy");

const FIELD_NAME = new RegExp(String.raw`(?:(${FIELD})|${HEADER})\\*["']?\s*[:=]`, "giu");
const OPEN_QUOTE = /(\\*)(["'])/uy;
const WORD_END = /["'\s,;&}]|(?<!\\)\\+(?=["'])/gu;
const SCHEME = /(?:^|\W)(Bearer|Basic)$/iu;
// "key:" holds its own separator; "abc==" is padding.
const OPEN_KEY = /(?:^|[^:=])[:=]\s*$/u;

// What may stand between a hidden value and the next one that belongs to it.
const AFTER_QUOTE = /\s*[:=]/uy;
const AFTER_WORD = /\\*["']?\s*[:=]/uy;
const AFTER_SCHEME = /\\*["']?\s*[:=]|[^\S\r\n]*/uy;
const AFTER_KEY = /\s*[:=]?/uy;
const NOTHING = /(?:)/uy;
// Parts of one value, as in 'a'word"b". A quote before punctuation opens a part
// only if its line closes it.
const TOUCHING = /["']?\w|"(?=[^"\r\n]*")|'(?=[^'\r\n]*')/uy;
const LINKS = [AFTER_QUOTE, AFTER_WORD, AFTER_SCHEME, AFTER_KEY, NOTHING];

function matchAt(pattern: RegExp, text: string, index: number): RegExpExecArray | null {
	pattern.lastIndex = index;
	return pattern.exec(text);
}

/** The end of the quoted value opening at `open` behind `depth` backslashes. In text
 *  escaped that many times, a quote with a longer run belongs to the value, unless
 *  backslashes are `literal`. A single quote also ends with its line, and doubled it is
 *  content. */
function quotedValue(text: string, open: number, depth: number, literal: boolean): { end: number; after: number } {
	const quote = text[open]!;
	// Escaping n times gives 2^n - 1 backslashes. Few levels keep repeated scans linear.
	const level = depth < 2 ? depth : depth < 4 ? 3 : depth < 8 ? 7 : 15;
	let run = 0;
	for (let i = open + 1; i < text.length; i++) {
		const char = text[i]!;
		if (char === "\\") { run++; continue; }
		if (quote === "'" && (char === "\n" || char === "\r")) return { end: i, after: i };
		if (char === quote && (literal || (depth > 15 ? run > 15 : run % (2 * (level + 1)) <= level))) {
			const mark = text.slice(i - Math.min(run, depth), i + 1);
			if (quote !== "'" || !text.startsWith(mark, i + 1)) return { end: i + 1 - mark.length, after: i + 1 };
			i += mark.length;
		}
		run = 0;
	}
	return { end: text.length, after: text.length };
}

/** Hide the value of every credential name, and what follows it while a separator, a
 *  scheme or a hidden "key:" links them. Each name is read on its own, wherever earlier
 *  values ended, and a quote with two readings gets both: a wrong guess can only hide
 *  too much. `seen` keeps the overlapping reads linear. */
function redactFields(text: string): string {
	const names = [...text.matchAll(FIELD_NAME)];
	if (!names.length) return text;
	const stops = Array.from(text.matchAll(WORD_END), (match) => match.index);
	const spans: Array<[number, number]> = [];
	const seen = new Set<number>();
	for (const name of names) {
		// An empty header has no bare value on the next line, unless a scheme opens it.
		const todo = [{ at: name.index + name[0].length, sameLine: name[1] === undefined }];
		for (let next = todo.pop(); next; next = todo.pop()) {
			const { at, sameLine } = next;
			const state = at * 8 + (sameLine ? 7 : 6);
			if (seen.has(state)) continue;
			seen.add(state);
			let begin = skipSpace(text, at);
			const open = matchAt(OPEN_QUOTE, text, begin);
			const values: Array<{ end: number; after: number }> = [];
			if (open) {
				begin += open[0].length;
				const depth = open[1]!.length;
				values.push(quotedValue(text, begin - 1, depth, false));
				// SQL and PowerShell keep backslashes literal, so 'a\''b' goes on.
				if (open[0] === "'") values.push(quotedValue(text, begin - 1, depth, true));
			} else {
				const end = firstFrom(stops, begin) ?? text.length;
				const wrapped = sameLine && /[\r\n]/.test(text.slice(at, begin));
				if (end === begin || (wrapped && !SCHEME.test(text.slice(Math.max(begin, end - 8), end)))) continue;
				values.push({ end, after: end });
			}
			for (const { end, after } of values) {
				if (end > begin) spans.push([begin, end]);
				const tail = text.slice(Math.max(begin, end - 64), end);
				// A scheme precedes its token, which wraps to the next line only if it looks like one.
				const scheme = SCHEME.exec(tail)?.[1];
				const wraps = scheme !== undefined && matchAt(BEARER_HERE, text, end - scheme.length) !== null;
				let link = open ? AFTER_QUOTE : AFTER_WORD;
				if (wraps || OPEN_KEY.test(tail)) link = AFTER_KEY;
				else if (/["']/.test(text[begin - 1] ?? "") && (matchAt(TOUCHING, text, after) || (!open && text[after] === text[begin - 1]))) link = NOTHING;
				else if (scheme && !open) link = AFTER_SCHEME;
				const exit = after * 8 + LINKS.indexOf(link);
				if (seen.has(exit)) continue;
				seen.add(exit);
				const linked = matchAt(link, text, after)?.[0];
				if (linked !== undefined) todo.push({ at: after + linked.length, sameLine: scheme !== undefined && !wraps && !/[:=]/.test(linked) });
			}
		}
	}
	let out = "";
	let from = 0;
	for (const [begin, end] of spans.sort((a, b) => a[0] - b[0])) {
		if (begin >= from) out += `${text.slice(from, begin)}<redacted>`;
		from = Math.max(from, end);
	}
	return out + text.slice(from);
}

/** The first of the ascending `positions` at or after `index`. */
function firstFrom(positions: number[], index: number): number | undefined {
	let low = 0;
	let high = positions.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (positions[middle]! < index) low = middle + 1;
		else high = middle;
	}
	return positions[low];
}

// Header lines: every scheme, parameter and cookie pair up to the line end.
// "cookie = word" with spaces is prose or code and falls to the field rules.
const QUOTE_OR_HEADER = new RegExp(String.raw`"|((?:${HEADER})(?:[^\S\r\n]*:[^\S\r\n]*|=)(?=\S))[^\r\n]+`, "giu");

/** The JSON string opening at `open`. Its neighbours must be JSON punctuation: a
 *  quote in prose or in a Digest header starts no string. */
function jsonStringAt(text: string, open: number): { value: string; end: number; next: number } | undefined {
	let before = open - 1;
	while (before >= 0 && /\s/.test(text[before]!)) before--;
	if (before >= 0 && !"[{,:".includes(text[before]!)) return undefined;
	let close = open + 1;
	while (close < text.length && text[close] !== '"') {
		if (text[close] === "\n" || text[close] === "\r") return undefined;
		close += text[close] === "\\" ? 2 : 1;
	}
	if (close >= text.length) return undefined;
	const next = skipSpace(text, close + 1);
	if (next < text.length && !",:}]".includes(text[next]!)) return undefined;
	try { return { value: JSON.parse(text.slice(open, close + 1)), end: close + 1, next }; } catch { return undefined; }
}

function skipSpace(text: string, index: number): number {
	while (index < text.length && /\s/.test(text[index]!)) index++;
	return index;
}

/** What follows a string that ends in a header name or is a credential key, given
 *  the punctuation after it: the index of the string holding the secret, "none"
 *  when other JSON follows, or undefined when it is not JSON. */
function credentialAt(text: string, punctuation: number): number | "none" | undefined {
	if (punctuation >= text.length || "}]".includes(text[punctuation]!)) return "none";
	const index = skipSpace(text, punctuation + 1);
	if (text[index] !== '"') return /^(?:[{[\d-]|true\b|false\b|null\b)/.test(text.slice(index, index + 6)) ? "none" : undefined;
	const string = jsonStringAt(text, index);
	if (!string) return undefined;
	// After a comma, a key starts a field of its own.
	return text[punctuation] === "," && text[string.next] === ":" ? "none" : index;
}

// The rules match a key right before its value, so only a key's own name shows.
const KEY_NAME = new RegExp(String.raw`(?:${FIELD}|${HEADER})$`, "iu");
const OPEN_HEADER = new RegExp(String.raw`(?:${HEADER})[^\S\r\n]*[:=]\s*$`, "iu");

/** Hide header lines and set JSON strings aside. A JSON string is its own text, at
 *  any nesting: neither a header nor a cut-off value inside one may reach past it.
 *  Its finished content goes to `strings`, and an index in NULs takes its place. */
function redactHeaders(text: string, strings: string[]): string {
	const scan = new RegExp(QUOTE_OR_HEADER);
	const aside = !text.includes("\0");
	let out = "";
	let from = 0;
	let valueAt: number | "none" | undefined;
	// The closing quote of the last key="value" that is not JSON. It starts no string.
	let closing = -1;
	for (let match = scan.exec(text); match; match = scan.exec(text)) {
		let replacement = `${match[1]}<redacted>`;
		if (match[0] === '"') {
			// Not JSON after all: go on right after the quote, as in plain text.
			const string = aside && match.index !== closing ? jsonStringAt(text, match.index) : undefined;
			if (!string) {
				if (match.index > closing && /[:=]\s{0,8}$/.test(text.slice(Math.max(0, match.index - 9), match.index))) closing = quotedValue(text, match.index, 0, false).after - 1;
				continue;
			}
			const { value, end, next } = string;
			const isValue = valueAt === match.index;
			const isOpen = OPEN_HEADER.test(value);
			if (isOpen || (text[next] === ":" && KEY_NAME.test(value))) {
				valueAt = credentialAt(text, next);
				if (isOpen && valueAt === undefined) {
					if (!isValue) continue;
					// A credential itself, before text that is not JSON: hide the line.
					out += `${text.slice(from, match.index)}"<redacted>`;
					while (scan.lastIndex < text.length && !/[\r\n]/.test(text[scan.lastIndex]!)) scan.lastIndex++;
					from = scan.lastIndex;
					continue;
				}
			}
			scan.lastIndex = end;
			if (!value) continue;
			// A value that is also a credential key keeps its name, so its own value goes too.
			const key = text[next] === ":" ? KEY_NAME.exec(value)?.[0] ?? "" : "";
			const clean = isValue ? `<redacted>${key}` : redactText(value);
			const content = (clean === value ? text.slice(match.index, end) : JSON.stringify(clean)).slice(1, -1);
			const name = KEY_NAME.exec(content)?.[0] ?? "";
			strings.push(name ? content.slice(0, -name.length) : content);
			replacement = `"\0${strings.length - 1}\0${name}"`;
		}
		out += text.slice(from, match.index) + replacement;
		from = scan.lastIndex;
	}
	return out + text.slice(from);
}

/** Replace secret-shaped material with `<redacted>`, preserving structure. */
export function redactText(text: string): string {
	const strings: string[] = [];
	let out = redactHeaders(text, strings);
	for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement);
	out = redactFields(out).replace(BEARER_VALUE, "$1<redacted>");
	return strings.length ? out.replace(/\0(\d+)\0/gu, (_, index) => strings[Number(index)]!) : out;
}
