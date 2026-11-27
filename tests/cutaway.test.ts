import { describe, expect, it } from 'vitest';
import { clipVerticalMeshAtHeight, cutawayHeightAtPercent } from '../src/core/cutaway';

describe('clipVerticalMeshAtHeight', () => {
  it('calculates the configured percentage from the room floor surface', () => {
    expect(cutawayHeightAtPercent(1.05, 3.05, 30)).toBeCloseTo(1.65);
  });

  it('measures the clipping height from the floor including parent group offsets', () => {
    const result = clipVerticalMeshAtHeight(
      { y: 0.25, scaleY: 1, minY: -0.25, maxY: 0.25 },
      0.8,
      0.8,
      1.2,
    );

    expect(result.y).toBeCloseTo(0.2);
    expect(result.scaleY).toBeCloseTo(0.8);
    expect(result.clipped).toBe(false);
  });

  it('hides a wall segment that starts at or above the floor-relative cut height', () => {
    const result = clipVerticalMeshAtHeight(
      { y: 0.25, scaleY: 1, minY: -0.25, maxY: 0.25 },
      1.2,
      1.2,
      1.2,
    );

    expect(result.clipped).toBe(true);
  });

  it('lifts the clip baseline from ground level to the room floor', () => {
    const result = clipVerticalMeshAtHeight(
      { y: 1, scaleY: 1, minY: -1, maxY: 1 },
      0,
      0.5,
      1.25,
    );

    expect(result.y + -1 * result.scaleY).toBeCloseTo(0.5);
    expect(result.y + 1 * result.scaleY).toBeCloseTo(1.25);
  });
});
