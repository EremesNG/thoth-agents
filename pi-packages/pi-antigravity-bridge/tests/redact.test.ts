// Redaction: secret-shaped material embedded in free text (stderr tails,
// error messages, log string values) must never survive to disk or UI.

import assert from "node:assert/strict";
import { test } from "vitest";
import { redactText } from "../src/redact.js";

test("redactText: API keys embedded in prose", () => {
	assert.equal(redactText("boom AIzaSyA-1234567890abcdefghijklmnopqrstu done"), "boom <redacted> done");
	assert.equal(redactText("sk-abc123def456ghi789jkl failed"), "<redacted> failed");
	assert.equal(redactText("npm_XXXXXXXXXXXXXXXXXXXXXX rejected"), "<redacted> rejected");
	assert.equal(redactText("ghp_XXXXXXXXXXXXXXXXXXXXXX revoked"), "<redacted> revoked");
});

test("redactText: OAuth tokens", () => {
	assert.equal(redactText("auth failed for ya29.a0AfB_by-abcdef123456"), "auth failed for <redacted>");
	assert.equal(redactText("refresh token 1//abcXYZ9876543210-_ref expired"), "refresh token <redacted> expired");
});

test("redactText: authorization and cookie headers", () => {
	const out = redactText("request rejected; authorization: Bearer sk-abc123def456ghi789jkl");
	assert.equal(out.includes("sk-abc"), false);
	assert.ok(out.includes("<redacted>"));
	assert.ok(redactText("set-cookie: session=abc123; path=/").includes("<redacted>"));
});

test("redactText: token-ish JSON fields", () => {
	const out = redactText('{"client_secret":"s3cr3t-value-xyz","api_key":"AIzaSyA-1234567890abcdefghijklmnopqrstu"}');
	assert.equal(out.includes("s3cr3t"), false);
	assert.equal(out.includes("AIzaSyA"), false);
	assert.ok(out.includes("<redacted>"));
});

test("redactText: ordinary text untouched", () => {
	assert.equal(redactText("turn 3 completed, 1284 tokens used, status OK"), "turn 3 completed, 1284 tokens used, status OK");
	assert.equal(redactText(""), "");
});

test("redactText: word-boundary stops mid-word false positives", () => {
	// "desk-" contains "sk-"; without the left \b this corrupted ordinary text.
	assert.equal(redactText("desk-1234567890123456 is a desk id"), "desk-1234567890123456 is a desk id");
	assert.equal(redactText("risk-management-123456789012"), "risk-management-123456789012");
});

const mask = "<redacted>";
const run = (n: number) => "aB3".repeat(Math.ceil(n / 3)).slice(0, n);
const jwt = (payload: number) => ["ey" + "J" + run(20), run(payload), run(43)].join(".");

test("redactText: Google authorization codes and client secrets", () => {
	for (const code of ["4/0A" + run(20), "4%2F0A" + run(20), "GOC" + "SPX-" + run(20)]) {
		assert.equal(redactText(`grant ${code} failed`), `grant ${mask} failed`);
	}
});

test("redactText: bare JWTs of any payload size", () => {
	for (const size of [30, 900, 5000]) assert.equal(redactText(`token ${jwt(size)} rejected`), `token ${mask} rejected`);
});

test("redactText: credentials in URLs", () => {
	assert.equal(redactText("GET https://user:pa55@host.dev/v1 failed"), `GET https://${mask}@host.dev/v1 failed`);
	assert.equal(redactText("postgres://app:pa@55@db:5432/x"), `postgres://${mask}@db:5432/x`);
	for (const plain of ["see https://example.com/@handle", "ssh://git@github.com/a/b", '{"url":"https://example.com","email":"a@b.dev"}']) {
		assert.equal(redactText(plain), plain);
	}
});

test("redactText: Bearer values outside a header", () => {
	assert.equal(redactText(`upstream said "Bearer ${run(15)}" is stale`), `upstream said "Bearer ${mask}" is stale`);
	assert.equal(redactText("Bearer abcdefghijklmnopqrstuvwx"), `Bearer ${mask}`);
	for (const prose of ["the Bearer of bad news", "Bearer authentication failed"]) assert.equal(redactText(prose), prose);
});

