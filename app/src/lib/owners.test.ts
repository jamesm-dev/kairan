import { describe, expect, it } from 'vitest';
import {
	effectiveOwner,
	mayDecideForOwner,
	mayOverride,
	maySetOwner,
	maySettleTie,
	mustWaitForOwner
} from './owners.ts';

const TEAM = 'team-owner';
const MAKER = 'creator';
const OWNER = 'doc-owner';
const standing = (accountId: string, canRead = true) => ({
	accountId,
	creatorId: MAKER,
	teamOwnerId: TEAM,
	canRead
});
const signed = { ownerAccountId: OWNER, signOff: true };

describe('document owners (ADR-0037)', () => {
	it('only the creator and the team owner set the owner', () => {
		expect(maySetOwner(standing(MAKER))).toBe(true);
		expect(maySetOwner(standing(TEAM))).toBe(true);
		expect(maySetOwner(standing(OWNER))).toBe(false);
		expect(maySetOwner(standing('anyone'))).toBe(false);
		expect(maySetOwner({ accountId: 'a', creatorId: null, teamOwnerId: TEAM, canRead: true })).toBe(
			false
		);
		// The creator's power lasts only while they can read the document; the team owner's does not depend on it.
		expect(maySetOwner(standing(MAKER, false))).toBe(false);
		expect(maySetOwner(standing(TEAM, false))).toBe(true);
	});

	it('the owner named decides while they can read, else the team owner stands in', () => {
		expect(effectiveOwner(signed, true, TEAM)).toEqual({ accountId: OWNER, standingIn: false });
		expect(effectiveOwner(signed, false, TEAM)).toEqual({ accountId: TEAM, standingIn: true });
		expect(effectiveOwner({ ownerAccountId: null, signOff: false }, true, TEAM)).toBeNull();
	});

	it('a change waits for the owner unless sign-off is off, nobody is named, or the owner made it', () => {
		expect(mustWaitForOwner(signed, 'writer')).toBe(true);
		// The team owner's direct edit waits too (rule 3).
		expect(mustWaitForOwner(signed, TEAM)).toBe(true);
		expect(mustWaitForOwner(signed, OWNER)).toBe(false);
		expect(mustWaitForOwner({ ...signed, signOff: false }, 'writer')).toBe(false);
		expect(mustWaitForOwner({ ownerAccountId: null, signOff: false }, 'writer')).toBe(false);
	});

	it('only the effective owner decides what waits', () => {
		const owner = effectiveOwner(signed, true, TEAM);
		expect(mayDecideForOwner(owner, OWNER)).toBe(true);
		expect(mayDecideForOwner(owner, TEAM)).toBe(false);
		expect(mayDecideForOwner(effectiveOwner(signed, false, TEAM), TEAM)).toBe(true);
		expect(mayDecideForOwner(null, TEAM)).toBe(false);
	});

	it('the owner, the team owner and a doc:override holder may override; nobody else', () => {
		const effective = effectiveOwner(signed, true, TEAM);
		const may = (accountId: string, holdsOverride = false) =>
			mayOverride({ accountId, teamOwnerId: TEAM, effective, holdsOverride });
		expect(may(OWNER)).toBe(true);
		expect(may(TEAM)).toBe(true);
		expect(may('holder', true)).toBe(true);
		expect(may('author')).toBe(false);
		expect(may(MAKER)).toBe(false);
	});

	it('the creator settles a tie only where there is no owner', () => {
		const none = { ownerAccountId: null, signOff: false };
		expect(maySettleTie(standing(MAKER), null, none)).toBe(true);
		expect(maySettleTie(standing(MAKER), effectiveOwner(signed, true, TEAM), signed)).toBe(false);
		expect(maySettleTie(standing(OWNER), effectiveOwner(signed, true, TEAM), signed)).toBe(true);
		expect(maySettleTie(standing(TEAM), effectiveOwner(signed, true, TEAM), signed)).toBe(true);
		expect(maySettleTie(standing('anyone'), null, none)).toBe(false);
		expect(maySettleTie(standing(MAKER, false), null, none)).toBe(false);
	});
});
