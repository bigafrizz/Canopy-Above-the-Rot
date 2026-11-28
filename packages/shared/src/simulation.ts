import {
  BLOCK_GRID_XZ,
  BLOCK_GRID_Z,
  BLOCK_PLACE_RANGE,
  DAY_DURATION_SECONDS,
  GATHER_COOLDOWN,
  GATHER_RANGE,
  HUNGER_DECAY_PER_SEC,
  MAX_HEALTH,
  MAX_STAMINA,
  MELEE_COOLDOWN,
  MELEE_RANGE,
  PLAYER_COLORS,
  STAIR_INTERACT_RANGE,
  THIRST_DECAY_PER_SEC,
  ZIPLINE_INTERACT_RANGE,
} from './constants.js';
import {
  CRAFT_RECIPES,
  LINK_COSTS,
  STATION_RECIPES,
  addResource,
  deductResources,
  formatCost,
  hasResources,
  type CraftRecipeId,
} from './recipes.js';
import {
  launchPlayerGlider,
  startZiplineRide,
  stepPlayerMovement,
  validateLinkPlacement,
} from './traversal.js';
import type {
  BlockKind,
  CanopyPlatform,
  Inventory,
  PingKind,
  PlayerInput,
  PlayerState,
  ResourceId,
  StationKind,
  WorldEvent,
  WorldState,
} from './types.js';
import { generateWorld } from './worldGen.js';
import { alertCrawlersInNoiseRadius, stepZombies } from './zombies.js';

export interface ContextPrompt {
  kind: 'gather' | 'zipline' | 'stairs' | 'pack' | 'stash' | 'none';
  label: string;
  targetId?: string;
}

const DEFAULT_INPUT: PlayerInput = {
  moveX: 0,
  moveY: 0,
  sprint: false,
  crouch: false,
  jumpGlide: false,
  interact: false,
};

export class GameSimulation {
  public state: WorldState;
  private inputs: Map<string, PlayerInput> = new Map();
  private prevJumpGlide: Map<string, boolean> = new Map();
  private prevInteract: Map<string, boolean> = new Map();
  private linkCounter = 100;
  private blockCounter = 1;
  private decoyCounter = 1;
  private packCounter = 1;
  private pingCounter = 1;

  constructor(seedOrState: string | WorldState = 'CANOPY-ALPHA') {
    if (typeof seedOrState === 'string') {
      this.state = generateWorld(seedOrState);
    } else {
      this.state = structuredClone(seedOrState);
    }
  }

  public emitEvent(
    type: WorldEvent['type'],
    text: string,
    opts?: { playerId?: string; x?: number; y?: number; z?: number },
  ): void {
    this.state.events.push({
      seq: this.state.nextEventSeq++,
      type,
      text,
      playerId: opts?.playerId,
      x: opts?.x,
      y: opts?.y,
      z: opts?.z,
    });
    if (this.state.events.length > 32) {
      this.state.events.splice(0, this.state.events.length - 32);
    }
  }

  public addPlayer(id: string, name: string): PlayerState {
    const existing = this.state.players[id];
    if (existing) return existing;

    const count = Object.keys(this.state.players).length;
    const angle = (count * 1.4) % (Math.PI * 2);
    const spawnDist = count === 0 ? 0 : 28;
    const main = this.state.platforms.find((p) => p.id === 'mother_main')!;

    const player: PlayerState = {
      id,
      name: name.trim().slice(0, 18) || `Survivor ${count + 1}`,
      color: PLAYER_COLORS[count % PLAYER_COLORS.length],
      x: main.x + Math.cos(angle) * spawnDist,
      y: main.y + Math.sin(angle) * spawnDist,
      z: main.z,
      vx: 0,
      vy: 0,
      vz: 0,
      facing: 0.4,
      bankAngle: 0,
      mode: 'walking',
      crouching: false,
      sprinting: false,
      noiseRadius: 18,
      health: MAX_HEALTH,
      maxHealth: MAX_HEALTH,
      stamina: MAX_STAMINA,
      maxStamina: MAX_STAMINA,
      hunger: 92,
      thirst: 92,
      gliderTier: 0,
      hasSafetyGrapple: false,
      hasBranchSpear: false,
      decoys: 1,
      inventory: {
        wood: 4,
        vines: 3,
        berries: 2,
        water: 2,
      },
      currentPlatformId: main.id,
      lastSafePlatformId: main.id,
      gatherCooldown: 0,
      meleeCooldown: 0,
      hurtTimer: 0,
    };

    this.state.players[id] = player;
    this.inputs.set(id, { ...DEFAULT_INPUT });
    this.emitEvent('info', `${player.name} climbed onto the Mother Tree.`, {
      playerId: id,
      x: player.x,
      y: player.y,
      z: player.z,
    });
    return player;
  }

