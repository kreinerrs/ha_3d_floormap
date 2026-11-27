import { describe, expect, it, vi } from 'vitest';
import { HomeAssistantActionProvider } from '../src/adapters/action-adapter';
import type { HomeAssistant } from '../src/adapters/home-assistant-adapter';

describe('HomeAssistantActionProvider appliance controls', () => {
  it('calls the configured service with its target entity', async () => {
    const callService = vi.fn(async () => undefined);
    const provider = new HomeAssistantActionProvider(
      { states: {}, callService } satisfies HomeAssistant,
      { dispatchEvent: vi.fn() },
    );

    await provider.runObjectAction({
      label: 'Start',
      service: 'button.press',
      entity: 'button.dishwasher_start',
    });

    expect(callService).toHaveBeenCalledWith(
      'button',
      'press',
      { entity_id: 'button.dishwasher_start' },
    );
  });

  it('selects a program through select or input_select', async () => {
    const callService = vi.fn(async () => undefined);
    const provider = new HomeAssistantActionProvider(
      { states: {}, callService } satisfies HomeAssistant,
      { dispatchEvent: vi.fn() },
    );

    await provider.selectOption('input_select.washer_program', 'Cotton');

    expect(callService).toHaveBeenCalledWith(
      'input_select',
      'select_option',
      { entity_id: 'input_select.washer_program', option: 'Cotton' },
    );
  });

  it('rejects program controls on other entity domains', async () => {
    const provider = new HomeAssistantActionProvider(
      { states: {}, callService: vi.fn(async () => undefined) } satisfies HomeAssistant,
      { dispatchEvent: vi.fn() },
    );

    await expect(provider.selectOption('sensor.washer_program', 'Cotton'))
      .rejects.toThrow('Program selection requires a select or input_select entity');
  });
});
