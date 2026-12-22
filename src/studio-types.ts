export type Group = { id: string; name: string; role: string; nameNeedsConfirmation?: true };
export type Relation = 'equal' | 'control' | 'focus' | 'paired' | 'layered' | 'primary';
export type ScaleSettings = {
  min: number;
  max: number;
  center: number;
  scale: 'linear' | 'log';
  symmetric: boolean;
  continuous: boolean;
  ticks: number[];
  ramp: 'mono' | 'duo' | 'multi';
};
