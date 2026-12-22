/**
 * Icons that only a few settings pages use (`ExtraIcon.svelte`). They live apart from `Icon.svelte`, which every
 * page carries, because the document page is at its script budget: these load only where they are used.
 */
export const EXTRA_ICONS = ['bell', 'clock', 'mail', 'check'] as const;
export type ExtraIconName = (typeof EXTRA_ICONS)[number];

export const isExtraIcon = (name: unknown): name is ExtraIconName =>
	typeof name === 'string' && (EXTRA_ICONS as readonly string[]).includes(name);