  public removePlayer(id: string): void {
    const p = this.state.players[id];
    if (!p) return;
    delete this.state.players[id];
    this.inputs.delete(id);
    this.prevJumpGlide.delete(id);
    this.prevInteract.delete(id);
    this.emitEvent('info', `${p.name} left the canopy.`);
  }

  public setInput(playerId: string, input: PlayerInput): void {
    this.inputs.set(playerId, {
      moveX: Math.max(-1, Math.min(1, Number(input.moveX) || 0)),
      moveY: Math.max(-1, Math.min(1, Number(input.moveY) || 0)),
      sprint: Boolean(input.sprint),
      crouch: Boolean(input.crouch),
      jumpGlide: Boolean(input.jumpGlide),
      interact: Boolean(input.interact),
      lookYaw: typeof input.lookYaw === 'number' && Number.isFinite(input.lookYaw) ? input.lookYaw : undefined,
      seq: input.seq,
    });
  }

  public isAtMotherTree(player: PlayerState): boolean {
    const p = this.state.platforms.find((pl) => pl.id === player.currentPlatformId);
    return p?.tier === 'mother';
  }

  public hasStation(kind: StationKind): boolean {
    return this.state.stations.some((s) => s.builtKind === kind);
  }

  /**
   * Computes the primary context-sensitive action for the tablet HUD button without copying state.
   */
  public static computeContextPrompt(world: WorldState, playerId: string): ContextPrompt {
    const p = world.players[playerId];
    if (!p || p.mode !== 'walking') return { kind: 'none', label: '' };

    // 1. Dropped recovery pack
    for (const pack of world.droppedPacks) {
      if (Math.hypot(pack.x - p.x, pack.y - p.y) <= GATHER_RANGE && Math.abs(pack.z - p.z) < 4) {
        return { kind: 'pack', label: `Recover ${pack.ownerName}'s Pack`, targetId: pack.id };
      }
    }

    // 2. Zipline departure anchor
    for (const link of world.links) {
      if (link.kind !== 'zipline') continue;
      const d = Math.hypot(link.ax - p.x, link.ay - p.y);
      if (d <= ZIPLINE_INTERACT_RANGE && Math.abs(link.az - p.z) < 4) {
        const dest = world.platforms.find((pl) => pl.id === link.toPlatformId);
        return {
          kind: 'zipline',
          label: `Ride Zipline → ${dest?.label ?? `${dest?.z ?? '?'}m Tree`}`,
          targetId: link.id,
        };
      }
    }

    // 3. Mother Tree trunk stairs/rope lifts
    const curPlat = world.platforms.find((pl) => pl.id === p.currentPlatformId);
    if (curPlat && curPlat.stairsTo.length > 0) {
      let best: CanopyPlatform | null = null;
      let bestD = STAIR_INTERACT_RANGE;
      for (const targetId of curPlat.stairsTo) {
        const target = world.platforms.find((pl) => pl.id === targetId);
        if (!target) continue;
        const angle = Math.atan2(target.y - curPlat.y, target.x - curPlat.x);
        const r = Math.max(16, curPlat.radius - 20);
        const d = Math.hypot(p.x - (curPlat.x + Math.cos(angle) * r), p.y - (curPlat.y + Math.sin(angle) * r));
        if (d <= bestD) {
          bestD = d;
          best = target;
        }
      }
      if (best) {
        const dir = best.z > curPlat.z ? 'Climb' : 'Descend';
        return {
          kind: 'stairs',
          label: `${dir} → ${best.label ?? `${best.z}m Deck`}`,
          targetId: best.id,
        };
      }
    }

    // 4. Nearest available resource node
    let bestNode = null;
    let bestD = GATHER_RANGE;
    for (const node of world.nodes) {
      if (node.amount <= 0) continue;
      if (Math.abs(node.z - p.z) > 4.5) continue;
      const d = Math.hypot(node.x - p.x, node.y - p.y);
      if (d <= bestD) {
        bestD = d;
        bestNode = node;
      }
    }
    if (bestNode) {
      const name = bestNode.kind.replace('_', ' ');
      return { kind: 'gather', label: `Gather ${name}`, targetId: bestNode.id };
    }

    return { kind: 'none', label: '' };
  }

  public getContextPrompt(playerId: string): ContextPrompt {
    return GameSimulation.computeContextPrompt(this.state, playerId);
  }

  public getStairAnchorPosition(from: CanopyPlatform, to: CanopyPlatform): { x: number; y: number } {
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const r = Math.max(16, from.radius - 20);
    return {
      x: from.x + Math.cos(angle) * r,
      y: from.y + Math.sin(angle) * r,
    };
  }

  private findNearestStairTarget(
    player: PlayerState,
    from: CanopyPlatform,
  ): CanopyPlatform | null {
    let best: CanopyPlatform | null = null;
    let bestD = STAIR_INTERACT_RANGE;
    for (const targetId of from.stairsTo) {
      const target = this.state.platforms.find((pl) => pl.id === targetId);
      if (!target) continue;
      const anchor = this.getStairAnchorPosition(from, target);
      const d = Math.hypot(player.x - anchor.x, player.y - anchor.y);
      if (d <= bestD) {
        bestD = d;
        best = target;
      }
    }
    return best;
  }

