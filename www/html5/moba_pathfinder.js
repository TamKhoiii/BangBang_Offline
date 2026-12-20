/* LoL-style shortest-path pathfinder for Bang Bang HTML5 (24px 8-directional NavGrid).
 *
 * Mirrors League of Legends navigation UX:
 * - Octile-distance A* on the actor's exact 24px movement lattice so every step
 *   is directly accepted by the authoritative server C501 walk handler.
 * - Zero-allocation fast ray check when the straight path is unobstructed.
 * - Click-inside-wall / blocked-destination projection to the closest walkable
 *   point, plus best-effort fallback when the target lies behind a closed gate.
 * - Line-of-sight string-pulling (`smoothWaypoints`) for clean visual path preview.
 */
import {MOVE_DIRECTIONS} from './combat_state.js';

export const STEP_SIZE = 24;
const SQRT2 = Math.SQRT2;
const DIAG_EXTRA = SQRT2 - 1;
const NEIGHBOR_COSTS = Object.freeze(
  MOVE_DIRECTIONS.slice(0, 8).map(([dx, dy]) => (dx !== 0 && dy !== 0 ? SQRT2 : 1)),
);

/** Map a step delta (dx, dy) in {-1,0,1}^2 to Bang Bang's direction index 0..7 (or 8). */
export function directionFromDelta(dx, dy) {
  const sx = Math.sign(dx), sy = Math.sign(dy);
  for (let dir = 0; dir < 8; dir += 1) {
    if (MOVE_DIRECTIONS[dir][0] === sx && MOVE_DIRECTIONS[dir][1] === sy) return dir;
  }
  return 8;
}

/** Octile heuristic (exact shortest distance on an 8-directional uniform grid). */
export function octileHeuristic(dx, dy) {
  const ax = Math.abs(dx), ay = Math.abs(dy);
  return Math.max(ax, ay) + DIAG_EXTRA * Math.min(ax, ay);
}

class MinHeap {
  constructor() {
    this.items = [];
  }
  get size() {
    return this.items.length;
  }
  push(node) {
    const a = this.items;
    let i = a.length;
    a.push(node);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].f <= node.f) break;
      a[i] = a[p];
      i = p;
    }
    a[i] = node;
  }
  pop() {
    const a = this.items;
    if (!a.length) return null;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      let i = 0;
      const n = a.length;
      while (true) {
        const left = (i << 1) + 1, right = left + 1;
        let smallest = i;
        if (left < n && a[left].f < a[smallest].f) smallest = left;
        if (right < n && a[right].f < a[smallest].f) smallest = right;
        if (smallest === i) break;
        a[i] = a[smallest];
        i = smallest;
      }
      a[i] = last;
    }
    return top;
  }
}

function makeWalkCheckers(geometry, actor, state) {
  const canWalk = (x, y) => geometry.canWalk(x, y, actor, state) === true;
  const canStep = typeof geometry.canStep === 'function'
    ? (from, to) => geometry.canStep(from, to, actor, state) === true
    : (_from, to) => canWalk(to.x, to.y);
  return {canWalk, canStep};
}

function insideMap(x, y, geometry) {
  return x >= 0 && y >= 0 && x <= geometry.width && y <= geometry.height;
}

/** Project a world goal onto the closest walkable point on the actor's 24px lattice. */
function resolveGoalCell(startX, startY, goal, geometry, canWalk, maxRadius = 10) {
  const baseGx = Math.round((goal.x - startX) / STEP_SIZE);
  const baseGy = Math.round((goal.y - startY) / STEP_SIZE);
  const bx = startX + baseGx * STEP_SIZE;
  const by = startY + baseGy * STEP_SIZE;
  if (insideMap(bx, by, geometry) && canWalk(bx, by)) {
    return {gx: baseGx, gy: baseGy, x: bx, y: by, projected: false};
  }
  let best = null;
  let bestDistSq = Infinity;
  for (let r = 1; r <= maxRadius; r += 1) {
    for (let dx = -r; dx <= r; dx += 1) {
      for (let dy = -r; dy <= r; dy += 1) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        const gx = baseGx + dx, gy = baseGy + dy;
        const x = startX + gx * STEP_SIZE, y = startY + gy * STEP_SIZE;
        if (!insideMap(x, y, geometry) || !canWalk(x, y)) continue;
        const distSq = (x - goal.x) ** 2 + (y - goal.y) ** 2;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          best = {gx, gy, x, y, projected: true};
        }
      }
    }
    if (best) return best;
  }
  return {gx: baseGx, gy: baseGy, x: bx, y: by, projected: true};
}

