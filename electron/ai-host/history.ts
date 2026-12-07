/**
 * Which turns of a conversation still fit in the model's context.
 *
 * A conversation that has outgrown the context loses its oldest turns and keeps its system prompt, as in
 * Chrome. The engine's library would do something of the kind by itself, but silently and to the wrong end:
 * given more than fits, it drops the message it was just sent and answers something else. So the host counts
 * first and never hands the engine more than fits.
 *
 * Pure: this file imports types only.
 */
import type { Turn } from './engine';

/**
 * How many of the oldest turns must go for the rest to fit.
 *
 * `costs`: the tokens of each turn that may go, oldest first. `fixed`: the tokens of what stays whatever
 * happens: the system prompt and what the page has just sent. `budget`: the tokens there are. `null`: what must
 * stay is already more than there is.
 */
export function turnsToDrop(
  costs: readonly number[],
  fixed: number,
  budget: number,
): number | null {
  if (fixed > budget) {
    return null;
  }
  let total = fixed + costs.reduce((sum, cost) => sum + cost, 0);
  let drop = 0;
  while (total > budget && drop < costs.length) {
    total -= costs[drop] ?? 0;
    drop += 1;
  }
  return drop;
}

/**
 * `drop`, or as many more as it takes for the turns that stay to begin with something other than an answer: an
 * answer whose question has gone is an answer to nothing.
 */
export function dropToQuestion(turns: readonly Turn[], drop: number): number {
  let from = Math.min(Math.max(drop, 0), turns.length);
  if (from === 0) {
    return 0;
  }
  while (from < turns.length && turns[from]?.role === 'assistant') {
    from += 1;
  }
  return from;
}
