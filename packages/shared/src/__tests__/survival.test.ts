import { describe, expect, it } from 'vitest';
import { GameSimulation, SIM_DT } from '../index.js';

describe('survival, crafting, and lower-canopy zombies', () => {
  it('builds Mother Tree Glider Loft and crafts Basic Hang Glider using backpack + shared stash', () => {
    const sim = new GameSimulation('CRAFT-TEST');
    const p = sim.addPlayer('p1', 'Maker');

    // Give player salvaged expedition materials
    p.inventory.wood = 12;
    p.inventory.vines = 10;
    p.inventory.scrap = 4;
    p.inventory.tarp = 4;

    // Cannot craft Hang Glider before Glider Loft is built
    const beforeLoft = sim.craftItem('p1', 'glider_t1');
    expect(beforeLoft.ok).toBe(false);

    // Build Glider Rigging Loft on an open Mother Tree pad
    const openPad = sim.state.stations.find((s) => s.builtKind === null)!;
    const built = sim.buildStation('p1', openPad.id, 'glider_loft');
    expect(built.ok).toBe(true);

    // Craft Hang Glider!
    const crafted = sim.craftItem('p1', 'glider_t1');
    expect(crafted.ok).toBe(true);
    expect(p.gliderTier).toBe(1);
  });

  it('reduces detection noise when stealth-crouching near lower-canopy Branch Crawlers', () => {
    const sim = new GameSimulation('STEALTH-TEST');
    const p = sim.addPlayer('p1', 'Sneak');
    const crawler = sim.state.zombies.find((z) => z.kind === 'branch_crawler')!;
    const ruinPlat = sim.state.platforms.find((pl) => pl.id === crawler.platformId)!;

    // Place player on same low-ruin tree at 55 units away while crouching
    p.x = ruinPlat.x - 25;
    p.y = ruinPlat.y;
    p.z = ruinPlat.z;
    p.currentPlatformId = ruinPlat.id;
    crawler.x = ruinPlat.x + 30;
    crawler.y = ruinPlat.y;
    crawler.state = 'wander';
    crawler.alertLevel = 0;

    sim.setInput('p1', {
      moveX: 0,
      moveY: 0.5,
      sprint: false,
      crouch: true,
      jumpGlide: false,
      interact: false,
    });
    sim.step(SIM_DT);
    expect(p.crouching).toBe(true);
    expect(p.noiseRadius).toBeLessThan(40);
    expect(crawler.state).toBe('wander');

    // Sprinting loudly alerts the crawler!
    sim.setInput('p1', {
      moveX: 0,
      moveY: 0.8,
      sprint: true,
      crouch: false,
      jumpGlide: false,
      interact: false,
    });
    for (let i = 0; i < 10; i++) sim.step(SIM_DT);
    expect(p.noiseRadius).toBeGreaterThan(140);
    expect(crawler.alertLevel).toBeGreaterThan(0);
  });

  it('auto-rescues player falling to the zombie floor when Safety Grapple is equipped', () => {
    const sim = new GameSimulation('GRAPPLE-TEST');
    const p = sim.addPlayer('p1', 'Climber');
    p.hasSafetyGrapple = true;
    p.mode = 'falling';
    p.x = 240;
    p.y = 240;
    p.z = 3.0;
    p.vz = -18;

    sim.step(SIM_DT);

    // Grapple should fire, consume itself, and return player safely to last canopy
    expect(p.hasSafetyGrapple).toBe(false);
    expect(p.mode).toBe('walking');
    expect(p.z).toBeGreaterThanOrEqual(16);
    expect(sim.state.droppedPacks.length).toBe(0);
  });

  it('places walkable 3D canopy wood blocks and reclaims resources when broken', () => {
    const sim = new GameSimulation('BLOCK-BUILD-TEST');
    const p = sim.addPlayer('p1', 'Builder');
    const startWood = p.inventory.wood ?? 0;

    const placed = sim.placeBlock('p1', 'plank', p.x + 112, p.y, p.z);
    expect(placed.ok).toBe(true);
    expect(sim.state.placedBlocks).toHaveLength(1);
    expect(p.inventory.wood ?? 0).toBe(startWood - 1);

    const blk = sim.state.placedBlocks[0];
    const broke = sim.breakBlock('p1', blk.id);
    expect(broke.ok).toBe(true);
    expect(sim.state.placedBlocks).toHaveLength(0);
    expect(p.inventory.wood ?? 0).toBe(startWood);
  });
});
