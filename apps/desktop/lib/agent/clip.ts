/**
 * Shortens text to about `limit` characters by leaving out the middle. A
 * command's output says what it ran at the start and what went wrong at the
 * end, so the end gets the larger share.
 */
export function clipMiddle(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const head = Math.floor(limit * 0.35);
  const tail = limit - head;
  return `${text.slice(0, head)}\n[… ${text.length - limit} characters left out …]\n${text.slice(-tail)}`;
}
