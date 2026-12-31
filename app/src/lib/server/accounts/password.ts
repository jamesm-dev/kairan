import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback) as (
	password: string,
	salt: Buffer,
	keylen: number,
	options: { N: number; r: number; p: number; maxmem: number }
) => Promise<Buffer>;

const LOG_N = 15;
const R = 8;
const P = 3;
const KEY_LENGTH = 64;
const MAX_MEMORY = 64 * 1024 * 1024;

/** `scrypt$<logN>$<r>$<p>$<salt b64>$<hash b64>`: the parameters travel with the hash, so they can change. */
export async function hashPassword(password: string): Promise<string> {
	const salt = randomBytes(16);
	const key = await scrypt(password, salt, KEY_LENGTH, {
		N: 2 ** LOG_N,
		r: R,
		p: P,
		maxmem: MAX_MEMORY
	});
	return ['scrypt', LOG_N, R, P, salt.toString('base64'), key.toString('base64')].join('$');
}

/** False for a wrong password and for a stored value it cannot read: it never throws. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
	try {
		const [scheme, logN, r, p, salt, hash] = stored.split('$');
		if (scheme !== 'scrypt' || !salt || !hash) return false;
		const expected = Buffer.from(hash, 'base64');
		const key = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, {
			N: 2 ** Number(logN),
			r: Number(r),
			p: Number(p),
			maxmem: MAX_MEMORY
		});
		return key.length === expected.length && timingSafeEqual(key, expected);
	} catch {
		return false;
	}
}

/**
 * A hash of a throwaway password, made once with hashPassword. It is not a secret and guards nothing:
 * it only gives an unknown email the same scrypt work as a known one. Hard-coded so that the first
 * unknown email in a process does not pay for making it, which would show in the timing.
 */
export const DUMMY_HASH =
	'scrypt$15$8$3$n4KHMh4+l2X9oZ4l0/NxdA==$cs3xAvD+Jg45LNOLwxjze+4nvlZJ2FMizZe44RrXCNrHwYp6YWH4ZrwhyXC5+2DuAGJ6ZLUKi4GgMSu2dr6BSg==';

/** Spent on an unknown email, so that the time taken does not reveal which emails have accounts. */
export function verifyAgainstDummy(password: string): Promise<boolean> {
	return verifyPassword(password, DUMMY_HASH);
}
