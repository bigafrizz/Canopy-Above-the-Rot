import {
  BLOCK_GRID_XZ,
  BLOCK_GRID_Z,
  BRIDGE_MAX_GAP,
  BRIDGE_MAX_HEIGHT_DIFF,
  BRIDGE_WALK_HALF_WIDTH,
  FLOOR_DANGER_Z,
  GLIDER_CONFIG,
  GRAVITY_FALL,
  LAUNCH_PERCH_BONUS_Z,
  NOISE_CROUCH,
  NOISE_GLIDE_LOW,
  NOISE_IDLE,
  NOISE_SPRINT,
  NOISE_WALK,
  PLAYER_CROUCH_SPEED,
  PLAYER_SPRINT_SPEED,
  PLAYER_WALK_SPEED,
  STAMINA_REGEN_IDLE,
  STAMINA_REGEN_WALK,
  STAMINA_SPRINT_COST,
  WIND_GLIDE_DRIFT,
  WORLD_RADIUS,
  ZIPLINE_BASE_SPEED,
  ZIPLINE_MIN_DROP,
  ZIPLINE_SLOPE_BONUS,
  ZIPLINE_STEEL_MAX_GAP,
  ZIPLINE_VINE_MAX_GAP,
} from './constants.js';
import { LINK_COSTS } from './recipes.js';
import type {
  BuildValidationResult,
  CanopyPlatform,
  LinkStructure,
  PlayerInput,
  PlayerState,
  WorldState,
} from './types.js';

export interface SurfaceSample {
  supported: boolean;
  z: number;
  platform?: CanopyPlatform;
  bridge?: LinkStructure;
}

function pointToSegmentInfo(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { dist: number; t: number; cx: number; cy: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 0.0001) {
    t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  }
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return { dist: Math.hypot(px - cx, py - cy), t, cx, cy };
}

/**
 * Finds the highest walkable canopy platform or rope bridge under (x, y)
 * that is compatible with the player's current elevation z.
 */
export function sampleWalkableSurface(
  world: WorldState,
  x: number,
  y: number,
  currentZ: number,
  maxStepUp = 3.8,
  allowLandingTolerance = 2.6,
): SurfaceSample {
  let best: SurfaceSample = { supported: false, z: 0 };

  for (const plat of world.platforms) {
    const d = Math.hypot(x - plat.x, y - plat.y);
    if (d <= plat.radius) {
      const dz = plat.z - currentZ;
      if (dz <= maxStepUp && dz >= -allowLandingTolerance) {
        if (!best.supported || plat.z > best.z) {
          best = { supported: true, z: plat.z, platform: plat };
        }
      }
    }
  }

  for (const link of world.links) {
    if (link.kind !== 'bridge') continue;
    const seg = pointToSegmentInfo(x, y, link.ax, link.ay, link.bx, link.by);
    if (seg.dist <= BRIDGE_WALK_HALF_WIDTH) {
      const bridgeZ = link.az + (link.bz - link.az) * seg.t;
      const dz = bridgeZ - currentZ;
      if (dz <= maxStepUp && dz >= -allowLandingTolerance) {
        if (!best.supported || bridgeZ > best.z) {
          best = { supported: true, z: bridgeZ, bridge: link };
        }
      }
    }
  }

  // Placed 3D Canopy Blocks (walkable wooden platforms & tower blocks)
  const halfBlock = BLOCK_GRID_XZ * 0.64;
  for (const block of world.placedBlocks ?? []) {
    if (Math.abs(x - block.x) <= halfBlock && Math.abs(y - block.y) <= halfBlock) {
      const topZ = block.kind === 'plank' ? block.z + BLOCK_GRID_Z * 0.35 : block.z + BLOCK_GRID_Z * 0.9;
      const dz = topZ - currentZ;
      if (dz <= maxStepUp && dz >= -allowLandingTolerance) {
        if (!best.supported || topZ > best.z) {
          best = { supported: true, z: topZ };
        }
      }
    }
  }

  return best;
}