  public triggerJumpGlide(playerId: string): { ok: boolean; message?: string } {
    const p = this.state.players[playerId];
    if (!p) return { ok: false };

    if (p.mode === 'gliding') {
      // Allow intentional stow/drop only if safely over a platform
      const plat = this.state.platforms.find(
        (pl) => Math.hypot(pl.x - p.x, pl.y - p.y) <= pl.radius && Math.abs(pl.z - p.z) <= 5,
      );
      if (plat) {
        p.z = plat.z;
        p.vx = 0;
        p.vy = 0;
        p.vz = 0;
        p.mode = 'walking';
        p.currentPlatformId = plat.id;
        p.lastSafePlatformId = plat.id;
        return { ok: true };
      }
      return { ok: false, message: 'Glide over a tree canopy to land safely!' };
    }

    if (p.gliderTier > 0) {
      const res = launchPlayerGlider(this.state, p);
      if (res.launched) {
        this.emitEvent('info', `${p.name} launched their Hang Glider!`, {
          playerId: p.id,
          x: p.x,
          y: p.y,
          z: p.z,
        });
        return { ok: true };
      }
      if (res.reason) {
        this.emitEvent('info', res.reason, { playerId: p.id });
        return { ok: false, message: res.reason };
      }
    } else if (p.mode === 'walking') {
      // Clean vertical Roblox-style jump preserving only the player's actual movement momentum
      p.vz = 11.2;
      p.mode = 'falling';
      return { ok: true };
    }

    return { ok: false };
  }

  public triggerInteract(playerId: string): { ok: boolean; message?: string } {
    const p = this.state.players[playerId];
    if (!p || p.mode !== 'walking') return { ok: false };

    const prompt = this.getContextPrompt(playerId);
    if (prompt.kind === 'none') return { ok: false };

    if (prompt.kind === 'pack' && prompt.targetId) {
      const idx = this.state.droppedPacks.findIndex((pk) => pk.id === prompt.targetId);
      if (idx >= 0) {
        const pack = this.state.droppedPacks[idx];
        for (const [k, v] of Object.entries(pack.items) as [ResourceId, number][]) {
          addResource(p.inventory, k, v);
        }
        this.state.droppedPacks.splice(idx, 1);
        this.emitEvent('gather', `${p.name} recovered dropped expedition gear!`, {
          playerId: p.id,
          x: p.x,
          y: p.y,
          z: p.z,
        });
        return { ok: true };
      }
    }

    if (prompt.kind === 'zipline' && prompt.targetId) {
      const link = this.state.links.find((l) => l.id === prompt.targetId);
      if (link && startZiplineRide(this.state, p, link)) {
        this.emitEvent('info', `${p.name} clipped onto a zipline!`, {
          playerId: p.id,
          x: p.x,
          y: p.y,
          z: p.z,
        });
        return { ok: true };
      }
    }

    if (prompt.kind === 'stairs' && prompt.targetId) {
      const target = this.state.platforms.find((pl) => pl.id === prompt.targetId);
      const from = this.state.platforms.find((pl) => pl.id === p.currentPlatformId);
      if (target && from) {
        const arrival = this.getStairAnchorPosition(target, from);
        p.x = arrival.x;
        p.y = arrival.y;
        p.z = target.z;
        p.currentPlatformId = target.id;
        p.lastSafePlatformId = target.id;
        this.emitEvent('info', `${p.name} moved to ${target.label ?? 'deck'} (${target.z}m).`, {
          playerId: p.id,
          x: p.x,
          y: p.y,
          z: p.z,
        });
        return { ok: true };
      }
    }

    if (prompt.kind === 'gather' && prompt.targetId) {
      if (p.gatherCooldown > 0) return { ok: false };
      const node = this.state.nodes.find((n) => n.id === prompt.targetId);
      if (!node || node.amount <= 0) return { ok: false };

      node.amount -= 1;
      node.regenTimer = 65; // Slowly regrows / replenishes over time
      p.gatherCooldown = GATHER_COOLDOWN;
      p.stamina = Math.max(0, p.stamina - 6);

      addResource(p.inventory, node.resource, 1);
      let gainedText = `+1 ${node.resource.replace('_', ' ')}`;

      if (node.secondaryResource && node.secondaryChance) {
        const roll = ((this.state.tick * 37 + Math.round(node.x)) % 100) / 100;
        if (roll < node.secondaryChance) {
          addResource(p.inventory, node.secondaryResource, 1);
          gainedText += `, +1 ${node.secondaryResource.replace('_', ' ')}`;
        }
      }

      // Crouching muffles gathering noise slightly!
      const effectiveNoise = p.crouching ? node.noiseOnGather * 0.55 : node.noiseOnGather;
      p.noiseRadius = Math.max(p.noiseRadius, effectiveNoise);
      alertCrawlersInNoiseRadius(this.state, node.x, node.y, node.z, effectiveNoise, p.id);

      this.emitEvent('gather', `${p.name}: ${gainedText}`, {
        playerId: p.id,
        x: node.x,
        y: node.y,
        z: node.z,
      });
      return { ok: true };
    }

    return { ok: false };
  }

