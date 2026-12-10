const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { rankLots } = require('../../apps/api/dist/matching/rank.js');
const { snapshot, expected } = require('../../apps/api/test/fixtures/ranking-distance-first-v1.json');

assert.deepEqual(rankLots(snapshot), expected);

const warmupBatches = 5;
const measuredBatches = 30;
const requestsPerBatch = 4;

function makeSnapshots(offerCount) {
  let seed = 20270118;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  return Array.from({ length: requestsPerBatch }, (_, request) => ({
    allocatableQuantity: (request + 1) * 16,
    candidates: Array.from({ length: offerCount }, (_, offer) => ({
      lotId: String(offer).padStart(6, '0'),
      distanceMetres: next() % 25000,
      availableQuantity: (next() >>> 16) % 128 + 1,
    })),
  }));
}

if (process.argv[2] === '--emit-inputs') {
  const offers = Number(process.argv[3]);
  assert([1000, 10000, 100000].includes(offers), 'Unsupported offer count');
  for (const { allocatableQuantity, candidates } of makeSnapshots(offers)) {
    const rows = candidates.map(({ lotId, distanceMetres, availableQuantity }) =>
      [allocatableQuantity, lotId, distanceMetres, availableQuantity].join('\t'));
    process.stdout.write(rows.join('\n') + '\n');
  }
  return;
}

function quantile(sorted, fraction) {
  return sorted[Math.ceil(sorted.length * fraction) - 1];
}

console.log(JSON.stringify({
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  warmupBatches,
  measuredBatches,
  requestsPerBatch,
}));

for (const offers of [1000, 10000, 100000]) {
  const snapshots = makeSnapshots(offers);
  const checksum = createHash('sha256');
  for (const input of snapshots) {
    checksum.update(JSON.stringify(rankLots(input)));
    checksum.update('\n');
  }

  const rankBatch = () => {
    for (const input of snapshots) rankLots(input);
  };
  for (let batch = 0; batch < warmupBatches; batch++) rankBatch();

  const latencies = [];
  let sampledPeakRssBytes = process.memoryUsage.rss();
  for (let batch = 0; batch < measuredBatches; batch++) {
    const started = performance.now();
    rankBatch();
    latencies.push(performance.now() - started);
    sampledPeakRssBytes = Math.max(sampledPeakRssBytes, process.memoryUsage.rss());
  }
  latencies.sort((left, right) => left - right);
  const totalMs = latencies.reduce((total, latency) => total + latency, 0);

  console.log(JSON.stringify({
    offers,
    p50BatchMs: quantile(latencies, 0.50),
    p95BatchMs: quantile(latencies, 0.95),
    p99BatchMs: quantile(latencies, 0.99),
    requestsPerSecond: measuredBatches * requestsPerBatch * 1000 / totalMs,
    sampledPeakRssBytes,
    rankingSha256: checksum.digest('hex'),
  }));
}
