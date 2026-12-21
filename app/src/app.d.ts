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
			/** The signed-in person, set in hooks.server.ts from the session cookie. `siteAdmin` is whoever runs Kairan (ADR-0044). */
			account: import('#lib/server/accounts/index.ts').Account | null;
			/** Their team, set in hooks.server.ts alongside `account`: null with no team or signed out. */
			member: import('#lib/server/team/index.ts').Member | null;
		}
		/** The /management dashboard's open task: the back button closes the drawer. */
		interface PageState {
			task?: string;
		}
	}
}

export {};
