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
const BEARER_VALUE = /\b(Bearer\s{1,8})(?=[A-Za-z0-9._~+/-]{0,512}\d|[A-Za-z0-9._~+/-]{24})[A-Za-z0-9._~+/-]{12,}=*/giu;

const FIELD_NAME = new RegExp(String.raw`(?:(${FIELD})|${HEADER})\\*["']?\s*[:=]`, "giu");
const OPEN_QUOTE = /(\\*)(["'])/uy;
const BARE_VALUE = /(?:[^"'\s,;&}\\]|\\+(?![\\"']))+/uy;
const SCHEME = /(?:^|\W)(Bearer|Basic)$/iu;
const BEARER_HERE = new RegExp(BEARER_VALUE, "iuy");
// "key:" holds its own separator; "abc==" is padding.
const OPEN_KEY = /(?:^|[^:=])[:=]\s*$/u;

function matchAt(pattern: RegExp, text: string, index: number): RegExpExecArray | null {
	pattern.lastIndex = index;
	return pattern.exec(text);
}

/** The end of the quoted value opening at `open` behind `depth` backslashes. In text
 *  escaped that many times, a quote with a longer run belongs to the value. A single
 *  quote also ends with its line; doubled, or right before a word, it is content. */
function quotedValue(text: string, open: number, depth: number): { end: number; after: number } {
	const quote = text[open]!;
	let run = 0;
	for (let i = open + 1; i < text.length; i++) {
		const char = text[i]!;
		if (char === "\\") { run++; continue; }
		if (quote === "'" && (char === "\n" || char === "\r")) return { end: i, after: i };
		if (char === quote && run % (2 * (depth + 1)) <= depth) {
			const mark = text.slice(i - Math.min(run, depth), i + 1);
			const doubled = quote === "'" && text.startsWith(mark, i + 1);
			if (!doubled && (quote !== "'" || !/\w/.test(text[i + 1] ?? ""))) return { end: i + 1 - mark.length, after: i + 1 };
			if (doubled) i += mark.length;
		}
		run = 0;
	}
	return { end: text.length, after: text.length };
}

/** Hide the value of every credential name. The value always goes, even when it looks
 *  like the next key; when a separator follows it, so does the value after that. A
 *  wrong guess then hides too much instead of showing a secret. */
function redactFields(text: string): string {
	const names = new RegExp(FIELD_NAME);
	let out = "";
	let from = 0;
	for (let name = names.exec(text); name; name = names.exec(text)) {
		// An empty header has no bare value on the next line, unless a scheme opens it.
		let sameLine = name[1] === undefined;
		for (;;) {
			const at = names.lastIndex;
			let begin = skipSpace(text, at);
			let end: number;
			let after: number;
			const open = matchAt(OPEN_QUOTE, text, begin);
			if (open) {
				begin += open[0].length;
				({ end, after } = quotedValue(text, begin - 1, open[1]!.length));
			} else {
				const word = matchAt(BARE_VALUE, text, begin)?.[0];
				if (!word || (sameLine && !SCHEME.test(word) && /[\r\n]/.test(text.slice(at, begin)))) break;
				end = after = begin + word.length;
			}
			// A scheme precedes its token, which wraps to the next line only if it looks like one.
			const value = text.slice(begin, end);
			const scheme = SCHEME.exec(value)?.[1];
			const wraps = scheme !== undefined && matchAt(BEARER_HERE, text, end - scheme.length) !== null;
			let more = open ? /\s*[:=]/uy : /\\*["']?\s*[:=]/uy;
			if (wraps || OPEN_KEY.test(value)) more = /\s*[:=]?/uy;
			else if (scheme && !open) more = /\\*["']?\s*[:=]|[^\S\r\n]*/uy;
			if (end > begin) {
				out += `${text.slice(from, begin)}<redacted>`;
				from = end;
			}
			const next = matchAt(more, text, after);
			names.lastIndex = next ? more.lastIndex : after;
			if (!next) break;
			sameLine = scheme !== undefined && !wraps && !/[:=]/.test(next[0]);
		}
	}
	return out + text.slice(from);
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
	for (let match = scan.exec(text); match; match = scan.exec(text)) {
		let replacement = `${match[1]}<redacted>`;
		if (match[0] === '"') {
			// Not JSON after all: go on right after the quote, as in plain text.
			const string = aside ? jsonStringAt(text, match.index) : undefined;
			if (!string) continue;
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
