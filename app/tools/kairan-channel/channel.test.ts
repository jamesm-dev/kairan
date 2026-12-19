import { describe, expect, it } from 'vitest';
import { runChannel, type Event } from './channel.ts';
import { LinkError, type Batch, type Link } from './link.ts';
import type { Notice } from './quote.ts';

const n = (id: number, over: Partial<Notice> = {}): Notice => ({
	id,
	kind: 'needs_answer',
	title: 'Needs your answer',
	line: `Ben: needs your answer ${id}`,
	by: 'Ben',
	viaKey: null,
	said: { from: 'Ben', words: `words ${id}` },
	deadline: null,
	documentId: 'doc',
	documentTitle: 'Shop rules',
	needsYou: true,
	stillWaits: true,
	unread: true,
	at: null,
	...over
});

/** A Kairan that keeps notices and a marker, and a stream a test can open, signal and break. */
function fake() {
	const stored: Notice[] = [];
	let marker = 0;
	const calls: (number | undefined)[] = [];
	type Stream = { signal: () => void; end: (error?: unknown) => void };
	const streams: Stream[] = [];
	const opening: (() => void)[] = [];
	let failing: unknown[] = [];
	const link: Link = {
		updates(after) {
			calls.push(after);
			if (after !== undefined) marker = Math.max(marker, after);
			const notices = stored.filter((x) => x.id > marker).slice(0, 50);
			return Promise.resolve({ marker, notices, more: false } satisfies Batch);
		},
		watch({ onOpen, onSignal }, signal) {
			const next = failing.shift();
			if (next) return Promise.reject(next instanceof Error ? next : new Error('failed'));
			return new Promise<void>((resolve, reject) => {
				const stream: Stream = {
					signal: onSignal,
					end: (error) =>
						error ? reject(error instanceof Error ? error : new Error('failed')) : resolve()
				};
				streams.push(stream);
				signal.addEventListener('abort', () => resolve());
				onOpen();
				for (const fn of opening.splice(0)) fn();
			});
		}
	};
	return {
		link,
		stored,
		calls,
		streams,
		marker: () => marker,
		failNext: (...errors: unknown[]) => (failing = errors),
		whenOpened: (fn: () => void) => opening.push(fn)
	};
}

const until = async (what: () => boolean, ms = 2000) => {
	const stop = Date.now() + ms;
	while (!what()) {
		if (Date.now() > stop) throw new Error('did not happen');
		await new Promise((r) => setTimeout(r, 5));
	}
};

function start(kairan: ReturnType<typeof fake>, over: { emit?: (e: Event) => Promise<void> } = {}) {
	const stop = new AbortController();
	const events: Event[] = [];
	const said: string[] = [];
	const done = runChannel({
		link: kairan.link,
		emit: over.emit ?? ((e) => Promise.resolve(void events.push(e))),
		signal: stop.signal,
		say: (line) => said.push(line),
		sleep: () => new Promise((r) => setTimeout(r, 2)),
		firstWait: 1,
		maxWait: 4
	});
	return { stop, events, said, done, end: async () => (stop.abort(), done) };
}
const ids = (events: Event[]) => events.map((e) => e.meta['notice']);

