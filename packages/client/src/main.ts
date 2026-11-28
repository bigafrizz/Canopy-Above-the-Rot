import './styles.css';
import {
  GameSimulation,
  SIM_DT,
  type BlockKind,
  type CraftRecipeId,
  type PingKind,
  type ResourceId,
  type StationKind,
  type WorldState,
} from '@canopy/shared';
import { SoundEngine } from './audio/soundEngine.js';
import { TabletControlManager } from './input/tabletControls.js';
import { CanopyClientSocket } from './net/clientSocket.js';
import { CanopyRenderer3D, type BuildTool } from './render/renderer3d.js';
import { HOTBAR_SLOTS, HudController } from './ui/hud.js';
import { UpdateManager, type UpdateInfo } from './update/versionUpdater.js';

const SOLO_SAVE_KEY = 'canopy_solo_save_v1';
const SERVER_URL_KEY = 'canopy_server_url_v1';
const PLAYER_NAME_KEY = 'canopy_player_name_v1';

class CanopyApp {
  private renderer: CanopyRenderer3D;
  private controls: TabletControlManager;
  private sound = new SoundEngine();
  private hud: HudController;
  private socket: CanopyClientSocket;
  private updater = new UpdateManager();
  private pendingUpdate: UpdateInfo | null = null;

  private mode: 'lobby' | 'solo' | 'coop' = 'lobby';
  private soloSim: GameSimulation | null = null;
  private remoteWorld: WorldState | null = null;
  private localPlayerId: string | null = null;
  private currentRoomCode: string | null = null;
  private selectedHotbarIdx = 0; // 0..8 mapped to keys 1..9
  private showTouchControls = false;
  private lastEventSeqSeen = 0;

  private hudLayer = document.getElementById('hud-layer')!;
  private crosshairEl = document.getElementById('crosshair')!;
  private lobbyOverlay = document.getElementById('lobby-overlay')!;
  private lobbyStatus = document.getElementById('lobby-status')!;
  private inputName = document.getElementById('input-name') as HTMLInputElement;
  private inputServerUrl = document.getElementById('input-server-url') as HTMLInputElement;
  private inputRoomCode = document.getElementById('input-room-code') as HTMLInputElement;
  private btnResumeSolo = document.getElementById('btn-resume-solo')!;

  private lastFrameMs = performance.now();
  private accumulator = 0;
  private netSendTimer = 0;
  private autoSaveTimer = 0;

  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    const labelCanvas = document.getElementById('label-canvas') as HTMLCanvasElement;
    const miniCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
    const joyZone = document.getElementById('joystick-zone')!;
    const joyKnob = document.getElementById('joystick-knob')!;

    this.renderer = new CanopyRenderer3D(canvas, labelCanvas, miniCanvas);
    this.renderer.resize();
    window.addEventListener('resize', () => this.renderer.resize());

    this.hud = new HudController({
      onSelectHotbar: (idx) => this.selectHotbar(idx),
      onCraft: (id) => this.handleCraft(id),
      onBuildStation: (padId, kind) => this.handleBuildStation(padId, kind),
      onStashTransfer: (res, dir, amt) => this.handleStashTransfer(res, dir, amt),
    });

    this.controls = new TabletControlManager(canvas, joyZone, joyKnob, {
      isPlaying: () => this.mode !== 'lobby' && !this.hud.isCraftOpen(),
      onPrimaryAction: () => this.handlePrimaryAction(),
      onSecondaryAction: (sx, sy) => this.handleSecondaryAction(sx, sy),
      onJumpGlide: () => this.handleJumpGlide(),
      onSelectHotbar: (idx) => this.selectHotbar(idx),
      onCycleHotbar: (delta) => {
        const next = (this.selectedHotbarIdx + delta + HOTBAR_SLOTS.length) % HOTBAR_SLOTS.length;
        this.selectHotbar(next);
      },
      onToggleCraft: () => this.toggleCraftModal(),
      onToggleCamera: () => this.handleToggleCamera(),
      onEscapeMenu: () => {
        if (this.hud.isCraftOpen()) {
          this.hud.setCraftOpen(false);
        } else if (this.mode !== 'lobby') {
          this.saveSoloState();
          this.returnToLobby();
        }
      },
      onZoomDelta: (delta) => {
        const camMode = this.renderer.applyZoomDelta(delta);
        this.syncControlCameraMode(camMode);
      },
      onLookDelta: (dYaw, dPitch) => {
        this.renderer.adjustLook(dYaw, dPitch);
      },
      onPointerLockChange: (locked) => {
        this.updateCrosshair(locked);
      },
      onFirstGesture: () => this.sound.unlock(),
    });

