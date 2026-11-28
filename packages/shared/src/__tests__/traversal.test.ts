import { describe, expect, it } from 'vitest';
import {
  GameSimulation,
  SIM_DT,
  validateLinkPlacement,
} from '../index.js';

describe('traversal (bridges, ziplines, hang glider)', () => {
  it('enforces downhill-only ziplines and height limits on bridges', () => {
    const sim = new GameSimulation('TRAV-TEST');
    const world = sim.state;

    // Mother Crown (36m) -> Starter East (18m): valid downhill zipline, too steep for bridge
    const bridgeTooSteep = validateLinkPlacement(world, 'bridge', 'mother_crown', 'plat_starter_east');
    expect(bridgeTooSteep.ok).toBe(false);

    const zipDownhill = validateLinkPlacement(world, 'zipline', 'mother_crown', 'plat_starter_east');
    expect(zipDownhill.ok).toBe(true);

    // Uphill zipline from Starter East (18m) -> Mother Crown (36m) must be rejected
    const zipUphill = validateLinkPlacement(world, 'zipline', 'plat_starter_east', 'mother_crown');
    expect(zipUphill.ok).toBe(false);

    // Mother West Dock (16m) -> Starter West (19m): valid bridge!
    const validBridge = validateLinkPlacement(world, 'bridge', 'mother_lower_w', 'plat_starter_west');
    expect(validBridge.ok).toBe(true);
  });

  it('rides a downhill zipline smoothly to the destination canopy', () => {
    const sim = new GameSimulation('ZIP-RIDE');
    const player = sim.addPlayer('p1', 'Scout');

    // Position player right at the starter zipline launch post on Mother Crown
    const zip = sim.state.links.find((l) => l.kind === 'zipline')!;
    player.x = zip.ax;
    player.y = zip.ay;
    player.z = zip.az;
    player.currentPlatformId = zip.fromPlatformId;

    const prompt = sim.getContextPrompt('p1');
    expect(prompt.kind).toBe('zipline');

    const res = sim.triggerInteract('p1');
    expect(res.ok).toBe(true);
    expect(player.mode).toBe('ziplining');

    // Step simulation until zipline finishes
    for (let i = 0; i < 120 && player.mode === 'ziplining'; i++) {
      sim.step(SIM_DT);
    }

    expect(player.mode).toBe('walking');
    expect(player.currentPlatformId).toBe(zip.toPlatformId);
  });

  it('glides over the forest and gains altitude inside thermal updrafts', () => {
    const sim = new GameSimulation('GLIDER-THERMAL');
    const player = sim.addPlayer('p1', 'Pilot');
    player.gliderTier = 1;

    // Place player over the first thermal updraft at medium altitude
    const thermal = sim.state.thermals[0];
    player.x = thermal.x;
    player.y = thermal.y;
    player.z = 16;
    player.facing = 0;

    const launch = sim.triggerJumpGlide('p1');
    expect(launch.ok).toBe(true);
    expect(player.mode).toBe('gliding');

    const altitudeAtLaunch = player.z;
    // Keep circling tightly inside the thermal so player gains lift
    for (let i = 0; i < 20; i++) {
      player.x = thermal.x;
      player.y = thermal.y;
      sim.step(SIM_DT);
    }
    expect(player.z).toBeGreaterThan(altitudeAtLaunch + 1.5);

    // Move far outside any thermal and verify steady glide descent
    player.x = thermal.x + 600;
    player.y = thermal.y + 600;
    const altBeforeSink = player.z;
    for (let i = 0; i < 20; i++) {
      sim.step(SIM_DT);
    }
    expect(player.z).toBeLessThan(altBeforeSink - 1.0);
  });

  it('jumps cleanly in place without launching forward off edges and stops when keys release', () => {
    const sim = new GameSimulation('JUMP-SAFE-TEST');
    const player = sim.addPlayer('p1', 'Jumper');
    const startX = player.x;
    const startY = player.y;
    const startZ = player.z;

    const jump = sim.triggerJumpGlide('p1');
    expect(jump.ok).toBe(true);
    expect(player.mode).toBe('falling');

    // Step a few ticks upward and verify altitude rises cleanly without horizontal drift
    for (let i = 0; i < 6; i++) sim.step(SIM_DT);
    expect(player.z).toBeGreaterThan(startZ + 1.0);
    expect(Math.hypot(player.x - startX, player.y - startY)).toBeLessThan(2);

    // Step until landed back on the Mother Tree deck
    for (let i = 0; i < 40 && player.mode !== 'walking'; i++) sim.step(SIM_DT);
    expect(player.mode).toBe('walking');
    expect(player.z).toBeCloseTo(startZ, 1);
    expect(Math.hypot(player.x - startX, player.y - startY)).toBeLessThan(2);
  });
});
