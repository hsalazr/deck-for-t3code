// The repo's files, for tests that check every file of a kind. Uses git when the tree is a
// checkout, and walks the folder when it isn't (a `git archive` export, a release tarball).
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Folders .gitignore keeps out of the repo, plus git's own. */
const IGNORED = [/^\.git$/, /^node_modules$/, /\.sdPlugin\/(bin|logs)$/];
const IGNORED_FILES = [/\.streamDeckPlugin$/, /(^|\/)\.DS_Store$/];

function walk(dir: string, out: string[]): void {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		const rel = relative(ROOT, full);
		if (IGNORED.some((re) => re.test(rel))) continue; // also a symlinked node_modules
		if (entry.isDirectory()) walk(full, out);
		else if (entry.isFile() && !IGNORED_FILES.some((re) => re.test(rel))) out.push(rel);
	}
}

let cache: string[] | undefined;

/** Repo-relative paths of every tracked or new, not-ignored file. */
export function repoFiles(): string[] {
	if (cache) return cache;
	try {
		cache = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
			.split("\n")
			.filter(Boolean);
		if (cache.length === 0) throw new Error("not a checkout");
	} catch {
		cache = [];
		walk(ROOT, cache);
	}
	return cache;
}
