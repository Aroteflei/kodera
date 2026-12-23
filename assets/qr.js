// El QR de la página /puntitos/<código>, con el diseño de Puntitos: puntos redondos, esquinas redondeadas y el ícono en el
// medio. El cálculo es el de la app (src/qr.js, port de qrcode-generator, de Kazuhiko Arase, MIT), acá con corrección Q:
// se lee aunque falte hasta un 25 %, y el ícono tapa menos del 5 %. Lo usa también el que hace los QR para imprimir.

const G15 = 0x537;
const G15_MASK = 0x5412;

const QRMath = (function () {
  const EXP = new Array(256), LOG = new Array(256);
  for (let i = 0; i < 8; i++) EXP[i] = 1 << i;
  for (let i = 8; i < 256; i++) EXP[i] = EXP[i - 4] ^ EXP[i - 5] ^ EXP[i - 6] ^ EXP[i - 8];
  for (let i = 0; i < 255; i++) LOG[EXP[i]] = i;
  return {
    glog(n) { if (n < 1) throw new Error('glog(' + n + ')'); return LOG[n]; },
    gexp(n) { while (n < 0) n += 255; while (n >= 255) n -= 255; return EXP[n]; }
  };
})();

function QRPolynomial(num, shift) {
  let offset = 0;
  while (offset < num.length && num[offset] === 0) offset++;
  this.num = new Array(num.length - offset + shift).fill(0);
  for (let i = 0; i < num.length - offset; i++) this.num[i] = num[i + offset];
}
QRPolynomial.prototype.get = function (i) { return this.num[i]; };
QRPolynomial.prototype.getLength = function () { return this.num.length; };
QRPolynomial.prototype.multiply = function (e) {
  const num = new Array(this.getLength() + e.getLength() - 1).fill(0);
  for (let i = 0; i < this.getLength(); i++)
    for (let j = 0; j < e.getLength(); j++)
      num[i + j] ^= QRMath.gexp(QRMath.glog(this.get(i)) + QRMath.glog(e.get(j)));
  return new QRPolynomial(num, 0);
};
QRPolynomial.prototype.mod = function (e) {
  if (this.getLength() - e.getLength() < 0) return this;
  const ratio = QRMath.glog(this.get(0)) - QRMath.glog(e.get(0));
  const num = this.num.slice();
  for (let i = 0; i < e.getLength(); i++) num[i] ^= QRMath.gexp(QRMath.glog(e.get(i)) + ratio);
  return new QRPolynomial(num, 0).mod(e);
};

function getErrorCorrectPolynomial(ec) {
  let a = new QRPolynomial([1], 0);
  for (let i = 0; i < ec; i++) a = a.multiply(new QRPolynomial([1, QRMath.gexp(i)], 0));
  return a;
}

// Corrección Q, por versión: [bloques, total, datos], y otra vez si los bloques no son todos iguales.
const RS_BLOCK = {
  1: [1, 26, 13], 2: [1, 44, 22], 3: [2, 35, 17],
  4: [2, 50, 24], 5: [2, 33, 15, 2, 34, 16], 6: [4, 43, 19]
};
export function getRSBlocks(version) {
  const row = RS_BLOCK[version];
  const out = [];
  for (let k = 0; k < row.length; k += 3) for (let i = 0; i < row[k]; i++) out.push({ totalCount: row[k + 1], dataCount: row[k + 2] });
  return out;
}

const PATTERN_POSITION = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34] };

function BitBuffer() { this.buffer = []; this.length = 0; }
BitBuffer.prototype.getLengthInBits = function () { return this.length; };
BitBuffer.prototype.putBit = function (bit) {
  const idx = Math.floor(this.length / 8);
  if (this.buffer.length <= idx) this.buffer.push(0);
  if (bit) this.buffer[idx] |= (0x80 >>> (this.length % 8));
  this.length++;
};
BitBuffer.prototype.put = function (num, len) {
  for (let i = 0; i < len; i++) this.putBit(((num >>> (len - i - 1)) & 1) === 1);
};

