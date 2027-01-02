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
  const total =
    positiveOrZero(tokens.input) * positiveOrZero(prices.input) +
    (positiveOrZero(tokens.output) + positiveOrZero(tokens.reasoning)) * positiveOrZero(prices.output) +
    positiveOrZero(tokens.cache?.read) * positiveOrZero(prices.cache?.read) +
    positiveOrZero(tokens.cache?.write) * positiveOrZero(prices.cache?.write)
  return positiveOrZero(total / 1_000_000)
}

/** All tokens involved: prompt + cache + completion + reasoning. */
export function sumTokens(tokens: Tokens): number {
  return positiveOrZero(tokens.input) + positiveOrZero(tokens.output) + positiveOrZero(tokens.reasoning) +
    positiveOrZero(tokens.cache?.read) + positiveOrZero(tokens.cache?.write)
}

export function positiveOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0
}

/** Cache hit rate: share of the prompt side that was served from cache, in percent. */
export function cacheHit(tokens: Tokens): number {
  const read = positiveOrZero(tokens.cache?.read)
  const prompt = positiveOrZero(tokens.input) + read + positiveOrZero(tokens.cache?.write)
  return prompt > 0 ? Math.round((read / prompt) * 100) : 0
}
