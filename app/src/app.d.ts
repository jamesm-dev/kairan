// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	/** Set by vite.config.ts: true only in the production build. See src/lib/server/db/index.ts. */
	const __KAIRAN_HOSTED__: boolean;

	namespace App {
		interface Error {
			requestId?: string;
		}
		interface Locals {
			requestId: string;
		}
		/** The /management dashboard's open task: the back button closes the drawer. */
		interface PageState {
			task?: string;
		}
	}
}

export {};