export function validateLinkPlacement(
  world: WorldState,
  kind: 'bridge' | 'zipline',
  fromPlatformId: string,
  toPlatformId: string,
  useSteelCable = false,
): BuildValidationResult {
  if (fromPlatformId === toPlatformId) {
    return { ok: false, reason: 'Select a different destination tree.', distance: 0, heightDiff: 0 };
  }
  const from = world.platforms.find((p) => p.id === fromPlatformId);
  const to = world.platforms.find((p) => p.id === toPlatformId);
  if (!from || !to) {
    return { ok: false, reason: 'Invalid tree platform.', distance: 0, heightDiff: 0 };
  }

  const centerDist = Math.hypot(to.x - from.x, to.y - from.y);
  const edgeGap = Math.max(0, centerDist - from.radius - to.radius);
  const heightDiff = from.z - to.z; // positive means downhill

  // Check duplicate
  const dup = world.links.some((l) => {
    if (l.kind !== kind) return false;
    if (kind === 'bridge') {
      return (
        (l.fromPlatformId === from.id && l.toPlatformId === to.id) ||
        (l.fromPlatformId === to.id && l.toPlatformId === from.id)
      );
    }
    return l.fromPlatformId === from.id && l.toPlatformId === to.id;
  });
  if (dup) {
    return { ok: false, reason: `A ${kind} already connects these trees.`, distance: edgeGap, heightDiff };
  }

  if (kind === 'bridge') {
    if (edgeGap > BRIDGE_MAX_GAP) {
      return {
        ok: false,
        reason: `Too far for a rope bridge (${Math.round(edgeGap)}/${BRIDGE_MAX_GAP} gap).`,
        distance: edgeGap,
        heightDiff,
      };
    }
    if (Math.abs(heightDiff) > BRIDGE_MAX_HEIGHT_DIFF) {
      return {
        ok: false,
        reason: `Slope too steep (${Math.abs(heightDiff).toFixed(1)}m > ${BRIDGE_MAX_HEIGHT_DIFF}m). Use a Zipline!`,
        distance: edgeGap,
        heightDiff,
      };
    }
    return { ok: true, cost: LINK_COSTS.bridge, distance: edgeGap, heightDiff };
  }

  // Zipline validation (must go downhill!)
  if (heightDiff < ZIPLINE_MIN_DROP) {
    return {
      ok: false,
      reason: `Zipline needs downhill drop (>= ${ZIPLINE_MIN_DROP}m; currently ${heightDiff.toFixed(1)}m).`,
      distance: edgeGap,
      heightDiff,
    };
  }

  const maxGap = useSteelCable ? ZIPLINE_STEEL_MAX_GAP : ZIPLINE_VINE_MAX_GAP;
  if (edgeGap > maxGap) {
    const hint =
      !useSteelCable && edgeGap <= ZIPLINE_STEEL_MAX_GAP
        ? ' Try Steel Cable Zipline!'
        : '';
    return {
      ok: false,
      reason: `Zipline span too long (${Math.round(edgeGap)}/${maxGap}).${hint}`,
      distance: edgeGap,
      heightDiff,
    };
  }

  return {
    ok: true,
    cost: useSteelCable ? LINK_COSTS.zipline_steel : LINK_COSTS.zipline_vine,
    isSteel: useSteelCable,
    distance: edgeGap,
    heightDiff,
  };
}

