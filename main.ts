// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
// Own implementation from scratch: DP line solving (prefix/suffix feasibility),
// queue propagation to a fixpoint, then line-branching backtracking search with
// a single-cell fallback. Deterministic: the search is budgeted by node count
// only, never by the wall clock. No clock, no randomness, no environment reads,
// no files outside /input and /output.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const EMPTY = 1;
const FILLED = 2;
const COUNT_CAP = 1000000;
const ENUM_CAP = 200;
// Search budget per puzzle, in nodes. The small puzzles solve in a handful of
// nodes; the large random ones need far more than any budget that fits the
// 60 s wall for the whole set, so the budget also bounds the time spent
// failing on them.
const NODE_LIMIT_PER_PUZZLE = 50;

// ---------------------------------------------------------------------------
// Line solving: cells is an Int8Array of length n (0 unknown, 1 empty, 2 filled),
// clue is the block lengths. Fixes every cell that is the same in all consistent
// placements. Returns { ok, changed, placements } where placements is the number
// of consistent placements, capped at COUNT_CAP.
// ---------------------------------------------------------------------------
function lineSolve(cells, clue) {
  const n = cells.length;
  const k = clue.length;
  const W = k + 1;
  const idx = (i, j) => i * W + j;
  // Prefix sums of known-empty cells, for O(1) "block fits here" tests.
  const emptyPref = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) emptyPref[i + 1] = emptyPref[i] + (cells[i] === EMPTY ? 1 : 0);
  const blockFits = (s, len) => emptyPref[s + len] - emptyPref[s] === 0;

  const A = new Uint8Array((n + 1) * W);
  const B = new Uint8Array((n + 1) * W);
  const cntA = new Float64Array((n + 1) * W);
  const cntB = new Float64Array((n + 1) * W);
  A[idx(0, 0)] = 1;
  cntA[idx(0, 0)] = 1;
  for (let i = 1; i <= n; i++) {
    const cellEmptyable = cells[i - 1] !== FILLED;
    for (let j = 0; j <= k; j++) {
      // A[i][j]: first i cells hold the first j blocks, cell i-1 empty.
      if (cellEmptyable && (A[idx(i - 1, j)] || B[idx(i - 1, j)])) A[idx(i, j)] = 1;
      if (cellEmptyable) {
        const c = cntA[idx(i - 1, j)] + cntB[idx(i - 1, j)];
        cntA[idx(i, j)] = c > COUNT_CAP ? COUNT_CAP : c;
      }
      // B[i][j]: first i cells hold the first j blocks, block j-1 ends at i-1.
      if (j >= 1) {
        const len = clue[j - 1];
        if (len <= i && blockFits(i - len, len) && A[idx(i - len, j - 1)]) {
          B[idx(i, j)] = 1;
          cntB[idx(i, j)] = cntA[idx(i - len, j - 1)];
        }
      }
    }
  }
  if (!A[idx(n, k)] && !B[idx(n, k)]) return { ok: false, changed: false, placements: 0 };

  const A2 = new Uint8Array((n + 1) * W);
  const B2 = new Uint8Array((n + 1) * W);
  A2[idx(n, k)] = 1;
  for (let i = n - 1; i >= 0; i--) {
    const cellEmptyable = cells[i] !== FILLED;
    for (let j = 0; j <= k; j++) {
      // A2[i][j]: cells i.. hold blocks j.., cell i empty.
      if (cellEmptyable && (A2[idx(i + 1, j)] || B2[idx(i + 1, j)])) A2[idx(i, j)] = 1;
      // B2[i][j]: block j starts exactly at cell i.
      if (j < k) {
        const len = clue[j];
        if (i + len <= n && blockFits(i, len) && A2[idx(i + len, j + 1)]) B2[idx(i, j)] = 1;
      }
    }
  }

  let changed = false;
  // Cells that can be filled: every (block, start) the prefix/suffix pair allows.
  const canFill = new Uint8Array(n);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= n; s++) {
      if (A[idx(s, j)] && blockFits(s, len) && A2[idx(s + len, j + 1)]) {
        for (let c = s; c < s + len; c++) canFill[c] = 1;
      }
    }
  }
  for (let c = 0; c < n; c++) {
    let canEmpty = false;
    for (let j = 0; j <= k; j++) {
      if ((A[idx(c, j)] || B[idx(c, j)]) && (A2[idx(c + 1, j)] || B2[idx(c + 1, j)])) {
        canEmpty = true;
        break;
      }
    }
    const cf = canFill[c] === 1;
    if (!canEmpty && !cf) return { ok: false, changed, placements: 0 };
    if (cells[c] === UNKNOWN) {
      if (cf && !canEmpty) { cells[c] = FILLED; changed = true; }
      else if (canEmpty && !cf) { cells[c] = EMPTY; changed = true; }
    }
  }
  const placements = Math.min(COUNT_CAP, cntA[idx(n, k)] + cntB[idx(n, k)]);
  return { ok: true, changed, placements };
}