describe('TSK-BAE3A1 the channel loop, against a fake Kairan', () => {
	it('catches up from the marker once the stream is open, then sends each new notice once, in order', async () => {
		const k = fake();
		k.stored.push(n(1), n(2));
		const run = start(k);
		await until(() => run.events.length === 2);
		expect(ids(run.events)).toEqual(['1', '2']);
		// A new notice and its signal.
		k.stored.push(n(3));
		k.streams[0]!.signal();
		await until(() => run.events.length === 3);
		// A signal with nothing new says nothing; the same notice is never sent again.
		k.streams[0]!.signal();
		k.streams[0]!.signal();
		await new Promise((r) => setTimeout(r, 50));
		expect(ids(run.events)).toEqual(['1', '2', '3']);
		// Acknowledged on the next call: the marker follows what was sent.
		await until(() => k.marker() === 3);
		await run.end();
	});

	it('acknowledges a notice only after its event was sent: a failed send leaves it for the next try', async () => {
		const k = fake();
		k.stored.push(n(1));
		let fail = true;
		const sent: Event[] = [];
		const run = start(k, {
			emit: (e) => {
				if (fail) {
					fail = false;
					return Promise.reject(new Error('broken pipe'));
				}
				sent.push(e);
				return Promise.resolve();
			}
		});
		await until(() => k.calls.length >= 1);
		expect(k.marker()).toBe(0);
		await new Promise((r) => setTimeout(r, 20));
		expect(sent).toEqual([]);
		// The next signal tries again, and nothing was lost.
		k.streams[0]!.signal();
		await until(() => sent.length === 1);
		expect(ids(sent)).toEqual(['1']);
		await until(() => k.marker() === 1);
		await run.end();
	});

	it('reconnects with backoff after a broken stream and catches up on what came while it was down', async () => {
		const k = fake();
		const run = start(k);
		await until(() => k.streams.length === 1);
		k.stored.push(n(1));
		k.failNext(new LinkError('Could not reach Kairan.'), new LinkError('Could not reach Kairan.'));
		k.streams[0]!.end(new LinkError('The stream to Kairan broke.'));
		await until(() => k.streams.length === 2);
		await until(() => run.events.length === 1);
		k.stored.push(n(2));
		k.streams[1]!.signal();
		await until(() => run.events.length === 2);
		// Each notice once in the run, however many streams there were.
		expect(ids(run.events)).toEqual(['1', '2']);
		expect(run.said.join('\n')).toMatch(/Trying again in/);
		await run.end();
	});

	it('does not say a notice the person has already read', async () => {
		const k = fake();
		k.stored.push(n(1, { unread: false, needsYou: false, stillWaits: false }), n(2));
		const run = start(k);
		await until(() => run.events.length === 1);
		expect(ids(run.events)).toEqual(['2']);
		await until(() => k.marker() === 2);
		await run.end();
	});

	it('still says a read notice that needs the person and still waits, but not one that no longer waits', async () => {
		const k = fake();
		k.stored.push(
			n(1, { unread: false, needsYou: true, stillWaits: true }),
			n(2, { unread: false, needsYou: true, stillWaits: false }),
			n(3, { unread: false, needsYou: false, stillWaits: false })
		);
		const run = start(k);
		await until(() => k.marker() === 3);
		expect(ids(run.events)).toEqual(['1']);
		await run.end();
	});

	it('waits as long as Kairan asks when it says 429 with Retry-After', async () => {
		const k = fake();
		k.failNext(new LinkError('slow down', 429, 3));
		const waits: number[] = [];
		const stop = new AbortController();
		const said: string[] = [];
		const done = runChannel({
			link: k.link,
			emit: () => Promise.resolve(),
			signal: stop.signal,
			say: (l) => said.push(l),
			sleep: (ms) => {
				waits.push(ms);
				return new Promise((r) => setTimeout(r, 2));
			},
			firstWait: 1,
			maxWait: 4
		});
		await until(() => k.streams.length === 1);
		stop.abort();
		await done;
		expect(waits[0]).toBe(3000);
	});

	it('starts again with a new stream when one ends, without repeating anything', async () => {
		const k = fake();
		k.stored.push(n(1));
		const run = start(k);
		await until(() => run.events.length === 1);
		k.streams[0]!.end();
		await until(() => k.streams.length === 2);
		await new Promise((r) => setTimeout(r, 30));
		expect(ids(run.events)).toEqual(['1']);
		await run.end();
	});

	it('stops listening, and says so without any key, when Kairan does not accept the key', async () => {
		const k = fake();
		k.failNext(new LinkError('Kairan did not accept the key: it may have been switched off.', 401));
		const run = start(k);
		await run.done;
		expect(run.said.join('\n')).toMatch(/did not accept the key/);
		expect(run.events).toEqual([]);
	});

	it('falls back to reading the list when Kairan cannot hold a stream (405)', async () => {
		const k = fake();
		k.stored.push(n(1));
		k.failNext(new LinkError('cannot hold a stream', 405));
		const run = start(k);
		await until(() => run.events.length === 1);
		expect(ids(run.events)).toEqual(['1']);
		await run.end();
	});
});
