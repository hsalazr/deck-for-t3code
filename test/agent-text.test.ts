// Text that coding agents load or get pointed at stays small, and every rule a test can hold lives
// in a test (test/ground-rules.test.ts) instead. Growing any of it takes a visible change here.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { repoFiles, ROOT } from "./repo-files.ts";

/**
 * Agent instruction files and skills the repo may carry, with a byte budget each. Empty on
 * purpose: CONTRIBUTING.md is what an agent reads here. Adding one needs evidence that a session
 * does better with it than without it.
 */
const AGENT_FILES: Record<string, number> = {};

/** The contributor guide, which agents read before a change. */
const GUIDES: Record<string, number> = { "CONTRIBUTING.md": 4096, ".github/PULL_REQUEST_TEMPLATE.md": 512 };

const AGENT_FILE =
	/(^|\/)(CLAUDE|AGENTS|GEMINI)(\.local)?\.md$|(^|\/)SKILL\.md$|^\.(cursorrules|windsurfrules|clinerules)|^\.(cursor|claude|agents?|windsurf|codex)\/|^\.github\/(copilot-instructions\.md|instructions\/|prompts\/|chatmodes\/)/i;

test("agent instruction files and skills are only the allow-listed ones, within budget", () => {
	const found = repoFiles().filter((f) => AGENT_FILE.test(f));
	const unlisted = found.filter((f) => !(f in AGENT_FILES));
	assert.deepEqual(unlisted, [], "Put a rule a machine can hold in a test or lint (see test/ground-rules.test.ts). Prose for agents goes in AGENT_FILES with a byte budget, and the pull request says what it measurably improves.");
	for (const [f, budget] of Object.entries(AGENT_FILES)) {
		assert.ok(existsSync(join(ROOT, f)), `${f} is allow-listed but gone: remove it from AGENT_FILES`);
		assert.ok(statSync(join(ROOT, f)).size <= budget, `${f} is over its ${budget}-byte budget`);
	}
});

test("the contributor guide stays within its byte budget", () => {
	for (const [f, budget] of Object.entries(GUIDES)) {
		const size = statSync(join(ROOT, f)).size;
		assert.ok(size <= budget, `${f} is ${size} bytes, over its ${budget}-byte budget. Turn a rule into a test, or cut what restates the code.`);
	}
});

/** Repo paths a guide names: link targets and backticked words with a slash, or .md files. */
export function namedPaths(markdown: string): string[] {
	const words = [...markdown.matchAll(/`([^`\n]+)`/g)].flatMap((m) => m[1]!.split(/\s+/));
	const links = [...markdown.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)].map((m) => m[1]!);
	return [...new Set([...words, ...links])]
		.map((w) => w.replace(/[.,:;]+$/, ""))
		.filter((w) => !/^[a-z]+:/i.test(w) && !w.startsWith("-") && (w.includes("/") || w.endsWith(".md")));
}

test("namedPaths finds paths and links, not URLs or flags", () => {
	assert.deepEqual(namedPaths("Run `node scripts/a.ts out.html`, read [x](SECURITY.md) and [y](https://e.com/a), `--flag` and `CHANGELOG.md`."), ["scripts/a.ts", "CHANGELOG.md", "SECURITY.md"]);
});

test("every path and npm script the guides name exists", () => {
	const scripts = Object.keys(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts);
	const files = repoFiles();
	const exists = (p: string) => {
		const clean = p.replace(/\/$/, "");
		if (!clean.includes("*")) return existsSync(join(ROOT, clean));
		const re = new RegExp(`^${clean.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*")}(/|$)`);
		return files.some((f) => re.test(f));
	};
	for (const f of Object.keys(GUIDES)) {
		const text = readFileSync(join(ROOT, f), "utf8");
		const missing = namedPaths(text).filter((p) => !exists(p));
		assert.deepEqual(missing, [], `${f} names paths that don't exist`);
		const unknown = [...text.matchAll(/npm run ([\w:-]+)/g)].map((m) => m[1]!).filter((s) => !scripts.includes(s));
		assert.deepEqual(unknown, [], `${f} names npm scripts package.json doesn't have`);
	}
});
