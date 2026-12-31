/**
 * The id of the example SOP that a new copy of Kairan opens with. The ids are fixed, so seeding twice, or
 * from two processes at once, can never make a second copy. Alone in its file so that what decides access
 * does not reach the code that seeds it.
 */
export const DEMO_DOCUMENT_ID = '00000000-0000-4000-8000-000000000001';
