/**
 * TSK-AC9BE6, ADR-0043: the Resend mailer against a stand-in server on this computer. Nothing leaves it.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { notice, reminderSent } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { setRounds } from '#lib/server/rounds/index.ts';
import { shops, T0, TEXT } from '#lib/server/rounds/shop.fixture.ts';
import { MailRefused, type Mail } from './mailer.ts';
import { resendMailer } from './resend.ts';
import { emailSweep } from './sweep.ts';

const MIN = 60_000;
const ADDRESS = 'someone.private@people.example';
const mail: Mail = {
	to: ADDRESS,
	subject: 'Something needs you',
	text: 'Plain words',
	html: '<p>Plain words</p>',
	link: 'https://k.example/x',
	key: 'kairan-one'
};

type Seen = { method?: string; url?: string; headers: IncomingMessage['headers']; body: string };
type Answer = { status: number; body?: unknown; hang?: boolean };

describe('Resend mailer', () => {
	let server: Server;
	let url: string;
	let seen: Seen[];
	let answer: Answer;

	beforeEach(async () => {
		seen = [];
		answer = { status: 200, body: { id: 'an-id' } };
		server = createServer((req, res) => {
			let body = '';
			req.on('data', (c) => (body += c));
			req.on('end', () => {
				seen.push({ method: req.method, url: req.url, headers: req.headers, body });
				if (answer.hang) return;
				// Closed after each answer, or a busy run loses calls to a connection that is gone.
				res.writeHead(answer.status, { 'content-type': 'application/json', connection: 'close' });
				res.end(JSON.stringify(answer.body ?? {}));
			});
		});
		await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
		url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/emails`;
	});
	afterEach(async () => {
		vi.restoreAllMocks();
		server.closeAllConnections();
		await new Promise((done) => server.close(done));
	});

	const mailer = (timeoutMs?: number) =>
		resendMailer({ apiKey: 'test-key', from: 'Kairan <hello@mail.example>', url, timeoutMs });

	it('sends one email as one request, with the headers Resend needs', async () => {
		const m = mailer();
		expect(m.name).toBe('resend');
		await m.send(mail, new Date());
		expect(seen).toHaveLength(1);
		const [r] = seen;
		expect(r!.method).toBe('POST');
		expect(r!.url).toBe('/emails');
		expect(r!.headers.authorization).toBe('Bearer test-key');
		expect(r!.headers['content-type']).toBe('application/json');
		expect(r!.headers['user-agent']).toBe('kairan');
		expect(r!.headers['idempotency-key']).toBe('kairan-one');
		expect(JSON.parse(r!.body)).toEqual({
			from: 'Kairan <hello@mail.example>',
			to: [ADDRESS],
			subject: 'Something needs you',
			html: '<p>Plain words</p>',
			text: 'Plain words'
		});
	});

	it('a 2xx without an id is not trusted', async () => {
		answer = { status: 200, body: {} };
		await expect(mailer().send(mail, new Date())).rejects.toThrow(MailRefused);
	});

	it.each([
		[401, 'missing_api_key'],
		[403, 'validation_error'],
		[429, 'rate_limit_exceeded'],
		[429, 'daily_quota_exceeded'],
		[500, 'internal_server_error']
	])('%i %s stops the run, without a word of the address in the log', async (status, name) => {
		answer = { status, body: { name, message: `Cannot send to ${ADDRESS}`, statusCode: status } };
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const failure = await mailer()
			.send(mail, new Date())
			.catch((e: unknown) => e);
		expect(failure).toBeInstanceOf(MailRefused);
		expect(logged).toHaveBeenCalledWith(`Email stopped: status ${status}, ${name}.`);
		for (const line of logged.mock.calls.flat()) {
			expect(String(line)).not.toContain('someone.private');
			expect(String(line)).not.toContain('test-key');
		}
		expect((failure as Error).message).not.toContain('someone.private');
	});

	it('a timeout stops the run', async () => {
		answer = { status: 200, hang: true };
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await expect(mailer(50).send(mail, new Date())).rejects.toThrow(MailRefused);
	});

	it('a connection that cannot be made stops the run', async () => {
		const m = resendMailer({ apiKey: 'test-key', from: 'a@b.example', url: 'http://127.0.0.1:1/' });
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await expect(m.send(mail, new Date())).rejects.toThrow(MailRefused);
	});

	it('a 422 is about one email: a plain failure, not a stopped run', async () => {
		answer = { status: 422, body: { name: 'validation_error', message: ADDRESS } };
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const failure = await mailer()
			.send(mail, new Date())
			.catch((e: unknown) => e);
		expect(failure).toBeInstanceOf(Error);
		expect(failure).not.toBeInstanceOf(MailRefused);
		expect(String(logged.mock.calls.flat().join(' '))).not.toContain('someone.private');
	});

	describe('through the sweep', () => {
		let opened: Opened;
		const db = (): Db => opened.db;
		beforeEach(async () => {
			opened = await openLocal('memory://');
		});
		afterEach(() => opened.close());
		const { shop, submit } = shops(db);

		const asked = async () => {
			const s = await shop(['Editor', 'Approver', 'Viewer']);
			await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
			const at = new Date();
			await submit(
				s,
				s.people[0]!,
				TEXT.replace('Count the till', 'Count the safe'),
				'A reason',
				at
			);
			return new Date(at.getTime() + 16 * MIN);
		};

		it.each([
			[401, 'invalid_api_key'],
			[403, 'validation_error'],
			[429, 'monthly_quota_exceeded'],
			[500, 'internal_server_error']
		])(
			'a %i marks nobody emailed, and the next run sends with the same keys',
			async (status, name) => {
				const now = await asked();
				vi.spyOn(console, 'error').mockImplementation(() => {});
				answer = { status, body: { name } };
				const run = await emailSweep(db(), now, mailer());
				expect(run).toMatchObject({ sent: 0, failed: 0 });
				expect(run.refused).toContain(String(status));
				// Stopped at the first email: one call.
				expect(seen).toHaveLength(1);
				expect((await db().select().from(notice)).every((n) => n.emailedAt === null)).toBe(true);
				expect(await db().select().from(reminderSent)).toHaveLength(0);

				const first = seen.map((s) => s.headers['idempotency-key']);
				seen = [];
				answer = { status: 200, body: { id: 'an-id' } };
				const again = await emailSweep(db(), now, mailer());
				expect(again).toEqual({ sent: 2, failed: 0, refused: null });
				const keys = seen.map((s) => s.headers['idempotency-key']);
				expect(new Set(keys).size).toBe(2);
				expect(keys).toContain(first[0]);
				for (const k of keys) expect(k).toMatch(/^kairan-[0-9a-f]{64}$/);
				expect(
					(await db().select().from(notice).where(eq(notice.needsYou, true))).some(
						(n) => n.emailedAt !== null
					)
				).toBe(true);
			}
		);

		it('a 422 for one email is counted failed and the rest go on', async () => {
			const now = await asked();
			vi.spyOn(console, 'error').mockImplementation(() => {});
			answer = { status: 422, body: { name: 'validation_error' } };
			const run = await emailSweep(db(), now, mailer());
			expect(run).toEqual({ sent: 0, failed: 2, refused: null });
			expect(seen).toHaveLength(2);
		});
	});
});
