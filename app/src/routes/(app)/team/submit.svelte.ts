import type { SubmitFunction } from '$app/forms';

/** One answer at a time: a double click must not send a second request. Without script the browser sends what it sends. */
export function oneAtATime() {
	let pending = $state(false);
	const submit: SubmitFunction = ({ cancel }) => {
		if (pending) {
			cancel();
			return;
		}
		pending = true;
		return async ({ update }) => {
			try {
				await update();
			} finally {
				pending = false;
			}
		};
	};
	return {
		get pending() {
			return pending;
		},
		submit
	};
}
