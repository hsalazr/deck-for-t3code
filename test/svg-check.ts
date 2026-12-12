// Shared by the tests that check a renderer's SVG. A helper, not a test: importing a *.test.ts file re-registers its tests.

/** A small well-formedness check: balanced tags and no repeated attribute on one element. */
export function checkSvg(src: string): string[] {
	const problems: string[] = [];
	const body = src.replace(/<!--[\s\S]*?-->/g, "").replace(/<\?[\s\S]*?\?>/g, "");
	const stack: string[] = [];
	const tag = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
	let last = 0;
	let m: RegExpExecArray | null;
	while ((m = tag.exec(body))) {
		const between = body.slice(last, m.index);
		if (/[<>]/.test(between)) problems.push(`stray angle bracket near "${between.trim().slice(0, 30)}"`);
		last = tag.lastIndex;
		const [, closing, name, attrs, selfClose] = m;
		if (closing) {
			const open = stack.pop();
			if (open !== name) problems.push(`</${name}> closes <${open ?? "nothing"}>`);
			continue;
		}
		const seen = new Set<string>();
		for (const a of attrs!.matchAll(/([^\s=]+)\s*=/g)) {
			if (seen.has(a[1]!)) problems.push(`<${name}> repeats attribute ${a[1]}`);
			seen.add(a[1]!);
		}
		if (!selfClose) stack.push(name!);
	}
	if (/[<>]/.test(body.slice(last))) problems.push("stray angle bracket after the last tag");
	if (stack.length) problems.push(`unclosed: ${stack.join(", ")}`);
	return problems;
}
