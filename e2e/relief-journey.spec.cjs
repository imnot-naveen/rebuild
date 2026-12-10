const { expect, test } = require('@playwright/test');
const { signIn, withPreview } = require('./preview-fixture.cjs');

const supplies = 'drinking-water';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function submitReport(page, quantity, description) {
  const form = page.getByRole('region', { name: 'Request help' });
  await form.getByLabel('Category code').fill(supplies);
  await form.getByLabel('Unit', { exact: true }).fill('cases');
  await form.getByLabel('Quantity', { exact: true }).fill(String(quantity));
  await form.getByLabel('Description').fill(description);
  await form.getByLabel('Latitude').fill('6.927');
  await form.getByLabel('Longitude').fill('79.861');
  await button(form, 'Submit request').click();
  await expect(page.getByRole('button', { name: new RegExp(`drinking-water · ${quantity} cases`) })).toBeVisible();
}

async function verifyReport(report, reference) {
  await report.getByLabel('Review action').selectOption('verify');
  await report.getByLabel('Verified urgency').selectOption('urgent');
  await report.getByLabel('Confirmation source').selectOption('shelter_intake');
  await report.getByLabel('Confirmation reference').fill(reference);
  await report.getByLabel('Coordinator rationale').fill('Synthetic intake confirmed the need.');
  await button(report, 'Verify request').click();
  await expect(report.getByText('Request verified.')).toBeVisible();
}

