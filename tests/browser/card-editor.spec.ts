import { expect, test } from '@playwright/test';

test('card editor runs floorplan diagnostics before saving configuration', async ({ page }) => {
  await page.route('**/floorplans/diagnostics-test.json', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      schemaVersion: '3.0',
      rooms: [{ id: 'kitchen', layout: { x: 0, y: 0, width: 4, height: 3 }, connectors: [] }],
      relationships: [],
      entityPlacements: [{
        id: 'kitchen-light',
        type: 'light',
        roomId: 'kitchen',
        position: [1, 1],
      }],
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
    const editor = document.createElement('three-floorplan-card-editor') as HTMLElement & {
      setConfig(config: Record<string, unknown>): void;
    };
    editor.setConfig({
      type: 'custom:three-floorplan-card',
      floorplan: '/floorplans/diagnostics-test.json',
      rooms: ['missing-room'],
    });
    document.body.append(editor);
  });

  await expect(page.locator('.diagnostics-summary')).toContainText('1 error, 1 warning');
  await expect(page.locator('.diagnostic-list')).toContainText('Selected room "missing-room" does not exist.');
  await expect(page.locator('.diagnostic-list')).toContainText('Placement "kitchen-light" has no entity binding.');
});

test('shared bindings editor loads, saves, and exports Home Assistant storage', async ({ page }) => {
  await page.route('**/floorplans/shared-bindings-test.json', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      entityPlacements: [{ id: 'kitchen-light', type: 'light', roomId: 'kitchen', position: [1, 1] }],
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
    const shared = { bindings: { 'kitchen-light': { entity: 'light.kitchen' } } };
    const calls: Array<{ message: Record<string, unknown> }> = [];
    const editor = document.createElement('three-floorplan-card-editor') as HTMLElement & {
      hass: unknown;
      setConfig(config: Record<string, unknown>): void;
    };
    editor.hass = {
      states: {},
      callService: async () => undefined,
      callWS: async (message: Record<string, unknown>) => {
        calls.push({ message });
        if (message.type === 'ha_3d_floormap/bindings/get') return { data: shared, revision: 3 };
        shared.bindings = message.data as typeof shared.bindings;
        return { revision: 4 };
      },
    };
    editor.setConfig({
      type: 'custom:three-floorplan-card',
      floorplan: '/floorplans/shared-bindings-test.json',
      bindings_store: true,
      bindings: { 'kitchen-light': { entity: 'light.kitchen_ceiling', kind: 'light' } },
    });
    document.body.append(editor);
    (window as Window & { sharedBindingCalls?: typeof calls }).sharedBindingCalls = calls;
  });

  await page.getByText('Edit shared bindings in Home Assistant storage').click();
  await page.getByRole('button', { name: 'Load from Home Assistant' }).click();
  const editorJson = page.getByRole('textbox', { name: 'Shared bindings JSON' });
  await expect(editorJson).toHaveValue(/light\.kitchen/);
  await page.getByRole('button', { name: 'Import card-level placement bindings' }).click();
  await expect(editorJson).toHaveValue(/light\.kitchen_ceiling/);
  await expect(page.locator('.shared-message')).toContainText('Imported 1 card-level placement binding');
  await page.locator('.shared-placement-list summary').click();
  const sharedPicker = page.locator('.shared-placement-list ha-entity-picker');
  await expect(sharedPicker).toHaveCount(1);
  await sharedPicker.evaluate(element => element.dispatchEvent(new CustomEvent('value-changed', {
    detail: { value: 'light.kitchen_spot' },
  })));
  await expect(editorJson).toHaveValue(/light\.kitchen_spot/);
  await editorJson.fill(JSON.stringify({ bindings: { 'kitchen-light': { entity: 'light.kitchen_ceiling' } } }));
  await page.getByRole('button', { name: 'Save to Home Assistant' }).click();
  await expect(page.locator('.shared-message')).toContainText('Saved shared bindings (revision 4)');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download JSON backup' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('three-floorplan-bindings.json');

  const saved = await page.evaluate(() => {
    const win = window as Window & { sharedBindingCalls?: Array<{ message: Record<string, unknown> }> };
    return win.sharedBindingCalls?.find(call => call.message.type === 'ha_3d_floormap/bindings/save')?.message;
  });
  expect(saved).toMatchObject({
    revision: 3,
    data: { bindings: { 'kitchen-light': { entity: 'light.kitchen_ceiling' } } },
  });
});

test('shared bindings editor displays the Home Assistant WebSocket error details', async ({ page }) => {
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
    const editor = document.createElement('three-floorplan-card-editor') as HTMLElement & {
      hass: unknown;
      setConfig(config: Record<string, unknown>): void;
    };
    editor.hass = {
      states: {},
      callService: async () => undefined,
      callWS: async () => {
        throw { code: 'unknown_command', message: 'Unknown command.' };
      },
    };
    editor.setConfig({
      type: 'custom:three-floorplan-card',
      floorplan: '/floorplans/reference-home.json',
      bindings_store: true,
    });
    document.body.append(editor);
  });

  await page.getByText('Edit shared bindings in Home Assistant storage').click();
  await page.getByRole('button', { name: 'Load from Home Assistant' }).click();
  await expect(page.locator('.shared-message'))
    .toContainText('Unable to load shared bindings: unknown_command: Unknown command.');
});
