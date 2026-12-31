import {
  clampEditorNumber,
  commitEditorNumber,
  formatEditorNumber,
  fromIntegerStop,
  parseEditorNumber,
  repeatStep,
  toIntegerStop,
} from './number-format';

describe('editor numbers', () => {
  it('ME-244: empty text and text that is no number are no value', () => {
    expect(parseEditorNumber('')).toBeNull();
    expect(parseEditorNumber('   ')).toBeNull();
    expect(parseEditorNumber('abc')).toBeNull();
    expect(parseEditorNumber('Infinity')).toBeNull();
    expect(parseEditorNumber(' 0.25 ')).toBe(0.25);
  });

  it('ME-243: a committed number is kept between the two ends of its range', () => {
    expect(clampEditorNumber(1.4, 0, 1)).toBe(1);
    expect(clampEditorNumber(-3, 0, 1)).toBe(0);
    expect(commitEditorNumber('7', 0.5, 0, 1)).toBe(1);
    expect(commitEditorNumber('-7', 0.5, 0, 1)).toBe(0);
  });

  it('ME-244: committing text that is no number keeps the current value', () => {
    expect(commitEditorNumber('', 0.5, 0, 1)).toBe(0.5);
    expect(commitEditorNumber('x', 0.5, 0, 1)).toBe(0.5);
  });

  it('ME-245, ME-246: numbers are written with a fixed count of decimals, padded with zeros', () => {
    expect(formatEditorNumber(0.5, 2)).toBe('0.50');
    expect(formatEditorNumber(3, 1)).toBe('3.0');
    expect(formatEditorNumber(45.4, 0)).toBe('45');
    expect(formatEditorNumber(Number.NaN, 2)).toBe('0.00');
  });

  it('ME-194: the repeat step is 0.1 up to the threshold and 1 above it', () => {
    expect(repeatStep(10, 100)).toBe(0.1);
    expect(repeatStep(100, 100)).toBe(0.1);
    expect(repeatStep(101, 100)).toBe(1);
  });

  it('ME-194: with a step of 1 the slider stops at the lower end and at whole numbers', () => {
    expect(toIntegerStop(0.1, 0.1)).toBe(0);
    expect(toIntegerStop(3.4, 0.1)).toBe(3);
    expect(fromIntegerStop(0, 0.1, 200)).toBe(0.1);
    expect([1, 2, 3].map((stop) => fromIntegerStop(stop, 0.1, 200))).toEqual([1, 2, 3]);
    expect(fromIntegerStop(500, 0.1, 200)).toBe(200);
  });
});