test("redactText: a credential header hides its whole line and nothing more", () => {
	assert.equal(redactText("Authorization: Basic dXNlcjpwYXNz\r\nHost: a"), `Authorization: ${mask}\r\nHost: a`);
	assert.equal(redactText("Set-Cookie: a=1; b=2; Path=/\nnext"), `Set-Cookie: ${mask}\nnext`);
	assert.equal(redactText("cookie=a=1; b=2"), `cookie=${mask}`);
});

test("redactText: quoted fields hide the whole value and keep the structure", () => {
	const secret = 'two words, "quoted" \\ end';
	for (const key of ["password", "passwd", "passphrase", "clientSecret", "accessToken", "refresh_token", "authorization", "cookie"]) {
		const record = { [key]: secret, next: "kept" };
		assert.deepEqual(JSON.parse(redactText(JSON.stringify(record))), { [key]: mask, next: "kept" }, key);
		assert.deepEqual(JSON.parse(JSON.parse(redactText(JSON.stringify(JSON.stringify(record))))), { [key]: mask, next: "kept" }, `escaped ${key}`);
	}
	assert.equal(redactText("password=hunter2 next"), `password=${mask} next`);
});

test("redactText: prose about credentials and PWD paths stay intact", () => {
	for (const prose of [
		"PWD=/home/user/project is the workdir",
		"the password is wrong and the cookie expired",
		"password reset, authorization failed, cookies cleared",
		"input tokens: 1284, output tokens: 20",
	]) assert.equal(redactText(prose), prose);
});

test("redactText: single-quoted values hide whole, escapes and all", () => {
	for (const key of ["password", "client_secret", "authorization"]) {
		if (key !== "authorization") assert.equal(redactText(`${key}='two words' next`), `${key}='${mask}' next`);
		assert.equal(redactText(`{'${key}': 'it\\'s "two" words', 'next': 1}`), `{'${key}': '${mask}', 'next': 1}`);
	}
	assert.equal(redactText("password='it''s two' next"), `password='${mask}' next`);
	assert.equal(redactText("password='cut off value\nnext"), `password='${mask}\nnext`);
	assert.equal(redactText("password='' user='bob'"), "password='' user='bob'");
});

test("redactText: escaped authorization codes and short or encrypted JWTs", () => {
	for (const slash of ["%2f", "%2F", "%252F"]) assert.equal(redactText(`grant 4${slash}0A${run(20)} failed`), `grant ${mask} failed`);
	assert.equal(redactText(`token ${["ey" + "J" + run(20), "e30", run(43)].join(".")} rejected`), `token ${mask} rejected`);
	assert.equal(redactText(`token ${["ey" + "J" + run(20), "", run(16), run(40), run(22)].join(".")} rejected`), `token ${mask} rejected`);
});

test("redactText: a header inside a JSON string ends with that string", () => {
	const secret = "abc" + run(12);
	for (const header of ["Authorization: Basic " + secret, "Cookie: a=" + secret + "; b=2", 'Authorization: Digest username="bob", response="' + secret + '"', "password='two " + secret + "'"]) {
		let text = JSON.stringify({ message: header, list: ["GET /\r\n" + header + "\r\nHost: a", "x"], next: "ok" });
		for (let depth = 0; depth < 3; depth++) {
			const out = redactText(text);
			assert.equal(out.includes(secret), false, header);
			let value = JSON.parse(out);
			for (let i = 0; i < depth; i++) value = JSON.parse(value);
			assert.equal(value.next, "ok");
			assert.equal(value.list[1], "x");
			assert.ok(value.list[0].startsWith("GET /\r\n") && value.list[0].endsWith("\r\nHost: a"));
			text = JSON.stringify(text);
		}
	}
	// Quotes in a plain header or in prose are not JSON strings.
	for (const text of ['Authorization: Digest username="bob", response="' + secret + '"', 'sent "Authorization: Digest username="bob", response="' + secret + '"" upstream', '5" Authorization: Digest username="bob", response="' + secret + '"']) {
		assert.equal(redactText(text).includes(secret), false, text);
	}
});

