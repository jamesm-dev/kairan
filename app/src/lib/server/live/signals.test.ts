import { afterEach, describe, expect, it } from 'vitest';
import { addSink, listen, publish } from './signals.ts';

const later = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('live signals in this process (TSK-372AA7, TSK-B3DBC5)', () => {
	const stops: (() => void)[] = [];
	afterEach(() => {
		for (const stop of stops.splice(0)) stop();
	});

	it('reaches only the person it is for', async () => {
		const heard: string[] = [];
		stops.push(
			listen('ana', () => heard.push('ana')),
			listen('ben', () => heard.push('ben'))
		);
		publish(['ana', 'ana']);
		await later();
		expect(heard).toEqual(['ana']);
	});

	it('returns at once, before any listener has run', () => {
		let ran = false;
		stops.push(listen('ana', () => (ran = true)));
		publish(['ana']);
		expect(ran).toBe(false);
	});

	it('carries no text: listeners are called with nothing, sinks with only the people', async () => {
		const args: unknown[][] = [];
		stops.push(listen('ana', (...a: unknown[]) => args.push(a)));
		const seen: unknown[][] = [];
		stops.push(addSink((...a) => void seen.push(a)));
		publish(['ana']);
		await later();
		expect(args).toEqual([[]]);
		expect(seen).toEqual([[['ana']]]);
	});

	it('never throws, and one failing listener or sink does not stop the others', async () => {
		const heard: string[] = [];
		stops.push(
			listen('ana', () => {
				throw new Error('broken');
			}),
			listen('ana', () => heard.push('second')),
			addSink(() => {
				throw new Error('broken');
			}),
			addSink(() => Promise.reject(new Error('rejected'))),
			addSink(() => void heard.push('sink'))
		);
		expect(() => publish(['ana'])).not.toThrow();
		expect(() => publish(null as unknown as string[])).not.toThrow();
		await later();
		expect(heard).toEqual(['second', 'sink']);
	});

	it('stops hearing once the listener is removed', async () => {
		const heard: string[] = [];
		const stop = listen('ana', () => heard.push('x'));
		stop();
		publish(['ana']);
		await later();
		expect(heard).toEqual([]);
	});

	it('keeps one hub on globalThis, so a module loaded twice shares it', async () => {
		const key = Symbol.for('kairan.live.hub');
		expect((globalThis as unknown as Record<symbol, unknown>)[key]).toBeDefined();
		const copy = (await import(
			/* @vite-ignore */ `${'./signals.ts'}?again`
		)) as typeof import('./signals.ts');
		const heard: string[] = [];
		stops.push(listen('ana', () => heard.push('x')));
		copy.publish(['ana']);
		await later();
		expect(heard).toEqual(['x']);
	});
});
