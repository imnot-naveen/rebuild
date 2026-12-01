import { env, pipeline } from '@huggingface/transformers';
import { cosineScores, normalizeDescription } from './duplicate-scoring';

env.allowLocalModels = false;
env.backends.onnx.wasm!.numThreads = 1;

async function loadModel() {
  const extractor = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
    revision: '751bff37182d3f1213fa05d7196b954e230abad9',
    device: 'wasm',
    dtype: 'q8',
  });
  extractor.tokenizer.model_max_length = 256;
  return extractor;
}

let model: ReturnType<typeof loadModel> | undefined;

self.onmessage = async ({ data }: MessageEvent<string[]>) => {
  try {
    const started = performance.now();
    const extractor = await (model ??= loadModel());
    const loaded = performance.now();
    const embeddings = await extractor(data.map(normalizeDescription), { pooling: 'mean', normalize: true });
    const scores = cosineScores(embeddings.data as Float32Array, embeddings.dims[1]);
    self.postMessage({ scores, loadMs: loaded - started, scoreMs: performance.now() - loaded });
  } catch {
    self.postMessage({ error: true });
  }
};