/** Fast straight-line 8-directional ray attempt before allocating A* structures. */
function tryDirectPath(startX, startY, goalGx, goalGy, canStep, maxSteps = 160) {
  if (goalGx === 0 && goalGy === 0) return {waypoints: [{x: startX, y: startY}], directions: []};
  if (Math.max(Math.abs(goalGx), Math.abs(goalGy)) > maxSteps) return null;
  let cx = 0, cy = 0;
  let px = startX, py = startY;
  const waypoints = [{x: px, y: py}];
  const directions = [];
  while (cx !== goalGx || cy !== goalGy) {
    const dx = Math.sign(goalGx - cx), dy = Math.sign(goalGy - cy);
    const nx = px + dx * STEP_SIZE, ny = py + dy * STEP_SIZE;
    if (!canStep({x: px, y: py}, {x: nx, y: ny})) return null;
    directions.push(directionFromDelta(dx, dy));
    cx += dx; cy += dy; px = nx; py = ny;
    waypoints.push({x: px, y: py});
  }
  return {waypoints, directions};
}

/** Check if a straight sampled segment between two points stays walkable (for visual string-pulling). */
function hasLineOfSight(a, b, canStep) {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(1, Math.ceil(dist / STEP_SIZE));
  let prev = a;
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const next = {x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t};
    if (!canStep(prev, next)) return false;
    prev = next;
  }
  return true;
}

/** String-pull (funnel-style) waypoint simplification for clean visual path display. */
export function smoothWaypoints(waypoints, geometry, actor, state) {
  if (!Array.isArray(waypoints) || waypoints.length <= 2) return waypoints ? [...waypoints] : [];
  const {canStep} = makeWalkCheckers(geometry, actor, state);
  const smoothed = [waypoints[0]];
  let anchor = 0;
  while (anchor < waypoints.length - 1) {
    let furthest = anchor + 1;
    // Binary/backward probe from the end for maximum visible jump
    for (let probe = waypoints.length - 1; probe > anchor + 1; probe -= 1) {
      if (hasLineOfSight(waypoints[anchor], waypoints[probe], canStep)) {
        furthest = probe;
        break;
      }
    }
    smoothed.push(waypoints[furthest]);
    anchor = furthest;
  }
  return smoothed;
}

/**
 * Compute the shortest walkable path from `start` to `goal` on the 24px 8-directional grid.
 *
 * Returns:
 * - `waypoints`: array of {x, y} positions starting at `start` (every edge is an exact 24px step)
 * - `directions`: array of direction indices (0..7) matching each edge in `waypoints`
 * - `visualWaypoints`: string-pulled simplified waypoints for smooth LoL-style display
 * - `target`: resolved final {x, y} reachable destination
 * - `reachable`: whether the resolved goal cell was reached
 * - `direct`: whether the fast unobstructed ray succeeded without A*
 */
