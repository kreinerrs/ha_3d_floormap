/**
 * Calculates a cutaway cap as a percentage of the wall above its room-floor base.
 * @param floorBaseY Floor surface height relative to the floor group.
 * @param wallTopY Wall top height relative to the floor group.
 * @param percentage Visible wall height as a percentage of the full wall.
 * @returns The cutaway cap height relative to the floor group.
 */
export const cutawayHeightAtPercent = (
  floorBaseY: number,
  wallTopY: number,
  percentage: number,
): number => floorBaseY + (wallTopY - floorBaseY) * percentage / 100;

/**
 * Clips a vertically scaled mesh at a height measured from its floor.
 * @param base The mesh's original local position, scale and vertical geometry bounds.
 * @param parentOffsetY The accumulated vertical offset of its parent groups on that floor.
 * @param floorBaseY The floor surface height, relative to the floor group.
 * @param height The clipping height relative to the floor group.
 * @returns The local position and scale after clipping, and whether the mesh is fully hidden.
 */
export function clipVerticalMeshAtHeight(
  base: Readonly<{ y: number; scaleY: number; minY: number; maxY: number }>,
  parentOffsetY: number,
  floorBaseY: number,
  height: number,
): { y: number; scaleY: number; clipped: boolean } {
  const originalBottom = parentOffsetY + base.y + base.minY * base.scaleY;
  const top = parentOffsetY + base.y + base.maxY * base.scaleY;
  if (originalBottom >= floorBaseY && top <= height) {
    return { y: base.y, scaleY: base.scaleY, clipped: false };
  }
  const bottom = Math.max(originalBottom, floorBaseY);
  const clippedTop = Math.min(top, height);
  if (bottom >= clippedTop) return { y: base.y, scaleY: base.scaleY, clipped: true };
  const scaleY = base.scaleY * (clippedTop - bottom) / (top - originalBottom);
  return {
    y: base.y + bottom - originalBottom + base.minY * (base.scaleY - scaleY),
    scaleY,
    clipped: false,
  };
}
