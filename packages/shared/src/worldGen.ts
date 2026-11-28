import {
  MOTHER_CROWN_RADIUS,
  MOTHER_CROWN_Z,
  MOTHER_LOWER_RADIUS,
  MOTHER_LOWER_Z,
  MOTHER_MAIN_RADIUS,
  MOTHER_MAIN_Z,
  WORLD_RADIUS,
} from './constants.js';
import type {
  CanopyPlatform,
  LinkStructure,
  ResourceNode,
  StationPad,
  ThermalZone,
  TreeEntity,
  TreeTier,
  WorldState,
  ZombieEntity,
} from './types.js';

function hashSeed(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function createRng(seed: string): () => number {
  let a = hashSeed(seed) || 1337;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function dist2D(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

export function generateWorld(seed: string): WorldState {
  const rng = createRng(seed);
  const trees: TreeEntity[] = [];
  const platforms: CanopyPlatform[] = [];
  const nodes: ResourceNode[] = [];
  const links: LinkStructure[] = [];
  const stations: StationPad[] = [];
  const thermals: ThermalZone[] = [];
  const zombies: ZombieEntity[] = [];

  // 1. THE MOTHER TREE (Home Base) — colossal terraced ancient redwood at (0, 0)
  const motherTreeId = 'tree_mother';
  const motherMain: CanopyPlatform = {
    id: 'mother_main',
    treeId: motherTreeId,
    label: 'Mother Tree · Main Deck',
    x: 0,
    y: 0,
    z: MOTHER_MAIN_Z,
    radius: MOTHER_MAIN_RADIUS,
    tier: 'mother',
    hasLaunchPerch: false,
    stairsTo: ['mother_lower_se', 'mother_lower_w', 'mother_crown'],
  };
  const motherLowerSE: CanopyPlatform = {
    id: 'mother_lower_se',
    treeId: motherTreeId,
    label: 'Mother Tree · East Dock',
    x: 134,
    y: 82,
    z: MOTHER_LOWER_Z,
    radius: MOTHER_LOWER_RADIUS,
    tier: 'mother',
    hasLaunchPerch: false,
    stairsTo: ['mother_main'],
  };
  const motherLowerW: CanopyPlatform = {
    id: 'mother_lower_w',
    treeId: motherTreeId,
    label: 'Mother Tree · West Dock',
    x: -136,
    y: 58,
    z: MOTHER_LOWER_Z,
    radius: MOTHER_LOWER_RADIUS - 4,
    tier: 'mother',
    hasLaunchPerch: false,
    stairsTo: ['mother_main'],
  };
  const motherCrown: CanopyPlatform = {
    id: 'mother_crown',
    treeId: motherTreeId,
    label: 'Mother Tree · Launch Crown',
    x: 0,
    y: -124,
    z: MOTHER_CROWN_Z,
    radius: MOTHER_CROWN_RADIUS,
    tier: 'mother',
    hasLaunchPerch: true,
    stairsTo: ['mother_main'],
  };

  trees.push({
    id: motherTreeId,
    x: 0,
    y: 0,
    trunkRadius: 56,
    topZ: MOTHER_CROWN_Z,
    tier: 'mother',
    foliageSeed: 42,
    foliageHue: 136,
    platformIds: [motherMain.id, motherLowerSE.id, motherLowerW.id, motherCrown.id],
  });
  platforms.push(motherMain, motherLowerSE, motherLowerW, motherCrown);

  // Mother Tree base station pads (Stash is pre-built!)
  stations.push(
    {
      id: 'pad_stash',
      platformId: 'mother_main',
      x: -44,
      y: -34,
      z: MOTHER_MAIN_Z,
      builtKind: 'stash_chest',
      builtBy: 'system',
      passiveTimer: 0,
    },
    {
      id: 'pad_campfire',
      platformId: 'mother_main',
      x: 42,
      y: -30,
      z: MOTHER_MAIN_Z,
      builtKind: 'campfire',
      builtBy: 'system',
      passiveTimer: 0,
    },
    {
      id: 'pad_workbench',
      platformId: 'mother_main',
      x: -48,
      y: 38,
      z: MOTHER_MAIN_Z,
      builtKind: null,
      passiveTimer: 0,
    },
    {
      id: 'pad_rain',
      platformId: 'mother_main',
      x: 48,
      y: 36,
      z: MOTHER_MAIN_Z,
      builtKind: null,
      passiveTimer: 0,
    },
    {
      id: 'pad_glider_loft',
      platformId: 'mother_crown',
      x: 0,
      y: -146,
      z: MOTHER_CROWN_Z,
      builtKind: null,
      passiveTimer: 0,
    },
    {
      id: 'pad_beacon',
      platformId: 'mother_crown',
      x: 34,
      y: -116,
      z: MOTHER_CROWN_Z,
      builtKind: null,
      passiveTimer: 0,
    },
  );

  // 2. GUARANTEED STARTER INNER TREES (ensures smooth first 2 minutes on every seed!)
  let nodeCounter = 1;
  let zombieCounter = 1;

  const addNode = (
    platform: CanopyPlatform,
    kind: ResourceNode['kind'],
    angle: number,
    distFrac: number,
  ) => {
    const r = Math.max(12, platform.radius * distFrac);
    const nx = platform.x + Math.cos(angle) * r;
    const ny = platform.y + Math.sin(angle) * r;
    const spec: Record<
      ResourceNode['kind'],
      {
        resource: ResourceNode['resource'];
        secondaryResource?: ResourceNode['resource'];
        secondaryChance?: number;
        maxAmount: number;
        noise: number;
      }
    > = {
      timber: { resource: 'wood', maxAmount: 4, noise: 118 },
      vines: { resource: 'vines', maxAmount: 4, noise: 64 },
      resin_knot: { resource: 'resin', secondaryResource: 'wood', secondaryChance: 0.4, maxAmount: 3, noise: 84 },
      berry_bush: { resource: 'berries', maxAmount: 4, noise: 38 },
      rain_pocket: { resource: 'water', maxAmount: 3, noise: 35 },
      salvage_crate: { resource: 'scrap', secondaryResource: 'canned_food', secondaryChance: 0.55, maxAmount: 3, noise: 115 },
      tarp_awning: { resource: 'tarp', secondaryResource: 'vines', secondaryChance: 0.45, maxAmount: 3, noise: 98 },
      cable_spool: { resource: 'cable', secondaryResource: 'scrap', secondaryChance: 0.6, maxAmount: 2, noise: 122 },
    };
    const cfg = spec[kind];
    nodes.push({
      id: `node_${nodeCounter++}`,
      platformId: platform.id,
      kind,
      x: nx,
      y: ny,
      z: platform.z,
      resource: cfg.resource,
      secondaryResource: cfg.secondaryResource,
      secondaryChance: cfg.secondaryChance,
      amount: cfg.maxAmount,
      maxAmount: cfg.maxAmount,
      regenTimer: 0,
      noiseOnGather: cfg.noise,
    });
  };

  const addTree = (
    id: string,
    x: number,
    y: number,
    z: number,
    radius: number,
    tier: Exclude<TreeTier, 'mother'>,
    label?: string,
    ruinProps?: TreeEntity['ruinProps'],
  ): CanopyPlatform => {
    const platId = `plat_${id}`;
    const platform: CanopyPlatform = {
      id: platId,
      treeId: id,
      label,
      x,
      y,
      z,
      radius,
      tier,
      hasLaunchPerch: false,
      stairsTo: [],
    };
    const hue =
      tier === 'high'
        ? 142 + Math.floor(rng() * 14)
        : tier === 'mid'
          ? 112 + Math.floor(rng() * 24)
          : 78 + Math.floor(rng() * 26);

    trees.push({
      id,
      x,
      y,
      trunkRadius: Math.max(13, Math.round(radius * 0.28)),
      topZ: z,
      tier,
      foliageSeed: Math.floor(rng() * 10000),
      foliageHue: hue,
      ruinProps,
      platformIds: [platId],
    });
    platforms.push(platform);
    return platform;
  };

  // Starter East Pine (connected by weathered starter bridge to East Dock)
  const starterEast = addTree('starter_east', 318, 152, 18, 56, 'mid', 'Cedar Outpost');
  addNode(starterEast, 'timber', 0.4, 0.48);
  addNode(starterEast, 'vines', 2.4, 0.5);
  addNode(starterEast, 'berry_bush', -1.2, 0.45);

  // Starter West Fir (bridgeable from West Dock)
  const starterWest = addTree('starter_west', -326, 118, 19, 54, 'mid', 'Mossy Fir');
  addNode(starterWest, 'timber', 1.1, 0.48);
  addNode(starterWest, 'vines', 3.4, 0.5);
  addNode(starterWest, 'resin_knot', -0.9, 0.45);

  // Starter North High Pine (great return-zipline relay & launch relay!)
  const starterNorth = addTree('starter_north', 155, -268, 24, 58, 'high', 'Sunlit Spruce');
  addNode(starterNorth, 'timber', 0.8, 0.48);
  addNode(starterNorth, 'resin_knot', 2.9, 0.48);
  addNode(starterNorth, 'rain_pocket', -1.4, 0.45);

  // Starter Low Ruin Tree (reachable via bridge chain or zipline from Mother Tree — holds early Tarp & Scrap!)
  const starterRuin = addTree(
    'starter_ruin',
    458,
    272,
    11,
    58,
    'low_ruin',
    'Tangled Awning Oak',
    'billboard',
  );
  addNode(starterRuin, 'tarp_awning', 0.5, 0.46);
  addNode(starterRuin, 'tarp_awning', 2.6, 0.5);
  addNode(starterRuin, 'salvage_crate', -1.3, 0.48);

  // Pre-built starter weathered Rope Bridge anchored cleanly at canopy rims (East Dock -> Cedar Outpost)
  const bridgeAngle = Math.atan2(starterEast.y - motherLowerSE.y, starterEast.x - motherLowerSE.x);
  links.push({
    id: 'link_starter_bridge',
    kind: 'bridge',
    fromPlatformId: motherLowerSE.id,
    toPlatformId: starterEast.id,
    ax: motherLowerSE.x + Math.cos(bridgeAngle) * Math.max(10, motherLowerSE.radius - 14),
    ay: motherLowerSE.y + Math.sin(bridgeAngle) * Math.max(10, motherLowerSE.radius - 14),
    az: motherLowerSE.z,
    bx: starterEast.x - Math.cos(bridgeAngle) * Math.max(10, starterEast.radius - 14),
    by: starterEast.y - Math.sin(bridgeAngle) * Math.max(10, starterEast.radius - 14),
    bz: starterEast.z,
    builtBy: 'system',
  });

  // Pre-built starter downhill Zipline anchored cleanly at canopy rims (Launch Crown -> Sunlit Spruce)
  const zipAngle = Math.atan2(starterNorth.y - motherCrown.y, starterNorth.x - motherCrown.x);
  links.push({
    id: 'link_starter_zipline',
    kind: 'zipline',
    fromPlatformId: motherCrown.id,
    toPlatformId: starterNorth.id,
    ax: motherCrown.x + Math.cos(zipAngle) * Math.max(10, motherCrown.radius - 14),
    ay: motherCrown.y + Math.sin(zipAngle) * Math.max(10, motherCrown.radius - 14),
    az: motherCrown.z,
    bx: starterNorth.x - Math.cos(zipAngle) * Math.max(10, starterNorth.radius - 14),
    by: starterNorth.y - Math.sin(zipAngle) * Math.max(10, starterNorth.radius - 14),
    bz: starterNorth.z,
    builtBy: 'system',
  });

  // 3. PROCEDURAL FOREST RINGS (~46 additional trees across mid & outer zones)
  const ruinNames: Array<{ name: string; prop: NonNullable<TreeEntity['ruinProps']> }> = [
    { name: 'Collapsed Overpass Elm', prop: 'overpass' },
    { name: 'Rusted Radio Tower Pine', prop: 'radio_tower' },
    { name: 'Shredded Billboard Oak', prop: 'billboard' },
    { name: 'Abandoned Watchpost', prop: 'treehouse' },
  ];

  const targetTotalTrees = 50;
  let attempts = 0;
  let ruinCount = 1;

  while (trees.length < targetTotalTrees && attempts < 1400) {
    attempts++;
    const ringRoll = rng();
    const minDist = ringRoll < 0.35 ? 360 : ringRoll < 0.72 ? 680 : 1080;
    const maxDist = ringRoll < 0.35 ? 720 : ringRoll < 0.72 ? 1140 : WORLD_RADIUS - 110;
    const dist = minDist + rng() * (maxDist - minDist);
    const angle = rng() * Math.PI * 2;
    const x = Math.round(Math.cos(angle) * dist);
    const y = Math.round(Math.sin(angle) * dist);

    // Choose tier biased so outer/mid rings have rich salvage ruins AND tall relay trees
    let tier: Exclude<TreeTier, 'mother'>;
    const tRoll = rng();
    if (dist < 620) {
      tier = tRoll < 0.32 ? 'high' : tRoll < 0.8 ? 'mid' : 'low_ruin';
    } else if (dist < 1100) {
      tier = tRoll < 0.28 ? 'high' : tRoll < 0.62 ? 'mid' : 'low_ruin';
    } else {
      tier = tRoll < 0.25 ? 'high' : tRoll < 0.52 ? 'mid' : 'low_ruin';
    }

    const radius =
      tier === 'high'
        ? 48 + Math.floor(rng() * 18)
        : tier === 'mid'
          ? 44 + Math.floor(rng() * 20)
          : 50 + Math.floor(rng() * 18);

    // Prevent overlapping existing platforms
    const minClearance = 82;
    let overlaps = false;
    for (const p of platforms) {
      if (dist2D(x, y, p.x, p.y) < radius + p.radius + minClearance) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;

    const z =
      tier === 'high'
        ? 21 + Math.floor(rng() * 5) // 21..25m
        : tier === 'mid'
          ? 14 + Math.floor(rng() * 6) // 14..19m
          : 7 + Math.floor(rng() * 5); // 7..11m

    let label: string | undefined;
    let ruinProp: TreeEntity['ruinProps'];
    if (tier === 'low_ruin') {
      const pick = ruinNames[ruinCount % ruinNames.length];
      label = pick.name;
      ruinProp = pick.prop;
      ruinCount++;
    }

    const plat = addTree(`tree_${trees.length}`, x, y, z, radius, tier, label, ruinProp);

    // Populate resources tailored to tree tier
    const baseA = rng() * Math.PI * 2;
    if (tier === 'high') {
      addNode(plat, 'timber', baseA, 0.48);
      addNode(plat, rng() < 0.55 ? 'resin_knot' : 'berry_bush', baseA + 2.2, 0.48);
      if (rng() < 0.6) addNode(plat, 'rain_pocket', baseA + 4.3, 0.45);
    } else if (tier === 'mid') {
      addNode(plat, 'timber', baseA, 0.48);
      addNode(plat, 'vines', baseA + 2.1, 0.5);
      addNode(plat, rng() < 0.5 ? 'berry_bush' : 'rain_pocket', baseA + 4.2, 0.46);
    } else {
      // Low Ruin — high value salvage!
      addNode(plat, 'tarp_awning', baseA, 0.46);
      addNode(plat, 'salvage_crate', baseA + 2.1, 0.48);
      addNode(plat, rng() < 0.65 ? 'cable_spool' : 'tarp_awning', baseA + 4.2, 0.48);
    }
  }

  // 4. THERMAL UPDRAFTS (sunlit rising air columns between canopies for hang gliding!)
  const thermalCount = 13;
  let tAttempts = 0;
  while (thermals.length < thermalCount && tAttempts < 300) {
    tAttempts++;
    const dist = 280 + rng() * (WORLD_RADIUS - 420);
    const angle = (thermals.length / thermalCount) * Math.PI * 2 + (rng() - 0.5) * 0.45;
    const tx = Math.round(Math.cos(angle) * dist);
    const ty = Math.round(Math.sin(angle) * dist);

    // Keep thermals mostly in open gaps between trees
    const tooCloseToThermal = thermals.some((th) => dist2D(tx, ty, th.x, th.y) < 310);
    if (tooCloseToThermal) continue;

    thermals.push({
      id: `thermal_${thermals.length + 1}`,
      x: tx,
      y: ty,
      radius: 78 + Math.floor(rng() * 28),
      maxZ: 34 + Math.floor(rng() * 6),
      strength: 0.9 + rng() * 0.3,
      phase: rng() * Math.PI * 2,
    });
  }

  // 5. ZOMBIES
  // 5a. Branch Crawlers patrolling Low-Ruin canopies (the signature lower-canopy danger!)
  for (const plat of platforms) {
    if (plat.tier !== 'low_ruin') continue;
    const count = plat.id === starterRuin.id ? 1 : rng() < 0.55 ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2;
      const r = plat.radius * 0.45;
      zombies.push({
        id: `z_branch_${zombieCounter++}`,
        kind: 'branch_crawler',
        x: plat.x + Math.cos(a) * r,
        y: plat.y + Math.sin(a) * r,
        z: plat.z,
        vx: 0,
        vy: 0,
        facing: rng() * Math.PI * 2,
        platformId: plat.id,
        state: 'wander',
        alertLevel: 0,
        hp: 45,
        maxHp: 45,
        attackCooldown: 0,
        stunTimer: 0,
        wanderAngle: rng() * Math.PI * 2,
        wanderTimer: 1 + rng() * 3,
      });
    }
  }

  // 5b. Forest-Floor Swarm (visual dread & lethal fall zone at z = 0)
  const floorSwarmCount = 68;
  for (let i = 0; i < floorSwarmCount; i++) {
    const dist = 120 + Math.sqrt(rng()) * (WORLD_RADIUS - 160);
    const angle = rng() * Math.PI * 2;
    zombies.push({
      id: `z_floor_${zombieCounter++}`,
      kind: 'floor_walker',
      x: Math.cos(angle) * dist,
      y: Math.sin(angle) * dist,
      z: 0,
      vx: 0,
      vy: 0,
      facing: rng() * Math.PI * 2,
      state: 'wander',
      alertLevel: 0,
      hp: 60,
      maxHp: 60,
      attackCooldown: 0,
      stunTimer: 0,
      wanderAngle: rng() * Math.PI * 2,
      wanderTimer: 1 + rng() * 4,
    });
  }

  return {
    seed,
    tick: 0,
    elapsedSeconds: 0,
    timeOfDay: 0.26, // Start in bright morning light
    dayCount: 1,
    windAngle: rng() * Math.PI * 2,
    windSpeed: 0.35,
    trees,
    platforms,
    nodes,
    links,
    placedBlocks: [],
    stations,
    thermals,
    zombies,
    decoys: [],
    droppedPacks: [],
    pings: [],
    sharedStash: {
      wood: 6,
      vines: 4,
      berries: 3,
      water: 3,
    },
    players: {},
    events: [],
    nextEventSeq: 1,
  };
}
