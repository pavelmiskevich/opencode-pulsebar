/** Token shapes as reported by the host (subset of the OpenCode message tokens). */
export type Tokens = {
  input: number
  output: number
  reasoning: number
  cache: { read: number; write: number }
}

export const ZERO_TOKENS: Tokens = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }

/** All tokens involved: prompt + cache + completion + reasoning. */
export function sumTokens(tokens: Tokens): number {
  return tokens.input + tokens.output + tokens.reasoning + tokens.cache.read + tokens.cache.write
}

/** Cache hit rate: share of the prompt side that was served from cache, in percent. */
export function cacheHit(tokens: Tokens): number {
  const prompt = tokens.input + tokens.cache.read + tokens.cache.write
  return prompt > 0 ? Math.round((tokens.cache.read / prompt) * 100) : 0
}
