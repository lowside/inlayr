/**
 * The feedback dialog's form: character count, diagnostics, Send, "Copy report"
 * and the Turnstile widget. Opening and closing the dialog stays with the other
 * dialogs in `main.ts`.
 *
 * Extracted from `main.ts`. Like the slot editor, it takes everything it needs
 * through `FeedbackContext` rather than reaching into module state.
 */

import { readBrowserEnv } from './feature-detect';
import type { MeshData } from '../core/mesh';
import type { FaceWork } from '../core/workspace';

export interface FeedbackContext {
  appVersion: string;
  /** The open model; null when none. Read, like the two below, as a report is built. */
  model: () => { name: string; mesh: MeshData } | null;
  face: () => FaceWork | null;
  /** Empty when nothing has failed. */
  lastError: () => string;
}

declare global {
  interface Window {
    /** Cloudflare Turnstile widget API (loaded on demand from challenges.cloudflare.com). */
    turnstile?: {
      render(el: string | HTMLElement, opts: { sitekey: string; action?: string }): void;
      getResponse(): string | undefined;
    };
    /** Callback invoked by the Turnstile script once it has loaded. */
    onTurnstileLoad?(): void;
  }
}

const find = <T extends Element = HTMLElement>(dialog: HTMLElement, id: string) => dialog.querySelector<T>(`#${id}`)!;

/** Collect diagnostics from the current app state. */
function collectDiagnostics(context: FeedbackContext): string {
  const model = context.model();
  const face = context.face();
  const lastError = context.lastError();
  const modelSummary = model
    ? `Model: ${model.name} (${(model.mesh.triVerts.length / 3).toLocaleString()} tri)`
    : 'No model loaded';
  const artworkSummary = face
    ? `Face: ${face.label}, ${face.groups.length} groups from ${face.artworks.map((a) => a.name).join(', ') || '(none)'}`
    : 'No face active';
  const env = readBrowserEnv();
  return [
    `Version: ${context.appVersion}`,
    `User agent: ${navigator.userAgent}`,
    `Viewport: ${window.innerWidth}×${window.innerHeight}`,
    `WebGL2: ${env.hasWebGL2}`,
    `WebAssembly: ${env.hasWasm}`,
    modelSummary,
    artworkSummary,
    lastError ? `Last error: ${lastError}` : '',
  ].filter(Boolean).join('\n');
}

/** Builds the full feedback report text (also used for the "Copy report" fallback). */
function buildFeedbackReport(context: FeedbackContext, message: string, category: string, contact: string, diag: boolean): string {
  const parts = [`[${category}] ${message}`];
  if (contact) parts.push(`Contact: ${contact}`);
  if (diag) parts.push('\n--- Diagnostics ---\n' + collectDiagnostics(context));
  return parts.join('\n');
}

export function resetFeedbackForm(dialog: HTMLElement): void {
  find<HTMLFormElement>(dialog, 'feedbackForm').reset();
  find(dialog, 'feedbackCount').textContent = '0';
  find(dialog, 'feedbackStatus').textContent = '';
}

/** Binds the form and loads Turnstile when configured; call once. */
export function wireFeedbackForm(dialog: HTMLDialogElement, context: FeedbackContext): void {
  const form = find<HTMLFormElement>(dialog, 'feedbackForm');
  const statusEl = find(dialog, 'feedbackStatus');
  const messageBox = find<HTMLTextAreaElement>(dialog, 'feedbackMessage');

  messageBox.addEventListener('input', () => {
    find(dialog, 'feedbackCount').textContent = String(messageBox.value.length);
  });

  /* Load Turnstile widget if the site key is configured. */
  const tsKeyRaw = import.meta.env['VITE_TURNSTILE_SITE_KEY'];
  const turnstileSiteKey = typeof tsKeyRaw === 'string' ? tsKeyRaw : '';
  if (turnstileSiteKey) {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad';
    script.defer = true;
    document.head.appendChild(script);
    window.onTurnstileLoad = () => {
      // `action` must match the Worker's expected action (TURNSTILE_ACTION,
      // default "feedback"); the server rejects tokens with any other action.
      window.turnstile?.render('#turnstileWidget', { sitekey: turnstileSiteKey, action: 'feedback' });
    };
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const message = (data.get('message') as string | null)?.trim() ?? '';
    const category = data.get('category') as string | null;
    const contact = ((data.get('contact') as string | null) ?? '').trim();
    const diag = find<HTMLInputElement>(dialog, 'feedbackDiag').checked;

    if (!message) { statusEl.textContent = 'Please enter a message.'; return; }
    if (!category) { statusEl.textContent = 'Please choose a category.'; return; }

    statusEl.textContent = 'Sending…';
    find<HTMLButtonElement>(dialog, 'feedbackSubmit').disabled = true;

    const turnstileToken = window.turnstile?.getResponse() ?? undefined;

    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          category,
          contact: contact || undefined,
          diagnostics: diag ? collectDiagnostics(context) : undefined,
          turnstileToken,
          website: (data.get('website') as string | null) ?? '',
        }),
      });
      if (res.ok) {
        statusEl.textContent = '✓ Feedback sent — thank you!';
        setTimeout(() => dialog.close(), 2000);
      } else {
        const rawBody: unknown = await res.json();
        let errorMsg = res.statusText;
        if (rawBody && typeof rawBody === 'object' && 'error' in rawBody) {
          // After 'error' in rawBody, TypeScript narrows rawBody to include the key.
          const error: unknown = rawBody.error;
          if (typeof error === 'string') errorMsg = error;
        }
        statusEl.textContent = `Error: ${errorMsg}. Use "Copy report" to save your feedback.`;
      }
    } catch {
      statusEl.textContent = 'Could not send. Use "Copy report" to save your feedback.';
    } finally {
      find<HTMLButtonElement>(dialog, 'feedbackSubmit').disabled = false;
    }
  });

  find<HTMLButtonElement>(dialog, 'feedbackCopy').addEventListener('click', () => {
    const data = new FormData(form);
    const message = (data.get('message') as string | null)?.trim() ?? '';
    const category = data.get('category') as string ?? 'question';
    const contact = ((data.get('contact') as string | null) ?? '').trim();
    const diag = find<HTMLInputElement>(dialog, 'feedbackDiag').checked;
    const report = buildFeedbackReport(context, message, category, contact, diag);
    void navigator.clipboard.writeText(report).then(
      () => { statusEl.textContent = '✓ Copied to clipboard.'; },
      () => { statusEl.textContent = 'Could not access clipboard.'; },
    );
  });
}
