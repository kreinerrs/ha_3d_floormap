import type { GlobalBindingsFile, ThreeFloorplanCardConfig } from './card-config';

export interface FloorplanDiagnostic {
  severity: 'error' | 'warning' | 'info';
  category: 'Structure' | 'IDs' | 'Geometry' | 'Bindings' | 'Elevations';
  message: string;
}

type JsonRecord = Record<string, unknown>;
type Layout = { x: number; y: number; width: number; height: number };

const isRecord = (value: unknown): value is JsonRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const supportedPlacementTypes = new Set([
  'light', 'water-leak', 'door-contact', 'window-contact', 'cover', 'lock',
  'environment-sensor', 'motion-sensor', 'presence-sensor',
]);

/**
 * Checks floorplan structure, references, placement assignments, geometry, and elevations.
 * @param input The parsed floorplan JSON.
 * @param config The current card configuration.
 * @param sharedBindings Loaded shared bindings, when available.
 * @returns Diagnostics that can be reviewed before saving the card configuration.
 */
export function diagnoseFloorplan(
  input: unknown,
  config: ThreeFloorplanCardConfig,
  sharedBindings?: GlobalBindingsFile,
): FloorplanDiagnostic[] {
  const diagnostics: FloorplanDiagnostic[] = [];
  const add = (
    severity: FloorplanDiagnostic['severity'],
    category: FloorplanDiagnostic['category'],
    message: string,
  ): void => {
    diagnostics.push({ severity, category, message });
  };

  if (!isRecord(input)) {
    add('error', 'Structure', 'Floorplan must be a JSON object.');
    return diagnostics;
  }

  if (typeof input.schemaVersion !== 'string' || !/^[23]\./.test(input.schemaVersion)) {
    add('error', 'Structure', 'schemaVersion must be 2.x or 3.x.');
  }

  const rawRooms = input.rooms;
  if (!Array.isArray(rawRooms) || rawRooms.length === 0) {
    add('error', 'Structure', 'Floorplan must contain at least one room.');
    return diagnostics;
  }

  const roomIds = new Set<string>();
  const roomLayouts = new Map<string, Layout>();
  const rawRoomById = new Map<string, JsonRecord>();
  const connectorIds = new Set<string>();
  const connectorOwners = new Map<string, { roomId: string; type?: string }>();

  const readLayout = (value: unknown, label: string): Layout | undefined => {
    if (!isRecord(value)
      || !isFiniteNumber(value.x)
      || !isFiniteNumber(value.y)
      || !isFiniteNumber(value.width)
      || !isFiniteNumber(value.height)
      || value.width <= 0
      || value.height <= 0) {
      add('error', 'Geometry', `${label} needs finite x/y and positive width/height.`);
      return undefined;
    }
    return { x: value.x, y: value.y, width: value.width, height: value.height };
  };

  const checkElevation = (value: unknown, label: string): void => {
    if (value === undefined) return;
    if (!isFiniteNumber(value)) {
      add('warning', 'Elevations', `${label} is not finite and will use the default elevation.`);
    } else if (value < 0 || value > 10) {
      add('warning', 'Elevations', `${label} is ${value} m; room and area elevations are rendered within 0..10 m.`);
    }
  };

  const checkOutline = (value: unknown, layout: Layout, label: string): void => {
    if (value === undefined) return;
    if (!Array.isArray(value) || value.length < 4
      || value.some(point => !Array.isArray(point) || point.length !== 2
        || !point.every(isFiniteNumber))) {
      add('error', 'Geometry', `${label} outline needs at least four finite [x, y] points.`);
      return;
    }
    const points = value as number[][];
    let twiceArea = 0;
    points.forEach(([x, y], index) => {
      const [nextX, nextY] = points[(index + 1) % points.length];
      twiceArea += x * nextY - nextX * y;
      if (x < 0 || x > layout.width || y < 0 || y > layout.height) {
        add('warning', 'Geometry', `${label} outline point ${index + 1} falls outside its layout bounds.`);
      }
    });
    if (Math.abs(twiceArea) < 1e-6) {
      add('error', 'Geometry', `${label} outline has zero area.`);
    }
  };

  rawRooms.forEach((value, index) => {
    if (!isRecord(value)) {
      add('error', 'Structure', `Room ${index + 1} must be a JSON object.`);
      return;
    }
    const id = typeof value.id === 'string' ? value.id.trim() : '';
    if (!id) {
      add('error', 'IDs', `Room ${index + 1} needs a non-empty ID.`);
      return;
    }
    if (roomIds.has(id)) add('error', 'IDs', `Room ID "${id}" is duplicated.`);
    roomIds.add(id);
    rawRoomById.set(id, value);
    const layout = readLayout(value.layout, `Room "${id}"`);
    if (layout) roomLayouts.set(id, layout);
    if (layout) checkOutline(value.outline, layout, `Room "${id}"`);
    checkElevation(value.elevation, `Room "${id}" elevation`);
  });

  const floorIds = new Set<string>();
  let previousFloorElevation: number | undefined;
  if (input.floors !== undefined && !Array.isArray(input.floors)) {
    add('error', 'Structure', 'floors must be an array.');
  } else if (Array.isArray(input.floors)) {
    input.floors.forEach((value, index) => {
      if (!isRecord(value)) {
        add('error', 'Structure', `Floor ${index + 1} must be a JSON object.`);
        return;
      }
      const id = typeof value.id === 'string' ? value.id.trim() : '';
      if (!id) {
        add('error', 'IDs', `Floor ${index + 1} needs a non-empty ID.`);
        return;
      }
      if (floorIds.has(id)) add('error', 'IDs', `Floor ID "${id}" is duplicated.`);
      floorIds.add(id);
      if (value.elevation !== undefined) {
        if (!isFiniteNumber(value.elevation)) {
          add('error', 'Elevations', `Floor "${id}" elevation must be finite.`);
        } else {
          if (previousFloorElevation !== undefined && value.elevation < previousFloorElevation) {
            add('warning', 'Elevations', `Floor "${id}" is below the preceding floor in the floors list.`);
          }
          if (value.elevation < 0 || value.elevation > 10) {
            add('warning', 'Elevations', `Floor "${id}" elevation is ${value.elevation} m; verify this is intentional.`);
          }
          previousFloorElevation = value.elevation;
        }
      }
      if (value.height !== undefined && (!isFiniteNumber(value.height) || value.height <= 0)) {
        add('warning', 'Elevations', `Floor "${id}" height must be a positive finite number.`);
      }
    });
  }

  for (const [roomId, room] of rawRoomById) {
    if (typeof room.floor === 'string' && !floorIds.has(room.floor)) {
      add('warning', 'IDs', `Room "${roomId}" references unknown floor "${room.floor}".`);
    }
    if (!Array.isArray(room.connectors)) {
      add('error', 'Structure', `Room "${roomId}" connectors must be an array.`);
      continue;
    }
    const layout = roomLayouts.get(roomId);
    room.connectors.forEach((value, index) => {
      if (!isRecord(value)) {
        add('error', 'Structure', `Connector ${index + 1} in room "${roomId}" must be a JSON object.`);
        return;
      }
      const id = typeof value.id === 'string' ? value.id.trim() : '';
      if (!id) {
        add('error', 'IDs', `Connector ${index + 1} in room "${roomId}" needs a non-empty ID.`);
        return;
      }
      if (connectorIds.has(id)) add('error', 'IDs', `Connector ID "${id}" is duplicated.`);
      connectorIds.add(id);
      connectorOwners.set(id, {
        roomId,
        ...(typeof value.type === 'string' ? { type: value.type } : {}),
      });
      if (value.roomId !== roomId) {
        add('warning', 'IDs', `Connector "${id}" roomId does not match its containing room "${roomId}".`);
      }
      const side = value.side;
      const sideLength = layout
        ? side === 'top' || side === 'bottom' ? layout.width
          : side === 'left' || side === 'right' ? layout.height : undefined
        : undefined;
      if (sideLength === undefined) {
        add('error', 'Geometry', `Connector "${id}" has an invalid side.`);
      } else if (!isFiniteNumber(value.offset) || value.offset < 0 || value.offset > sideLength) {
        add('error', 'Geometry', `Connector "${id}" offset must be within its room wall (0..${sideLength}).`);
      }
      if (value.width !== undefined && (!isFiniteNumber(value.width) || value.width <= 0)) {
        add('error', 'Geometry', `Connector "${id}" width must be a positive finite number.`);
      }
    });
  }

  const areaIds = new Set<string>();
  const areaLayouts = new Map<string, Layout>();
  const ellipticalAreaIds = new Set<string>();
  if (input.areas !== undefined && !Array.isArray(input.areas)) {
    add('error', 'Structure', 'areas must be an array.');
  } else if (Array.isArray(input.areas)) {
    input.areas.forEach((value, index) => {
      if (!isRecord(value)) {
        add('error', 'Structure', `Area ${index + 1} must be a JSON object.`);
        return;
      }
      const id = typeof value.id === 'string' ? value.id.trim() : '';
      if (!id) {
        add('error', 'IDs', `Area ${index + 1} needs a non-empty ID.`);
        return;
      }
      if (areaIds.has(id)) add('error', 'IDs', `Area ID "${id}" is duplicated.`);
      if (roomIds.has(id)) add('warning', 'IDs', `Area ID "${id}" is also used by a room.`);
      areaIds.add(id);
      const layout = readLayout(value.layout, `Area "${id}"`);
      if (layout) {
        areaLayouts.set(id, layout);
        checkOutline(value.outline, layout, `Area "${id}"`);
      }
      if (value.shape !== 'rect' && value.shape !== 'ellipse') {
        add('error', 'Geometry', `Area "${id}" shape must be rect or ellipse.`);
      } else if (value.shape === 'ellipse') {
        ellipticalAreaIds.add(id);
      }
      checkElevation(value.elevation, `Area "${id}" elevation`);
    });
  }

  if (input.relationships !== undefined && !Array.isArray(input.relationships)) {
    add('error', 'Structure', 'relationships must be an array.');
  } else if (Array.isArray(input.relationships)) {
    input.relationships.forEach((value, index) => {
      if (!isRecord(value)
        || typeof value.connectorA !== 'string'
        || typeof value.connectorB !== 'string') {
        add('error', 'Structure', `Relationship ${index + 1} needs connectorA and connectorB IDs.`);
        return;
      }
      for (const connectorId of [value.connectorA, value.connectorB]) {
        if (!connectorIds.has(connectorId)) {
          add('warning', 'IDs', `Relationship ${index + 1} references unknown connector "${connectorId}".`);
        }
      }
    });
  }

  const rawObjects = input.objects;
  const objectIds = new Set<string>();
  if (rawObjects !== undefined && !Array.isArray(rawObjects)) {
    add('error', 'Structure', 'objects must be an array.');
  } else if (Array.isArray(rawObjects)) {
    rawObjects.forEach((value, index) => {
      if (!isRecord(value) || typeof value.id !== 'string' || !value.id.trim()) {
        add('error', 'IDs', `Object ${index + 1} needs a non-empty ID.`);
        return;
      }
      if (objectIds.has(value.id)) add('error', 'IDs', `Object ID "${value.id}" is duplicated.`);
      objectIds.add(value.id);
    });
  }

  const rawPlacements = input.entityPlacements;
  const placementIds = new Set<string>();
  if (rawPlacements !== undefined && !Array.isArray(rawPlacements)) {
    add('error', 'Structure', 'entityPlacements must be an array.');
  } else if (Array.isArray(rawPlacements)) {
    rawPlacements.forEach((value, index) => {
      if (!isRecord(value) || typeof value.id !== 'string' || !value.id.trim()) {
        add('error', 'IDs', `Entity placement ${index + 1} needs a non-empty ID.`);
        return;
      }
      const id = value.id;
      if (placementIds.has(id)) add('error', 'IDs', `Placement ID "${id}" is duplicated.`);
      placementIds.add(id);
      if (typeof value.type !== 'string' || !supportedPlacementTypes.has(value.type)) {
        add('warning', 'Structure', `Placement "${id}" has an unsupported type.`);
      }

      const roomId = typeof value.roomId === 'string' ? value.roomId : undefined;
      const areaId = typeof value.areaId === 'string' ? value.areaId : undefined;
      const connectorId = typeof value.connectorId === 'string' ? value.connectorId : undefined;
      if (roomId && !roomIds.has(roomId)) add('error', 'IDs', `Placement "${id}" references unknown room "${roomId}".`);
      if (areaId && !areaIds.has(areaId)) add('error', 'IDs', `Placement "${id}" references unknown area "${areaId}".`);
      if (connectorId && !connectorIds.has(connectorId)) {
        add('error', 'IDs', `Placement "${id}" references unknown connector "${connectorId}".`);
      }

      const positioned = value.type === 'light' || value.type === 'water-leak'
        || value.type === 'environment-sensor' || value.type === 'motion-sensor'
        || value.type === 'presence-sensor';
      if (positioned && (!!roomId === !!areaId)) {
        add('error', 'Geometry', `Placement "${id}" must reference exactly one room or area.`);
      }
      const hostLayout = roomId ? roomLayouts.get(roomId) : areaId ? areaLayouts.get(areaId) : undefined;
      if (positioned && !('position' in value)) {
        add('error', 'Geometry', `Placement "${id}" needs a position.`);
      } else if ('position' in value) {
        if (!Array.isArray(value.position) || value.position.length !== 2
          || !value.position.every(isFiniteNumber)) {
          add('error', 'Geometry', `Placement "${id}" position must be a finite [x, y] pair.`);
        } else if (hostLayout) {
          const [x, y] = value.position as [number, number];
          const roomCoordinates = isRecord(input.entitySettings)
            && input.entitySettings.coordinates === 'room';
          const minX = roomCoordinates ? 0 : hostLayout.x;
          const minY = roomCoordinates ? 0 : hostLayout.y;
          if (x < minX || x > minX + hostLayout.width
            || y < minY || y > minY + hostLayout.height) {
            add('warning', 'Geometry', `Placement "${id}" position falls outside its room or area.`);
          } else if (areaId && ellipticalAreaIds.has(areaId)) {
            const localX = x - minX;
            const localY = y - minY;
            if (((localX - hostLayout.width / 2) / (hostLayout.width / 2)) ** 2
              + ((localY - hostLayout.height / 2) / (hostLayout.height / 2)) ** 2 > 1) {
              add('warning', 'Geometry', `Placement "${id}" position falls outside its elliptical area.`);
            }
          }
        }
      }

      if ('height' in value && (!isFiniteNumber(value.height) || value.height < 0)) {
        add('error', 'Geometry', `Placement "${id}" height must be a non-negative finite number.`);
      }
      if (value.type === 'motion-sensor' || value.type === 'presence-sensor') {
        if (!isFiniteNumber(value.facingDegrees)
          || !isFiniteNumber(value.fieldOfViewDegrees)
          || value.fieldOfViewDegrees <= 0 || value.fieldOfViewDegrees > 360
          || !isFiniteNumber(value.range) || value.range <= 0) {
          add('error', 'Geometry', `Sensor placement "${id}" has an invalid range or orientation.`);
        }
      }
      if (connectorId) {
        const connectorType = connectorOwners.get(connectorId)?.type;
        if ((value.type === 'door-contact' || value.type === 'window-contact')
          && connectorType !== 'door' && connectorType !== 'window') {
          add('error', 'IDs', `Placement "${id}" must reference a door or window connector.`);
        } else if (value.type === 'lock' && connectorType !== 'door') {
          add('error', 'IDs', `Placement "${id}" must reference a door connector.`);
        } else if (value.type === 'cover'
          && connectorType !== 'door' && connectorType !== 'window') {
          add('error', 'IDs', `Placement "${id}" must reference a door or window connector.`);
        }
      }
    });
  }

  for (const [id, owner] of connectorOwners) {
    if (owner.type !== 'door' && owner.type !== 'window' && owner.type !== 'open-passage') {
      add('warning', 'Structure', `Connector "${id}" has an unsupported opening type.`);
    }
  }

  const localBindings = config.bindings ?? {};
  const shared = config.bindings_store ? sharedBindings?.bindings ?? {} : {};
  const knownTargets = new Set([...roomIds, ...areaIds, ...connectorIds]);
  const knownRelationshipTargets = new Set<string>();
  if (Array.isArray(input.relationships)) {
    input.relationships.forEach(value => {
      if (!isRecord(value)
        || typeof value.connectorA !== 'string'
        || typeof value.connectorB !== 'string') return;
      knownRelationshipTargets.add(`${value.connectorA}--${value.connectorB}`);
      knownRelationshipTargets.add(`${value.connectorB}--${value.connectorA}`);
    });
  }
  const checkBindingTargets = (bindings: typeof localBindings, label: string): void => {
    for (const [id, binding] of Object.entries(bindings)) {
      if (binding.target && !knownTargets.has(binding.target)
        && !knownRelationshipTargets.has(binding.target)) {
        add('warning', 'IDs', `${label} "${id}" targets unknown room, area, or connector "${binding.target}".`);
      }
    }
  };
  checkBindingTargets(localBindings, 'Card binding');
  checkBindingTargets(shared, 'Shared binding');
  for (const id of Object.keys(localBindings)) {
    if (!placementIds.has(id)) add('warning', 'IDs', `Card binding "${id}" has no matching entity placement.`);
  }
  for (const id of Object.keys(shared)) {
    if (!placementIds.has(id)) add('warning', 'IDs', `Shared binding "${id}" has no matching entity placement.`);
  }

  const externalBindingsUnavailable = !!config.bindings_file
    || (config.bindings_store === true && sharedBindings === undefined);
  if (config.bindings_file) {
    add('info', 'Bindings', 'bindings_file contents are not loaded by the editor; binding diagnostics may be incomplete.');
  } else if (config.bindings_store && sharedBindings === undefined) {
    add('info', 'Bindings', 'Load shared bindings to include Home Assistant storage in missing-binding checks.');
  }
  if (Array.isArray(rawPlacements) && !externalBindingsUnavailable) {
    rawPlacements.forEach(value => {
      if (!isRecord(value) || typeof value.id !== 'string' || !placementIds.has(value.id)) return;
      const localEntity = localBindings[value.id]?.entity;
      const sharedEntity = shared[value.id]?.entity;
      if (!localEntity && !sharedEntity) {
        add('warning', 'Bindings', `Placement "${value.id}" has no entity binding.`);
      }
    });
  }

  for (const id of Object.keys(config.object_bindings ?? {})) {
    if (!objectIds.has(id)) add('warning', 'IDs', `Object binding "${id}" has no matching floorplan object.`);
  }
  for (const roomId of config.rooms ?? []) {
    if (!roomIds.has(roomId)) add('error', 'IDs', `Selected room "${roomId}" does not exist.`);
  }
  if (Array.isArray(config.floors)) {
    for (const floorId of config.floors) {
      if (!floorIds.has(floorId)) add('error', 'IDs', `Selected floor "${floorId}" does not exist.`);
    }
  }
  for (const status of config.room_status ?? []) {
    if (!roomIds.has(status.room)) add('error', 'IDs', `Room status references unknown room "${status.room}".`);
  }
  for (const view of config.camera_views ?? []) {
    if (roomIds.has(view.id)) add('warning', 'IDs', `Camera view ID "${view.id}" conflicts with a room ID.`);
  }
  if (config.default_view?.startsWith('room:')) {
    const roomId = config.default_view.slice('room:'.length);
    if (!roomIds.has(roomId)) add('error', 'IDs', `Default view references unknown room "${roomId}".`);
  } else if (config.default_view?.startsWith('view:')) {
    const viewId = config.default_view.slice('view:'.length);
    if (!config.camera_views?.some(view => view.id === viewId)) {
      add('error', 'IDs', `Default view references unknown camera view "${viewId}".`);
    }
  }

  return diagnostics;
}
