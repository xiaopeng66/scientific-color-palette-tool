export type WheelMarker = { angle: number; radius: number; x: number; y: number };

/** Separate nearby markers visually; dragging retains each marker's real hue offset. */
export function getWheelMarkers(hues: readonly number[], radial?: readonly number[]): WheelMarker[] {
  const placed: WheelMarker[] = [];
  for (const hue of hues) {
    if (radial) {
      const r = Math.min(44, Math.max(0, radial[placed.length]));
      let best: WheelMarker | undefined;
      let cost = Infinity;
      for (const radius of [r, 0, 13, 26, 39, 44]) {
        for (let offset = 0; offset < 360; offset += 10) {
          const angle = hue + offset;
          const x = 50 + radius * Math.cos(angle * Math.PI / 180);
          const y = 50 + radius * Math.sin(angle * Math.PI / 180);
          const distance = Math.hypot(x - 50 - r * Math.cos(hue * Math.PI / 180), y - 50 - r * Math.sin(hue * Math.PI / 180));
          if (distance < cost && placed.every(m => Math.hypot(x - m.x, y - m.y) >= 12.6)) {
            best = { x, y, angle, radius };
            cost = distance;
          }
          if (cost < .00001) break;
        }
        if (cost < .00001) break;
      }
      placed.push(best!);
      continue;
    }
    let result: WheelMarker | undefined;
    for (const offset of [0, 15, -15, 30, -30, 45, -45, 60, -60, 75, -75, 90, -90, 120, -120, 150, -150, 180]) {
      for (const radius of [44, 34]) {
        const angle = hue + offset;
        const candidate = { angle, radius, x: 50 + radius * Math.cos(angle * Math.PI / 180), y: 50 + radius * Math.sin(angle * Math.PI / 180) };
        const outsidePlane = Math.max(Math.abs(candidate.x - 50), Math.abs(candidate.y - 50)) >= 30;
        if (outsidePlane && placed.every(previous => Math.hypot(candidate.x - previous.x, candidate.y - previous.y) >= 12)) {
          result = candidate;
          break;
        }
      }
      if (result) break;
    }
    placed.push(result ?? { angle: hue, radius: 44, x: 50 + 44 * Math.cos(hue * Math.PI / 180), y: 50 + 44 * Math.sin(hue * Math.PI / 180) });
  }
  return placed;
}