  public buildLink(
    playerId: string,
    kind: 'bridge' | 'zipline',
    fromPlatformId: string,
    toPlatformId: string,
    useSteelCable = false,
  ): { ok: boolean; message: string } {
    const p = this.state.players[playerId];
    if (!p) return { ok: false, message: 'Player not found.' };

    // Player should be standing on the source platform (or either endpoint for bridges)
    const onSource = p.currentPlatformId === fromPlatformId;
    const onDest = p.currentPlatformId === toPlatformId;
    if (!onSource && !(kind === 'bridge' && onDest)) {
      return { ok: false, message: 'Stand on the starting tree platform to anchor this structure.' };
    }

    const validation = validateLinkPlacement(
      this.state,
      kind,
      fromPlatformId,
      toPlatformId,
      useSteelCable,
    );
    if (!validation.ok) {
      return { ok: false, message: validation.reason };
    }

    const pool = this.isAtMotherTree(p) ? this.state.sharedStash : undefined;
    if (!deductResources(p.inventory, validation.cost, pool)) {
      return { ok: false, message: `Need ${formatCost(validation.cost)}.` };
    }

    const from = this.state.platforms.find((pl) => pl.id === fromPlatformId)!;
    const to = this.state.platforms.find((pl) => pl.id === toPlatformId)!;

    // Anchor nicely at canopy edges so ziplines & bridges look crisp and clear
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const ax = from.x + Math.cos(angle) * Math.max(10, from.radius - 14);
    const ay = from.y + Math.sin(angle) * Math.max(10, from.radius - 14);
    const bx = to.x - Math.cos(angle) * Math.max(10, to.radius - 14);
    const by = to.y - Math.sin(angle) * Math.max(10, to.radius - 14);

    this.state.links.push({
      id: `link_${this.linkCounter++}`,
      kind,
      isSteel: validation.isSteel,
      fromPlatformId: from.id,
      toPlatformId: to.id,
      ax,
      ay,
      az: from.z,
      bx,
      by,
      bz: to.z,
      builtBy: p.name,
    });

    const label =
      kind === 'bridge'
        ? 'Rope Bridge'
        : validation.isSteel
          ? 'Steel Cable Zipline'
          : 'Vine Zipline';
    this.emitEvent('build', `${p.name} built a ${label}!`, {
      playerId: p.id,
      x: (ax + bx) * 0.5,
      y: (ay + by) * 0.5,
      z: (from.z + to.z) * 0.5,
    });
    return { ok: true, message: `${label} built!` };
  }

  public placeBlock(
    playerId: string,
    kind: BlockKind,
    wx: number,
    wy: number,
    wz: number,
  ): { ok: boolean; message: string } {
    const p = this.state.players[playerId];
    if (!p) return { ok: false, message: 'Player not found.' };
    if (!this.state.placedBlocks) this.state.placedBlocks = [];

    const gx = Math.round(wx / BLOCK_GRID_XZ);
    const gy = Math.round(wy / BLOCK_GRID_XZ);
    const gz = Math.max(2, Math.round(wz / BLOCK_GRID_Z));
    const sx = gx * BLOCK_GRID_XZ;
    const sy = gy * BLOCK_GRID_XZ;
    const sz = gz * BLOCK_GRID_Z;

    const dist = Math.hypot(sx - p.x, sy - p.y);
    if (dist > BLOCK_PLACE_RANGE) {
      return { ok: false, message: 'Move closer to place a block there.' };
    }

    const exists = this.state.placedBlocks.some((b) => b.gx === gx && b.gy === gy && b.gz === gz);
    if (exists) {
      return { ok: false, message: 'A block is already placed there.' };
    }

    const cost = kind === 'plank' ? LINK_COSTS.block_plank : LINK_COSTS.block_barricade;
    const pool = this.isAtMotherTree(p) ? this.state.sharedStash : undefined;
    if (!deductResources(p.inventory, cost, pool)) {
      return { ok: false, message: `Need ${formatCost(cost)}.` };
    }

    this.state.placedBlocks.push({
      id: `blk_${this.blockCounter++}`,
      gx,
      gy,
      gz,
      x: sx,
      y: sy,
      z: sz,
      kind,
      builtBy: p.name,
    });

    const label = kind === 'plank' ? 'Wood Platform Block' : 'Canopy Barricade';
    this.emitEvent('build', `${p.name} placed a ${label}.`, {
      playerId: p.id,
      x: sx,
      y: sy,
      z: sz,
    });
    return { ok: true, message: `Placed ${label}!` };
  }

