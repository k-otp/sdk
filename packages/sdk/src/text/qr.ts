/**
 * QR code of a short text (byte mode, error correction M, versions 1-6: up to
 * 106 bytes), enough for an `sms:` link. Drawn in the page, so the number and
 * the code never reach an image service.
 */

/** Per version: data codewords, blocks and error-correction codewords per block. */
const VERSIONS: readonly (readonly [number, number, number])[] = [
  [16, 1, 10],
  [28, 1, 16],
  [44, 1, 26],
  [64, 2, 18],
  [86, 2, 24],
  [108, 4, 16],
];

const multiply = (x: number, y: number): number => {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
};

/** Reed-Solomon remainder of `data` with `degree` codewords. */
const errorCorrection = (data: number[], degree: number): number[] => {
  const divisor = new Array<number>(degree).fill(0);
  divisor[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      divisor[j] = multiply(divisor[j] ?? 0, root) ^ (divisor[j + 1] ?? 0);
    }
    root = multiply(root, 2);
  }
  const remainder = new Array<number>(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ (remainder.shift() ?? 0);
    remainder.push(0);
    for (let i = 0; i < degree; i++) {
      remainder[i] = (remainder[i] ?? 0) ^ multiply(divisor[i] ?? 0, factor);
    }
  }
  return remainder;
};

const codewords = (bytes: Uint8Array): [version: number, words: number[]] => {
  const index = VERSIONS.findIndex(([data]) => bytes.length <= data - 2);
  const spec = VERSIONS[index];
  if (!spec) throw new RangeError("Too long for a QR code.");
  const [capacity, blocks, degree] = spec;
  // Mode 0100, an 8-bit length, the bytes and a 0000 terminator: the whole
  // message sits half a byte off the byte grid.
  const data: number[] = [0x40 | (bytes.length >> 4)];
  let carry = bytes.length & 15;
  for (const byte of bytes) {
    data.push((carry << 4) | (byte >> 4));
    carry = byte & 15;
  }
  data.push(carry << 4);
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) {
    data.push(pad);
  }
  // In these versions every block has the same size.
  const size = capacity / blocks;
  const parts = Array.from({ length: blocks }, (_, i) =>
    data.slice(i * size, (i + 1) * size),
  );
  const checks = parts.map((part) => errorCorrection(part, degree));
  const words: number[] = [];
  for (const group of [parts, checks]) {
    for (let i = 0; i < (group[0]?.length ?? 0); i++) {
      for (const part of group) words.push(part[i] ?? 0);
    }
  }
  return [index + 1, words];
};

const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Penalty of the standard: runs, 2x2 blocks, finder look-alikes, balance. */
const penalty = (grid: boolean[][]): number => {
  const size = grid.length;
  let score = 0;
  let dark = 0;
  for (let a = 0; a < size; a++) {
    for (const at of [
      (b: number) => grid[a]?.[b],
      (b: number) => grid[b]?.[a],
    ]) {
      let line = "";
      for (let b = 0; b < size; b++) line += at(b) ? "1" : "0";
      for (const run of line.match(/0{5,}|1{5,}/g) ?? []) {
        score += run.length - 2;
      }
      for (let b = 0; b + 11 <= size; b++) {
        const part = line.slice(b, b + 11);
        if (part === "10111010000" || part === "00001011101") score += 40;
      }
    }
    for (let b = 0; b < size; b++) {
      const cell = grid[a]?.[b];
      if (cell) dark++;
      if (
        a + 1 < size &&
        b + 1 < size &&
        cell === grid[a]?.[b + 1] &&
        cell === grid[a + 1]?.[b] &&
        cell === grid[a + 1]?.[b + 1]
      ) {
        score += 3;
      }
    }
  }
  return score + Math.floor(Math.abs((dark * 20) / size ** 2 - 10)) * 10;
};

/** Rows of the QR code, `true` for a dark module, without the quiet zone. */
export const createQrCode = (text: string): boolean[][] => {
  const [version, words] = codewords(new TextEncoder().encode(text));
  const size = 17 + 4 * version;
  /** Function patterns: placed before the data and never masked. */
  const fixed = new Map<number, boolean>();
  const set = (x: number, y: number, dark: boolean): void => {
    if (x >= 0 && y >= 0 && x < size && y < size) fixed.set(y * size + x, dark);
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, ring !== 2 && ring !== 4);
      }
    }
  }
  if (version > 1) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        set(size - 7 + dx, size - 7 + dy, ring !== 1);
      }
    }
  }
  const format = (mask: number): void => {
    // Level M is 00, so the five data bits are the mask alone.
    let rest = mask;
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const bits = ((mask << 10) | rest) ^ 0x5412;
    const bit = (i: number): boolean => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  format(0);
  // Data: two columns at a time from the right, up and down in turn.
  const data = new Map<number, boolean>();
  let next = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step;
      for (const x of [right, right - 1]) {
        const cell = y * size + x;
        if (fixed.has(cell)) continue;
        data.set(
          cell,
          (((words[next >>> 3] ?? 0) >>> (7 - (next & 7))) & 1) === 1,
        );
        next++;
      }
    }
    upward = !upward;
  }
  let best: boolean[][] = [];
  let lowest = Number.POSITIVE_INFINITY;
  MASKS.forEach((masked, mask) => {
    format(mask);
    const grid = Array.from({ length: size }, (_, y) =>
      Array.from({ length: size }, (_, x) => {
        const cell = y * size + x;
        return fixed.get(cell) ?? data.get(cell) !== masked(x, y);
      }),
    );
    const score = penalty(grid);
    if (score < lowest) {
      lowest = score;
      best = grid;
    }
  });
  return best;
};
