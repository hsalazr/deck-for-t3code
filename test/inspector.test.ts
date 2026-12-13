import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { signOutReply } from "../src/t3/monitor.ts";
import { repoFiles, ROOT } from "./repo-files.ts";

// The property inspector's shared script is a plain browser script; load its pure helpers.
const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../io.github.hsalazr.deck-for-t3code.sdPlugin/ui/common.js"), "utf8");
const sandbox: Record<string, unknown> = { window: {}, document: {} };
const context = vm.createContext(sandbox);
vm.runInContext(src, context);
/** Reads a top-level `const` of common.js (they are not properties of the sandbox) as plain data. */
const fromPage = <T>(expression: string): T => JSON.parse(vm.runInContext(`JSON.stringify(${expression})`, context) as string) as T;
// Results cross a vm realm; copy them so deepEqual compares plain objects.
const wrap = (fn: unknown) => (msg: unknown): { text: string; tone: string } => ({ ...(fn as (m: unknown) => { text: string; tone: string })(msg) });
const statusText = wrap(sandbox.statusText);
const signOutText = wrap(sandbox.signOutText);

test("sign-out wording: signed out, partly revoked, failed", () => {
	assert.deepEqual(signOutText({ type: "signedOut", ok: true, revoked: 3, failed: 0 }), { text: "Signed out", tone: "ok" });
	assert.deepEqual(signOutText({ type: "signedOut", ok: true, revoked: 2, failed: 1 }), { text: "Signed out — 1 token will be revoked later", tone: "ok" });
	assert.equal(signOutText({ type: "signedOut", ok: true, revoked: 1, failed: 2 }).text, "Signed out — 2 tokens will be revoked later");
	assert.deepEqual(signOutText({ type: "signedOut", ok: false, revoked: 0, failed: 0 }), { text: "Sign-out failed — see logs", tone: "bad" });
});

test("the plugin's sign-out reply says ok when it signed out, even if some revokes failed", () => {
	assert.deepEqual(signOutReply({ ok: false, revoked: 2, failed: 1, detail: "x" }), { type: "signedOut", ok: true, revoked: 2, failed: 1 });
	assert.equal(signOutText(signOutReply({ ok: false, revoked: 2, failed: 1 })).text, "Signed out — 1 token will be revoked later");
	assert.equal(signOutText(signOutReply({ ok: true, revoked: 3, failed: 0 })).text, "Signed out");
});

test("status row after a sign-out", () => {
	assert.deepEqual(statusText({ connection: "offline", reason: "signed-out", signedOut: true }), { text: "Signed out", tone: "" });
	assert.equal(statusText({ connection: "offline", reason: "signed-out" }).text, "Signed out");
	assert.equal(statusText({ connection: "ok" }).text, "Connected");
	assert.equal(statusText({ connection: "ok", standby: true }).text, "T3 Code is running", "no key shows threads: only T3's runtime file was checked");
	assert.equal(statusText({ connection: "error", reason: "sign-in-failed" }).tone, "bad");
});

const ui = (name: string): string => readFileSync(join(ROOT, "io.github.hsalazr.deck-for-t3code.sdPlugin/ui", name), "utf8");
const statusGuidance = sandbox.statusGuidance as (msg: unknown) => string;
const statusDetail = sandbox.statusDetail as (msg: unknown) => string;
const offersSignIn = sandbox.offersSignIn as (msg: unknown) => boolean;

test("an invalid custom T3 home says Check T3 home, not that T3 Code needs installing", () => {
	const msg = { connection: "offline", reason: "bad-home", detail: 'T3 home "t3" must be an absolute path' };
	assert.deepEqual(statusText(msg), { text: "Check T3 home", tone: "bad" });
	assert.match(statusGuidance(msg), /Advanced connection settings/);
	assert.doesNotMatch(statusGuidance(msg) + statusText(msg).text, /install/i);
	assert.match(statusDetail(msg), /absolute path/, "the plugin's detail says what is wrong with it");
});