  public breakBlock(playerId: string, blockId: string): { ok: boolean; message: string } {
    const p = this.state.players[playerId];
    if (!p || !this.state.placedBlocks) return { ok: false, message: 'Block not found.' };
    const idx = this.state.placedBlocks.findIndex((b) => b.id === blockId);
    if (idx < 0) return { ok: false, message: 'Block not found.' };
    const blk = this.state.placedBlocks[idx];
    if (Math.hypot(blk.x - p.x, blk.y - p.y) > BLOCK_PLACE_RANGE) {
      return { ok: false, message: 'Too far away to break that block.' };
    }

    this.state.placedBlocks.splice(idx, 1);
    addResource(p.inventory, 'wood', 1);
    if (blk.kind === 'barricade') addResource(p.inventory, 'vines', 1);
    this.emitEvent('gather', `${p.name} reclaimed a ${blk.kind === 'plank' ? 'Wood Block' : 'Barricade'}.`, {
      playerId: p.id,
      x: blk.x,
      y: blk.y,
      z: blk.z,
    });
    return { ok: true, message: 'Reclaimed block!' };
  }

  public buildLaunchPerch(playerId: string, platformId: string): { ok: boolean; message: string } {
    const p = this.state.players[playerId];
    if (!p) return { ok: false, message: 'Player not found.' };
    const plat = this.state.platforms.find((pl) => pl.id === platformId);
    if (!plat) return { ok: false, message: 'Invalid platform.' };
    if (plat.hasLaunchPerch) return { ok: false, message: 'Launch Perch already built here.' };
    if (p.currentPlatformId !== plat.id) {
      return { ok: false, message: 'Stand on the tree to build a Launch Perch.' };
    }

    const pool = this.isAtMotherTree(p) ? this.state.sharedStash : undefined;
    if (!deductResources(p.inventory, LINK_COSTS.launch_perch, pool)) {
      return { ok: false, message: `Need ${formatCost(LINK_COSTS.launch_perch)}.` };
    }

    plat.hasLaunchPerch = true;
    this.emitEvent('build', `${p.name} constructed a Glider Launch Perch (+4.5m boost)!`, {
      playerId: p.id,
      x: plat.x,
      y: plat.y,
      z: plat.z,
    });
    return { ok: true, message: 'Launch Perch constructed!' };
  }

  public buildStation(
    playerId: string,
    padId: string,
    stationKind: Exclude<StationKind, 'stash_chest'>,
  ): { ok: boolean; message: string } {
    const p = this.state.players[playerId];
    if (!p) return { ok: false, message: 'Player not found.' };
    if (!this.isAtMotherTree(p)) {
      return { ok: false, message: 'Return to the Mother Tree to build base stations.' };
    }

    const pad = this.state.stations.find((s) => s.id === padId);
    if (!pad) return { ok: false, message: 'Build pad not found.' };
    if (pad.builtKind !== null) return { ok: false, message: 'Station pad already occupied.' };
    if (this.hasStation(stationKind)) {
      return { ok: false, message: `${STATION_RECIPES[stationKind].name} is already built.` };
    }

    const recipe = STATION_RECIPES[stationKind];
    if (!deductResources(p.inventory, recipe.cost, this.state.sharedStash)) {
      return { ok: false, message: `Need ${formatCost(recipe.cost)}.` };
    }

    pad.builtKind = stationKind;
    pad.builtBy = p.name;
    this.emitEvent('build', `${p.name} built ${recipe.name} on the Mother Tree!`, {
      playerId: p.id,
      x: pad.x,
      y: pad.y,
      z: pad.z,
    });
    return { ok: true, message: `${recipe.name} built!` };
  }

