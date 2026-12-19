import { getDb } from '#lib/server/db/index.ts';
import { handleMcp } from '#lib/server/mcp/handler.ts';
import type { RequestHandler } from './$types';

/**
 * The address an AI assistant connects to (ADR-0033). Everything is in `handleMcp`: it reads the key from
 * the Authorization header, never a cookie, and checks the Origin itself.
 */
export const POST: RequestHandler = async ({ request, getClientAddress }) =>
	handleMcp(request, { db: await getDb(), now: new Date(), client: getClientAddress() });
