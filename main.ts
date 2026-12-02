// Nonogram solver for make.fun's "Build the best nonogram solver, 2 December 2026".
//
// Approach: exact DP line solving to a fixed point, full probing at every search
// node (each unknown cell tried both ways; a contradiction rules a value out,
// cells both trials agree on are forced), and depth-first search branching on
// the placements of the most-constrained line (fewest placements), falling back
// to the probed cell whose two trials force the most (maximin). Search is
// budgeted by line solves (never by the clock), so two runs of the program on
// the same input produce byte-identical output.
//
// Usage: node main.ts  (reads $MAKEFUN_INPUT_DIR or /input, writes
// $MAKEFUN_OUTPUT_DIR or /output; one solution.txt per instance id)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------- puzzle ---

/** A puzzle: {width, height, rows, cols} (rows and cols are clue arrays). */
type Puzzle = { width: number; height: number; rows: number[][]; cols: number[][] };

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n');
  const [w, h] = lines[0]!.split(' ').map(Number);
  const rows: number[][] = [];
  const cols: number[][] = [];
  for (let y = 0; y < h!; y++) rows.push(lines[1 + y] === '0' ? [] : lines[1 + y]!.split(' ').map(Number));
  for (let x = 0; x < w!; x++) cols.push(lines[1 + h! + x] === '0' ? [] : lines[1 + h! + x]!.split(' ').map(Number));
  return { width: w!, height: h!, rows, cols };
}

// ------------------------------------------------------------ line solver ---

// Scratch buffers for the line DP, sized for the largest line the competition
// draws (70 cells, at most ~35 blocks). Reused across calls: no allocation in
// the hot path. The DP reads a few cells it never writes (the first column of
// the forward table, the last column of the backward table, the first column
// of the count table); the caller zeroes exactly those before each use.
const MAXL = 80;
const MAXK = 45;
const _eb = new Int32Array(MAXL + 1);
const _fb = new Int32Array(MAXL + 1);
const _fwd = new Uint8Array((MAXK + 1) * (MAXL + 1));
const _bwd = new Uint8Array((MAXK + 1) * (MAXL + 2));
const _canEmpty = new Uint8Array(MAXL);
const _fillMark = new Int32Array(MAXL + 1);
const _cnt = new Float64Array((MAXK + 1) * (MAXL + 1));

/**
 * One line solved exactly: `line` (cells) against `clue`, every arrangement
 * of the blocks consistent with it weighed. Writes the cells every arrangement
 * agrees on into `out` and answers true, or answers false when no arrangement
 * fits (a contradiction).
 */
function solveLine(line: Int8Array, clue: number[], out: Int8Array): boolean {
  const L = line.length;
  const k = clue.length;
  // Boundary cells the DP reads but never writes must be 0 (scratch reuse).
  for (let j = 0; j <= k; j++) _fwd[j * (L + 1)] = 0;
  for (let j = 0; j < k; j++) _bwd[j * (L + 2) + L] = 0;
  const emptyBefore = _eb;
  const filledBefore = _fb;
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a: number, b: number): boolean => emptyBefore[b]! - emptyBefore[a]! === 0;
  const noFilled = (a: number, b: number): boolean => filledBefore[b]! - filledBefore[a]! === 0;
  const W1 = L + 1;
  const fwd = _fwd;
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1]!;
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = fwd[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;
  const W2 = L + 2;
  const bwd = _bwd;
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j]!;
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = bwd[k * W2 + e] === 1;
        else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }
  const canEmpty = _canEmpty;
  const fillMark = _fillMark;
  for (let c = 0; c < L; c++) {
    canEmpty[c] = 0;
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) { canEmpty[c] = 1; break; }
    }
  }
  for (let c = 0; c <= L; c++) fillMark[c] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j]!;
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]!++;
      fillMark[e]!--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c]!;
    const f = run > 0;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

