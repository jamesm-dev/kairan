declare module 'turndown-plugin-gfm' {
	import type TurndownService from 'turndown';
	export function strikethrough(service: TurndownService): void;
}
