// Rubik's Cube solver — my own implementation of Herbert Kociemba's two-phase
// algorithm (see the notes in the solver code). Node 22, standard library
// only. Reads each /input/<id>/cube.txt (54-char Kociemba facelet string)
// and writes /input's answers as /output/<id>/solution.txt.
// Deterministic: every budget is a node count, never the clock, so two runs
// on the same set write byte-identical files.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Rubik's Cube solver — my own implementation of Herbert Kociemba's two-phase
// algorithm, written from the algorithm's description (not copied from any
// existing solver). The cube geometry (facelet net, Kociemba move conventions)
// is the competition's own definition; everything else here — the coordinate
// codecs, the move/pruning tables generated at runtime by BFS, and the search
// — is my own code.
//
// Idea: phase 1 brings the cube into the subgroup H = <U, D, R2, F2, L2, B2>
// (all corners/edges oriented, UD-slice edges in the slice) by iterative
// deepening over the coordinates (twist, flip, slice); phase 2 solves inside
// H over the coordinates (corner permutation, edge permutation, slice
// permutation, parity). Unlike a first-solution search, this keeps looking
// for shorter totals until a node budget is spent or a target length is met.
// All budgets are node counts, never the clock, so two runs on the same set
// are byte-identical.

const FACES = 'URFDLB';

// ---------------------------------------------------------------- geometry
// Corner positions URF UFL ULB UBR DFR DLF DBL DRB = 0..7;
// edge positions UR UF UL UB DR DF DL DB FR FL BL BR = 0..11.
// A basic move is the cubie permutation + orientation change of one clockwise
// quarter turn of a face, as seen looking at that face.
const BASIC = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
// Facelet indices of each corner / edge position, from the net (faces in the
// order U, R, F, D, L, B; U up for the side faces, F at the bottom of U).
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function moveName(m) {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

// ---------------------------------------------------------------- cube state
function freshCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}
function resetCube(c) {
  for (let i = 0; i < 8; i++) { c.cp[i] = i; c.co[i] = 0; }
  for (let i = 0; i < 12; i++) { c.ep[i] = i; c.eo[i] = 0; }
}
function copyCube(dst, src) {
  for (let i = 0; i < 8; i++) { dst.cp[i] = src.cp[i]; dst.co[i] = src.co[i]; }
  for (let i = 0; i < 12; i++) { dst.ep[i] = src.ep[i]; dst.eo[i] = src.eo[i]; }
}

const TMP1 = freshCube(); // scratch cubes for move application
const TMP2 = freshCube();
// dst = src with move number m (face*3 + power) applied. `corners`/`edges`
// pick which half of the cube is moved (the other half is left untouched).
// src is never written: the quarter turns ping-pong between the scratch
// cubes, so the caller can reuse src for the next move.
function applyMoveInto(dst, src, m, corners, edges) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  if (corners) turnCornerInto(TMP1, src, face);
  if (edges) turnEdgeInto(TMP1, src, face);
  let a = TMP1;
  let b = TMP2;
  for (let k = 1; k < times; k++) {
    if (corners) turnCornerInto(b, a, face);
    if (edges) turnEdgeInto(b, a, face);
    const t = a; a = b; b = t;
  }
  if (a !== dst) copyCube(dst, a);
}

// dst = src with one clockwise quarter turn of `face` applied, corners only.
function turnCornerInto(dst, src, face) {
  const mv = BASIC[face];
  const scp = src.cp, sco = src.co, dcp = dst.cp, dco = dst.co;
  for (let i = 0; i < 8; i++) {
    const s = mv.cp[i];
    dcp[i] = scp[s];
    dco[i] = (sco[s] + mv.co[i]) % 3;
  }
}
// dst = src with one clockwise quarter turn of `face` applied, edges only.
function turnEdgeInto(dst, src, face) {
  const mv = BASIC[face];
  const sep = src.ep, seo = src.eo, dep = dst.ep, deo = dst.eo;
  for (let i = 0; i < 12; i++) {
    const s = mv.ep[i];
    dep[i] = sep[s];
    deo[i] = (seo[s] + mv.eo[i]) % 2;
  }
}
// ---------------------------------------------------------------- facelets
function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

