// Like the callback page it follows, it needs no script, and sends none: its form is a plain one, and the recovery
// codes it may show are shown once, so the page must never load itself again (ADR-0049, ADR-0045).
export const csr = false;