test('a resident draft becomes a verified request and a fulfilled delivery', async ({ browser, request }) => {
  await withPreview(async ({ connect, operationsURL, eventId, volunteerId, operations }) => {
    const contexts = [];
    async function signedIn(role) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      contexts.push(context);
      context.setDefaultTimeout(12_000);
      const page = await context.newPage();
      await connect(page, role);
      return page;
    }

    const requestsURL = `${operationsURL}/v1/events/${eventId}/requests`;
    const requestName = /drinking-water · 8 cases/;
    const description = 'Eight cases of water for a synthetic shelter.';

    async function openReport(page, name = requestName) {
      await page.getByRole('button', { name }).click();
      return page.getByRole('region', { name: 'Request details' });
    }

    async function prepareReservation(report, amount) {
      const stock = report.getByLabel('Stock lot');
      const suggestedLot = stock.locator('optgroup[label="Suggested lots"] option');
      await expect(suggestedLot).toHaveCount(1);
      await stock.selectOption(await suggestedLot.getAttribute('value'));
      await report.getByLabel('Quantity (cases)', { exact: true }).fill(String(amount));
      await report.getByLabel('Volunteer ID').fill(volunteerId);
      await report.getByLabel('Delivery instructions (optional)').fill('Use the synthetic shelter entrance.');
    }

    async function reserve(report, amount) {
      await prepareReservation(report, amount);
      await button(report, 'Reserve stock').click();
      await expect(report.getByText(new RegExp(`Reserved ${amount} cases`))).toBeVisible();
    }

    async function deliver(volunteer, amount) {
      await volunteer.getByRole('button', { name: /Assigned · 0 delivered/ }).click();
      const assignment = volunteer.getByRole('region', { name: 'Assignment details' });
      await expect(assignment.getByText('General area (latitude, longitude)')).toBeVisible();
      await expect(assignment.getByText('Delivery instructions')).toHaveCount(0);
      await button(assignment, 'Accept assignment').click();
      await expect(assignment.getByText('Use the synthetic shelter entrance.')).toBeVisible();
      await button(assignment, 'Start transit').click();
      await assignment.getByLabel('Quantity delivered (cases)').fill(String(amount));
      await button(assignment, 'Record delivery').click();
      await expect(assignment.getByText('Delivery recorded.')).toBeVisible();
    }

    try {
      await test.step('save offline, recover after reload and retry a lost response', async () => {
        const resident = await signedIn('resident');
        await expect.poll(() => resident.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
        const form = resident.getByRole('region', { name: 'Request help' });
        await resident.context().setOffline(true);
        await form.getByLabel('Category code').fill(supplies);
        await form.getByLabel('Unit').fill('cases');
        await form.getByLabel('Quantity', { exact: true }).fill('8');
        await form.getByLabel('Description').fill(description);
        await form.getByLabel('Latitude').fill('6.927');
        await form.getByLabel('Longitude').fill('79.861');
        await button(form, 'Save draft').click();
        await expect(form.getByText('Draft saved on this device.')).toBeVisible();
        await resident.reload();
        await expect(resident.getByText(/Reconnect and sign in to open your saved draft/)).toBeVisible();
        // The synthetic login fixture only handles interactive Auth0 redirects.
        await resident.context().clearCookies();
        await resident.context().setOffline(false);
        await signIn(resident);
        await expect(form.getByLabel('Description')).toHaveValue(description);

        const submissions = [];
        await resident.route(requestsURL, async (route) => {
          const outgoing = route.request();
          if (outgoing.method() !== 'POST') return route.continue();
          submissions.push({ key: outgoing.headers()['idempotency-key'], body: outgoing.postData() });
          if (submissions.length !== 1) return route.continue();
          const response = await route.fetch();
          expect(response.status()).toBe(201);
          await route.abort();
        });
        await button(form, 'Submit request').click();
        await expect(form.getByRole('alert')).toBeVisible();
        await button(form, 'Retry submission').click();
        await expect(resident.getByRole('button', { name: requestName })).toBeVisible();
        expect(submissions).toHaveLength(2);
        expect(submissions[0].key).toBeTruthy();
        expect(submissions[1]).toEqual(submissions[0]);
        expect((await operations.query('SELECT id FROM assistance_request')).rowCount).toBe(1);
      });

      const [coordinator, stranger] = await Promise.all([
        signedIn('coordinator'), signedIn('other-resident'),
      ]);
      await test.step('verify as coordinator and check access boundaries', async () => {
        await expect(stranger.getByRole('heading', { name: 'My requests' })).toBeVisible();
        await expect(stranger.getByText('You have no requests for this event yet.')).toBeVisible();
        const response = await request.get(requestsURL);
        expect(response.status()).toBe(401);
        const report = await openReport(coordinator);
        await expect(report.getByText(description)).toBeVisible();
        await verifyReport(report, 'SYNTHETIC-8');
      });

      await test.step('allocate, partially deliver, cancel and fulfil the outstanding need', async () => {
        await submitReport(stranger, 6, 'Six cases for another synthetic shelter.');
        await button(coordinator, 'Inventory').click();
        const inventory = coordinator.getByRole('region', { name: 'Inventory' });
        await inventory.getByLabel('Category code').fill(supplies);
        await inventory.getByLabel('Unit', { exact: true }).fill('cases');
        await inventory.getByLabel('Received quantity').fill('8');
        await inventory.getByLabel('Latitude').fill('6.927');
        await inventory.getByLabel('Longitude').fill('79.861');
        await button(inventory, 'Add stock').click();
        await expect(inventory.getByRole('button', { name: /drinking-water/ })).toBeVisible();
        await button(coordinator, 'Requests').click();
        const competingCoordinator = await signedIn('coordinator');
        const competingReport = await openReport(competingCoordinator, /drinking-water · 6 cases/);
        await verifyReport(competingReport, 'SYNTHETIC-6');
        await prepareReservation(competingReport, 6);

        const report = coordinator.getByRole('region', { name: 'Request details' });
        await reserve(report, 8);
        await button(competingReport, 'Reserve stock').click();
        await expect(competingReport.getByRole('alert')).toContainText('Available stock is 0');
        await button(competingReport, 'Refresh stock lots').click();
        await expect(competingReport.getByText('No nearby stock suggestions.')).toBeVisible();
        await expect(competingReport.getByLabel('Stock lot').locator('option', { hasText: '0 cases available' })).toHaveCount(1);
        expect((await operations.query('SELECT id FROM assignment')).rowCount).toBe(1);

        const volunteer = await signedIn('volunteer');
        await deliver(volunteer, 5);

        await button(coordinator, 'Assignments').click();
        await coordinator.getByRole('button', { name: /drinking-water · 8 cases/ }).click();
        const assignment = coordinator.getByRole('region', { name: 'Assignment details' });
        await expect(assignment.getByText('5 cases', { exact: true })).toBeVisible();
        await assignment.getByLabel('Cancellation reason').fill('Synthetic route changed.');
        await button(assignment, 'Cancel assignment').click();
        await expect(assignment.getByText('Assignment cancelled.')).toBeVisible();

        await button(coordinator, 'Requests').click();
        await coordinator.getByRole('button', { name: requestName }).click();
        await openReport(coordinator);
        await reserve(report, 3);
        await volunteer.getByLabel('Assignment state').selectOption('assigned');
        await deliver(volunteer, 3);
      });

      const resident = await signedIn('resident');
      const report = await openReport(resident);
      await expect(report.getByText('8 of 8 cases delivered · Fulfilled')).toBeVisible();
      await expect(report.getByText(/SYNTHETIC-8/)).toHaveCount(0);
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
    }
  });
});

