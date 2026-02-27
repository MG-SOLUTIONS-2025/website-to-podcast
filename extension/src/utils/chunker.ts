/**
 * Sentence-boundary text chunker.
 * Splits text into chunks of 200–400 characters, never mid-word.
 * Uses terminal punctuation + strong pauses as split points.
 */

export interface TextChunk {
  text: string;
  index: number;
}

const MIN_CHUNK = 200;
const MAX_CHUNK = 400;

// Terminal sentence boundaries
const SENTENCE_BOUNDARY = /(?<=[.!?])\s+(?=[A-Z])/g;
// Strong pauses that can serve as secondary split points
const STRONG_PAUSE = /(?<=[;—])\s+/g;

/**
 * Split text on sentence boundaries, merging short segments into
 * chunks between MIN_CHUNK and MAX_CHUNK characters.
 */
export function chunkText(text: string): TextChunk[] {
  // Normalize whitespace
  const normalized = text.replace(/\s+/g, " ").trim();

  // First pass: split on sentence boundaries
  const sentences = splitOnBoundaries(normalized);

  // Second pass: merge short sentences, split overlong ones
  const merged = mergeSentences(sentences);

  return merged.map((t, i) => ({ text: t, index: i }));
}

function splitOnBoundaries(text: string): string[] {
  const parts: string[] = [];
  let last = 0;
  const combined = new RegExp(
    `${SENTENCE_BOUNDARY.source}|${STRONG_PAUSE.source}`,
    "g"
  );

  for (const match of text.matchAll(combined)) {
    const end = match.index!;
    const segment = text.slice(last, end).trim();
    if (segment) parts.push(segment);
    last = match.index! + match[0].length;
  }
  const remainder = text.slice(last).trim();
  if (remainder) parts.push(remainder);

  return parts.filter((s) => s.length > 0);
}

function mergeSentences(sentences: string[]): string[] {
  const result: string[] = [];
  let current = "";

  for (const sentence of sentences) {
    if (sentence.length > MAX_CHUNK) {
      // Flush current buffer first
      if (current) {
        result.push(current);
        current = "";
      }
      // Force-split the overlong sentence at word boundary
      const parts = forceSplit(sentence);
      result.push(...parts);
      continue;
    }

    const candidate = current ? `${current} ${sentence}` : sentence;
    if (candidate.length <= MAX_CHUNK) {
      current = candidate;
    } else {
      if (current.length >= MIN_CHUNK) {
        result.push(current);
        current = sentence;
      } else {
        // Current is too short to standalone — emit merged anyway to avoid tiny chunks
        result.push(candidate);
        current = "";
      }
    }
  }

  if (current) result.push(current);
  return result;
}

function forceSplit(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = start + MAX_CHUNK;
    if (end >= text.length) {
      parts.push(text.slice(start).trim());
      break;
    }
    // Walk back to nearest word boundary
    const spaceIdx = text.lastIndexOf(" ", end);
    if (spaceIdx > start) end = spaceIdx;
    // else: no space found, hard cut at MAX_CHUNK
    parts.push(text.slice(start, end).trim());
    start = end + 1;
  }
  return parts.filter((p) => p.length > 0);
}
