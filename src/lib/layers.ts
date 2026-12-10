export const LAYER_KEYS = [
  "structure",
  "zones",
  "gaps",
  "vwap",
  "premium",
  "orb",
  "ce",
  "bullet",
  "liquidity",
  "boxes",
  "signals",
  "obFvgBos",
] as const;

export type LayerKey = (typeof LAYER_KEYS)[number];

export type Layers = Record<LayerKey, boolean>;

export const DEFAULT_LAYERS: Layers = {
  structure: true,
  zones: true,
  gaps: true,
  vwap: true,
  premium: true,
  orb: true,
  ce: true,
  bullet: true,
  liquidity: true,
  boxes: true,
  signals: true,
  obFvgBos: true,
};

export function layersAll(on: boolean): Layers {
  return {
    structure: on,
    zones: on,
    gaps: on,
    vwap: on,
    premium: on,
    orb: on,
    ce: on,
    bullet: on,
    liquidity: on,
    boxes: on,
    signals: on,
    obFvgBos: on,
  };
}
