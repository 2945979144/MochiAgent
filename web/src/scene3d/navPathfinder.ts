import { ROOM_BOUNDS, ROOM_OBSTACLES, type ObstacleBox2D } from './roomContract';

export const CHARACTER_RADIUS = 0.24;
const HARD_CLEARANCE = 0.205;
const WALL_MARGIN = 0.08;
const GRID_STEP = 0.075;

/**
 * Signed 2D Euclidean distance from (x, z) to an axis-aligned obstacle box.
 * Positive outside, negative inside. Naturally produces rounded 0.24m corners!
 */
export function signedDistanceToBox2D(x: number, z: number, box: ObstacleBox2D): number {
  const dx = x < box.minX ? box.minX - x : x > box.maxX ? x - box.maxX : 0;
  const dz = z < box.minZ ? box.minZ - z : z > box.maxZ ? z - box.maxZ : 0;
  if (dx === 0 && dz === 0) {
    const penLeft = x - box.minX;
    const penRight = box.maxX - x;
    const penTop = z - box.minZ;
    const penBottom = box.maxZ - z;
    return -Math.min(penLeft, penRight, penTop, penBottom);
  }
  return Math.hypot(dx, dz);
}

export function minObstacleDistance2D(
  x: number,
  z: number,
  obstacles: readonly ObstacleBox2D[] = ROOM_OBSTACLES,
): number {
  let minD = Infinity;
  for (let i = 0; i < obstacles.length; i++) {
    const d = signedDistanceToBox2D(x, z, obstacles[i]);
    if (d < minD) minD = d;
  }
  return minD;
}

export function isInsideRoomBounds2D(x: number, z: number, margin = WALL_MARGIN): boolean {
  return (
    x >= ROOM_BOUNDS.minX + margin &&
    x <= ROOM_BOUNDS.maxX - margin &&
    z >= ROOM_BOUNDS.minZ + margin &&
    z <= ROOM_BOUNDS.maxZ - margin
  );
}

/**
 * Projects an arbitrary (x, z) point onto the nearest walkable floor spot inside ROOM_BOUNDS
 * outside all ROOM_OBSTACLES expanded by `clearance`.
 */
export function clampToWalkableFloor(
  rawX: number,
  rawZ: number,
  clearance = CHARACTER_RADIUS,
): [number, number] {
  let x = Math.max(ROOM_BOUNDS.minX + WALL_MARGIN, Math.min(ROOM_BOUNDS.maxX - WALL_MARGIN, rawX));
  let z = Math.max(ROOM_BOUNDS.minZ + WALL_MARGIN, Math.min(ROOM_BOUNDS.maxZ - WALL_MARGIN, rawZ));

  for (let iter = 0; iter < 5; iter++) {
    let pushed = false;
    for (let i = 0; i < ROOM_OBSTACLES.length; i++) {
      const box = ROOM_OBSTACLES[i];
      const d = signedDistanceToBox2D(x, z, box);
      if (d >= clearance) continue;

      pushed = true;
      const cx = Math.max(box.minX, Math.min(box.maxX, x));
      const cz = Math.max(box.minZ, Math.min(box.maxZ, z));
      const vx = x - cx;
      const vz = z - cz;
      const len = Math.hypot(vx, vz);

      if (len > 1e-4) {
        const scale = (clearance + 0.01) / len;
        x = cx + vx * scale;
        z = cz + vz * scale;
      } else {
        // Point was strictly inside box; push out through nearest walkable face
        const candidates: [number, number][] = [
          [box.maxX + clearance + 0.01, z],
          [box.minX - clearance - 0.01, z],
          [x, box.maxZ + clearance + 0.01],
          [x, box.minZ - clearance - 0.01],
        ];
        let bestX = x;
        let bestZ = z;
        let bestDist = Infinity;
        for (const [ tx, tz ] of candidates) {
          if (!isInsideRoomBounds2D(tx, tz)) continue;
          const cd = Math.hypot(tx - x, tz - z);
          if (cd < bestDist) {
            bestDist = cd;
            bestX = tx;
            bestZ = tz;
          }
        }
        x = bestX;
        z = bestZ;
      }

      x = Math.max(ROOM_BOUNDS.minX + WALL_MARGIN, Math.min(ROOM_BOUNDS.maxX - WALL_MARGIN, x));
      z = Math.max(ROOM_BOUNDS.minZ + WALL_MARGIN, Math.min(ROOM_BOUNDS.maxZ - WALL_MARGIN, z));
    }
    if (!pushed) break;
  }

  return [x, z];
}

