import { expect, it } from 'vitest';
import { getWheelMarkers } from '../src/color-wheel';

it('keeps twelve equal-hue markers separately reachable on the wheel', () => {
  const markers = getWheelMarkers(Array(12).fill(210));
  for (const marker of markers) {
    expect(Math.max(Math.abs(marker.x - 50), Math.abs(marker.y - 50))).toBeGreaterThanOrEqual(30);
  }
  for (let first = 0; first < markers.length; first += 1) {
    for (let second = first + 1; second < markers.length; second += 1) {
      expect(Math.hypot(markers[first].x - markers[second].x, markers[first].y - markers[second].y)).toBeGreaterThanOrEqual(11);
    }
  }
});

it('keeps isolated red and green markers at their actual hue positions', () => {
  const [red, green] = getWheelMarkers([0, 120]);
  expect(red.angle).toBe(0);
  expect(red.x).toBe(94);
  expect(green.angle).toBe(120);
});

it('separates all twelve radial markers even at zero chroma', () => {
  for (const radius of [0, 22, 44]) {
    const points = getWheelMarkers(Array(12).fill(185), Array(12).fill(radius));
    expect(points).toHaveLength(12);
    points.forEach((point, index) => {
      expect(Math.hypot(point.x - 50, point.y - 50)).toBeLessThanOrEqual(44.001);
      points.slice(0, index).forEach(other => expect(Math.hypot(point.x - other.x, point.y - other.y)).toBeGreaterThanOrEqual(12));
    });
  }
});