  public craftItem(playerId: string, recipeId: CraftRecipeId): { ok: boolean; message: string } {
    const p = this.state.players[playerId];
    if (!p) return { ok: false, message: 'Player not found.' };

    const recipe = CRAFT_RECIPES.find((r) => r.id === recipeId);
    if (!recipe) return { ok: false, message: 'Unknown recipe.' };

    if (recipe.requiresStation) {
      if (!this.hasStation(recipe.requiresStation)) {
        const stationName =
          recipe.requiresStation === 'stash_chest'
            ? 'Stash Chest'
            : STATION_RECIPES[recipe.requiresStation].name;
        return { ok: false, message: `Requires ${stationName} on the Mother Tree.` };
      }
      if (!this.isAtMotherTree(p)) {
        return { ok: false, message: 'Craft station items while standing on the Mother Tree.' };
      }
    }

    if (recipeId === 'glider_t1' && p.gliderTier >= 1) {
      return { ok: false, message: 'You already have a Hang Glider equipped.' };
    }
    if (recipeId === 'glider_t2') {
      if (p.gliderTier >= 2) return { ok: false, message: 'Already equipped with Reinforced Wing.' };
      if (p.gliderTier < 1) return { ok: false, message: 'Craft the Basic Hang Glider first.' };
    }
    if (recipeId === 'safety_grapple' && p.hasSafetyGrapple) {
      return { ok: false, message: 'Safety Grapple already armed.' };
    }
    if (recipeId === 'branch_spear' && p.hasBranchSpear) {
      return { ok: false, message: 'Branch Spear already crafted.' };
    }

    const pool = this.isAtMotherTree(p) ? this.state.sharedStash : undefined;
    if (!deductResources(p.inventory, recipe.cost, pool)) {
      return { ok: false, message: `Need ${formatCost(recipe.cost)}.` };
    }

    switch (recipeId) {
      case 'glider_t1':
        p.gliderTier = 1;
        break;
      case 'glider_t2':
        p.gliderTier = 2;
        break;
      case 'safety_grapple':
        p.hasSafetyGrapple = true;
        break;
      case 'branch_spear':
        p.hasBranchSpear = true;
        break;
      case 'noise_decoy':
        p.decoys += 2;
        break;
      case 'cooked_meal':
        addResource(p.inventory, 'canned_food', 1);
        break;
      case 'clean_water':
        addResource(p.inventory, 'water', 2);
        break;
      case 'field_medkit':
        addResource(p.inventory, 'medkit', 1);
        break;
    }

    this.emitEvent('craft', `${p.name} crafted ${recipe.name}!`, {
      playerId: p.id,
      x: p.x,
      y: p.y,
      z: p.z,
    });
    return { ok: true, message: `Crafted ${recipe.name}!` };
  }

  public consumeItem(playerId: string, resourceId: ResourceId): { ok: boolean; message: string } {
    const p = this.state.players[playerId];
    if (!p) return { ok: false, message: 'Player not found.' };
    if (!hasResources(p.inventory, { [resourceId]: 1 })) {
      return { ok: false, message: 'None in backpack.' };
    }

    if (resourceId === 'berries') {
      deductResources(p.inventory, { berries: 1 });
      p.hunger = Math.min(100, p.hunger + 18);
      p.thirst = Math.min(100, p.thirst + 6);
      return { ok: true, message: 'Ate canopy berries (+18 Hunger).' };
    }
    if (resourceId === 'canned_food') {
      deductResources(p.inventory, { canned_food: 1 });
      p.hunger = Math.min(100, p.hunger + 48);
      p.health = Math.min(p.maxHealth, p.health + 12);
      return { ok: true, message: 'Ate hearty rations (+48 Hunger, +12 HP).' };
    }
    if (resourceId === 'water') {
      deductResources(p.inventory, { water: 1 });
      p.thirst = Math.min(100, p.thirst + 48);
      p.stamina = Math.min(p.maxStamina, p.stamina + 25);
      return { ok: true, message: 'Drank clean water (+48 Thirst, +25 Stamina).' };
    }
    if (resourceId === 'medkit') {
      deductResources(p.inventory, { medkit: 1 });
      p.health = Math.min(p.maxHealth, p.health + 55);
      return { ok: true, message: 'Applied Field Medkit (+55 HP).' };
    }

    return { ok: false, message: 'Item is not consumable.' };
  }

  public transferStash(
    playerId: string,
    resourceId: ResourceId,
    direction: 'deposit' | 'withdraw',
    amount: number,
  ): { ok: boolean; message: string } {
    const p = this.state.players[playerId];
    if (!p) return { ok: false, message: 'Player not found.' };
    if (!this.isAtMotherTree(p)) {
      return { ok: false, message: 'Return to the Mother Tree to access the Shared Stash.' };
    }

    const qty = Math.max(1, Math.floor(amount));
    if (direction === 'deposit') {
      const avail = p.inventory[resourceId] ?? 0;
      const move = Math.min(avail, qty);
      if (move <= 0) return { ok: false, message: 'None to deposit.' };
      deductResources(p.inventory, { [resourceId]: move });
      addResource(this.state.sharedStash, resourceId, move);
      return { ok: true, message: `Stored ${move} ${resourceId} in Mother Tree stash.` };
    } else {
      const avail = this.state.sharedStash[resourceId] ?? 0;
      const move = Math.min(avail, qty);
      if (move <= 0) return { ok: false, message: 'None available in stash.' };
      deductResources(this.state.sharedStash, { [resourceId]: move });
      addResource(p.inventory, resourceId, move);
      return { ok: true, message: `Took ${move} ${resourceId} from Mother Tree stash.` };
    }
  }

