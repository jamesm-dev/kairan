import { listen } from '#lib/server/live/signals.ts';
import type { RequestHandler } from './$types';

/** How long one stream stays open: the page opens another, which also catches up on what it missed. */
export const _STREAM_LASTS_MS = 10 * 60 * 1000;
/** A quiet line now and then, so nothing on the way closes a stream that has nothing to say. */
export const _HEARTBEAT_MS = 20 * 1000;

/**
 * Tells an open page that it has something new (TSK-E4C688). The person is whoever the session cookie
 * names, never anything in the request: another person's signal can not be asked for. A signal says only
 * that something is new, with no text; the page then reads its list, which is how a lost signal loses
 * nothing. This is the local channel; the published one is a later piece of work.
 */
export const GET: RequestHandler = ({ locals, request }) => {
	if (__KAIRAN_HOSTED__) return new Response(null, { status: 404 });
	if (!locals.account)
		return new Response(null, { status: 401, headers: { 'cache-control': 'no-store' } });
	const accountId = locals.account.id;
	const encoder = new TextEncoder();
	let stop = () => {};
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			const send = (text: string) => {
				try {
					controller.enqueue(encoder.encode(text));
				} catch {
					stop();
				}
			};
			const unlisten = listen(accountId, () => send('event: new\ndata: {}\n\n'));
			const beat = setInterval(() => send(': still here\n\n'), _HEARTBEAT_MS);
			const end = setTimeout(() => {
				stop();
				try {
					controller.close();
				} catch {
					// Already closed by the person.
				}
			}, _STREAM_LASTS_MS);
			let stopped = false;
			stop = () => {
				if (stopped) return;
				stopped = true;
				unlisten();
				clearInterval(beat);
				clearTimeout(end);
			};
			request.signal.addEventListener('abort', stop);
			// An opening line, so the page knows it is connected.
			send('retry: 3000\n: connected\n\n');
		},
		cancel() {
			stop();
		}
	});
	return new Response(body, {
		headers: {
			'content-type': 'text/event-stream',
			'cache-control': 'no-store',
			'x-accel-buffering': 'no'
		}
	});
};
