import { expect, test } from '@playwright/test';

test('room controls show bound entities and call configured quick actions', async ({ page }) => {
  await page.route('**/floorplans/room-actions-test.json', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      schemaVersion: '3.0',
      id: 'room-actions-test',
      name: 'Room actions test',
      rooms: [{
        id: 'kitchen',
        name: 'Kitchen',
        type: 'kitchen',
        layout: { x: 0, y: 0, width: 4, height: 3 },
        connectors: [{
          id: 'kitchen-window',
          roomId: 'kitchen',
          side: 'top',
          type: 'window',
          offset: 2,
          width: 1,
        }],
      }],
      relationships: [],
      entityPlacements: [
        { id: 'kitchen-light', type: 'light', roomId: 'kitchen', position: [1, 1] },
        { id: 'kitchen-blind', type: 'cover', connectorId: 'kitchen-window' },
      ],
    }),
  }));
  await page.goto('/');
  await page.evaluate(async () => {
    document.querySelector<HTMLElement>('#app')!.style.display = 'none';
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.type = 'module';
      script.src = '/src/card/register-card.ts';
      script.addEventListener('load', () => resolve(), { once: true });
      script.addEventListener('error', () => reject(new Error('Card module did not load')), { once: true });
      document.head.append(script);
    });

    const calls: Array<{ domain: string; service: string; data: Record<string, unknown> }> = [];
    const card = document.createElement('three-floorplan-card') as HTMLElement & {
      hass: unknown;
      setConfig(config: Record<string, unknown>): void;
    };
    card.hass = {
      states: {
        'light.kitchen': {
          entity_id: 'light.kitchen',
          state: 'off',
          attributes: { friendly_name: 'Kitchen ceiling' },
        },
        'cover.kitchen_blind': {
          entity_id: 'cover.kitchen_blind',
          state: 'closed',
          attributes: { friendly_name: 'Kitchen blind' },
        },
        'script.good_night': {
          entity_id: 'script.good_night',
          state: 'off',
          attributes: { friendly_name: 'Good night' },
        },
      },
      callService: async (domain: string, service: string, data: Record<string, unknown>) => {
        calls.push({ domain, service, data });
      },
    };
    card.setConfig({
      type: 'custom:three-floorplan-card',
      floorplan: '/floorplans/room-actions-test.json',
      bindings: {
        'kitchen-light': { entity: 'light.kitchen', kind: 'light' },
        'kitchen-blind': { entity: 'cover.kitchen_blind', kind: 'cover' },
      },
      room_actions: {
        kitchen: [{
          label: 'Good night',
          service: 'script.turn_on',
          entity: 'script.good_night',
        }],
      },
    });
    document.body.append(card);
    (window as Window & { roomActionCalls?: typeof calls }).roomActionCalls = calls;
  });

  const card = page.locator('three-floorplan-card');
  await expect(card.locator('.status')).toBeHidden();
  await card.evaluate(element => {
    const renderer = Reflect.get(element, 'renderer') as {
      roomSelectionHandler?: (roomId: string, action: string) => void;
    };
    renderer.roomSelectionHandler?.('kitchen', 'inspect');
  });

  const roomPanel = card.locator('.room-controls');
  await expect(roomPanel).toBeVisible();
  await expect(roomPanel).toContainText('Kitchen ceiling');
  await expect(roomPanel).toContainText('Kitchen blind');
  await expect(roomPanel.getByRole('button', { name: 'Good night' })).toBeVisible();
  await roomPanel.getByRole('button', { name: 'Turn on Kitchen ceiling' }).click();
  await roomPanel.getByRole('button', { name: 'Open Kitchen blind' }).click();
  await roomPanel.getByRole('button', { name: 'Good night' }).click();

  const calls = await page.evaluate(() =>
    (window as Window & { roomActionCalls?: Array<{ domain: string; service: string; data: Record<string, unknown> }> })
      .roomActionCalls);
  expect(calls).toEqual([
    { domain: 'light', service: 'toggle', data: { entity_id: 'light.kitchen' } },
    { domain: 'cover', service: 'open_cover', data: { entity_id: 'cover.kitchen_blind' } },
    { domain: 'script', service: 'turn_on', data: { entity_id: 'script.good_night' } },
  ]);
});
