import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ObjectsLayer } from '../src/renderer/objects-layer';
import { resolveObject } from '../src/core/objects';
import type { FloorplanObject } from '../src/core/objects';
import type { EntityState } from '../src/core/types';

const doorEntity = (state: string): EntityState => ({
  entity_id: 'binary_sensor.appliance_door',
  state,
  attributes: {},
});

const createDoor = (type: string): { layer: ObjectsLayer; group: THREE.Group } => {
  const layer = new ObjectsLayer();
  const source: FloorplanObject = {
    id: 'appliance',
    type,
    position: [0, 0],
    status: { door: { entity: 'binary_sensor.appliance_door' } },
  };
  const group = layer.create(source, resolveObject(source), undefined, new THREE.Vector3());
  return { layer, group };
};

const createConfirmableObject = (confirmFinished?: boolean): { layer: ObjectsLayer; group: THREE.Group } => {
  const layer = new ObjectsLayer();
  const source: FloorplanObject = {
    id: 'washer',
    type: 'washing-machine',
    position: [0, 0],
    indicator: 'tint',
    status: {
      ...(confirmFinished !== undefined ? { confirmFinished } : {}),
      remaining: { entity: 'sensor.finish', kind: 'timestamp' },
      door: { entity: 'binary_sensor.appliance_door' },
    },
  };
  const group = layer.create(source, resolveObject(source), 'sensor.operation_state', new THREE.Vector3());
  return { layer, group };
};

