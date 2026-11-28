import type { Inventory, ResourceId, StationKind } from './types.js';

export type CraftRecipeId =
  | 'glider_t1'
  | 'glider_t2'
  | 'safety_grapple'
  | 'branch_spear'
  | 'noise_decoy'
  | 'clean_water'
  | 'cooked_meal'
  | 'field_medkit';

export interface CraftRecipe {
  id: CraftRecipeId;
  name: string;
  description: string;
  cost: Inventory;
  requiresStation?: StationKind;
  category: 'gear' | 'consumable';
}

export interface StationRecipe {
  kind: Exclude<StationKind, 'stash_chest'>;
  name: string;
  description: string;
  cost: Inventory;
}

export const LINK_COSTS = {
  bridge: { wood: 4, vines: 3 } as Inventory,
  zipline_vine: { wood: 3, vines: 4, resin: 1 } as Inventory,
  zipline_steel: { wood: 3, cable: 2, scrap: 2 } as Inventory,
  launch_perch: { wood: 5, vines: 3 } as Inventory,
  block_plank: { wood: 1 } as Inventory,
  block_barricade: { wood: 1, vines: 1 } as Inventory,
};

export const STATION_RECIPES: Record<Exclude<StationKind, 'stash_chest'>, StationRecipe> = {
  campfire: {
    kind: 'campfire',
    name: 'Campfire Kitchen',
    description: 'Cook canopy berries into hearty meals and purify water.',
    cost: { wood: 5, resin: 2 },
  },
  rain_catcher: {
    kind: 'rain_catcher',
    name: 'Rain Catcher',
    description: 'Passively collects Clean Water into the Mother Tree stash.',
    cost: { wood: 4, tarp: 1, vines: 2 },
  },
  workbench: {
    kind: 'workbench',
    name: 'Survivor Workbench',
    description: 'Unlocks Branch Spear, Safety Grapple, and Noise Decoys.',
    cost: { wood: 6, vines: 3 },
  },
  glider_loft: {
    kind: 'glider_loft',
    name: 'Glider Rigging Loft',
    description: 'Craft and upgrade Hang Gliders to soar across thermal updrafts.',
    cost: { wood: 8, vines: 4, scrap: 2 },
  },
  lookout_beacon: {
    kind: 'lookout_beacon',
    name: 'Lookout Beacon',
    description: 'Reveals all distant low-ruin salvage trees and thermals on radar.',
    cost: { wood: 8, scrap: 3, cable: 1 },
  },
};

export const CRAFT_RECIPES: CraftRecipe[] = [
  {
    id: 'glider_t1',
    name: 'Basic Hang Glider',
    description: 'Leap from high canopies and ride sunlit thermal updrafts over the horde.',
    cost: { wood: 5, vines: 4, tarp: 3 },
    requiresStation: 'glider_loft',
    category: 'gear',
  },
  {
    id: 'glider_t2',
    name: 'Reinforced Glide Wing',
    description: 'Longer glide ratio, faster cruise speed, and half the stamina drain.',
    cost: { wood: 4, tarp: 4, cable: 2, resin: 2 },
    requiresStation: 'glider_loft',
    category: 'gear',
  },
  {
    id: 'safety_grapple',
    name: 'Safety Grapple Hook',
    description: 'Auto-saves you once if you fall into the zombie-infested forest floor.',
    cost: { vines: 3, scrap: 2 },
    requiresStation: 'workbench',
    category: 'gear',
  },
  {
    id: 'branch_spear',
    name: 'Reinforced Branch Spear',
    description: 'Stronger shove & strike to fend off lower-canopy Branch Crawlers.',
    cost: { wood: 3, scrap: 1, vines: 1 },
    requiresStation: 'workbench',
    category: 'gear',
  },
  {
    id: 'noise_decoy',
    name: 'Clatter Noise Decoy (x2)',
    description: 'Toss onto a branch to lure Branch Crawlers away from salvage crates.',
    cost: { wood: 1, scrap: 1 },
    requiresStation: 'workbench',
    category: 'consumable',
  },
  {
    id: 'cooked_meal',
    name: 'Hearty Berry Stew',
    description: 'Converts raw berries into Canned-grade Rations (+45 Hunger, +12 HP).',
    cost: { berries: 3, wood: 1 },
    requiresStation: 'campfire',
    category: 'consumable',
  },
  {
    id: 'clean_water',
    name: 'Boiled Canopy Water (x2)',
    description: 'Purify resin-sealed water flasks (+45 Thirst each).',
    cost: { resin: 1, wood: 1 },
    requiresStation: 'campfire',
    category: 'consumable',
  },
  {
    id: 'field_medkit',
    name: 'Resin Field Medkit',
    description: 'Restores +55 Health and stops bleeding after crawler bites.',
    cost: { tarp: 1, resin: 2, berries: 2 },
    category: 'consumable',
  },
];

export function hasResources(
  inv: Inventory,
  cost: Inventory,
  extraPool?: Inventory,
): boolean {
  for (const [key, need] of Object.entries(cost) as [ResourceId, number][]) {
    if (!need || need <= 0) continue;
    const have = (inv[key] ?? 0) + (extraPool?.[key] ?? 0);
    if (have < need) return false;
  }
  return true;
}

export function deductResources(
  inv: Inventory,
  cost: Inventory,
  extraPool?: Inventory,
): boolean {
  if (!hasResources(inv, cost, extraPool)) return false;
  for (const [key, need] of Object.entries(cost) as [ResourceId, number][]) {
    if (!need || need <= 0) continue;
    let remaining = need;
    const fromInv = Math.min(inv[key] ?? 0, remaining);
    if (fromInv > 0) {
      inv[key] = (inv[key] ?? 0) - fromInv;
      if (inv[key] === 0) delete inv[key];
      remaining -= fromInv;
    }
    if (remaining > 0 && extraPool) {
      const fromPool = Math.min(extraPool[key] ?? 0, remaining);
      extraPool[key] = (extraPool[key] ?? 0) - fromPool;
      if (extraPool[key] === 0) delete extraPool[key];
    }
  }
  return true;
}

export function addResource(inv: Inventory, id: ResourceId, amount: number): void {
  if (amount <= 0) return;
  inv[id] = (inv[id] ?? 0) + amount;
}

export function formatCost(cost: Inventory): string {
  return (Object.entries(cost) as [ResourceId, number][])
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${k.replace('_', ' ')}`)
    .join(', ');
}
