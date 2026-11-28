import {
  RESOURCE_META,
  WORLD_RADIUS,
  validateLinkPlacement,
  type CanopyPlatform,
  type LinkStructure,
  type PlayerState,
  type ResourceNode,
  type StationPad,
  type ThermalZone,
  type TreeEntity,
  type WorldState,
  type ZombieEntity,
} from '@canopy/shared';
import { Y_SQUASH, Z_LIFT, worldToScreen, type CameraState } from './projection.js';

export type BuildTool = null | 'bridge' | 'zipline_vine' | 'zipline_steel' | 'launch_perch';

interface AmbientLeaf {
  x: number;
  y: number;
  z: number;
  size: number;
  speed: number;
  phase: number;
}

export class CanopyRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private miniCanvas: HTMLCanvasElement;
  private miniCtx: CanvasRenderingContext2D;
  public camera: CameraState = {
    x: 0,
    y: 0,
    z: 24,
    zoom: 0.92,
    viewportW: 1280,
    viewportH: 800,
  };
  private leaves: AmbientLeaf[] = [];
  private screenPlatformHits: Array<{ platform: CanopyPlatform; sx: number; sy: number; sr: number }> = [];

  constructor(canvas: HTMLCanvasElement, miniCanvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context unavailable.');
    this.ctx = ctx;

    this.miniCanvas = miniCanvas;
    const mctx = miniCanvas.getContext('2d');
    if (!mctx) throw new Error('Minimap 2D context unavailable.');
    this.miniCtx = mctx;

    for (let i = 0; i < 42; i++) {
      this.leaves.push({
        x: (Math.random() - 0.5) * 1800,
        y: (Math.random() - 0.5) * 1800,
        z: 10 + Math.random() * 28,
        size: 2.5 + Math.random() * 3,
        speed: 18 + Math.random() * 28,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  public resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.camera.viewportW = w;
    this.camera.viewportH = h;
  }

  public pickPlatformAtScreen(sx: number, sy: number): CanopyPlatform | null {
    // Check front-to-back (reverse draw order) for crisp 2.5D hit picking
    for (let i = this.screenPlatformHits.length - 1; i >= 0; i--) {
      const hit = this.screenPlatformHits[i];
      const dx = sx - hit.sx;
      const dy = (sy - hit.sy) / Y_SQUASH;
      if (Math.hypot(dx, dy) <= hit.sr + 14) {
        return hit.platform;
      }
    }
    return null;
  }

  public updateCamera(localPlayer: PlayerState | undefined, dt: number): void {
    if (!localPlayer) return;
    const lerp = Math.min(1, dt * 6.5);
    const leadX = localPlayer.mode === 'gliding' ? localPlayer.vx * 0.42 : localPlayer.vx * 0.14;
    const leadY = localPlayer.mode === 'gliding' ? localPlayer.vy * 0.42 : localPlayer.vy * 0.14;
    this.camera.x += (localPlayer.x + leadX - this.camera.x) * lerp;
    this.camera.y += (localPlayer.y + leadY - this.camera.y) * lerp;
    this.camera.z += (localPlayer.z - this.camera.z) * Math.min(1, dt * 4.2);
  }

  public render(
    world: WorldState,
    localPlayerId: string | null,
    buildTool: BuildTool,
    timeSec: number,
  ): void {
    const ctx = this.ctx;
    const cam = this.camera;
    const w = cam.viewportW;
    const h = cam.viewportH;
    const localPlayer = localPlayerId ? world.players[localPlayerId] : undefined;

    this.screenPlatformHits = [];

    // 1. Forest Floor Base Backdrop (z = 0)
    const duskFactor = this.computeDuskFactor(world.timeOfDay);
    const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.5, 40, w * 0.5, h * 0.5, Math.max(w, h) * 0.8);
    bgGrad.addColorStop(0, duskFactor > 0.5 ? '#0d1a16' : '#13241d');
    bgGrad.addColorStop(1, '#070f0c');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // 2. Ground Detail & Ruined Pre-Apocalypse Road at z = 0
    this.drawForestFloorDetails(ctx, world, cam, timeSec);

    // 3. Floor Zombie Swarm (z = 0)
    for (const z of world.zombies) {
      if (z.kind !== 'floor_walker') continue;
      this.drawFloorZombie(ctx, z, cam, timeSec);
    }

    // 4. Lower Spore Mist Band separating lethal floor from canopy
    const mistAlpha = 0.24 + duskFactor * 0.18;
    const mistGrad = ctx.createLinearGradient(0, 0, 0, h);
    mistGrad.addColorStop(0, `rgba(14, 32, 26, ${mistAlpha * 0.8})`);
    mistGrad.addColorStop(0.5, `rgba(22, 46, 38, ${mistAlpha})`);
    mistGrad.addColorStop(1, `rgba(9, 20, 16, ${mistAlpha * 1.15})`);
    ctx.fillStyle = mistGrad;
    ctx.fillRect(0, 0, w, h);

    // 5. Thermal Updraft Columns (visible rising sunlit vortices)
    for (const th of world.thermals) {
      this.drawThermal(ctx, th, cam, timeSec);
    }

    // 6. Depth-Sorted 2.5D Trees, Bridges, Ziplines, Canopies & Entities
    const treeById = new Map<string, TreeEntity>(world.trees.map((t) => [t.id, t]));
    const sortedPlatforms = [...world.platforms].sort((a, b) => {
      const depthA = a.y * Y_SQUASH + a.z * 0.45;
      const depthB = b.y * Y_SQUASH + b.z * 0.45;
      return depthA - depthB;
    });

    // Draw Mother Tree primary giant trunk first behind its boughs
    const motherTree = treeById.get('tree_mother');
    if (motherTree) {
      this.drawMotherCoreTrunk(ctx, motherTree, cam);
    }

    // Draw all trunks before canopies so elevated branches layer naturally
    for (const plat of sortedPlatforms) {
      const tree = treeById.get(plat.treeId);
      if (!tree || plat.tier === 'mother') continue;
      this.drawTreeTrunk(ctx, tree, plat, cam);
    }

    // Draw rope bridges beneath canopy edges so planks tuck naturally into foliage
    for (const link of world.links) {
      if (link.kind === 'bridge') {
        this.drawLinkStructure(ctx, link, cam, timeSec);
      }
    }

    // Draw canopies + platform props
    const nodesByPlat = new Map<string, ResourceNode[]>();
    for (const n of world.nodes) {
      const list = nodesByPlat.get(n.platformId) ?? [];
      list.push(n);
      nodesByPlat.set(n.platformId, list);
    }
    const stationsByPlat = new Map<string, StationPad[]>();
    for (const st of world.stations) {
      const list = stationsByPlat.get(st.platformId) ?? [];
      list.push(st);
      stationsByPlat.set(st.platformId, list);
    }
    const crawlersByPlat = new Map<string, ZombieEntity[]>();
    for (const z of world.zombies) {
      if (z.kind !== 'branch_crawler' || !z.platformId) continue;
      const list = crawlersByPlat.get(z.platformId) ?? [];
      list.push(z);
      crawlersByPlat.set(z.platformId, list);
    }

    for (const plat of sortedPlatforms) {
      const tree = treeById.get(plat.treeId);
      if (!tree) continue;
      this.drawCanopyPlatform(ctx, world, tree, plat, cam, timeSec);

      // Stations on Mother Tree
      for (const st of stationsByPlat.get(plat.id) ?? []) {
        this.drawStationPad(ctx, st, cam, timeSec);
      }

      // Resource Nodes
      for (const node of nodesByPlat.get(plat.id) ?? []) {
        this.drawResourceNode(ctx, node, cam, timeSec);
      }

      // Branch Crawlers patrolling low ruin canopies
      for (const z of crawlersByPlat.get(plat.id) ?? []) {
        this.drawBranchCrawler(ctx, z, cam, timeSec);
      }
    }

    // Draw downhill ziplines above canopies so launch posts & cables read unmistakably
    for (const link of world.links) {
      if (link.kind === 'zipline') {
        this.drawLinkStructure(ctx, link, cam, timeSec);
      }
    }

    // Draw platform labels in a clean top pass so adjacent terraced decks never clip titles
    for (const plat of sortedPlatforms) {
      this.drawPlatformLabel(ctx, plat, cam);
    }

    // 7. Dropped Recovery Packs & Noise Decoys
    for (const pack of world.droppedPacks) {
      const p = worldToScreen(pack.x, pack.y, pack.z, cam);
      ctx.save();
      ctx.fillStyle = '#f59e0b';
      ctx.strokeStyle = '#fef3c7';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 9 * cam.zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.font = 'bold 11px sans-serif';
      ctx.fillStyle = '#fde68a';
      ctx.textAlign = 'center';
      ctx.fillText('PACK', p.x, p.y - 13 * cam.zoom);
      ctx.restore();
    }

    for (const decoy of world.decoys) {
      const p = worldToScreen(decoy.x, decoy.y, decoy.z, cam);
      const pulse = ((timeSec * 2.2) % 1) * decoy.noiseRadius * cam.zoom;
      ctx.save();
      ctx.strokeStyle = `rgba(251, 191, 36, ${0.65 * (1 - pulse / (decoy.noiseRadius * cam.zoom))})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, pulse, pulse * Y_SQUASH, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5 * cam.zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 8. Build Mode Target Overlay
    if (buildTool && localPlayer && buildTool !== 'launch_perch') {
      this.drawBuildModeOverlay(ctx, world, localPlayer, buildTool, cam, timeSec);
    }

    // 9. Survivors (sorted by height so gliding players soar cleanly over canopies!)
    const players = Object.values(world.players).sort((a, b) => a.z - b.z);
    for (const pl of players) {
      this.drawPlayer(ctx, pl, pl.id === localPlayerId, cam, timeSec);
    }

    // 10. Co-op Pings & Drifting Wind Pollen
    for (const ping of world.pings) {
      const sp = worldToScreen(ping.x, ping.y, ping.z + 2, cam);
      const r = (14 + ((timeSec * 36) % 28)) * cam.zoom;
      ctx.save();
      ctx.strokeStyle = ping.color;
      ctx.lineWidth = 2.5;
      ctx.globalAlpha = Math.max(0.2, Math.min(1, ping.ttl / 2));
      ctx.beginPath();
      ctx.ellipse(sp.x, sp.y, r, r * Y_SQUASH, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      const tag =
        ping.kind === 'loot' ? '📦 LOOT' : ping.kind === 'help' ? '⚠️ HELP' : '🌲 REGROUP';
      ctx.fillText(tag, sp.x, sp.y - 16 * cam.zoom);
      ctx.restore();
    }

    this.drawAmbientWindLeaves(ctx, world, cam, timeSec);

    // 11. Subtle Dusk Atmosphere Tint
    if (duskFactor > 0.15) {
      ctx.fillStyle = `rgba(9, 17, 28, ${(duskFactor - 0.15) * 0.36})`;
      ctx.fillRect(0, 0, w, h);
    }

    // 12. Render Canopy Minimap
    this.renderMinimap(world, localPlayerId);
  }

  private computeDuskFactor(timeOfDay: number): number {
    // 0.25 morning -> 0.5 noon (brightest) -> 0.85 dusk/twilight -> 0.05 pre-dawn
    const daylight = Math.sin(timeOfDay * Math.PI * 2 - Math.PI * 0.15);
    return Math.max(0, Math.min(1, (0.35 - daylight) / 1.15));
  }

  private drawForestFloorDetails(
    ctx: CanvasRenderingContext2D,
    world: WorldState,
    cam: CameraState,
    timeSec: number,
  ): void {
    ctx.save();
    // Overgrown pre-apocalypse ruined highway slicing diagonally across the forest floor
    const r1 = worldToScreen(-1550, 420, 0, cam);
    const r2 = worldToScreen(1550, -340, 0, cam);
    ctx.strokeStyle = 'rgba(42, 54, 49, 0.42)';
    ctx.lineWidth = 54 * cam.zoom;
    ctx.beginPath();
    ctx.moveTo(r1.x, r1.y);
    ctx.lineTo(r2.x, r2.y);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(180, 155, 76, 0.18)';
    ctx.lineWidth = 3 * cam.zoom;
    ctx.setLineDash([18 * cam.zoom, 24 * cam.zoom]);
    ctx.beginPath();
    ctx.moveTo(r1.x, r1.y);
    ctx.lineTo(r2.x, r2.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Forest world perimeter fog ring
    const origin = worldToScreen(0, 0, 0, cam);
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.18)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(
      origin.x,
      origin.y,
      WORLD_RADIUS * cam.zoom,
      WORLD_RADIUS * Y_SQUASH * cam.zoom,
      0,
      0,
      Math.PI * 2,
    );
    ctx.stroke();

    // Subtle drifting floor fog pockets
    for (let i = 0; i < 8; i++) {
      const fx = Math.cos(i * 0.9 + timeSec * 0.02) * (350 + (i % 3) * 380);
      const fy = Math.sin(i * 1.1 - timeSec * 0.015) * (320 + (i % 3) * 340);
      const sp = worldToScreen(fx, fy, 1, cam);
      const rad = (170 + (i % 3) * 55) * cam.zoom;
      const g = ctx.createRadialGradient(sp.x, sp.y, 10, sp.x, sp.y, rad);
      g.addColorStop(0, 'rgba(60, 110, 92, 0.12)');
      g.addColorStop(1, 'rgba(60, 110, 92, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawFloorZombie(
    ctx: CanvasRenderingContext2D,
    z: ZombieEntity,
    cam: CameraState,
    timeSec: number,
  ): void {
    const sp = worldToScreen(z.x, z.y, 0, cam);
    if (sp.x < -30 || sp.x > cam.viewportW + 30 || sp.y < -30 || sp.y > cam.viewportH + 30) return;

    const wobble = Math.sin(timeSec * 4.5 + z.x * 0.1) * 1.8 * cam.zoom;
    const r = 6.5 * cam.zoom;
    ctx.save();
    ctx.translate(sp.x, sp.y);
    ctx.fillStyle = z.state === 'chase' ? 'rgba(134, 239, 172, 0.42)' : 'rgba(78, 116, 98, 0.48)';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // Reaching arms
    ctx.strokeStyle = 'rgba(104, 152, 126, 0.45)';
    ctx.lineWidth = Math.max(1.2, 2.2 * cam.zoom);
    const ax = Math.cos(z.facing) * r * 1.7;
    const ay = Math.sin(z.facing) * r * 1.7 * Y_SQUASH;
    ctx.beginPath();
    ctx.moveTo(-2, wobble);
    ctx.lineTo(ax, ay);
    ctx.stroke();
    ctx.restore();
  }

  private drawThermal(
    ctx: CanvasRenderingContext2D,
    th: ThermalZone,
    cam: CameraState,
    timeSec: number,
  ): void {
    const base = worldToScreen(th.x, th.y, 6, cam);
    if (
      base.x < -180 ||
      base.x > cam.viewportW + 180 ||
      base.y < -260 ||
      base.y > cam.viewportH + 260
    ) {
      return;
    }

    ctx.save();
    const layers = 5;
    for (let i = 0; i < layers; i++) {
      const frac = ((timeSec * 0.42 + i / layers + th.phase * 0.1) % 1);
      const z = 6 + frac * (th.maxZ - 6);
      const sp = worldToScreen(th.x, th.y, z, cam);
      const rx = th.radius * (0.55 + frac * 0.45) * cam.zoom;
      const ry = rx * Y_SQUASH;
      const alpha = Math.sin(frac * Math.PI) * 0.42;

      ctx.strokeStyle = `rgba(125, 211, 252, ${alpha})`;
      ctx.lineWidth = Math.max(1.5, 2.6 * cam.zoom);
      ctx.beginPath();
      const startA = timeSec * 1.8 + i * 1.2;
      ctx.ellipse(sp.x, sp.y, rx, ry, 0, startA, startA + Math.PI * 1.45);
      ctx.stroke();
    }

    // Subtle label at mid-column
    const mid = worldToScreen(th.x, th.y, 18, cam);
    ctx.fillStyle = 'rgba(186, 230, 253, 0.55)';
    ctx.font = `bold ${Math.max(9, Math.round(10 * cam.zoom))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('▲ UPDRAFT', mid.x, mid.y);
    ctx.restore();
  }

  private drawMotherCoreTrunk(
    ctx: CanvasRenderingContext2D,
    tree: TreeEntity,
    cam: CameraState,
  ): void {
    const base = worldToScreen(tree.x, tree.y, 0, cam);
    const mid = worldToScreen(tree.x, tree.y, 26, cam);
    const crown = worldToScreen(0, -124, 36, cam);
    const dockE = worldToScreen(134, 82, 16, cam);
    const dockW = worldToScreen(-136, 58, 16, cam);
    const w = tree.trunkRadius * cam.zoom;

    ctx.save();
    // Main colossal redwood trunk
    const grad = ctx.createLinearGradient(base.x - w, base.y, base.x + w, base.y);
    grad.addColorStop(0, '#2c1810');
    grad.addColorStop(0.45, '#593322');
    grad.addColorStop(0.85, '#3b2116');
    grad.addColorStop(1, '#22120b');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(base.x - w * 1.35, base.y);
    ctx.quadraticCurveTo(base.x - w * 0.9, (base.y + mid.y) * 0.5, mid.x - w * 0.88, mid.y);
    ctx.lineTo(mid.x + w * 0.88, mid.y);
    ctx.quadraticCurveTo(base.x + w * 0.9, (base.y + mid.y) * 0.5, base.x + w * 1.35, base.y);
    ctx.closePath();
    ctx.fill();

    // Heavy structural limbs supporting terraced boughs
    ctx.strokeStyle = '#47281a';
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(8, 22 * cam.zoom);
    for (const target of [dockE, dockW, crown]) {
      ctx.beginPath();
      ctx.moveTo(mid.x, mid.y + 18 * cam.zoom);
      ctx.lineTo(target.x, target.y + 10 * cam.zoom);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawTreeTrunk(
    ctx: CanvasRenderingContext2D,
    tree: TreeEntity,
    plat: CanopyPlatform,
    cam: CameraState,
  ): void {
    const bot = worldToScreen(tree.x, tree.y, 0, cam);
    const top = worldToScreen(plat.x, plat.y, plat.z, cam);
    if (
      top.x < -160 ||
      top.x > cam.viewportW + 160 ||
      bot.y < -220 ||
      top.y > cam.viewportH + 220
    ) {
      return;
    }

    const r = tree.trunkRadius * cam.zoom;
    const grad = ctx.createLinearGradient(top.x - r, top.y, top.x + r, top.y);
    grad.addColorStop(0, '#261710');
    grad.addColorStop(0.42, tree.tier === 'low_ruin' ? '#3d332c' : '#4f3021');
    grad.addColorStop(1, '#1d120c');

    ctx.save();
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(bot.x - r * 1.25, bot.y);
    ctx.lineTo(top.x - r * 0.82, top.y);
    ctx.lineTo(top.x + r * 0.82, top.y);
    ctx.lineTo(bot.x + r * 1.25, bot.y);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawCanopyPlatform(
    ctx: CanvasRenderingContext2D,
    world: WorldState,
    tree: TreeEntity,
    plat: CanopyPlatform,
    cam: CameraState,
    timeSec: number,
  ): void {
    const center = worldToScreen(plat.x, plat.y, plat.z, cam);
    const sr = plat.radius * cam.zoom;

    if (
      center.x < -sr - 60 ||
      center.x > cam.viewportW + sr + 60 ||
      center.y < -sr - 60 ||
      center.y > cam.viewportH + sr + 60
    ) {
      return;
    }

    this.screenPlatformHits.push({ platform: plat, sx: center.x, sy: center.y, sr });

    const swayX = Math.sin(timeSec * 1.1 + tree.foliageSeed) * (plat.tier === 'mother' ? 1.0 : 2.2) * cam.zoom;
    const swayY = Math.cos(timeSec * 0.9 + tree.foliageSeed) * 1.1 * cam.zoom;

    ctx.save();
    ctx.translate(center.x + swayX, center.y + swayY);

    // Outer scalloped foliage puffs
    const lobes = plat.tier === 'mother' ? 12 : 8;
    const baseHue = tree.foliageHue;
    const darkCol =
      plat.tier === 'low_ruin'
        ? `hsl(${baseHue}, 30%, 17%)`
        : plat.tier === 'mother'
          ? `hsl(142, 46%, 19%)`
          : `hsl(${baseHue}, 44%, 21%)`;
    const midCol =
      plat.tier === 'low_ruin'
        ? `hsl(${baseHue}, 28%, 24%)`
        : plat.tier === 'mother'
          ? `hsl(144, 48%, 27%)`
          : `hsl(${baseHue}, 48%, 29%)`;
    const hiCol =
      plat.tier === 'low_ruin'
        ? `hsl(${baseHue}, 32%, 31%)`
        : `hsl(${baseHue}, 56%, 38%)`;

    // Shadow rim under foliage
    ctx.fillStyle = 'rgba(4, 10, 8, 0.48)';
    ctx.beginPath();
    ctx.ellipse(0, 10 * cam.zoom, sr * 1.08, sr * 1.08 * Y_SQUASH, 0, 0, Math.PI * 2);
    ctx.fill();

    // Base foliage ring
    ctx.fillStyle = darkCol;
    for (let i = 0; i < lobes; i++) {
      const a = (i / lobes) * Math.PI * 2 + (tree.foliageSeed % 7) * 0.2;
      const px = Math.cos(a) * sr * 0.72;
      const py = Math.sin(a) * sr * 0.72 * Y_SQUASH;
      ctx.beginPath();
      ctx.ellipse(px, py, sr * 0.45, sr * 0.45 * Y_SQUASH, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Main walkable canopy body
    ctx.fillStyle = midCol;
    ctx.beginPath();
    ctx.ellipse(0, 0, sr, sr * Y_SQUASH, 0, 0, Math.PI * 2);
    ctx.fill();

    // Sunlit top-left highlight crescent
    ctx.fillStyle = hiCol;
    ctx.beginPath();
    ctx.ellipse(-sr * 0.14, -sr * 0.12 * Y_SQUASH, sr * 0.72, sr * 0.68 * Y_SQUASH, 0, 0, Math.PI * 2);
    ctx.fill();

    // Mother Tree wooden plank home-base decking
    if (plat.tier === 'mother') {
      ctx.fillStyle = 'rgba(133, 84, 48, 0.88)';
      ctx.strokeStyle = '#d6a26d';
      ctx.lineWidth = Math.max(1.5, 2.6 * cam.zoom);
      ctx.beginPath();
      ctx.ellipse(0, 0, sr * 0.84, sr * 0.84 * Y_SQUASH, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Plank seams
      ctx.strokeStyle = 'rgba(65, 36, 18, 0.45)';
      ctx.lineWidth = 1;
      const plankStep = Math.max(6, 11 * cam.zoom);
      for (let py = -sr * 0.65 * Y_SQUASH; py <= sr * 0.65 * Y_SQUASH; py += plankStep) {
        const halfW = Math.sqrt(Math.max(0, 1 - (py / (sr * 0.82 * Y_SQUASH)) ** 2)) * sr * 0.8;
        ctx.beginPath();
        ctx.moveTo(-halfW, py);
        ctx.lineTo(halfW, py);
        ctx.stroke();
      }
    }

    // Low-Ruin danger rim & ruined prop silhouette
    if (plat.tier === 'low_ruin') {
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.55)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.ellipse(0, 0, sr * 0.96, sr * 0.96 * Y_SQUASH, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Small iconic ruin prop
      ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.fillRect(-sr * 0.35, -sr * 0.1, sr * 0.7, 5 * cam.zoom);
      ctx.fillStyle = 'rgba(203, 213, 225, 0.45)';
      ctx.fillRect(-sr * 0.25, -sr * 0.35, 3 * cam.zoom, sr * 0.32);
    }

    // Outpost Launch Perch ramp badge
    if (plat.hasLaunchPerch) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.ellipse(0, 0, sr * 0.92, sr * 0.92 * Y_SQUASH, 0, -Math.PI * 0.8, -Math.PI * 0.2);
      ctx.stroke();
    }

    // Mother Tree internal Spiral Stair markers
    for (const targetId of plat.stairsTo) {
      const target = world.platforms.find((p) => p.id === targetId);
      if (!target) continue;
      const a = Math.atan2(target.y - plat.y, target.x - plat.x);
      const r = Math.max(16, plat.radius - 20) * cam.zoom;
      const sx = Math.cos(a) * r;
      const sy = Math.sin(a) * r * Y_SQUASH;
      ctx.fillStyle = 'rgba(245, 158, 11, 0.92)';
      ctx.strokeStyle = '#fef3c7';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sx, sy, 10 * cam.zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#1c1917';
      ctx.font = `bold ${Math.max(9, Math.round(11 * cam.zoom))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(target.z > plat.z ? '▲' : '▼', sx, sy);
    }

    ctx.restore();
  }

  private drawPlatformLabel(
    ctx: CanvasRenderingContext2D,
    plat: CanopyPlatform,
    cam: CameraState,
  ): void {
    const center = worldToScreen(plat.x, plat.y, plat.z, cam);
    const sr = plat.radius * cam.zoom;
    if (
      center.x < -sr - 80 ||
      center.x > cam.viewportW + sr + 80 ||
      center.y < -sr - 80 ||
      center.y > cam.viewportH + sr + 80
    ) {
      return;
    }

    const tag = plat.label ? `${plat.label} (${plat.z}m)` : `${plat.z}m`;
    const fontSize = Math.max(9, Math.round(11 * cam.zoom));
    const ly = center.y + sr * Y_SQUASH + 14 * cam.zoom;

    ctx.save();
    ctx.font = `bold ${fontSize}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.strokeStyle = 'rgba(7, 15, 12, 0.85)';
    ctx.lineWidth = 3;
    ctx.strokeText(tag, center.x, ly);
    ctx.fillStyle =
      plat.tier === 'low_ruin' ? '#fecdd3' : plat.tier === 'mother' ? '#fde68a' : '#d1fae5';
    ctx.fillText(tag, center.x, ly);
    ctx.restore();
  }

  private drawLinkStructure(
    ctx: CanvasRenderingContext2D,
    link: LinkStructure,
    cam: CameraState,
    timeSec: number,
  ): void {
    const pA = worldToScreen(link.ax, link.ay, link.az, cam);
    const pB = worldToScreen(link.bx, link.by, link.bz, cam);

    ctx.save();
    if (link.kind === 'bridge') {
      const len = Math.hypot(pB.x - pA.x, pB.y - pA.y);
      const nx = len > 0.1 ? -(pB.y - pA.y) / len : 0;
      const ny = len > 0.1 ? (pB.x - pA.x) / len : 0;
      const halfW = 10 * cam.zoom;
      const planks = Math.max(5, Math.floor(len / Math.max(7, 11 * cam.zoom)));

      // Soft drop shadow
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.lineWidth = halfW * 2;
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y + 8 * cam.zoom);
      ctx.lineTo(pB.x, pB.y + 8 * cam.zoom);
      ctx.stroke();

      // Individual wooden planks
      ctx.strokeStyle = '#9a653c';
      ctx.lineWidth = Math.max(2, 4.5 * cam.zoom);
      for (let i = 0; i <= planks; i++) {
        const t = i / planks;
        const sag = Math.sin(t * Math.PI) * 5 * cam.zoom;
        const cx = pA.x + (pB.x - pA.x) * t;
        const cy = pA.y + (pB.y - pA.y) * t + sag;
        ctx.beginPath();
        ctx.moveTo(cx - nx * halfW, cy - ny * halfW);
        ctx.lineTo(cx + nx * halfW, cy + ny * halfW);
        ctx.stroke();
      }

      // Dual braided rope handrails
      ctx.strokeStyle = '#d9b578';
      ctx.lineWidth = Math.max(1.4, 2.2 * cam.zoom);
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(pA.x + nx * halfW * side, pA.y + ny * halfW * side);
        ctx.quadraticCurveTo(
          (pA.x + pB.x) * 0.5 + nx * halfW * side,
          (pA.y + pB.y) * 0.5 + ny * halfW * side + 5 * cam.zoom,
          pB.x + nx * halfW * side,
          pB.y + ny * halfW * side,
        );
        ctx.stroke();
      }
    } else {
      // Downhill Zipline cable + animated downhill chevrons
      ctx.strokeStyle = link.isSteel ? '#7dd3fc' : '#bef264';
      ctx.lineWidth = Math.max(2, (link.isSteel ? 3.2 : 2.6) * cam.zoom);
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.stroke();

      // Animated pulse dots traveling downhill from A -> B
      for (let i = 0; i < 3; i++) {
        const t = (timeSec * 0.55 + i / 3) % 1;
        const px = pA.x + (pB.x - pA.x) * t;
        const py = pA.y + (pB.y - pA.y) * t;
        ctx.fillStyle = link.isSteel ? '#e0f2fe' : '#ecfccb';
        ctx.beginPath();
        ctx.arc(px, py, 3.2 * cam.zoom, 0, Math.PI * 2);
        ctx.fill();
      }

      // Launch post ring at start A
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = link.isSteel ? '#38bdf8' : '#a3e635';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pA.x, pA.y, 7 * cam.zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawStationPad(
    ctx: CanvasRenderingContext2D,
    pad: StationPad,
    cam: CameraState,
    timeSec: number,
  ): void {
    const sp = worldToScreen(pad.x, pad.y, pad.z, cam);
    const r = 16 * cam.zoom;
    ctx.save();

    if (!pad.builtKind) {
      ctx.strokeStyle = 'rgba(253, 230, 138, 0.45)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.ellipse(sp.x, sp.y, r, r * Y_SQUASH, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(253, 230, 138, 0.65)';
      ctx.font = `bold ${Math.max(8, Math.round(9 * cam.zoom))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('PAD', sp.x, sp.y + 3);
      ctx.restore();
      return;
    }

    const icons: Record<NonNullable<StationPad['builtKind']>, { bg: string; glyph: string; label: string }> = {
      stash_chest: { bg: '#b45309', glyph: '📦', label: 'STASH' },
      campfire: { bg: '#ea580c', glyph: '🔥', label: 'FIRE' },
      rain_catcher: { bg: '#0284c7', glyph: '💧', label: 'RAIN' },
      workbench: { bg: '#4d7c0f', glyph: '🛠️', label: 'BENCH' },
      glider_loft: { bg: '#0369a1', glyph: '🪁', label: 'LOFT' },
      lookout_beacon: { bg: '#10b981', glyph: '📡', label: 'BEACON' },
    };
    const meta = icons[pad.builtKind];

    if (pad.builtKind === 'campfire') {
      const glowR = (42 + Math.sin(timeSec * 8) * 5) * cam.zoom;
      const g = ctx.createRadialGradient(sp.x, sp.y, 4, sp.x, sp.y, glowR);
      g.addColorStop(0, 'rgba(251, 146, 60, 0.45)');
      g.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, glowR, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = meta.bg;
    ctx.strokeStyle = '#fef3c7';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, r * 0.78, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.font = `${Math.max(11, Math.round(13 * cam.zoom))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(meta.glyph, sp.x, sp.y);

    ctx.fillStyle = '#fef3c7';
    ctx.font = `bold ${Math.max(8, Math.round(8.5 * cam.zoom))}px sans-serif`;
    ctx.fillText(meta.label, sp.x, sp.y + r * 0.95);
    ctx.restore();
  }

  private drawResourceNode(
    ctx: CanvasRenderingContext2D,
    node: ResourceNode,
    cam: CameraState,
    timeSec: number,
  ): void {
    const sp = worldToScreen(node.x, node.y, node.z, cam);
    const meta = RESOURCE_META[node.resource];
    const r = (node.amount > 0 ? 9 : 6) * cam.zoom;

    ctx.save();
    ctx.globalAlpha = node.amount > 0 ? 1 : 0.35;
    ctx.fillStyle = meta.color;
    ctx.strokeStyle = node.amount > 0 ? '#ffffff' : '#64748b';
    ctx.lineWidth = 1.5;

    if (node.amount > 0 && (node.resource === 'tarp' || node.resource === 'cable')) {
      // Subtle gleam on high-value salvage
      const pulse = 1 + Math.sin(timeSec * 4 + node.x) * 0.16;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, r * pulse * 1.45, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.fill();
      ctx.fillStyle = meta.color;
    }

    ctx.beginPath();
    ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (node.amount > 0) {
      ctx.fillStyle = '#08120f';
      ctx.font = `bold ${Math.max(8, Math.round(8.5 * cam.zoom))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(meta.short, sp.x, sp.y + 0.5);
    }
    ctx.restore();
  }

  private drawBranchCrawler(
    ctx: CanvasRenderingContext2D,
    z: ZombieEntity,
    cam: CameraState,
    timeSec: number,
  ): void {
    const sp = worldToScreen(z.x, z.y, z.z, cam);
    const r = 10 * cam.zoom;

    ctx.save();
    ctx.translate(sp.x, sp.y);

    // Subtle alert ring
    if (z.state === 'chase' || z.state === 'alert') {
      ctx.strokeStyle = z.state === 'chase' ? 'rgba(244, 63, 94, 0.85)' : 'rgba(251, 191, 36, 0.75)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, r * (1.45 + Math.sin(timeSec * 10) * 0.12), 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = z.state === 'stunned' ? '#94a3b8' : '#881337';
    ctx.strokeStyle = '#fda4af';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Glowing zombie eyes in facing direction
    const ex = Math.cos(z.facing) * r * 0.55;
    const ey = Math.sin(z.facing) * r * 0.55 * Y_SQUASH;
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(ex - 2, ey, 2 * cam.zoom, 0, Math.PI * 2);
    ctx.arc(ex + 2, ey, 2 * cam.zoom, 0, Math.PI * 2);
    ctx.fill();

    if (z.state === 'chase' || z.state === 'alert') {
      ctx.fillStyle = z.state === 'chase' ? '#fb7185' : '#fbbf24';
      ctx.font = `bold ${Math.max(11, Math.round(13 * cam.zoom))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(z.state === 'chase' ? '!' : '?', 0, -r - 5);
    }
    ctx.restore();
  }

  private drawBuildModeOverlay(
    ctx: CanvasRenderingContext2D,
    world: WorldState,
    player: PlayerState,
    tool: Exclude<BuildTool, null | 'launch_perch'>,
    cam: CameraState,
    timeSec: number,
  ): void {
    const fromId = player.currentPlatformId;
    if (!fromId) return;
    const from = world.platforms.find((p) => p.id === fromId);
    if (!from) return;

    const kind = tool === 'bridge' ? 'bridge' : 'zipline';
    const useSteel = tool === 'zipline_steel';
    const pFrom = worldToScreen(from.x, from.y, from.z, cam);

    ctx.save();
    for (const target of world.platforms) {
      if (target.id === from.id) continue;
      const dist = Math.hypot(target.x - from.x, target.y - from.y);
      if (dist > 950) continue;

      const check = validateLinkPlacement(world, kind, from.id, target.id, useSteel);
      const pTo = worldToScreen(target.x, target.y, target.z, cam);

      if (check.ok) {
        const col = kind === 'bridge' ? '#34d399' : '#38bdf8';
        ctx.strokeStyle = col;
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 6]);
        ctx.lineDashOffset = -timeSec * 28;
        ctx.beginPath();
        ctx.moveTo(pFrom.x, pFrom.y);
        ctx.lineTo(pTo.x, pTo.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // Glowing target canopy ring
        ctx.strokeStyle = col;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.ellipse(
          pTo.x,
          pTo.y,
          target.radius * cam.zoom,
          target.radius * Y_SQUASH * cam.zoom,
          0,
          0,
          Math.PI * 2,
        );
        ctx.stroke();

        // Tap label
        ctx.fillStyle = 'rgba(5, 22, 16, 0.9)';
        ctx.fillRect(pTo.x - 42, pTo.y - 12, 84, 22);
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.4;
        ctx.strokeRect(pTo.x - 42, pTo.y - 12, 84, 22);
        ctx.fillStyle = col;
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('TAP TO BUILD', pTo.x, pTo.y - 1);
      } else if (dist < 440) {
        // Light hint on close invalid trees
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.35)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        ctx.ellipse(
          pTo.x,
          pTo.y,
          target.radius * cam.zoom,
          target.radius * Y_SQUASH * cam.zoom,
          0,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.restore();
  }

  private drawPlayer(
    ctx: CanvasRenderingContext2D,
    p: PlayerState,
    isLocal: boolean,
    cam: CameraState,
    timeSec: number,
  ): void {
    const sp = worldToScreen(p.x, p.y, p.z, cam);

    ctx.save();

    // Noise radius ring for local player (critical stealth readability on low canopies!)
    if (isLocal && p.mode === 'walking' && p.noiseRadius > 30) {
      const nr = p.noiseRadius * cam.zoom;
      ctx.strokeStyle = p.crouching
        ? 'rgba(52, 211, 153, 0.22)'
        : p.sprinting
          ? 'rgba(251, 113, 133, 0.25)'
          : 'rgba(253, 230, 138, 0.16)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(sp.x, sp.y, nr, nr * Y_SQUASH, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Drop shadow & altitude plumb line when gliding or falling
    if (p.mode === 'gliding' || p.mode === 'falling') {
      const floorSp = worldToScreen(p.x, p.y, 0, cam);
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.35)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y);
      ctx.lineTo(floorSp.x, floorSp.y);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.beginPath();
      ctx.ellipse(floorSp.x, floorSp.y, 16 * cam.zoom, 10 * cam.zoom, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.translate(sp.x, sp.y);

    // Hang Glider Delta Wing!
    if (p.mode === 'gliding') {
      ctx.save();
      ctx.rotate(p.facing + Math.PI * 0.5);
      const bankSquash = 1 - Math.abs(p.bankAngle) * 0.22;
      ctx.scale(bankSquash, 1);

      const span = (p.gliderTier === 2 ? 32 : 26) * cam.zoom;
      const chord = 17 * cam.zoom;

      // Wing canvas
      ctx.fillStyle = p.gliderTier === 2 ? '#0284c7' : '#e7d5b5';
      ctx.strokeStyle = p.gliderTier === 2 ? '#fde047' : '#78350f';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(0, -chord);
      ctx.lineTo(span, chord * 0.55);
      ctx.lineTo(0, chord * 0.15);
      ctx.lineTo(-span, chord * 0.55);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Center wooden spar
      ctx.strokeStyle = '#713f12';
      ctx.beginPath();
      ctx.moveTo(0, -chord);
      ctx.lineTo(0, chord * 0.5);
      ctx.stroke();
      ctx.restore();
    }

    // Survivor body
    const r = (p.crouching ? 9.5 : 11.5) * cam.zoom;
    ctx.fillStyle = p.hurtTimer > 0 ? '#fb7185' : p.color;
    ctx.strokeStyle = isLocal ? '#ffffff' : '#0f172a';
    ctx.lineWidth = isLocal ? 2.4 : 1.8;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Facing arrow / Spear indicator
    const fx = Math.cos(p.facing) * (r + (p.hasBranchSpear ? 11 : 5) * cam.zoom);
    const fy = Math.sin(p.facing) * (r + (p.hasBranchSpear ? 11 : 5) * cam.zoom) * Y_SQUASH;
    ctx.strokeStyle = p.hasBranchSpear ? '#fde68a' : '#ecfdf5';
    ctx.lineWidth = p.hasBranchSpear ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(fx, fy);
    ctx.stroke();

    // Zipline pulley spark
    if (p.mode === 'ziplining') {
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(
        -Math.cos(p.facing) * 10 * cam.zoom,
        -Math.sin(p.facing) * 10 * cam.zoom + Math.sin(timeSec * 30) * 2,
        3 * cam.zoom,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    // Nameplate + altitude when gliding
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.max(10, Math.round(11 * cam.zoom))}px sans-serif`;
    ctx.textAlign = 'center';
    const label = p.mode === 'gliding' ? `${p.name} · ${Math.round(p.z)}m` : p.name;
    ctx.fillText(label, 0, -r - 8 * cam.zoom);

    ctx.restore();
  }

  private drawAmbientWindLeaves(
    ctx: CanvasRenderingContext2D,
    world: WorldState,
    cam: CameraState,
    timeSec: number,
  ): void {
    const wx = Math.cos(world.windAngle) * (24 + world.windSpeed * 42);
    const wy = Math.sin(world.windAngle) * (24 + world.windSpeed * 42);
    ctx.save();
    ctx.fillStyle = 'rgba(167, 243, 208, 0.34)';
    for (const lf of this.leaves) {
      const px = ((lf.x + wx * timeSec) % 1800 + 2700) % 1800 - 900 + cam.x * 0.4;
      const py = ((lf.y + wy * timeSec) % 1800 + 2700) % 1800 - 900 + cam.y * 0.4;
      const sp = worldToScreen(px, py, lf.z, cam);
      if (sp.x < 0 || sp.x > cam.viewportW || sp.y < 0 || sp.y > cam.viewportH) continue;
      ctx.beginPath();
      ctx.ellipse(sp.x, sp.y, lf.size, lf.size * 0.5, world.windAngle, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private renderMinimap(world: WorldState, localPlayerId: string | null): void {
    const ctx = this.miniCtx;
    const size = this.miniCanvas.width;
    const half = size * 0.5;
    const scale = (half - 8) / WORLD_RADIUS;

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#07110e';
    ctx.fillRect(0, 0, size, size);

    const hasBeacon = world.stations.some((s) => s.builtKind === 'lookout_beacon');

    // Thermals
    for (const th of world.thermals) {
      const d = Math.hypot(th.x, th.y);
      if (!hasBeacon && d > 980) continue;
      ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
      ctx.beginPath();
      ctx.arc(half + th.x * scale, half + th.y * scale, Math.max(3, th.radius * scale), 0, Math.PI * 2);
      ctx.fill();
    }

    // Bridges & Ziplines
    for (const link of world.links) {
      ctx.strokeStyle = link.kind === 'bridge' ? '#d9b578' : '#38bdf8';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(half + link.ax * scale, half + link.ay * scale);
      ctx.lineTo(half + link.bx * scale, half + link.by * scale);
      ctx.stroke();
    }

    // Trees
    for (const plat of world.platforms) {
      const mx = half + plat.x * scale;
      const my = half + plat.y * scale;
      const mr = Math.max(2.3, plat.radius * scale);
      ctx.fillStyle =
        plat.tier === 'mother'
          ? '#fbbf24'
          : plat.tier === 'high'
            ? '#34d399'
            : plat.tier === 'mid'
              ? '#4d7c0f'
              : '#fb7185';
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Dropped packs
    for (const pk of world.droppedPacks) {
      ctx.fillStyle = '#fde047';
      ctx.fillRect(half + pk.x * scale - 2, half + pk.y * scale - 2, 4, 4);
    }

    // Co-op Pings
    for (const ping of world.pings) {
      ctx.strokeStyle = ping.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(half + ping.x * scale, half + ping.y * scale, 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Players
    for (const pl of Object.values(world.players)) {
      const px = half + pl.x * scale;
      const py = half + pl.y * scale;
      ctx.fillStyle = pl.id === localPlayerId ? '#ffffff' : pl.color;
      ctx.beginPath();
      ctx.arc(px, py, pl.id === localPlayerId ? 3.5 : 2.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
