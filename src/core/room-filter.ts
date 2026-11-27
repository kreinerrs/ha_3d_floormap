import type { Binding, Floorplan } from './types';

/**
 * Restricts a floorplan to a selection of rooms while retaining their room objects and stairs.
 * Site areas and unrelated room content are removed.
 * @param floorplan The full floorplan.
 * @param roomIds IDs of the rooms to keep.
 * @returns A new floorplan containing only the selected rooms.
 */
export function filterFloorplanRooms(floorplan: Floorplan, roomIds: readonly string[]): Floorplan {
  const keep = new Set(roomIds);
  const rooms = floorplan.rooms.filter(room => keep.has(room.id));
  const connectorIds = new Set(rooms.flatMap(room => room.connectors.map(connector => connector.id)));
  const relationships = floorplan.relationships.filter(
    item => connectorIds.has(item.connectorA) && connectorIds.has(item.connectorB),
  );
  const relationshipIds = new Set(relationships.map(item => item.id));
  const floorIds = new Set(rooms
    .map(room => room.floor ?? floorplan.floors?.[0]?.id)
    .filter((id): id is string => id !== undefined));
  const stairs = floorplan.stairs?.filter(stair => {
    if (stair.fromRoom || stair.toRoom) {
      return (stair.fromRoom !== undefined && keep.has(stair.fromRoom))
        || (stair.toRoom !== undefined && keep.has(stair.toRoom));
    }
    return (stair.lower !== undefined && floorIds.has(stair.lower))
      || (stair.upper !== undefined && floorIds.has(stair.upper));
  });
  const retainedFloorIds = new Set([
    ...floorIds,
    ...(stairs ?? []).flatMap(stair => [stair.lower, stair.upper])
      .filter((id): id is string => id !== undefined),
  ]);
  const { ground: _ground, areas: _areas, ...rest } = floorplan;
  return {
    ...rest,
    floors: floorplan.floors?.filter(floor => retainedFloorIds.has(floor.id)),
    stairs,
    objects: floorplan.objects?.filter(object => object.roomId !== undefined && keep.has(object.roomId)),
    rooms,
    relationships,
    joints: floorplan.joints?.filter(joint => relationshipIds.has(joint.relationshipId)),
    entityPlacements: floorplan.entityPlacements?.filter(placement => 'connectorId' in placement
      ? connectorIds.has(placement.connectorId)
      : placement.roomId !== undefined && keep.has(placement.roomId)),
  };
}

export function filterBindingsForRooms(
  floorplan: Floorplan,
  roomIds: readonly string[],
  bindings: Binding[],
): Binding[] {
  const keep = new Set(roomIds);
  const rooms = floorplan.rooms.filter(room => keep.has(room.id));
  const connectorIds = new Set(rooms.flatMap(room => room.connectors.map(connector => connector.id)));
  const targets = new Set([...keep, ...connectorIds]);
  const placements = new Map((floorplan.entityPlacements ?? []).map(placement => [placement.id, placement]));

  return bindings.filter(binding => {
    if (binding.targetId) return targets.has(binding.targetId);
    const placement = placements.get(binding.ref);
    if (!placement) return true;
    if ('connectorId' in placement) return connectorIds.has(placement.connectorId);
    if ('roomId' in placement && placement.roomId) return keep.has(placement.roomId);
    return false;
  });
}
