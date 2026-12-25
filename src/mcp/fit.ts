import type { CodeMap } from '../model.js';
import { renderFlow, type FlowResult } from '../queries/flow.js';
import { renderMap, type MapOptions } from '../queries/map.js';
import { CHARS_PER_TOKEN, estimateTokens } from '../tokens.js';

/**
 * Keeps MCP answers small (01/AC-74). An answer stays in the agent's context for the rest of the session, and on a
 * large project a class or a folder can reach a large part of the code. What is left out is always said.
 */
export const MAX_ANSWER_TOKENS = 6000;

const fits = (text: string, limit: number) => estimateTokens(text) <= limit;

/** Cuts a text at a line end and says how much is missing and how to ask for less. */
export function cutAnswer(text: string, advice: string, limit = MAX_ANSWER_TOKENS): string {
  if (fits(text, limit)) return text;
  const kept = text.slice(0, Math.floor(limit * CHARS_PER_TOKEN) - 250);
  const end = kept.lastIndexOf('\n');
  const body = end > 0 ? kept.slice(0, end) : kept;
  const missing = text.slice(body.length).split('\n').filter((l) => l.trim()).length;
  return `${body}\n... (${missing} more lines left out to keep the answer under ${limit} tokens; ${advice})`;
}

/** A flow or impact answer with as many levels as fit, so that every direct call is seen before deeper ones. */
export function fitFlow(result: FlowResult): string {
  const advice = 'name one method (Class.method) for more';
  for (let levels = result.depth; levels >= 1; levels--) {
    const text = renderFlow(result, levels);
    if (!fits(text, MAX_ANSWER_TOKENS)) continue;
    return levels === result.depth ? text : `${text}\n(shown to depth ${levels} of ${result.depth} to keep the answer short; ${advice})`;
  }
  return cutAnswer(renderFlow(result, 1), advice);
}

/** A map with as many folder levels as fit, so that no part of the project is missing without a word. */
export function fitMap(map: CodeMap, options: MapOptions): string {
  const text = renderMap(map, options);
  if (fits(text, MAX_ANSWER_TOKENS)) return text;
  const advice = 'pass folder to see one part in full';
  let less = text;
  for (let depth = Math.min(options.depth ?? 6, 6) - 1; depth >= 0; depth--) {
    less = renderMap(map, { ...options, depth });
    if (fits(less, MAX_ANSWER_TOKENS)) return `${less}\n(deeper folders left out to keep the answer short; ${advice})`;
  }
  return cutAnswer(less, advice);
}