/** The number of placements of a line consistent with its cells, capped at cap+1. */
function countPlacements(line: Int8Array, clue: number[], cap: number): number {
  const L = line.length;
  const k = clue.length;
  for (let j = 0; j <= k; j++) _cnt[j * (L + 1)] = 0;
  const emptyBefore = _eb;
  const filledBefore = _fb;
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a: number, b: number): boolean => emptyBefore[b]! - emptyBefore[a]! === 0;
  const noFilled = (a: number, b: number): boolean => filledBefore[b]! - filledBefore[a]! === 0;
  const W = L + 1;
  const dp = _cnt;
  for (let i = 0; i <= L; i++) dp[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1]!;
    const base = j * W;
    const prev = (j - 1) * W;
    for (let i = 1; i <= L; i++) {
      let v = dp[base + i - 1]! && line[i - 1] !== FILLED ? dp[base + i - 1]! : 0;
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        let p = 0;
        if (j === 1) p = dp[s]!;
        else if (s >= 1 && line[s - 1] !== FILLED) p = dp[prev + s - 1]!;
        v += p;
      }
      dp[base + i] = v > cap ? cap + 1 : v;
    }
  }
  return dp[k * W + L]!;
}

/** Every placement of a line (as a filled/empty array), up to `limit` of them. */
function enumPlacements(line: Int8Array, clue: number[], limit: number): Int8Array[] {
  const L = line.length;
  const k = clue.length;
  const out: Int8Array[] = [];
  const cur = new Int8Array(L).fill(EMPTY);
  const minLen = new Int32Array(k + 1);
  for (let j = k - 1; j >= 0; j--) minLen[j] = minLen[j + 1]! + clue[j]! + 1;
  const rec = (j: number, pos: number): void => {
    if (out.length >= limit) return;
    if (j === k) {
      for (let i = pos; i < L; i++) if (line[i] === FILLED) return;
      out.push(cur.slice());
      return;
    }
    const len = clue[j]!;
    const last = L - (minLen[j + 1]! - 1) - len;
    for (let s = pos; s <= last; s++) {
      if (s > pos && line[s - 1] === FILLED) break;
      let ok = true;
      for (let i = s; i < s + len; i++) if (line[i] === EMPTY) { ok = false; break; }
      if (!ok) { if (line[s] === FILLED) break; else continue; }
      if (s + len < L && line[s + len] === FILLED) { if (line[s] === FILLED) break; continue; }
      for (let i = s; i < s + len; i++) cur[i] = FILLED;
      rec(j + 1, s + len + 1);
      for (let i = s; i < s + len; i++) cur[i] = EMPTY;
      if (line[s] === FILLED) break;
      if (out.length >= limit) return;
    }
  };
  rec(0, 0);
  return out;
}

// ------------------------------------------------------------- propagation ---

type PropState = {
  rowDirty: Uint8Array;
  colDirty: Uint8Array;
  rowBuf: Int8Array;
  rowOut: Int8Array;
  colBuf: Int8Array;
  colOut: Int8Array;
};

function makeState(puzzle: Puzzle): PropState {
  return {
    rowDirty: new Uint8Array(puzzle.height),
    colDirty: new Uint8Array(puzzle.width),
    rowBuf: new Int8Array(puzzle.width),
    rowOut: new Int8Array(puzzle.width),
    colBuf: new Int8Array(puzzle.height),
    colOut: new Int8Array(puzzle.height),
  };
}

function dirtyAll(st: PropState): void { st.rowDirty.fill(1); st.colDirty.fill(1); }

function dirtyCell(puzzle: Puzzle, st: PropState, cell: number): void {
  st.rowDirty.fill(0);
  st.colDirty.fill(0);
  st.rowDirty[(cell / puzzle.width) | 0] = 1;
  st.colDirty[cell % puzzle.width] = 1;
}

/**
 * Line solving to a fixed point on `grid` (changed in place), from the dirty
 * lines in `st`. Every cell it sets (from unknown) is appended to `trail`
 * when one is given. Answers {status, work}: 'solved', 'stuck' or
 * 'contradiction', and the line solves spent.
 */
