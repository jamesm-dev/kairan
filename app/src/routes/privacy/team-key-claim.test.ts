/** TSK-BF6306 the privacy page and the README say no team key is used while no model is offered: pinned. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { offeredModels } from '#lib/server/mediator/scores.ts';

describe('"none has one today" stays true', () => {
	const page = readFileSync('src/routes/privacy/+page.svelte', 'utf8').replace(/\s+/g, ' ');
	const readme = readFileSync('README.md', 'utf8').replace(/\s+/g, ' ');
	it('is on the privacy page and the README exactly while scores.json offers no model', () => {
		const none = offeredModels().length === 0;
		// Whoever records the first passing score must change these sentences in the same piece of work.
		expect(page.includes('none has one today, so none is used')).toBe(none);
		expect(readme.includes('and none is recorded yet')).toBe(none);
	});
});
