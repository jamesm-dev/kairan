// Finishing a sign-in happens once: the state it checks is used up, so a second visit says sign-in stopped. With no
// script this page never loads itself again, as SvelteKit does when Safari stops a page's scripts, and it needs none:
// it shows why sign-in stopped, or the new account's recovery codes and a link on (ADR-0045).
export const csr = false;