function propagate(puzzle: Puzzle, grid: Int8Array, st: PropState, trail: number[] | null): { status: string; work: number } {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowDirty = st.rowDirty;
  const colDirty = st.colDirty;
  let work = 0;
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) { st.rowBuf[x] = grid[y * W + x]!; if (st.rowBuf[x] === UNKNOWN) unknown++; }
      if (unknown === 0) continue;
      work++;
      if (!solveLine(st.rowBuf, rows[y]!, st.rowOut)) return { status: 'contradiction', work };
      for (let x = 0; x < W; x++) {
        if (st.rowOut[x] !== st.rowBuf[x]) {
          grid[y * W + x] = st.rowOut[x]!;
          if (trail) trail.push(y * W + x);
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) { st.colBuf[y] = grid[y * W + x]!; if (st.colBuf[y] === UNKNOWN) unknown++; }
      if (unknown === 0) continue;
      work++;
      if (!solveLine(st.colBuf, cols[x]!, st.colOut)) return { status: 'contradiction', work };
      for (let y = 0; y < H; y++) {
        if (st.colOut[y] !== st.colBuf[y]) {
          grid[y * W + x] = st.colOut[y]!;
          if (trail) trail.push(y * W + x);
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return { status: 'stuck', work };
  return { status: 'solved', work };
}

/** Whether a grid with no unknown cell satisfies every clue. */
function verify(puzzle: Puzzle, grid: Int8Array): boolean {
  const { width: W, height: H, rows, cols } = puzzle;
  const clueOf = (cells: ArrayLike<number>): number[] => {
    const out: number[] = [];
    let run = 0;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i]!;
      if (c === FILLED) run++;
      else if (run > 0) { out.push(run); run = 0; }
    }
    if (run > 0) out.push(run);
    return out;
  };
  const same = (a: number[], b: number[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) if (!same(clueOf(grid.subarray(y * W, (y + 1) * W)), rows[y]!)) return false;
  for (let x = 0; x < W; x++) {
    const col: number[] = [];
    for (let y = 0; y < H; y++) col.push(grid[y * W + x]!);
    if (!same(clueOf(col), cols[x]!)) return false;
  }
  return true;
}

// ----------------------------------------------------------------- probing ---

type ProbeCtx = {
  st: PropState;
  trialA: Int8Array;
  trialB: Int8Array;
  trailA: number[];
  trailB: number[];
  mark: Int32Array;
  markId: number;
};

type Branch = { cell: number; fGrid: Int8Array; eGrid: Int8Array; minCount: number; sumCount: number };

/**
 * Full probing: every unknown cell tried both ways, with propagation. A value
 * that contradicts is ruled out (the other value's whole trial grid is kept);
 * cells both trials agree on are forced. Tracks the cell whose two trials
 * force the most (maximin) as the branch cell, keeping its trial grids.
 * `maxWork` caps the line solves spent (deterministic). The grid is mutated
 * with everything deduced.
 */
function probe(puzzle: Puzzle, grid: Int8Array, maxWork: number, ctx: ProbeCtx): { status: string; work: number; changed: boolean; branch: Branch | null } {
  const { width: W } = puzzle;
  const n = grid.length;
  let work = 0;
  let changed = false;
  let branch: Branch | null = null;
  const { trialA, trialB, trailA, trailB, mark } = ctx;
  ctx.markId++;
  const mid = ctx.markId;
  for (let cell = 0; cell < n; cell++) {
    if (work >= maxWork) break;
    if (grid[cell] !== UNKNOWN) continue;
    const trials: (Int8Array | 'contra' | null)[] = [null, null];
    const trails = [trailA, trailB];
    const counts = [0, 0];
    let contra = 0;
    for (let vi = 0; vi < 2; vi++) {
      const v = vi === 0 ? FILLED : EMPTY;
      const g = vi === 0 ? trialA : trialB;
      const tr = trails[vi]!;
      tr.length = 0;
      g.set(grid);
      g[cell] = v;
      dirtyCell(puzzle, ctx.st, cell);
      const r = propagate(puzzle, g, ctx.st, tr);
      work += r.work;
      if (r.status === 'contradiction') { contra++; trials[vi] = 'contra'; }
      else if (r.status === 'solved') { grid.set(g); return { status: 'solved', work, changed: true, branch: null }; }
      else { trials[vi] = g; counts[vi] = tr.length; }
      if (work >= maxWork) break;
    }
    if (trials[0] === 'contra' && trials[1] === 'contra') return { status: 'contradiction', work, changed, branch: null };
    if (trials[0] === 'contra' || trials[1] === 'contra') {
      const good = trials[0] === 'contra' ? trials[1] : trials[0];
      if (good && good !== 'contra') grid.set(good);
      changed = true;
      continue;
    }
    const a = trials[0];
    const b = trials[1];
    if (a && b && a !== 'contra' && b !== 'contra') {
      const mn = Math.min(counts[0]!, counts[1]!);
      if (!branch || mn > branch.minCount || (mn === branch.minCount && counts[0]! + counts[1]! > branch.sumCount)) {
        branch = { cell, fGrid: a.slice(), eGrid: b.slice(), minCount: mn, sumCount: counts[0]! + counts[1]! };
      }
      // Cells both trials set to the same value are forced (trail intersection).
      for (const c of trailA) mark[c] = mid;
      for (const c of trailB) {
        if (mark[c] === mid && (a as Int8Array)[c] === (b as Int8Array)[c] && grid[c] === UNKNOWN) {
          grid[c] = (a as Int8Array)[c]!;
          changed = true;
        }
      }
    }
  }
  return { status: 'stuck', work, changed, branch };
}

// ------------------------------------------------------------------ search ---

function countForced(base: Int8Array, g: Int8Array): number {
  let c = 0;
  for (let i = 0; i < base.length; i++) if (base[i] === UNKNOWN && g[i] !== UNKNOWN) c++;
  return c;
}

function mergeGrids(base: Int8Array, other: Int8Array): Int8Array {
  const g = base.slice();
  for (let i = 0; i < g.length; i++) if (g[i] === UNKNOWN && other[i] !== UNKNOWN) g[i] = other[i]!;
  return g;
}

// Total work budget for the whole set, in line solves (shared across puzzles,
// smallest puzzle first). About 20 line solves per millisecond on one CPU,
// so this keeps the whole run near 10 s on this machine and far inside the
// 60 s wall even on a slower grader. Counted in work, never in wall time.
const TOTAL_WORK_BUDGET = 450000;
// Per-puzzle cap, in line solves (the global budget binds first for the big ones).
const PER_PUZZLE_CAP = 150000;
// One probe pass may spend at most this many line solves.
const PROBE_PASS_CAP = 60000;

let totalWork = 0;

/**
 * Solve one puzzle within `workBudget` line solves. Answers the solved grid,
 * or null when the budget ran out (the caller then writes a format-valid grid).
 */
function solve(puzzle: Puzzle, workBudget: number): Int8Array | null {
  const { width: W, height: H } = puzzle;
  const n = W * H;
  const ctx: ProbeCtx = {
    st: makeState(puzzle),
    trialA: new Int8Array(n),
    trialB: new Int8Array(n),
    trailA: [],
    trailB: [],
    mark: new Int32Array(n),
    markId: 0,
  };
  const mainSt = makeState(puzzle);
  let work = 0;
  let out = false;
  const rec = (grid: Int8Array): Int8Array | null => {
    if (out) return null;
    dirtyAll(mainSt);
    let r = propagate(puzzle, grid, mainSt, null);
    work += r.work;
    totalWork += r.work;
    if (work > workBudget || totalWork > TOTAL_WORK_BUDGET) { out = true; return null; }
    if (r.status === 'contradiction') return null;
    if (r.status === 'solved') return verify(puzzle, grid) ? grid : null;
    let branch: Branch | null = null;
    for (let pass = 0; pass < 4; pass++) {
      const remaining = Math.min(PROBE_PASS_CAP, workBudget - work, TOTAL_WORK_BUDGET - totalWork);
      if (remaining <= 0) { out = true; return null; }
      const pr = probe(puzzle, grid, remaining, ctx);
      work += pr.work;
      totalWork += pr.work;
      if (work > workBudget || totalWork > TOTAL_WORK_BUDGET) { out = true; return null; }
      if (pr.status === 'contradiction') return null;
      if (pr.status === 'solved') return verify(puzzle, grid) ? grid : null;
      if (pr.branch) branch = pr.branch;
      if (!pr.changed) break;
      dirtyAll(mainSt);
      r = propagate(puzzle, grid, mainSt, null);
      work += r.work;
      totalWork += r.work;
      if (work > workBudget || totalWork > TOTAL_WORK_BUDGET) { out = true; return null; }
      if (r.status === 'contradiction') return null;
      if (r.status === 'solved') return verify(puzzle, grid) ? grid : null;
    }
    // Branch on the placements of the most-constrained line (fewest placements
    // among lines with few unknowns); fall back to the probed best cell.
    const CAP = 512;
    let bLine: { isRow: boolean; idx: number; count: number; unk: number } | null = null;
    const scan = (isRow: boolean, idx: number, ln: Int8Array, clue: number[]): void => {
      let unk = 0;
      for (let i = 0; i < ln.length; i++) if (ln[i] === UNKNOWN) unk++;
      if (unk === 0 || unk > 25) return;
      const c = countPlacements(ln, clue, CAP);
      if (c <= 1) return;
      if (!bLine || c < bLine.count || (c === bLine.count && unk < bLine.unk)) {
        bLine = { isRow, idx, count: c, unk };
      }
    };
    const rb = new Int8Array(W);
    const cb = new Int8Array(H);
    for (let y = 0; y < H; y++) { for (let x = 0; x < W; x++) rb[x] = grid[y * W + x]!; scan(true, y, rb, puzzle.rows[y]!); }
    for (let x = 0; x < W; x++) { for (let y = 0; y < H; y++) cb[y] = grid[y * W + x]!; scan(false, x, cb, puzzle.cols[x]!); }
    if (bLine && bLine.count <= CAP) {
      const ln = new Int8Array(bLine.isRow ? W : H);
      if (bLine.isRow) for (let x = 0; x < W; x++) ln[x] = grid[bLine.idx * W + x]!;
      else for (let y = 0; y < H; y++) ln[y] = grid[y * W + bLine.idx]!;
      const clue = bLine.isRow ? puzzle.rows[bLine.idx]! : puzzle.cols[bLine.idx]!;
      const placements = enumPlacements(ln, clue, CAP + 1);
      for (const pl of placements) {
        const g = grid.slice();
        if (bLine.isRow) for (let x = 0; x < W; x++) g[bLine.idx * W + x] = pl[x]!;
        else for (let y = 0; y < H; y++) g[y * W + bLine.idx] = pl[y]!;
        const s = rec(g);
        if (s) return s;
        if (out) return null;
      }
      return null;
    }
    if (branch && grid[branch.cell] === UNKNOWN) {
      const fCount = countForced(grid, branch.fGrid);
      const eCount = countForced(grid, branch.eGrid);
      const order = fCount >= eCount ? [branch.fGrid, branch.eGrid] : [branch.eGrid, branch.fGrid];
      for (const tg of order) {
        const g = mergeGrids(grid, tg);
        const s = rec(g);
        if (s) return s;
        if (out) return null;
      }
      return null;
    }
    let cell = -1;
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) { cell = i; break; }
    if (cell < 0) return null;
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[cell] = v;
      const s = rec(g);
      if (s) return s;
      if (out) return null;
    }
    return null;
  };
  return rec(new Int8Array(n));
}

// -------------------------------------------------------------------- main ---

function gridText(puzzle: Puzzle, grid: Int8Array): string {
  const { width: W, height: H } = puzzle;
  const lines: string[] = [];
  for (let y = 0; y < H; y++) {
    let row = '';
    for (let x = 0; x < W; x++) row += grid[y * W + x] === FILLED ? '#' : '.';
    lines.push(row);
  }
  return lines.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(I).sort();
// Smallest puzzles first: the easy points are banked before the big ones
// spend the shared work budget.
const puzzles = ids.map((id) => ({ id, puzzle: parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8')) }));
puzzles.sort((a, b) => a.puzzle.width * a.puzzle.height - b.puzzle.width * b.puzzle.height);
for (const { id, puzzle } of puzzles) {
  const remaining = TOTAL_WORK_BUDGET - totalWork;
  const budget = Math.min(PER_PUZZLE_CAP, Math.max(0, remaining));
  const solved = budget > 0 ? solve(puzzle, budget) : null;
  // A puzzle the search could not finish still gets a format-valid grid
  // (all empty): 0 points for that instance, but the instance stays answered.
  const grid = solved ?? new Int8Array(puzzle.width * puzzle.height).fill(EMPTY);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}