test("redactText: quoted text that is not JSON still hides its credentials", () => {
	const secret = "abc" + run(12);
	for (const lead of ["C:\\dev\\log ", "tab\there ", "\\x ", ""]) {
		for (const header of ["Authorization: Basic ", "Cookie: a=", "password='two "]) {
			const out = redactText(`stderr: "${lead}${header}${secret}"`);
			assert.equal(out.includes(secret), false, lead + header);
			assert.ok(out.startsWith(`stderr: "${lead}`), out);
		}
	}
});

test("redactText: a header name that ends its JSON string hides only the neighbouring value", () => {
	const secret = "abc" + run(12);
	for (const open of ["Authorization: ", "Authorization:", "GET /\r\nHost: a\r\nCookie: ", "cookie="]) {
		for (const indent of [0, 2]) {
			const kept = [{ message: open, next: "ok" }, { list: [open], next: "ok" }, [open, 3, "ok"], [open, null, { next: "ok" }], open];
			for (const value of kept) assert.equal(redactText(JSON.stringify(value, null, indent)), JSON.stringify(value, null, indent));
			for (const [value, hidden] of [
				[[open, "Basic " + secret, "ok"], [open, mask, "ok"]],
				[{ [open]: "Basic " + secret, next: "ok" }, { [open]: mask, next: "ok" }],
				[["Cookie: ", open, "Basic " + secret, { next: "ok" }], ["Cookie: ", mask, mask, { next: "ok" }]],
			]) {
				assert.deepEqual(JSON.parse(redactText(JSON.stringify(value, null, indent))), hidden);
				assert.deepEqual(JSON.parse(JSON.parse(redactText(JSON.stringify({ log: JSON.stringify(value) }))).log), hidden);
			}
		}
	}
	for (const key of ["password", "Cookie:password", "password= \"password"]) {
		assert.equal(redactText(JSON.stringify({ [key]: "two " + secret, next: "ok" })).includes(secret), false, key);
	}
	assert.equal(redactText(`password= "password":"two ${secret}"`).includes(secret), false);
	assert.equal(redactText(`Authorization: \npasswd: ${secret}`), `Authorization: \npasswd: ${mask}`);
	assert.equal(redactText(`set-cookie= passwd: ${secret}`), `set-cookie= ${mask} ${mask}`);
	// Not JSON after the header: plain text, so the whole line goes.
	for (const rest of [`"C:\\dev ${secret}"]`, `Basic ${secret}]`, `"Cookie: ", "Basic ${secret}" x`]) {
		assert.equal(redactText(`["Authorization: ", ${rest}`).includes(secret), false, rest);
	}
});

test("redactText: a value cut off inside a JSON string does not reach the next field", () => {
	const secret = "abc" + run(12);
	for (const cut of ["password='cut off " + secret, 'password="cut off ' + secret, "{'cookie': 'a=" + secret, '{"api_key":"' + secret, "https://user:" + secret]) {
		const record = { message: cut, "db password": "two " + secret, token: "x@y", empty: { password: "" }, next: "ok" };
		for (const text of [JSON.stringify(record), JSON.stringify(record, null, 2)]) {
			const out = redactText(text);
			const value = JSON.parse(out);
			assert.equal(value.next, "ok");
			assert.equal(value.token, "x@y");
			assert.equal(value.empty.password, "");
			assert.equal(value["db password"], mask);
			if (!cut.startsWith("https")) assert.equal(out.includes(secret), false, cut);
		}
	}
});

test("redactText: JSON without secrets is returned as it was", () => {
	for (const text of ['{"a":"\\u00e9 \\/ x","n":1.0,\n  "b":["y"]}', '{"a": "unterminated', '{"a\0 0\0":"b"}', "[\"\0 0\0\",\"x\"]"]) assert.equal(redactText(text), text);
});