function createData(version, dataBytes) {
  const rs = getRSBlocks(version);
  const buffer = new BitBuffer();
  buffer.put(4, 4);                 // byte mode
  buffer.put(dataBytes.length, 8);  // length (version < 10)
  for (const b of dataBytes) buffer.put(b, 8);
  let totalData = 0; for (const r of rs) totalData += r.dataCount;
  if (buffer.getLengthInBits() > totalData * 8) throw new Error('QR data overflow');
  if (buffer.getLengthInBits() + 4 <= totalData * 8) buffer.put(0, 4);
  while (buffer.getLengthInBits() % 8 !== 0) buffer.putBit(false);
  while (true) {
    if (buffer.getLengthInBits() >= totalData * 8) break;
    buffer.put(0xEC, 8);
    if (buffer.getLengthInBits() >= totalData * 8) break;
    buffer.put(0x11, 8);
  }
  return createBytes(buffer, rs);
}

function createBytes(buffer, rsBlocks) {
  let offset = 0, maxDc = 0, maxEc = 0;
  const dcdata = [], ecdata = [];
  for (const blk of rsBlocks) {
    const dc = blk.dataCount, ec = blk.totalCount - dc;
    maxDc = Math.max(maxDc, dc); maxEc = Math.max(maxEc, ec);
    const d = new Array(dc);
    for (let i = 0; i < dc; i++) d[i] = 0xff & buffer.buffer[i + offset];
    offset += dc;
    const rsPoly = getErrorCorrectPolynomial(ec);
    const rawPoly = new QRPolynomial(d, rsPoly.getLength() - 1);
    const modPoly = rawPoly.mod(rsPoly);
    const e = new Array(rsPoly.getLength() - 1);
    for (let i = 0; i < e.length; i++) {
      const mi = i + modPoly.getLength() - e.length;
      e[i] = mi >= 0 ? modPoly.get(mi) : 0;
    }
    dcdata.push(d); ecdata.push(e);
  }
  let totalCount = 0; for (const blk of rsBlocks) totalCount += blk.totalCount;
  const out = new Array(totalCount); let idx = 0;
  for (let i = 0; i < maxDc; i++) for (let b = 0; b < rsBlocks.length; b++) if (i < dcdata[b].length) out[idx++] = dcdata[b][i];
  for (let i = 0; i < maxEc; i++) for (let b = 0; b < rsBlocks.length; b++) if (i < ecdata[b].length) out[idx++] = ecdata[b][i];
  return out;
}

function getBCHDigit(data) { let digit = 0; while (data !== 0) { digit++; data >>>= 1; } return digit; }
function getBCHTypeInfo(data) {
  let d = data << 10;
  while (getBCHDigit(d) - getBCHDigit(G15) >= 0) d ^= (G15 << (getBCHDigit(d) - getBCHDigit(G15)));
  return ((data << 10) | d) ^ G15_MASK;
}

function maskFn(m, i, j) {
  switch (m) {
    case 0: return (i + j) % 2 === 0;
    case 1: return i % 2 === 0;
    case 2: return j % 3 === 0;
    case 3: return (i + j) % 3 === 0;
    case 4: return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0;
    case 5: return (i * j) % 2 + (i * j) % 3 === 0;
    case 6: return ((i * j) % 2 + (i * j) % 3) % 2 === 0;
    case 7: return ((i * j) % 3 + (i + j) % 2) % 2 === 0;
  }
}

