import { optimizePalette, type OptimizeGoal } from './palette-optimizer';
import type { EngineInput } from './studio-engine';

self.onmessage = async ({ data }: MessageEvent<{ input: EngineInput; goal: OptimizeGoal }>) => {
  try {
    const result = await optimizePalette(data.input, data.goal);
    self.postMessage(result);
  } catch {
    self.postMessage(null);
  }
};
