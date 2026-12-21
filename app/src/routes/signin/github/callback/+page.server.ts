import { finishCallback } from '#lib/server/sign-in/routes.ts';
import type { PageServerLoad } from './$types';

/** Where GitHub sends the person back (ADR-0045, TSK-35B451): finishing the flow is this load. */
export const load: PageServerLoad = (event) => finishCallback(event, 'github');
