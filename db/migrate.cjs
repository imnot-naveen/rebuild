const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { Client } = require('pg');

const migrations = {
  operations: [
    '001-resident-requests.sql', '002-request-review.sql', '003-stock-lots.sql',
    '004-assignments.sql', '005-stock-adjustments.sql', '006-stock-matching.sql',
    '007-delivery-records.sql', '008-assignment-audit.sql', '009-duplicate-candidates.sql',
  ],
  access: ['001-resident-membership.sql'],
};

async function migrate(connectionString, service) {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '30s'");
    await client.query('SELECT pg_advisory_xact_lock(130115, 1)');
    if (service === 'operations') {
      await client.query('CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public');
    }
    await client.query('CREATE TABLE IF NOT EXISTS rebuild_migration (name text PRIMARY KEY)');
    const applied = await client.query('SELECT name FROM rebuild_migration');
    const appliedNames = new Set(applied.rows.map(({ name }) => name));
    for (const name of migrations[service]) {
      if (appliedNames.has(name)) continue;
      await client.query(await readFile(join(__dirname, 'migrations', service, name), 'utf8'));
      await client.query('INSERT INTO rebuild_migration (name) VALUES ($1)', [name]);
    }
    await client.query('COMMIT');
  } finally {
    await client.end();
  }
}

async function main() {
  const operations = process.env.DATABASE_URL;
  const access = process.env.ACCESS_DATABASE_URL;
  if (!operations || !access || operations === access) {
    throw new Error('Configure separate DATABASE_URL and ACCESS_DATABASE_URL connections');
  }
  await migrate(operations, 'operations');
  await migrate(access, 'access');
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { migrate };
