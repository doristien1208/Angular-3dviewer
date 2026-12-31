import type { SurfaceSize } from '@mki-ng/m3d/data';

/** What a host knows about one part. Every field may be absent. */
export interface PartInfo {
  /** Name shown to the user. Defaults to the name of the mesh. */
  name?: string;
  /** A second line under the name, for example the component the part belongs to. */
  label?: string;
  /** Parts with the same group key form a group. */
  groupKey?: string | null;
  /** Real size of one full UV tile on the part, in centimeters. */
  surfaceSize?: SurfaceSize | null;
  /** How storage names the part, when that is not the part key. */
  storageId?: string | null;
}

/** Answers what is known about a part; `null` or nothing for a part it does not know. */
export type PartInfoSource = (partKey: string) => PartInfo | null | undefined;