  public meleeShove(playerId: string): { ok: boolean; hits: number } {
    const p = this.state.players[playerId];
    if (!p || p.mode !== 'walking' || p.meleeCooldown > 0) return { ok: false, hits: 0 };

    p.meleeCooldown = MELEE_COOLDOWN;
    p.stamina = Math.max(0, p.stamina - 10);
    const dmg = p.hasBranchSpear ? 28 : 12;
    const knock = p.hasBranchSpear ? 46 : 28;
    let hits = 0;

    for (const z of this.state.zombies) {
      if (z.kind !== 'branch_crawler' || z.hp <= 0) continue;
      if (Math.abs(z.z - p.z) > 4.5) continue;
      const d = Math.hypot(z.x - p.x, z.y - p.y);
      if (d <= MELEE_RANGE) {
        z.hp -= dmg;
        z.stunTimer = p.hasBranchSpear ? 1.1 : 0.7;
        const pushAngle = Math.atan2(z.y - p.y, z.x - p.x);
        z.x += Math.cos(pushAngle) * knock;
        z.y += Math.sin(pushAngle) * knock;
        hits++;
      }
    }

    if (hits > 0) {
      this.emitEvent('info', `${p.name} fended off a Branch Crawler!`, {
        playerId: p.id,
        x: p.x,
        y: p.y,
        z: p.z,
      });
    }
    return { ok: true, hits };
  }

  public throwDecoy(playerId: string): { ok: boolean; message: string } {
    const p = this.state.players[playerId];
    if (!p || p.decoys <= 0) {
      return { ok: false, message: 'No Noise Decoys left — craft more at the Workbench.' };
    }
    p.decoys -= 1;
    const tx = p.x + Math.cos(p.facing) * 44;
    const ty = p.y + Math.sin(p.facing) * 44;
    this.state.decoys.push({
      id: `decoy_${this.decoyCounter++}`,
      x: tx,
      y: ty,
      z: p.z,
      ttl: 9.0,
      noiseRadius: 175,
    });
    this.emitEvent('info', `${p.name} tossed a Noise Decoy!`, {
      playerId: p.id,
      x: tx,
      y: ty,
      z: p.z,
    });
    return { ok: true, message: 'Decoy thrown!' };
  }

  public sendPing(playerId: string, kind: PingKind): void {
    const p = this.state.players[playerId];
    if (!p) return;
    const labelMap: Record<PingKind, string> = {
      loot: 'Loot & Salvage Here!',
      help: 'Need Backup!',
      gather_home: 'Regroup at Mother Tree!',
    };
    this.state.pings.push({
      id: `ping_${this.pingCounter++}`,
      playerId: p.id,
      playerName: p.name,
      color: p.color,
      kind,
      x: p.x,
      y: p.y,
      z: p.z,
      ttl: 10,
    });
    this.emitEvent('ping', `${p.name}: ${labelMap[kind]}`, {
      playerId: p.id,
      x: p.x,
      y: p.y,
      z: p.z,
    });
  }

  private handleFloorCrash(player: PlayerState): void {
    // Safety Grapple auto-rescue!
    if (player.hasSafetyGrapple) {
      player.hasSafetyGrapple = false;
      const safe =
        this.state.platforms.find((pl) => pl.id === player.lastSafePlatformId) ??
        this.state.platforms[0];
      player.x = safe.x;
      player.y = safe.y;
      player.z = safe.z;
      player.vx = 0;
      player.vy = 0;
      player.vz = 0;
      player.mode = 'walking';
      player.currentPlatformId = safe.id;
      player.health = Math.max(15, player.health - 15);
      player.hurtTimer = 0.7;
      this.emitEvent('rescue', `${player.name}'s Safety Grapple yanked them out of the horde!`, {
        playerId: player.id,
        x: safe.x,
        y: safe.y,
        z: safe.z,
      });
      return;
    }

    // Drop half of gathered non-food resources onto the nearest safe branch as a recoverable pack
    const dropped: Inventory = {};
    let droppedAny = false;
    for (const [k, v] of Object.entries(player.inventory) as [ResourceId, number][]) {
      const dropAmt = Math.floor((v ?? 0) / 2);
      if (dropAmt > 0) {
        dropped[k] = dropAmt;
        deductResources(player.inventory, { [k]: dropAmt });
        droppedAny = true;
      }
    }

    if (droppedAny) {
      let nearest = this.state.platforms[0];
      let bestD = Infinity;
      for (const plat of this.state.platforms) {
        const d = Math.hypot(plat.x - player.x, plat.y - player.y);
        if (d < bestD) {
          bestD = d;
          nearest = plat;
        }
      }
      this.state.droppedPacks.push({
        id: `pack_${this.packCounter++}`,
        ownerId: player.id,
        ownerName: player.name,
        platformId: nearest.id,
        x: nearest.x + 14,
        y: nearest.y - 10,
        z: nearest.z,
        items: dropped,
      });
    }

    // Emergency retreat back to Mother Tree Main Deck
    const main = this.state.platforms.find((pl) => pl.id === 'mother_main')!;
    player.x = main.x;
    player.y = main.y;
    player.z = main.z;
    player.vx = 0;
    player.vy = 0;
    player.vz = 0;
    player.mode = 'walking';
    player.activeLinkId = undefined;
    player.linkProgress = undefined;
    player.currentPlatformId = main.id;
    player.lastSafePlatformId = main.id;
    player.health = 35;
    player.stamina = 60;
    player.hurtTimer = 1.0;

    this.emitEvent(
      'danger',
      `${player.name} fell to the zombie floor and scrambled back to the Mother Tree!`,
      { playerId: player.id, x: main.x, y: main.y, z: main.z },
    );
  }