function parseCube(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = freshCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Apply move number m to a cube object in place (used by tests / tools).
function applyMove(c, m) {
  const w = freshCube();
  applyMoveInto(w, c, m, true, true);
  copyCube(c, w);
  return c;
}

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800];
function cnk(n, k) {
  if (n < k || k < 0) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i > n - k; i--, j++) s = (s * i) / j;
  return s;
}
function rotL(a, l, r) {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
}
function rotR(a, l, r) {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
}

// Factorial-number-system index of the positions of the cubies start..end
// inside `perm` (a permutation array). fromEnd scans the positions from the
// far end, which is the convention for the FR..BR (slice) coordinate.
function permIndexGet(perm, start, end, fromEnd) {
  const maxAll = perm.length - 1;
  const maxOur = end - start;
  const maxB = FACT[maxOur + 1];
  const our = new Array(maxOur + 1).fill(0);
  let a = 0;
  let x = 0;
  if (fromEnd) {
    for (let j = maxAll; j >= 0; j--) {
      if (perm[j] >= start && perm[j] <= end) {
        a += cnk(maxAll - j, x + 1);
        our[maxOur - x] = perm[j];
        x++;
      }
    }
  } else {
    for (let j = 0; j <= maxAll; j++) {
      if (perm[j] >= start && perm[j] <= end) {
        a += cnk(j, x + 1);
        our[x] = perm[j];
        x++;
      }
    }
  }
  let b = 0;
  for (let j = maxOur; j >= 0; j--) {
    let k = 0;
    while (our[j] !== start + j) { rotL(our, 0, j); k++; }
    b = (j + 1) * b + k;
  }
  return a * maxB + b;
}

function permIndexSet(perm, start, end, fromEnd, index) {
  const maxAll = perm.length - 1;
  const maxOur = end - start;
  const maxB = FACT[maxOur + 1];
  const our = new Array(maxOur + 1);
  for (let i = 0; i <= maxOur; i++) our[i] = i + start;
  let b = index % maxB;
  let a = (index / maxB) | 0;
  for (let i = 0; i <= maxAll; i++) perm[i] = -1;
  for (let j = 1; j <= maxOur; j++) {
    let k = b % (j + 1);
    b = (b / (j + 1)) | 0;
    while (k > 0) { rotR(our, 0, j); k--; }
  }
  let x = maxOur;
  if (fromEnd) {
    for (let j = 0; j <= maxAll; j++) {
      const cc = cnk(maxAll - j, x + 1);
      if (a - cc >= 0) {
        perm[j] = our[maxOur - x];
        a -= cc;
        x--;
      }
    }
  } else {
    for (let j = maxAll; j >= 0; j--) {
      const cc = cnk(j, x + 1);
      if (a - cc >= 0) {
        perm[j] = our[x];
        a -= cc;
        x--;
      }
    }
  }
}

function getTwist(c) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
}
function setTwist(c, v) {
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    const o = v % 3;
    v = (v / 3) | 0;
    c.co[i] = o;
    s += o;
  }
  c.co[7] = (3 - (s % 3)) % 3;
}
function getFlip(c) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
}
function setFlip(c, v) {
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    const o = v % 2;
    v = (v / 2) | 0;
    c.eo[i] = o;
    s += o;
  }
  c.eo[11] = (2 - (s % 2)) % 2;
}
function cornerParity(cp) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cp[j] > cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- tables
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRTOBR = 11880;
const N_SLICE1 = 495; // UD-slice combination (which 4 of 12 positions)
const N_SLICE2 = 24; // UD-slice permutation (order of the 4 slice edges)
const N_URFTODLF = 20160;
const N_URTODF = 20160;

// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
// Corner parity after a move: a quarter turn flips it, a half turn keeps it.
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

// Moves allowed after a move of face `last` (6 = no previous move): never the
// same face twice, and opposite faces only in the order U D, R L, F B, so the
// same cube state is never reached by two orders of one pair.
function buildNext(moves) {
  const out = [];
  for (let last = 0; last < 7; last++) {
    const arr = [];
    for (const m of moves) {
      const face = (m / 3) | 0;
      if (last === 6) { arr.push(m); continue; }
      if (face === last) continue;
      if (last === 3 && face === 0) continue;
      if (last === 4 && face === 1) continue;
      if (last === 5 && face === 2) continue;
      arr.push(m);
    }
    out.push(Int8Array.from(arr));
  }
  return out;
}
const NEXT1 = buildNext(Array.from({ length: 18 }, (_, m) => m));
const NEXT2 = buildNext(MOVES2);
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

