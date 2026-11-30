import fixture from './synthetic-duplicates-v1.json';
import { EMBEDDING_THRESHOLD, LEXICAL_THRESHOLD, tokenOverlap } from '../../apps/web/src/duplicate-scoring.ts';

const split = new URLSearchParams(location.search).get('split');
const output = document.querySelector('#result');

function evaluate(rows, score, threshold) {
  const suggested = rows.filter((row) => row.retrieved && row[score] >= threshold);
  const truePositives = suggested.filter((row) => row.isDuplicate);
  const falsePositives = suggested.filter((row) => !row.isDuplicate);
  const falseNegatives = rows.filter((row) => row.isDuplicate && !truePositives.includes(row));
  return {
    threshold,
    precision: suggested.length ? truePositives.length / suggested.length : null,
    recall: truePositives.length / (truePositives.length + falseNegatives.length),
    tp: truePositives.length,
    fp: falsePositives.length,
    fn: falseNegatives.length,
    falsePositives: falsePositives.map((row) => row.id),
    scoringMisses: falseNegatives.filter((row) => row.retrieved).map((row) => row.id),
  };
}

async function run() {
  if (split !== 'calibration' && split !== 'held-out') return;
  output.textContent = `Running ${split}…`;
  const incidents = fixture.incidents.filter((incident) => incident.split === split);
  const worker = new Worker(new URL('../../apps/web/src/duplicate-embeddings.worker.ts', import.meta.url), { type: 'module' });
  function score(descriptions) {
    return new Promise((resolve, reject) => {
      worker.onerror = (event) => reject(new Error(event.message));
      worker.onmessage = ({ data }) => {
        if (data.error) reject(new Error('The embedding worker could not score the fixture. Check the model asset requests.'));
        else resolve(data);
      };
      worker.postMessage(descriptions);
    });
  }

  try {
    let benchmark;
    if (split === 'calibration') {
      const descriptions = incidents.flatMap(({ anchor, pairs }) => [anchor.description, ...pairs.map((row) => row.description)]).slice(0, 31);
      const cold = await score(descriptions);
      const warm = await score(descriptions);
      const memory = await performance.measureUserAgentSpecificMemory?.().catch(() => null);
      benchmark = { coldLoadMs: cold.loadMs, warmScoreMs: warm.scoreMs, pageAndWorkerBytes: memory?.bytes };
    }

    const rows = [];
    for (const { anchor, pairs } of incidents) {
      const retrieved = pairs.filter((row) => row.category === anchor.category &&
        Math.abs(row.hoursFromAnchor) <= 72 && row.metresFromAnchor <= 3000);
      const { scores } = await score([anchor.description, ...retrieved.map((row) => row.description)]);
      for (const row of pairs) {
        const index = retrieved.indexOf(row);
        rows.push({ id: row.id, isDuplicate: row.isDuplicate, retrieved: index >= 0,
          lexical: tokenOverlap(anchor.description, row.description), embedding: scores[index] });
      }
    }
    const positives = rows.filter((row) => row.isDuplicate);
    const retrievalMisses = positives.filter((row) => !row.retrieved).map((row) => row.id);
    const lexicalThresholds = split === 'calibration' ? [0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5] : [LEXICAL_THRESHOLD];
    const embeddingThresholds = split === 'calibration' ? [0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8] : [EMBEDDING_THRESHOLD];
    const result = {
      browser: navigator.userAgent, split, pairs: rows.length, benchmark,
      retrievalRecall: (positives.length - retrievalMisses.length) / positives.length, retrievalMisses,
      lexical: lexicalThresholds.map((threshold) => evaluate(rows, 'lexical', threshold)),
      embedding: embeddingThresholds.map((threshold) => evaluate(rows, 'embedding', threshold)),
      examples: split === 'calibration' ? rows.filter(({ id }) => id === 'maple-culvert-2' || id === 'maple-culvert-5') : undefined,
    };
    output.textContent = JSON.stringify(result, null, 2);
  } finally {
    worker.terminate();
  }
}

void run().catch((error) => { output.textContent = error.message; });