test("every reason the plugin can report has wording and a next step in the inspector", () => {
	const union = readFileSync(join(ROOT, "src/t3/auth.ts"), "utf8").match(/export type ConnectionReason = ([^;]+);/)![1]!;
	const reasons = [...union.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]!);
	assert.ok(reasons.includes("bad-home") && reasons.length >= 7);
	for (const reason of reasons) {
		const msg = { connection: "offline", reason };
		assert.notEqual(statusText(msg).text, "T3 Code isn't reachable", `${reason} has no status wording`);
		assert.notEqual(statusGuidance(msg), "", `${reason} has no recovery guidance`);
	}
});

test("Sign in again is offered when signed out or when sign-in failed, and not while connected or waiting for T3", () => {
	assert.equal(offersSignIn({ connection: "offline", reason: "signed-out", signedOut: true }), true);
	assert.equal(statusDetail({ connection: "offline", reason: "signed-out", signedOut: true, detail: "Signed out of T3 Code. Sign in again from the key settings." }), "", "signed out: the guidance says it once");
	assert.equal(offersSignIn({ connection: "error", reason: "sign-in-failed" }), true);
	assert.equal(offersSignIn({ connection: "ok" }), false);
	assert.equal(offersSignIn({ connection: "offline", reason: "not-running" }), false);
});

test("the Permissions toggles and every other shared setting keep their stored keys", () => {
	// Renaming a data-global value would silently reset it for existing users.
	const stored = ["actionsEnabled", "animation", "dictationEnabled", "flashOnDone", "flashOnFailed", "messages", "pollSeconds", "recentHours", "showLabels", "showSnoozed", "t3AppBundleId", "t3Home", "threadStyle"];
	const html = fromPage<string>("GLOBALS_HTML");
	const pages = ["dictate", "machine", "overview", "scheduled", "thread", "updates", "usage"].map((p) => ui(`${p}.html`));
	const keys = new Set([html, ...pages].flatMap((h) => [...h.matchAll(/data-global="(\w+)/g)].map((m) => m[1]!)));
	assert.deepEqual([...keys].sort(), stored);
	const permissions = html.slice(html.indexOf("Permissions"), html.indexOf("<details"));
	assert.match(permissions, /data-global="actionsEnabled"[^>]*>\s*<label[^>]*>Enable thread actions and scheduled runs</);
	assert.match(permissions, /data-global="dictationEnabled"[^>]*>\s*<label[^>]*>Enable Dictate on all decks</);
	// Both stay off until the user turns them on.
	const defaults = fromPage<Record<string, unknown>>("DEFAULTS");
	assert.equal(defaults.actionsEnabled, false);
	assert.notEqual(defaults.dictationEnabled, true);
});

test("the Dictate page no longer carries its own copy of the global enable switch", () => {
	// A second checkbox for the same setting would read as a per-key choice again and fight the shared one.
	assert.doesNotMatch(ui("dictate.html"), /data-global/);
});

test("T3 home, bundle id and sign-out sit in the folded Advanced section; display options in Thread display", () => {
	const html = fromPage<string>("GLOBALS_HTML");
	const section = (id: string): string => html.slice(html.indexOf(`<details id="${id}"`), html.indexOf("</details>", html.indexOf(`<details id="${id}"`)));
	const advanced = section("advanced");
	for (const needle of ["t3Home", "t3AppBundleId", 'data-sign="out"']) assert.ok(advanced.includes(needle), `${needle} belongs under Advanced connection settings`);
	const display = section("display");
	for (const needle of ["recentHours", "flashOnDone", "showLabels", "threadStyle", "animation", "showSnoozed"]) assert.ok(display.includes(needle), `${needle} belongs under Thread display`);
	assert.doesNotMatch(advanced + display, /<details[^>]*\bopen\b/, "folded by default");
});

test("every inspector page mounts the connection section and the shared settings", () => {
	const pages = repoFiles().filter((f) => /\.sdPlugin\/ui\/\w+\.html$/.test(f));
	assert.ok(pages.length >= 7);
	for (const f of pages) {
		const html = readFileSync(join(ROOT, f), "utf8");
		assert.match(html, /mountStatus\(\)/, `${f} shows no Connection section`);
		assert.match(html, /mountGlobals\(\)/, `${f} shows no Permissions section`);
		assert.match(html, /<div id="globals">/, `${f} has no place for the shared settings`);
	}
});