export function launchPlayerGlider(
  world: WorldState,
  player: PlayerState,
): { launched: boolean; reason?: string } {
  if (player.mode === 'gliding') return { launched: false };
  if (player.gliderTier === 0) {
    return { launched: false, reason: 'Craft a Hang Glider at the Glider Rigging Loft first!' };
  }
  if (player.stamina < 12) {
    return { launched: false, reason: 'Too exhausted to deploy glider!' };
  }

  const cfg = GLIDER_CONFIG[player.gliderTier];
  const plat = world.platforms.find((p) => p.id === player.currentPlatformId);
  const perchBonus = plat?.hasLaunchPerch ? LAUNCH_PERCH_BONUS_Z : 0;

  player.mode = 'gliding';
  player.crouching = false;
  player.sprinting = false;
  player.z += cfg.launchBoostZ + perchBonus;
  player.vx = Math.cos(player.facing) * cfg.cruiseSpeed;
  player.vy = Math.sin(player.facing) * cfg.cruiseSpeed;
  player.vz = 0;
  player.activeLinkId = undefined;
  player.linkProgress = undefined;
  return { launched: true };
}

export function startZiplineRide(
  world: WorldState,
  player: PlayerState,
  link: LinkStructure,
): boolean {
  if (link.kind !== 'zipline') return false;
  player.mode = 'ziplining';
  player.activeLinkId = link.id;
  player.linkProgress = 0;
  player.crouching = false;
  player.sprinting = false;
  player.x = link.ax;
  player.y = link.ay;
  player.z = link.az;
  player.facing = Math.atan2(link.by - link.ay, link.bx - link.ax);
  return true;
}

