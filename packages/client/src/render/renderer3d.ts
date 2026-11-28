import * as THREE from 'three';
import {
  BLOCK_GRID_XZ,
  BLOCK_GRID_Z,
  RESOURCE_META,
  WORLD_RADIUS,
  validateLinkPlacement,
  type BlockKind,
  type CanopyPlatform,
  type LinkStructure,
  type PlacedBlock,
  type PlayerState,
  type ResourceNode,
  type StationPad,
  type ThermalZone,
  type TreeEntity,
  type WorldState,
  type ZombieEntity,
} from '@canopy/shared';
import type { CameraState } from './projection.js';

export type BuildTool =
  | null
  | 'block_plank'
  | 'block_barricade'
  | 'bridge'
  | 'zipline_vine'
  | 'zipline_steel'
  | 'launch_perch';
export type CameraAngleMode = 'third_person' | 'first_person' | 'isometric';

// Converts simulation elevation (meters) to 3D world Y height
const ELEV_SCALE = 8.4;

function toThree(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, z * ELEV_SCALE, y);
}

function createRobloxFaceTexture(kind: 'survivor' | 'zombie'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;

  if (kind === 'survivor') {
    ctx.fillStyle = '#f6d2a4';
    ctx.fillRect(0, 0, 128, 128);
    // Expressive Roblox eyes
    ctx.fillStyle = '#18181b';
    ctx.beginPath();
    ctx.ellipse(42, 54, 7.5, 10, 0, 0, Math.PI * 2);
    ctx.ellipse(86, 54, 7.5, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    // Eye shine
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(39, 50, 2.6, 0, Math.PI * 2);
    ctx.arc(83, 50, 2.6, 0, Math.PI * 2);
    ctx.fill();
    // Classic confident Roblox grin
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(64, 68, 22, 0.22 * Math.PI, 0.78 * Math.PI);
    ctx.stroke();
  } else {
    ctx.fillStyle = '#7ea36b';
    ctx.fillRect(0, 0, 128, 128);
    // Hollow dark sockets + glowing yellow zombie eyes
    ctx.fillStyle = '#1e1b18';
    ctx.fillRect(28, 42, 24, 18);
    ctx.fillRect(76, 42, 24, 18);
    ctx.fillStyle = '#fde047';
    ctx.fillRect(36, 47, 9, 9);
    ctx.fillRect(83, 47, 9, 9);
    // Jagged zombie frown
    ctx.fillStyle = '#2b1218';
    ctx.fillRect(34, 82, 60, 16);
    ctx.fillStyle = '#d6d3c9';
    ctx.fillRect(42, 82, 10, 7);
    ctx.fillRect(62, 82, 10, 7);
    ctx.fillRect(78, 89, 10, 7);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface PlayerRig {
  root: THREE.Group;
  body: THREE.Group;
  torsoGroup: THREE.Group;
  headGroup: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  cloakMat: THREE.MeshStandardMaterial;
  gliderGroup: THREE.Group;
  gliderWingMat: THREE.MeshStandardMaterial;
  spearMesh: THREE.Group;
  noiseRing: THREE.Mesh;
  dropShadow: THREE.Mesh;
  plumbLine: THREE.Line;
  walkPhase: number;
  smoothYaw: number;
}

interface CrawlerRig {
  root: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  torsoMat: THREE.MeshStandardMaterial;
  alertRing: THREE.Mesh;
  alertMat: THREE.MeshBasicMaterial;
  phaseOffset: number;
}

interface ThermalRig {
  group: THREE.Group;
  rings: THREE.Mesh[];
  zone: ThermalZone;
}

export class CanopyRenderer3D {
  private webglCanvas: HTMLCanvasElement;
  private labelCanvas: HTMLCanvasElement;
  private labelCtx: CanvasRenderingContext2D;
  private miniCanvas: HTMLCanvasElement;
  private miniCtx: CanvasRenderingContext2D;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private threeCamera: THREE.PerspectiveCamera;
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private campfireLight: THREE.PointLight;
  private fog: THREE.FogExp2;

  public camera: CameraState = {
    x: 0,
    y: 0,
    z: 26,
    zoom: 0.95,
    viewportW: 1280,
    viewportH: 800,
  };
  public cameraMode: CameraAngleMode = 'third_person';
  public lookYaw = 0.55; // Faces Mother Tree Campfire, East Dock & starter bridge on spawn
  public lookPitch = -0.26;
  public orbitDistance = 128; // Smooth Roblox scroll-wheel zoom (scroll <= 30 snaps seamlessly into First-Person!)
  private currentEyeOffsetY = 26.5;
  private meleeSwingTimer = 0;
  private prevPlayerMode: string = 'walking';
  private survivorFaceTex: THREE.CanvasTexture;
  private zombieFaceTex: THREE.CanvasTexture;

  // Sky dome + First-person camera-attached viewmodels
  private skyDome: THREE.Mesh;
  private sunDisc: THREE.Mesh;
  private fpRigRoot = new THREE.Group();
  private fpHandGroup = new THREE.Group();
  private fpStickMesh!: THREE.Mesh;
  private fpSpearGroup = new THREE.Group();
  private fpSleeveMat!: THREE.MeshStandardMaterial;
  private fpGliderGroup = new THREE.Group();
  private fpGliderWingMat!: THREE.MeshStandardMaterial;
  private fpZipGroup = new THREE.Group();

  // Scene hierarchy groups
  private worldGroup = new THREE.Group();
  private linksGroup = new THREE.Group();
  private blocksGroup = new THREE.Group();
  private stationsGroup = new THREE.Group();
  private nodesGroup = new THREE.Group();
  private dynamicGroup = new THREE.Group();
  private buildGroup = new THREE.Group();

  // Cached 3D objects keyed by entity ID
  private builtSeed: string | null = null;
  private linkMeshes = new Map<string, { group: THREE.Group; pulses?: THREE.Mesh[]; link: LinkStructure }>();
  private blockMeshes = new Map<string, THREE.Group>();
  private ghostBlockMesh!: THREE.LineSegments;
  private ghostFillMesh!: THREE.Mesh;
  private stationMeshes = new Map<string, { kind: string | null; group: THREE.Group }>();
  private nodeMeshes = new Map<string, { group: THREE.Group; core: THREE.Mesh }>();
  private playerRigs = new Map<string, PlayerRig>();
  private crawlerRigs = new Map<string, CrawlerRig>();
  private thermalRigs: ThermalRig[] = [];
  private packMeshes = new Map<string, THREE.Mesh>();
  private decoyMeshes = new Map<string, THREE.Group>();
  private floorHordeMesh: THREE.InstancedMesh | null = null;
  private floorHordeCapacity = 0;
  private windParticles: THREE.Points | null = null;
  private windOffsets: Float32Array = new Float32Array(0);

  // Build overlay cache key
  private lastBuildKey = '';

  // Projected screen-space hit circles for crisp 3D platform picking
  private projectedPlatforms: Array<{ platform: CanopyPlatform; sx: number; sy: number; sr: number; depth: number }> = [];
  private raycaster = new THREE.Raycaster();
  private platformHitMeshes: Array<{ mesh: THREE.Mesh; platform: CanopyPlatform }> = [];
  private tmpVec = new THREE.Vector3();
  private tmpMat = new THREE.Matrix4();
  private tmpQuat = new THREE.Quaternion();
  private tmpScale = new THREE.Vector3(1, 1, 1);
  private upAxis = new THREE.Vector3(0, 1, 0);

  constructor(
    webglCanvas: HTMLCanvasElement,
    labelCanvas: HTMLCanvasElement,
    miniCanvas: HTMLCanvasElement,
  ) {
    this.webglCanvas = webglCanvas;
    this.labelCanvas = labelCanvas;
    const lctx = labelCanvas.getContext('2d');
    if (!lctx) throw new Error('Label overlay 2D context unavailable.');
    this.labelCtx = lctx;

    this.miniCanvas = miniCanvas;
    const mctx = miniCanvas.getContext('2d');
    if (!mctx) throw new Error('Minimap 2D context unavailable.');
    this.miniCtx = mctx;

    // WebGL Renderer tuned for crisp 60 FPS with zero shadow-map acne/swimming glitches
    this.renderer = new THREE.WebGLRenderer({
      canvas: webglCanvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    // Scene & Atmospheric Fog
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0c1b16');
    this.fog = new THREE.FogExp2('#10241d', 0.00058);
    this.scene.fog = this.fog;

    // Perspective 3D Camera (added to scene so first-person viewmodel children render)
    this.threeCamera = new THREE.PerspectiveCamera(72, 16 / 10, 1.8, 4600);
    this.scene.add(this.threeCamera);

    // Atmospheric 3D Sky Dome & Sun Disc (looks awesome when peering upward in First-Person!)
    const skyGeo = new THREE.SphereGeometry(3200, 24, 16);
    const skyPos = skyGeo.attributes.position;
    const skyColors = new Float32Array(skyPos.count * 3);
    const horizonCol = new THREE.Color('#274f42');
    const zenithCol = new THREE.Color('#13333d');
    const cTmp = new THREE.Color();
    for (let i = 0; i < skyPos.count; i++) {
      const ny = Math.max(0, Math.min(1, (skyPos.getY(i) + 400) / 2800));
      cTmp.copy(horizonCol).lerp(zenithCol, Math.pow(ny, 0.7));
      skyColors[i * 3] = cTmp.r;
      skyColors[i * 3 + 1] = cTmp.g;
      skyColors[i * 3 + 2] = cTmp.b;
    }
    skyGeo.setAttribute('color', new THREE.BufferAttribute(skyColors, 3));
    this.skyDome = new THREE.Mesh(
      skyGeo,
      new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false }),
    );
    this.scene.add(this.skyDome);

    this.sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(140, 16, 16),
      new THREE.MeshBasicMaterial({ color: '#fef08a', fog: false }),
    );
    this.sunDisc.position.set(1400, 1650, -900);
    this.scene.add(this.sunDisc);

    this.survivorFaceTex = createRobloxFaceTexture('survivor');
    this.zombieFaceTex = createRobloxFaceTexture('zombie');

    this.initFirstPersonViewmodels();

    // Crisp 3-point Stylized Forest Canopy Lighting (zero blurry/swimming shadow-map artifacts)
    this.hemiLight = new THREE.HemisphereLight('#c4f7e2', '#1b3025', 0.96);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff2cc', 1.65);
    this.sunLight.position.set(380, 680, 260);
    this.sunLight.castShadow = false;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    const rimLight = new THREE.DirectionalLight('#7dd3fc', 0.45);
    rimLight.position.set(-420, 280, -340);
    this.scene.add(rimLight);

    // Warm Mother Tree Campfire glow
    this.campfireLight = new THREE.PointLight('#fb923c', 380, 320, 1.4);
    this.campfireLight.position.set(42, 26 * ELEV_SCALE + 22, -30);
    this.scene.add(this.campfireLight);

    this.scene.add(this.worldGroup);
    this.scene.add(this.linksGroup);
    this.scene.add(this.blocksGroup);
    this.scene.add(this.stationsGroup);
    this.scene.add(this.nodesGroup);
    this.scene.add(this.dynamicGroup);
    this.scene.add(this.buildGroup);

    // 3D Block Placement Ghost Wireframe (OtterCraft-style block placement preview!)
    const ghostGeo = new THREE.BoxGeometry(BLOCK_GRID_XZ, BLOCK_GRID_Z * ELEV_SCALE, BLOCK_GRID_XZ);
    this.ghostBlockMesh = new THREE.LineSegments(
      new THREE.EdgesGeometry(ghostGeo),
      new THREE.LineBasicMaterial({ color: '#fde68a', transparent: true, opacity: 0.95 }),
    );
    this.ghostFillMesh = new THREE.Mesh(
      ghostGeo,
      new THREE.MeshBasicMaterial({ color: '#34d399', transparent: true, opacity: 0.25, depthWrite: false }),
    );
    this.ghostBlockMesh.visible = false;
    this.ghostFillMesh.visible = false;
    this.scene.add(this.ghostBlockMesh, this.ghostFillMesh);

    this.initWindParticles();
  }

  public toggleCameraMode(): CameraAngleMode {
    if (this.cameraMode === 'third_person') {
      this.cameraMode = 'first_person';
      this.lookPitch = Math.max(-0.6, Math.min(0.45, this.lookPitch));
    } else if (this.cameraMode === 'first_person') {
      this.cameraMode = 'isometric';
    } else {
      this.cameraMode = 'third_person';
      this.orbitDistance = Math.max(95, this.orbitDistance);
      this.lookPitch = -0.28;
    }
    return this.cameraMode;
  }

  /**
   * Roblox-style scroll wheel / pinch zoom: smoothly pulls in from 3rd-Person Orbit into First-Person and back!
   */
  public applyZoomDelta(delta: number): CameraAngleMode {
    if (this.cameraMode === 'isometric') {
      this.camera.zoom = Math.max(0.42, Math.min(1.55, this.camera.zoom + delta));
      return this.cameraMode;
    }

    if (this.cameraMode === 'first_person') {
      if (delta < -0.02) {
        this.cameraMode = 'third_person';
        this.orbitDistance = 68;
      }
      return this.cameraMode;
    }

    // third_person Roblox orbit zoom
    this.orbitDistance = Math.max(22, Math.min(280, this.orbitDistance - delta * 180));
    if (this.orbitDistance <= 30) {
      this.cameraMode = 'first_person';
    }
    return this.cameraMode;
  }

  public adjustLook(dYaw: number, dPitch: number): void {
    this.lookYaw = (this.lookYaw + dYaw) % (Math.PI * 2);
    const minP = this.cameraMode === 'first_person' ? -1.15 : -0.95;
    const maxP = this.cameraMode === 'first_person' ? 0.88 : 0.28;
    this.lookPitch = Math.max(minP, Math.min(maxP, this.lookPitch + dPitch));
  }

  public triggerMeleeSwing(): void {
    this.meleeSwingTimer = 0.28;
  }

  private initFirstPersonViewmodels(): void {
    this.threeCamera.add(this.fpRigRoot);

    // 1. Blocky Roblox-style first-person arm + climbing stick / crafted Branch Spear
    this.fpSleeveMat = new THREE.MeshStandardMaterial({ color: '#4ade80', roughness: 0.65 });
    const skinMat = new THREE.MeshStandardMaterial({ color: '#f6d2a4', roughness: 0.72 });
    const woodMat = new THREE.MeshStandardMaterial({ color: '#9c663b', roughness: 0.8 });
    const steelMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.65, roughness: 0.35 });

    const forearm = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.15, 3.0), this.fpSleeveMat);
    forearm.rotation.set(0.28, -0.18, 0.08);
    forearm.position.set(2.55, -2.35, -3.2);
    const hand = new THREE.Mesh(new THREE.BoxGeometry(1.12, 1.12, 1.25), skinMat);
    hand.rotation.set(0.28, -0.18, 0.08);
    hand.position.set(2.1, -1.72, -4.65);
    this.fpHandGroup.add(forearm, hand);

    // Default survival climbing stick
    this.fpStickMesh = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 6.0), woodMat);
    this.fpStickMesh.rotation.set(-0.36, -0.15, 0);
    this.fpStickMesh.position.set(1.85, -0.85, -6.0);
    this.fpHandGroup.add(this.fpStickMesh);

    // Crafted Branch Spear (longer shaft + strapped metal tip)
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 9.0), woodMat);
    shaft.rotation.set(-0.32, -0.12, 0);
    shaft.position.set(1.75, -0.55, -7.0);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.9, 4), steelMat);
    tip.rotation.set(-Math.PI * 0.5 - 0.32, 0, 0.12);
    tip.position.set(1.15, 1.15, -11.2);
    this.fpSpearGroup.add(shaft, tip);
    this.fpSpearGroup.visible = false;
    this.fpHandGroup.add(this.fpSpearGroup);
    this.fpRigRoot.add(this.fpHandGroup);

    // 2. First-Person Hang Glider Control Bar + Blocky Roblox Hands + Overhead Swept Wing Canopy!
    const barMat = new THREE.MeshStandardMaterial({ color: '#d6a26d', roughness: 0.7 });
    const gripBar = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 8.8, 8), barMat);
    gripBar.rotation.z = Math.PI / 2;
    gripBar.position.set(0, -2.4, -5.2);
    const strutL = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 6.2, 6), barMat);
    strutL.position.set(-2.3, 0.3, -5.2);
    strutL.rotation.z = -0.45;
    const strutR = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 6.2, 6), barMat);
    strutR.position.set(2.3, 0.3, -5.2);
    strutR.rotation.z = 0.45;
    const handL = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.0, 1.0), skinMat);
    const handR = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.0, 1.0), skinMat);
    handL.position.set(-2.6, -2.4, -5.2);
    handR.position.set(2.6, -2.4, -5.2);

    this.fpGliderWingMat = new THREE.MeshStandardMaterial({
      color: '#e7d5b5',
      roughness: 0.65,
      side: THREE.DoubleSide,
    });
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 7.5);
    wingShape.lineTo(14.5, -2.5);
    wingShape.lineTo(0, 0.5);
    wingShape.lineTo(-14.5, -2.5);
    wingShape.closePath();
    const wingGeo = new THREE.ShapeGeometry(wingShape);
    wingGeo.rotateX(Math.PI / 2 + 0.14);
    const wingMesh = new THREE.Mesh(wingGeo, this.fpGliderWingMat);
    wingMesh.position.set(0, 3.6, -6.2);

    this.fpGliderGroup.add(gripBar, strutL, strutR, handL, handR, wingMesh);
    this.fpGliderGroup.visible = false;
    this.fpRigRoot.add(this.fpGliderGroup);

    // 3. First-Person Zipline T-Handle Pulley overhead
    const pulleyWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.4, 12), steelMat);
    pulleyWheel.rotation.z = Math.PI / 2;
    pulleyWheel.position.set(0, 2.9, -4.6);
    const zipBar = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 4.6, 8), barMat);
    zipBar.rotation.z = Math.PI / 2;
    zipBar.position.set(0, 1.3, -4.6);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 1.7, 6), steelMat);
    stem.position.set(0, 2.1, -4.6);
    this.fpZipGroup.add(pulleyWheel, zipBar, stem);
    this.fpZipGroup.visible = false;
    this.fpRigRoot.add(this.fpZipGroup);

    this.fpRigRoot.visible = false;
  }

  public resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.camera.viewportW = w;
    this.camera.viewportH = h;

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);

    this.threeCamera.aspect = w / Math.max(1, h);
    this.threeCamera.updateProjectionMatrix();

    this.labelCanvas.width = Math.floor(w * dpr);
    this.labelCanvas.height = Math.floor(h * dpr);
    this.labelCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  public pickPlatformAtScreen(sx: number, sy: number): CanopyPlatform | null {
    // 1. Accurate 3D raycast against elevated platform collision disks
    const ndcX = (sx / this.camera.viewportW) * 2 - 1;
    const ndcY = -(sy / this.camera.viewportH) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.threeCamera);
    const hits = this.raycaster.intersectObjects(
      this.platformHitMeshes.map((p) => p.mesh),
      false,
    );
    if (hits.length > 0) {
      const found = this.platformHitMeshes.find((p) => p.mesh === hits[0].object);
      if (found) return found.platform;
    }

    // 2. Fallback to projected screen-space circles for generous tablet touch forgiveness
    for (const p of this.projectedPlatforms) {
      if (Math.hypot(sx - p.sx, sy - p.sy) <= p.sr + 22) {
        return p.platform;
      }
    }
    return null;
  }

  public updateCamera(localPlayer: PlayerState | undefined, dt: number): void {
    if (!localPlayer) return;
    const lerp = Math.min(1, dt * 6.5);
    const leadX = localPlayer.mode === 'gliding' ? localPlayer.vx * 0.45 : localPlayer.vx * 0.14;
    const leadY = localPlayer.mode === 'gliding' ? localPlayer.vy * 0.45 : localPlayer.vy * 0.14;
    this.camera.x += (localPlayer.x + leadX - this.camera.x) * lerp;
    this.camera.y += (localPlayer.y + leadY - this.camera.y) * lerp;
    this.camera.z += (localPlayer.z - this.camera.z) * Math.min(1, dt * 4.5);
  }

  public render(
    world: WorldState,
    localPlayerId: string | null,
    buildTool: BuildTool,
    timeSec: number,
    contextPromptLabel = '',
  ): void {
    if (this.builtSeed !== world.seed) {
      this.rebuildStaticWorld(world);
      this.builtSeed = world.seed;
    }

    const localPlayer = localPlayerId ? world.players[localPlayerId] : undefined;
    const inFirstPerson = Boolean(localPlayer) && this.cameraMode === 'first_person';

    // 1. Update Day/Dusk Lighting & Atmospheric Mist
    this.updateAtmosphere(world, timeSec);

    // 2. Update 3D Camera Position & Orientation
    const lookTarget = toThree(this.camera.x, this.camera.y, this.camera.z);
    const invZoom = 1 / Math.max(0.45, Math.min(1.55, this.camera.zoom));
    const glidePull = localPlayer?.mode === 'gliding' ? 1.24 : 1.0;

    if (inFirstPerson && localPlayer) {
      // Auto-align look yaw when clipping onto a downhill zipline
      if (localPlayer.mode === 'ziplining' && this.prevPlayerMode !== 'ziplining') {
        this.lookYaw = localPlayer.facing;
        this.lookPitch = -0.18;
      }
      this.prevPlayerMode = localPlayer.mode;

      const targetFov =
        localPlayer.mode === 'gliding' || localPlayer.mode === 'ziplining'
          ? 80
          : localPlayer.sprinting
            ? 76
            : 72;
      if (Math.abs(this.threeCamera.fov - targetFov) > 0.15) {
        this.threeCamera.fov += (targetFov - this.threeCamera.fov) * 0.16;
        this.threeCamera.updateProjectionMatrix();
      }

      const targetEyeY =
        localPlayer.mode === 'gliding' || localPlayer.mode === 'ziplining'
          ? 20
          : localPlayer.crouching
            ? 17.5
            : 27;
      this.currentEyeOffsetY += (targetEyeY - this.currentEyeOffsetY) * 0.2;

      const movingSpeed = Math.hypot(localPlayer.vx, localPlayer.vy);
      const bob =
        localPlayer.mode === 'walking' && movingSpeed > 12
          ? Math.sin(timeSec * (localPlayer.sprinting ? 14 : 9.5)) * (localPlayer.crouching ? 0.65 : 1.35)
          : 0;

      const eye = toThree(localPlayer.x, localPlayer.y, localPlayer.z);
      eye.y += this.currentEyeOffsetY + bob;

      const cosP = Math.cos(this.lookPitch);
      const dirX = Math.cos(this.lookYaw) * cosP;
      const dirY = Math.sin(this.lookPitch);
      const dirZ = Math.sin(this.lookYaw) * cosP;

      // Subtle horizon roll while banking on the Hang Glider
      const bankRoll = localPlayer.mode === 'gliding' ? -localPlayer.bankAngle * 0.18 : 0;
      this.threeCamera.up.set(
        -Math.sin(this.lookYaw) * Math.sin(bankRoll),
        Math.cos(bankRoll),
        Math.cos(this.lookYaw) * Math.sin(bankRoll),
      );
      this.threeCamera.position.copy(eye);
      this.threeCamera.lookAt(eye.x + dirX * 140, eye.y + dirY * 140, eye.z + dirZ * 140);

      // Keep sky dome centered on viewer
      this.skyDome.position.copy(eye);

      // Animate First-Person Viewmodel (Hands/Spear, Glider Wing, or Zipline Pulley)
      this.updateFirstPersonViewmodel(localPlayer, timeSec);
    } else {
      this.fpRigRoot.visible = false;
      this.threeCamera.up.set(0, 1, 0);
      this.skyDome.position.copy(lookTarget);

      if (!localPlayer || this.cameraMode === 'isometric') {
        const targetFov = 46;
        if (Math.abs(this.threeCamera.fov - targetFov) > 0.2) {
          this.threeCamera.fov += (targetFov - this.threeCamera.fov) * 0.15;
          this.threeCamera.updateProjectionMatrix();
        }
        this.threeCamera.position.set(
          lookTarget.x + 12 * invZoom,
          lookTarget.y + 310 * invZoom * glidePull,
          lookTarget.z + 335 * invZoom * glidePull,
        );
        this.threeCamera.lookAt(lookTarget.x, lookTarget.y + 4, lookTarget.z);
      } else {
        // Classic Roblox 3rd-Person Orbit Camera around the animated survivor!
        const targetFov = localPlayer.mode === 'gliding' || localPlayer.mode === 'ziplining' ? 68 : 60;
        if (Math.abs(this.threeCamera.fov - targetFov) > 0.2) {
          this.threeCamera.fov += (targetFov - this.threeCamera.fov) * 0.16;
          this.threeCamera.updateProjectionMatrix();
        }
        const pivot = toThree(localPlayer.x, localPlayer.y, localPlayer.z);
        pivot.y += 23;
        const dist = this.orbitDistance * glidePull;
        const cosP = Math.cos(this.lookPitch);
        const camX = pivot.x - Math.cos(this.lookYaw) * cosP * dist;
        const camY = Math.max(20, pivot.y - Math.sin(this.lookPitch) * dist);
        const camZ = pivot.z - Math.sin(this.lookYaw) * cosP * dist;
        this.threeCamera.position.set(camX, camY, camZ);
        this.threeCamera.lookAt(pivot.x, pivot.y + 3, pivot.z);
        this.skyDome.position.copy(pivot);
      }
    }

    // Keep directional shadow frustum centered near player
    this.sunLight.position.set(lookTarget.x + 320, lookTarget.y + 520, lookTarget.z + 220);
    this.sunLight.target.position.copy(lookTarget);

    // 3. Sync dynamic 3D world entities
    this.syncLinks(world, timeSec);
    this.syncPlacedBlocks(world);
    this.syncBlockGhost(world, localPlayer, buildTool);
    this.syncStations(world, timeSec);
    this.syncNodes(world, timeSec);
    this.syncThermals(timeSec);
    this.syncZombies(world, timeSec);
    this.syncPlayers(world, localPlayerId, timeSec, inFirstPerson);
    this.syncPacksAndDecoys(world, timeSec);
    this.syncBuildOverlay(world, localPlayer, buildTool);
    this.updateWindParticles(world, lookTarget, timeSec);

    // 4. Render WebGL 3D Scene
    this.renderer.render(this.scene, this.threeCamera);

    // 5. Render Crisp Projected 2D Labels, First-Person Reticle & Minimap
    this.renderProjectedLabels(world, localPlayerId, buildTool, timeSec, inFirstPerson, contextPromptLabel);
    this.renderMinimap(world, localPlayerId);
  }

  private updateFirstPersonViewmodel(player: PlayerState, timeSec: number): void {
    this.fpRigRoot.visible = true;
    this.fpSleeveMat.color.set(player.color);

    const gliding = player.mode === 'gliding';
    const zipping = player.mode === 'ziplining';
    const walking = !gliding && !zipping;

    this.fpHandGroup.visible = walking;
    this.fpGliderGroup.visible = gliding;
    this.fpZipGroup.visible = zipping;

    if (walking) {
      this.fpStickMesh.visible = !player.hasBranchSpear;
      this.fpSpearGroup.visible = player.hasBranchSpear;

      const moving = Math.hypot(player.vx, player.vy) > 12;
      const swayX = moving ? Math.cos(timeSec * (player.sprinting ? 13 : 8.5)) * 0.22 : Math.sin(timeSec * 1.8) * 0.05;
      const swayY = moving ? Math.abs(Math.sin(timeSec * (player.sprinting ? 13 : 8.5))) * 0.24 : Math.cos(timeSec * 1.6) * 0.04;

      if (this.meleeSwingTimer > 0) {
        this.meleeSwingTimer = Math.max(0, this.meleeSwingTimer - 0.016);
      }
      const thrust = Math.sin((this.meleeSwingTimer / 0.28) * Math.PI) * 2.6;
      this.fpHandGroup.position.set(swayX, -swayY, -thrust);
    } else if (gliding) {
      this.fpGliderWingMat.color.set(player.gliderTier === 2 ? '#0284c7' : '#e7d5b5');
      this.fpGliderGroup.rotation.z = -player.bankAngle * 0.22;
      this.fpGliderGroup.position.y = Math.sin(timeSec * 4) * 0.14;
    } else if (zipping) {
      this.fpZipGroup.position.x = Math.sin(timeSec * 24) * 0.08;
      this.fpZipGroup.position.y = Math.cos(timeSec * 28) * 0.06;
    }
  }

  private updateAtmosphere(world: WorldState, timeSec: number): void {
    const daylight = Math.sin(world.timeOfDay * Math.PI * 2 - Math.PI * 0.15);
    const dusk = Math.max(0, Math.min(1, (0.35 - daylight) / 1.15));

    const daySky = new THREE.Color('#18362c');
    const duskSky = new THREE.Color('#0a141c');
    const sky = daySky.lerp(duskSky, dusk);
    this.scene.background = sky;
    this.fog.color.copy(sky);
    this.fog.density = 0.00052 + dusk * 0.00032;

    this.sunLight.intensity = 1.85 - dusk * 0.95;
    this.sunLight.color.setHSL(0.11 - dusk * 0.04, 0.72, 0.88 - dusk * 0.25);
    this.hemiLight.intensity = 0.96 - dusk * 0.38;

    // Flickering Mother Tree campfire
    const hasFire = world.stations.some((s) => s.builtKind === 'campfire');
    this.campfireLight.intensity = hasFire
      ? 340 + Math.sin(timeSec * 11) * 55 + Math.cos(timeSec * 17) * 28
      : 0;
  }

  private rebuildStaticWorld(world: WorldState): void {
    this.clearGroup(this.worldGroup);
    this.clearGroup(this.linksGroup);
    this.clearGroup(this.blocksGroup);
    this.clearGroup(this.stationsGroup);
    this.clearGroup(this.nodesGroup);
    this.clearGroup(this.dynamicGroup);
    this.clearGroup(this.buildGroup);

    this.linkMeshes.clear();
    this.blockMeshes.clear();
    this.stationMeshes.clear();
    this.nodeMeshes.clear();
    this.playerRigs.clear();
    this.crawlerRigs.clear();
    this.packMeshes.clear();
    this.decoyMeshes.clear();
    this.thermalRigs = [];
    this.platformHitMeshes = [];
    this.floorHordeMesh = null;
    this.lastBuildKey = '';

    // 1. Forest Floor Plane + Ruined Overgrown Pre-Apocalypse Highway
    const floorGeo = new THREE.CircleGeometry(WORLD_RADIUS + 420, 64);
    const floorMat = new THREE.MeshStandardMaterial({
      color: '#112119',
      roughness: 0.96,
      metalness: 0.02,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.receiveShadow = true;
    this.worldGroup.add(floorMesh);

    // Translucent low spore-mist veil above the zombie floor (z ~ 2.8m)
    const mistGeo = new THREE.CircleGeometry(WORLD_RADIUS + 180, 48);
    const mistMat = new THREE.MeshBasicMaterial({
      color: '#1d3c30',
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    const mistMesh = new THREE.Mesh(mistGeo, mistMat);
    mistMesh.rotation.x = -Math.PI / 2;
    mistMesh.position.y = 22;
    this.worldGroup.add(mistMesh);

    // Overgrown cracked highway ribbon across the floor (polygonOffset prevents floor Z-fighting)
    const roadGeo = new THREE.PlaneGeometry(WORLD_RADIUS * 2.1, 78);
    const roadMat = new THREE.MeshStandardMaterial({
      color: '#232b28',
      roughness: 0.92,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const road = new THREE.Mesh(roadGeo, roadMat);
    road.rotation.x = -Math.PI / 2;
    road.rotation.z = 0.24;
    road.position.set(0, 1.4, 40);
    this.worldGroup.add(road);

    // Dashed faded highway divider lines + rusted car wrecks
    const dashGeo = new THREE.PlaneGeometry(34, 4);
    const dashMat = new THREE.MeshBasicMaterial({
      color: '#a89143',
      transparent: true,
      opacity: 0.35,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const wreckGeo = new THREE.BoxGeometry(26, 12, 14);
    const wreckMat = new THREE.MeshStandardMaterial({ color: '#4c382e', roughness: 0.85 });
    for (let i = -18; i <= 18; i++) {
      const d = new THREE.Mesh(dashGeo, dashMat);
      d.rotation.x = -Math.PI / 2;
      d.rotation.z = 0.24;
      const dist = i * 95;
      d.position.set(Math.cos(0.24) * dist, 1.8, 40 - Math.sin(0.24) * dist);
      this.worldGroup.add(d);

      if (i % 5 === 0 && i !== 0) {
        const wreck = new THREE.Mesh(wreckGeo, wreckMat);
        wreck.position.set(
          Math.cos(0.24) * dist + 14,
          6,
          40 - Math.sin(0.24) * dist + 18,
        );
        wreck.rotation.y = 0.24 + (i % 2 === 0 ? 0.35 : -0.4);
        this.worldGroup.add(wreck);
      }
    }

    // Perimeter danger fog ring
    const borderGeo = new THREE.RingGeometry(WORLD_RADIUS - 8, WORLD_RADIUS + 8, 96);
    const borderMat = new THREE.MeshBasicMaterial({
      color: '#fb7185',
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
    });
    const border = new THREE.Mesh(borderGeo, borderMat);
    border.rotation.x = -Math.PI / 2;
    border.position.y = 6;
    this.worldGroup.add(border);

    // 2. Build all 3D Trees & Canopies
    const treeById = new Map<string, TreeEntity>(world.trees.map((t) => [t.id, t]));
    const motherTree = treeById.get('tree_mother');
    if (motherTree) {
      this.buildMotherTreeBaseMesh(motherTree);
    }

    for (const plat of world.platforms) {
      const tree = treeById.get(plat.treeId);
      if (!tree) continue;
      this.buildCanopyPlatformMesh(world, tree, plat);
    }

    // 3. Build 3D Thermal Updraft Columns
    for (const th of world.thermals) {
      this.buildThermalMesh(th);
    }
  }

  private buildMotherTreeBaseMesh(tree: TreeEntity): void {
    const barkMat = new THREE.MeshStandardMaterial({
      color: '#4e2c1d',
      roughness: 0.92,
      flatShading: true,
    });

    // Colossal fluted redwood main trunk (stopped cleanly below Main Deck planks to prevent Z-fighting)
    const trunkH = 26 * ELEV_SCALE - 10;
    const trunkGeo = new THREE.CylinderGeometry(
      tree.trunkRadius * 0.85,
      tree.trunkRadius * 1.4,
      trunkH,
      12,
      1,
      true,
    );
    const trunk = new THREE.Mesh(trunkGeo, barkMat);
    trunk.position.set(tree.x, trunkH * 0.5, tree.y);
    this.worldGroup.add(trunk);

    // 6 Giant Root Buttresses gripping the zombie forest floor
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const rootGeo = new THREE.ConeGeometry(28, 120, 5);
      const root = new THREE.Mesh(rootGeo, barkMat);
      root.position.set(
        tree.x + Math.cos(a) * (tree.trunkRadius * 1.25),
        46,
        tree.y + Math.sin(a) * (tree.trunkRadius * 1.25),
      );
      root.rotation.z = -Math.cos(a) * 0.36;
      root.rotation.x = Math.sin(a) * 0.36;
      this.worldGroup.add(root);
    }

    // Giant angled boughs supporting East Dock, West Dock, and High Launch Crown cleanly from underneath
    const limbSegments: Array<[THREE.Vector3, THREE.Vector3, number, number]> = [
      [toThree(0, 0, 10.5), toThree(134, 82, 13.8), 14, 22],
      [toThree(0, 0, 10.5), toThree(-136, 58, 13.8), 14, 22],
      [toThree(0, -30, 21.5), toThree(0, -124, 33.8), 15, 23],
    ];
    for (const [start, end, rTop, rBot] of limbSegments) {
      const dir = new THREE.Vector3().subVectors(end, start);
      const len = dir.length();
      const limbGeo = new THREE.CylinderGeometry(rTop, rBot, len, 8, 1, true);
      const limb = new THREE.Mesh(limbGeo, barkMat);
      limb.position.copy(start).addScaledVector(dir, 0.5);
      limb.quaternion.setFromUnitVectors(this.upAxis, dir.clone().normalize());
      this.worldGroup.add(limb);
    }
  }

  private buildCanopyPlatformMesh(
    world: WorldState,
    tree: TreeEntity,
    plat: CanopyPlatform,
  ): void {
    const platY = plat.z * ELEV_SCALE;

    // 1. Trunk for surrounding trees (recessed -10 units inside canopy & open-ended so it NEVER Z-fights the green top!)
    if (plat.tier !== 'mother') {
      const barkCol = plat.tier === 'low_ruin' ? '#3f352e' : '#533322';
      const barkMat = new THREE.MeshStandardMaterial({
        color: barkCol,
        roughness: 0.94,
        flatShading: true,
      });
      const trunkH = Math.max(8, platY - 10);
      const trunkGeo = new THREE.CylinderGeometry(
        tree.trunkRadius * 0.78,
        tree.trunkRadius * 1.35,
        trunkH,
        8,
        1,
        true,
      );
      const trunk = new THREE.Mesh(trunkGeo, barkMat);
      trunk.position.set(plat.x, trunkH * 0.5, plat.y);
      this.worldGroup.add(trunk);
    }

    // 2. Sculpted 3D Foliage Canopy Cluster
    const group = new THREE.Group();
    group.position.set(plat.x, platY, plat.y);

    const canopyCol = new THREE.Color().setHSL(
      tree.foliageHue / 360,
      plat.tier === 'low_ruin' ? 0.34 : 0.52,
      plat.tier === 'low_ruin' ? 0.25 : plat.tier === 'high' ? 0.35 : 0.3,
    );
    const foliageMat = new THREE.MeshStandardMaterial({
      color: canopyCol,
      roughness: 0.85,
      flatShading: true,
    });
    const darkFoliageMat = new THREE.MeshStandardMaterial({
      color: canopyCol.clone().multiplyScalar(0.72),
      roughness: 0.9,
      flatShading: true,
    });

    // Main playable top canopy crown disk
    const crownGeo = new THREE.CylinderGeometry(plat.radius * 0.96, plat.radius * 1.04, 15, 14);
    const crown = new THREE.Mesh(crownGeo, foliageMat);
    crown.position.y = -7.5;
    crown.receiveShadow = true;
    crown.castShadow = true;
    group.add(crown);

    // Surrounding stylized low-poly 3D foliage puffs
    const puffs = plat.tier === 'mother' ? 12 : 8;
    const puffGeo = new THREE.DodecahedronGeometry(plat.radius * 0.34, 0);
    for (let i = 0; i < puffs; i++) {
      const a = (i / puffs) * Math.PI * 2 + (tree.foliageSeed % 7) * 0.25;
      const puff = new THREE.Mesh(puffGeo, i % 2 === 0 ? foliageMat : darkFoliageMat);
      puff.position.set(
        Math.cos(a) * plat.radius * 0.78,
        -12 + ((i % 3) - 1) * 4,
        Math.sin(a) * plat.radius * 0.78,
      );
      puff.scale.set(1.15, 0.62, 1.15);
      puff.rotation.y = a;
      puff.castShadow = true;
      group.add(puff);
    }

    // 3. Mother Tree Timber Plank Deck & Guardrail Posts
    if (plat.tier === 'mother') {
      const deckGeo = new THREE.CylinderGeometry(plat.radius * 0.85, plat.radius * 0.87, 5, 20);
      const deckMat = new THREE.MeshStandardMaterial({
        color: '#8f5a34',
        roughness: 0.82,
      });
      const deck = new THREE.Mesh(deckGeo, deckMat);
      deck.position.y = 1.2;
      deck.receiveShadow = true;
      group.add(deck);

      // Concentric outer wood rim
      const rimGeo = new THREE.TorusGeometry(plat.radius * 0.84, 2.2, 6, 28);
      const rimMat = new THREE.MeshStandardMaterial({ color: '#cfa16d', roughness: 0.75 });
      const rim = new THREE.Mesh(rimGeo, rimMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.y = 4.2;
      group.add(rim);

      // Wooden railing posts around perimeter
      const postGeo = new THREE.CylinderGeometry(2.1, 2.4, 14, 6);
      const postCount = Math.max(8, Math.round(plat.radius / 8));
      for (let i = 0; i < postCount; i++) {
        const a = (i / postCount) * Math.PI * 2;
        const post = new THREE.Mesh(postGeo, rimMat);
        post.position.set(
          Math.cos(a) * plat.radius * 0.83,
          9,
          Math.sin(a) * plat.radius * 0.83,
        );
        group.add(post);
      }

      // Glowing amber Trunk Spiral Stair Kiosks
      const stairMat = new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: '#b45309',
        emissiveIntensity: 0.5,
      });
      for (const targetId of plat.stairsTo) {
        const target = world.platforms.find((p) => p.id === targetId);
        if (!target) continue;
        const a = Math.atan2(target.y - plat.y, target.x - plat.x);
        const r = Math.max(16, plat.radius - 20);
        const kiosk = new THREE.Mesh(new THREE.CylinderGeometry(10, 12, 6, 8), stairMat);
        kiosk.position.set(Math.cos(a) * r, 6, Math.sin(a) * r);
        group.add(kiosk);
      }
    }

    // 4. Low-Ruin danger rim & 3D ruined pre-apocalypse props
    if (plat.tier === 'low_ruin') {
      const warnGeo = new THREE.RingGeometry(plat.radius * 0.94, plat.radius * 1.03, 28);
      const warnMat = new THREE.MeshBasicMaterial({
        color: '#fb7185',
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
      });
      const warn = new THREE.Mesh(warnGeo, warnMat);
      warn.rotation.x = -Math.PI / 2;
      warn.position.y = 1.8;
      group.add(warn);

      const rustMat = new THREE.MeshStandardMaterial({ color: '#785a49', roughness: 0.88, metalness: 0.35 });
      const concreteMat = new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.92 });
      if (tree.ruinProps === 'radio_tower') {
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(2, 5, 58, 4), rustMat);
        mast.position.set(-plat.radius * 0.35, 28, -plat.radius * 0.2);
        mast.rotation.z = 0.16;
        group.add(mast);
      } else if (tree.ruinProps === 'overpass') {
        const slab = new THREE.Mesh(new THREE.BoxGeometry(plat.radius * 0.9, 7, 22), concreteMat);
        slab.position.set(0, 5, -plat.radius * 0.25);
        slab.rotation.set(0.12, 0.4, -0.08);
        group.add(slab);
      } else {
        // Billboard / Watchpost rusted frame
        const post1 = new THREE.Mesh(new THREE.BoxGeometry(4, 34, 4), rustMat);
        const post2 = new THREE.Mesh(new THREE.BoxGeometry(4, 34, 4), rustMat);
        const board = new THREE.Mesh(new THREE.BoxGeometry(44, 18, 3), concreteMat);
        post1.position.set(-18, 17, -plat.radius * 0.32);
        post2.position.set(18, 17, -plat.radius * 0.32);
        board.position.set(0, 26, -plat.radius * 0.32);
        group.add(post1, post2, board);
      }
    }

    // 5. Invisible Raycast Hit Disk for pinpoint Build-Mode tapping
    const hitMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(plat.radius * 1.08, plat.radius * 1.08, 10, 16),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hitMesh.position.y = 2;
    group.add(hitMesh);
    this.platformHitMeshes.push({ mesh: hitMesh, platform: plat });

    this.worldGroup.add(group);
  }

  private buildThermalMesh(zone: ThermalZone): void {
    const group = new THREE.Group();
    const rings: THREE.Mesh[] = [];
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#7dd3fc',
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });

    for (let i = 0; i < 5; i++) {
      const torus = new THREE.Mesh(
        new THREE.TorusGeometry(zone.radius * (0.55 + i * 0.08), 1.8, 6, 28, Math.PI * 1.45),
        ringMat.clone(),
      );
      torus.rotation.x = Math.PI / 2;
      group.add(torus);
      rings.push(torus);
    }

    group.position.set(zone.x, 0, zone.y);
    this.worldGroup.add(group);
    this.thermalRigs.push({ group, rings, zone });
  }

  private syncThermals(timeSec: number): void {
    for (const rig of this.thermalRigs) {
      const maxH = rig.zone.maxZ * ELEV_SCALE;
      const minH = 4 * ELEV_SCALE;
      rig.rings.forEach((ring, i) => {
        const frac = (timeSec * 0.36 + i / rig.rings.length + rig.zone.phase * 0.1) % 1;
        ring.position.y = minH + frac * (maxH - minH);
        ring.rotation.z = timeSec * 1.6 + i * 1.2;
        const scale = 0.6 + frac * 0.45;
        ring.scale.set(scale, scale, 1);
        (ring.material as THREE.MeshBasicMaterial).opacity = Math.sin(frac * Math.PI) * 0.42;
      });
    }
  }

  private syncLinks(world: WorldState, timeSec: number): void {
    const activeIds = new Set(world.links.map((l) => l.id));
    for (const [id, entry] of this.linkMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.linksGroup.remove(entry.group);
        this.linkMeshes.delete(id);
      }
    }

    for (const link of world.links) {
      let entry = this.linkMeshes.get(link.id);
      if (!entry) {
        entry = this.createLink3D(link);
        this.linkMeshes.set(link.id, entry);
        this.linksGroup.add(entry.group);
      }

      // Animate glowing downhill pulley pulses along ziplines
      if (link.kind === 'zipline' && entry.pulses) {
        const start = toThree(link.ax, link.ay, link.az).add(new THREE.Vector3(0, 14, 0));
        const end = toThree(link.bx, link.by, link.bz).add(new THREE.Vector3(0, 10, 0));
        entry.pulses.forEach((orb, idx) => {
          const t = (timeSec * 0.55 + idx / entry!.pulses!.length) % 1;
          orb.position.lerpVectors(start, end, t);
        });
      }
    }
  }

  private createLink3D(link: LinkStructure): { group: THREE.Group; pulses?: THREE.Mesh[]; link: LinkStructure } {
    const group = new THREE.Group();
    const pA = toThree(link.ax, link.ay, link.az);
    const pB = toThree(link.bx, link.by, link.bz);

    if (link.kind === 'bridge') {
      const span = pA.distanceTo(pB);
      const planks = Math.max(8, Math.floor(span / 16));
      const plankMat = new THREE.MeshStandardMaterial({ color: '#9c663b', roughness: 0.85 });
      const plankGeo = new THREE.BoxGeometry(24, 3, 9);
      const dirFlat = new THREE.Vector3(pB.x - pA.x, 0, pB.z - pA.z).normalize();
      const yaw = Math.atan2(dirFlat.x, dirFlat.z);
      const right = new THREE.Vector3(-dirFlat.z, 0, dirFlat.x);

      const leftRopePts: THREE.Vector3[] = [];
      const rightRopePts: THREE.Vector3[] = [];

      for (let i = 0; i <= planks; i++) {
        const t = i / planks;
        const pos = new THREE.Vector3().lerpVectors(pA, pB, t);
        const sag = Math.sin(t * Math.PI) * Math.min(12, span * 0.045);
        pos.y += 4.2 - sag;

        const plank = new THREE.Mesh(plankGeo, plankMat);
        plank.position.copy(pos);
        plank.rotation.y = yaw;
        group.add(plank);

        leftRopePts.push(pos.clone().addScaledVector(right, -12).add(new THREE.Vector3(0, 10, 0)));
        rightRopePts.push(pos.clone().addScaledVector(right, 12).add(new THREE.Vector3(0, 10, 0)));
      }

      const ropeMat = new THREE.MeshStandardMaterial({ color: '#d9b578', roughness: 0.8 });
      for (const pts of [leftRopePts, rightRopePts]) {
        const curve = new THREE.CatmullRomCurve3(pts);
        const rope = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 1.3, 5, false), ropeMat);
        group.add(rope);
      }

      // Bridge end posts
      const postGeo = new THREE.CylinderGeometry(2.5, 3, 18, 6);
      for (const endpoint of [pA, pB]) {
        for (const side of [-12, 12]) {
          const post = new THREE.Mesh(postGeo, plankMat);
          post.position.copy(endpoint).addScaledVector(right, side).add(new THREE.Vector3(0, 9, 0));
          group.add(post);
        }
      }

      return { group, link };
    }

    // Downhill Zipline: launch post, landing post, taut glowing 3D cable, animated downhill pulses
    const postMat = new THREE.MeshStandardMaterial({ color: '#784828', roughness: 0.85 });
    const startPost = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4, 24, 6), postMat);
    startPost.position.copy(pA).add(new THREE.Vector3(0, 11, 0));
    const endPost = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 3.5, 18, 6), postMat);
    endPost.position.copy(pB).add(new THREE.Vector3(0, 8, 0));
    group.add(startPost, endPost);

    const cableStart = pA.clone().add(new THREE.Vector3(0, 14, 0));
    const cableEnd = pB.clone().add(new THREE.Vector3(0, 10, 0));
    const cableCurve = new THREE.LineCurve3(cableStart, cableEnd);
    const cableMat = new THREE.MeshStandardMaterial({
      color: link.isSteel ? '#7dd3fc' : '#bef264',
      emissive: link.isSteel ? '#0284c7' : '#4d7c0f',
      emissiveIntensity: 0.55,
      metalness: link.isSteel ? 0.6 : 0.1,
    });
    const cable = new THREE.Mesh(new THREE.TubeGeometry(cableCurve, 4, link.isSteel ? 2.1 : 1.7, 6, false), cableMat);
    group.add(cable);

    // Launch anchor halo ring
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(11, 1.5, 6, 18),
      new THREE.MeshBasicMaterial({ color: link.isSteel ? '#38bdf8' : '#a3e635' }),
    );
    halo.rotation.x = Math.PI / 2;
    halo.position.copy(pA).add(new THREE.Vector3(0, 4.5, 0));
    group.add(halo);

    // 3 glowing downhill directional markers
    const pulses: THREE.Mesh[] = [];
    const pulseMat = new THREE.MeshBasicMaterial({ color: link.isSteel ? '#e0f2fe' : '#ecfccb' });
    for (let i = 0; i < 3; i++) {
      const orb = new THREE.Mesh(new THREE.SphereGeometry(3.4, 8, 8), pulseMat);
      group.add(orb);
      pulses.push(orb);
    }

    return { group, pulses, link };
  }

  /**
   * Computes the exact snapped 3D grid coordinate ahead of the player for OtterCraft-style block placement.
   */
  public getBlockPlacementTarget(player: PlayerState): { x: number; y: number; z: number } {
    const yaw = this.cameraMode === 'isometric' ? player.facing : this.lookYaw;
    const pitchBoost = this.cameraMode === 'first_person' ? Math.sin(this.lookPitch) * 6 : 0;
    const reach = 58;
    const rawX = player.x + Math.cos(yaw) * reach;
    const rawY = player.y + Math.sin(yaw) * reach;
    const rawZ = Math.max(4, player.z + pitchBoost);
    return {
      x: Math.round(rawX / BLOCK_GRID_XZ) * BLOCK_GRID_XZ,
      y: Math.round(rawY / BLOCK_GRID_XZ) * BLOCK_GRID_XZ,
      z: Math.round(rawZ / BLOCK_GRID_Z) * BLOCK_GRID_Z,
    };
  }

  /**
   * Finds the placed block directly in front of the player within reach for Left-Click breaking.
   */
  public findAimedPlacedBlock(world: WorldState, player: PlayerState): PlacedBlock | null {
    const yaw = this.cameraMode === 'isometric' ? player.facing : this.lookYaw;
    const fx = Math.cos(yaw);
    const fy = Math.sin(yaw);
    let best: PlacedBlock | null = null;
    let bestScore = Infinity;

    for (const blk of world.placedBlocks ?? []) {
      const dx = blk.x - player.x;
      const dy = blk.y - player.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 130 || Math.abs(blk.z - player.z) > 6.5) continue;
      const dot = dist > 0.1 ? (dx * fx + dy * fy) / dist : 1;
      if (dot < 0.35 && dist > 32) continue;
      const score = dist - dot * 30;
      if (score < bestScore) {
        bestScore = score;
        best = blk;
      }
    }
    return best;
  }

  /**
   * Picks the valid Bridge or Zipline target tree closest to the center crosshair.
   */
  public pickAimedBuildPlatform(
    world: WorldState,
    player: PlayerState,
    tool: 'bridge' | 'zipline_vine' | 'zipline_steel',
  ): CanopyPlatform | null {
    if (!player.currentPlatformId) return null;
    const kind = tool === 'bridge' ? 'bridge' : 'zipline';
    const useSteel = tool === 'zipline_steel';
    const cx = this.camera.viewportW * 0.5;
    const cy = this.camera.viewportH * 0.5;

    let best: CanopyPlatform | null = null;
    let bestDist = Infinity;

    for (const plat of world.platforms) {
      if (plat.id === player.currentPlatformId) continue;
      const check = validateLinkPlacement(world, kind, player.currentPlatformId, plat.id, useSteel);
      if (!check.ok) continue;
      const sp = this.projectToScreen(plat.x, plat.y, plat.z, 8);
      if (!sp.visible) continue;
      const d = Math.hypot(sp.x - cx, sp.y - cy);
      if (d < bestDist) {
        bestDist = d;
        best = plat;
      }
    }
    return best;
  }

  private syncPlacedBlocks(world: WorldState): void {
    const blocks = world.placedBlocks ?? [];
    const activeIds = new Set(blocks.map((b) => b.id));
    for (const [id, mesh] of this.blockMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.blocksGroup.remove(mesh);
        this.blockMeshes.delete(id);
      }
    }

    for (const blk of blocks) {
      if (this.blockMeshes.has(blk.id)) continue;
      const group = this.createPlacedBlock3D(blk);
      this.blockMeshes.set(blk.id, group);
      this.blocksGroup.add(group);
    }
  }

  private createPlacedBlock3D(blk: PlacedBlock): THREE.Group {
    const g = new THREE.Group();
    const baseY = blk.z * ELEV_SCALE;
    g.position.set(blk.x, baseY, blk.y);

    const woodMat = new THREE.MeshStandardMaterial({ color: '#9c663b', roughness: 0.8 });
    const trimMat = new THREE.MeshStandardMaterial({ color: '#cfa16d', roughness: 0.72 });
    const vineMat = new THREE.MeshStandardMaterial({ color: '#4d7c0f', roughness: 0.85 });

    if (blk.kind === 'plank') {
      const h = BLOCK_GRID_Z * ELEV_SCALE * 0.42;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(BLOCK_GRID_XZ, h, BLOCK_GRID_XZ), woodMat);
      slab.position.y = h * 0.5;
      slab.castShadow = true;
      slab.receiveShadow = true;
      const rim = new THREE.Mesh(
        new THREE.BoxGeometry(BLOCK_GRID_XZ + 0.8, 2.2, BLOCK_GRID_XZ + 0.8),
        trimMat,
      );
      rim.position.y = h - 0.5;
      g.add(slab, rim);
    } else {
      // Sturdy treehouse log barricade block
      const h = BLOCK_GRID_Z * ELEV_SCALE;
      const core = new THREE.Mesh(new THREE.BoxGeometry(BLOCK_GRID_XZ - 2, h, BLOCK_GRID_XZ - 2), woodMat);
      core.position.y = h * 0.5;
      core.castShadow = true;
      core.receiveShadow = true;
      const band = new THREE.Mesh(new THREE.BoxGeometry(BLOCK_GRID_XZ, 4, BLOCK_GRID_XZ), vineMat);
      band.position.y = h * 0.55;
      g.add(core, band);
    }
    return g;
  }

  private syncBlockGhost(
    world: WorldState,
    localPlayer: PlayerState | undefined,
    buildTool: BuildTool,
  ): void {
    const isBlockTool = buildTool === 'block_plank' || buildTool === 'block_barricade';
    if (!isBlockTool || !localPlayer || localPlayer.mode !== 'walking') {
      this.ghostBlockMesh.visible = false;
      this.ghostFillMesh.visible = false;
      return;
    }
    const target = this.getBlockPlacementTarget(localPlayer);
    const scaleY = buildTool === 'block_plank' ? 0.42 : 1.0;
    const h = BLOCK_GRID_Z * ELEV_SCALE * scaleY;
    const yCenter = target.z * ELEV_SCALE + h * 0.5;

    const occupied = (world.placedBlocks ?? []).some(
      (b) =>
        Math.abs(b.x - target.x) < 1 &&
        Math.abs(b.y - target.y) < 1 &&
        Math.abs(b.z - target.z) < 0.5,
    );
    (this.ghostFillMesh.material as THREE.MeshBasicMaterial).color.set(occupied ? '#fb7185' : '#34d399');

    this.ghostBlockMesh.scale.set(1, scaleY, 1);
    this.ghostFillMesh.scale.set(1, scaleY, 1);
    this.ghostBlockMesh.position.set(target.x, yCenter, target.y);
    this.ghostFillMesh.position.set(target.x, yCenter, target.y);
    this.ghostBlockMesh.visible = true;
    this.ghostFillMesh.visible = true;
  }

  private syncStations(world: WorldState, timeSec: number): void {
    for (const pad of world.stations) {
      const existing = this.stationMeshes.get(pad.id);
      if (!existing || existing.kind !== pad.builtKind) {
        if (existing) this.stationsGroup.remove(existing.group);
        const group = this.createStation3D(pad);
        this.stationsGroup.add(group);
        this.stationMeshes.set(pad.id, { kind: pad.builtKind, group });
      }

      // Animate campfire flame or beacon spin
      const current = this.stationMeshes.get(pad.id);
      if (current && pad.builtKind === 'campfire') {
        const flame = current.group.getObjectByName('flame');
        if (flame) {
          flame.scale.setScalar(0.9 + Math.sin(timeSec * 13) * 0.16);
          flame.rotation.y = timeSec * 4;
        }
      } else if (current && pad.builtKind === 'lookout_beacon') {
        const orb = current.group.getObjectByName('beacon_orb');
        if (orb) {
          orb.scale.setScalar(1 + Math.sin(timeSec * 5) * 0.22);
        }
      }
    }
  }

  private createStation3D(pad: StationPad): THREE.Group {
    const g = new THREE.Group();
    g.position.copy(toThree(pad.x, pad.y, pad.z)).add(new THREE.Vector3(0, 4, 0));

    if (!pad.builtKind) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(13, 16, 18),
        new THREE.MeshBasicMaterial({ color: '#fde68a', transparent: true, opacity: 0.45, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.5;
      g.add(ring);
      return g;
    }

    const woodMat = new THREE.MeshStandardMaterial({ color: '#854d27', roughness: 0.82 });
    const darkMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.6, metalness: 0.4 });

    if (pad.builtKind === 'stash_chest') {
      const box = new THREE.Mesh(new THREE.BoxGeometry(20, 13, 14), woodMat);
      box.position.y = 6.5;
      const band = new THREE.Mesh(new THREE.BoxGeometry(21, 3, 15), darkMat);
      band.position.y = 9.5;
      g.add(box, band);
    } else if (pad.builtKind === 'campfire') {
      const stoneMat = new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.9 });
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        const st = new THREE.Mesh(new THREE.DodecahedronGeometry(4, 0), stoneMat);
        st.position.set(Math.cos(a) * 11, 3, Math.sin(a) * 11);
        g.add(st);
      }
      const flame = new THREE.Mesh(
        new THREE.ConeGeometry(8, 22, 6),
        new THREE.MeshBasicMaterial({ color: '#fb923c' }),
      );
      flame.name = 'flame';
      flame.position.y = 12;
      g.add(flame);
    } else if (pad.builtKind === 'rain_catcher') {
      const tarp = new THREE.Mesh(
        new THREE.BoxGeometry(24, 2, 22),
        new THREE.MeshStandardMaterial({ color: '#0ea5e9', roughness: 0.5 }),
      );
      tarp.position.y = 18;
      tarp.rotation.x = 0.25;
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 13, 10), woodMat);
      barrel.position.set(0, 6.5, 6);
      g.add(tarp, barrel);
    } else if (pad.builtKind === 'workbench') {
      const top = new THREE.Mesh(new THREE.BoxGeometry(26, 4, 16), woodMat);
      top.position.y = 12;
      const anvil = new THREE.Mesh(new THREE.BoxGeometry(9, 6, 7), darkMat);
      anvil.position.set(-4, 17, 0);
      const base = new THREE.Mesh(new THREE.BoxGeometry(22, 11, 12), woodMat);
      base.position.y = 5.5;
      g.add(base, top, anvil);
    } else if (pad.builtKind === 'glider_loft') {
      const p1 = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.5, 32, 6), woodMat);
      const p2 = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.5, 32, 6), woodMat);
      p1.position.set(-14, 16, 0);
      p2.position.set(14, 16, 0);
      const wing = new THREE.Mesh(
        new THREE.ConeGeometry(22, 26, 3),
        new THREE.MeshStandardMaterial({ color: '#38bdf8', roughness: 0.6 }),
      );
      wing.rotation.x = Math.PI / 2;
      wing.scale.set(1.2, 1, 0.14);
      wing.position.set(0, 29, 0);
      g.add(p1, p2, wing);
    } else if (pad.builtKind === 'lookout_beacon') {
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(4, 10, 44, 4), woodMat);
      tower.position.y = 22;
      const orb = new THREE.Mesh(
        new THREE.OctahedronGeometry(8, 0),
        new THREE.MeshBasicMaterial({ color: '#34d399' }),
      );
      orb.name = 'beacon_orb';
      orb.position.y = 48;
      g.add(tower, orb);
    }

    return g;
  }

  private syncNodes(world: WorldState, timeSec: number): void {
    for (const node of world.nodes) {
      let entry = this.nodeMeshes.get(node.id);
      if (!entry) {
        entry = this.createNode3D(node);
        this.nodeMeshes.set(node.id, entry);
        this.nodesGroup.add(entry.group);
      }

      const active = node.amount > 0;
      entry.group.scale.setScalar(active ? 1 : 0.42);
      entry.group.visible = true;
      (entry.core.material as THREE.MeshStandardMaterial).opacity = active ? 1 : 0.35;
      (entry.core.material as THREE.MeshStandardMaterial).transparent = !active;

      if (active && (node.resource === 'tarp' || node.resource === 'cable')) {
        entry.core.position.y = 9 + Math.sin(timeSec * 3.5 + node.x) * 2;
        entry.core.rotation.y = timeSec * 1.4;
      }
    }
  }

  private createNode3D(node: ResourceNode): { group: THREE.Group; core: THREE.Mesh } {
    const group = new THREE.Group();
    group.position.copy(toThree(node.x, node.y, node.z));
    const meta = RESOURCE_META[node.resource];
    const mat = new THREE.MeshStandardMaterial({
      color: meta.color,
      emissive: node.resource === 'tarp' || node.resource === 'cable' ? meta.color : '#000000',
      emissiveIntensity: node.resource === 'tarp' || node.resource === 'cable' ? 0.35 : 0,
      roughness: 0.65,
      flatShading: true,
    });

    let geo: THREE.BufferGeometry;
    if (node.resource === 'wood') {
      geo = new THREE.CylinderGeometry(5, 5.5, 16, 6);
    } else if (node.resource === 'scrap' || node.resource === 'tarp') {
      geo = new THREE.BoxGeometry(14, 11, 12);
    } else if (node.resource === 'cable') {
      geo = new THREE.TorusGeometry(6.5, 2.8, 6, 12);
    } else {
      geo = new THREE.DodecahedronGeometry(8, 0);
    }

    const core = new THREE.Mesh(geo, mat);
    core.position.y = 8;
    core.castShadow = true;
    group.add(core);
    return { group, core };
  }

  private syncZombies(world: WorldState, timeSec: number): void {
    // 1. Forest Floor Swarm via single InstancedMesh draw call
    const floorWalkers = world.zombies.filter((z) => z.kind === 'floor_walker');
    if (!this.floorHordeMesh || floorWalkers.length > this.floorHordeCapacity) {
      if (this.floorHordeMesh) this.dynamicGroup.remove(this.floorHordeMesh);
      this.floorHordeCapacity = Math.max(80, floorWalkers.length + 16);
      const geo = new THREE.CapsuleGeometry(5.5, 11, 4, 6);
      const mat = new THREE.MeshStandardMaterial({
        color: '#4e735c',
        emissive: '#143020',
        emissiveIntensity: 0.45,
        roughness: 0.9,
      });
      this.floorHordeMesh = new THREE.InstancedMesh(geo, mat, this.floorHordeCapacity);
      this.floorHordeMesh.frustumCulled = false;
      this.dynamicGroup.add(this.floorHordeMesh);
    }

    this.floorHordeMesh.count = floorWalkers.length;
    for (let i = 0; i < floorWalkers.length; i++) {
      const z = floorWalkers[i];
      const shamble = Math.sin(timeSec * 5 + i * 1.3) * 0.18;
      this.tmpVec.set(z.x, 11 + Math.abs(shamble) * 4, z.y);
      this.tmpQuat.setFromEuler(new THREE.Euler(shamble, -z.facing + Math.PI * 0.5, 0));
      this.tmpMat.compose(this.tmpVec, this.tmpQuat, this.tmpScale);
      this.floorHordeMesh.setMatrixAt(i, this.tmpMat);
    }
    this.floorHordeMesh.instanceMatrix.needsUpdate = true;

    // 2. Lower-Canopy Branch Crawlers (individual menacing 3D meshes)
    const activeCrawlers = new Set<string>();
    for (const z of world.zombies) {
      if (z.kind !== 'branch_crawler') continue;
      activeCrawlers.add(z.id);
      let rig = this.crawlerRigs.get(z.id);
      if (!rig) {
        rig = this.createCrawlerRig();
        this.crawlerRigs.set(z.id, rig);
        this.dynamicGroup.add(rig.root);
      }

      rig.root.position.copy(toThree(z.x, z.y, z.z));
      rig.root.rotation.y = -z.facing + Math.PI * 0.5;
      rig.torsoMat.color.set(z.state === 'stunned' ? '#94a3b8' : '#7f1d1d');

      // Classic Roblox Zombie shamble + outstretched bobbing arms!
      const speed = Math.hypot(z.vx, z.vy);
      const stride = speed > 5 ? Math.sin(timeSec * (z.state === 'chase' ? 11 : 6) + rig.phaseOffset) : 0;
      rig.leftLeg.rotation.x = stride * 0.72;
      rig.rightLeg.rotation.x = -stride * 0.72;
      rig.leftArm.rotation.x = -Math.PI * 0.48 + Math.sin(timeSec * 5 + rig.phaseOffset) * 0.14;
      rig.rightArm.rotation.x = -Math.PI * 0.48 - Math.sin(timeSec * 5 + rig.phaseOffset) * 0.14;

      const alerting = z.state === 'alert' || z.state === 'chase';
      rig.alertRing.visible = alerting;
      if (alerting) {
        rig.alertMat.color.set(z.state === 'chase' ? '#fb7185' : '#fbbf24');
        const pulse = 1 + Math.sin(timeSec * 10) * 0.14;
        rig.alertRing.scale.set(pulse, pulse, 1);
      }
    }

    for (const [id, rig] of this.crawlerRigs.entries()) {
      if (!activeCrawlers.has(id)) {
        this.dynamicGroup.remove(rig.root);
        this.crawlerRigs.delete(id);
      }
    }
  }

  private createCrawlerRig(): CrawlerRig {
    const root = new THREE.Group();
    const skinMat = new THREE.MeshStandardMaterial({ color: '#7ea36b', roughness: 0.8 });
    const torsoMat = new THREE.MeshStandardMaterial({ color: '#7f1d1d', roughness: 0.85 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: '#3b332b', roughness: 0.9 });

    // Articulated Roblox-style Zombie legs
    const leftLeg = new THREE.Group();
    leftLeg.position.set(-2.6, 11, 0);
    const lLegMesh = new THREE.Mesh(new THREE.BoxGeometry(4.4, 11, 4.6), pantsMat);
    lLegMesh.position.y = -5.5;
    lLegMesh.castShadow = true;
    leftLeg.add(lLegMesh);

    const rightLeg = new THREE.Group();
    rightLeg.position.set(2.6, 11, 0);
    const rLegMesh = new THREE.Mesh(new THREE.BoxGeometry(4.4, 11, 4.6), pantsMat);
    rLegMesh.position.y = -5.5;
    rLegMesh.castShadow = true;
    rightLeg.add(rLegMesh);

    // Blocky tattered torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(10.2, 11.2, 5.4), torsoMat);
    torso.position.y = 16.6;
    torso.castShadow = true;

    // Outstretched Roblox zombie arms (pivoted at shoulders)
    const leftArm = new THREE.Group();
    leftArm.position.set(-7.2, 21.2, 0);
    const lArmMesh = new THREE.Mesh(new THREE.BoxGeometry(4.0, 10.5, 4.2), skinMat);
    lArmMesh.position.y = -4.6;
    lArmMesh.castShadow = true;
    leftArm.add(lArmMesh);

    const rightArm = new THREE.Group();
    rightArm.position.set(7.2, 21.2, 0);
    const rArmMesh = new THREE.Mesh(new THREE.BoxGeometry(4.0, 10.5, 4.2), skinMat);
    rArmMesh.position.y = -4.6;
    rArmMesh.castShadow = true;
    rightArm.add(rArmMesh);

    // Blocky Zombie Head with procedural zombie face on front (+Z)
    const headMats = [
      skinMat,
      skinMat,
      skinMat,
      skinMat,
      new THREE.MeshStandardMaterial({ map: this.zombieFaceTex, roughness: 0.75 }),
      skinMat,
    ];
    const head = new THREE.Mesh(new THREE.BoxGeometry(7.6, 7.6, 7.4), headMats);
    head.position.y = 26.2;
    head.castShadow = true;

    root.add(leftLeg, rightLeg, torso, leftArm, rightArm, head);

    const alertMat = new THREE.MeshBasicMaterial({
      color: '#fb7185',
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
    });
    const alertRing = new THREE.Mesh(new THREE.RingGeometry(15, 18.5, 20), alertMat);
    alertRing.rotation.x = -Math.PI / 2;
    alertRing.position.y = 3;
    alertRing.visible = false;
    root.add(alertRing);

    return {
      root,
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
      torsoMat,
      alertRing,
      alertMat,
      phaseOffset: Math.random() * Math.PI * 2,
    };
  }

  private syncPlayers(
    world: WorldState,
    localPlayerId: string | null,
    timeSec: number,
    inFirstPerson: boolean,
  ): void {
    const activeIds = new Set(Object.keys(world.players));
    for (const [id, rig] of this.playerRigs.entries()) {
      if (!activeIds.has(id)) {
        this.dynamicGroup.remove(rig.root);
        this.dynamicGroup.remove(rig.dropShadow);
        this.dynamicGroup.remove(rig.plumbLine);
        this.playerRigs.delete(id);
      }
    }

    for (const p of Object.values(world.players)) {
      let rig = this.playerRigs.get(p.id);
      if (!rig) {
        rig = this.createPlayerRig(p.color);
        this.playerRigs.set(p.id, rig);
        this.dynamicGroup.add(rig.root, rig.dropShadow, rig.plumbLine);
      }

      const isLocal = p.id === localPlayerId;
      const hideLocalAvatar = isLocal && inFirstPerson;
      rig.root.visible = !hideLocalAvatar;

      const pos = toThree(p.x, p.y, p.z);
      const horizSpeed = Math.hypot(p.vx, p.vy);
      const isMoving = p.mode === 'walking' && horizSpeed > 8;

      // Smooth Roblox-style character facing interpolation
      const targetYaw = -p.facing + Math.PI * 0.5;
      let yawDiff = targetYaw - rig.smoothYaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      rig.smoothYaw += yawDiff * 0.25;

      if (isMoving) {
        rig.walkPhase += (p.sprinting ? 0.32 : p.crouching ? 0.14 : 0.22);
      }

      const bounce = isMoving ? Math.abs(Math.sin(rig.walkPhase)) * (p.sprinting ? 2.6 : 1.5) : 0;
      rig.root.position.set(pos.x, pos.y + bounce, pos.z);
      rig.root.rotation.y = rig.smoothYaw;
      rig.cloakMat.color.set(p.hurtTimer > 0 ? '#fb7185' : p.color);
      rig.spearMesh.visible = p.hasBranchSpear && p.mode === 'walking';

      // Expressive Roblox R6/R15 Procedural Limb Animations!
      if (p.mode === 'gliding') {
        rig.body.position.y = 8;
        rig.body.rotation.x = 1.05; // Prone glider flight pose
        rig.torsoGroup.rotation.x = 0;
        rig.leftArm.rotation.set(-2.35, 0, -0.25);
        rig.rightArm.rotation.set(-2.35, 0, 0.25);
        const kick = Math.sin(timeSec * 5) * 0.15;
        rig.leftLeg.rotation.x = 0.22 + kick;
        rig.rightLeg.rotation.x = 0.22 - kick;
        rig.headGroup.rotation.x = -0.68;
      } else if (p.mode === 'ziplining') {
        rig.body.position.y = 0;
        rig.body.rotation.x = -0.18 + Math.sin(timeSec * 8) * 0.08;
        rig.torsoGroup.rotation.x = 0;
        rig.leftArm.rotation.set(-2.95, 0, -0.18);
        rig.rightArm.rotation.set(-2.95, 0, 0.18);
        rig.leftLeg.rotation.x = 0.35 + Math.sin(timeSec * 7) * 0.18;
        rig.rightLeg.rotation.x = -0.25 - Math.sin(timeSec * 7) * 0.18;
        rig.headGroup.rotation.x = 0.1;
      } else if (p.mode === 'falling') {
        // Classic iconic Roblox Jump Pose — arms flung upward, legs striding mid-air!
        rig.body.position.y = 0;
        rig.body.rotation.x = 0.06;
        rig.torsoGroup.rotation.x = 0;
        rig.leftArm.rotation.set(-2.45, 0, -0.28);
        rig.rightArm.rotation.set(-2.25, 0, 0.28);
        rig.leftLeg.rotation.x = 0.45;
        rig.rightLeg.rotation.x = -0.35;
        rig.headGroup.rotation.x = -0.08;
      } else if (isMoving) {
        const amp = p.sprinting ? 1.15 : p.crouching ? 0.55 : 0.82;
        const swing = Math.sin(rig.walkPhase) * amp;
        rig.body.position.y = p.crouching ? -3.5 : 0;
        rig.body.rotation.x = p.crouching ? 0.28 : p.sprinting ? 0.16 : 0.04;
        rig.torsoGroup.rotation.x = 0;
        rig.leftLeg.rotation.x = swing;
        rig.rightLeg.rotation.x = -swing;
        rig.leftArm.rotation.set(-swing * 0.95, 0, -0.08);
        rig.rightArm.rotation.set(swing * 0.95, 0, 0.08);
        rig.headGroup.rotation.x = p.crouching ? -0.18 : 0;
      } else {
        // Relaxed Roblox idle breathing
        const breathe = Math.sin(timeSec * 2.6 + pos.x * 0.02);
        rig.body.position.y = (p.crouching ? -3.5 : 0) + breathe * 0.35;
        rig.body.rotation.x = p.crouching ? 0.28 : 0;
        rig.torsoGroup.rotation.x = 0;
        rig.leftLeg.rotation.x = p.crouching ? -0.32 : 0;
        rig.rightLeg.rotation.x = p.crouching ? 0.24 : 0;
        rig.leftArm.rotation.set(breathe * 0.07, 0, -0.1);
        rig.rightArm.rotation.set(-breathe * 0.07, 0, 0.1);
        rig.headGroup.rotation.set(0, Math.sin(timeSec * 1.1) * 0.08, 0);
      }

      // Apply melee shove arm punch for local player in 3rd-person
      if (isLocal && this.meleeSwingTimer > 0 && p.mode === 'walking') {
        this.meleeSwingTimer = Math.max(0, this.meleeSwingTimer - 0.016);
        const punch = Math.sin((this.meleeSwingTimer / 0.28) * Math.PI);
        rig.rightArm.rotation.x = -1.6 * punch;
      }

      // Hang Glider Delta Wing!
      const gliding = p.mode === 'gliding';
      rig.gliderGroup.visible = gliding;
      if (gliding) {
        rig.gliderWingMat.color.set(p.gliderTier === 2 ? '#0284c7' : '#e7d5b5');
        rig.gliderGroup.rotation.z = -p.bankAngle * 0.48;
        rig.gliderGroup.rotation.x = Math.max(-0.28, Math.min(0.28, -p.vz * 0.08));
      }

      // Stealth noise radius ring (local player only)
      const showNoise = isLocal && p.mode === 'walking' && p.noiseRadius > 30;
      rig.noiseRing.visible = showNoise;
      if (showNoise) {
        const s = p.noiseRadius / 100;
        rig.noiseRing.scale.set(s, s, 1);
        (rig.noiseRing.material as THREE.MeshBasicMaterial).color.set(
          p.crouching ? '#34d399' : p.sprinting ? '#fb7185' : '#fde68a',
        );
      }

      // Airborne drop shadow + vertical altitude plumb beam
      const airborne = p.mode === 'gliding' || p.mode === 'falling';
      rig.dropShadow.visible = airborne;
      rig.plumbLine.visible = airborne;
      if (airborne) {
        rig.dropShadow.position.set(pos.x, 24, pos.z);
        const pts = rig.plumbLine.geometry.attributes.position as THREE.BufferAttribute;
        pts.setXYZ(0, pos.x, pos.y, pos.z);
        pts.setXYZ(1, pos.x, 24, pos.z);
        pts.needsUpdate = true;
      }
    }
  }

  private createPlayerRig(color: string): PlayerRig {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const cloakMat = new THREE.MeshStandardMaterial({ color, roughness: 0.52 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.78 });
    const bootMat = new THREE.MeshStandardMaterial({ color: '#3b2416', roughness: 0.85 });
    const skinMat = new THREE.MeshStandardMaterial({ color: '#f6d2a4', roughness: 0.68 });
    const capMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.75 });

    // Left & Right Roblox Blocky Legs pivoted cleanly at the hips
    const makeLeg = (xOff: number) => {
      const pivot = new THREE.Group();
      pivot.position.set(xOff, 11.4, 0);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(4.8, 9.2, 5.2), pantsMat);
      leg.position.y = -4.6;
      leg.castShadow = true;
      const boot = new THREE.Mesh(new THREE.BoxGeometry(5.0, 2.4, 5.6), bootMat);
      boot.position.set(0, -10.2, 0.25);
      boot.castShadow = true;
      pivot.add(leg, boot);
      return pivot;
    };
    const leftLeg = makeLeg(-2.7);
    const rightLeg = makeLeg(2.7);

    // Blocky Torso + Survival Backpack
    const torsoGroup = new THREE.Group();
    torsoGroup.position.set(0, 17.4, 0);
    const torsoMesh = new THREE.Mesh(new THREE.BoxGeometry(10.8, 12.0, 5.8), cloakMat);
    torsoMesh.castShadow = true;
    const pack = new THREE.Mesh(
      new THREE.BoxGeometry(8.2, 9.2, 4.4),
      new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.86 }),
    );
    pack.position.set(0, 0.4, -4.8);
    pack.castShadow = true;
    torsoGroup.add(torsoMesh, pack);

    // Left & Right Roblox Blocky Arms pivoted cleanly at shoulders
    const makeArm = (xOff: number) => {
      const pivot = new THREE.Group();
      pivot.position.set(xOff, 22.4, 0);
      const sleeve = new THREE.Mesh(new THREE.BoxGeometry(4.4, 7.6, 4.6), cloakMat);
      sleeve.position.y = -3.4;
      sleeve.castShadow = true;
      const hand = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.2, 4.4), skinMat);
      hand.position.y = -8.6;
      hand.castShadow = true;
      pivot.add(sleeve, hand);
      return pivot;
    };
    const leftArm = makeArm(-7.6);
    const rightArm = makeArm(7.6);

    // Crafted Branch Spear gripped in right hand
    const spearMesh = new THREE.Group();
    const shaft = new THREE.Mesh(
      new THREE.BoxGeometry(1.3, 1.3, 28),
      new THREE.MeshStandardMaterial({ color: '#d6a26d', roughness: 0.72 }),
    );
    shaft.position.set(0, -9.2, 9);
    const spearTip = new THREE.Mesh(
      new THREE.ConeGeometry(2.1, 6, 4),
      new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.65, roughness: 0.35 }),
    );
    spearTip.rotation.x = Math.PI / 2;
    spearTip.position.set(0, -9.2, 24);
    spearMesh.add(shaft, spearTip);
    spearMesh.visible = false;
    rightArm.add(spearMesh);

    // Expressive Roblox Head + Explorer Cap
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 23.8, 0);
    const headMats = [
      skinMat,
      skinMat,
      skinMat,
      skinMat,
      new THREE.MeshStandardMaterial({ map: this.survivorFaceTex, roughness: 0.65 }),
      skinMat,
    ];
    const headBox = new THREE.Mesh(new THREE.BoxGeometry(7.6, 7.6, 7.4), headMats);
    headBox.position.y = 4.0;
    headBox.castShadow = true;
    const capTop = new THREE.Mesh(new THREE.BoxGeometry(8.1, 2.2, 7.9), capMat);
    capTop.position.y = 8.2;
    const capBrim = new THREE.Mesh(new THREE.BoxGeometry(7.6, 1.0, 3.6), capMat);
    capBrim.position.set(0, 7.4, 4.6);
    headGroup.add(headBox, capTop, capBrim);

    body.add(leftLeg, rightLeg, torsoGroup, leftArm, rightArm, headGroup);

    // 3D Swept Delta-Wing Hang Glider!
    const gliderGroup = new THREE.Group();
    gliderGroup.position.set(0, 36, 0);
    const gliderWingMat = new THREE.MeshStandardMaterial({
      color: '#e7d5b5',
      roughness: 0.65,
      side: THREE.DoubleSide,
      flatShading: true,
    });
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 22);
    wingShape.lineTo(44, -14);
    wingShape.lineTo(0, -4);
    wingShape.lineTo(-44, -14);
    wingShape.closePath();

    const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 1.5, bevelEnabled: false });
    wingGeo.rotateX(Math.PI / 2);
    const wingMesh = new THREE.Mesh(wingGeo, gliderWingMat);
    wingMesh.castShadow = true;
    gliderGroup.add(wingMesh);

    const spar = new THREE.Mesh(
      new THREE.CylinderGeometry(1.2, 1.2, 40, 5),
      new THREE.MeshStandardMaterial({ color: '#713f12' }),
    );
    spar.rotation.x = Math.PI / 2;
    spar.position.set(0, -1, 4);
    gliderGroup.add(spar);
    gliderGroup.visible = false;
    root.add(gliderGroup);

    // Noise ring at feet
    const noiseRing = new THREE.Mesh(
      new THREE.RingGeometry(96, 100, 36),
      new THREE.MeshBasicMaterial({
        color: '#fde68a',
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
      }),
    );
    noiseRing.rotation.x = -Math.PI / 2;
    noiseRing.position.y = 3.5;
    noiseRing.visible = false;
    root.add(noiseRing);

    // Drop shadow & altitude plumb beam
    const dropShadow = new THREE.Mesh(
      new THREE.CircleGeometry(18, 16),
      new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.55 }),
    );
    dropShadow.rotation.x = -Math.PI / 2;
    dropShadow.visible = false;

    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(0, -50, 0),
    ]);
    const plumbLine = new THREE.Line(
      lineGeo,
      new THREE.LineBasicMaterial({ color: '#7dd3fc', transparent: true, opacity: 0.55 }),
    );
    plumbLine.visible = false;

    return {
      root,
      body,
      torsoGroup,
      headGroup,
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
      cloakMat,
      gliderGroup,
      gliderWingMat,
      spearMesh,
      noiseRing,
      dropShadow,
      plumbLine,
      walkPhase: 0,
      smoothYaw: 0,
    };
  }

  private syncPacksAndDecoys(world: WorldState, timeSec: number): void {
    const packIds = new Set(world.droppedPacks.map((p) => p.id));
    for (const [id, mesh] of this.packMeshes.entries()) {
      if (!packIds.has(id)) {
        this.dynamicGroup.remove(mesh);
        this.packMeshes.delete(id);
      }
    }
    for (const pk of world.droppedPacks) {
      let mesh = this.packMeshes.get(pk.id);
      if (!mesh) {
        mesh = new THREE.Mesh(
          new THREE.BoxGeometry(14, 12, 10),
          new THREE.MeshStandardMaterial({ color: '#f59e0b', emissive: '#b45309', emissiveIntensity: 0.4 }),
        );
        this.dynamicGroup.add(mesh);
        this.packMeshes.set(pk.id, mesh);
      }
      const p = toThree(pk.x, pk.y, pk.z);
      mesh.position.set(p.x, p.y + 8 + Math.sin(timeSec * 4) * 2, p.z);
      mesh.rotation.y = timeSec * 1.5;
    }

    const decoyIds = new Set(world.decoys.map((d) => d.id));
    for (const [id, g] of this.decoyMeshes.entries()) {
      if (!decoyIds.has(id)) {
        this.dynamicGroup.remove(g);
        this.decoyMeshes.delete(id);
      }
    }
    for (const dec of world.decoys) {
      let g = this.decoyMeshes.get(dec.id);
      if (!g) {
        g = new THREE.Group();
        const core = new THREE.Mesh(
          new THREE.SphereGeometry(5, 8, 8),
          new THREE.MeshBasicMaterial({ color: '#fbbf24' }),
        );
        const wave = new THREE.Mesh(
          new THREE.RingGeometry(18, 22, 24),
          new THREE.MeshBasicMaterial({ color: '#fbbf24', transparent: true, opacity: 0.6, side: THREE.DoubleSide }),
        );
        wave.name = 'wave';
        wave.rotation.x = -Math.PI / 2;
        g.add(core, wave);
        this.dynamicGroup.add(g);
        this.decoyMeshes.set(dec.id, g);
      }
      g.position.copy(toThree(dec.x, dec.y, dec.z)).add(new THREE.Vector3(0, 6, 0));
      const wave = g.getObjectByName('wave') as THREE.Mesh | undefined;
      if (wave) {
        const frac = (timeSec * 2.2) % 1;
        const s = 0.5 + frac * (dec.noiseRadius / 20);
        wave.scale.set(s, s, 1);
        (wave.material as THREE.MeshBasicMaterial).opacity = (1 - frac) * 0.65;
      }
    }
  }

  private syncBuildOverlay(
    world: WorldState,
    localPlayer: PlayerState | undefined,
    buildTool: BuildTool,
  ): void {
    const isLinkTool =
      buildTool === 'bridge' || buildTool === 'zipline_vine' || buildTool === 'zipline_steel';
    const key =
      isLinkTool && localPlayer
        ? `${buildTool}|${localPlayer.currentPlatformId}|${world.links.length}`
        : '';
    if (key === this.lastBuildKey) return;
    this.lastBuildKey = key;
    this.clearGroup(this.buildGroup);

    if (!key || !localPlayer?.currentPlatformId) return;
    const from = world.platforms.find((p) => p.id === localPlayer.currentPlatformId);
    if (!from) return;

    const kind = buildTool === 'bridge' ? 'bridge' : 'zipline';
    const useSteel = buildTool === 'zipline_steel';
    const pFrom = toThree(from.x, from.y, from.z).add(new THREE.Vector3(0, 12, 0));

    for (const target of world.platforms) {
      if (target.id === from.id) continue;
      if (Math.hypot(target.x - from.x, target.y - from.y) > 950) continue;

      const check = validateLinkPlacement(world, kind, from.id, target.id, useSteel);
      const pTo = toThree(target.x, target.y, target.z).add(new THREE.Vector3(0, 12, 0));

      if (check.ok) {
        const col = kind === 'bridge' ? '#34d399' : '#38bdf8';
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(target.radius * 0.96, target.radius * 1.1, 28),
          new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.copy(pTo).add(new THREE.Vector3(0, -6, 0));
        this.buildGroup.add(ring);

        // Glowing 3D preview arc from current tree to target tree
        const mid = new THREE.Vector3().lerpVectors(pFrom, pTo, 0.5);
        mid.y += kind === 'bridge' ? 14 : 6;
        const curve = new THREE.QuadraticBezierCurve3(pFrom, mid, pTo);
        const arc = new THREE.Mesh(
          new THREE.TubeGeometry(curve, 16, 2.2, 5, false),
          new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.72 }),
        );
        this.buildGroup.add(arc);
      }
    }
  }

  private initWindParticles(): void {
    const count = 90;
    const positions = new Float32Array(count * 3);
    this.windOffsets = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      this.windOffsets[i * 3] = (Math.random() - 0.5) * 1100;
      this.windOffsets[i * 3 + 1] = 60 + Math.random() * 280;
      this.windOffsets[i * 3 + 2] = (Math.random() - 0.5) * 1100;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: '#a7f3d0',
      size: 5,
      transparent: true,
      opacity: 0.5,
      sizeAttenuation: true,
    });
    this.windParticles = new THREE.Points(geo, mat);
    this.windParticles.frustumCulled = false;
    this.scene.add(this.windParticles);
  }

  private updateWindParticles(world: WorldState, center: THREE.Vector3, timeSec: number): void {
    if (!this.windParticles) return;
    const attr = this.windParticles.geometry.attributes.position as THREE.BufferAttribute;
    const wx = Math.cos(world.windAngle) * (35 + world.windSpeed * 55);
    const wz = Math.sin(world.windAngle) * (35 + world.windSpeed * 55);
    const span = 1100;
    const half = span * 0.5;

    for (let i = 0; i < attr.count; i++) {
      const ox = this.windOffsets[i * 3];
      const oy = this.windOffsets[i * 3 + 1];
      const oz = this.windOffsets[i * 3 + 2];
      const rx = ((((ox + wx * timeSec) % span) + span + half) % span) - half;
      const rz = ((((oz + wz * timeSec) % span) + span + half) % span) - half;
      attr.setXYZ(i, center.x + rx, oy + Math.sin(timeSec * 2 + i) * 6, center.z + rz);
    }
    attr.needsUpdate = true;
  }

  private projectToScreen(wx: number, wy: number, wz: number, extraY = 0): { x: number; y: number; visible: boolean; depth: number } {
    const worldPt = this.tmpVec.set(wx, wz * ELEV_SCALE + extraY, wy);
    // Reject points behind the camera plane so First-Person never shows mirrored back-labels
    const camDir = new THREE.Vector3();
    this.threeCamera.getWorldDirection(camDir);
    const toPtX = worldPt.x - this.threeCamera.position.x;
    const toPtY = worldPt.y - this.threeCamera.position.y;
    const toPtZ = worldPt.z - this.threeCamera.position.z;
    if (toPtX * camDir.x + toPtY * camDir.y + toPtZ * camDir.z <= 2) {
      return { x: -9999, y: -9999, visible: false, depth: 2 };
    }
    worldPt.project(this.threeCamera);
    const visible = worldPt.z >= -1 && worldPt.z <= 1;
    const x = (worldPt.x * 0.5 + 0.5) * this.camera.viewportW;
    const y = (-worldPt.y * 0.5 + 0.5) * this.camera.viewportH;
    return { x, y, visible, depth: worldPt.z };
  }

  private renderProjectedLabels(
    world: WorldState,
    localPlayerId: string | null,
    buildTool: BuildTool,
    timeSec: number,
    inFirstPerson: boolean,
    _contextPromptLabel: string,
  ): void {
    const ctx = this.labelCtx;
    const w = this.camera.viewportW;
    const h = this.camera.viewportH;
    ctx.clearRect(0, 0, w, h);

    this.projectedPlatforms = [];
    const localPlayer = localPlayerId ? world.players[localPlayerId] : undefined;

    // 1. Platform elevation tags + Build-mode tap targets
    const isLinkTool =
      buildTool === 'bridge' || buildTool === 'zipline_vine' || buildTool === 'zipline_steel';
    const fromPlat =
      isLinkTool && localPlayer?.currentPlatformId
        ? world.platforms.find((p) => p.id === localPlayer.currentPlatformId)
        : undefined;

    for (const plat of world.platforms) {
      const center = this.projectToScreen(plat.x, plat.y, plat.z, 6);
      if (!center.visible || center.x < -90 || center.x > w + 90 || center.y < -90 || center.y > h + 90) {
        continue;
      }
      const edge = this.projectToScreen(plat.x + plat.radius, plat.y, plat.z, 6);
      const sr = Math.max(18, Math.abs(edge.x - center.x));
      this.projectedPlatforms.push({ platform: plat, sx: center.x, sy: center.y, sr, depth: center.depth });

      // Platform title pill (in horizon cameras only show nearby trees within 520 units or active build targets)
      const closeHorizon = inFirstPerson || this.cameraMode === 'third_person';
      const distToViewer = localPlayer ? Math.hypot(plat.x - localPlayer.x, plat.y - localPlayer.y) : 0;
      const showLabel =
        !(closeHorizon && plat.id === localPlayer?.currentPlatformId) &&
        (!closeHorizon || distToViewer <= 520 || Boolean(fromPlat));
      if (showLabel) {
        const tag = plat.label ? `${plat.label} (${plat.z}m)` : `${plat.z}m`;
        const ly = center.y + (closeHorizon ? -18 : sr * 0.62 + 12);
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = 'rgba(6, 14, 11, 0.88)';
        ctx.lineWidth = 3.2;
        ctx.strokeText(tag, center.x, ly);
        ctx.fillStyle =
          plat.tier === 'low_ruin' ? '#fecdd3' : plat.tier === 'mother' ? '#fde68a' : '#d1fae5';
        ctx.fillText(tag, center.x, ly);
      }

      // Build Mode TAP / R-CLICK TO BUILD pill
      if (fromPlat && plat.id !== fromPlat.id && isLinkTool) {
        const kind = buildTool === 'bridge' ? 'bridge' : 'zipline';
        const check = validateLinkPlacement(world, kind, fromPlat.id, plat.id, buildTool === 'zipline_steel');
        if (check.ok) {
          const col = kind === 'bridge' ? '#34d399' : '#38bdf8';
          ctx.fillStyle = 'rgba(5, 22, 16, 0.92)';
          ctx.fillRect(center.x - 52, center.y - 12, 104, 22);
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.6;
          ctx.strokeRect(center.x - 52, center.y - 12, 104, 22);
          ctx.fillStyle = col;
          ctx.font = 'bold 11px sans-serif';
          ctx.fillText(kind === 'bridge' ? 'BUILD BRIDGE' : 'BUILD ZIPLINE', center.x, center.y - 1);
        }
      }
    }

    // 2. Mother Tree Station short tags (in horizon cameras only show nearby pads within 240 units)
    const closeHorizon = inFirstPerson || this.cameraMode === 'third_person';
    for (const pad of world.stations) {
      if (closeHorizon && localPlayer && Math.hypot(pad.x - localPlayer.x, pad.y - localPlayer.y) > 240) {
        continue;
      }
      const sp = this.projectToScreen(pad.x, pad.y, pad.z, 26);
      if (!sp.visible || sp.x < 0 || sp.x > w || sp.y < 0 || sp.y > h) continue;
      const label = pad.builtKind
        ? pad.builtKind === 'stash_chest'
          ? '📦 STASH'
          : pad.builtKind === 'campfire'
            ? '🔥 FIRE'
            : pad.builtKind === 'rain_catcher'
              ? '💧 RAIN'
              : pad.builtKind === 'workbench'
                ? '🛠️ BENCH'
                : pad.builtKind === 'glider_loft'
                  ? '🪁 LOFT'
                  : '📡 BEACON'
        : 'PAD';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = 'rgba(6, 14, 11, 0.88)';
      ctx.lineWidth = 3;
      ctx.strokeText(label, sp.x, sp.y);
      ctx.fillStyle = pad.builtKind ? '#fef3c7' : 'rgba(253, 230, 138, 0.75)';
      ctx.fillText(label, sp.x, sp.y);
    }

    // 3. Branch Crawler alert indicators
    for (const z of world.zombies) {
      if (z.kind !== 'branch_crawler' || (z.state !== 'alert' && z.state !== 'chase')) continue;
      const sp = this.projectToScreen(z.x, z.y, z.z, 28);
      if (!sp.visible) continue;
      ctx.font = 'bold 15px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = z.state === 'chase' ? '#fb7185' : '#fbbf24';
      ctx.fillText(z.state === 'chase' ? '!' : '?', sp.x, sp.y);
    }

    // 4. Player nameplates & gliding altitude (skip local player's own tag in First-Person)
    for (const p of Object.values(world.players)) {
      if (inFirstPerson && p.id === localPlayerId) continue;
      const sp = this.projectToScreen(p.x, p.y, p.z, p.mode === 'gliding' ? 48 : 38);
      if (!sp.visible) continue;
      const text = p.mode === 'gliding' ? `${p.name} · ${Math.round(p.z)}m` : p.name;
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = 'rgba(4, 10, 8, 0.9)';
      ctx.lineWidth = 3.2;
      ctx.strokeText(text, sp.x, sp.y);
      ctx.fillStyle = p.id === localPlayerId ? '#ffffff' : p.color;
      ctx.fillText(text, sp.x, sp.y);
    }

    // 5. Co-op Pings
    for (const ping of world.pings) {
      const sp = this.projectToScreen(ping.x, ping.y, ping.z, 54);
      if (!sp.visible) continue;
      const pulseR = 14 + ((timeSec * 36) % 24);
      ctx.save();
      ctx.globalAlpha = Math.max(0.25, Math.min(1, ping.ttl / 2));
      ctx.strokeStyle = ping.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y + 18, pulseR, 0, Math.PI * 2);
      ctx.stroke();
      const tag = ping.kind === 'loot' ? '📦 LOOT' : ping.kind === 'help' ? '⚠️ HELP' : '🌲 REGROUP';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.lineWidth = 3;
      ctx.strokeText(tag, sp.x, sp.y);
      ctx.fillText(tag, sp.x, sp.y);
      ctx.restore();
    }

    // 6. Thermal updraft cues (cull distant updraft labels in horizon views)
    for (const th of world.thermals) {
      if (closeHorizon && localPlayer && Math.hypot(th.x - localPlayer.x, th.y - localPlayer.y) > 620) {
        continue;
      }
      const sp = this.projectToScreen(th.x, th.y, 18, 0);
      if (!sp.visible || sp.x < 0 || sp.x > w || sp.y < 0 || sp.y > h) continue;
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(186, 230, 253, 0.72)';
      ctx.fillText('▲ UPDRAFT', sp.x, sp.y);
    }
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

    for (const th of world.thermals) {
      if (!hasBeacon && Math.hypot(th.x, th.y) > 980) continue;
      ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
      ctx.beginPath();
      ctx.arc(half + th.x * scale, half + th.y * scale, Math.max(3, th.radius * scale), 0, Math.PI * 2);
      ctx.fill();
    }

    for (const link of world.links) {
      ctx.strokeStyle = link.kind === 'bridge' ? '#d9b578' : '#38bdf8';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(half + link.ax * scale, half + link.ay * scale);
      ctx.lineTo(half + link.bx * scale, half + link.by * scale);
      ctx.stroke();
    }

    for (const plat of world.platforms) {
      ctx.fillStyle =
        plat.tier === 'mother'
          ? '#fbbf24'
          : plat.tier === 'high'
            ? '#34d399'
            : plat.tier === 'mid'
              ? '#4d7c0f'
              : '#fb7185';
      ctx.beginPath();
      ctx.arc(half + plat.x * scale, half + plat.y * scale, Math.max(2.3, plat.radius * scale), 0, Math.PI * 2);
      ctx.fill();
    }

    for (const pl of Object.values(world.players)) {
      ctx.fillStyle = pl.id === localPlayerId ? '#ffffff' : pl.color;
      ctx.beginPath();
      ctx.arc(
        half + pl.x * scale,
        half + pl.y * scale,
        pl.id === localPlayerId ? 3.5 : 2.8,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }

  private clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
    }
  }
}
