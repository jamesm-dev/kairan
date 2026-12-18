/** Room for a form's own fields around the file. */
export const FORM_ROOM = 64 * 1024;

/**
 * The request's form, read only up to `max` bytes: a body that says nothing of its length, or says
 * less than it sends, stops being read there. Null when it is not a form.
 */
export async function formUpTo(
	request: Request,
	max: number
): Promise<FormData | 'too-big' | null> {
	const declared = request.headers.get('content-length');
	if (declared !== null && Number(declared) > max) return 'too-big';
	if (request.body === null) return null;
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > max) {
			await reader.cancel().catch(() => {});
			return 'too-big';
		}
		chunks.push(value);
	}
	try {
		return await new Response(Buffer.concat(chunks), {
			headers: { 'content-type': request.headers.get('content-type') ?? '' }
		}).formData();
	} catch {
		return null;
	}
}
