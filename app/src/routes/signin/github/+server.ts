import { startFlow } from '#lib/server/sign-in/routes.ts';
import type { RequestHandler } from './$types';

/** "Continue with GitHub" (ADR-0045, TSK-35B451): a plain link that leaves for GitHub. A GET starts nothing but a visit there. */
export const GET: RequestHandler = (event) => startFlow(event, 'github');
