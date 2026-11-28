import type { ResourceId } from './types.js';

export const SIM_TICK_RATE = 20;
export const SIM_DT = 1 / SIM_TICK_RATE;

export const WORLD_RADIUS = 1650;
export const FOREST_FLOOR_Z = 0;
export const FLOOR_DANGER_Z = 2.6;

// Mother Tree terraced multi-deck geometry
export const MOTHER_MAIN_Z = 26;
export const MOTHER_LOWER_Z = 16;
export const MOTHER_CROWN_Z = 36;

export const MOTHER_MAIN_RADIUS = 104;
export const MOTHER_LOWER_RADIUS = 72;
export const MOTHER_CROWN_RADIUS = 66;

// Buildable 3D Canopy Blocks (OtterCraft-style hotbar placement)
export const BLOCK_GRID_XZ = 24; // Horizontal world units per block
export const BLOCK_GRID_Z = 2.6; // Vertical meters per block (~22 3D units)
export const BLOCK_PLACE_RANGE = 230;

// Traversal limits
export const BRIDGE_MAX_GAP = 225; // Edge-to-edge gap
export const BRIDGE_MAX_HEIGHT_DIFF = 7.5; // Meters
export const BRIDGE_WALK_HALF_WIDTH = 22;

export const ZIPLINE_MIN_DROP = 3.0; // Start must be at least 3m higher than destination
export const ZIPLINE_VINE_MAX_GAP = 440;
export const ZIPLINE_STEEL_MAX_GAP = 760;
export const ZIPLINE_BASE_SPEED = 245;
export const ZIPLINE_SLOPE_BONUS = 14; // Extra units/sec per meter of drop

// Player movement
export const PLAYER_WALK_SPEED = 115;
export const PLAYER_SPRINT_SPEED = 172;
export const PLAYER_CROUCH_SPEED = 66;
export const PLAYER_RADIUS = 14;

export const NOISE_IDLE = 18;
export const NOISE_CROUCH = 28;
export const NOISE_WALK = 86;
export const NOISE_SPRINT = 165;
export const NOISE_GLIDE_LOW = 120;

// Hang Glider physics
export const GLIDER_CONFIG = {
  1: {
    name: 'Basic Hang Glider',
    cruiseSpeed: 162,
    turnRate: 2.35, // rad/s
    sinkRate: 2.45, // m/s
    thermalLift: 6.1, // m/s raw lift -> ~3.65 m/s net climb
    staminaDrain: 5.5, // per sec while gliding
    launchBoostZ: 3.0,
  },
  2: {
    name: 'Reinforced Glide Wing',
    cruiseSpeed: 196,
    turnRate: 2.75,
    sinkRate: 1.55,
    thermalLift: 7.2,
    staminaDrain: 3.0,
    launchBoostZ: 4.4,
  },
} as const;

export const LAUNCH_PERCH_BONUS_Z = 4.5;
export const WIND_GLIDE_DRIFT = 46; // Max wind push in units/sec
export const GRAVITY_FALL = 16.5; // m/s^2 when falling without glider

// Survival vitals
export const MAX_HEALTH = 100;
export const MAX_STAMINA = 100;
export const STAMINA_REGEN_WALK = 18;
export const STAMINA_REGEN_IDLE = 28;
export const STAMINA_SPRINT_COST = 16;
export const HUNGER_DECAY_PER_SEC = 0.24;
export const THIRST_DECAY_PER_SEC = 0.34;
export const DAY_DURATION_SECONDS = 300; // 5-minute full day/dusk cycle

// Combat & Zombies
export const MELEE_RANGE = 56;
export const MELEE_COOLDOWN = 0.65;
export const GATHER_RANGE = 58;
export const GATHER_COOLDOWN = 0.55;
export const STAIR_INTERACT_RANGE = 42;
export const ZIPLINE_INTERACT_RANGE = 52;

export const PLAYER_COLORS = [
  '#4ade80', // Emerald
  '#38bdf8', // Sky
  '#fbbf24', // Amber
  '#f472b6', // Rose
  '#a78bfa', // Violet
  '#fb923c', // Orange
  '#2dd4bf', // Teal
  '#e879f9', // Fuchsia
];

export const RESOURCE_META: Record<
  ResourceId,
  { label: string; short: string; color: string; consumable?: boolean }
> = {
  wood: { label: 'Timber', short: 'WD', color: '#c08457' },
  vines: { label: 'Vines & Rope', short: 'VN', color: '#65a30d' },
  resin: { label: 'Pine Resin', short: 'RS', color: '#f59e0b' },
  tarp: { label: 'Ripstop Tarp', short: 'TP', color: '#38bdf8' },
  scrap: { label: 'Metal Scrap', short: 'SC', color: '#94a3b8' },
  cable: { label: 'Steel Cable', short: 'CB', color: '#cbd5e1' },
  berries: { label: 'Canopy Berries', short: 'BR', color: '#e11d48', consumable: true },
  canned_food: { label: 'Canned Rations', short: 'FD', color: '#ea580c', consumable: true },
  water: { label: 'Clean Water', short: 'WT', color: '#0ea5e9', consumable: true },
  medkit: { label: 'Field Medkit', short: 'MD', color: '#22c55e', consumable: true },
};
