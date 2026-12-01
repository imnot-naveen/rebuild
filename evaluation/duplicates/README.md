# R09 duplicate-report evaluation

[Synthetic pairs](synthetic-duplicates-v1.json) contains 96 English pairs across 12 fictional incidents. The eight calibration incidents contribute 64 pairs and the four held-out incidents contribute 32. Each incident uses a distinct scenario and stays in one split with its anchor and wording variants. Keep the file fixed when comparing scoring policies.

## Labels and retrieval

An `isDuplicate` label means the two reports ask to fulfil the same outstanding need for the same recipient or group and delivery episode. The synthetic `evidence` field records the independent confirmation used to assign the label. Some distinct needs share wording, location, category and quantity. Some repeats use different wording or were filed from another intake point. The set deliberately includes same-shelter hard negatives and a few duplicate pairs outside the demo retrieval window.

Use `description` as the only text input. `category`, `hoursFromAnchor` and `metresFromAnchor` represent data available to retrieval. The latter two are the candidate's signed time difference in hours and geographic distance in metres. `isDuplicate` and `evidence` are evaluation data. The pair fixture measures the category, time and distance gates and text scoring. Candidate caps and event and role boundaries are exercised in the API suite.

## Pinned model and preprocessing

- Use `Xenova/all-MiniLM-L6-v2` at `751bff37182d3f1213fa05d7196b954e230abad9` for both the model and tokenizer. Use the `q8` variant (`onnx/model_quantized.onnx`) with the WASM backend in a coordinator browser worker. The repository lists the model weights at about 23 MB. [Pinned model files](https://huggingface.co/Xenova/all-MiniLM-L6-v2/tree/751bff37182d3f1213fa05d7196b954e230abad9/onnx)
- Normalize descriptions to Unicode NFC, trim leading and trailing whitespace, and collapse consecutive whitespace to one space. Preserve punctuation, numbers and casing before tokenization. Limit model input to 256 tokens including special tokens, use attention-mask mean pooling and L2-normalize the embedding. [Model card](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) · [Pinned Transformers.js example](https://huggingface.co/Xenova/all-MiniLM-L6-v2/tree/751bff37182d3f1213fa05d7196b954e230abad9)
- Keep report text and embeddings in memory in the coordinator tab and its worker. External requests fetch static model assets. Keep report data out of persistent model caches and preserve the manual review form when initialization or inference fails.
- The pinned npm toolchain skips the transitive `onnxruntime-node` install script, which downloads optional CUDA binaries on Linux. The browser worker uses the WASM runtime.

## Reproduce the evaluation

1. Use token-set Jaccard similarity as the lexical baseline. Lowercase the preprocessed descriptions and tokenize on Unicode letters and numbers. Compare it with the dot product of the normalized embeddings, which is cosine similarity. Apply the same retrieval gates to both methods.
2. From the repository root, run `npm exec -- vite --host 127.0.0.1 --port 5186`. Open `/evaluation/duplicates/` on that origin and choose **Run calibration**. The runner uses the same browser worker as the review screen and reports the calibration grid and the 30-candidate benchmark. For the memory snapshot, serve the page and worker with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` in Chromium.
3. Lock the thresholds in [duplicate-scoring.ts](../../apps/web/src/duplicate-scoring.ts) before choosing **Run held-out evaluation**. The runner includes retrieval misses in end-to-end recall and reports misses from retrieval and scoring separately.

## Results · 1 December 2026 session

Calibration retrieved 22 of 24 confirmed repeats. For coordinator review, we chose the highest-recall option for each method on the calibration grid. At Jaccard 0.10 the baseline surfaced 18 repeats and 25 false positives. At cosine 0.35 the model surfaced 22 repeats and 25 false positives. `maple-culvert-2`, a confirmed repeat phrased differently, scored 0.083 and 0.503 respectively. `maple-culvert-5` copied the anchor's wording for a different household and scored 1.0 with both methods. The coordinator needs independent confirmation of the recipient and delivery need.

The 32 held-out pairs contain 12 confirmed repeats. The category, time and distance gates retrieved 11 of those 12, for 91.7% retrieval recall.

| Method | Threshold | True positives | False positives | False negatives | Precision | End-to-end recall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Token-set Jaccard | 0.10 | 11 | 13 | 1 | 45.8% | 91.7% |
| MiniLM cosine | 0.35 | 10 | 13 | 2 | 43.5% | 83.3% |

Both methods surfaced `quarry-tram-3`, where another shift copied the same description for a different group, and `spruce-rooftop-1`, where a different building's rescue group needed the same supplies. They both missed `pond-clinic-7` because the same unfilled need was reported 74 hours later. The model also missed the retrieved paraphrase `finch-underpass-7`. The lexical baseline led on this sample. The prototype keeps embedding suggestions for coordinator review. Organizer feedback and a representative labelled dataset would be needed to choose a method for live use.

Transformers.js 3.8.1 with one WASM thread, headless Chrome 158.0.8127.37 on Windows and a Ryzen 7 6800H. One run in a fresh browser profile at 390 px measured 43.1 s for cold model initialization and 820 ms for warm scoring of one anchor and 30 descriptions. Chromium reported about 97.6 MiB for the evaluation page and worker after scoring. This is a desktop snapshot including the page and runtime, with no mobile device, peak memory or slow-network measurement.
