/**
 * The one task Oriel itself gives the model: one sentence of a translated page, to be checked against its
 * source. `ai.ts` gives the check, and the translation service asks for it. Main decides for every sentence
 * whether it may be sent (`ai-policy.ts`, `ai-gate.ts`).
 */

export interface CheckRequest {
  /** The tab's page, by its web contents: main finds the tab and its site from it. */
  readonly webContentsId: number;
  /** The address the tab had when the run began. A tab whose site is another by now gets no check. */
  readonly url: string;
  readonly from: string;
  readonly to: string;
  readonly source: string;
  readonly translation: string;
}

/** `better` has passed main's rules for a correction (`check-rules.ts`). */
export type CheckVerdict = { readonly ok: true } | { readonly ok: false; readonly better: string };

/** `null`: no verdict. The check may not run, was refused or failed, and the sentence stays as it is. */
export type Check = (request: CheckRequest, signal: AbortSignal) => Promise<CheckVerdict | null>;

/** The sentences of one page that go to the model, at most. */
export const MAX_PAGE_CHECKS = 12;

/**
 * Which of these sentences look wrong enough to ask the model about: their places in `pairs`, in order.
 * `pickDoubtful` of `check-rules.ts` is one. The translation service is handed it and knows no more.
 */
export type Doubtful = (
  pairs: readonly { readonly source: string; readonly translation: string }[],
  from: string,
  to: string,
) => readonly number[];
