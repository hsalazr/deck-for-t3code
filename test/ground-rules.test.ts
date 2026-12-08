// The plugin's ground rules (CONTRIBUTING.md), checked against the source so they hold without
// anyone re-reading them. Each failure message says what to do instead.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { repoFiles, ROOT } from "./repo-files.ts";

const read = (f: string): string => readFileSync(join(ROOT, f), "utf8");
/** Source with comments removed, so a rule can be explained in a comment without tripping it. */
const code = (f: string): string => read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
const pluginSources = (): string[] => repoFiles().filter((f) => f.startsWith("src/") && f.endsWith(".ts"));
const inspectorFiles = (): string[] => repoFiles().filter((f) => /\.sdPlugin\/ui\/.+\.(html|js|css)$/.test(f));

test("local only: network calls live in the two loopback-checked clients", () => {
	const ALLOWED = ["src/t3/mcp.ts", "src/t3/rpc.ts"];
	const network = /(?<![\w#.])(?:globalThis\.)?fetch\s*\(|\bWebSocket\s*\(|\bEventSource\s*\(|\bXMLHttpRequest\b|from\s+"node:(?:http|https|http2|net|tls|dgram)"/;
	const offenders = pluginSources().filter((f) => !ALLOWED.includes(f) && network.test(code(f)));
	assert.deepEqual(offenders, [], "The plugin talks only to T3 Code on this machine. Go through RpcAccess or McpClient, which check the origin with loopbackOrigin().");
	for (const f of ALLOWED) assert.match(code(f), /loopbackOrigin\(/, `${f} must check every origin with loopbackOrigin()`);
});

test("local only: no web addresses in the plugin's code but loopback and the SVG namespace", () => {
	const allowed = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])([:/]|$)|^http:\/\/www\.w3\.org\/2000\/svg$/;
	const found = pluginSources().flatMap((f) => [...code(f).matchAll(/\b(?:https?|wss?):\/\/[^\s"'`)<>]+/g)].map((m) => `${f}: ${m[0]}`));
	const bad = found.filter((s) => !allowed.test(s.slice(s.indexOf(": ") + 2)));
	assert.deepEqual(bad, [], "No analytics, telemetry or third-party services: the plugin only reaches T3 Code on this machine.");
});

test("keystrokes only through the Dictate key's fixed script", () => {
	const keyEvents = /osascript|CGEvent|System Events|\bkeystroke\b|\bkey code\b/;
	const offenders = pluginSources().filter((f) => f !== "src/dictate.ts" && keyEvents.test(code(f)));
	assert.deepEqual(offenders, [], "Only src/dictate.ts may post keyboard events. Don't widen it to other keys, text or apps.");

	const src = read("src/dictate.ts");
	const script = src.match(/export const DICTATE_SCRIPT = String\.raw`([\s\S]*?)`;/);
	assert.ok(script, "DICTATE_SCRIPT stays one String.raw literal");
	assert.ok(!script[1]!.includes("${"), "Nothing is spliced into DICTATE_SCRIPT: pass values as osascript arguments (scriptArgs).");
	const runs = [...code("src/dictate.ts").matchAll(/execFile\(([^,]+),\s*\[([^\]]*)\]/g)].map((m) => `${m[1]} ${m[2]}`.replace(/\s+/g, " "));
	assert.deepEqual(runs, ['"/usr/bin/osascript" "-l", "JavaScript", "-e", DICTATE_SCRIPT, ...args'], "The Dictate key runs only osascript with the fixed script and arguments");
});

test("the Property Inspector has no donation or sponsor links (Elgato's Marketplace rules)", () => {
	const files = inspectorFiles();
	assert.ok(files.length >= 5, `found only ${files.length} inspector files`);
	const donation = /sponsor|donat|ko-fi|patreon|buymeacoffee|paypal|opencollective|liberapay|tip jar/i;
	const offenders = files.filter((f) => donation.test(read(f)));
	assert.deepEqual(offenders, [], "Sponsor links belong in the README and the site, not in the plugin's settings pages.");
});

test("examples are invented: no real home folders, private addresses, mail addresses or tokens", () => {
	// Third-party licence texts quote their authors; generated notices are checked elsewhere.
	const skip = /^(LICENSE|package-lock\.json|(.*\/)?THIRD_PARTY_NOTICES\.md)$|\.(png|webp|gif|mp4|webm|ico|streamDeckProfile)$/;
	const homes = new Set(["me", "you", "acme", "runner", "name", "user"]);
	const privateIps = new Set(["192.168.1.5", "10.0.0.2"]); // loopbackOrigin's rejection examples
	const mail = new Set(["maker@elgato.com"]); // Elgato's public Marketplace address
	const problems: string[] = [];
	for (const f of repoFiles().filter((f) => !skip.test(f))) {
		const text = read(f);
		const where = (i: number) => `${f}:${text.slice(0, i).split("\n").length}`;
		for (const m of text.matchAll(/\/(?:Users|home)\/([A-Za-z0-9._-]+)/g)) if (!homes.has(m[1]!)) problems.push(`${where(m.index)} home folder ${m[0]}`);
		for (const m of text.matchAll(/\b(?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/g)) if (!privateIps.has(m[0])) problems.push(`${where(m.index)} LAN address ${m[0]}`);
		for (const m of text.matchAll(/\b[\w.%+-]+@(?:[a-z\d-]+\.)+[a-z]{2,}(?![\w-])/gi)) {
			if (!mail.has(m[0]) && !/@([\w-]+\.)*example\.(com|org|net)(?:-[\w.-]*)?$/i.test(m[0]) && !/@\dx\.(png|webp)$/.test(m[0])) problems.push(`${where(m.index)} mail address ${m[0]}`);
		}
		for (const m of text.matchAll(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|sk-(?:ant-)?[A-Za-z0-9_-]{20,}|xox[abprs]-[\w-]{10,}|AKIA[0-9A-Z]{16})\b/g)) problems.push(`${where(m.index)} token-shaped string`);
	}
	assert.deepEqual(problems, [], "Use invented examples: /Users/me, projects acme-api/acme-web, dev@example.com, 192.0.2.x.");
});
