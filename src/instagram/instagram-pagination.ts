import { isRecord } from './instagram-types.js';

/**
 * Return the opaque after cursor only when Instagram included a next page.
 * Never return paging.next: that URL can contain an access token.
 */
export function readAfterCursor(body: unknown): string | undefined {
  if (!isRecord(body) || !isRecord(body.paging)) {
    return undefined;
  }
  const next = body.paging.next;
  if (typeof next !== 'string' || next.length === 0) {
    return undefined;
  }
  if (!isRecord(body.paging.cursors)) {
    return undefined;
  }
  const after = body.paging.cursors.after;
  if (typeof after !== 'string' || after.length === 0) {
    return undefined;
  }
  if (after.includes('://') || /access_token/i.test(after) || after.includes('/') || after.includes('?')) {
    return undefined;
  }
  return after;
}
