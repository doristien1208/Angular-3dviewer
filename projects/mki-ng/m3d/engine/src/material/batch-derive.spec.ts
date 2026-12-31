import { createBlankLayer, type MaterialLayer, type PartAssignment } from '@mki-ng/m3d/data';
import { deriveBatchAssignment } from './batch-derive';

const AT = '2026-12-31T00:00:00.000Z';

function source(layer: Partial<MaterialLayer> = {}, uv: Partial<MaterialLayer['uv']> = {}): PartAssignment {
  const base = createBlankLayer('base');
  return {
    partKey: 'Source',
    recordId: 'record-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    record: {
      version: 1,
      layers: [
        {
          ...base,
          channels: { baseColor: { color: '#336699', texture: 'weave.png' }, roughness: { value: 0.4 } },
          grayscaleTint: true,
          ...layer,
          uv: { ...base.uv, offsetX: 0.2, offsetY: -0.1, repeatX: 4, repeatY: 2, rotation: 0, ...uv },
        },
      ],
    },
  };
}

const layerOf = (assignment: PartAssignment): MaterialLayer => assignment.record.layers[0] as MaterialLayer;

describe('deriveBatchAssignment', () => {
  it('MA-340: the derived record is a copy, and the source is left as it was', () => {
    const from = source({ tileSize: { x: 2, y: 2 } });
    const before = JSON.stringify(from);
    const derived = deriveBatchAssignment(from, { partKey: 'T', surfaceSize: { u: 10, v: 10 } }, { sourceSurfaceSize: null, updatedAt: AT });
    expect(JSON.stringify(from)).toBe(before);
    expect(derived.record).not.toBe(from.record);
    expect(layerOf(derived)).not.toBe(layerOf(from));
  });

  it('MA-341, ME-375: channels, textures, the tint switch, rotation and the tile size are carried over as they are', () => {
    const from = source({ tileSize: { x: 2, y: 4 }, mix: 0.7 }, { rotation: 30 });
    const derived = layerOf(
      deriveBatchAssignment(from, { partKey: 'T', surfaceSize: null }, { sourceSurfaceSize: null, updatedAt: AT }),
    );
    const original = layerOf(from);
    expect(derived.id).toBe(original.id);
    expect(derived.channels).toEqual(original.channels);
    expect(derived.grayscaleTint).toBe(true);
    expect(derived.mix).toBe(0.7);
    expect(derived.uv.rotation).toBe(30);
    expect(derived.tileSize).toEqual({ x: 2, y: 4 });
    expect(derived.seamless.method).toBe(original.seamless.method);
    expect(derived.seamless.blendWidth).toBe(original.seamless.blendWidth);
  });

  it('MA-342: the derived record names the target, keeps the record id the target already has, and takes the given time', () => {
    const from = source();
    const options = { sourceSurfaceSize: null, updatedAt: AT };
    const fresh = deriveBatchAssignment(from, { partKey: 'T1', surfaceSize: null }, options);
    const known = deriveBatchAssignment(from, { partKey: 'T2', surfaceSize: null, recordId: 'record-9' }, options);
    expect([fresh.partKey, fresh.recordId, fresh.updatedAt]).toEqual(['T1', '', AT]);
    expect([known.partKey, known.recordId, known.updatedAt]).toEqual(['T2', 'record-9', AT]);
  });

  it('MA-343: both offsets are zero in the derived record', () => {
    const derived = layerOf(
      deriveBatchAssignment(source(), { partKey: 'T', surfaceSize: null }, { sourceSurfaceSize: null, updatedAt: AT }),
    );
    expect([derived.uv.offsetX, derived.uv.offsetY]).toEqual([0, 0]);
  });

  it('MA-344: without a usable size of the target the repeat counts cannot be worked out', () => {
    const from = source({ tileSize: { x: 2, y: 2 } });
    for (const surfaceSize of [null, { u: 0, v: 10 }, { u: 10, v: Number.NaN }, { u: -1, v: 10 }]) {
      const derived = layerOf(deriveBatchAssignment(from, { partKey: 'T', surfaceSize }, { sourceSurfaceSize: null, updatedAt: AT }));
      expect([derived.uv.repeatX, derived.uv.repeatY]).toEqual([4, 2]);
    }
  });

  it('MA-344: an auto-filled source scales its repeat counts by the ratio of the two part sizes', () => {
    const base = createBlankLayer('base');
    const from = source({ seamless: { ...base.seamless, autoFilled: true }, tileSize: { x: 1, y: 1 } });
    const derived = layerOf(
      deriveBatchAssignment(from, { partKey: 'T', surfaceSize: { u: 30, v: 5 } }, { sourceSurfaceSize: { u: 10, v: 10 }, updatedAt: AT }),
    );
    // 4 × (30 ÷ 10) and 2 × (5 ÷ 10): the tile size is not used on this path.
    expect([derived.uv.repeatX, derived.uv.repeatY]).toEqual([12, 1]);
  });

  it('MA-344: a source that was not auto-filled fills from the tile size, and its own counts are not carried over', () => {
    const from = source({ tileSize: { x: 2, y: 4 } });
    const derived = layerOf(
      deriveBatchAssignment(from, { partKey: 'T', surfaceSize: { u: 10, v: 10 } }, { sourceSurfaceSize: { u: 10, v: 10 }, updatedAt: AT }),
    );
    expect([derived.uv.repeatX, derived.uv.repeatY]).toEqual([5, 2.5]);
  });

  it('MA-345: a rotation that swaps the axes takes U from the V size and V from the U size', () => {
    const from = source({ tileSize: { x: 2, y: 2 } }, { rotation: 90 });
    const derived = layerOf(
      deriveBatchAssignment(from, { partKey: 'T', surfaceSize: { u: 10, v: 40 } }, { sourceSurfaceSize: null, updatedAt: AT }),
    );
    expect([derived.uv.repeatX, derived.uv.repeatY]).toEqual([20, 5]);
  });

  it('MA-346: a result outside 0.1 to 10000 counts as not worked out', () => {
    const tiny = source({ tileSize: { x: 1000, y: 1 } });
    const huge = source({ tileSize: { x: 0.0001, y: 1 } });
    for (const from of [tiny, huge]) {
      const derived = layerOf(
        deriveBatchAssignment(from, { partKey: 'T', surfaceSize: { u: 10, v: 10 } }, { sourceSurfaceSize: null, updatedAt: AT }),
      );
      expect([derived.uv.repeatX, derived.uv.repeatY]).toEqual([4, 2]);
    }
  });

  it('MA-347: worked-out counts are written, the limit is raised to hold them, and the layer is marked auto-filled', () => {
    const from = source({ tileSize: { x: 0.5, y: 2 } });
    const derived = layerOf(
      deriveBatchAssignment(from, { partKey: 'T', surfaceSize: { u: 18, v: 10 } }, { sourceSurfaceSize: null, updatedAt: AT }),
    );
    expect([derived.uv.repeatX, derived.uv.repeatY]).toEqual([36, 5]);
    expect(derived.uv.repeatMax).toBeGreaterThanOrEqual(36);
    expect(derived.seamless.autoFilled).toBe(true);
  });

  it('MA-348: counts that cannot be worked out stay those of the source and the layer is not marked auto-filled', () => {
    const base = createBlankLayer('base');
    const from = source({ seamless: { ...base.seamless, autoFilled: true } });
    const derived = layerOf(
      deriveBatchAssignment(from, { partKey: 'T', surfaceSize: null }, { sourceSurfaceSize: { u: 10, v: 10 }, updatedAt: AT }),
    );
    expect([derived.uv.repeatX, derived.uv.repeatY]).toEqual([4, 2]);
    expect(derived.seamless.autoFilled).toBe(false);
  });
});
