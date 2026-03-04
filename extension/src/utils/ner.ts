/**
 * GLiNER2 NER via @huggingface/transformers (ONNX/WASM).
 * Model weights (~400MB) are cached in IndexedDB on first run.
 *
 * Named entity labels: person, organization, location, product, technology
 * Category is derived from entity-type frequency via a heuristic lookup table.
 */

import { pipeline, env } from "@huggingface/transformers";

// Store weights in IndexedDB via the built-in cache mechanism
env.useBrowserCache = true;
env.allowLocalModels = false;

const MODEL_ID = "urchade/gliner_medium-v2.1";
const NER_LABELS = ["person", "organization", "location", "product", "technology"];

export interface NamedEntity {
  word: string;
  entity: string;
  score: number;
}

export interface NERResult {
  entities: NamedEntity[];
  category: string;
  categoryScore: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let nerPipelineCache: Promise<any> | null = null;

export type ProgressCallback = (progress: number, message: string) => void;

async function getNerPipeline(onProgress?: ProgressCallback) {
  if (!nerPipelineCache) {
    nerPipelineCache = pipeline("token-classification", MODEL_ID, {
      progress_callback: (info: { progress?: number; status: string }) => {
        if (onProgress && info.progress !== undefined) {
          onProgress(info.progress, info.status);
        }
      },
    });
  }
  return nerPipelineCache;
}

/**
 * Derive an iTunes-compatible category string from entity-type counts.
 * Uses a simple frequency-based heuristic — no NLI model required.
 */
function classifyFromEntities(entities: NamedEntity[]): string {
  const counts: Record<string, number> = {};
  for (const e of entities) {
    const key = e.entity.toLowerCase();
    counts[key] = (counts[key] ?? 0) + 1;
  }

  const tech = (counts["technology"] ?? 0) + (counts["product"] ?? 0);
  const geo = counts["location"] ?? 0;
  const org = counts["organization"] ?? 0;

  if (tech > 0 && tech >= geo && tech >= org) return "technology";
  if (geo > org && geo > tech) return "travel";
  if (org > tech && org > 0) return "business";
  return "general";
}

/**
 * Run NER on the provided text and derive a content category.
 * @param text - Full article text (NER runs on first 1000 chars)
 * @param onProgress - Optional callback for model download progress (0–100)
 */
export async function analyzeText(
  text: string,
  onProgress?: ProgressCallback
): Promise<NERResult> {
  const nerPipe = await getNerPipeline(onProgress);

  // NER on first 1000 chars (performance trade-off)
  const nerInput = text.slice(0, 1000);
  const nerOutput = await (await nerPipe)(nerInput, { entities_to_recognize: NER_LABELS });

  const entities = ((nerOutput as unknown[]) ?? []).map((e) => {
    const entity = e as { word: string; entity_group: string; score: number };
    return {
      word: entity.word,
      entity: entity.entity_group,
      score: entity.score,
    };
  });

  const category = classifyFromEntities(entities);

  return { entities, category, categoryScore: 1 };
}
