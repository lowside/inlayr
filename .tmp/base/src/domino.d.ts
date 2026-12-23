/**
 * The slice of @mixmark-io/domino the Worker uses. The package's own
 * `lib/index.d.ts` only declares ambient module 'domino' (its pre-scoped
 * name), so the scoped import needs these declarations. Only `createDocument`
 * is used: the Worker parses one HTML document per Markdown request and reads
 * it with the standard DOM API domino implements.
 */

declare module '@mixmark-io/domino' {
  import type { Document as DominoDocument } from 'domino';
  export function createDocument(html?: string, force?: boolean): DominoDocument;
}
