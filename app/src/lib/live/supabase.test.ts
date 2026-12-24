import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectSources, liveAddress } from './address.ts';
import { listenOnSupabase, type Pass, type SocketLike } from './supabase.ts';

const ADDRESS = 'wss://abcdefghijklmnopqrst.supabase.co';

describe('TSK-E4C688 the one address the content policy allows', () => {
	it('is exactly wss://<project>.supabase.co, and only in the published build', () => {
		expect(liveAddress(ADDRESS)).toBe(ADDRESS);
		expect(liveAddress(` ${ADDRESS} `)).toBe(ADDRESS);
		expect(connectSources(true, ADDRESS)).toEqual(['self', ADDRESS]);
		// Not published: never, whatever the setting says.
		expect(connectSources(false, ADDRESS)).toEqual(['self']);
		expect(connectSources(true, undefined)).toEqual(['self']);
		expect(connectSources(true, '')).toEqual(['self']);
	});

	it('refuses anything that is not that shape', () => {
		for (const bad of [
			'ws://abcdefghijklmnopqrst.supabase.co',
			'https://abcdefghijklmnopqrst.supabase.co',
			'wss://abcdefghijklmnopqrst.supabase.co/',
			'wss://abcdefghijklmnopqrst.supabase.co/realtime/v1',
			'wss://abcdefghijklmnopqrst.supabase.co:443',
			'wss://abcdefghijklmnopqrst.supabase.co.evil.example',
			'wss://evil.example/.supabase.co',
			'wss://*.supabase.co',
			'wss://supabase.co',
			'wss://a.b.supabase.co',
			'wss://abc.supabase.co wss://evil.example',
			'wss://ABC.supabase.co;'
		])
			expect(connectSources(true, bad), bad).toEqual(['self']);
	});
});

/** A browser websocket that does what the test says. */
class FakeSocket implements SocketLike {
	onopen: SocketLike['onopen'] = null;
	onmessage: SocketLike['onmessage'] = null;
	onclose: SocketLike['onclose'] = null;
	onerror: SocketLike['onerror'] = null;
	sent: unknown[][] = [];
	closed = false;
	readonly address: string;
	constructor(address: string) {
		this.address = address;
	}
	send(data: string) {
		this.sent.push(JSON.parse(data) as unknown[]);
	}
	close() {
		this.closed = true;
		this.onclose?.({});
	}
	open() {
		this.onopen?.({});
	}
	receive(message: unknown) {
		this.onmessage?.({ data: JSON.stringify(message) });
	}
	/** The service's answer to our join. */
	acceptJoin() {
		const [joinRef, , topic] = this.sent.find((m) => m[3] === 'phx_join')!;
		this.receive([joinRef, joinRef, topic, 'phx_reply', { status: 'ok', response: {} }]);
	}
}

