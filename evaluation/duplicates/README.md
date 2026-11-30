# R09 duplicate-report evaluation

[Synthetic pairs](synthetic-duplicates-v1.json) contains 96 English pairs across 12 fictional incidents. The eight calibration incidents contribute 64 pairs and the four held-out incidents contribute 32. Each incident uses a distinct scenario and stays in one split with its anchor and wording variants. Keep the file fixed when comparing scoring policies.

## Labels and retrieval

An `isDuplicate` label means the two reports ask to fulfil the same outstanding need for the same recipient or group and delivery episode. The synthetic `evidence` field records the independent confirmation used to assign the label. Some distinct needs share wording, location, category and quantity. Some repeats use different wording or were filed from another intake point. The set deliberately includes same-shelter hard negatives and a few duplicate pairs outside the demo retrieval window.

Use `description` as the only text input. `category`, `hoursFromAnchor` and `metresFromAnchor` represent data available to retrieval. The latter two are the candidate's signed time difference in hours and geographic distance in metres. `isDuplicate` and `evidence` are evaluation data. The pair fixture measures the category, time and distance gates and text scoring. Candidate caps and event and role boundaries are exercised in the API suite.

## Pinned model and preprocessing

- Use `Xenova/all-MiniLM-L6-v2` at `751bff37182d3f1213fa05d7196b954e230abad9` for both the model and tokenizer. Use the `q8` variant (`onnx/model_quantized.onnx`) with the WASM backend in a coordinator browser worker. The repository lists the model weights at about 23 MB. [Pinned model files](https://huggingface.co/Xenova/all-MiniLM-L6-v2/tree/751bff37182d3f1213fa05d7196b954e230abad9/onnx)
- Normalize descriptions to Unicode NFC, trim leading and trailing whitespace, and collapse consecutive whitespace to one space. Preserve punctuation, numbers and casing before tokenization. Limit model input to 256 tokens including special tokens, use attention-mask mean pooling and L2-normalize the embedding. [Model card](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) · [Pinned Transformers.js example](https://huggingface.co/Xenova/all-MiniLM-L6-v2/tree/751bff37182d3f1213fa05d7196b954e230abad9)
- Keep report text and embeddings in memory in the coordinator tab and its worker. External requests fetch static model assets. Keep report data out of persistent model caches and preserve the manual review form when initialization or inference fails.

## Calibration exercise

1. Use token-set Jaccard similarity as the lexical baseline. Lowercase the preprocessed descriptions and tokenize on Unicode letters and numbers. Compare it with the dot product of the normalized embeddings, which is cosine similarity. Apply the same retrieval gates to both methods.
2. Decide how to trade precision against recall before looking at held-out results. The calibration pairs include a copied report from a different household and several low-overlap repeats. Use those cases to explain what a similarity threshold can and cannot resolve, then lock one threshold per method using calibration scores only.
3. On the held-out incidents, record retrieval recall, precision, recall and the true-positive, false-positive and false-negative counts for each method. Include retrieval misses in end-to-end recall and distinguish them from misses caused by scoring. Review concrete false positives and false negatives by pair ID.
4. Record the exact Transformers.js version and browser/device, cold model initialization time, warm scoring time and memory for a 30-candidate batch. Run the review workflow with model loading blocked, and use the existing authorized review action to link a confirmed related report.
