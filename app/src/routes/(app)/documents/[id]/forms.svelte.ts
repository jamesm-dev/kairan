import type { SubmitFunction } from '$app/forms';

/** What the page's last form answered, for the one thing it was about (`where`). */
export type FormAnswer =
	| {
			where?: string;
			problem?: string;
			saved?: boolean;
			reason?: string;
			words?: string;
			which?: string;
			draft?: boolean;
			proposed?: boolean;
	  }
	| null
	| undefined;

/** One form at a time: the buttons wait while one is being sent. Without script the browser sends them. */
export function oneAtATime() {
	let busy = $state(false);
	const submit: SubmitFunction = ({ cancel }) => {
		if (busy) {
			cancel();
			return;
		}
		busy = true;
		return async ({ update }) => {
			try {
				// No reset: it would put the round times back to what the page opened with.
				await update({ reset: false });
			} finally {
				busy = false;
			}
		};
	};
	return {
		get busy() {
			return busy;
		},
		submit
	};
}

/** A form's answer leads to the address it was sent to, so editing in place stays on. */
export const actionOn = (url: { searchParams: { has(name: string): boolean } }, name: string) =>
	url.searchParams.has('edit') ? `?edit&/${name}` : `?/${name}`;
