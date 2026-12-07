# Synthetic public preview

**7 December 2026 — local preview only.** Naveen chose to keep the demo local. The hosted setup below is on hold. Keep `PREVIEW_ENABLED` unset. Render can charge for excess outbound bandwidth on the current workspace with a card on file, even with a $0 build spend limit. [Render Free service limits](https://render.com/docs/free#monthly-usage-limits)

The planned hosted preview uses Cloudflare Pages for the PWA, Render for the API, Neon for the separate Operations and Access databases, and Auth0 for invited synthetic accounts. In the Linux preview container, Relief Operations is public and Access and Matching listen on loopback. The demo uses fictional reports, locations, confirmation references and stock.

## Provider setup

- Create two Neon PostgreSQL databases with separate credentials for Operations and Access. Use direct TLS connections for migrations and install PostGIS in the Operations database. Give the application roles access to the tables and sequences they use, including default privileges for objects created by later migrations. Keep the migration credentials in GitHub and the application credentials in Render. [Neon plans](https://neon.com/docs/introduction/plans) · [PostGIS on Neon](https://neon.com/docs/extensions/postgis)
- Create a Cloudflare Pages Direct Upload project using `main` as the production branch. Use its canonical HTTPS origin in Auth0, Render and GitHub. Pages has a 25 MiB asset limit per file. [Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) · [Pages limits](https://developers.cloudflare.com/pages/platform/limits/)
- Register the preview SPA and RS256 API in Auth0. Add the Pages home URL with a trailing slash to **Allowed Callback URLs** and **Allowed Logout URLs**, and add its origin to **Allowed Web Origins**. Use a dedicated preview application and synthetic demo accounts. Seed their exact issuer and subject as Access members for the synthetic event. [Auth0 React SDK](https://auth0.com/docs/libraries/auth0-react)
- After GitHub has published its first image, create a Render Free web service from the GHCR image under `ghcr.io/imnot-naveen/rebuild/preview`. If the package is private, configure Render with a read-only registry credential. Set its health check to `/health` so the routine liveness poll avoids waking Neon. Render Free has 750 shared monthly instance hours, sleeps after 15 minutes idle and cannot receive private-network traffic. Confirm remaining workspace quota and account billing settings before enabling deployment. [Render free services](https://render.com/docs/free) · [Image-backed services](https://render.com/docs/deploying-an-image)

Configure the Render service environment with the two runtime connection strings `DATABASE_URL` and `ACCESS_DATABASE_URL`, `AUTH0_ISSUER` with its trailing slash, `AUTH0_AUDIENCE`, `WEB_ORIGIN` and distinct random `ACCESS_INTERNAL_KEY` and `MATCHING_INTERNAL_KEY` values. Render supplies `PORT`. The image supplies `REBUILD_VERSION` from the commit that produced it.

## GitHub release settings

Create the `preview` environment and restrict deployments to `main` where the repository settings allow it. Keep the repository variable `PREVIEW_ENABLED` unset while provisioning. CI still publishes the tested image to GHCR on `main`.

| GitHub setting | Value |
| --- | --- |
| Environment variables `PREVIEW_AUTH0_DOMAIN`, `PREVIEW_AUTH0_CLIENT_ID`, `PREVIEW_AUTH0_AUDIENCE` | Public SPA domain, client ID and API identifier |
| Environment variable `PREVIEW_EVENT_ID` | UUID of the synthetic event |
| Environment variables `PREVIEW_OPERATIONS_URL`, `PREVIEW_WEB_ORIGIN` | Canonical HTTPS origins with no trailing slash |
| Environment variables `PREVIEW_RENDER_SERVICE_ID`, `PREVIEW_CLOUDFLARE_ACCOUNT_ID`, `PREVIEW_PAGES_PROJECT` | Provider resource identifiers |
| Environment secrets `PREVIEW_MIGRATION_DATABASE_URL`, `PREVIEW_MIGRATION_ACCESS_DATABASE_URL` | Direct TLS connection strings with migration access to the two preview databases |
| Environment secrets `PREVIEW_RENDER_API_KEY`, `PREVIEW_CLOUDFLARE_API_TOKEN` | Render deploy and read access for the service and a Cloudflare token with Pages edit access for the account |
| Repository variable `PREVIEW_ENABLED` | Set to `true` when the preview environment and providers are ready |

Run CI with **Run workflow** on `main` for the first release. The pipeline applies migrations from the verified image, polls Render's deployment status, verifies the API revision and private routing, then deploys and verifies the Pages bundle. Watch the run summary for the public revision, digest and previous Render deployment. A provider failure makes the job fail. The first image-backed Render bootstrap can remain unhealthy until the deployment job creates the schemas.

## Synthetic seed and hosted acceptance

After the migrations run, execute `node db/seed-preview.cjs` from a checkout with the npm dependencies installed. Set `DATABASE_URL` and `ACCESS_DATABASE_URL` in that shell to the direct preview migration connections. Set `AUTH0_ISSUER` to the tenant HTTPS origin with a trailing slash and use the GitHub `PREVIEW_EVENT_ID`. Set `PREVIEW_RESIDENT_SUBJECT`, `PREVIEW_COORDINATOR_SUBJECT` and `PREVIEW_VOLUNTEER_SUBJECT` to the exact Auth0 user IDs of the three synthetic accounts.

The seed creates the active event, the `drinking-water` category in `cases`, and the three Access memberships. Repeating it preserves the existing IDs. It stops on a conflicting event, unit or role. Save the printed volunteer UUID for the coordinator's **Volunteer ID** field.

1. From the Pages production URL, sign in as the resident and submit a fictional request for eight cases of drinking water. Confirm the request persists in **My requests** after reload.
2. In a separate browser session, sign in as the coordinator. Verify the request with a fictional confirmation reference, add eight cases of stock near the report, and reserve them for the seeded volunteer.
3. Sign in as the volunteer in a third session. Accept the assignment, start transit and record delivery of eight cases.
4. Reopen the report as the resident and confirm it displays **8 of 8 cases delivered · Fulfilled**. Record the Pages URL, API and Pages SHAs, Render deploy ID and Pages production deployment ID. After Render has idled for at least 15 minutes, time the first successful `/ready` response and check sign-in again.

## Failed release and rollback

Migrations are tracked by filename and run under a PostgreSQL transaction lock in each database. Keep released migrations immutable. Schema changes must work with the current and previous image. Run destructive changes as a later release after the previous image no longer needs the old schema.

The first successful release establishes the baseline for rollback. Use the previous successful run summary and GHCR digest to identify the Render rollback target. Confirm that it can still read and write the migrated schema. Set `PREVIEW_ENABLED` to `false` and let any active deployment finish before rolling back. Roll back Render to the previous compatible deploy, then roll Pages back to the matching production deployment. Keep both digests in GHCR until the new release is accepted and retain the migration history. Check `/ready` and `/release.json` against the restored commit, both hosted URLs and a signed-in synthetic account. [Render rollbacks](https://render.com/docs/rollbacks) · [Pages rollbacks](https://developers.cloudflare.com/pages/configuration/rollbacks/)
