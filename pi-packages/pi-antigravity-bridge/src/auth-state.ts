// Login failure detection. agy reports a missing or expired login either as a
// driver error or as plain agent text in a turn that ends OK. Both settle as one
// fixed message: the upstream text can name accounts or credential stores, so it
// is never echoed. The wording must stay clear of pi-ai's retryable patterns
// (utils/retry.js): only the user can sign in, so a retry cannot help.

import type { TurnOutcome } from "./driver-types.js";

export function authErrorMessage(): string {
	return "Antigravity authentication required. Run agy in your terminal and complete Google sign-in, then restart pi.";
}

// Runs on driver error strings only, never on model text. A bare "401" or
// "invalid token" is left out: MCP servers and parsers report those too.
const AUTH_ERROR_PATTERN =
	/authentication\s+required|not\s+logged\s+in\s*to\s+antigravity|oauth\s+session\s+expired|token\s+(?:has\s+)?(?:been\s+)?(?:expired|revoked)|invalid_grant|\bunauthenticated\b|invalid\s+authentication\s+credentials|error\s+getting\s+token\s+source/i;

export function isAuthErrorMessage(text: string): boolean {
	return AUTH_ERROR_PATTERN.test(text);
}

// Whole notices only, like the quota notice: a headline plus at most one
// sign-in instruction. The response must name agy or Antigravity, so a generic
// "Token expired." answer stays an answer.
const HEADLINE = String.raw`^(?:⚠\s*)?(?:error:\s*)?(?:authentication\s+required|not\s+logged\s+in\s*to\s+antigravity|oauth\s+session\s+expired|token\s+(?:has\s+)?(?:expired|been\s+revoked))`;
const HEADLINE_PATTERN = new RegExp(HEADLINE, "i");
const NOTICE_PATTERN = new RegExp(String.raw`${HEADLINE}(?:\s*[.:;,!]\s*(?:please\s+)?(?:run|use|log\s+in|sign\s+in)\b[^.!?\n]*)?[.!]?$`, "i");
const NOTICE_MAX_CHARS = 400;

export function detectAuthNotice(response: string): boolean {
	const trimmed = response.trim();
	return trimmed.length <= NOTICE_MAX_CHARS && NOTICE_PATTERN.test(trimmed) && /\b(?:agy|antigravity)\b/i.test(trimmed);
}

// Everything a notice can start with, without spaces.
const OPENINGS = ["", "⚠", "error:", "⚠error:"].flatMap((lead) =>
	["authenticationrequired", "notloggedintoantigravity", "oauthsessionexpired", "tokenexpired", "tokenhasexpired", "tokenbeenrevoked", "tokenhasbeenrevoked"].map((headline) => lead + headline));
const INSTRUCTIONS = ["", "please "].flatMap((lead) => ["run", "use", "log in", "sign in"].map((verb) => lead + verb));

/** Whether streamed text could still end as a login notice, so the caller must
 *  not publish it yet. May hold an answer a little longer, never a notice less. */
export function mayBecomeAuthNotice(text: string): boolean {
	const trimmed = text.trim();
	if (trimmed.length > NOTICE_MAX_CHARS) return false;
	const headline = HEADLINE_PATTERN.exec(trimmed);
	if (!headline) {
		const start = trimmed.replace(/\s+/g, "").toLowerCase();
		return OPENINGS.some((opening) => opening.startsWith(start));
	}
	const rest = trimmed.slice(headline[0].length).trimStart().replace(/\s+/g, " ").toLowerCase();
	if (!rest) return true;
	if (!/^[.:;,!]/.test(rest)) return false;
	const instruction = rest.slice(1).trimStart();
	return INSTRUCTIONS.some((start) => start.startsWith(instruction)) ||
		/^(?:please )?(?:run|use|log in|sign in)\b[^.!?]*[.!]?$/.test(instruction);
}

/** Same scope as classifyQuotaOutcome: settled turns with text output only. */
export function classifyAuthOutcome(
	outcome: Pick<TurnOutcome, "status" | "aborted" | "response">,
	sawNonTextActivity: boolean,
): boolean {
	return outcome.status === "OK" && !outcome.aborted && !sawNonTextActivity && detectAuthNotice(outcome.response);
}