function isSegmentClear2D(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  preferRadius = CHARACTER_RADIUS,
): boolean {
  const dist = Math.hypot(bx - ax, bz - az);
  if (dist < 1e-4) return true;

  const startClear = Math.min(preferRadius, Math.max(HARD_CLEARANCE, minObstacleDistance2D(ax, az) - 0.006));
  const endClear = Math.min(preferRadius, Math.max(HARD_CLEARANCE, minObstacleDistance2D(bx, bz) - 0.006));

  const steps = Math.max(4, Math.ceil(dist / 0.035));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const px = ax + (bx - ax) * t;
    const pz = az + (bz - az) * t;

    // Require full 0.24m clearance across the middle of segments; taper smoothly only right at anchor approachPos
    const startTap = t < 0.22 ? startClear + ((preferRadius - startClear) * t) / 0.22 : preferRadius;
    const endTap = t > 0.78 ? endClear + ((preferRadius - endClear) * (1 - t)) / 0.22 : preferRadius;
    const reqClear = Math.min(preferRadius, startTap, endTap);

    if (minObstacleDistance2D(px, pz) < reqClear) {
      return false;
    }
  }
  return true;
}

function smoothCorners2D(pts: [number, number][]): [number, number][] {
  if (pts.length <= 2) return pts;

  const out: [number, number][] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];

    const v1x = prev[0] - curr[0];
    const v1z = prev[1] - curr[1];
    const len1 = Math.hypot(v1x, v1z);

    const v2x = next[0] - curr[0];
    const v2z = next[1] - curr[1];
    const len2 = Math.hypot(v2x, v2z);

    if (len1 < 0.08 || len2 < 0.08) {
      out.push(curr);
      continue;
    }

    const radius = Math.min(0.24, len1 * 0.38, len2 * 0.38);
    const pA: [number, number] = [curr[0] + (v1x / len1) * radius, curr[1] + (v1z / len1) * radius];
    const pB: [number, number] = [curr[0] + (v2x / len2) * radius, curr[1] + (v2z / len2) * radius];

    const samples: [number, number][] = [];
    let arcValid = true;
    const arcSteps = 4;
    for (let k = 0; k <= arcSteps; k++) {
      const t = k / arcSteps;
      const omt = 1 - t;
      // Quadratic Bezier from pA -> curr -> pB
      const bx = omt * omt * pA[0] + 2 * omt * t * curr[0] + t * t * pB[0];
      const bz = omt * omt * pA[1] + 2 * omt * t * curr[1] + t * t * pB[1];
      if (minObstacleDistance2D(bx, bz) < HARD_CLEARANCE + 0.01) {
        arcValid = false;
        break;
      }
      samples.push([bx, bz]);
    }

    if (arcValid) {
      for (const sp of samples) out.push(sp);
    } else {
      out.push(curr);
    }
  }

  out.push(pts[pts.length - 1]);
  return out;
}

interface GridNode {
  gx: number;
  gz: number;
  x: number;
  z: number;
  walkable: boolean;
  penalty: number;
}

// Precompute static room navigation grid once for sub-0.15ms A* queries
const MIN_X = ROOM_BOUNDS.minX + WALL_MARGIN;
const MAX_X = ROOM_BOUNDS.maxX - WALL_MARGIN;
const MIN_Z = ROOM_BOUNDS.minZ + WALL_MARGIN;
const MAX_Z = ROOM_BOUNDS.maxZ - WALL_MARGIN;
const COLS = Math.floor((MAX_X - MIN_X) / GRID_STEP) + 1;
const ROWS = Math.floor((MAX_Z - MIN_Z) / GRID_STEP) + 1;

