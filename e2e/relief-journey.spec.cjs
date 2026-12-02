const { expect, test } = require('@playwright/test');
const { signIn, withPreview } = require('./preview-fixture.cjs');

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
    const supplies = 'drinking-water';
    const requestName = /drinking-water · 8 cases/;
    const description = 'Eight cases of water for a synthetic shelter.';
    const button = (page, name) => page.getByRole('button', { name, exact: true });

    async function openReport(page) {
      await page.getByRole('button', { name: requestName }).click();
      return page.getByRole('region', { name: 'Request details' });
    }

    async function reserve(report, amount) {
      const stock = report.getByLabel('Stock lot');
      const suggestedLot = stock.locator('optgroup[label="Suggested lots"] option');
      await expect(suggestedLot).toHaveCount(1);
      await stock.selectOption(await suggestedLot.getAttribute('value'));
      await report.getByLabel('Quantity (cases)', { exact: true }).fill(String(amount));
      await report.getByLabel('Volunteer ID').fill(volunteerId);
      await report.getByLabel('Delivery instructions (optional)').fill('Use the synthetic shelter entrance.');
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
        await resident.context().clearCookies();
        await resident.reload();
        await expect(resident.getByText(/Reconnect and sign in to open your saved draft/)).toBeVisible();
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
        await report.getByLabel('Review action').selectOption('verify');
        await report.getByLabel('Verified urgency').selectOption('urgent');
        await report.getByLabel('Confirmation source').selectOption('shelter_intake');
        await report.getByLabel('Confirmation reference').fill('SYNTHETIC-8');
        await report.getByLabel('Coordinator rationale').fill('Synthetic intake confirmed eight cases.');
        await button(report, 'Verify request').click();
        await expect(report.getByText('Request verified.')).toBeVisible();
      });

      await test.step('allocate, partially deliver, cancel and fulfil the outstanding need', async () => {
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
        const report = coordinator.getByRole('region', { name: 'Request details' });
        await reserve(report, 8);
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
