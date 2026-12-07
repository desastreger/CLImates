'use strict';

/**
 * Pure zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, EC Level L, Versions 1..12).
 * Renders crisp SVG for the CLImates desktop modal and Unicode half-blocks for headless CLI.
 */

// Version 1..12 capacities & Reed-Solomon EC Level L block parameters:
// [totalCodewords, ecCodewordsPerBlock, numBlocksGroup1, dataCodewordsGroup1, numBlocksGroup2, dataCodewordsGroup2]
const VERSION_PARAMS_L = [
  null,
  [26, 7, 1, 19, 0, 0],     // v1  (max 17 bytes)
  [44, 10, 1, 34, 0, 0],    // v2  (max 32 bytes)
  [70, 15, 1, 55, 0, 0],    // v3  (max 53 bytes)
  [100, 20, 1, 80, 0, 0],   // v4  (max 78 bytes)
  [134, 26, 1, 108, 0, 0],  // v5  (max 106 bytes)
  [172, 18, 2, 68, 0, 0],   // v6  (max 134 bytes)
  [196, 20, 2, 78, 0, 0],   // v7  (max 154 bytes)
  [242, 24, 2, 97, 0, 0],   // v8  (max 192 bytes)
  [292, 30, 2, 116, 0, 0],  // v9  (max 230 bytes)
  [346, 18, 2, 68, 2, 69],  // v10 (max 271 bytes)
  [404, 20, 4, 81, 0, 0],   // v11 (max 321 bytes)
  [466, 24, 2, 92, 2, 93],  // v12 (max 367 bytes)
];

const ALIGNMENT_COORDS = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
];

// GF(256) log/exp tables (primitive polynomial 0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeRemainder(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function pickVersion(byteLen) {
  for (let v = 1; v < VERSION_PARAMS_L.length; v++) {
    const [, , g1Blocks, g1Data, g2Blocks, g2Data] = VERSION_PARAMS_L[v];
    const totalDataCodewords = g1Blocks * g1Data + g2Blocks * g2Data;
    const headerBits = 4 + (v <= 9 ? 8 : 16);
    const maxBytes = Math.floor((totalDataCodewords * 8 - headerBits) / 8);
    if (byteLen <= maxBytes) return v;
  }
  throw new Error('QR payload exceeds supported length (max 367 bytes)');
}

function encodeCodewords(bytes, version) {
  const [, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data] = VERSION_PARAMS_L[version];
  const totalData = g1Blocks * g1Data + g2Blocks * g2Data;
  const bits = [];

  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Byte mode indicator = 0100
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  const capacityBits = totalData * 8;
  const termLen = Math.min(4, capacityBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataWords = new Uint8Array(totalData);
  const filledBytes = bits.length / 8;
  for (let i = 0; i < filledBytes; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k];
    dataWords[i] = b;
  }
  for (let i = filledBytes; i < totalData; i++) {
    dataWords[i] = (i - filledBytes) % 2 === 0 ? 0xec : 0x11;
  }

  // Split into RS blocks & interleave
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < g1Blocks; i++) {
    const slice = dataWords.subarray(offset, offset + g1Data);
    offset += g1Data;
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeRemainder(slice, ecPerBlock));
  }
  for (let i = 0; i < g2Blocks; i++) {
    const slice = dataWords.subarray(offset, offset + g2Data);
    offset += g2Data;
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeRemainder(slice, ecPerBlock));
  }

  const out = [];
  const maxBlockData = Math.max(g1Data, g2Data);
  for (let col = 0; col < maxBlockData; col++) {
    for (const blk of dataBlocks) {
      if (col < blk.length) out.push(blk[col]);
    }
  }
  for (let col = 0; col < ecPerBlock; col++) {
    for (const blk of ecBlocks) {
      out.push(blk[col]);
    }
  }
  return out;
}