test("redactText: any space may separate a header from its value, but not a line break", () => {
	const secret = "abc" + run(12);
	for (const header of ["Authorization", "Cookie", "Set-Cookie"]) {
		for (const space of ["", " ", "\t", "\u00a0", " \u00a0", "\u202f", "\u3000", " ".repeat(40)]) {
			const line = `${header}:${space}Basic ${secret}`;
			assert.equal(redactText(`${line}\nHost: a`).includes(secret), false);
			assert.ok(redactText(`${line}\nHost: a`).endsWith("\nHost: a"));
			const value = JSON.parse(redactText(JSON.stringify({ message: line, next: "ok" })));
			assert.equal(value.message.includes(secret), false);
			assert.equal(value.next, "ok");
			if (space.length <= 8) assert.equal(redactText(`${header} =${space}${secret}`).includes(secret), false);
		}
	}
});

test("redactText: padding that aligns the separator does not hide a credential", () => {
	// PowerShell Format-List pads every name to the longest one.
	const secret = "abc" + run(12);
	for (const name of ["Authorization", "Cookie", "password", "client_secret"]) {
		for (const pad of [" ".repeat(9), " ".repeat(60), "\t".repeat(12), "\u00a0".repeat(12)]) {
			for (const value of [secret, `"${secret}"`, `'${secret}'`]) {
				const line = `${name}${pad}: ${value}`;
				assert.equal(redactText(`${line}\nHost : a`).includes(secret), false, JSON.stringify(line));
				assert.ok(redactText(`${line}\nHost : a`).endsWith("\nHost : a"));
				assert.equal(JSON.parse(redactText(JSON.stringify({ message: line }))).message.includes(secret), false);
			}
		}
	}
	for (const name of ["Authorization\u00a0:", "Cookie\u202f: "]) assert.equal(redactText(JSON.stringify([name, `Basic ${secret}`])).includes(secret), false);
});

test("redactText: an empty name never exposes the credential on the next line", () => {
	const secret = "OnlyTheProbe";
	for (const name of ["Authorization", "Cookie", "password", "client_secret", '"password"', "'cookie'"]) {
		for (const separator of [":", " =", `${" ".repeat(9)}:`, ": "]) {
			for (const eol of ["\n", "\r\n", "\n    "]) {
				for (const key of ["password", "db_password", "x-api-key", "Authorization", "Set-Cookie"]) {
					for (const quote of ["", "'", '"']) {
						for (const value of [secret, `'${secret}'`, `"${secret}"`]) {
							const text = `${name}${separator}${eol}${quote}${key}${quote}: ${value}`;
							for (const [input, read] of [[text, String], [JSON.stringify({ message: text }), JSON.parse], [JSON.stringify([JSON.stringify({ text })]), JSON.parse]] as const) {
								const out = redactText(input);
								assert.equal(out.includes(secret), false, JSON.stringify(input));
								read(out);
							}
						}
					}
				}
			}
		}
	}
});

test("redactText: a quoted value that contains a key-like word is hidden whole", () => {
	for (const text of ['password="my-token=ab OnlyTheProbe"', "password='my-token=ab OnlyTheProbe'", "password=OnlyTheProbe-token=ab"]) assert.equal(redactText(text).includes("OnlyTheProbe"), false, text);
});

