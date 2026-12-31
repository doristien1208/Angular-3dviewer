import {
  REPEAT_MAX_LIMIT,
  REPEAT_MIN,
  cloneValue,
  computeRepeatMax,
  isAxisSwapped,
  type MaterialLayer,
  type MaterialRecord,
  type PartAssignment,
  type SurfaceSize,
} from '@mki-ng/m3d/data';

export interface BatchTarget {
  partKey: string;
  /** Real size of one UV tile on the target, in centimeters; `null` when unknown. */
  surfaceSize: SurfaceSize | null;
  /** Record id the target already has in storage, if any. */
  recordId?: string | null;
}

export interface BatchDeriveOptions {
  /** Real size of one UV tile on the part the material comes from. */
  sourceSurfaceSize: SurfaceSize | null;
  /** One time for the whole batch. */
  updatedAt: string;
  repeatMin?: number;
  repeatMaxLimit?: number;
}

const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** Repeat counts of one layer on a target, or `null` when they cannot be worked out (MA-344 to MA-346). */
function repeatsFor(
  layer: MaterialLayer,
  target: SurfaceSize | null,
  source: SurfaceSize | null,
  min: number,
  max: number,
): { x: number; y: number } | null {
  if (!target || !positive(target.u) || !positive(target.v)) return null;
  // A quarter turn swaps the texture's axes against the part's directions.
  const swapped = isAxisSwapped(layer.uv.rotation);
  const along = (size: SurfaceSize): { x: number; y: number } => (swapped ? { x: size.v, y: size.u } : { x: size.u, y: size.v });
  const targetAlong = along(target);
  let result: { x: number; y: number } | null = null;
  if (
    layer.seamless?.autoFilled === true &&
    source &&
    positive(source.u) &&
    positive(source.v) &&
    positive(layer.uv.repeatX) &&
    positive(layer.uv.repeatY)
  ) {
    // The source was filled to real size: keep its scale on the bigger or smaller part.
    const sourceAlong = along(source);
    result = {
      x: layer.uv.repeatX * (targetAlong.x / sourceAlong.x),
      y: layer.uv.repeatY * (targetAlong.y / sourceAlong.y),
    };
  } else if (layer.tileSize && positive(layer.tileSize.x) && positive(layer.tileSize.y)) {
    // Repeat counts set by hand are not carried over; the real tile size decides.
    result = { x: targetAlong.x / layer.tileSize.x, y: targetAlong.y / layer.tileSize.y };
  }
  if (!result) return null;
  const inRange = (value: number): boolean => Number.isFinite(value) && value >= min && value <= max;
  return inRange(result.x) && inRange(result.y) ? result : null;
}

/**
 * The record one target gets when a material is applied to several parts: a copy of the source
 * with the target's part key, no offsets, and repeat counts for the target's own size
 * (MA-340 to MA-348). The source is not changed.
 */
export function deriveBatchAssignment(
  source: PartAssignment,
  target: BatchTarget,
  options: BatchDeriveOptions,
): PartAssignment {
  const min = options.repeatMin ?? REPEAT_MIN;
  const max = options.repeatMaxLimit ?? REPEAT_MAX_LIMIT;
  const record = cloneValue(source.record) as MaterialRecord;
  for (const layer of record.layers) {
    // Offsets fine-tune one part and do not travel.
    layer.uv.offsetX = 0;
    layer.uv.offsetY = 0;
    const repeats = repeatsFor(layer, target.surfaceSize, options.sourceSurfaceSize, min, max);
    if (repeats) {
      layer.uv.repeatX = repeats.x;
      layer.uv.repeatY = repeats.y;
      layer.uv.repeatMax = computeRepeatMax(layer.uv.repeatMax, repeats.x, repeats.y);
      layer.seamless.autoFilled = true;
    } else {
      // The source's counts stay, but they were not worked out for this part.
      layer.seamless.autoFilled = false;
    }
  }
  return {
    ...cloneValue({ ...source, record: undefined as unknown as MaterialRecord }),
    partKey: target.partKey,
    recordId: typeof target.recordId === 'string' ? target.recordId : '',
    record,
    updatedAt: options.updatedAt,
  };
}