function computeFormatBits(maskPattern) {
  // EC Level L = 01
  const data = (0b01 << 3) | (maskPattern & 0x07);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function maskBit(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function penaltyScore(modules, size) {
  let score = 0;
  const linePenalty = (isCol) => {
    for (let i = 0; i < size; i++) {
      let runColor = -1;
      let runLen = 0;
      const history = [0, 0, 0, 0, 0, 0, 0];
      for (let j = 0; j < size; j++) {
        const bit = isCol ? modules[j][i] : modules[i][j];
        if (bit === runColor) {
          runLen++;
          if (runLen === 5) score += 3;
          else if (runLen > 5) score += 1;
        } else {
          history.shift();
          history.push(runLen);
          runColor = bit;
          runLen = 1;
        }
      }
      // Finder-like 1:1:3:1:1 patterns
      for (let j = 0; j <= size - 7; j++) {
        const at = (k) => (isCol ? modules[j + k][i] : modules[i][j + k]);
        if (
          at(0) && !at(1) && at(2) && at(3) && at(4) && !at(5) && at(6)
        ) {
          const whiteBefore =
            j >= 4 && !at(-1) && !at(-2) && !at(-3) && !at(-4);
          const whiteAfter =
            j + 10 < size && !at(7) && !at(8) && !at(9) && !at(10);
          if (whiteBefore || whiteAfter) score += 40;
        }
      }
    }
  };

  linePenalty(false);
  linePenalty(true);

  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const b = modules[r][c];
      if (b) darkCount++;
      if (r < size - 1 && c < size - 1) {
        if (
          b === modules[r][c + 1] &&
          b === modules[r + 1][c] &&
          b === modules[r + 1][c + 1]
        ) {
          score += 3;
        }
      }
    }
  }
  const pct = (darkCount * 100) / (size * size);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

function encodeQrMatrix(text) {
  const bytes = Buffer.from(String(text), 'utf8');
  const version = pickVersion(bytes.length);
  const size = version * 4 + 17;
  const codewords = encodeCodewords(bytes, version);

  const base = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    base[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  const placeFinder = (topR, leftC) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inside =
          dr >= 0 &&
          dr <= 6 &&
          dc >= 0 &&
          dc <= 6 &&
          (dr === 0 ||
            dr === 6 ||
            dc === 0 ||
            dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(topR + dr, leftC + dc, inside);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const coords = ALIGNMENT_COORDS[version];
  for (let i = 0; i < coords.length; i++) {
    for (let j = 0; j < coords.length; j++) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === coords.length - 1) ||
        (i === coords.length - 1 && j === 0)
      ) {
        continue;
      }
      const cr = coords[i];
      const cc = coords[j];
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFunc(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  // Dark module & reserve format info slots
  setFunc(size - 8, 8, true);
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      if (!isFunc[8][i]) setFunc(8, i, false);
      if (!isFunc[i][8]) setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, false);
    if (i < 7) setFunc(size - 1 - i, 8, false);
  }

  if (version >= 7) {
    const vBits = computeVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(b, a, bit);
      setFunc(a, b, bit);
    }
  }

  // Zigzag data placement
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (!isFunc[r][c]) {
          let dark = false;
          if (bitIdx < totalBits) {
            dark = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
            bitIdx++;
          }
          base[r][c] = dark ? 1 : 0;
        }
      }
    }
    upward = !upward;
  }

  const writeFormatInfo = (grid, mask) => {
    const bits = computeFormatBits(mask);
    // First copy: around top-left finder (grid[row][col])
    for (let i = 0; i <= 5; i++) grid[i][8] = (bits >>> i) & 1;
    grid[7][8] = (bits >>> 6) & 1;
    grid[8][8] = (bits >>> 7) & 1;
    grid[8][7] = (bits >>> 8) & 1;
    for (let i = 9; i < 15; i++) grid[8][14 - i] = (bits >>> i) & 1;

    // Second copy: top-right horizontal (row 8) + bottom-left vertical (col 8)
    for (let i = 0; i < 8; i++) grid[8][size - 1 - i] = (bits >>> i) & 1;
    for (let i = 8; i < 15; i++) grid[size - 15 + i][8] = (bits >>> i) & 1;
    grid[size - 8][8] = 1;
  };

  let bestGrid = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.map((row) => Uint8Array.from(row));
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && maskBit(mask, r, c)) {
          candidate[r][c] ^= 1;
        }
      }
    }
    writeFormatInfo(candidate, mask);
    const sc = penaltyScore(candidate, size);
    if (sc < bestScore) {
      bestScore = sc;
      bestGrid = candidate;
    }
  }

  return { size, modules: bestGrid };
}

function renderQrSvg(text, { margin = 3, dark = '#111827', light = '#ffffff' } = {}) {
  const { size, modules } = encodeQrMatrix(text);
  const total = size + margin * 2;
  let pathData = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) {
        pathData += `M${c + margin},${r + margin}h1v1h-1z`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="QR Code"><rect width="${total}" height="${total}" fill="${light}"/><path d="${pathData}" fill="${dark}"/></svg>`;
}

function renderQrTerminal(text, { margin = 2 } = {}) {
  const { size, modules } = encodeQrMatrix(text);
  const total = size + margin * 2;
  const isDark = (r, c) => {
    const mr = r - margin;
    const mc = c - margin;
    if (mr < 0 || mc < 0 || mr >= size || mc >= size) return false;
    return modules[mr][mc] === 1;
  };
  const lines = [];
  for (let r = 0; r < total; r += 2) {
    let line = '\x1b[47;30m';
    for (let c = 0; c < total; c++) {
      const top = isDark(r, c);
      const bot = r + 1 < total ? isDark(r + 1, c) : false;
      if (top && bot) line += '█';
      else if (top && !bot) line += '▀';
      else if (!top && bot) line += '▄';
      else line += ' ';
    }
    line += '\x1b[0m';
    lines.push(line);
  }
  return lines.join('\n');
}

module.exports = {
  encodeQrMatrix,
  renderQrSvg,
  renderQrTerminal,
};
