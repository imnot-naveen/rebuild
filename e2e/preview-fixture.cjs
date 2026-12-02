const { randomUUID } = require('node:crypto');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { expect } = require('@playwright/test');
const { NestFactory } = require('@nestjs/core');
const { exportJWK, generateKeyPair, SignJWT } = require('jose');
const { Pool } = require('pg');
const { migrate } = require('../db/migrate.cjs');
const { AccessModule } = require('../apps/api/dist/access/access.module');
const { createOperationsApp } = require('../apps/api/dist/main');
const { MatchingModule } = require('../apps/api/dist/matching/matching.module');

const issuer = 'https://rebuild-e2e.example/';
const audience = 'https://api.rebuild-e2e.example';
const clientId = 'synthetic-spa';
const webOrigin = 'http://127.0.0.1:4173';

async function withPreview(run) {
  const cleanups = [];
  const env = { ...process.env };

  async function database(connection, service) {
    if (!connection) throw new Error('Set DATABASE_URL and ACCESS_DATABASE_URL for test databases');
    const admin = new Pool({ connectionString: connection });
    cleanups.push(() => admin.end());
    const schema = `e2e_${randomUUID().replaceAll('-', '')}`;
    await admin.query(`CREATE SCHEMA ${schema}`);
    cleanups.push(() => admin.query(`DROP SCHEMA ${schema} CASCADE`));
    const url = new URL(connection);
    url.searchParams.set('options', `-c search_path=${schema},public`);
    await migrate(url.href, service);
    const pool = new Pool({ connectionString: url.href });
    cleanups.push(() => pool.end());
    return { url: url.href, pool };
  }

  async function listen(app) {
    cleanups.push(() => app.close());
    await app.listen(0, '127.0.0.1');
    return app.getUrl();
  }

  try {
    const operations = await database(env.DATABASE_URL, 'operations');
    const access = await database(env.ACCESS_DATABASE_URL, 'access');
    const eventId = randomUUID();
    const volunteerId = randomUUID();
    await operations.pool.query('INSERT INTO relief_event (id) VALUES ($1)', [eventId]);
    await operations.pool.query("INSERT INTO category (code, unit) VALUES ('drinking-water', 'cases')");
    for (const role of ['resident', 'coordinator', 'volunteer', 'other-resident']) {
      const id = role === 'volunteer' ? volunteerId : randomUUID();
      await access.pool.query('INSERT INTO app_user VALUES ($1, $2, $3)', [id, issuer, role]);
      await access.pool.query('INSERT INTO event_member VALUES ($1, $2, $3)',
        [eventId, id, role === 'other-resident' ? 'resident' : role]);
    }

    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const kid = 'e2e';
    const jwk = { ...await exportJWK(publicKey), kid, alg: 'RS256' };
    const realFetch = globalThis.fetch;
    globalThis.fetch = (input, ...options) => String(input) === `${issuer}.well-known/jwks.json`
      ? Promise.resolve(Response.json({ keys: [jwk] }))
      : realFetch(input, ...options);
    cleanups.push(() => { globalThis.fetch = realFetch; });

    Object.assign(process.env, {
      DATABASE_URL: operations.url, ACCESS_DATABASE_URL: access.url,
      AUTH0_ISSUER: issuer, AUTH0_AUDIENCE: audience, ACCESS_INTERNAL_KEY: randomUUID(),
      MATCHING_INTERNAL_KEY: randomUUID(), WEB_ORIGIN: webOrigin,
    });
    process.env.ACCESS_URL = await listen(await NestFactory.create(AccessModule, { logger: false }));
    process.env.MATCHING_URL = await listen(await NestFactory.create(MatchingModule, { logger: false }));
    const operationsURL = await listen(await createOperationsApp(false));
    Object.assign(process.env, {
      VITE_AUTH0_DOMAIN: new URL(issuer).host, VITE_AUTH0_CLIENT_ID: clientId,
      VITE_AUTH0_AUDIENCE: audience, VITE_RELIEF_EVENT_ID: eventId, VITE_OPERATIONS_URL: operationsURL,
    });

    const outDir = await mkdtemp(join(tmpdir(), 'rebuild-e2e-'));
    cleanups.push(() => rm(outDir, { recursive: true }));
    const { build, preview } = await import('vite');
    const viteConfig = { root: resolve(__dirname, '../apps/web'), build: { outDir }, logLevel: 'error' };
    await build(viteConfig);
    const web = await preview({ ...viteConfig, preview: { host: '127.0.0.1', port: 4173, strictPort: true } });
    cleanups.push(() => web.close());

    function sign(subject, tokenAudience, claims) {
      return new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid })
        .setIssuer(issuer).setAudience(tokenAudience).setSubject(subject).setIssuedAt()
        .setExpirationTime('10m').sign(privateKey);
    }

    async function connect(page, role) {
      let nonce;
      await page.route(`${issuer}authorize?*`, async (route) => {
        const request = new URL(route.request().url());
        nonce = request.searchParams.get('nonce');
        const callback = new URL(webOrigin);
        callback.searchParams.set('code', 'synthetic-code');
        callback.searchParams.set('state', request.searchParams.get('state'));
        await route.fulfill({ status: 302, headers: { location: callback.href } });
      });
      await page.route(`${issuer}oauth/token`, async (route) => {
        const headers = {
          'Access-Control-Allow-Origin': webOrigin, 'Access-Control-Allow-Headers': '*',
          'Access-Control-Allow-Methods': 'POST',
        };
        if (route.request().method() === 'OPTIONS') {
          await route.fulfill({ status: 204, headers });
          return;
        }
        await route.fulfill({ headers, json: {
          access_token: await sign(role, audience, {}),
          id_token: await sign(role, clientId, { nonce, name: role }),
          scope: 'openid profile email', token_type: 'Bearer', expires_in: 600,
        } });
      });
      await page.goto(webOrigin);
      await signIn(page);
    }

    await run({ connect, operationsURL, eventId, volunteerId, operations: operations.pool });
  } finally {
    const failures = [];
    for (const cleanup of cleanups.reverse()) {
      try { await cleanup(); } catch (error) { failures.push(error); }
    }
    for (const name of Object.keys(process.env)) {
      if (!(name in env)) delete process.env[name];
    }
    Object.assign(process.env, env);
    if (failures.length) throw new AggregateError(failures, 'Could not clean up browser fixture');
  }
}

async function signIn(page) {
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
}

module.exports = { withPreview, signIn };
