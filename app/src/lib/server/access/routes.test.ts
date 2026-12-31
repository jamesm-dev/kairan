import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * TSK-7D274A The access check is the only way to a document's text. documents/read.ts reads without
 * asking who is looking, and the tables are for the server's own code: a page, a route or a component
 * that imports either could show something to the wrong person.
 */
// This file is app/src/lib/server/access/: the app is four folders up.
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SOURCE = /\.(ts|svelte)$/;

function filesUnder(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		return entry.isDirectory() ? filesUnder(path) : SOURCE.test(entry.name) ? [path] : [];
	});
}

type Import = { what: string; from: string; typeOnly: boolean };

function importsOf(source: string): Import[] {
	const found: Import[] = [];
	for (const m of source.matchAll(
		/\b(?:import|export)\s+(type\s+)?([^;'"]*?)\s*from\s*['"]([^'"]+)['"]/g
	)) {
		const [, , what = '', from = ''] = m;
		const named = /^\{([\s\S]*)\}$/.exec(what.trim());
		// `import { type A, type B }` brings in no value either.
		const allTyped =
			!!named &&
			(named[1] ?? '')
				.split(',')
				.map((part) => part.trim())
				.filter(Boolean)
				.every((part) => part.startsWith('type '));
		found.push({ what: what.trim(), from, typeOnly: !!m[1] || allTyped });
	}
	// `import './x'` and `import('./x')` bring in the module itself.
	for (const m of source.matchAll(/\bimport\s*\(?\s*['"]([^'"]+)['"]/g))
		found.push({ what: '(whole module)', from: m[1] ?? '', typeOnly: false });
	return found;
}

describe('TSK-7D274A pages and components never reach around the access check', () => {
	const files = [...filesUnder(join(ROOT, 'src/routes')), ...filesUnder(join(ROOT, 'src/lib/ui'))];

	it('looks at real files', () => {
		expect(files.length).toBeGreaterThan(10);
		expect(files.some((f) => f.endsWith('Reach.svelte'))).toBe(true);
	});

	it('imports no value from documents/read.ts and nothing from db/schema.ts or drizzle-orm', () => {
		const offences: string[] = [];
		for (const file of files) {
			for (const found of importsOf(readFileSync(file, 'utf8'))) {
				const reader =
					/(^|\/)documents\/read(\.ts)?$/.test(found.from) || found.from === './read.ts';
				const tables = /(^|\/)db\/schema(\.ts)?$/.test(found.from);
				// A route that can build a query can read around the access check.
				const queries = found.from === 'drizzle-orm' || found.from.startsWith('drizzle-orm/');
				if ((reader && !found.typeOnly) || tables || queries)
					offences.push(`${file.slice(ROOT.length)}: ${found.what} from ${found.from}`);
			}
		}
		expect(offences).toEqual([]);
	});

	it('sees a value import when there is one (the check can fail)', () => {
		const sample = `import { readDocument, type DocumentView } from '#lib/server/documents/read.ts';
import type { DocumentListing } from '#lib/server/documents/read.ts';
import { type DocumentView } from '#lib/server/documents/read.ts';
import { document } from '#lib/server/db/schema.ts';
import { eq } from 'drizzle-orm';
import { pgTable } from 'drizzle-orm/pg-core';`;
		expect(importsOf(sample).map((i) => [i.from, i.typeOnly])).toEqual([
			['#lib/server/documents/read.ts', false],
			['#lib/server/documents/read.ts', true],
			['#lib/server/documents/read.ts', true],
			['#lib/server/db/schema.ts', false],
			['drizzle-orm', false],
			['drizzle-orm/pg-core', false]
		]);
	});
});

/**
 * TSK-9D2A4C The agent endpoint is a way into documents like a page is, and holds to the same rule: what it
 * serves comes through the access check and the service functions the pages call, never from the tables or
 * from a query of its own. Its tests are outside the check: they set up and read the tables on purpose.
 */
describe('TSK-9D2A4C the agent endpoint never reaches around the access check', () => {
	const files = filesUnder(join(ROOT, 'src/lib/server/mcp')).filter(
		(f) => !/\.(test|fixture)\.ts$/.test(f)
	);

	it('looks at real files', () => {
		expect(files.length).toBeGreaterThan(5);
		expect(files.some((f) => f.endsWith('respond.ts'))).toBe(true);
	});

	it('imports no value from documents/read.ts and nothing from db/schema.ts or drizzle-orm', () => {
		const offences: string[] = [];
		for (const file of files) {
			for (const found of importsOf(readFileSync(file, 'utf8'))) {
				const reader =
					/(^|\/)documents\/read(\.ts)?$/.test(found.from) || found.from === './read.ts';
				const tables = /(^|\/)db\/schema(\.ts)?$/.test(found.from);
				const queries = found.from === 'drizzle-orm' || found.from.startsWith('drizzle-orm/');
				if ((reader && !found.typeOnly) || tables || queries)
					offences.push(`${file.slice(ROOT.length)}: ${found.what} from ${found.from}`);
			}
		}
		expect(offences).toEqual([]);
	});

	it('logs no key, no argument and no document text', () => {
		// Every console call there is names a fixed sentence and the database's own answer (loggable), nothing more.
		const calls: string[] = [];
		for (const file of files) {
			for (const m of readFileSync(file, 'utf8').matchAll(/console\.\w+\(([^;]*)\);/g))
				calls.push(`${file.slice(ROOT.length)}: ${m[1]}`);
		}
		for (const line of calls) expect(line).toMatch(/'mcp: [^']+', loggable\(error\)/);
	});
});