  public step(dt: number): void {
    const safeDt = Math.min(0.1, Math.max(0.001, dt));
    this.state.tick += 1;
    this.state.elapsedSeconds += safeDt;

    // 1. Day/Dusk/Mist cycle & slowly shifting canopy winds
    const prevTod = this.state.timeOfDay;
    this.state.timeOfDay = (this.state.timeOfDay + safeDt / DAY_DURATION_SECONDS) % 1;
    if (this.state.timeOfDay < prevTod) {
      this.state.dayCount += 1;
      this.emitEvent('info', `Dawn of Day ${this.state.dayCount} breaks over the canopy.`);
    }
    this.state.windAngle =
      (this.state.windAngle + Math.sin(this.state.elapsedSeconds * 0.045) * 0.05 * safeDt) %
      (Math.PI * 2);
    this.state.windSpeed = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(this.state.elapsedSeconds * 0.08));

    // 2. Passive stations (Rain Catcher fills Shared Stash with water; Campfire warms Mother Tree)
    for (const pad of this.state.stations) {
      if (pad.builtKind === 'rain_catcher') {
        pad.passiveTimer += safeDt;
        if (pad.passiveTimer >= 35) {
          pad.passiveTimer = 0;
          if ((this.state.sharedStash.water ?? 0) < 12) {
            addResource(this.state.sharedStash, 'water', 1);
          }
        }
      }
    }

    // 3. Resource node regeneration
    for (const node of this.state.nodes) {
      if (node.amount < node.maxAmount) {
        node.regenTimer -= safeDt;
        if (node.regenTimer <= 0) {
          node.amount = Math.min(node.maxAmount, node.amount + 1);
          node.regenTimer = 65;
        }
      }
    }

    // 4. Thermal animation phase & ping decay
    for (const th of this.state.thermals) {
      th.phase = (th.phase + safeDt * 1.4) % (Math.PI * 2);
    }
    for (let i = this.state.pings.length - 1; i >= 0; i--) {
      this.state.pings[i].ttl -= safeDt;
      if (this.state.pings[i].ttl <= 0) this.state.pings.splice(i, 1);
    }

    // 5. Step all players
    for (const player of Object.values(this.state.players)) {
      const input = this.inputs.get(player.id) ?? DEFAULT_INPUT;

      if (player.gatherCooldown > 0) player.gatherCooldown = Math.max(0, player.gatherCooldown - safeDt);
      if (player.meleeCooldown > 0) player.meleeCooldown = Math.max(0, player.meleeCooldown - safeDt);
      if (player.hurtTimer > 0) player.hurtTimer = Math.max(0, player.hurtTimer - safeDt);

      // Edge-triggered button actions when sent via continuous input state
      const wasJump = this.prevJumpGlide.get(player.id) ?? false;
      if (input.jumpGlide && !wasJump && player.mode === 'walking' && player.gliderTier > 0) {
        // Also allow launching directly if already pressing jump while walking at edge or anywhere
      }
      this.prevJumpGlide.set(player.id, input.jumpGlide);

      const wasInteract = this.prevInteract.get(player.id) ?? false;
      if (input.interact && !wasInteract) {
        this.triggerInteract(player.id);
      }
      this.prevInteract.set(player.id, input.interact);

      stepPlayerMovement(this.state, player, input, safeDt, (p) => this.handleFloorCrash(p));

      // Gentle survival vitals decay (restores HP slowly near Mother Tree Campfire!)
      player.hunger = Math.max(0, player.hunger - HUNGER_DECAY_PER_SEC * safeDt);
      player.thirst = Math.max(0, player.thirst - THIRST_DECAY_PER_SEC * safeDt);

      if (player.hunger <= 0 || player.thirst <= 0) {
        player.health = Math.max(1, player.health - 1.4 * safeDt);
      } else if (this.isAtMotherTree(player) && this.hasStation('campfire') && player.hunger > 35 && player.thirst > 35) {
        player.health = Math.min(player.maxHealth, player.health + 2.8 * safeDt);
      }
    }

    // 6. Step zombies (floor horde + lower-canopy branch crawlers)
    stepZombies(this.state, safeDt, (player, _zombie, damage) => {
      player.health = Math.max(0, player.health - damage);
      player.hurtTimer = 0.65;
      this.emitEvent('danger', `Branch Crawler slashed ${player.name} (-${damage} HP)!`, {
        playerId: player.id,
        x: player.x,
        y: player.y,
        z: player.z,
      });
      if (player.health <= 0) {
        this.handleFloorCrash(player);
      }
    });
  }
}
