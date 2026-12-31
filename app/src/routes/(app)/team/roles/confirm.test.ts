import { describe, expect, it } from 'vitest';
import { needsConfirmation, roleNamed } from './confirm.ts';

describe('TSK-78C2C6 B4 the built-in role confirmation', () => {
	const id = '0a1b2c3d-0000-4000-8000-00000000abcd';
	const roles = [{ id, builtIn: true, permissions: ['doc:read'] }];

	it('finds a role by an id typed in capitals', () => {
		expect(roleNamed(roles, id.toUpperCase())).toBe(roles[0]);
		expect(roleNamed(roles, id)).toBe(roles[0]);
		expect(roleNamed(roles, 'other')).toBeUndefined();
	});

	it('asks for the tick when a built-in role gains a permission, however its id is typed', () => {
		for (const typed of [id, id.toUpperCase()])
			expect(needsConfirmation(roleNamed(roles, typed), ['doc:read', 'doc:edit'])).toBe(true);
		expect(needsConfirmation(roleNamed(roles, id.toUpperCase()), ['doc:read'])).toBe(false);
		expect(needsConfirmation(undefined, ['doc:edit'])).toBe(false);
		expect(needsConfirmation({ builtIn: false, permissions: [] }, ['doc:edit'])).toBe(false);
	});
});
