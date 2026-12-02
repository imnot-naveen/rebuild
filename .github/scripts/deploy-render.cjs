const assert = require('node:assert/strict');
const { appendFile } = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');

const { IMAGE, RENDER_API_KEY, RENDER_SERVICE_ID, GITHUB_STEP_SUMMARY } = process.env;

async function render(path, options) {
  const response = await fetch(`https://api.render.com/v1/services/${RENDER_SERVICE_ID}/deploys${path}`, {
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${RENDER_API_KEY}`, 'Content-Type': 'application/json' },
    ...options,
  });
  if (!response.ok) throw new Error(`Render ${options?.method ?? 'GET'} returned HTTP ${response.status}`);
  return response.json();
}

async function record(message) {
  console.log(message);
  if (GITHUB_STEP_SUMMARY) await appendFile(GITHUB_STEP_SUMMARY, `${message}\n`);
}

async function main() {
  assert(RENDER_API_KEY, 'Set PREVIEW_RENDER_API_KEY in the preview environment');
  assert.match(RENDER_SERVICE_ID ?? '', /^srv-[a-z0-9]+$/i, 'Set the Render service ID');
  assert.match(IMAGE ?? '', /^ghcr\.io\/[a-z0-9_.\/-]+@sha256:[a-f0-9]{64}$/, 'Expected a GHCR digest');

  const [previous] = await render('?status=live&limit=1');
  if (previous?.deploy) {
    const { id, image } = previous.deploy;
    await record(`Previous Render deploy ${id} (${image?.ref ?? 'image unavailable'}, ${image?.sha ?? 'digest unavailable'}).`);
  }

  const { id } = await render('', { method: 'POST', body: JSON.stringify({ imageUrl: IMAGE }) });
  assert.match(id ?? '', /^dep-[a-z0-9]+$/i, 'Render did not return a deploy ID');
  await record(`Render accepted deploy ${id} for ${IMAGE}.`);
  const active = new Set(['created', 'queued', 'build_in_progress', 'pre_deploy_in_progress', 'update_in_progress']);
  const deadline = Date.now() + 9 * 60_000;
  while (Date.now() < deadline) {
    const { status, image } = await render(`/${id}`);
    if (status === 'live') {
      const digest = IMAGE.split('@')[1];
      assert(image?.ref === IMAGE || image?.sha === digest, 'Render reported a different image digest');
      await record(`Render deploy ${id} is live.`);
      return;
    }
    if (!active.has(status)) throw new Error(`Render deploy ${id} ended with status ${status}`);
    await delay(5000);
  }
  throw new Error(`Render deploy ${id} did not become live within nine minutes`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
