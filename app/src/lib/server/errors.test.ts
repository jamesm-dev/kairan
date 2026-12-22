import { DrizzleQueryError } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { collided, COLLIDED, loggable, shownFor } from './errors.ts';

const withCode = (code: string) => Object.assign(new Error('from the database'), { code });

describe('two changes that met', () => {
	it('is a deadlock or a serialization failure, as the driver gives it or wrapped by the failed query', () => {
		for (const code of ['40P01', '40001']) {
			expect(collided(withCode(code))).toBe(true);
			expect(collided(new DrizzleQueryError('select 1', [], withCode(code)))).toBe(true);
		}
		for (const other of [
			withCode('23505'),
			withCode('23503'),
			new Error('plain'),
			'text',
			null,
			undefined
		])
			expect(collided(other)).toBe(false);
	});

	it('tells the person what happened, and anything else stays the usual words', () => {
		expect(shownFor(withCode('40P01'))).toBe(COLLIDED);
		expect(COLLIDED).toContain('try again');
		expect(shownFor(new Error('something else'))).toBe(
			'Something went wrong on our side. Please try again in a moment.'
		);
		// Never the error itself: what someone wrote can be in a failed query's message.
		expect(
			shownFor(new DrizzleQueryError('insert … words someone wrote', [], withCode('40P01')))
		).not.toContain('words someone wrote');
		expect(
			loggable(new DrizzleQueryError('insert … words someone wrote', [], withCode('40P01')))
		).not.toContain('words someone wrote');
	});
});
