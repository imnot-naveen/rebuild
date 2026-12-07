const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

const [mode, ...args] = process.argv.slice(2);
const sampleEvent = '00000000-0000-4000-8000-000000000000';

function origin(value) {
  const url = new URL(value);
  assert.equal(value, url.origin, 'Expected an origin without a trailing slash or path');
  assert(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'),
    'A public preview origin must use HTTPS');
  return url.origin;
}

async function get(url, options) {
  return fetch(url, { redirect: 'error', signal: AbortSignal.timeout(12_000), ...options });
}

async function checkPreflight(url, webOrigin, method, headers) {
  const response = await get(url, { method: 'OPTIONS', headers: {
    Origin: webOrigin, 'Access-Control-Request-Method': method,
    'Access-Control-Request-Headers': headers.join(', '),
  } });
  assert.equal(response.status, 204, `Expected a successful preflight for ${method} ${url}`);
  assert.equal(response.headers.get('access-control-allow-origin'), webOrigin);
  const methods = (response.headers.get('access-control-allow-methods') ?? '').split(',').map((s) => s.trim());
  assert(methods.includes(method), `Preflight did not allow ${method} on ${url}`);
  const allowed = (response.headers.get('access-control-allow-headers') ?? '').toLowerCase().split(',').map((s) => s.trim());
  for (const header of headers) {
    assert(allowed.includes(header), `Preflight did not allow ${header} on ${url}`);
  }
}

async function waitFor(label, check) {
  const deadline = Date.now() + 110_000;
  for (;;) {
    try {
      await check();
      console.log(`${label} verified`);
      return;
    } catch (error) {
      if (Date.now() >= deadline) throw new Error(`${label} failed: ${error.message}`);
      await delay(3000);
    }
  }
}

async function main() {
  if (mode === 'config') {
    const env = process.env;
    origin(env.WEB_ORIGIN);
    origin(env.VITE_OPERATIONS_URL);
    assert.match(env.VITE_AUTH0_DOMAIN ?? '', /^[a-z0-9.-]+\.[a-z]+$/i, 'Set the Auth0 tenant domain');
    assert(env.VITE_AUTH0_CLIENT_ID && env.VITE_AUTH0_AUDIENCE, 'Set the Auth0 client and audience');
    assert.match(env.VITE_RELIEF_EVENT_ID ?? '', /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,
      'Set the synthetic event UUID');
    assert.match(env.CF_PAGES_PROJECT ?? '', /^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Set the Pages project name');
    return;
  }

  if (mode === 'api') {
    const [api, web, version] = args;
    const apiOrigin = origin(api);
    const webOrigin = origin(web);
    assert(version, 'Expected a release version');
    await waitFor('Operations readiness and version', async () => {
      const response = await get(`${apiOrigin}/ready`);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status: 'ok', version });
    });

    const event = `${apiOrigin}/v1/events/${sampleEvent}`;
    const access = `${event}/access`;
    const writeHeaders = ['authorization', 'content-type', 'idempotency-key'];
    await checkPreflight(access, webOrigin, 'GET', ['authorization']);
    await checkPreflight(`${event}/requests`, webOrigin, 'POST', writeHeaders);
    await checkPreflight(`${event}/stock-lots/${sampleEvent}`, webOrigin, 'PATCH', writeHeaders);
    const denied = await get(access, { headers: { Origin: webOrigin } });
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get('access-control-allow-origin'), webOrigin);
    assert.equal((await get(`${apiOrigin}/internal/events/${sampleEvent}/volunteers/${sampleEvent}`)).status, 404);
    assert.equal((await get(`${apiOrigin}/internal/matching/rank`, { method: 'POST' })).status, 404);
    console.log('Operations CORS, authentication and private routing verified');
    return;
  }

  if (mode === 'web') {
    const [originArg, version] = args;
    const web = origin(originArg);
    assert(version, 'Expected a release version');
    await waitFor('Pages bundle and version', async () => {
      const marker = await get(`${web}/release.json?version=${encodeURIComponent(version)}`);
      assert.equal(marker.status, 200);
      assert.deepEqual(await marker.json(), { version });
      const index = await get(`${web}/?version=${encodeURIComponent(version)}`);
      assert.equal(index.status, 200);
      const entry = /<script\b[^>]*\bsrc="(\/assets\/[^"/]+\.js)"/.exec(await index.text())?.[1];
      assert(entry, 'Pages index has no built application script');
      for (const path of [entry, '/sw.js']) {
        const script = await get(new URL(path, web));
        assert.equal(script.status, 200);
        assert.match(script.headers.get('content-type') ?? '', /javascript/);
        await script.body?.cancel();
      }
    });
    return;
  }

  throw new Error('Expected config, api or web as the preview check');
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