describe('TSK-E4C688 TSK-B3DBC5 the browser client for the live service', () => {
	let sockets: FakeSocket[];
	let passes: (Pass | number)[];
	let asked: { url: string; init: RequestInit | undefined }[];
	let nowMs: number;
	/** How far the server's clock is from the browser's, in the expiry the server wrote. */
	let skewMs: number;
	const pass = (n: number): Pass => ({
		url: ADDRESS,
		topic: 'kairan:topic-' + n,
		pass: `pass-${n}`,
		expiresAt: new Date(nowMs + skewMs + 5 * 60_000).toISOString(),
		lastsMs: 5 * 60_000
	});
	/** How many of the next asks are held until a test answers them, and the answers' doors. */
	let holds = 0;
	let held: ((r: Response) => void)[] = [];
	const fetcher = ((url: string, init?: RequestInit) => {
		asked.push({ url, init });
		if (holds > 0) {
			holds -= 1;
			return new Promise<Response>((resolve) => held.push(resolve));
		}
		const next = passes.shift() ?? 500;
		return Promise.resolve(
			typeof next === 'number'
				? new Response('{}', { status: next })
				: new Response(JSON.stringify(next), { status: 200 })
		);
	}) as unknown as typeof fetch;
	const start = (onNew: () => void) =>
		listenOnSupabase(onNew, {
			socket: (address) => {
				const s = new FakeSocket(address);
				sockets.push(s);
				return s;
			},
			fetcher
		});
	/** Lets the awaited promises settle. */
	const settle = () => vi.advanceTimersByTimeAsync(0);

	beforeEach(() => {
		vi.useFakeTimers();
		sockets = [];
		passes = [];
		asked = [];
		nowMs = Date.now();
		skewMs = 0;
		holds = 0;
		held = [];
	});
	afterEach(() => vi.useRealTimers());

	it('asks for a pass with a POST, joins its one private topic, and tells the page about each signal', async () => {
		passes.push(pass(1));
		const onNew = vi.fn();
		const stop = start(onNew);
		await settle();
		expect(asked).toHaveLength(1);
		expect(asked[0]!.url).toBe('/notices/pass');
		expect(asked[0]!.init).toMatchObject({ method: 'POST', cache: 'no-store' });
		const [s] = sockets;
		expect(s!.address).toBe(`${ADDRESS}/realtime/v1/websocket?apikey=pass-1&vsn=2.0.0`);
		s!.open();
		const join = s!.sent[0]!;
		expect(join[2]).toBe('realtime:kairan:topic-1');
		expect(join[3]).toBe('phx_join');
		expect(join[4]).toMatchObject({ config: { private: true }, access_token: 'pass-1' });
		// Nothing before the service has accepted the join, and the first join reads nothing: the page has its list.
		s!.receive([null, null, 'realtime:kairan:topic-1', 'broadcast', { event: 'new', payload: {} }]);
		s!.acceptJoin();
		expect(onNew).not.toHaveBeenCalled();
		s!.receive([null, null, 'realtime:kairan:topic-1', 'broadcast', { event: 'new', payload: {} }]);
		expect(onNew).toHaveBeenCalledTimes(1);
		// Another topic's signal, and noise, are not ours.
		s!.receive([null, null, 'realtime:kairan:topic-2', 'broadcast', {}]);
		s!.onmessage?.({ data: 'not json' });
		s!.receive({ not: 'an array' });
		expect(onNew).toHaveBeenCalledTimes(1);
		stop();
		expect(s!.closed).toBe(true);
	});

	it('beats a heart, swaps the pass before it ends, and reads the list again after a gap', async () => {
		passes.push(pass(1), pass(2), pass(3));
		const onNew = vi.fn();
		const stop = start(onNew);
		await settle();
		const first = sockets[0]!;
		first.open();
		first.acceptJoin();
		await vi.advanceTimersByTimeAsync(25_000);
		expect(first.sent.some((m) => m[2] === 'phoenix' && m[3] === 'heartbeat')).toBe(true);
		// A minute before five minutes are up, a new pass goes in over the open connection.
		await vi.advanceTimersByTimeAsync(4 * 60_000 - 25_000);
		const swap = first.sent.find((m) => m[3] === 'access_token');
		expect(swap).toBeTruthy();
		expect(swap![2]).toBe('realtime:kairan:topic-1');
		expect(swap![4]).toEqual({ access_token: 'pass-2' });
		// The connection drops: after a wait it asks again and, once joined, reads the list.
		first.close();
		await vi.advanceTimersByTimeAsync(1000);
		expect(sockets).toHaveLength(2);
		const second = sockets[1]!;
		second.open();
		expect(onNew).not.toHaveBeenCalled();
		second.acceptJoin();
		expect(onNew).toHaveBeenCalledTimes(1);
		stop();
	});

	it('waits longer each time, and a refused join asks again', async () => {
		passes.push(500, 500, pass(1), pass(2));
		const stop = start(vi.fn());
		await settle();
		expect(sockets).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(1000);
		expect(asked).toHaveLength(2);
		// The second wait is two seconds, not one.
		await vi.advanceTimersByTimeAsync(1999);
		expect(asked).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(1);
		expect(sockets).toHaveLength(1);
		sockets[0]!.open();
		const [joinRef, , topic] = sockets[0]!.sent[0]!;
		sockets[0]!.receive([joinRef, joinRef, topic, 'phx_reply', { status: 'error', response: {} }]);
		expect(sockets[0]!.closed).toBe(true);
		await vi.advanceTimersByTimeAsync(10_000);
		expect(sockets).toHaveLength(2);
		stop();
	});

	it('ends for good when signed out (401) or when there is no live service (404)', async () => {
		for (const status of [401, 404]) {
			sockets.length = 0;
			asked.length = 0;
			passes.push(status);
			start(vi.fn());
			await settle();
			await vi.advanceTimersByTimeAsync(120_000);
			expect(asked, String(status)).toHaveLength(1);
			expect(sockets).toHaveLength(0);
		}
	});

	it('ends for good when the pass is refused in the middle (signed out meanwhile)', async () => {
		passes.push(pass(1), 401);
		start(vi.fn());
		await settle();
		const s = sockets[0]!;
		s.open();
		s.acceptJoin();
		await vi.advanceTimersByTimeAsync(4 * 60_000);
		expect(s.closed).toBe(true);
		await vi.advanceTimersByTimeAsync(120_000);
		expect(asked).toHaveLength(2);
		expect(sockets).toHaveLength(1);
	});

	it.each([
		['5 minutes fast', -5 * 60_000],
		['2 minutes slow', 2 * 60_000]
	])('renews about every 4 minutes whatever its clock says: %s', async (_name, skew) => {
		skewMs = skew;
		for (let i = 0; i < 6; i += 1) passes.push(pass(i + 1));
		const stop = start(vi.fn());
		await settle();
		const s = sockets[0]!;
		s.open();
		s.acceptJoin();
		await vi.advanceTimersByTimeAsync(12 * 60_000 + 5_000);
		// The first ask, then one about every 4 minutes: three renewals in twelve minutes, not one a second,
		// and the channel is never dropped.
		expect(asked).toHaveLength(4);
		expect(s.sent.filter((m) => m[3] === 'access_token')).toHaveLength(3);
		expect(sockets).toHaveLength(1);
		expect(s.closed).toBe(false);
		stop();
	});

	it('closes the old connection when a renewal fails for now, before it connects again', async () => {
		passes.push(pass(1), 500, pass(2));
		const stop = start(vi.fn());
		await settle();
		const first = sockets[0]!;
		first.open();
		first.acceptJoin();
		await vi.advanceTimersByTimeAsync(4 * 60_000);
		expect(first.closed).toBe(true);
		await vi.advanceTimersByTimeAsync(1000);
		expect(sockets).toHaveLength(2);
		expect(sockets.filter((x) => !x.closed)).toHaveLength(1);
		stop();
	});

	const ok = (n: number) => new Response(JSON.stringify(pass(n)), { status: 200 });

	it('a renewal still out when the connection drops does not touch the new connection (race A)', async () => {
		passes.push(pass(1));
		const stop = start(vi.fn());
		await settle();
		const a = sockets[0]!;
		a.open();
		a.acceptJoin();
		holds = 1;
		await vi.advanceTimersByTimeAsync(4 * 60_000);
		expect(held).toHaveLength(1);
		const renewal = held.shift()!;
		a.close();
		passes.push(pass(2));
		await vi.advanceTimersByTimeAsync(1000);
		const b = sockets[1]!;
		b.open();
		b.acceptJoin();
		renewal(new Response('{}', { status: 500 }));
		await settle();
		expect(b.closed).toBe(false);
		expect(sockets).toHaveLength(2);
		stop();
	});

	it('a stale renewal does not start a second connect while the first waits for its pass (race B)', async () => {
		passes.push(pass(1));
		const stop = start(vi.fn());
		await settle();
		const a = sockets[0]!;
		a.open();
		a.acceptJoin();
		holds = 1;
		await vi.advanceTimersByTimeAsync(4 * 60_000);
		const renewal = held.shift()!;
		a.close();
		holds = 1;
		await vi.advanceTimersByTimeAsync(1000);
		const connect1 = held.shift()!;
		renewal(new Response('{}', { status: 500 }));
		await vi.advanceTimersByTimeAsync(5000);
		connect1(ok(2));
		await settle();
		expect(sockets).toHaveLength(2);
		const b = sockets[1]!;
		b.open();
		b.acceptJoin();
		await vi.advanceTimersByTimeAsync(60_000);
		// One connection, one asking: no second connect came after it.
		expect(sockets).toHaveLength(2);
		expect(sockets.filter((x) => !x.closed)).toHaveLength(1);
		// Stopping closes it, and its heartbeat ends with it.
		stop();
		const beats = () => b.sent.filter((m) => m[3] === 'heartbeat').length;
		const before = beats();
		expect(b.closed).toBe(true);
		await vi.advanceTimersByTimeAsync(120_000);
		expect(beats()).toBe(before);
	});

	it('stop closes every connection ever opened that is still open, and every timer', async () => {
		passes.push(pass(1));
		const stop = start(vi.fn());
		await settle();
		const a = sockets[0]!;
		a.open();
		a.acceptJoin();
		stop();
		expect(a.closed).toBe(true);
		const asks = asked.length;
		await vi.advanceTimersByTimeAsync(10 * 60_000);
		expect(asked).toHaveLength(asks);
		expect(sockets).toHaveLength(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	it.each([
		['absent', undefined],
		['zero', 0],
		['negative', -5],
		['a string', '300000'],
		['NaN', Number.NaN],
		['Infinity', Number.POSITIVE_INFINITY],
		['3e9', 3e9],
		['over 15 minutes', 15 * 60_000 + 1]
	])('refuses a pass whose lastsMs is %s', async (_name, lastsMs) => {
		const bad = { ...pass(1), lastsMs } as unknown;
		passes.push(bad as Pass);
		const stop = start(vi.fn());
		await settle();
		expect(sockets).toHaveLength(0);
		stop();
	});

	it('renews no sooner than 30 seconds, whatever short time the pass says', async () => {
		passes.push({ ...pass(1), lastsMs: 1 }, pass(2));
		const stop = start(vi.fn());
		await settle();
		sockets[0]!.open();
		sockets[0]!.acceptJoin();
		await vi.advanceTimersByTimeAsync(29_000);
		expect(asked).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(2_000);
		expect(asked).toHaveLength(2);
		stop();
	});

	it('never connects to an address other than the one the policy allows', async () => {
		passes.push({ ...pass(1), url: 'wss://evil.example' }, { ...pass(2), topic: 'other:x' });
		const stop = start(vi.fn());
		await settle();
		await vi.advanceTimersByTimeAsync(1000);
		expect(sockets).toHaveLength(0);
		stop();
	});

	it('stops cleanly before it ever connected', async () => {
		passes.push(pass(1));
		const stop = start(vi.fn());
		stop();
		await settle();
		expect(sockets).toHaveLength(0);
	});
});