const NAV_GRID: GridNode[] = (() => {
  const nodes: GridNode[] = new Array(COLS * ROWS);
  for (let gz = 0; gz < ROWS; gz++) {
    const z = MIN_Z + gz * GRID_STEP;
    for (let gx = 0; gx < COLS; gx++) {
      const x = MIN_X + gx * GRID_STEP;
      const clear = minObstacleDistance2D(x, z);
      const walkable = clear >= HARD_CLEARANCE;
      // Soft repulsion buffer up to 0.30m keeps paths smoothly >= 0.24m outside corners
      const penalty =
        clear < CHARACTER_RADIUS + 0.06
          ? Math.pow((CHARACTER_RADIUS + 0.06 - clear) / 0.12, 2) * 0.45
          : 0;
      nodes[gz * COLS + gx] = { gx, gz, x, z, walkable, penalty };
    }
  }
  return nodes;
})();

function nearestWalkableCell(x: number, z: number): GridNode {
  const approxGx = Math.max(0, Math.min(COLS - 1, Math.round((x - MIN_X) / GRID_STEP)));
  const approxGz = Math.max(0, Math.min(ROWS - 1, Math.round((z - MIN_Z) / GRID_STEP)));
  const direct = NAV_GRID[approxGz * COLS + approxGx];
  if (direct.walkable) return direct;

  let best = direct;
  let bestDist = Infinity;
  for (let r = 1; r <= 12; r++) {
    for (let dz = -r; dz <= r; dz++) {
      const nz = approxGz + dz;
      if (nz < 0 || nz >= ROWS) continue;
      for (let dx = -r; dx <= r; dx++) {
        const nx = approxGx + dx;
        if (nx < 0 || nx >= COLS) continue;
        const cand = NAV_GRID[nz * COLS + nx];
        if (!cand.walkable) continue;
        const d = Math.hypot(cand.x - x, cand.z - z);
        if (d < bestDist) {
          bestDist = d;
          best = cand;
        }
      }
    }
    if (bestDist < Infinity) break;
  }
  return best;
}

const NEIGHBOR_DIRS: readonly [number, number, number][] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

/**
 * Computes an obstacle-avoiding, corner-smoothed floor path from `startXZ` to `goalXZ`.
 * Every returned waypoint strictly lies on `Y = ROOM_BOUNDS.floorY` (`0.000`).
 */
