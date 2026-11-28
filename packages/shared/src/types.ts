export type ResourceId =
  | 'wood'
  | 'vines'
  | 'resin'
  | 'tarp'
  | 'scrap'
  | 'cable'
  | 'berries'
  | 'canned_food'
  | 'water'
  | 'medkit';

export type Inventory = Partial<Record<ResourceId, number>>;

export type TreeTier = 'mother' | 'high' | 'mid' | 'low_ruin';

export type StationKind =
  | 'stash_chest'
  | 'campfire'
  | 'rain_catcher'
  | 'workbench'
  | 'glider_loft'
  | 'lookout_beacon';

export interface CanopyPlatform {
  id: string;
  treeId: string;
  label?: string;
  x: number;
  y: number;
  z: number; // Elevation above forest floor in meters
  radius: number;
  tier: TreeTier;
  hasLaunchPerch: boolean;
  stairsTo: string[]; // Platform IDs directly reachable via trunk stairs/lift
}

export interface TreeEntity {
  id: string;
  x: number;
  y: number;
  trunkRadius: number;
  topZ: number;
  tier: TreeTier;
  foliageSeed: number;
  foliageHue: number;
  ruinProps?: 'overpass' | 'radio_tower' | 'billboard' | 'treehouse';
  platformIds: string[];
}

export type ResourceNodeKind =
  | 'timber'
  | 'vines'
  | 'resin_knot'
  | 'berry_bush'
  | 'rain_pocket'
  | 'salvage_crate'
  | 'tarp_awning'
  | 'cable_spool';

export interface ResourceNode {
  id: string;
  platformId: string;
  kind: ResourceNodeKind;
  x: number;
  y: number;
  z: number;
  resource: ResourceId;
  secondaryResource?: ResourceId;
  secondaryChance?: number;
  amount: number;
  maxAmount: number;
  regenTimer: number;
  noiseOnGather: number;
}

export type BlockKind = 'plank' | 'barricade';

export interface PlacedBlock {
  id: string;
  gx: number;
  gy: number;
  gz: number;
  x: number;
  y: number;
  z: number; // Base elevation in meters; walkable top sits at z + BLOCK_GRID_Z
  kind: BlockKind;
  builtBy: string;
}

export interface LinkStructure {
  id: string;
  kind: 'bridge' | 'zipline';
  isSteel?: boolean;
  fromPlatformId: string;
  toPlatformId: string;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  builtBy: string;
}

export interface StationPad {
  id: string;
  platformId: string;
  x: number;
  y: number;
  z: number;
  builtKind: StationKind | null;
  builtBy?: string;
  passiveTimer: number;
}

export interface ThermalZone {
  id: string;
  x: number;
  y: number;
  radius: number;
  maxZ: number;
  strength: number;
  phase: number;
}

export type ZombieKind = 'floor_walker' | 'branch_crawler';
export type ZombieAIState = 'idle' | 'wander' | 'alert' | 'chase' | 'stunned';

export interface ZombieEntity {
  id: string;
  kind: ZombieKind;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  facing: number;
  platformId?: string;
  state: ZombieAIState;
  alertLevel: number; // 0..1
  hp: number;
  maxHp: number;
  attackCooldown: number;
  stunTimer: number;
  targetPlayerId?: string;
  wanderAngle: number;
  wanderTimer: number;
}

export interface NoiseDecoy {
  id: string;
  x: number;
  y: number;
  z: number;
  ttl: number;
  noiseRadius: number;
}

export interface DroppedPack {
  id: string;
  ownerId: string;
  ownerName: string;
  platformId: string;
  x: number;
  y: number;
  z: number;
  items: Inventory;
}

export type PingKind = 'loot' | 'help' | 'gather_home';

export interface PingMarker {
  id: string;
  playerId: string;
  playerName: string;
  color: string;
  kind: PingKind;
  x: number;
  y: number;
  z: number;
  ttl: number;
}

export interface WorldEvent {
  seq: number;
  type: 'info' | 'gather' | 'build' | 'craft' | 'danger' | 'rescue' | 'ping';
  text: string;
  playerId?: string;
  x?: number;
  y?: number;
  z?: number;
}

export type PlayerMode = 'walking' | 'ziplining' | 'gliding' | 'falling';

export interface PlayerInput {
  moveX: number; // -1..1
  moveY: number; // -1..1
  sprint: boolean;
  crouch: boolean;
  jumpGlide: boolean;
  interact: boolean;
  lookYaw?: number; // Optional first-person look yaw in radians
  seq?: number;
}

export interface PlayerState {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  facing: number;
  bankAngle: number;
  mode: PlayerMode;
  crouching: boolean;
  sprinting: boolean;
  noiseRadius: number;
  health: number;
  maxHealth: number;
  stamina: number;
  maxStamina: number;
  hunger: number; // 0..100
  thirst: number; // 0..100
  gliderTier: 0 | 1 | 2;
  hasSafetyGrapple: boolean;
  hasBranchSpear: boolean;
  decoys: number;
  inventory: Inventory;
  activeLinkId?: string;
  linkProgress?: number;
  currentPlatformId?: string;
  gatherCooldown: number;
  meleeCooldown: number;
  hurtTimer: number;
  lastSafePlatformId: string;
}

export interface WorldState {
  seed: string;
  tick: number;
  elapsedSeconds: number;
  timeOfDay: number; // 0..1 (0.25 = morning, 0.5 = noon, 0.78 = dusk, 0.92 = misty night)
  dayCount: number;
  windAngle: number;
  windSpeed: number; // 0..1 normalized wind strength
  trees: TreeEntity[];
  platforms: CanopyPlatform[];
  nodes: ResourceNode[];
  links: LinkStructure[];
  placedBlocks: PlacedBlock[];
  stations: StationPad[];
  thermals: ThermalZone[];
  zombies: ZombieEntity[];
  decoys: NoiseDecoy[];
  droppedPacks: DroppedPack[];
  pings: PingMarker[];
  sharedStash: Inventory;
  players: Record<string, PlayerState>;
  events: WorldEvent[];
  nextEventSeq: number;
}

export type BuildValidationResult =
  | { ok: true; cost: Inventory; isSteel?: boolean; distance: number; heightDiff: number }
  | { ok: false; reason: string; distance: number; heightDiff: number };
