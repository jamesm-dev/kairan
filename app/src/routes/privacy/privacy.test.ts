import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PROVIDERS } from '#lib/ai-providers.ts';
import { SESSION_COOKIE } from '#lib/server/accounts/index.ts';

/**
 * TSK-AA9A8B The privacy page says only what the code does. It cannot be proved sentence by sentence by a test,
 * but two things that go stale silently can be pinned: the AI companies it names, and the cookies it lists.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const page = read('./+page.svelte')
	.replace(/<!--[\s\S]*?-->/g, '')
	.replace(/<[^>]+>/g, ' ')
	.replace(/\s+/g, ' ');

/** The only company the code sends text to: its SDK is the one AI client in the app's dependencies. */
const CALLED = ['Anthropic', 'Claude'];

describe('TSK-AA9A8B the privacy page and the AI companies', () => {
	it('names Anthropic, the company the checker calls', () => {
		expect(page).toContain('Anthropic');
	});

	it('the app depends on one AI client, so one company is called', () => {
		const dependencies = Object.keys({
			...(JSON.parse(read('../../../package.json')) as { dependencies?: object }).dependencies,
			...(JSON.parse(read('../../../package.json')) as { devDependencies?: object }).devDependencies
		});
		const clients = dependencies.filter((name) =>
			/anthropic|openai|google.*(genai|generative|ai)|mistral|xai|deepseek|cohere|bedrock|ollama|langchain|vercel\/ai|^ai$/i.test(
				name
			)
		);
		expect(clients).toEqual(['@anthropic-ai/sdk']);
	});

	it('names no other AI company, including the ones a team key may come from', () => {
		const others = [
			...PROVIDERS.map((p) => p.name).filter((name) => !CALLED.includes(name)),
			'ChatGPT',
			'GPT',
			'Gemini',
			'Llama',
			'Meta',
			'Cohere',
			'Microsoft',
			'Azure',
			'Amazon',
			'Bedrock',
			'Perplexity',
			'Copilot'
		];
		for (const name of others) expect(page, name).not.toMatch(new RegExp(`\\b${name}\\b`));
	});
});

describe('TSK-AA9A8B the privacy page lists every cookie the app sets', () => {
	const src = fileURLToPath(new URL('../../', import.meta.url));
	const files = (dir: string): string[] =>
		readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
			e.isDirectory()
				? files(join(dir, e.name))
				: /\.(ts|svelte)$/.test(e.name) && !/\.(test|fixture)\.ts$/.test(e.name)
					? [join(dir, e.name)]
					: []
		);
	const sources = files(src).map((file) => ({ file, text: readFileSync(file, 'utf8') }));

	/** Every `export const NAME = 'value'`, to turn a constant into the cookie name it holds. */
	const constants = new Map<string, string>();
	for (const { text } of sources)
		for (const m of text.matchAll(/\bexport const (\w+) = (?:'([^']+)'|"([^"]+)")/g))
			constants.set(m[1]!, m[2] ?? m[3]!);

	const named = (arg: string, where: string) => {
		const literal = /^['"]([^'"]+)['"]$/.exec(arg);
		const name = literal ? literal[1] : constants.get(arg);
		if (!name)
			throw new Error(`The cookie name ${arg} in ${where} is not a constant this test can read`);
		return name;
	};

	/** The cookie names set anywhere under src: by the server, by a script writing document.cookie, or by keepPreference. */
	function cookiesSet(): Set<string> {
		const found = new Set<string>();
		for (const { file, text } of sources) {
			const where = file.slice(src.length);
			for (const m of text.matchAll(/\bcookies\.set\(\s*([\w'"-]+)/g))
				found.add(named(m[1]!, where));
			// The helper itself writes whatever name it is given: its callers are what is counted.
			if (!where.endsWith('preference.ts'))
				for (const m of text.matchAll(/document\.cookie\s*=\s*`(?:\$\{(\w+)\}|([\w-]+))=/g))
					found.add(named(m[1] ?? m[2]!, where));
			if (/document\.cookie\s*=(?!\s*`)/.test(text) && !where.endsWith('preference.ts'))
				throw new Error(`A document.cookie write in ${where} is not one this test can read`);
			for (const m of text.matchAll(/(?<![\w.])keepPreference\(\s*([\w'"-]+)/g))
				if (m[1] !== 'name') found.add(named(m[1]!, where));
		}
		return found;
	}

	it('finds the ones it should, so a change that hid one would fail here', () => {
		expect(cookiesSet().size).toBe(7);
	});

	it('lists exactly the cookies the code sets, no more and no fewer', () => {
		const onPage = new Set(page.match(/\bkairan[_-][a-z_]+/g));
		expect([...onPage].sort()).toEqual([...cookiesSet()].sort());
		expect(onPage).toContain(SESSION_COOKIE);
	});

	it('is plain text and links: no script is sent for it', () => {
		expect(read('./+page.ts')).toMatch(/export const csr = false/);
	});
});
