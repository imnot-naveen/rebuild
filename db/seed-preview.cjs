const { randomUUID } = require('node:crypto');
const { Client } = require('pg');

async function transaction(connectionString, seed) {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query('BEGIN');
    const result = await seed(client);
    await client.query('COMMIT');
    return result;
  } finally {
    await client.end();
  }
}

async function main() {
  const {
    DATABASE_URL, ACCESS_DATABASE_URL, AUTH0_ISSUER, PREVIEW_EVENT_ID,
    PREVIEW_RESIDENT_SUBJECT, PREVIEW_COORDINATOR_SUBJECT, PREVIEW_VOLUNTEER_SUBJECT,
  } = process.env;
  if (!DATABASE_URL || !ACCESS_DATABASE_URL || DATABASE_URL === ACCESS_DATABASE_URL) {
    throw new Error('Set separate migration connections in DATABASE_URL and ACCESS_DATABASE_URL');
  }
  const issuer = new URL(AUTH0_ISSUER ?? '');
  if (issuer.protocol !== 'https:' || AUTH0_ISSUER !== `${issuer.origin}/`) {
    throw new Error('Set AUTH0_ISSUER to the HTTPS tenant origin with a trailing slash');
  }
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(PREVIEW_EVENT_ID ?? '')) {
    throw new Error('Set PREVIEW_EVENT_ID to the synthetic event UUID from GitHub');
  }
  const identities = [
    ['resident', PREVIEW_RESIDENT_SUBJECT],
    ['coordinator', PREVIEW_COORDINATOR_SUBJECT],
    ['volunteer', PREVIEW_VOLUNTEER_SUBJECT],
  ];
  const subjects = identities.map(([, subject]) => subject);
  if (subjects.some((subject) => !subject?.trim()) || new Set(subjects).size !== identities.length) {
    throw new Error('Set three distinct synthetic Auth0 subjects');
  }

  await transaction(DATABASE_URL, async (client) => {
    await client.query('INSERT INTO relief_event (id) VALUES ($1) ON CONFLICT (id) DO NOTHING',
      [PREVIEW_EVENT_ID]);
    await client.query(`INSERT INTO category (code, unit) VALUES ('drinking-water', 'cases')
      ON CONFLICT (code) DO NOTHING`);
    const event = await client.query('SELECT active FROM relief_event WHERE id = $1', [PREVIEW_EVENT_ID]);
    const category = await client.query("SELECT unit FROM category WHERE code = 'drinking-water'");
    if (!event.rows[0]?.active || category.rows[0]?.unit !== 'cases') {
      throw new Error('The preview event must be active and drinking-water must use cases');
    }
  });

  const volunteerId = await transaction(ACCESS_DATABASE_URL, async (client) => {
    let assignedVolunteer;
    for (const [role, subject] of identities) {
      await client.query(`INSERT INTO app_user (id, oidc_issuer, oidc_subject) VALUES ($1, $2, $3)
        ON CONFLICT (oidc_issuer, oidc_subject) DO NOTHING`, [randomUUID(), AUTH0_ISSUER, subject]);
      const { rows: [{ id }] } = await client.query(
        'SELECT id FROM app_user WHERE oidc_issuer = $1 AND oidc_subject = $2', [AUTH0_ISSUER, subject]);
      await client.query(`INSERT INTO event_member (event_id, user_id, role) VALUES ($1, $2, $3)
        ON CONFLICT (event_id, user_id) DO NOTHING`, [PREVIEW_EVENT_ID, id, role]);
      const member = await client.query('SELECT role FROM event_member WHERE event_id = $1 AND user_id = $2',
        [PREVIEW_EVENT_ID, id]);
      if (member.rows[0]?.role !== role) {
        throw new Error(`The synthetic ${role} already has a different role in the preview event`);
      }
      if (role === 'volunteer') assignedVolunteer = id;
    }
    return assignedVolunteer;
  });

  console.log(`Seeded event ${PREVIEW_EVENT_ID}. Volunteer ID for stock allocation is ${volunteerId}.`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
