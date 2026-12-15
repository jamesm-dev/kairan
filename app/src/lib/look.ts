/**
 * How a document's Markdown is shown: in Kairan's house style (the default), or plain, the way most
 * Markdown viewers show it. A reader's preference, per browser, in a cookie the server also reads, so
 * the first paint is already the chosen look. Either way the text is the same, and no styling written
 * into a document is ever applied.
 */
export const LOOK_COOKIE = 'kairan_look';
export type Look = 'kairan' | 'plain';

export const lookOf = (value: unknown): Look => (value === 'plain' ? 'plain' : 'kairan');
