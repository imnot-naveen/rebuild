export const LEXICAL_THRESHOLD = 0.1;
export const EMBEDDING_THRESHOLD = 0.35;

export function normalizeDescription(description: string): string {
  return description.normalize('NFC').trim().replace(/\s+/g, ' ');
}

export function tokenOverlap(first: string, second: string): number {
  const tokens = (text: string) => new Set(normalizeDescription(text).toLowerCase().match(/[\p{L}\p{N}]+/gu));
  const left = tokens(first);
  const right = tokens(second);
  const intersection = [...left].filter((token) => right.has(token)).length;
  const union = left.size + right.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function cosineScores(embeddings: Float32Array, dimensions: number): number[] {
  const source = embeddings.subarray(0, dimensions);
  const scores = [];
  for (let offset = dimensions; offset < embeddings.length; offset += dimensions) {
    let similarity = 0;
    for (let index = 0; index < dimensions; index++) {
      similarity += source[index] * embeddings[offset + index];
    }
    scores.push(Math.max(-1, Math.min(1, similarity)));
  }
  return scores;
}