function makeMatrix(version, size, data, mask) {
  const modules = [];
  for (let r = 0; r < size; r++) modules.push(new Array(size).fill(null));

  function probe(row, col) {
    for (let r = -1; r <= 7; r++) {
      if (row + r <= -1 || size <= row + r) continue;
      for (let c = -1; c <= 7; c++) {
        if (col + c <= -1 || size <= col + c) continue;
        modules[row + r][col + c] =
          (0 <= r && r <= 6 && (c === 0 || c === 6)) ||
          (0 <= c && c <= 6 && (r === 0 || r === 6)) ||
          (2 <= r && r <= 4 && 2 <= c && c <= 4);
      }
    }
  }
  probe(0, 0); probe(size - 7, 0); probe(0, size - 7);

  const pos = PATTERN_POSITION[version];
  for (const r of pos) for (const c of pos) {
    if (modules[r][c] !== null) continue;
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++)
      modules[r + dr][c + dc] = (dr === -2 || dr === 2 || dc === -2 || dc === 2 || (dr === 0 && dc === 0));
  }

  for (let i = 8; i < size - 8; i++) {
    if (modules[i][6] === null) modules[i][6] = i % 2 === 0;
    if (modules[6][i] === null) modules[6][i] = i % 2 === 0;
  }

  const bits = getBCHTypeInfo((3 << 3) | mask); // Q = 3
  for (let i = 0; i < 15; i++) {
    const mod = ((bits >> i) & 1) === 1;
    if (i < 6) modules[i][8] = mod;
    else if (i < 8) modules[i + 1][8] = mod;
    else modules[size - 15 + i][8] = mod;
  }
  for (let i = 0; i < 15; i++) {
    const mod = ((bits >> i) & 1) === 1;
    if (i < 8) modules[8][size - i - 1] = mod;
    else if (i < 9) modules[8][15 - i - 1 + 1] = mod;
    else modules[8][15 - i - 1] = mod;
  }
  modules[size - 8][8] = true; // dark module

  // map data
  let inc = -1, row = size - 1, bitIndex = 7, byteIndex = 0;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    while (true) {
      for (let c = 0; c < 2; c++) {
        if (modules[row][col - c] === null) {
          let dark = false;
          if (byteIndex < data.length) dark = ((data[byteIndex] >>> bitIndex) & 1) === 1;
          if (maskFn(mask, row, col - c)) dark = !dark;
          modules[row][col - c] = dark;
          bitIndex--;
          if (bitIndex === -1) { byteIndex++; bitIndex = 7; }
        }
      }
      row += inc;
      if (row < 0 || size <= row) { row -= inc; inc = -inc; break; }
    }
  }
  return modules;
}

function lostPoint(modules, size) {
  let lost = 0;
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
    let same = 0; const dark = modules[row][col];
    for (let r = -1; r <= 1; r++) {
      if (row + r < 0 || size <= row + r) continue;
      for (let c = -1; c <= 1; c++) {
        if (col + c < 0 || size <= col + c) continue;
        if (r === 0 && c === 0) continue;
        if (dark === modules[row + r][col + c]) same++;
      }
    }
    if (same > 5) lost += (3 + same - 5);
  }
  for (let row = 0; row < size - 1; row++) for (let col = 0; col < size - 1; col++) {
    let count = 0;
    if (modules[row][col]) count++;
    if (modules[row + 1][col]) count++;
    if (modules[row][col + 1]) count++;
    if (modules[row + 1][col + 1]) count++;
    if (count === 0 || count === 4) lost += 3;
  }
  for (let row = 0; row < size; row++) for (let col = 0; col < size - 6; col++) {
    if (modules[row][col] && !modules[row][col + 1] && modules[row][col + 2] && modules[row][col + 3] && modules[row][col + 4] && !modules[row][col + 5] && modules[row][col + 6]) lost += 40;
  }
  for (let col = 0; col < size; col++) for (let row = 0; row < size - 6; row++) {
    if (modules[row][col] && !modules[row + 1][col] && modules[row + 2][col] && modules[row + 3][col] && modules[row + 4][col] && !modules[row + 5][col] && modules[row + 6][col]) lost += 40;
  }
  let darkCount = 0;
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) if (modules[row][col]) darkCount++;
  const ratio = Math.abs(100 * darkCount / (size * size) - 50) / 5;
  lost += ratio * 10;
  return lost;
}

