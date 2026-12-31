import { describe, expect, it } from 'vitest';
import { IMPORT_MAX_BYTES } from './import.ts';
import { FORM_ROOM, formUpTo } from './form-limit.ts';

/** The limit the documents route applies. */
const MAX = IMPORT_MAX_BYTES + FORM_ROOM;
const CHUNK = 64 * 1024;

/** A body of `total` bytes that counts how many bytes were pulled from it. */
function endless(total: number) {
	const seen = { pulled: 0, cancelled: false };
	const body = new ReadableStream<Uint8Array>(
		{
			pull(controller) {
				const left = total - seen.pulled;
				if (left <= 0) return controller.close();
				const size = Math.min(CHUNK, left);
				seen.pulled += size;
				controller.enqueue(new Uint8Array(size).fill(97));
			},
			cancel() {
				seen.cancelled = true;
			}
		},
		{ highWaterMark: 0 }
	);
	return { body, seen };
}

function post(body: ReadableStream<Uint8Array> | FormData, headers: Record<string, string> = {}) {
	return new Request('http://localhost/documents', {
		method: 'POST',
		body,
		headers,
		// @ts-expect-error Node needs this to send a stream
		duplex: 'half'
	});
}

describe('TSK-7C6B81: formUpTo reads a form within bounded memory', () => {
	it('refuses a declared size over the limit without reading the body', async () => {
		const { body, seen } = endless(50 * 1024 * 1024);
		const request = post(body, { 'content-length': String(MAX + 1) });
		expect(await formUpTo(request, MAX)).toBe('too-big');
		expect(seen.pulled).toBe(0);
	});

	it('stops a body with no length at the limit plus one chunk', async () => {
		const { body, seen } = endless(50 * 1024 * 1024);
		const request = post(body, { 'content-type': 'multipart/form-data; boundary=x' });
		expect(request.headers.get('content-length')).toBeNull();
		expect(await formUpTo(request, MAX)).toBe('too-big');
		expect(seen.pulled).toBeLessThanOrEqual(MAX + CHUNK);
		expect(seen.cancelled).toBe(true);
	});

	it('stops a body that sends more than its smaller declared length', async () => {
		const { body, seen } = endless(50 * 1024 * 1024);
		const request = post(body, { 'content-length': '1000' });
		expect(await formUpTo(request, MAX)).toBe('too-big');
		expect(seen.pulled).toBeLessThanOrEqual(MAX + CHUNK);
	});

	it('reads an ordinary form, and answers null for something that is not one', async () => {
		const form = new FormData();
		form.set('from', 'docx');
		form.set('file', new File(['hello'], 'a.md', { type: 'text/markdown' }));
		const read = await formUpTo(post(form), MAX);
		expect(read).toBeInstanceOf(FormData);
		expect((read as FormData).get('from')).toBe('docx');
		const plain = new Request('http://localhost/documents', {
			method: 'POST',
			body: 'not a form',
			headers: { 'content-type': 'text/plain' }
		});
		expect(await formUpTo(plain, MAX)).toBeNull();
		expect(
			await formUpTo(new Request('http://localhost/documents', { method: 'POST' }), MAX)
		).toBeNull();
	});
});
