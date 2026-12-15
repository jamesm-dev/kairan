import { MANAGEMENT_DB, MANAGEMENT_STATE } from '$app/env/private';
import { DEFAULT_PATHS, readAll, write, type Paths } from './store.ts';

/**
 * What the /management routes import, and only after they have checked they are not on the
 * published site: that is how none of this reaches the production bundle.
 */
const paths = (): Paths => ({
	state: MANAGEMENT_STATE ?? DEFAULT_PATHS.state,
	db: MANAGEMENT_DB ?? DEFAULT_PATHS.db
});

export const readManagement = () => readAll(paths(), new Date());
export const writeManagement = (op: string, body: Record<string, unknown>) =>
	write(paths(), op, body, new Date());
export { ManagementError } from './ops.ts';
