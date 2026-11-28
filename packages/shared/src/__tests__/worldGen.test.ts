import { describe, expect, it } from 'vitest';
import {
  MOTHER_CROWN_Z,
  MOTHER_LOWER_Z,
  MOTHER_MAIN_Z,
  generateWorld,
} from '../index.js';

describe('worldGen', () => {
  it('generates identical worlds for the same seed', () => {
    const a = generateWorld('SEED-CANOPY-42');
    const b = generateWorld('SEED-CANOPY-42');

    expect(a.trees.length).toBeGreaterThanOrEqual(30);
    expect(a.trees).toEqual(b.trees);
    expect(a.platforms).toEqual(b.platforms);
    expect(a.thermals).toEqual(b.thermals);
    expect(a.nodes).toEqual(b.nodes);
  });

  it('builds the Mother Tree as the tallest central multi-deck home base', () => {
    const world = generateWorld('HOME-BASE-TEST');
    const motherPlatforms = world.platforms.filter((p) => p.tier === 'mother');
    expect(motherPlatforms.length).toBe(4);

    const crown = motherPlatforms.find((p) => p.id === 'mother_crown')!;
    const main = motherPlatforms.find((p) => p.id === 'mother_main')!;
    const dock = motherPlatforms.find((p) => p.id === 'mother_lower_se')!;

    expect(crown.z).toBe(MOTHER_CROWN_Z);
    expect(main.z).toBe(MOTHER_MAIN_Z);
    expect(dock.z).toBe(MOTHER_LOWER_Z);

    // Every non-mother tree must be strictly shorter than the Mother Tree Crown
    const otherTrees = world.platforms.filter((p) => p.tier !== 'mother');
    expect(otherTrees.length).toBeGreaterThan(20);
    for (const p of otherTrees) {
      expect(p.z).toBeLessThan(crown.z);
    }
  });

  it('guarantees starter traversal links, low-ruin salvage tarp, and zombies', () => {
    const world = generateWorld('STARTER-CHECK');
    expect(world.links.some((l) => l.kind === 'bridge')).toBe(true);
    expect(world.links.some((l) => l.kind === 'zipline')).toBe(true);

    const tarpNodes = world.nodes.filter((n) => n.resource === 'tarp');
    const cableNodes = world.nodes.filter((n) => n.resource === 'cable');
    expect(tarpNodes.length).toBeGreaterThanOrEqual(4);
    expect(cableNodes.length).toBeGreaterThanOrEqual(2);

    const floorZombies = world.zombies.filter((z) => z.kind === 'floor_walker');
    const crawlers = world.zombies.filter((z) => z.kind === 'branch_crawler');
    expect(floorZombies.length).toBeGreaterThanOrEqual(50);
    expect(crawlers.length).toBeGreaterThanOrEqual(4);
  });
});