test("redactText: a value that looks like the next key is hidden, and so is what follows it", () => {
	const secret = "OnlyTheProbe";
	const inner = ['_password"=xyz"', "_password'='xyz'", '"password": "x"', " api_key=x", "\\", '\\"', ": x"].flatMap((tail) => [secret + tail, tail + secret]);
	for (const name of ["password", "Authorization", '"api_key"']) {
		for (const separator of ["=", ": ", " :\n"]) {
			for (const value of inner) {
				const quoted = JSON.stringify(value);
				for (const text of [quoted, JSON.stringify(quoted).slice(1, -1), `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`]) {
					const field = `log ${name}${separator}${text}`;
					for (const input of [field, JSON.stringify({ message: field }), JSON.stringify([JSON.stringify({ field })])]) assert.equal(redactText(input).includes(secret), false, input);
				}
			}
			for (const scheme of ["Basic", "Bearer"]) {
				for (const next of ["", "api_key: ", "db_password=", "api_key= ", '"token_password": ', "'", '"']) {
					const field = `${name}${separator}${scheme}\t${next}${secret}`;
					for (const input of [field, JSON.stringify({ message: field })]) assert.equal(redactText(input).includes(secret), false, input);
				}
			}
		}
	}
	for (const text of [`password:\npasswd:Basic ${secret}`, `api_key=\n  x-api-key=Bearer\t${secret}`, `password: : ${secret}`, `password="api_key:" ${secret}`]) assert.equal(redactText(text).includes(secret), false, text);
	assert.equal(redactText("password=abc== next\nHost: a"), `password=${mask} next\nHost: a`);
	assert.equal(redactText('{"password":"x","user":"bob"} done: ok'), `{"password":"${mask}","user":"bob"} done: ok`);
});

test("redactText: a doubled single quote stays inside the value after any backslashes", () => {
	const secret = "OnlyTheProbe";
	for (const slashes of [0, 1, 2, 3, 4, 6]) {
		for (const name of ["password", "'api_key'", "Authorization"]) {
			const field = `${name}= 'C:${"\\".repeat(slashes)}''${secret}' next`;
			for (const input of [field, JSON.stringify({ message: field }), JSON.stringify([JSON.stringify({ field })])]) assert.equal(redactText(input).includes(secret), false, input);
		}
	}
	assert.equal(redactText("password='a'' b' next"), `password='${mask}' next`);
	assert.equal(redactText("log \\'password\\': \\'a\\'\\' b\\' next"), `log \\'password\\': \\'${mask}\\' next`);
});

test("redactText: text next to a closing quote does not misalign the quotes after it", () => {
	const secret = "OnlyTheProbe";
	for (const quote of ["'", '"']) {
		for (const first of ["x", "", "x\\\\", "it\\" + quote]) {
			for (const glue of ["AND ", "OR ", "x ", "AND user=" + quote + "bob" + quote + "AND ", "tail" + quote + "s" + quote + " "]) {
				for (const value of [";" + secret, ", " + secret, secret + " two", "a ' " + secret]) {
					if (quote === "'" && value.includes("'")) continue;
					const text = `api_key=${quote}${first}${quote}${glue}password=${quote}${value}${quote}`;
					for (const input of [text, JSON.stringify({ text }), JSON.stringify([JSON.stringify({ text })])]) assert.equal(redactText(input).includes(secret), false, input);
				}
			}
		}
		const other = quote === "'" ? '"' : "'";
		for (const text of [`password=${quote}a${quote}x${other}${secret} b${other} next`, `password=${quote}a${quote}${other}${secret} b${other} next`, `password=${quote}a${quote}x${other}@${secret}${other} next`, `password=${quote}${quote}${other}${secret}`, `password=${quote}a${quote}${other}${secret} `, `password=${quote}a${quote}x${quote}${quote}${other}; ${secret}${other} next`, `password=\nBasic\n=${secret}`]) assert.equal(redactText(text).includes(secret), false, text);
		assert.equal(redactText(`${other}password=${quote}a${quote}x${other} next`), `${other}password=${quote}${mask}${quote}${mask}${other} next`);
		// One shell word: every quoted and bare part belongs to the value.
		for (const word of [`a${quote}${secret}${quote} b`, `a${quote}x${quote}; ${secret}`, `${quote}x${quote}, ${secret}${quote}y${quote} b`]) {
			assert.equal(redactText(`password=${quote}${word}${quote} next`), redactText(`password=${quote}${word.replace(secret, "z")}${quote} next`));
			assert.equal(redactText(`password=${quote}${word}${quote} next`).includes(secret), false, word);
		}
	}
	assert.equal(redactText("password='x' AND user='bob'"), `password='${mask}' AND user='bob'`);
});

