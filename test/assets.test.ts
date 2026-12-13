import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { repoFiles, ROOT } from "./repo-files.ts";
import { checkSvg } from "./svg-check.ts";

/** Every tracked SVG (and any new one that isn't ignored). */
const svgFiles = (): string[] => repoFiles().filter((f) => f.endsWith(".svg"));

test("the checker catches duplicate attributes and unbalanced tags", () => {
	assert.deepEqual(checkSvg('<svg a="1"><path d="M0 0" fill="none"/></svg>'), []);
	assert.match(checkSvg('<svg><path stroke-width="1" stroke-width="2"/></svg>')[0]!, /repeats attribute stroke-width/);
	assert.ok(checkSvg("<svg><g></svg>").length > 0);
	assert.ok(checkSvg("<svg><path/>").length > 0);
});

test("every tracked SVG is well-formed", () => {
	const files = svgFiles();
	assert.ok(files.length >= 10, `found only ${files.length} svg files`);
	for (const f of files) assert.deepEqual(checkSvg(readFileSync(join(ROOT, f), "utf8")), [], f);
});

test("the plugin's icons are the ones the asset script produced", () => {
	const P = "io.github.hsalazr.deck-for-t3code.sdPlugin/imgs";
	const pairs: [string, string][] = [[`${P}/plugin/category.svg`, "marketing/icon/category.svg"]];
	for (const n of ["back", "dictate", "machine", "overview", "thread", "updates", "usage"]) pairs.push([`${P}/actions/${n}/icon.svg`, `marketing/icon/${n}.svg`]);
	for (const [a, b] of pairs) assert.equal(readFileSync(join(ROOT, a), "utf8"), readFileSync(join(ROOT, b), "utf8"), a);
});

test("versions agree: manifest X.Y.Z.0, package X.Y.Z, MCP client constant, a change log section", async () => {
	const { PLUGIN_NAME, PLUGIN_VERSION } = await import("../src/version.ts");
	const manifest = JSON.parse(readFileSync(join(ROOT, "io.github.hsalazr.deck-for-t3code.sdPlugin/manifest.json"), "utf8"));
	const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
	const lock = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8"));
	const bump = "A release bumps all of these together: PLUGIN_VERSION in src/version.ts, the manifest's Version (four parts, X.Y.Z.0), package.json and package-lock.json";
	assert.equal(manifest.Version, `${PLUGIN_VERSION}.0`, bump);
	assert.equal(pkg.version, PLUGIN_VERSION, bump);
	assert.equal(pkg.name, PLUGIN_NAME);
	assert.equal(lock.version, PLUGIN_VERSION, bump);
	assert.equal(lock.packages[""].name, PLUGIN_NAME);
	const changelog = readFileSync(join(ROOT, "CHANGELOG.md"), "utf8");
	assert.match(changelog, new RegExp(`^## \\[${PLUGIN_VERSION.replaceAll(".", "\\.")}\\] - \\d{4}-\\d{2}-\\d{2}$`, "m"), `CHANGELOG.md needs a "## [${PLUGIN_VERSION}] - YYYY-MM-DD" section: the release notes come from it`);
	assert.match(changelog, /^## \[Unreleased\]$/m, "CHANGELOG.md keeps an [Unreleased] section: the nightly's notes come from it");
});

test("third-party notices are current and ship in the plugin folder", async () => {
	// @ts-expect-error plain .mjs script, no types
	const { collect, render } = await import("../scripts/notices.mjs");
	const packages = collect() as { name: string }[];
	const names = packages.map((p) => p.name);
	for (const expected of ["@elgato/streamdeck", "zod"]) assert.ok(names.includes(expected), `${expected} is bundled`);
	assert.ok(!names.includes("ws"), "ws is replaced by Node's built-in WebSocket and not bundled");
	const markdown = render(packages);
	assert.equal(readFileSync(join(ROOT, "THIRD_PARTY_NOTICES.md"), "utf8"), markdown, "run `npm run notices`");
	assert.equal(readFileSync(join(ROOT, "io.github.hsalazr.deck-for-t3code.sdPlugin/THIRD_PARTY_NOTICES.md"), "utf8"), markdown, "run `npm run notices`");
	assert.ok(!/^THIRD_PARTY/m.test(readFileSync(join(ROOT, "io.github.hsalazr.deck-for-t3code.sdPlugin/.sdignore"), "utf8")), ".sdignore keeps the notices");
});

test("ws shim covers @elgato/streamdeck's connection and rollup aliases ws to it", async () => {
	const { default: ShimDefault, WebSocket: ShimNamed } = await import("../src/ws-shim.ts");
	assert.equal(ShimDefault, globalThis.WebSocket, "default export is Node's built-in WebSocket");
	assert.equal(ShimNamed, globalThis.WebSocket, "named WebSocket export is Node's built-in WebSocket");
	assert.equal(typeof ShimDefault.prototype.send, "function");
	assert.ok("onopen" in ShimDefault.prototype && "onmessage" in ShimDefault.prototype, "exposes DOM onopen/onmessage handlers used by @elgato/streamdeck");

	// Fail loudly if an @elgato/streamdeck upgrade starts importing ws elsewhere or using ws-only APIs.
	const sdkDist = join(ROOT, "node_modules/@elgato/streamdeck/dist");
	const wsImporters = (readdirSync(sdkDist, { recursive: true }) as string[])
		.filter((f) => f.endsWith(".js"))
		.filter((f) => /from\s+["']ws["']|require\(["']ws["']\)/.test(readFileSync(join(sdkDist, f), "utf8")));
	assert.deepEqual(wsImporters, ["connection.js"], "only @elgato/streamdeck/dist/connection.js may import ws");

	const conn = readFileSync(join(sdkDist, "connection.js"), "utf8");
	assert.match(conn, /^import WebSocket from "ws";$/m, "connection.js only uses the default ws export");
	assert.match(conn, /new WebSocket\(`ws:\/\/127\.0\.0\.1:\$\{[^}]+\}`\)/, "connection.js constructs WebSocket with only a local URL string (no ws ClientOptions)");
	assert.doesNotMatch(conn, /\bwebSocket\.(?:on|once|off|addListener|ping|pong|terminate)\s*\(/, "connection.js does not rely on ws-only EventEmitter or control-frame methods");

	// Verify rollup.config.mjs resolves "ws" to src/ws-shim.ts before bundling.
	// @ts-expect-error plain .mjs config, no types
	const { default: rollupConfig } = await import("../rollup.config.mjs");
	const plugins = (rollupConfig.plugins as Array<{ resolveId?: (source: string) => string | null } | false>).filter(Boolean);
	const resolved = plugins.map((p) => (p && typeof p.resolveId === "function" ? p.resolveId("ws") : null)).find(Boolean);
	assert.equal(resolved, resolve(ROOT, "src/ws-shim.ts"), "rollup.config.mjs aliases ws to src/ws-shim.ts");
});