const T = {};

function buildMoveTable(size, corners, getFn, setFn) {
  const table = new Int32Array(size * 18);
  const w1 = freshCube();
  const w2 = freshCube();
  for (let i = 0; i < size; i++) {
    resetCube(w1);
    setFn(w1, i);
    for (let m = 0; m < 18; m++) {
      applyMoveInto(w2, w1, m, corners, !corners);
      table[i * 18 + m] = getFn(w2);
    }
  }
  return table;
}

// Breadth-first distances from the solved state over `moves`.
function buildPruning(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const q = new Int32Array(size);
  let head = 0;
  let tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const cur = q[head++];
    const d = table[cur] + 1;
    for (let k = 0; k < moves.length; k++) {
      const nxt = next(cur, moves[k]);
      if (table[nxt] === 255) {
        table[nxt] = d;
        q[tail++] = nxt;
      }
    }
  }
  return table;
}

function initTables() {
  if (T.ready) return T;
  T.twist = buildMoveTable(N_TWIST, true, getTwist, setTwist);
  T.flip = buildMoveTable(N_FLIP, false, getFlip, setFlip);
  T.FRtoBR = buildMoveTable(N_FRTOBR, false,
    (c) => permIndexGet(c.ep, 8, 11, true),
    (c, v) => permIndexSet(c.ep, 8, 11, true, v));
  T.URFtoDLF = buildMoveTable(N_URFTODLF, true,
    (c) => permIndexGet(c.cp, 0, 5, false),
    (c, v) => permIndexSet(c.cp, 0, 5, false, v));
  T.URtoDF = buildMoveTable(N_URTODF, false,
    (c) => permIndexGet(c.ep, 0, 5, false),
    (c, v) => permIndexSet(c.ep, 0, 5, false, v));
  // Slice transitions, precomputed from the FRtoBR move table:
  //  - phase 1: slice is the combination (a = FRtoBR / 24); the next
  //    combination depends only on (slice, move).
  //  - phase 2: the slice edges sit in the slice positions, so the FRtoBR
  //    coordinate is just the permutation (a = 0); the next permutation
  //    depends only on (slice, move) for phase-2 moves.
  T.sliceMove1 = new Int32Array(N_SLICE1 * 18);
  for (let s = 0; s < N_SLICE1; s++) {
    for (let m = 0; m < 18; m++) T.sliceMove1[s * 18 + m] = (T.FRtoBR[s * 24 * 18 + m] / 24) | 0;
  }
  T.sliceMove2 = new Int32Array(N_SLICE2 * 18);
  for (let s = 0; s < N_SLICE2; s++) {
    for (let m = 0; m < 18; m++) T.sliceMove2[s * 18 + m] = T.FRtoBR[s * 18 + m];
  }
  const all18 = Array.from({ length: 18 }, (_, m) => m);
  T.sliceTwist = buildPruning(N_SLICE1 * N_TWIST, all18, (i, m) => {
    const slice = i % N_SLICE1;
    const twist = (i / N_SLICE1) | 0;
    return T.twist[twist * 18 + m] * N_SLICE1 + T.sliceMove1[slice * 18 + m];
  });
  T.sliceFlip = buildPruning(N_SLICE1 * N_FLIP, all18, (i, m) => {
    const slice = i % N_SLICE1;
    const flip = (i / N_SLICE1) | 0;
    return T.flip[flip * 18 + m] * N_SLICE1 + T.sliceMove1[slice * 18 + m];
  });
  T.sliceURFtoDLFParity = buildPruning(N_SLICE2 * N_URFTODLF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URFtoDLF[c * 18 + m] * N_SLICE2 + T.sliceMove2[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.sliceURtoDFParity = buildPruning(N_SLICE2 * N_URTODF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URtoDF[c * 18 + m] * N_SLICE2 + T.sliceMove2[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.ready = true;
  return T;
}

// ---------------------------------------------------------------- search
const CFG = {
  nodesPerCube: 10000000, // deterministic work budget per cube (not the clock)
  targetLen: 19, // stop a cube's search once a solution this short is found
  maxLen: 22, // only totals up to this are sought first (a longer total is
  // never better than the house baseline's first solution, and capping the
  // search here keeps the phase-2 attempts bounded; a fallback below the
  // main search still finds a longer solution if none this short exists)
  maxD1: 12, // phase-1 depth never needs more (every cube reaches H in <= 12)
};

// Apply one clockwise quarter turn of `face` to the cp/ep arrays in place
// (orientations are not needed for phase-2 coordinates).
const _cp = new Array(8);
const _ep = new Array(12);
function applyFaceToArrays(cp, ep, face) {
  const mv = BASIC[face];
  for (let i = 0; i < 8; i++) _cp[i] = cp[mv.cp[i]];
  for (let i = 0; i < 8; i++) cp[i] = _cp[i];
  for (let i = 0; i < 12; i++) _ep[i] = ep[mv.ep[i]];
  for (let i = 0; i < 12; i++) ep[i] = _ep[i];
}

// Solve one cube. Returns { moves: number[] | null, nodes }.
function solveCube(cube) {
  initTables();
  const flip0 = getFlip(cube);
  const twist0 = getTwist(cube);
  const slice0 = (permIndexGet(cube.ep, 8, 11, true) / 24) | 0;
  const budget = CFG.nodesPerCube;
  const target = CFG.targetLen;
  const path = new Int8Array(32);
  let best = null;
  let bestLen = CFG.maxLen + 1;
  let spent = 0;
  let limit = budget;
  let stop = false;

  const dist1 = (flip, twist, slice) => {
    const a = T.sliceFlip[flip * N_SLICE1 + slice];
    const b = T.sliceTwist[twist * N_SLICE1 + slice];
    return a > b ? a : b;
  };
  const dist2 = (urtodf, urftodlf, slice, parity) => {
    const a = T.sliceURtoDFParity[(urtodf * N_SLICE2 + slice) * 2 + parity];
    const b = T.sliceURFtoDLFParity[(urftodlf * N_SLICE2 + slice) * 2 + parity];
    return a > b ? a : b;
  };

  function phase2(depth, togo, urtodf, urftodlf, slice, parity, last) {
    if (++spent > limit) { stop = true; return false; }
    const d = dist2(urtodf, urftodlf, slice, parity);
    if (d > togo) return false;
    if (togo === 0) return true;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m], T.sliceMove2[slice * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    // Replay the phase-1 path on the start cube's permutations to get the
    // phase-2 coordinates (no merge table needed).
    const cp = cube.cp.slice();
    const ep = cube.ep.slice();
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      const face = (m / 3) | 0;
      const times = (m % 3) + 1;
      for (let k = 0; k < times; k++) applyFaceToArrays(cp, ep, face);
    }
    const urftodlf = permIndexGet(cp, 0, 5, false);
    const urtodf = permIndexGet(ep, 0, 5, false);
    const slice = permIndexGet(ep, 8, 11, true);
    const parity = cornerParity(cp);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, slice, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, slice, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (bestLen <= target) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > limit) { stop = true; return; }
    if (togo === 0) {
      // A phase-1 solution ending in a phase-2 move is redundant: the state
      // before that move is already in H (phase-2 moves preserve H), so the
      // same total is found with the move as phase 2's first move.
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], T.sliceMove1[slice * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 <= CFG.maxD1 && d1 < bestLen && !stop; d1++) {
    phase1(0, d1, flip0, twist0, slice0, 6);
  }
  if (best === null) {
    // Fallback: no solution within maxLen (should not happen for these
    // scrambles). Search again with no total cap so the cube still gets a
    // valid, scoring answer rather than none.
    bestLen = Infinity;
    limit = spent + budget;
    stop = false;
    for (let d1 = 0; d1 <= CFG.maxD1 && !stop; d1++) {
      phase1(0, d1, flip0, twist0, slice0, 6);
    }
  }
  return { moves: best, nodes: spent };
}

function tables() {
  return T;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  const cube = parseCube(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(id + '/cube.txt names no cube');
  const { moves } = solveCube(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
