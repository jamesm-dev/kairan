import { boolean, jsonb, pgSchema, PgDialect, text } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { publish } from './signals.ts';
import {
	flushLive,
	liveSettings,
	registerLiveSink,
	topicFor,
	withLiveSignals
} from './supabase.ts';

const KEY = 'a test secret that is long enough to lock with';
const WSS = 'wss://abcdefghijklmnopqrst.supabase.co';
const settings = { key: KEY, wss: WSS };

describe('TSK-B3DBC5 which settings switch the published live signal on', () => {
	it('needs the published site and both settings, well formed', () => {
		const both = { LIVE_SIGNING_KEY: KEY, LIVE_WSS_URL: WSS };
		expect(liveSettings(both, true)).toEqual({ key: KEY, wss: WSS });
		expect(liveSettings(both, false)).toBeNull();
		expect(liveSettings({ LIVE_SIGNING_KEY: KEY }, true)).toBeNull();
		expect(liveSettings({ LIVE_WSS_URL: WSS }, true)).toBeNull();
		expect(liveSettings({ LIVE_SIGNING_KEY: 'short', LIVE_WSS_URL: WSS }, true)).toBeNull();
		expect(
			liveSettings({ LIVE_SIGNING_KEY: KEY, LIVE_WSS_URL: 'wss://evil.example' }, true)
		).toBeNull();
		expect(liveSettings({}, true)).toBeNull();
	});

	it('names each person a different channel that does not show their id, and another key another channel', () => {
		const ana = topicFor('11111111-1111-4111-8111-111111111111', KEY);
		expect(ana).toMatch(/^kairan:[0-9a-f]{64}$/);
		expect(ana).toBe(topicFor('11111111-1111-4111-8111-111111111111', KEY));
		expect(ana).not.toContain('1111-');
		expect(topicFor('22222222-2222-4222-8222-222222222222', KEY)).not.toBe(ana);
		expect(topicFor('11111111-1111-4111-8111-111111111111', KEY + 'x')).not.toBe(ana);
	});
});

/** Where the stand-in for Supabase's realtime.send writes what it was sent. */
const sentTable = pgSchema('realtime').table('sent', {
	payload: jsonb('payload'),
	event: text('event'),
	topic: text('topic').notNull(),
	private: boolean('private')
});

const later = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('TSK-B3DBC5 the sink: one realtime.send per person, after the commit', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
		// A stand-in for Supabase's realtime schema: the same argument names the docs show. Its real
		// signature is not in the sources read; the spike checks it.
		await db().execute(sql`create schema realtime`);
		await db().execute(
			sql`create table realtime.sent (payload jsonb, event text, topic text, private boolean)`
		);
		await db()
			.execute(sql`create function realtime.send(payload jsonb, event text, topic text, private boolean default true)
			returns void language sql as $$ insert into realtime.sent values (payload, event, topic, private) $$`);
	});
	afterAll(() => opened.close());
	const stops: (() => void)[] = [];
	afterEach(() => {
		for (const stop of stops.splice(0)) stop();
		vi.restoreAllMocks();
	});
	const sent = () => db().select().from(sentTable).orderBy(sentTable.topic);

	it('sends each person their own private, empty signal on their own channel', async () => {
		await db().execute(sql`delete from realtime.sent`);
		stops.push(registerLiveSink({ db: db(), settings }));
		publish(['ana', 'ben', 'ana']);
		await later();
		await flushLive();
		const rows = await sent();
		expect(rows.map((r) => r.topic).sort()).toEqual(
			[topicFor('ana', KEY), topicFor('ben', KEY)].sort()
		);
		for (const row of rows) {
			// No text at all: the payload is an empty object, the event is the plain word "new".
			expect(row.payload).toEqual({});
			expect(row.event).toBe('new');
			expect(row.private).toBe(true);
		}
	});

	it('sends the person only their own channel, and never an id, in what it asks the database', async () => {
		const queries: { sql: string; params: unknown[] }[] = [];
		const dialect = new PgDialect();
		const fake = {
			execute: (query: Parameters<typeof dialect.sqlToQuery>[0]) => {
				queries.push(dialect.sqlToQuery(query));
				return Promise.resolve();
			}
		} as unknown as Db;
		stops.push(registerLiveSink({ db: fake, settings }));
		publish(['ana-id']);
		await later();
		await flushLive();
		expect(queries).toHaveLength(1);
		expect(queries[0]!.params).toEqual([topicFor('ana-id', KEY)]);
		expect(queries[0]!.sql).toContain('realtime.send');
		expect(queries[0]!.sql).toContain("'{}'::jsonb");
		expect(JSON.stringify(queries)).not.toContain('ana-id');
	});

	it('swallows a failure and logs it without the channel or the person', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		const failing = {
			execute: () =>
				Promise.reject(
					Object.assign(new Error(`could not send to ${topicFor('ana-id', KEY)} for ana-id`), {
						code: '42P01'
					})
				)
		} as unknown as Db;
		stops.push(registerLiveSink({ db: failing, settings }));
		publish(['ana-id', 'ben-id']);
		await later();
		await flushLive();
		expect(log).toHaveBeenCalledTimes(2);
		const said = JSON.stringify(log.mock.calls);
		expect(said).toContain('42P01');
		expect(said).not.toContain(topicFor('ana-id', KEY));
		expect(said).not.toContain('ana-id');
		expect(said).not.toContain('ben-id');
	});

	it('swallows a database that cannot be reached', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		stops.push(
			registerLiveSink({ db: () => Promise.reject(new Error('down for ana-id')), settings })
		);
		publish(['ana-id']);
		await later();
		await flushLive();
		expect(log).toHaveBeenCalledOnce();
		expect(JSON.stringify(log.mock.calls)).not.toContain('ana-id');
	});

	it('stops when told to', async () => {
		await db().execute(sql`delete from realtime.sent`);
		registerLiveSink({ db: db(), settings })();
		publish(['ana']);
		await later();
		expect(await sent()).toHaveLength(0);
	});

	it('flushing waits for a signal in flight, but never longer than it is told', async () => {
		let release!: () => void;
		let reached!: () => void;
		const sending = new Promise<void>((r) => (reached = r));
		const slow = {
			execute: () => {
				reached();
				return new Promise<void>((resolve) => (release = resolve));
			}
		} as unknown as Db;
		stops.push(registerLiveSink({ db: slow, settings }));
		publish(['ana']);
		await sending;
		const started = Date.now();
		await flushLive(50);
		expect(Date.now() - started).toBeGreaterThanOrEqual(40);
		release();
		await flushLive();
	});

	it('for a function: signals go out on its connection, and closing waits for them', async () => {
		await db().execute(sql`delete from realtime.sent`);
		let closed = false;
		const wrapped = withLiveSignals(
			{
				db: db(),
				close: () => {
					closed = true;
					return Promise.resolve();
				}
			},
			{ LIVE_SIGNING_KEY: KEY, LIVE_WSS_URL: WSS }
		);
		publish(['ana']);
		await later();
		await wrapped.close();
		expect(closed).toBe(true);
		expect(await sent()).toHaveLength(1);
		// After closing it is off.
		publish(['ben']);
		await later();
		expect(await sent()).toHaveLength(1);
	});

	it('for a function without the settings: the very same connection, nothing registered', () => {
		const own: Opened = { db: db(), close: () => Promise.resolve() };
		expect(withLiveSignals(own, {})).toBe(own);
		expect(withLiveSignals(own, { LIVE_SIGNING_KEY: KEY })).toBe(own);
	});
});
