import { WORLD_RADIUS } from './constants.js';
import type { PlayerState, WorldState, ZombieEntity } from './types.js';

export function stepZombies(
  world: WorldState,
  dt: number,
  onPlayerBit: (player: PlayerState, zombie: ZombieEntity, damage: number) => void,
): void {
  const players = Object.values(world.players);

  // Decay active noise decoys
  for (let i = world.decoys.length - 1; i >= 0; i--) {
    world.decoys[i].ttl -= dt;
    if (world.decoys[i].ttl <= 0) {
      world.decoys.splice(i, 1);
    }
  }

  for (const z of world.zombies) {
    if (z.hp <= 0) continue;

    if (z.attackCooldown > 0) z.attackCooldown = Math.max(0, z.attackCooldown - dt);
    if (z.stunTimer > 0) {
      z.stunTimer = Math.max(0, z.stunTimer - dt);
      z.state = 'stunned';
      z.vx *= 0.82;
      z.vy *= 0.82;
      continue;
    }

    if (z.kind === 'floor_walker') {
      stepFloorWalker(world, z, players, dt);
    } else {
      stepBranchCrawler(world, z, players, dt, onPlayerBit);
    }
  }

  // Remove dead branch crawlers (floor walkers stay persistent below)
  for (let i = world.zombies.length - 1; i >= 0; i--) {
    if (world.zombies[i].hp <= 0) {
      world.zombies.splice(i, 1);
    }
  }
}

function stepFloorWalker(
  world: WorldState,
  z: ZombieEntity,
  players: PlayerState[],
  dt: number,
): void {
  // Floor swarm reacts to nearby low players or loud canopy activity, creating dread below
  let attractX: number | null = null;
  let attractY: number | null = null;
  let bestScore = 0;

  for (const decoy of world.decoys) {
    const d = Math.hypot(decoy.x - z.x, decoy.y - z.y);
    if (d < 340) {
      const score = (340 - d) * 1.4;
      if (score > bestScore) {
        bestScore = score;
        attractX = decoy.x;
        attractY = decoy.y;
      }
    }
  }

  for (const p of players) {
    const d = Math.hypot(p.x - z.x, p.y - z.y);
    const heightPenalty = Math.max(0, p.z - 8) * 10;
    const range = Math.max(150, p.noiseRadius * 2.1 - heightPenalty);
    if (d < range) {
      const score = range - d + (p.z < 12 ? 120 : 0);
      if (score > bestScore) {
        bestScore = score;
        attractX = p.x;
        attractY = p.y;
      }
    }
  }

  if (attractX !== null && attractY !== null) {
    z.state = 'chase';
    z.alertLevel = Math.min(1, z.alertLevel + dt * 1.5);
    const angle = Math.atan2(attractY - z.y, attractX - z.x);
    z.facing = angle;
    const spd = 44;
    z.vx = Math.cos(angle) * spd;
    z.vy = Math.sin(angle) * spd;
  } else {
    z.state = 'wander';
    z.alertLevel = Math.max(0, z.alertLevel - dt * 0.5);
    z.wanderTimer -= dt;
    if (z.wanderTimer <= 0) {
      z.wanderAngle += (Math.sin(world.tick * 0.13 + z.x * 0.01) * 1.4);
      z.wanderTimer = 2.0 + ((Math.abs(Math.floor(z.x)) % 30) / 10);
    }
    const spd = 19;
    z.facing = z.wanderAngle;
    z.vx = Math.cos(z.wanderAngle) * spd;
    z.vy = Math.sin(z.wanderAngle) * spd;
  }

  z.x += z.vx * dt;
  z.y += z.vy * dt;

  // Keep floor horde within forest radius and outside Mother Tree solid trunk core
  const distOrigin = Math.hypot(z.x, z.y);
  if (distOrigin < 72 && distOrigin > 0.01) {
    z.x = (z.x / distOrigin) * 72;
    z.y = (z.y / distOrigin) * 72;
  } else if (distOrigin > WORLD_RADIUS - 40) {
    z.wanderAngle = Math.atan2(-z.y, -z.x);
    z.x = (z.x / distOrigin) * (WORLD_RADIUS - 40);
    z.y = (z.y / distOrigin) * (WORLD_RADIUS - 40);
  }
}

