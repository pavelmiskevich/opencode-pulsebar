/** Token shapes as reported by the host (subset of the OpenCode message tokens). */
export type Tokens = {
  input: number
  output: number
  reasoning: number
  cache: { read: number; write: number }
}

export const ZERO_TOKENS: Tokens = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }

/** Fallback in USD. Reasoning uses the model's output price per million tokens. */
export function estimateCost(tokens: Tokens, prices: Omit<Tokens, "reasoning">): number {
  const valid = (value: number) => Number.isFinite(value) && value > 0 ? value : 0
  const total =
    valid(tokens.input) * valid(prices.input) +
    (valid(tokens.output) + valid(tokens.reasoning)) * valid(prices.output) +
    valid(tokens.cache?.read) * valid(prices.cache?.read) +
    valid(tokens.cache?.write) * valid(prices.cache?.write)
  return valid(total / 1_000_000)
}

/** All tokens involved: prompt + cache + completion + reasoning. */
export function sumTokens(tokens: Tokens): number {
  return count(tokens.input) + count(tokens.output) + count(tokens.reasoning) +
    count(tokens.cache?.read) + count(tokens.cache?.write)
}

function count(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0
}

/** Cache hit rate: share of the prompt side that was served from cache, in percent. */
export function cacheHit(tokens: Tokens): number {
  const read = count(tokens.cache?.read)
  const prompt = count(tokens.input) + read + count(tokens.cache?.write)
  return prompt > 0 ? Math.round((read / prompt) * 100) : 0
}