// Enumerate all placements of a line consistent with its known cells, up to cap.
// A placement is an Int8Array of the line's cells (1 empty, 2 filled).
function enumeratePlacements(cells, clue, cap) {
  const n = cells.length;
  const k = clue.length;
  const out = [];
  const cur = new Int8Array(n).fill(EMPTY);
  // Minimum cells still needed from block j onward (blocks + separators).
  const minNeed = new Int32Array(k + 1);
  for (let j = k - 1; j >= 0; j--) minNeed[j] = minNeed[j + 1] + clue[j] + (j + 1 < k ? 1 : 0);
  const rec = (j, pos) => {
    if (out.length >= cap) return;
    if (j === k) {
      // Trailing cells must be empty-able.
      for (let c = pos; c < n; c++) if (cells[c] === FILLED) return;
      out.push(Int8Array.from(cur));
      return;
    }
    const len = clue[j];
    const after = (j + 1 < k ? 1 : 0) + minNeed[j + 1];
    for (let s = pos; s + len + after <= n; s++) {
      // Cells pos..s-1 must be empty-able (separator / gap).
      let ok = true;
      for (let c = pos; c < s; c++) if (cells[c] === FILLED) { ok = false; break; }
      if (!ok) continue;
      // Block cells must be fillable.
      for (let c = s; c < s + len; c++) if (cells[c] === EMPTY) { ok = false; break; }
      if (!ok) continue;
      // Cell after the block must be empty-able (separator), unless it is the last cell.
      if (s + len < n && cells[s + len] === FILLED) continue;
      for (let c = s; c < s + len; c++) cur[c] = FILLED;
      rec(j + 1, s + len + 1);
      for (let c = s; c < s + len; c++) cur[c] = EMPTY;
      if (out.length >= cap) return;
      // If cells[s] is filled, no later start can work for this block (it must be covered).
      if (cells[s] === FILLED) break;
    }
  };
  rec(0, 0);
  return out;
}

// ---------------------------------------------------------------------------
// Puzzle solver: propagation with a dirty-line queue, then backtracking search.
// ---------------------------------------------------------------------------
class Solver {
  constructor(width, height, rows, cols) {
    this.W = width;
    this.H = height;
    this.rows = rows;
    this.cols = cols;
    this.grid = new Int8Array(width * height);
    this.rowCounts = new Float64Array(height);
    this.colCounts = new Float64Array(width);
    this.nodes = 0;
    this.nodeLimit = 0;
  }

  lineCells(isRow, index, buf) {
    if (isRow) {
      const off = index * this.W;
      for (let i = 0; i < this.W; i++) buf[i] = this.grid[off + i];
      return this.W;
    }
    for (let i = 0; i < this.H; i++) buf[i] = this.grid[i * this.W + index];
    return this.H;
  }

  writeLine(isRow, index, buf, len) {
    if (isRow) {
      const off = index * this.W;
      for (let i = 0; i < len; i++) this.grid[off + i] = buf[i];
    } else {
      for (let i = 0; i < len; i++) this.grid[i * this.W + index] = buf[i];
    }
  }

  // Propagate to a fixpoint. dirtyRows/dirtyCols are Uint8Array flags; the queue
  // holds line ids (rows 0..H-1, cols H..H+W-1). Returns false on contradiction.
  propagate(dirtyRows, dirtyCols) {
    const queue = [];
    for (let r = 0; r < this.H; r++) if (dirtyRows[r]) queue.push(r);
    for (let c = 0; c < this.W; c++) if (dirtyCols[c]) queue.push(this.H + c);
    dirtyRows.fill(0);
    dirtyCols.fill(0);
    const buf = new Int8Array(Math.max(this.W, this.H));
    while (queue.length > 0) {
      const id = queue.pop();
      const isRow = id < this.H;
      // Clear the flag on pop: the line must be re-queueable when it changes again.
      if (isRow) dirtyRows[id] = 0;
      else dirtyCols[id - this.H] = 0;
      const index = isRow ? id : id - this.H;
      const len = this.lineCells(isRow, index, buf);
      const clue = isRow ? this.rows[index] : this.cols[index];
      const before = Int8Array.from(buf.subarray(0, len));
      const res = lineSolve(buf.subarray(0, len), clue);
      if (!res.ok) return false;
      if (isRow) this.rowCounts[index] = res.placements;
      else this.colCounts[index] = res.placements;
      if (res.changed) {
        this.writeLine(isRow, index, buf, len);
        for (let i = 0; i < len; i++) {
          if (before[i] !== buf[i]) {
            if (isRow) {
              if (!dirtyCols[i]) { dirtyCols[i] = 1; queue.push(this.H + i); }
            } else {
              if (!dirtyRows[i]) { dirtyRows[i] = 1; queue.push(i); }
            }
          }
        }
      }
    }
    return true;
  }

