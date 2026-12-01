import { describe, expect, it } from 'vitest';
import { diagnoseFloorplan } from '../src/card/floorplan-diagnostics';
import type { ThreeFloorplanCardConfig } from '../src/card/card-config';

const config: ThreeFloorplanCardConfig = {
  type: 'custom:three-floorplan-card',
  floorplan: '/local/home.json',
  bindings: { 'kitchen-light': { entity: 'light.kitchen' } },
};

const validFloorplan = {
  schemaVersion: '3.0',
  rooms: [{
    id: 'kitchen',
    layout: { x: 0, y: 0, width: 4, height: 3 },
    connectors: [],
  }],
  relationships: [],
  entityPlacements: [{
    id: 'kitchen-light',
    type: 'light',
    roomId: 'kitchen',
    position: [1, 1],
  }],
};

describe('floorplan diagnostics', () => {
  it('accepts a structurally valid floorplan with a matching binding', () => {
    expect(diagnoseFloorplan(validFloorplan, config)).toEqual([]);
  });

  it('reports invalid geometry, unknown references, missing bindings, and unusual elevations', () => {
    const floorplan = {
      ...validFloorplan,
      rooms: [{
        ...validFloorplan.rooms[0],
        elevation: 12,
        layout: { x: 0, y: 0, width: 0, height: 3 },
      }],
      entityPlacements: [{
        id: 'unbound-light',
        type: 'light',
        roomId: 'missing-room',
        position: [1, 1],
      }],
    };

    const diagnostics = diagnoseFloorplan(floorplan, {
      ...config,
      rooms: ['missing-selection'],
    });
    const messages = diagnostics.map(item => item.message);

    expect(messages).toContain('Room "kitchen" needs finite x/y and positive width/height.');
    expect(messages).toContain('Room "kitchen" elevation is 12 m; room and area elevations are rendered within 0..10 m.');
    expect(messages).toContain('Placement "unbound-light" references unknown room "missing-room".');
    expect(messages).toContain('Placement "unbound-light" has no entity binding.');
    expect(messages).toContain('Selected room "missing-selection" does not exist.');
  });

  it('uses loaded shared bindings and avoids false missing-binding warnings before loading them', () => {
    const sharedConfig: ThreeFloorplanCardConfig = {
      ...config,
      bindings_store: true,
      bindings: {},
    };

    const beforeLoad = diagnoseFloorplan(validFloorplan, sharedConfig);
    expect(beforeLoad.some(item => item.severity === 'info' && item.category === 'Bindings')).toBe(true);
    expect(beforeLoad.some(item => item.message.includes('has no entity binding'))).toBe(false);

    const afterLoad = diagnoseFloorplan(validFloorplan, sharedConfig, {
      bindings: { 'kitchen-light': { entity: 'light.kitchen' } },
    });
    expect(afterLoad.some(item => item.message.includes('has no entity binding'))).toBe(false);
  });
});
