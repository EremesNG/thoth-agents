// Login failures settle as one fixed, non-retryable message. The upstream text
// is never echoed.

import assert from "node:assert/strict";
import { test } from "vitest";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { isRetryableAssistantError } from "@earendil-works/pi-ai/utils/retry";
import { authErrorMessage, detectAuthNotice, isAuthErrorMessage, mayBecomeAuthNotice } from "../src/auth-state.js";

test("isAuthErrorMessage: agy login failures only", () => {
	for (const text of [
		"Authentication required.",
		"Not logged into Antigravity. Run agy acp --login.",
		"not logged in to Antigravity",
		"OAuth session expired; please run agy acp --login",
		"oauth2: token expired and refresh token is not set",
		"token has been revoked",
		"invalid_grant: Bad Request",
		"rpc error: code = Unauthenticated desc = Request had invalid authentication credentials",
		"error getting token source: no credential store",
	]) assert.ok(isAuthErrorMessage(text), text);
	for (const text of [
		"",
		"agy exited with code 137",
		"SyntaxError: invalid token at line 3",
		"MCP server docs: HTTP 401 Unauthorized",
		"RESOURCE_EXHAUSTED (code 429)",
	]) assert.equal(isAuthErrorMessage(text), false, text);
});

test("detectAuthNotice: only whole login notices match", () => {
	for (const text of [
		"Not logged in to Antigravity.",
		"Not logged in to Antigravity. Run agy acp --login first.",
		"⚠ Authentication required: run agy acp --login",
		"Error: OAuth session expired. Log in again with agy acp --login",
		"Token expired. Please sign in to Antigravity again.",
	]) assert.ok(detectAuthNotice(text), text);
	for (const text of [
		"",
		"Authentication required.",
		"Authentication required means the server wants credentials.",
		"Token expired. Sign in to your account again.",
		"Token expired errors in Antigravity usually mean the clock is wrong.",
		"Not logged in to Antigravity is the message you get before running agy.",
		"Not logged in to Antigravity. That error means the CLI has no session. Run agy to fix it.",
		"The API returns HTTP 401 when the token expires.",
		`Not logged in to Antigravity. Run agy ${"again ".repeat(100)}`,
	]) assert.equal(detectAuthNotice(text), false, text);
});

test("mayBecomeAuthNotice: holds every prefix of a notice and lets answers go", () => {
	for (const text of [
		"Not logged in to Antigravity. Run agy acp --login first.",
		"Not  logged\nintoAntigravity!".replace("intoA", "into A"),
		"\n ⚠ Authentication required: please run agy acp --login. ",
		"Error: OAuth session expired. Log in again with agy acp --login",
		"⚠error:token has expired; Please sign in to Antigravity again.",
		"Token been revoked, use agy acp --login!",
	]) {
		assert.ok(detectAuthNotice(text), text);
		for (let i = 0; i <= text.length; i++) assert.ok(mayBecomeAuthNotice(text.slice(0, i)), text.slice(0, i));
	}
	for (const text of ["Hi", "Not yet", "Token expired errors in", "Not logged in to Antigravity means", "Not logged in to Antigravity. That", "Token expired. Running", "Not logged in to Antigravity. Run agy. Then", `Token expired. Run ${"agy ".repeat(120)}`]) {
		assert.equal(mayBecomeAuthNotice(text), false, text);
	}
});

test("authErrorMessage: tells the user to sign in and is not retried", () => {
	assert.match(authErrorMessage(), /Run agy in your terminal and complete Google sign-in/);
	assert.equal(isRetryableAssistantError({ stopReason: "error", errorMessage: authErrorMessage() } as AssistantMessage), false);
});