function stepBranchCrawler(
  world: WorldState,
  z: ZombieEntity,
  players: PlayerState[],
  dt: number,
  onPlayerBit: (player: PlayerState, zombie: ZombieEntity, damage: number) => void,
): void {
  const plat = world.platforms.find((p) => p.id === z.platformId);
  if (!plat) return;

  // Check if a Noise Decoy is distracting this crawler on the same canopy
  let lureX: number | null = null;
  let lureY: number | null = null;
  for (const decoy of world.decoys) {
    const d = Math.hypot(decoy.x - z.x, decoy.y - z.y);
    if (d <= decoy.noiseRadius && Math.abs(decoy.z - z.z) < 5) {
      lureX = decoy.x;
      lureY = decoy.y;
      break;
    }
  }

  // Detect players on or near the same low-canopy branch
  let target: PlayerState | null = null;
  let closestDist = Infinity;

  if (lureX === null) {
    for (const p of players) {
      if (p.mode === 'gliding' && p.z > z.z + 4.5) continue;
      if (Math.abs(p.z - z.z) > 4.5) continue;
      const d = Math.hypot(p.x - z.x, p.y - z.y);
      const sightRange = p.crouching ? 42 : 76;
      const heard = d <= p.noiseRadius;
      const seen = d <= sightRange;
      if ((heard || seen) && d < closestDist) {
        closestDist = d;
        target = p;
      }
    }
  }

  if (lureX !== null && lureY !== null) {
    z.state = 'alert';
    z.alertLevel = 0.7;
    const d = Math.hypot(lureX - z.x, lureY - z.y);
    if (d > 14) {
      const a = Math.atan2(lureY - z.y, lureX - z.x);
      z.facing = a;
      z.vx = Math.cos(a) * 58;
      z.vy = Math.sin(a) * 58;
    } else {
      z.vx = 0;
      z.vy = 0;
    }
  } else if (target) {
    z.targetPlayerId = target.id;
    z.alertLevel = Math.min(1, z.alertLevel + dt * 2.2);
    z.state = z.alertLevel > 0.35 ? 'chase' : 'alert';

    const a = Math.atan2(target.y - z.y, target.x - z.x);
    z.facing = a;
    const spd = z.state === 'chase' ? 76 : 42;
    z.vx = Math.cos(a) * spd;
    z.vy = Math.sin(a) * spd;

    if (closestDist <= 26 && z.attackCooldown <= 0) {
      z.attackCooldown = 1.25;
      onPlayerBit(target, z, 18);
    }
  } else {
    z.targetPlayerId = undefined;
    z.alertLevel = Math.max(0, z.alertLevel - dt * 0.6);
    z.state = 'wander';
    z.wanderTimer -= dt;
    if (z.wanderTimer <= 0) {
      z.wanderAngle += 1.65 + (Math.sin(world.tick * 0.1 + z.x) * 0.9);
      z.wanderTimer = 1.8 + ((Math.abs(Math.floor(z.y)) % 20) / 10);
    }
    const spd = 24;
    z.facing = z.wanderAngle;
    z.vx = Math.cos(z.wanderAngle) * spd;
    z.vy = Math.sin(z.wanderAngle) * spd;
  }

  z.x += z.vx * dt;
  z.y += z.vy * dt;
  z.z = plat.z;

  // Confine branch crawler to its home canopy platform
  const fromCenter = Math.hypot(z.x - plat.x, z.y - plat.y);
  const maxR = Math.max(12, plat.radius - 12);
  if (fromCenter > maxR && fromCenter > 0.01) {
    z.x = plat.x + ((z.x - plat.x) / fromCenter) * maxR;
    z.y = plat.y + ((z.y - plat.y) / fromCenter) * maxR;
    z.wanderAngle = Math.atan2(plat.y - z.y, plat.x - z.x);
  }
}

export function alertCrawlersInNoiseRadius(
  world: WorldState,
  x: number,
  y: number,
  z: number,
  noiseRadius: number,
  sourcePlayerId?: string,
): void {
  for (const zombie of world.zombies) {
    if (zombie.kind !== 'branch_crawler' || zombie.hp <= 0) continue;
    if (Math.abs(zombie.z - z) > 5.5) continue;
    const d = Math.hypot(zombie.x - x, zombie.y - y);
    if (d <= noiseRadius) {
      zombie.alertLevel = Math.min(1, zombie.alertLevel + 0.65);
      zombie.state = 'chase';
      if (sourcePlayerId) zombie.targetPlayerId = sourcePlayerId;
    }
  }
}