test("redactText: a closing quote after a comma does not start a JSON string", () => {
	const secret = "OnlyTheProbe";
	for (const [first, join, second] of [["a, ", " ", ", "], ["a: ", "||", ": x"], ["x api_key: ", ",", ", "], ["{", " AND ", "}"]]) {
		for (const separator of ["=", ": ", " = "]) {
			const text = `password${separator}"${first}"${join}client_secret${separator}"${second}${secret}"`;
			for (const input of [text, JSON.stringify({ text })]) assert.equal(redactText(input).includes(secret), false, input);
		}
	}
	const kept = { cmd: "set password=", next: "ok", list: ["api_key: ", "x"] };
	assert.deepEqual(JSON.parse(redactText(JSON.stringify(kept))), kept);
});

test("redactText: a Bearer word before a credential name does not hide the name alone", () => {
	const secret = "OnlyTheProbe";
	for (const gap of ["\n", "\r\n", " ", "\t"]) {
		for (const name of ["DB2_PASSWORD", "SERVICE2_API_KEY", `${run(24)}_password`]) {
			for (const value of [`=${secret}`, `: ${secret}`, `="${secret} x"`, `='${secret} x'`]) {
				const text = `scheme: Bearer${gap}${name}${value}`;
				for (const input of [text, JSON.stringify({ text }), JSON.stringify([JSON.stringify({ text })])]) assert.equal(redactText(input).includes(secret), false, input);
			}
		}
	}
});

test("redactText: a Bearer token inside a field is hidden with its scheme", () => {
	const token = "abc" + run(20);
	for (const text of [`access_token: Bearer ${token}`, `password=Bearer ${token}`, `password:\nBearer ${token}`, `password=Bearer\n${token}`, `api_key: "x"\npassword: Bearer\r\n  ${token}`, `password=\\Bearer ${token}`]) assert.equal(redactText(text).includes(token), false, text);
});

test("redactText: hostile 200 KB inputs stay linear", () => {
	const half = 100_000;
	for (const char of ["\\", "'", '"', " ", ":", "="]) {
		for (const lead of ["password=x\n", "password=", "password='a'", 'password="']) {
			for (const end of ["z", "'", '"']) {
				const started = performance.now();
				redactText(lead + char.repeat(half) + end);
				assert.ok(performance.now() - started < 1_500, JSON.stringify([lead, char, end]));
			}
		}
	}
	for (const text of [`password='a'${'"'.repeat(2 * half)}x`, `${"password=".repeat(half / 9)}${" ".repeat(half)}=x`, `${"password=".repeat(half / 9)}Bearer ${"a".repeat(half)}`, `password=${"'a'x".repeat(half / 2)}`]) {
		const started = performance.now();
		redactText(text);
		assert.ok(performance.now() - started < 1_500, text.slice(0, 30));
	}
	for (const name of ["password", "cookie", "password\"", "password=password", 'password\\"']) {
		for (const text of [name + " ".repeat(200_000), `${name}${" ".repeat(1_000)}`.repeat(200)]) {
			const started = performance.now();
			redactText(text);
			assert.ok(performance.now() - started < 1_000, JSON.stringify(name));
		}
	}
	for (const unit of ["-ey" + "J", "ey" + "Jaaaaaaaa.", "a.", "a:", "a://", "https://a@", "Bearer ", "cookie ", "password", 'password\\"', "4/0", "\\", "password='", "'", '"', ',"', ':"\\"', '["a: ', '{"a":"b"},', 'password=\'\\', 'cookie:"', ' ', '"cookie:",', '"cookie:","', 'cookie:   ']) {
		const hostile = unit.repeat(Math.ceil(200_000 / unit.length));
		const started = performance.now();
		redactText(hostile);
		assert.ok(performance.now() - started < 1500, `slow on repeated ${JSON.stringify(unit)}`);
	}
});