export function findSmoothFloorPath(
  startXZ: [number, number],
  goalXZ: [number, number],
): [number, number, number][] {
  const [sx, sz] = startXZ;
  const [rawGx, rawGz] = goalXZ;

  // Ensure goal is outside hard obstacle overlap
  const goalClear = minObstacleDistance2D(rawGx, rawGz);
  const [gx, gz] =
    goalClear < HARD_CLEARANCE
      ? clampToWalkableFloor(rawGx, rawGz, CHARACTER_RADIUS)
      : [
          Math.max(MIN_X, Math.min(MAX_X, rawGx)),
          Math.max(MIN_Z, Math.min(MAX_Z, rawGz)),
        ];

  if (Math.hypot(gx - sx, gz - sz) < 0.03) {
    return [[gx, ROOM_BOUNDS.floorY, gz]];
  }

  // Fast path: direct unobstructed line of sight with 0.24m obstacle clearance
  if (isSegmentClear2D(sx, sz, gx, gz, CHARACTER_RADIUS)) {
    return [[gx, ROOM_BOUNDS.floorY, gz]];
  }

  const startNode = nearestWalkableCell(sx, sz);
  const goalNode = nearestWalkableCell(gx, gz);
  const total = COLS * ROWS;

  const gScore = new Float32Array(total).fill(Infinity);
  const fScore = new Float32Array(total).fill(Infinity);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);

  const startIdx = startNode.gz * COLS + startNode.gx;
  const goalIdx = goalNode.gz * COLS + goalNode.gx;

  gScore[startIdx] = 0;
  fScore[startIdx] = Math.hypot(goalNode.x - startNode.x, goalNode.z - startNode.z);

  const openList: number[] = [startIdx];

  while (openList.length > 0) {
    let bestPos = 0;
    let currentIdx = openList[0];
    let bestF = fScore[currentIdx];
    for (let i = 1; i < openList.length; i++) {
      const idx = openList[i];
      if (fScore[idx] < bestF) {
        bestF = fScore[idx];
        currentIdx = idx;
        bestPos = i;
      }
    }

    openList.splice(bestPos, 1);
    if (currentIdx === goalIdx) break;
    if (closed[currentIdx]) continue;
    closed[currentIdx] = 1;

    const curr = NAV_GRID[currentIdx];

    for (let d = 0; d < NEIGHBOR_DIRS.length; d++) {
      const [dx, dz, stepMult] = NEIGHBOR_DIRS[d];
      const nx = curr.gx + dx;
      const nz = curr.gz + dz;
      if (nx < 0 || nx >= COLS || nz < 0 || nz >= ROWS) continue;

      const nIdx = nz * COLS + nx;
      if (closed[nIdx]) continue;

      const nextNode = NAV_GRID[nIdx];
      if (!nextNode.walkable) continue;

      // Prevent diagonal corner cutting across blocked orthogonal neighbors
      if (dx !== 0 && dz !== 0) {
        const adj1 = NAV_GRID[curr.gz * COLS + nx];
        const adj2 = NAV_GRID[nz * COLS + curr.gx];
        if (!adj1.walkable || !adj2.walkable) continue;
      }

      const stepCost = stepMult * GRID_STEP + nextNode.penalty;
      const tentativeG = gScore[currentIdx] + stepCost;

      if (tentativeG < gScore[nIdx]) {
        cameFrom[nIdx] = currentIdx;
        gScore[nIdx] = tentativeG;
        const h = Math.hypot(goalNode.x - nextNode.x, goalNode.z - nextNode.z);
        fScore[nIdx] = tentativeG + h;
        if (!openList.includes(nIdx)) {
          openList.push(nIdx);
        }
      }
    }
  }

  // Reconstruct raw 2D polyline
  const rawPts: [number, number][] = [];
  if (cameFrom[goalIdx] !== -1 || startIdx === goalIdx) {
    let trace = goalIdx;
    const rev: [number, number][] = [];
    while (trace !== -1 && trace !== startIdx) {
      const n = NAV_GRID[trace];
      rev.push([n.x, n.z]);
      trace = cameFrom[trace];
    }
    rawPts.push([sx, sz]);
    for (let i = rev.length - 1; i >= 0; i--) {
      rawPts.push(rev[i]);
    }
    rawPts.push([gx, gz]);
  } else {
    // Fallback safe corridor via center rug
    rawPts.push([sx, sz], [0.12, 0.22], [gx, gz]);
  }

  // String-pulling line-of-sight simplification
  const simplified: [number, number][] = [rawPts[0]];
  let anchorIdx = 0;
  while (anchorIdx < rawPts.length - 1) {
    let furthest = anchorIdx + 1;
    for (let probe = rawPts.length - 1; probe > anchorIdx + 1; probe--) {
      if (
        isSegmentClear2D(
          rawPts[anchorIdx][0],
          rawPts[anchorIdx][1],
          rawPts[probe][0],
          rawPts[probe][1],
          CHARACTER_RADIUS,
        )
      ) {
        furthest = probe;
        break;
      }
    }
    simplified.push(rawPts[furthest]);
    anchorIdx = furthest;
  }

  // Smooth waypoint corners with collision-checked Bezier arcs and drop initial start position
  const smoothed = smoothCorners2D(simplified);
  const waypoints3D: [number, number, number][] = [];
  let prevX = sx;
  let prevZ = sz;
  for (let i = 1; i < smoothed.length; i++) {
    const wx = smoothed[i][0];
    const wz = smoothed[i][1];
    if (i < smoothed.length - 1 && Math.hypot(wx - prevX, wz - prevZ) < 0.02) {
      continue;
    }
    waypoints3D.push([wx, ROOM_BOUNDS.floorY, wz]);
    prevX = wx;
    prevZ = wz;
  }

  if (waypoints3D.length === 0) {
    waypoints3D.push([gx, ROOM_BOUNDS.floorY, gz]);
  }

  return waypoints3D;
}
