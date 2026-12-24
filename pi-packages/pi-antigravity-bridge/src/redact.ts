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
	[/\b(?:4(?:\/|%2F)0A|GOCSPX-)[A-Za-z0-9_-]{10,}/gu, "<redacted>"],
	// JWTs. The header cap bounds rescans; payloads have no limit.
	[/\beyJ[A-Za-z0-9_-]{8,256}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/gu, "<redacted>"],
	// URL userinfo, except the conventional git@ user.
	[/\b([a-z][a-z0-9+.-]{0,15}:\/\/)(?!git@)[^/?#\s"'<>]+@/giu, "$1<redacted>@"],
	// Quoted fields, plain and inside an escaped JSON string: the whole value
	// goes, the key and quotes stay.
	[new RegExp(String.raw`((?:${FIELD}|${HEADER})["']?\s{0,8}[:=]\s{0,8}")(?:[^"\\]|\\.)+`, "gisu"), "$1<redacted>"],
	[new RegExp(String.raw`((?:${FIELD}|${HEADER})\\"\s{0,8}[:=]\s{0,8}\\")(?:[^"\\]|\\\\(?:\\\\|\\"|[^\\]))+`, "gisu"), "$1<redacted>"],
	// Header lines: every scheme, parameter and cookie pair up to the line end.
	// "cookie = word" with spaces is prose or code and falls to the next rule.
	[new RegExp(String.raw`((?:${HEADER})(?:[ \t]{0,8}:[ \t]{0,8}|=(?=\S)))[^\r\n]+`, "giu"), "$1<redacted>"],
	[new RegExp(String.raw`((?:${FIELD}|${HEADER})["']?\s{0,8}[:=]\s{0,8}'?)[^"'\s,;&}\\]+`, "giu"), "$1<redacted>"],
	// Bearer values elsewhere. Short or digit-free words are prose.
	[/\b(Bearer\s{1,8})(?=[A-Za-z0-9._~+/-]{0,512}\d|[A-Za-z0-9._~+/-]{24})[A-Za-z0-9._~+/-]{12,}=*/giu, "$1<redacted>"],
];

/** Replace secret-shaped material with `<redacted>`, preserving structure. */
export function redactText(text: string): string {
	let out = text;
	for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement);
	return out;
}
