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
	// Quoted fields, plain and inside an escaped JSON string: the whole value
	// goes, the key and quotes stay.
	[new RegExp(String.raw`((?:${FIELD}|${HEADER})["']?\s{0,8}[:=]\s{0,8}")(?:[^"\\]|\\.)+`, "gisu"), "$1<redacted>"],
	[new RegExp(String.raw`((?:${FIELD}|${HEADER})\\"\s{0,8}[:=]\s{0,8}\\")(?:[^"\\]|\\\\(?:\\\\|\\"|[^\\]))+`, "gisu"), "$1<redacted>"],
	// Single quotes: up to the closing one, or the line end when it was cut off.
	[new RegExp(String.raw`((?:${FIELD}|${HEADER})["']?\s{0,8}[:=]\s{0,8}')(?:[^'\\\r\n]|\\.|'')+`, "giu"), "$1<redacted>"],
	[new RegExp(String.raw`((?:${FIELD}|${HEADER})["']?\s{0,8}[:=]\s{0,8}'?)[^"'\s,;&}\\]+`, "giu"), "$1<redacted>"],
	// Bearer values elsewhere. Short or digit-free words are prose.
	[/\b(Bearer\s{1,8})(?=[A-Za-z0-9._~+/-]{0,512}\d|[A-Za-z0-9._~+/-]{24})[A-Za-z0-9._~+/-]{12,}=*/giu, "$1<redacted>"],
];

// Header lines: every scheme, parameter and cookie pair up to the line end.
// "cookie = word" with spaces is prose or code and falls to the field rules.
const QUOTE_OR_HEADER = new RegExp(String.raw`"|((?:${HEADER})(?:[ \t]{0,8}:[ \t]{0,8}|=(?=\S)))[^\r\n]+`, "giu");

/** End of the JSON string opening at `open`, or -1. Neighbours must be JSON
 *  punctuation: a quote in prose or in a Digest header starts no string. */
function jsonStringEnd(text: string, open: number): number {
	let before = open - 1;
	while (before >= 0 && /\s/.test(text[before]!)) before--;
	if (before >= 0 && !"[{,:".includes(text[before]!)) return -1;
	let end = open + 1;
	while (end < text.length && text[end] !== '"') {
		if (text[end] === "\n" || text[end] === "\r") return -1;
		end += text[end] === "\\" ? 2 : 1;
	}
	if (end >= text.length) return -1;
	let after = end + 1;
	while (after < text.length && /\s/.test(text[after]!)) after++;
	return after === text.length || ",:}]".includes(text[after]!) ? end + 1 : -1;
}

// The rules match a key right before its value, so only a key's own name shows.
const KEY_NAME = new RegExp(String.raw`(?:${FIELD}|${HEADER})$`, "iu");
const OPEN_HEADER = new RegExp(String.raw`(?:${HEADER})[ \t]*[:=]\s*$`, "iu");

/** Hide header lines and set JSON strings aside. A JSON string is its own text, at
 *  any nesting: neither a header nor a cut-off value inside one may reach past it.
 *  Its finished content goes to `strings`, and an index in NULs takes its place. */
function redactHeaders(text: string, strings: string[]): string {
	const scan = new RegExp(QUOTE_OR_HEADER);
	const aside = !text.includes("\0");
	let out = "";
	let from = 0;
	for (let match = scan.exec(text); match; match = scan.exec(text)) {
		let replacement = `${match[1]}<redacted>`;
		if (match[0] === '"') {
			const end = aside ? jsonStringEnd(text, match.index) : -1;
			if (end < 0) continue;
			const raw = text.slice(match.index, end);
			let value: string;
			// Not JSON after all: go on right after the quote, as in plain text.
			try { value = JSON.parse(raw); } catch { continue; }
			// Its value would be in the next string.
			if (OPEN_HEADER.test(value)) continue;
			scan.lastIndex = end;
			if (!value) continue;
			const clean = redactText(value);
			const content = (clean === value ? raw : JSON.stringify(clean)).slice(1, -1);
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
	return strings.length ? out.replace(/\0(\d+)\0/gu, (_, index) => strings[Number(index)]!) : out;
}
