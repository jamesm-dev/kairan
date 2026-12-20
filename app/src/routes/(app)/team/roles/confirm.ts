/** The role a typed id names, found with both lower-cased, so an id typed in capitals is the same role (B4). */
export function roleNamed<T extends { id: string }>(
	roles: readonly T[],
	typed: string
): T | undefined {
	const wanted = typed.toLowerCase();
	return roles.find((one) => one.id.toLowerCase() === wanted);
}

/** Whether saving needs the "can never be taken back" box ticked: a built-in role being given a permission it lacks. */
export function needsConfirmation(
	role: { builtIn: boolean; permissions: readonly string[] } | undefined,
	permissions: readonly string[]
): boolean {
	return !!role?.builtIn && permissions.some((p) => !role.permissions.some((held) => held === p));
}