export function findShortestPath(start, goal, geometry, actor, state, options = {}) {
  const empty = {
    waypoints: [],
    directions: [],
    visualWaypoints: [],
    target: goal ? {x: goal.x, y: goal.y} : null,
    reachable: false,
    direct: false,
    expanded: 0,
  };
  if (!start || !goal || !geometry || typeof geometry.canWalk !== 'function') return empty;
  if (![start.x, start.y, goal.x, goal.y].every(Number.isFinite)) return empty;

  const {canWalk, canStep} = makeWalkCheckers(geometry, actor, state);
  const startX = start.x, startY = start.y;
  if (!canWalk(startX, startY)) return empty;

  const maxNodes = options.maxNodes ?? 4200;
  const resolved = resolveGoalCell(startX, startY, goal, geometry, canWalk, options.projectionRadius ?? 10);

  if (resolved.gx === 0 && resolved.gy === 0) {
    return {
      waypoints: [{x: startX, y: startY}],
      directions: [],
      visualWaypoints: [{x: startX, y: startY}],
      target: {x: startX, y: startY},
      reachable: true,
      direct: true,
      expanded: 0,
    };
  }

  // Fast path: straight unobstructed 8-directional line (zero heap overhead)
  const direct = tryDirectPath(startX, startY, resolved.gx, resolved.gy, canStep);
  if (direct) {
    return {
      waypoints: direct.waypoints,
      directions: direct.directions,
      visualWaypoints: [{x: startX, y: startY}, {x: resolved.x, y: resolved.y}],
      target: {x: resolved.x, y: resolved.y},
      reachable: true,
      direct: true,
      expanded: 0,
    };
  }

  // Full Octile A* with cross-product tie-breaker (favors natural straight lines like LoL)
  const keyOf = (gx, gy) => `${gx},${gy}`;
  const startKey = '0,0';
  const goalKey = keyOf(resolved.gx, resolved.gy);
  const totalDx = resolved.gx;
  const totalDy = resolved.gy;

  const gScore = new Map([[startKey, 0]]);
  const parent = new Map();
  const closed = new Set();
  const heap = new MinHeap();

  const startH = octileHeuristic(resolved.gx, resolved.gy);
  heap.push({gx: 0, gy: 0, key: startKey, g: 0, f: startH});

  let bestNode = {gx: 0, gy: 0, key: startKey, h: startH, g: 0};
  let expanded = 0;
  let reached = false;

  while (heap.size > 0 && expanded < maxNodes) {
    const cur = heap.pop();
    if (closed.has(cur.key)) continue;
    closed.add(cur.key);
    expanded += 1;

    if (cur.key === goalKey) {
      bestNode = {gx: cur.gx, gy: cur.gy, key: cur.key, h: 0, g: cur.g};
      reached = true;
      break;
    }

    const curH = octileHeuristic(resolved.gx - cur.gx, resolved.gy - cur.gy);
    if (curH < bestNode.h - 1e-6 || (Math.abs(curH - bestNode.h) <= 1e-6 && cur.g < bestNode.g)) {
      bestNode = {gx: cur.gx, gy: cur.gy, key: cur.key, h: curH, g: cur.g};
    }

    const from = {x: startX + cur.gx * STEP_SIZE, y: startY + cur.gy * STEP_SIZE};

    for (let dir = 0; dir < 8; dir += 1) {
      const [dx, dy] = MOVE_DIRECTIONS[dir];
      const ngx = cur.gx + dx, ngy = cur.gy + dy;
      const nKey = keyOf(ngx, ngy);
      if (closed.has(nKey)) continue;

      const nx = startX + ngx * STEP_SIZE, ny = startY + ngy * STEP_SIZE;
      if (!insideMap(nx, ny, geometry)) continue;

      const to = {x: nx, y: ny};
      if (!canStep(from, to)) continue;

      const tentativeG = cur.g + NEIGHBOR_COSTS[dir];
      const prevG = gScore.get(nKey);
      if (prevG !== undefined && tentativeG >= prevG - 1e-9) continue;

      gScore.set(nKey, tentativeG);
      parent.set(nKey, {prevKey: cur.key, dir, gx: cur.gx, gy: cur.gy});

      const h = octileHeuristic(resolved.gx - ngx, resolved.gy - ngy);
      // Small deterministic tie-breaker along start->goal line so corridors stay clean
      const cross = Math.abs((ngx - resolved.gx) * totalDy - (ngy - resolved.gy) * totalDx);
      const f = tentativeG + h * 1.001 + cross * 1e-4;
      heap.push({gx: ngx, gy: ngy, key: nKey, g: tentativeG, f});
    }
  }

  // Reconstruct path from bestNode (either exact goal or closest reachable cell)
  if (bestNode.key === startKey) {
    return {
      waypoints: [{x: startX, y: startY}],
      directions: [],
      visualWaypoints: [],
      target: {x: startX, y: startY},
      reachable: false,
      direct: false,
      expanded,
    };
  }

  const revDirections = [];
  const revCoords = [{x: startX + bestNode.gx * STEP_SIZE, y: startY + bestNode.gy * STEP_SIZE}];
  let cursor = bestNode.key;
  while (cursor !== startKey) {
    const link = parent.get(cursor);
    if (!link) break;
    revDirections.push(link.dir);
    revCoords.push({x: startX + link.gx * STEP_SIZE, y: startY + link.gy * STEP_SIZE});
    cursor = link.prevKey;
  }

  revDirections.reverse();
  revCoords.reverse();
  const visualWaypoints = options.smooth === false
    ? revCoords
    : smoothWaypoints(revCoords, geometry, actor, state);

  return {
    waypoints: revCoords,
    directions: revDirections,
    visualWaypoints,
    target: revCoords[revCoords.length - 1],
    reachable: reached,
    direct: false,
    expanded,
  };
}