export function stepPlayerMovement(
  world: WorldState,
  player: PlayerState,
  input: PlayerInput,
  dt: number,
  onFloorCrash: (player: PlayerState) => void,
): void {
  const inputMag = Math.min(1, Math.hypot(input.moveX, input.moveY));
  const moveDirX = inputMag > 0.08 ? input.moveX / Math.max(1, Math.hypot(input.moveX, input.moveY)) : 0;
  const moveDirY = inputMag > 0.08 ? input.moveY / Math.max(1, Math.hypot(input.moveX, input.moveY)) : 0;

  // MODE 1: ZIPLINING
  if (player.mode === 'ziplining' && player.activeLinkId) {
    const link = world.links.find((l) => l.id === player.activeLinkId);
    if (!link) {
      player.mode = 'falling';
      player.activeLinkId = undefined;
      return;
    }

    const totalLen = Math.max(1, Math.hypot(link.bx - link.ax, link.by - link.ay));
    const drop = Math.max(1, link.az - link.bz);
    const speed = ZIPLINE_BASE_SPEED + drop * ZIPLINE_SLOPE_BONUS;
    const nextProgress = (player.linkProgress ?? 0) + (speed * dt) / totalLen;

    // Allow launching glider mid-zipline!
    if (input.jumpGlide && player.gliderTier > 0 && nextProgress > 0.15 && nextProgress < 0.92) {
      launchPlayerGlider(world, player);
      return;
    }

    if (nextProgress >= 1) {
      const dest = world.platforms.find((p) => p.id === link.toPlatformId);
      player.x = dest ? dest.x : link.bx;
      player.y = dest ? dest.y : link.by;
      player.z = dest ? dest.z : link.bz;
      player.vx = 0;
      player.vy = 0;
      player.vz = 0;
      player.mode = 'walking';
      player.activeLinkId = undefined;
      player.linkProgress = undefined;
      if (dest) {
        player.currentPlatformId = dest.id;
        player.lastSafePlatformId = dest.id;
      }
    } else {
      player.linkProgress = nextProgress;
      player.x = link.ax + (link.bx - link.ax) * nextProgress;
      player.y = link.ay + (link.by - link.ay) * nextProgress;
      player.z = link.az + (link.bz - link.az) * nextProgress;
      player.facing = Math.atan2(link.by - link.ay, link.bx - link.ax);
      player.noiseRadius = 92;
    }
    return;
  }

  // MODE 2: HANG GLIDING
  if (player.mode === 'gliding') {
    const cfg = GLIDER_CONFIG[player.gliderTier || 1];

    // Smooth yaw steering toward stick direction (or first-person look direction)
    let bankTarget = 0;
    if (inputMag > 0.12) {
      const desiredAngle = Math.atan2(moveDirY, moveDirX);
      let diff = desiredAngle - player.facing;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const maxTurn = cfg.turnRate * dt;
      const turn = Math.max(-maxTurn, Math.min(maxTurn, diff));
      player.facing += turn;
      bankTarget = Math.max(-1, Math.min(1, diff * 1.4));
    } else if (typeof input.lookYaw === 'number') {
      let diff = input.lookYaw - player.facing;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const maxTurn = cfg.turnRate * dt;
      const turn = Math.max(-maxTurn, Math.min(maxTurn, diff));
      player.facing += turn;
      bankTarget = Math.max(-1, Math.min(1, diff * 1.4));
    }
    player.bankAngle += (bankTarget - player.bankAngle) * Math.min(1, dt * 8);

    // Thermal updraft check
    let inThermal = false;
    let lift = 0;
    for (const thermal of world.thermals) {
      const d = Math.hypot(player.x - thermal.x, player.y - thermal.y);
      if (d <= thermal.radius && player.z < thermal.maxZ) {
        inThermal = true;
        const falloff = 1 - (d / thermal.radius) * 0.45;
        lift = Math.max(lift, cfg.thermalLift * thermal.strength * falloff);
      }
    }

    // Wind drift + horizontal flight
    const windX = Math.cos(world.windAngle) * world.windSpeed * WIND_GLIDE_DRIFT;
    const windY = Math.sin(world.windAngle) * world.windSpeed * WIND_GLIDE_DRIFT;
    player.vx = Math.cos(player.facing) * cfg.cruiseSpeed + windX;
    player.vy = Math.sin(player.facing) * cfg.cruiseSpeed + windY;

    // Stamina drain (slower inside thermals, steeper sink if exhausted)
    const staminaCost = (inThermal ? cfg.staminaDrain * 0.35 : cfg.staminaDrain) * dt;
    player.stamina = Math.max(0, player.stamina - staminaCost);

    const exhaustedSink = player.stamina <= 0 ? 1.8 : 0;
    player.vz = lift - cfg.sinkRate - exhaustedSink;

    player.x += player.vx * dt;
    player.y += player.vy * dt;
    player.z += player.vz * dt;

    // Keep within outer forest boundary
    const distFromOrigin = Math.hypot(player.x, player.y);
    if (distFromOrigin > WORLD_RADIUS) {
      const pull = WORLD_RADIUS / distFromOrigin;
      player.x *= pull;
      player.y *= pull;
    }

    player.noiseRadius = player.z < 13 ? NOISE_GLIDE_LOW : 32;

    // Check smooth landing onto any canopy or bridge when descending near its height
    if (player.vz <= 0.25) {
      const surf = sampleWalkableSurface(world, player.x, player.y, player.z, 2.2, 2.2);
      if (surf.supported && Math.abs(player.z - surf.z) <= 2.2) {
        player.z = surf.z;
        player.vx = 0;
        player.vy = 0;
        player.vz = 0;
        player.bankAngle = 0;
        player.mode = 'walking';
        if (surf.platform) {
          player.currentPlatformId = surf.platform.id;
          player.lastSafePlatformId = surf.platform.id;
        }
        return;
      }
    }

    // Floor crash check
    if (player.z <= FLOOR_DANGER_Z) {
      onFloorCrash(player);
    }
    return;
  }

  // MODE 3: JUMPING / FALLING (snappy Roblox-style vertical jump arc with full air control)
  if (player.mode === 'falling') {
    const airSpeed = input.sprint ? PLAYER_SPRINT_SPEED : PLAYER_WALK_SPEED;
    if (inputMag > 0.08) {
      const targetVx = moveDirX * airSpeed * inputMag;
      const targetVy = moveDirY * airSpeed * inputMag;
      player.vx += (targetVx - player.vx) * Math.min(1, dt * 10);
      player.vy += (targetVy - player.vy) * Math.min(1, dt * 10);
      if (typeof input.lookYaw !== 'number') {
        player.facing = Math.atan2(moveDirY, moveDirX);
      }
    } else {
      // Crisp air braking when keys are released so you never drift uncontrollably off edges
      const drag = Math.pow(0.06, dt);
      player.vx *= drag;
      player.vy *= drag;
    }

    player.vz -= GRAVITY_FALL * 1.65 * dt;
    player.x += player.vx * dt;
    player.y += player.vy * dt;
    player.z += player.vz * dt;
    player.noiseRadius = 78;

    // Only land when descending so upward jumps cleanly leave the deck
    if (player.vz <= 0) {
      const surf = sampleWalkableSurface(world, player.x, player.y, player.z, 2.2, 2.4);
      if (surf.supported && player.z <= surf.z + 1.8) {
        const fallImpact = Math.max(0, Math.abs(player.vz) - 18);
        if (fallImpact > 0) {
          player.health = Math.max(1, player.health - Math.round(fallImpact * 2.0));
          player.hurtTimer = 0.45;
        }
        player.z = surf.z;
        player.vz = 0;
        player.mode = 'walking';
        if (surf.platform) {
          player.currentPlatformId = surf.platform.id;
          player.lastSafePlatformId = surf.platform.id;
        }
        return;
      }
    }

    if (player.z <= FLOOR_DANGER_Z) {
      onFloorCrash(player);
    }
    return;
  }

  // MODE 4: WALKING ON CANOPIES & BRIDGES
  player.bankAngle = 0;
  player.crouching = input.crouch && !input.sprint;
  const wantsSprint = input.sprint && inputMag > 0.15 && player.stamina > 4 && !player.crouching;
  player.sprinting = wantsSprint;

  const speed = player.crouching
    ? PLAYER_CROUCH_SPEED
    : wantsSprint
      ? PLAYER_SPRINT_SPEED
      : PLAYER_WALK_SPEED;

  if (wantsSprint) {
    player.stamina = Math.max(0, player.stamina - STAMINA_SPRINT_COST * dt);
  } else {
    const regen = inputMag > 0.1 ? STAMINA_REGEN_WALK : STAMINA_REGEN_IDLE;
    player.stamina = Math.min(player.maxStamina, player.stamina + regen * dt);
  }

  if (typeof input.lookYaw === 'number') {
    player.facing = input.lookYaw;
  } else if (inputMag > 0.08) {
    player.facing = Math.atan2(moveDirY, moveDirX);
  }

  if (inputMag > 0.08) {
    player.vx = moveDirX * speed * inputMag;
    player.vy = moveDirY * speed * inputMag;
  } else {
    player.vx = 0;
    player.vy = 0;
  }

  player.noiseRadius =
    inputMag <= 0.08
      ? NOISE_IDLE
      : player.crouching
        ? NOISE_CROUCH
        : wantsSprint
          ? NOISE_SPRINT
          : NOISE_WALK;

  const nextX = player.x + player.vx * dt;
  const nextY = player.y + player.vy * dt;
  const nextSurf = sampleWalkableSurface(world, nextX, nextY, player.z);

  if (nextSurf.supported) {
    player.x = nextX;
    player.y = nextY;
    player.z = nextSurf.z;
    if (nextSurf.platform) {
      player.currentPlatformId = nextSurf.platform.id;
      player.lastSafePlatformId = nextSurf.platform.id;
    }
  } else {
    // Smooth canopy edge guard: slide gently along deck rails while walking
    // (To cross a gap without a bridge, press Space to Jump or deploy your Hang Glider!)
    const slideX = sampleWalkableSurface(world, nextX, player.y, player.z);
    if (slideX.supported) {
      player.x = nextX;
      player.z = slideX.z;
    } else {
      const slideY = sampleWalkableSurface(world, player.x, nextY, player.z);
      if (slideY.supported) {
        player.y = nextY;
        player.z = slideY.z;
      }
    }
  }
}