// Desde la versión 4 (33 × 33): entran todas las direcciones de /puntitos/ y salen todas con el mismo tamaño de punto.
export function makeQR(text, minVersion = 4) {
  const bytes = Array.from(new TextEncoder().encode(text));
  let version = minVersion;
  for (; version <= 6; version++) {
    let totalData = 0; for (const r of getRSBlocks(version)) totalData += r.dataCount;
    if (4 + 8 + bytes.length * 8 <= totalData * 8) break;
  }
  if (version > 6) throw new Error('QR text too long for v1-6');
  const data = createData(version, bytes);
  const size = version * 4 + 17;
  let best = null, bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const m = makeMatrix(version, size, data, mask);
    const p = lostPoint(m, size);
    if (p < bestPenalty) { bestPenalty = p; best = m; }
  }
  return { size, version, modules: best };
}

const f = (x) => +x.toFixed(3);
// Un rectángulo redondeado y un círculo, como trazos.
const rr = (x, y, w, r) => `M${f(x + r)} ${f(y)}h${f(w - 2 * r)}a${r} ${r} 0 0 1 ${r} ${r}v${f(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${r}h${f(2 * r - w)}a${r} ${r} 0 0 1 ${-r} ${-r}v${f(2 * r - w)}a${r} ${r} 0 0 1 ${r} ${-r}z`;
const circulo = (x, y, r) => `M${f(x - r)} ${f(y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;

// El dibujo, en unidades de punto y sin margen: el margen claro (4 puntos o más) lo pone la carta donde va.
export function dibujarQR(text, id = 'qr') {
  const { size: n, version, modules } = makeQR(text);
  const esquinas = [[0, 0], [n - 7, 0], [0, n - 7]];
  const a = n - 7, z = version > 5 ? 9 : 7, z0 = (n - z) / 2; // la esquina chica (de la versión 2 a la 6 hay una sola) y el lugar del ícono
  const libre = (x, y) => !esquinas.some(([ex, ey]) => x >= ex && x < ex + 7 && y >= ey && y < ey + 7)
    && !(Math.abs(x - a) <= 2 && Math.abs(y - a) <= 2) && !(x >= z0 && x < z0 + z && y >= z0 && y < z0 + z);
  let puntos = '', ojos = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (modules[y][x] && libre(x, y)) puntos += circulo(x + 0.5, y + 0.5, 0.43);
  for (const [x, y] of esquinas) ojos += rr(x, y, 7, 2.2) + rr(x + 1, y + 1, 5, 1.45) + rr(x + 2, y + 2, 3, 0.95);
  ojos += rr(a - 2, a - 2, 5, 1.5) + rr(a - 1, a - 1, 3, 0.8) + circulo(a + 0.5, a + 0.5, 0.5);
  const w = z - 0.9, i0 = z0 + 0.45; // el ícono de la app, con un poco de aire alrededor
  const dorados = [-1, 0, 1].map((k) => circulo(i0 + w / 2 + k * w * 0.127, i0 + w * 0.624, f(w * 0.041))).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" aria-hidden="true"><defs><radialGradient id="${id}-pano" cx="50%" cy="50%" r="70.7%">`
    + '<stop offset="0" stop-color="#1b543a"/><stop offset=".32" stop-color="#174a32"/><stop offset=".57" stop-color="#13422d"/><stop offset=".71" stop-color="#103927"/><stop offset="1" stop-color="#052014"/></radialGradient></defs>'
    + `<path d="${ojos}" fill="#0b2b1c" fill-rule="evenodd"/><path d="${puntos}" fill="#0b2b1c"/>`
    + `<path d="${rr(i0, i0, w, f(w * 0.225))}" fill="url(#${id}-pano)"/><path d="${dorados}" fill="#e2bb4e"/></svg>`;
}
