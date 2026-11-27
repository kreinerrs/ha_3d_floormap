import type { ActionProvider } from '../core/types';
import type { ObjectControlAction } from '../core/objects';
import type { HomeAssistant } from './home-assistant-adapter';

export class HomeAssistantActionProvider implements ActionProvider {
  constructor(private hass: HomeAssistant, private host: Pick<HTMLElement, 'dispatchEvent'>) {}

  setHass(hass: HomeAssistant): void {
    this.hass = hass;
  }

  async toggle(entityId: string): Promise<void> {
    const domain = entityId.split('.')[0];
    if (!domain || !['light', 'switch', 'input_boolean'].includes(domain)) {
      throw new Error(`Toggle is only supported for light, switch, and input_boolean entities: ${entityId}`);
    }
    await this.hass.callService(domain, 'toggle', { entity_id: entityId });
  }

  async runObjectAction(action: ObjectControlAction): Promise<void> {
    const [domain, service, extra] = action.service.split('.');
    if (!domain || !service || extra !== undefined || !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(action.entity)) {
      throw new Error(`Invalid appliance action configuration for ${action.label}`);
    }
    await this.hass.callService(domain, service, { entity_id: action.entity });
  }

  async selectOption(entityId: string, option: string): Promise<void> {
    const domain = entityId.split('.')[0];
    if (domain !== 'select' && domain !== 'input_select') {
      throw new Error(`Program selection requires a select or input_select entity: ${entityId}`);
    }
    await this.hass.callService(domain, 'select_option', { entity_id: entityId, option });
  }

  moreInfo(entityId: string): void {
    this.host.dispatchEvent(new CustomEvent('hass-more-info', {
      bubbles: true,
      composed: true,
      detail: { entityId },
    }));
  }
}
