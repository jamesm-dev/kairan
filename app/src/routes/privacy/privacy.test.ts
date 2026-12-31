import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PROVIDERS } from '#lib/ai-providers.ts';
import { SESSION_COOKIE } from '#lib/server/accounts/index.ts';
import { SOLO_LABEL } from '#lib/server/editor/titles.ts';

/**
 * TSK-AA9A8B The privacy page says only what the code does. It cannot be proved sentence by sentence by a test,
 * but two things that go stale silently can be pinned: the AI companies it names, and the cookies it lists.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const page = read('./+page.svelte')
	.replace(/<!--[\s\S]*?-->/g, '')
	.replace(/<[^>]+>/g, ' ')
	.replace(/\s+/g, ' ');

/** The companies the code can send text to: Anthropic, and OpenAI for a team's own key; each has its SDK in the dependencies. */
const CALLED = ['Anthropic', 'Claude', 'OpenAI'];

describe('TSK-AA9A8B the privacy page and the AI companies', () => {
	it('names Anthropic, the company the checker calls', () => {
		expect(page).toContain('Anthropic');
	});

	it('the app depends on two AI clients, so two companies can be called', () => {
		const dependencies = Object.keys({
			...(JSON.parse(read('../../../package.json')) as { dependencies?: object }).dependencies,
			...(JSON.parse(read('../../../package.json')) as { devDependencies?: object }).devDependencies
		});
		const clients = dependencies.filter((name) =>
			/anthropic|openai|google.*(genai|generative|ai)|mistral|xai|deepseek|cohere|bedrock|ollama|langchain|vercel\/ai|^ai$/i.test(
				name
			)
		);
		expect(clients).toEqual(['@anthropic-ai/sdk', 'openai']);
	});

	it('names no other AI company, including the ones a team key may come from', () => {
		const others = [
			...PROVIDERS.map((p) => p.name).filter((name) => !CALLED.includes(name) && name !== 'Google'),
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
			for (const m of text.matchAll(/\bcookies\.set\(\s*([\w'"-]+)/g)) {
				// The sign-in flow's note, one cookie for each company a person can sign in with (sign-in/state.ts).
				if (m[1] === 'stateCookie')
					for (const p of ['google', 'github']) found.add(`kairan_oauth_${p}`);
				// The claim of an account nobody showed to own its email, one for each company too (ADR-0049 rule 4).
				else if (m[1] === 'claimCookie')
					for (const p of ['google', 'github']) found.add(`kairan_claim_${p}`);
				else found.add(named(m[1]!, where));
			}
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
		expect(cookiesSet().size).toBe(11);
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

describe('TSK-71A656 the privacy page says what an account with no team is', () => {
	it('says its documents are its own, that no AI sees them, and what deleting it does', () => {
		expect(page).toContain('An account with no team');
		expect(page).toContain('no AI check');
		expect(page).toContain('Only the account that made one can read or change it');
		expect(page).toContain('can be read by nobody');
		expect(page).toContain('the record, which refuses deleting');
	});

	it('names the label the record signs a solo document with, and says it names no team', () => {
		expect(page).toContain(`signed “${SOLO_LABEL}”`);
		expect(page).toContain('names no team');
	});

	it('says a solo document is shared only by a link that anyone who has it can read', () => {
		expect(page).toContain('anyone who has it can read without an account');
		expect(page).toContain('Turning the link off, or deleting the account, stops it.');
	});
});