describe('ObjectsLayer appliance doors', () => {
  it('makes an object with popup controls clickable without a status entity', () => {
    const layer = new ObjectsLayer();
    const source: FloorplanObject = {
      id: 'coffee-maker',
      type: 'coffee-maker',
      position: [0, 0],
      controls: {
        actions: [{ label: 'Start', service: 'button.press', entity: 'button.coffee_start' }],
      },
    };
    const group = layer.create(source, resolveObject(source), undefined, new THREE.Vector3());

    expect(group.userData.interactionTarget).toBe('object:coffee-maker');
    layer.clear();
  });

  it('animates dishwasher doors down and back closed', () => {
    const { layer, group } = createDoor('dishwasher');
    const pivot = group.children.find(child => child.userData.interactionTarget === 'object-door:appliance');
    expect(pivot).toBeInstanceOf(THREE.Group);

    layer.refresh({ getEntity: () => doorEntity('open') }, 1_000);
    layer.tick(1_400);
    expect(pivot?.rotation.x).toBeCloseTo(THREE.MathUtils.degToRad(-20));
    expect(group.getObjectByName('dishwasher-interior')).toBeDefined();
    expect(group.getObjectByName('dishwasher-front-handle')).toBeUndefined();
    expect(pivot?.children.some(child => child instanceof THREE.Mesh)).toBe(true);

    layer.refresh({ getEntity: () => doorEntity('closed') }, 1_500);
    layer.tick(1_900);
    expect(pivot?.rotation.x).toBeCloseTo(0);
    layer.clear();
  });

  it('keeps the dishwasher as a closed body when no door sensor is configured', () => {
    const layer = new ObjectsLayer();
    const source: FloorplanObject = { id: 'dishwasher', type: 'dishwasher', position: [0, 0] };
    const group = layer.create(source, resolveObject(source), undefined, new THREE.Vector3());
    expect(group.getObjectByName('dishwasher-interior')).toBeUndefined();
    expect(group.getObjectByName('dishwasher-front-handle')).toBeDefined();
    layer.clear();
  });

  it('swings other appliance doors to the side', () => {
    const { layer, group } = createDoor('washing-machine');
    const pivot = group.children.find(child => child.userData.interactionTarget === 'object-door:appliance');
    layer.refresh({ getEntity: () => doorEntity('on') }, 1_000);
    layer.tick(1_400);
    expect(pivot?.rotation.y).toBeCloseTo(THREE.MathUtils.degToRad(62));
    expect(pivot?.children.some(child => child instanceof THREE.Mesh)).toBe(true);
    layer.clear();
  });

  it('keeps a finished badge until the door opens or the badge is acknowledged', () => {
    const { layer, group } = createConfirmableObject();
    const badge = group.children.find(child => child.userData.interactionTarget === 'object-ready:washer');
    expect(badge?.visible).toBe(false);

    layer.refresh({ getEntity: id => id === 'sensor.operation_state'
      ? { entity_id: id, state: 'running', attributes: {} }
      : doorEntity('closed') }, 1_000);
    layer.refresh({ getEntity: id => id === 'sensor.operation_state'
      ? { entity_id: id, state: 'idle', attributes: {} }
      : doorEntity('closed') }, 2_000);
    expect(badge?.visible).toBe(true);

    expect(layer.acknowledgeObject('washer')).toBe(true);
    expect(badge?.visible).toBe(false);
    expect(layer.acknowledgeObject('washer')).toBe(false);
    layer.clear();
  });

  it('acknowledges readiness when the appliance door opens', () => {
    const { layer, group } = createConfirmableObject();
    const badge = group.children.find(child => child.userData.interactionTarget === 'object-ready:washer');
    layer.refresh({ getEntity: id => id === 'sensor.operation_state'
      ? { entity_id: id, state: 'running', attributes: {} }
      : doorEntity('closed') }, 1_000);
    layer.refresh({ getEntity: id => id === 'sensor.operation_state'
      ? { entity_id: id, state: 'idle', attributes: {} }
      : doorEntity('closed') }, 2_000);
    expect(badge?.visible).toBe(true);

    layer.refresh({ getEntity: id => id === 'sensor.operation_state'
      ? { entity_id: id, state: 'idle', attributes: {} }
      : doorEntity('open') }, 3_000);
    expect(badge?.visible).toBe(false);
    layer.clear();
  });

  it('allows confirmation to be disabled or enabled without a remaining-time source', () => {
    const disabled = createConfirmableObject(false);
    expect(disabled.group.children.some(child => child.userData.interactionTarget === 'object-ready:washer')).toBe(false);
    disabled.layer.clear();

    const layer = new ObjectsLayer();
    const source: FloorplanObject = {
      id: 'printer',
      type: 'washing-machine',
      position: [0, 0],
      status: { confirmFinished: true },
    };
    const group = layer.create(source, resolveObject(source), 'sensor.printer_state', new THREE.Vector3());
    expect(group.children.some(child => child.userData.interactionTarget === 'object-ready:printer')).toBe(true);
    layer.clear();
  });

  it('recognizes configured finished states even after a card reload', () => {
    const layer = new ObjectsLayer();
    const source: FloorplanObject = {
      id: 'dishwasher',
      type: 'dishwasher',
      position: [0, 0],
      status: {
        confirmFinished: true,
        finishedWhen: ['finished'],
        door: { entity: 'binary_sensor.appliance_door' },
      },
    };
    const group = layer.create(source, resolveObject(source), 'sensor.dishwasher_state', new THREE.Vector3());
    const badge = group.children.find(child => child.userData.interactionTarget === 'object-ready:dishwasher');
    layer.refresh({
      getEntity: id => id === 'sensor.dishwasher_state'
        ? { entity_id: id, state: 'finished', attributes: {} }
        : doorEntity('closed'),
    }, 1_000);
    expect(badge?.visible).toBe(true);
    layer.refresh({
      getEntity: id => id === 'sensor.dishwasher_state'
        ? { entity_id: id, state: 'finished', attributes: {} }
        : doorEntity('open'),
    }, 2_000);
    expect(badge?.visible).toBe(false);
    layer.refresh({
      getEntity: id => id === 'sensor.dishwasher_state'
        ? { entity_id: id, state: 'finished', attributes: {} }
        : doorEntity('closed'),
    }, 3_000);
    expect(badge?.visible).toBe(false);
    layer.clear();
  });

  it('restores a pending ready badge and clears it when acknowledged', () => {
    const values = new Map<string, string>();
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => { values.set(key, value); },
        removeItem: (key: string) => { values.delete(key); },
      },
    });

    try {
      const first = createConfirmableObject();
      first.layer.refresh({ getEntity: id => id === 'sensor.operation_state'
        ? { entity_id: id, state: 'running', attributes: {} }
        : doorEntity('closed') }, 1_000);
      first.layer.refresh({ getEntity: id => id === 'sensor.operation_state'
        ? { entity_id: id, state: 'idle', attributes: {} }
        : doorEntity('closed') }, 2_000);
      first.layer.clear();

      const reloaded = createConfirmableObject();
      const badge = reloaded.group.children.find(child => child.userData.interactionTarget === 'object-ready:washer');
      reloaded.layer.refresh({ getEntity: id => id === 'sensor.operation_state'
        ? { entity_id: id, state: 'idle', attributes: {} }
        : doorEntity('closed') }, 3_000);
      expect(badge?.visible).toBe(true);
      reloaded.layer.acknowledgeObject('washer');
      expect(badge?.visible).toBe(false);
      expect(values.size).toBe(1);
      expect([...values.values()]).toEqual(['acknowledged']);
      reloaded.layer.clear();
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });
});
