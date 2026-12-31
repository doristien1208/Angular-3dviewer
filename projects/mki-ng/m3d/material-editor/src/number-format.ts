/**
 * Number handling of the fields of the material editor: reading what the user typed, keeping it
 * in range, and writing it back with a fixed number of decimals.
 */

/** The number a field holds; `null` for an empty text or one that is not a finite number. */
export function parseEditorNumber(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

export function clampEditorNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Text of a value with exactly `decimals` places, zero-padded. */
export function formatEditorNumber(value: number, decimals: number): string {
  return (Number.isFinite(value) ? value : 0).toFixed(Math.max(0, decimals));
}

/**
 * What a field holds after the user committed `text`: the typed number kept inside the range, or
 * the current value when the text is empty or not a number.
 */
export function commitEditorNumber(text: string, current: number, min: number, max: number): number {
  const typed = parseEditorNumber(text);
  return typed === null ? current : clampEditorNumber(typed, min, max);
}

/**
 * Position of a slider that stops at the lower limit and at every whole number: 0 stands for the
 * lower limit, any other position for itself.
 */
export function toIntegerStop(value: number, min: number): number {
  return value <= min ? 0 : Math.round(value);
}

/** The value a position of such a slider stands for. */
export function fromIntegerStop(position: number, min: number, max: number): number {
  return position <= 0 ? min : clampEditorNumber(Math.round(position), min, max);
}

/** Step of the repeat counts: fine up to the threshold of the limit, whole numbers above it. */
export function repeatStep(repeatMax: number, coarseThreshold: number): number {
  return repeatMax > coarseThreshold ? 1 : 0.1;
}