test('manual review survives an unavailable model and a stale coordinator view', async ({ browser }) => {
  await withPreview(async ({ connect, operations }) => {
    const contexts = [];
    async function signedIn(role) {
      const context = await browser.newContext({ viewport: { width: 320, height: 720 }, serviceWorkers: 'block' });
      contexts.push(context);
      context.setDefaultTimeout(12_000);
      const page = await context.newPage();
      await connect(page, role);
      return page;
    }

    try {
      const resident = await signedIn('resident');
      await submitReport(resident, 4, 'Four cases for a synthetic shelter.');
      const otherResident = await signedIn('other-resident');
      await submitReport(otherResident, 3, 'Three cases for the nearby synthetic shelter.');
      const [coordinator, staleCoordinator] = await Promise.all([signedIn('coordinator'), signedIn('coordinator')]);

      const reportName = /drinking-water · 4 cases/;
      const detail = coordinator.getByRole('region', { name: 'Request details' });
      const staleDetail = staleCoordinator.getByRole('region', { name: 'Request details' });
      const nearbyReportButton = coordinator.getByRole('button', { name: /drinking-water · 3 cases/ });
      await expect(nearbyReportButton).toBeVisible();
      await coordinator.getByLabel('Verified urgency').focus();
      await coordinator.keyboard.press('Tab');
      await expect(nearbyReportButton).toBeFocused();
      await coordinator.keyboard.press('Tab');
      const reportButton = coordinator.getByRole('button', { name: reportName });
      await expect(reportButton).toBeFocused();
      await expect(reportButton).toHaveCSS('outline-width', '3px');
      await coordinator.keyboard.press('Enter');
      await expect(detail.getByRole('heading', { name: 'Request details' })).toBeFocused();
      await staleCoordinator.getByRole('button', { name: reportName }).click();
      await staleDetail.getByLabel('Question for the resident').fill('This stale question should never be saved.');

      await coordinator.context().route(/\/assets\/duplicate-embeddings\.worker-[^/]+\.js$/, (route) => route.abort());
      await button(detail, 'Find possible duplicates').click();
      await expect(detail.getByRole('alert')).toHaveText('Suggestions are unavailable. You can still review this request manually.');
      await detail.getByLabel('Question for the resident').fill('Which entrance should the volunteer use?');
      await button(detail, 'Ask for clarification').click();
      await expect(detail.getByText('Clarification requested.', { exact: true })).toBeVisible();

      await button(staleDetail, 'Ask for clarification').click();
      await expect(staleDetail.getByRole('alert')).toContainText('version has changed');
      await expect(button(staleDetail, 'Ask for clarification')).toBeDisabled();
      await button(staleDetail, 'Refresh request details').click();
      await expect(staleDetail.getByText('Which entrance should the volunteer use?')).toBeVisible();

      await resident.getByRole('button', { name: reportName }).click();
      const residentDetail = resident.getByRole('region', { name: 'Request details' });
      await expect(residentDetail.getByText('Which entrance should the volunteer use?')).toBeVisible();
      await residentDetail.getByLabel('Your reply').fill('Use the north entrance.');
      await button(residentDetail, 'Send reply').click();
      await expect(residentDetail.getByText('Reply sent. The request is back in review.')).toBeVisible();
      await expect(residentDetail.getByText('Use the north entrance.')).toBeVisible();
      const history = await operations.query('SELECT action FROM request_activity ORDER BY request_version');
      expect(history.rows.map(({ action }) => action)).toEqual(['clarify', 'reply']);
      for (const page of [resident, coordinator]) {
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      }
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
    }
  });
});