    this.showTouchControls = this.controls.isTouchDevice;
    this.hud.setTouchVisible(this.showTouchControls);
    this.syncControlCameraMode(this.renderer.cameraMode);

    this.socket = new CanopyClientSocket({
      onJoined: ({ code, playerId, world, lanUrls }) => {
        this.mode = 'coop';
        this.currentRoomCode = code;
        this.localPlayerId = playerId;
        this.remoteWorld = world;
        this.lastEventSeqSeen = world.nextEventSeq - 1;
        this.enterGameView();
        this.hud.setRoomCode(code);
        const lanHint = lanUrls.length > 0 ? ` · LAN: ${lanUrls[0]}` : '';
        this.hud.pushToast(`Joined Room ${code}${lanHint}`, 'build');
      },
      onSnapshot: (world) => {
        this.remoteWorld = world;
        this.processNewEvents(world);
      },
      onError: (message) => {
        if (this.mode === 'lobby') {
          this.lobbyStatus.textContent = message;
        } else {
          this.hud.pushToast(message, 'danger');
        }
      },
      onDisconnect: () => {
        if (this.mode === 'coop') {
          this.hud.pushToast('Disconnected from co-op server.', 'danger');
          this.returnToLobby();
        }
      },
    });

    this.initLobbyDefaults();
    this.initOfflineAndUpdates();
    this.bindButtons();
    requestAnimationFrame((now) => this.loop(now));
  }

  private initOfflineAndUpdates(): void {
    const badge = document.getElementById('version-badge');
    const banner = document.getElementById('update-banner');
    const bannerText = document.getElementById('update-banner-text');
    const applyBtn = document.getElementById('btn-apply-update');
    const installBtn = document.getElementById('btn-install-pwa');
    const checkBtn = document.getElementById('btn-check-updates');

    const runtimeTag =
      this.updater.runtime === 'android_apk'
        ? 'Android App'
        : this.updater.runtime === 'windows_exe'
          ? 'Windows Desktop'
          : 'Web / PWA';

    const updateBadge = (suffix: string) => {
      if (badge) badge.textContent = `v${this.updater.currentVersion} · ${runtimeTag} · ${suffix}`;
    };

    const showUpdateBanner = (info: UpdateInfo) => {
      if (!info.available || !banner || !bannerText || !applyBtn) return;
      this.pendingUpdate = info;
      banner.classList.remove('hidden');
      if (info.source === 'service_worker' || info.source === 'version_json') {
        bannerText.textContent =
          info.latestVersion === 'new build'
            ? '✨ New live update downloaded!'
            : `✨ Update v${info.latestVersion} is ready!`;
        applyBtn.textContent = 'Update & Reload';
      } else {
        bannerText.textContent = `✨ New release v${info.latestVersion} available on GitHub!`;
        applyBtn.textContent =
          this.updater.runtime === 'android_apk'
            ? '⬇ Download APK'
            : this.updater.runtime === 'windows_exe'
              ? '⬇ Download EXE'
              : 'View Release';
      }
    };

    updateBadge(navigator.onLine ? 'Online' : 'Offline Mode ✓');

    this.updater.initPwaSupport({
      onOfflineReady: () => updateBadge('Offline Ready ✓'),
      onSwUpdateReady: (info) => showUpdateBanner(info),
      onInstallAvailable: (available) => {
        installBtn?.classList.toggle('hidden', !available);
      },
    });

    window.addEventListener('online', () => {
      updateBadge(this.updater.offlineReady ? 'Offline Ready ✓' : 'Online');
    });
    window.addEventListener('offline', () => {
      updateBadge('Offline Mode ✓');
    });

    installBtn?.addEventListener('click', async () => {
      const accepted = await this.updater.promptInstallPwa();
      if (accepted) {
        installBtn.classList.add('hidden');
        this.lobbyStatus.textContent = 'Canopy installed to Home Screen for offline play!';
      }
    });

    applyBtn?.addEventListener('click', () => {
      if (!this.pendingUpdate) return;
      if (
        this.pendingUpdate.source === 'service_worker' ||
        this.pendingUpdate.source === 'version_json'
      ) {
        this.updater.applyPwaUpdate();
      } else if (this.pendingUpdate.downloadUrl) {
        if (window.canopyDesktop?.openExternal) {
          window.canopyDesktop.openExternal(this.pendingUpdate.downloadUrl);
        } else {
          window.open(this.pendingUpdate.downloadUrl, '_blank', 'noopener');
        }
      }
    });

    const runUpdateCheck = async (userInitiated: boolean) => {
      if (userInitiated && checkBtn) checkBtn.textContent = 'Checking…';
      const info = await this.updater.checkForUpdates();
      if (userInitiated && checkBtn) checkBtn.textContent = '🔄 Check Updates';
      if (info.available) {
        showUpdateBanner(info);
      } else if (userInitiated) {
        this.lobbyStatus.textContent = navigator.onLine
          ? `You are up to date (v${this.updater.currentVersion}).`
          : `Offline mode — playing cached v${this.updater.currentVersion}.`;
      }
    };

    checkBtn?.addEventListener('click', () => {
      void runUpdateCheck(true);
    });

    // Silent background update check on startup
    void runUpdateCheck(false);

    // Built-in LAN Co-op Server controls when running inside the Windows Desktop .exe!
    const desktopBridge = window.canopyDesktop;
    const desktopBox = document.getElementById('desktop-lan-box');
    const desktopStatus = document.getElementById('desktop-lan-status');
    const desktopBtn = document.getElementById('btn-toggle-desktop-lan');
    if (desktopBridge?.isDesktop && desktopBox && desktopStatus && desktopBtn) {
      desktopBox.classList.remove('hidden');
      let lanRunning = false;
      const refreshDesktopLan = async () => {
        const st = await desktopBridge.getLanHostStatus();
        lanRunning = st.running;
        if (st.running) {
          const url = st.lanUrls[0] ?? `ws://localhost:${st.port ?? 8787}`;
          desktopStatus.textContent = `Built-in LAN Server Running: ${url}`;
          desktopBtn.textContent = '⏹ Stop LAN Server';
          this.inputServerUrl.value = `ws://localhost:${st.port ?? 8787}`;
        } else {
          desktopStatus.textContent = 'Built-in Wi-Fi LAN Server: Stopped';
          desktopBtn.textContent = '📡 Start Built-In LAN Server';
        }
      };
      desktopBtn.addEventListener('click', async () => {
        if (lanRunning) {
          await desktopBridge.stopLanHost();
        } else {
          const res = await desktopBridge.startLanHost(8787);
          if (!res.ok && res.error) {
            this.lobbyStatus.textContent = `LAN Server error: ${res.error}`;
          }
        }
        await refreshDesktopLan();
      });
      void refreshDesktopLan();
    }
  }

  private getActiveBuildTool(): BuildTool {
    const slot = HOTBAR_SLOTS[this.selectedHotbarIdx];
    if (!slot) return null;
    if (slot.id === 'zipline') {
      const world = this.getActiveWorld();
      const player = world && this.localPlayerId ? world.players[this.localPlayerId] : null;
      const cables = (player?.inventory.cable ?? 0) + (world?.sharedStash.cable ?? 0);
      return cables >= 2 ? 'zipline_steel' : 'zipline_vine';
    }
    return slot.buildTool;
  }

  private selectHotbar(idx: number): void {
    this.selectedHotbarIdx = Math.max(0, Math.min(HOTBAR_SLOTS.length - 1, idx));
  }

  private updateCrosshair(pointerLocked: boolean): void {
    const playing = this.mode !== 'lobby' && !this.hud.isCraftOpen();
    const show = playing && (pointerLocked || this.renderer.cameraMode === 'first_person' || this.showTouchControls);
    this.crosshairEl.classList.toggle('hidden', !show);
  }

  private initLobbyDefaults(): void {
    const savedName = localStorage.getItem(PLAYER_NAME_KEY);
    if (savedName) this.inputName.value = savedName;

    const defaultHost =
      window.location.hostname && window.location.hostname !== 'localhost'
        ? `ws://${window.location.hostname}:8787`
        : 'ws://localhost:8787';
    this.inputServerUrl.value = localStorage.getItem(SERVER_URL_KEY) || defaultHost;

    if (localStorage.getItem(SOLO_SAVE_KEY)) {
      this.btnResumeSolo.classList.remove('hidden');
    }

    this.inputRoomCode.addEventListener('input', () => {
      const cleaned = this.inputRoomCode.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      this.inputRoomCode.value =
        cleaned.length > 3 ? `${cleaned.slice(0, 3)}-${cleaned.slice(3)}` : cleaned;
    });
  }

  private bindButtons(): void {
    const getPlayerName = () => {
      const name = this.inputName.value.trim() || 'Ranger';
      localStorage.setItem(PLAYER_NAME_KEY, name);
      return name;
    };

    document.getElementById('btn-play-solo')!.addEventListener('click', () => {
      this.sound.unlock();
      this.startSolo(getPlayerName(), false);
    });

    this.btnResumeSolo.addEventListener('click', () => {
      this.sound.unlock();
      this.startSolo(getPlayerName(), true);
    });

    document.getElementById('btn-host-coop')!.addEventListener('click', () => {
      this.sound.unlock();
      const url = this.inputServerUrl.value.trim();
      localStorage.setItem(SERVER_URL_KEY, url);
      this.lobbyStatus.textContent = `Connecting to ${url}...`;
      this.socket.connect(url, () => {
        this.socket.send({ type: 'create_room', playerName: getPlayerName() });
      });
    });

    document.getElementById('btn-join-coop')!.addEventListener('click', () => {
      this.sound.unlock();
      const code = this.inputRoomCode.value.trim();
      if (!code) {
        this.lobbyStatus.textContent = 'Enter a 6-character Room Code (e.g. K7M-4PX).';
        return;
      }
      const url = this.inputServerUrl.value.trim();
      localStorage.setItem(SERVER_URL_KEY, url);
      this.lobbyStatus.textContent = `Joining room ${code}...`;
      this.socket.connect(url, () => {
        this.socket.send({ type: 'join_room', code, playerName: getPlayerName() });
      });
    });

    // Top-right HUD quick buttons
    document.getElementById('btn-craft')!.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      this.toggleCraftModal();
    });

    document.getElementById('btn-camera')!.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      this.handleToggleCamera();
    });

    document.getElementById('btn-touch-toggle')!.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      this.showTouchControls = !this.showTouchControls;
      this.hud.setTouchVisible(this.showTouchControls);
      this.updateCrosshair(this.controls.pointerLocked);
    });

    document.getElementById('btn-sound')!.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      const muted = this.sound.toggleMute();
      (e.currentTarget as HTMLButtonElement).textContent = muted ? '🔇' : '🔊';
    });

    document.getElementById('btn-menu')!.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      this.controls.clearInputs();
      this.controls.exitPointerLock();
      this.saveSoloState();
      this.returnToLobby();
    });

    document.getElementById('btn-room-badge')!.addEventListener('click', () => {
      if (!this.currentRoomCode) return;
      navigator.clipboard?.writeText(this.currentRoomCode).catch(() => {});
      this.hud.pushToast(`Copied Room Code: ${this.currentRoomCode}`, 'info');
    });

    document.querySelectorAll<HTMLButtonElement>('.ping-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.handlePing(btn.dataset.ping as PingKind);
      });
    });

    // Simplified 3-button Touch Action Cluster (Android Tablets)
    document.getElementById('touch-btn-break')!.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.sound.unlock();
      this.handlePrimaryAction();
    });

    document.getElementById('touch-btn-place')!.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.sound.unlock();
      this.handleSecondaryAction();
    });

    document.getElementById('touch-btn-jump')!.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.sound.unlock();
      this.handleJumpGlide();
    });

    document.getElementById('touch-btn-stealth')!.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.controls.setCrouch(!this.controls.isCrouching());
    });

    const touchSprint = document.getElementById('touch-btn-sprint')!;
    touchSprint.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.controls.setSprint(true);
      touchSprint.classList.add('active');
    });
    const endSprint = () => {
      this.controls.setSprint(false);
      touchSprint.classList.remove('active');
    };
    touchSprint.addEventListener('pointerup', endSprint);
    touchSprint.addEventListener('pointercancel', endSprint);
    touchSprint.addEventListener('pointerleave', endSprint);
  }

  private toggleCraftModal(): void {
    const nextOpen = !this.hud.isCraftOpen();
    if (nextOpen) {
      this.controls.clearInputs();
      this.controls.exitPointerLock();
    }
    this.hud.setCraftOpen(nextOpen);
    this.updateCrosshair(this.controls.pointerLocked);
  }

  private startSolo(playerName: string, resume: boolean): void {
    this.socket.disconnect();
    let sim: GameSimulation;
    if (resume) {
      try {
        const raw = localStorage.getItem(SOLO_SAVE_KEY);
        sim = raw
          ? new GameSimulation(JSON.parse(raw) as WorldState)
          : new GameSimulation(`SOLO-${Math.floor(Math.random() * 99999)}`);
      } catch {
        sim = new GameSimulation(`SOLO-${Math.floor(Math.random() * 99999)}`);
      }
    } else {
      sim = new GameSimulation(`SOLO-${Math.floor(Math.random() * 99999)}`);
    }

    const existingIds = Object.keys(sim.state.players);
    const pid = existingIds[0] ?? 'solo_player';
    if (!sim.state.players[pid]) {
      sim.addPlayer(pid, playerName);
    }

    this.soloSim = sim;
    this.remoteWorld = null;
    this.localPlayerId = pid;
    this.currentRoomCode = null;
    this.mode = 'solo';
    this.lastEventSeqSeen = sim.state.nextEventSeq - 1;
    this.enterGameView();
    this.hud.setRoomCode(null);
    this.hud.pushToast('Keys 1–9 pick blocks & tools · Click to aim · Right-Click to place!', 'info');
  }

  private enterGameView(): void {
    this.controls.clearInputs();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    this.lobbyOverlay.classList.add('hidden');
    this.hudLayer.classList.remove('hidden');
    this.lobbyStatus.textContent = '';
    this.updateCrosshair(this.controls.pointerLocked);
  }

  private returnToLobby(): void {
    this.controls.clearInputs();
    this.controls.exitPointerLock();
    this.socket.disconnect();
    this.mode = 'lobby';
    this.hud.setCraftOpen(false);
    this.hudLayer.classList.add('hidden');
    this.crosshairEl.classList.add('hidden');
    this.lobbyOverlay.classList.remove('hidden');
    if (localStorage.getItem(SOLO_SAVE_KEY)) {
      this.btnResumeSolo.classList.remove('hidden');
    }
  }

  private getActiveWorld(): WorldState | null {
    return this.mode === 'solo' ? this.soloSim?.state ?? null : this.remoteWorld;
  }

  /**
   * Unified Left-Click / Gather / Break / Shove action!
   */
  private handlePrimaryAction(): void {
    const world = this.getActiveWorld();
    const player = world && this.localPlayerId ? world.players[this.localPlayerId] : null;
    if (!world || !player) return;

    this.renderer.triggerMeleeSwing();

    // 1. If aiming at a placed block while holding a block/hands slot, break & reclaim it
    const aimedBlock = this.renderer.findAimedPlacedBlock(world, player);
    if (aimedBlock) {
      if (this.mode === 'solo' && this.soloSim) {
        const res = this.soloSim.breakBlock(player.id, aimedBlock.id);
        if (res.ok) this.sound.playGather();
      } else if (this.mode === 'coop') {
        this.socket.send({ type: 'break_block', blockId: aimedBlock.id });
      }
      return;
    }

    // 2. If near a gatherable resource or dropped pack, gather it!
    const prompt = GameSimulation.computeContextPrompt(world, player.id);
    if (prompt.kind === 'gather' || prompt.kind === 'pack') {
      this.triggerInteract();
      return;
    }

    // 3. Otherwise shove / strike nearby Branch Crawlers!
    if (this.mode === 'solo' && this.soloSim) {
      const res = this.soloSim.meleeShove(player.id);
      if (res.hits > 0) this.sound.playGather();
    } else if (this.mode === 'coop') {
      this.socket.send({ type: 'melee_shove' });
    }
  }

  /**
   * Unified Right-Click / E / Place / Use action driven cleanly by the selected 1–9 Hotbar slot!
   */
  private handleSecondaryAction(screenX?: number, screenY?: number): void {
    const world = this.getActiveWorld();
    const player = world && this.localPlayerId ? world.players[this.localPlayerId] : null;
    if (!world || !player) return;

    const slot = HOTBAR_SLOTS[this.selectedHotbarIdx] ?? HOTBAR_SLOTS[0];

    // Slots 2 & 3: Place 3D Wood Platform Block or Canopy Barricade Block!
    if (slot.id === 'block_plank' || slot.id === 'block_barricade') {
      const kind: BlockKind = slot.id === 'block_plank' ? 'plank' : 'barricade';
      const target = this.renderer.getBlockPlacementTarget(player);
      if (this.mode === 'solo' && this.soloSim) {
        const res = this.soloSim.placeBlock(player.id, kind, target.x, target.y, target.z);
        this.hud.pushToast(res.message, res.ok ? 'build' : 'danger');
        if (res.ok) this.sound.playBuild();
      } else if (this.mode === 'coop') {
        this.socket.send({ type: 'place_block', kind, x: target.x, y: target.y, z: target.z });
      }
      return;
    }

    // Slots 4 & 5: Build Rope Bridge or Downhill Zipline toward aimed/tapped tree!
    if (slot.id === 'bridge' || slot.id === 'zipline') {
      if (!player.currentPlatformId) return;
      const tool = this.getActiveBuildTool();
      if (tool !== 'bridge' && tool !== 'zipline_vine' && tool !== 'zipline_steel') return;

      const target =
        typeof screenX === 'number' && typeof screenY === 'number'
          ? this.renderer.pickPlatformAtScreen(screenX, screenY) ??
            this.renderer.pickAimedBuildPlatform(world, player, tool)
          : this.renderer.pickAimedBuildPlatform(world, player, tool);

      if (!target || target.id === player.currentPlatformId) {
        this.hud.pushToast(
          slot.id === 'bridge'
            ? 'Aim at a glowing green tree within bridge reach!'
            : 'Aim at a lower glowing cyan tree for a downhill zipline!',
          'info',
        );
        return;
      }

      const kind = slot.id === 'bridge' ? 'bridge' : 'zipline';
      const useSteel = tool === 'zipline_steel';
      if (this.mode === 'solo' && this.soloSim) {
        const res = this.soloSim.buildLink(player.id, kind, player.currentPlatformId, target.id, useSteel);
        this.hud.pushToast(res.message, res.ok ? 'build' : 'danger');
        if (res.ok) this.sound.playBuild();
      } else if (this.mode === 'coop') {
        this.socket.send({
          type: 'build_link',
          kind,
          fromPlatformId: player.currentPlatformId,
          toPlatformId: target.id,
          useSteelCable: useSteel,
        });
      }
      return;
    }

    // Slot 6: Hang Glider (launch if equipped & airborne/ready, else build Launch Perch!)
    if (slot.id === 'glider_perch') {
      if (player.gliderTier > 0) {
        this.handleJumpGlide();
      } else if (player.currentPlatformId) {
        if (this.mode === 'solo' && this.soloSim) {
          const res = this.soloSim.buildLaunchPerch(player.id, player.currentPlatformId);
          this.hud.pushToast(res.message, res.ok ? 'build' : 'danger');
          if (res.ok) this.sound.playBuild();
        } else if (this.mode === 'coop') {
          this.socket.send({ type: 'build_launch_perch', platformId: player.currentPlatformId });
        }
      }
      return;
    }

    // Slot 7: Toss Noise Decoy
    if (slot.id === 'decoy') {
      if (this.mode === 'solo' && this.soloSim) {
        const res = this.soloSim.throwDecoy(player.id);
        this.hud.pushToast(res.message, res.ok ? 'info' : 'danger');
        if (res.ok) this.sound.playPing();
      } else if (this.mode === 'coop') {
        this.socket.send({ type: 'throw_decoy' });
      }
      return;
    }

    // Slot 8: Eat Food (prefers Canned Rations if hungry, else Berries)
    if (slot.id === 'food') {
      const foodId: ResourceId | null =
        (player.inventory.canned_food ?? 0) > 0
          ? 'canned_food'
          : (player.inventory.berries ?? 0) > 0
            ? 'berries'
            : null;
      if (!foodId) {
        this.hud.pushToast('No food in backpack — gather Canopy Berries!', 'info');
        return;
      }
      this.handleConsume(foodId);
      return;
    }

    // Slot 9: Drink Clean Water (or apply Medkit if hurt)
    if (slot.id === 'water_med') {
      const itemId: ResourceId | null =
        player.health < 65 && (player.inventory.medkit ?? 0) > 0
          ? 'medkit'
          : (player.inventory.water ?? 0) > 0
            ? 'water'
            : (player.inventory.medkit ?? 0) > 0
              ? 'medkit'
              : null;
      if (!itemId) {
        this.hud.pushToast('No water or medkits — collect rain pockets or build Rain Catcher!', 'info');
        return;
      }
      this.handleConsume(itemId);
      return;
    }

    // Slot 1 (Hands): Context Interact (Ride Zipline, Use Mother Tree Stairs, Gather, Recover Pack)
    this.triggerInteract();
  }

  private triggerInteract(): void {
    if (this.mode === 'solo' && this.soloSim && this.localPlayerId) {
      const prompt = this.soloSim.getContextPrompt(this.localPlayerId);
      const res = this.soloSim.triggerInteract(this.localPlayerId);
      if (res.ok) {
        if (prompt.kind === 'zipline') this.sound.playZipline();
        else if (prompt.kind === 'gather' || prompt.kind === 'pack') this.sound.playGather();
      }
    } else if (this.mode === 'coop') {
      this.socket.send({ type: 'interact' });
    }
  }

  private handleJumpGlide(): void {
    if (this.mode === 'solo' && this.soloSim && this.localPlayerId) {
      const res = this.soloSim.triggerJumpGlide(this.localPlayerId);
      if (res.ok) this.sound.playGlideLaunch();
      else if (res.message) this.hud.pushToast(res.message, 'info');
    } else if (this.mode === 'coop') {
      this.socket.send({ type: 'jump_glide' });
    }
  }

  private handleCraft(recipeId: CraftRecipeId): void {
    if (this.mode === 'solo' && this.soloSim && this.localPlayerId) {
      const res = this.soloSim.craftItem(this.localPlayerId, recipeId);
      this.hud.pushToast(res.message, res.ok ? 'craft' : 'danger');
      if (res.ok) this.sound.playCraft();
    } else if (this.mode === 'coop') {
      this.socket.send({ type: 'craft', recipeId });
    }
  }

  private handleBuildStation(padId: string, kind: Exclude<StationKind, 'stash_chest'>): void {
    if (this.mode === 'solo' && this.soloSim && this.localPlayerId) {
      const res = this.soloSim.buildStation(this.localPlayerId, padId, kind);
      this.hud.pushToast(res.message, res.ok ? 'build' : 'danger');
      if (res.ok) this.sound.playBuild();
    } else if (this.mode === 'coop') {
      this.socket.send({ type: 'build_station', padId, stationKind: kind });
    }
  }

  private handleStashTransfer(
    resourceId: ResourceId,
    direction: 'deposit' | 'withdraw',
    amount: number,
  ): void {
    if (this.mode === 'solo' && this.soloSim && this.localPlayerId) {
      const res = this.soloSim.transferStash(this.localPlayerId, resourceId, direction, amount);
      if (!res.ok) this.hud.pushToast(res.message, 'info');
    } else if (this.mode === 'coop') {
      this.socket.send({ type: 'stash_transfer', resourceId, direction, amount });
    }
  }

  private handleConsume(resourceId: ResourceId): void {
    if (this.mode === 'solo' && this.soloSim && this.localPlayerId) {
      const res = this.soloSim.consumeItem(this.localPlayerId, resourceId);
      this.hud.pushToast(res.message, res.ok ? 'info' : 'danger');
    } else if (this.mode === 'coop') {
      this.socket.send({ type: 'consume', resourceId });
    }
  }

  private syncControlCameraMode(mode: 'third_person' | 'first_person' | 'isometric'): void {
    this.controls.cameraRelativeMovement = mode !== 'isometric';
    this.controls.firstPersonFacingLock = mode === 'first_person';
  }

  private handleToggleCamera(): void {
    const mode = this.renderer.toggleCameraMode();
    this.syncControlCameraMode(mode);
    this.updateCrosshair(this.controls.pointerLocked);
    const label =
      mode === 'first_person'
        ? 'Camera: First-Person View'
        : mode === 'third_person'
          ? 'Camera: Roblox 3rd-Person View'
          : 'Camera: Elevated Canopy Overview';
    this.hud.pushToast(label, 'info');
  }

  private handlePing(kind: PingKind): void {
    if (this.mode === 'solo' && this.soloSim && this.localPlayerId) {
      this.soloSim.sendPing(this.localPlayerId, kind);
      this.sound.playPing();
    } else if (this.mode === 'coop') {
      this.socket.send({ type: 'send_ping', kind });
    }
  }

  private processNewEvents(world: WorldState): void {
    for (const ev of world.events) {
      if (ev.seq <= this.lastEventSeqSeen) continue;
      this.lastEventSeqSeen = ev.seq;
      this.hud.pushToast(ev.text, ev.type);
      if (ev.type === 'build') this.sound.playBuild();
      else if (ev.type === 'craft') this.sound.playCraft();
      else if (ev.type === 'danger') this.sound.playDanger();
      else if (ev.type === 'ping') this.sound.playPing();
      else if (ev.type === 'gather') this.sound.playGather();
    }
  }

  private saveSoloState(): void {
    if (this.mode !== 'solo' || !this.soloSim) return;
    try {
      localStorage.setItem(SOLO_SAVE_KEY, JSON.stringify(this.soloSim.state));
    } catch {
      // Ignore storage quota errors
    }
  }

  private loop(nowMs: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    this.controls.stepKeyboardLook(dt);
    const camYaw =
      this.renderer.cameraMode !== 'isometric' ? this.renderer.lookYaw : undefined;

    if (this.mode === 'solo' && this.soloSim && this.localPlayerId) {
      const input = this.controls.sampleInput(camYaw);
      this.soloSim.setInput(this.localPlayerId, input);
      this.accumulator += dt;
      while (this.accumulator >= SIM_DT) {
        this.soloSim.step(SIM_DT);
        this.accumulator -= SIM_DT;
      }
      this.processNewEvents(this.soloSim.state);

      this.autoSaveTimer += dt;
      if (this.autoSaveTimer >= 10) {
        this.autoSaveTimer = 0;
        this.saveSoloState();
      }
    } else if (this.mode === 'coop') {
      this.netSendTimer += dt;
      if (this.netSendTimer >= SIM_DT) {
        this.netSendTimer = 0;
        this.socket.send({ type: 'input', input: this.controls.sampleInput(camYaw) });
      }
    }

    const world = this.getActiveWorld();
    if (world && this.localPlayerId && world.players[this.localPlayerId]) {
      const player = world.players[this.localPlayerId];
      const prompt = GameSimulation.computeContextPrompt(world, this.localPlayerId);
      const activeTool = this.getActiveBuildTool();
      this.renderer.updateCamera(player, dt);
      this.renderer.render(
        world,
        this.localPlayerId,
        activeTool,
        nowMs / 1000,
        prompt.kind !== 'none' ? prompt.label : '',
      );
      this.hud.update(world, player, prompt, this.selectedHotbarIdx, this.controls.isCrouching());
    } else {
      if (!this.soloSim) {
        this.soloSim = new GameSimulation('PREVIEW-CANOPY');
      }
      this.renderer.camera.x = Math.cos(nowMs * 0.00015) * 260;
      this.renderer.camera.y = Math.sin(nowMs * 0.00012) * 180;
      this.renderer.camera.z = 26;
      this.renderer.render(this.soloSim.state, null, null, nowMs / 1000);
    }

    requestAnimationFrame((t) => this.loop(t));
  }
}

new CanopyApp();
