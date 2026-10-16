import path from "node:path";
import { fileURLToPath } from "node:url";

import type { PhotoAnalyzer } from "./photoCheck.js";

export const CLIP_MODEL_ID = "Xenova/clip-vit-base-patch32";

// backend/.model-cache (gitignore). 처음 실행 때 Hugging Face Hub에서 약 150MB를 받음
const CACHE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.model-cache");

// 제로샷 화면 의심 판정용 문장. 앞쪽(SCREEN)의 확률 합이 화면 의심 점수
const SCREEN_PROMPTS = [
  "a photo of a computer monitor showing a picture",
  "a photo of a smartphone screen showing a picture",
  "a photo of a TV screen with a moire pattern",
];
const SCENE_PROMPTS = [
  "a travel photo taken outdoors",
  "a photo of a building or a landmark",
  "a photo of a landscape",
  "a photo of people at a tourist attraction",
];

function normalize(values: ArrayLike<number>): number[] {
  let norm = 0;
  for (let i = 0; i < values.length; i++) norm += values[i] * values[i];
  norm = Math.sqrt(norm) || 1;
  return Array.from(values, (v) => v / norm);
}

function dot(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

/**
 * CLIP ViT-B/32 (ONNX, 8비트 양자화)로 이미지 임베딩과 화면 의심 점수를 계산합니다.
 * 모델은 처음 쓸 때 한 번 불러오고(warmUp으로 미리 불러 둘 수 있음), 실패하면 다음 호출에서 다시 시도합니다.
 */
export function createClipAnalyzer(): PhotoAnalyzer & { warmUp(): Promise<void> } {
  type Loaded = {
    embed(image: Buffer): Promise<number[]>;
    textEmbeddings: number[][];
  };
  let loading: Promise<Loaded> | null = null;

  const load = () => {
    loading ??= (async () => {
      const { env, AutoProcessor, AutoTokenizer, CLIPVisionModelWithProjection, CLIPTextModelWithProjection, RawImage } =
        await import("@huggingface/transformers");
      env.cacheDir = CACHE_DIR;
      const [processor, vision, tokenizer, text] = await Promise.all([
        AutoProcessor.from_pretrained(CLIP_MODEL_ID),
        CLIPVisionModelWithProjection.from_pretrained(CLIP_MODEL_ID, { dtype: "q8" }),
        AutoTokenizer.from_pretrained(CLIP_MODEL_ID),
        CLIPTextModelWithProjection.from_pretrained(CLIP_MODEL_ID, { dtype: "q8" }),
      ]);

      const prompts = [...SCREEN_PROMPTS, ...SCENE_PROMPTS];
      const textInputs = tokenizer(prompts, { padding: true, truncation: true });
      const { text_embeds } = await text(textInputs);
      const dim = text_embeds.dims[1];
      const data = text_embeds.data as Float32Array;
      const textEmbeddings = prompts.map((_, i) => normalize(data.subarray(i * dim, (i + 1) * dim)));

      const embed = async (image: Buffer) => {
        const raw = await RawImage.fromBlob(new Blob([new Uint8Array(image)]));
        const inputs = await processor(raw);
        const { image_embeds } = await vision(inputs);
        return normalize(image_embeds.data as Float32Array);
      };
      return { embed, textEmbeddings };
    })().catch((err) => {
      loading = null;
      throw err;
    });
    return loading;
  };

  return {
    async embedImage(image) {
      return (await load()).embed(image);
    },
    async screenScore(embedding) {
      const { textEmbeddings } = await load();
      // CLIP logit scale 100으로 softmax
      const logits = textEmbeddings.map((t) => 100 * dot(embedding, t));
      const max = Math.max(...logits);
      const exps = logits.map((l) => Math.exp(l - max));
      const total = exps.reduce((a, b) => a + b, 0);
      return exps.slice(0, SCREEN_PROMPTS.length).reduce((a, b) => a + b, 0) / total;
    },
    async warmUp() {
      await load();
    },
  };
}