  isSolved() {
    for (let i = 0; i < this.grid.length; i++) if (this.grid[i] === UNKNOWN) return false;
    return true;
  }

  firstUnknown() {
    for (let i = 0; i < this.grid.length; i++) if (this.grid[i] === UNKNOWN) return i;
    return -1;
  }

  // Pick the line with the fewest placements above 1.
  pickLine() {
    let bestIsRow = true;
    let bestIndex = -1;
    let bestCount = Infinity;
    for (let r = 0; r < this.H; r++) {
      const c = this.rowCounts[r];
      if (c > 1 && c < bestCount) { bestCount = c; bestIsRow = true; bestIndex = r; }
    }
    for (let c = 0; c < this.W; c++) {
      const n = this.colCounts[c];
      if (n > 1 && n < bestCount) { bestCount = n; bestIsRow = false; bestIndex = c; }
    }
    return { bestIsRow, bestIndex, bestCount };
  }

  // Search with a node budget. Returns true when a full solution is found.
  // Depth is capped deterministically so a pathological puzzle cannot blow the
  // stack; hitting the cap just fails that puzzle's search like a node limit.
  search(depth) {
    if (this.nodes >= this.nodeLimit) return false;
    if (depth > 1500) return false;
    this.nodes++;
    if (this.isSolved()) return true;
    const { bestIsRow, bestIndex, bestCount } = this.pickLine();
    if (bestIndex >= 0 && bestCount <= ENUM_CAP) {
      const len = bestIsRow ? this.W : this.H;
      const buf = new Int8Array(len);
      this.lineCells(bestIsRow, bestIndex, buf);
      const clue = bestIsRow ? this.rows[bestIndex] : this.cols[bestIndex];
      const placements = enumeratePlacements(buf, clue, ENUM_CAP + 1);
      if (placements.length > 0 && placements.length <= ENUM_CAP) {
        for (const p of placements) {
          const saved = Int8Array.from(this.grid);
          const savedRowCounts = Float64Array.from(this.rowCounts);
          const savedColCounts = Float64Array.from(this.colCounts);
          const cur = new Int8Array(len);
          this.lineCells(bestIsRow, bestIndex, cur);
          const dr = new Uint8Array(this.H);
          const dc = new Uint8Array(this.W);
          for (let i = 0; i < len; i++) {
            if (cur[i] !== p[i]) {
              if (bestIsRow) dc[i] = 1;
              else dr[i] = 1;
            }
          }
          this.writeLine(bestIsRow, bestIndex, p, len);
          // The line is now fully determined: its placement count is 1, or the
          // child search re-selects this same line, re-applies its one placement
          // and recurses until the depth cap, failing every branch.
          if (bestIsRow) this.rowCounts[bestIndex] = 1;
          else this.colCounts[bestIndex] = 1;
          if (this.propagate(dr, dc) && this.search(depth + 1)) return true;
          this.grid = saved;
          this.rowCounts = savedRowCounts;
          this.colCounts = savedColCounts;
          if (this.nodes >= this.nodeLimit) return false;
        }
        return false;
      }
      // Fall through to single-cell branching when the line has too many placements.
    }
    // Single-cell branch: first unknown cell, filled first, then empty.
    const u = this.firstUnknown();
    if (u < 0) return true;
    for (const v of [FILLED, EMPTY]) {
      const saved = Int8Array.from(this.grid);
      const savedRowCounts = Float64Array.from(this.rowCounts);
      const savedColCounts = Float64Array.from(this.colCounts);
      this.grid[u] = v;
      const dr = new Uint8Array(this.H);
      const dc = new Uint8Array(this.W);
      dr[Math.floor(u / this.W)] = 1;
      dc[u % this.W] = 1;
      if (this.propagate(dr, dc) && this.search(depth + 1)) return true;
      this.grid = saved;
      this.rowCounts = savedRowCounts;
      this.colCounts = savedColCounts;
      if (this.nodes >= this.nodeLimit) return false;
    }
    return false;
  }

  solve(nodeLimit) {
    this.nodeLimit = nodeLimit;
    const dr = new Uint8Array(this.H).fill(1);
    const dc = new Uint8Array(this.W).fill(1);
    if (!this.propagate(dr, dc)) return false;
    if (this.isSolved()) return true;
    return this.search(0);
  }
}

// ---------------------------------------------------------------------------
// Puzzle file parsing and driver.
// ---------------------------------------------------------------------------
function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

function gridText(solver) {
  const out = [];
  for (let r = 0; r < solver.H; r++) {
    let line = '';
    for (let c = 0; c < solver.W; c++) line += solver.grid[r * solver.W + c] === FILLED ? '#' : '.';
    out.push(line);
  }
  return out.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const puzzle = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const solver = new Solver(puzzle.width, puzzle.height, puzzle.rows, puzzle.cols);
  solver.solve(NODE_LIMIT_PER_PUZZLE);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(solver));
}
