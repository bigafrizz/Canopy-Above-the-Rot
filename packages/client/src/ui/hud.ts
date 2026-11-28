import {
  CRAFT_RECIPES,
  RESOURCE_META,
  STATION_RECIPES,
  formatCost,
  hasResources,
  type ContextPrompt,
  type CraftRecipeId,
  type PlayerState,
  type ResourceId,
  type StationKind,
  type WorldState,
} from '@canopy/shared';
import type { BuildTool } from '../render/renderer3d.js';

export type HotbarSlotId =
  | 'hands'
  | 'block_plank'
  | 'block_barricade'
  | 'bridge'
  | 'zipline'
  | 'glider_perch'
  | 'decoy'
  | 'food'
  | 'water_med';

export interface HotbarSlotDef {
  id: HotbarSlotId;
  key: number; // 1..9
  name: string;
  hint: string;
  buildTool: BuildTool;
}

export const HOTBAR_SLOTS: HotbarSlotDef[] = [
  { id: 'hands', key: 1, name: 'Hands / Spear', hint: 'L-Click: Gather / Hit · R-Click: Zipline / Stairs', buildTool: null },
  { id: 'block_plank', key: 2, name: 'Wood Platform Block', hint: '1 Wood · R-Click to place walkable 3D block', buildTool: 'block_plank' },
  { id: 'block_barricade', key: 3, name: 'Canopy Barricade', hint: '1 Wood, 1 Vines · R-Click to place wall block', buildTool: 'block_barricade' },
  { id: 'bridge', key: 4, name: 'Rope Bridge', hint: '4 Wood, 3 Vines · R-Click / Tap glowing green tree', buildTool: 'bridge' },
  { id: 'zipline', key: 5, name: 'Downhill Zipline', hint: '3 Wood, 4 Vines, 1 Resin (or Cable) · R-Click lower tree', buildTool: 'zipline_vine' },
  { id: 'glider_perch', key: 6, name: 'Hang Glider / Perch', hint: 'Space: Glide · R-Click: Build Launch Perch (5 WD, 3 VN)', buildTool: 'launch_perch' },
  { id: 'decoy', key: 7, name: 'Noise Decoy', hint: 'R-Click: Toss clatter decoy to distract zombies', buildTool: null },
  { id: 'food', key: 8, name: 'Food (Berries / Rations)', hint: 'R-Click: Eat to restore Hunger & Health', buildTool: null },
  { id: 'water_med', key: 9, name: 'Water / Medkit', hint: 'R-Click: Drink Water or apply Medkit', buildTool: null },
];

export interface HudActions {
  onSelectHotbar: (slotIdx: number) => void;
  onCraft: (recipeId: CraftRecipeId) => void;
  onBuildStation: (padId: string, kind: Exclude<StationKind, 'stash_chest'>) => void;
  onStashTransfer: (resourceId: ResourceId, direction: 'deposit' | 'withdraw', amount: number) => void;
}

const ORDERED_RESOURCES: ResourceId[] = [
  'wood',
  'vines',
  'resin',
  'tarp',
  'scrap',
  'cable',
  'berries',
  'canned_food',
  'water',
  'medkit',
];

function drawHotbarIcon(canvas: HTMLCanvasElement, slotId: HotbarSlotId): void {
  canvas.width = 36;
  canvas.height = 36;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 36, 36);

  if (slotId === 'block_plank') {
    // Crisp isometric 3D Wood Plank Block icon (OtterCraft style!)
    ctx.fillStyle = '#cfa16d';
    ctx.beginPath();
    ctx.moveTo(18, 5); ctx.lineTo(32, 12); ctx.lineTo(18, 19); ctx.lineTo(4, 12); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#9c663b';
    ctx.beginPath();
    ctx.moveTo(4, 12); ctx.lineTo(18, 19); ctx.lineTo(18, 30); ctx.lineTo(4, 23); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#7c4e2b';
    ctx.beginPath();
    ctx.moveTo(32, 12); ctx.lineTo(18, 19); ctx.lineTo(18, 30); ctx.lineTo(32, 23); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(40,20,8,0.45)';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(11, 8.5); ctx.lineTo(25, 15.5); ctx.stroke();
    return;
  }

  if (slotId === 'block_barricade') {
    // 3D Log Barricade Block wrapped in green vines
    ctx.fillStyle = '#a87043';
    ctx.fillRect(6, 5, 24, 26);
    ctx.fillStyle = '#7c4e2b';
    ctx.fillRect(10, 5, 4, 26);
    ctx.fillRect(22, 5, 4, 26);
    ctx.fillStyle = '#65a30d';
    ctx.fillRect(5, 14, 26, 6);
    ctx.strokeStyle = '#365314';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(6, 5, 24, 26);
    return;
  }

  // Stylized centered glyph for tools/traversal/consumables
  const map: Record<HotbarSlotId, { bg: string; glyph: string }> = {
    hands: { bg: '#334155', glyph: '🪵' },
    block_plank: { bg: '#9c663b', glyph: '🟫' },
    block_barricade: { bg: '#65a30d', glyph: '🧱' },
    bridge: { bg: '#166534', glyph: '🌉' },
    zipline: { bg: '#075985', glyph: '⚡' },
    glider_perch: { bg: '#0369a1', glyph: '🪁' },
    decoy: { bg: '#92400e', glyph: '🔔' },
    food: { bg: '#9f1239', glyph: '🫐' },
    water_med: { bg: '#0284c7', glyph: '💧' },
  };
  const item = map[slotId];
  ctx.fillStyle = item.bg;
  ctx.beginPath();
  ctx.roundRect(3, 3, 30, 30, 7);
  ctx.fill();
  ctx.font = '18px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(item.glyph, 18, 19);
}

export class HudController {
  private barHp = document.getElementById('bar-hp')!;
  private valHp = document.getElementById('val-hp')!;
  private barStm = document.getElementById('bar-stm')!;
  private valStm = document.getElementById('val-stm')!;
  private barFood = document.getElementById('bar-food')!;
  private barWater = document.getElementById('bar-water')!;
  private altPill = document.getElementById('alt-pill')!;
  private windPill = document.getElementById('wind-pill')!;
  private gearPill = document.getElementById('gear-pill')!;
  private resourceStrip = document.getElementById('resource-strip')!;
  private hotbarEl = document.getElementById('hotbar')!;
  private selectedBannerEl = document.getElementById('selected-slot-banner')!;
  private interactPromptEl = document.getElementById('interact-prompt')!;
  private touchControlsEl = document.getElementById('touch-controls')!;
  private touchToggleBtn = document.getElementById('btn-touch-toggle')!;
  private touchStealthBtn = document.getElementById('touch-btn-stealth')!;
  private touchPlaceLabel = document.getElementById('touch-place-label')!;
  private touchJumpLabel = document.getElementById('touch-jump-label')!;
  private craftModal = document.getElementById('craft-modal')!;
  private craftLocationNote = document.getElementById('craft-location-note')!;
  private craftTabBody = document.getElementById('craft-tab-body')!;
  private toastFeed = document.getElementById('toast-feed')!;
  private roomBadge = document.getElementById('btn-room-badge')!;
  private roomCodeText = document.getElementById('room-code-text')!;

  private activeTab: 'craft' | 'stations' | 'stash' = 'craft';
  private lastResourceHash = '';
  private lastHotbarHash = '';
  private lastModalHash = '';
  private slotEls: HTMLElement[] = [];
  private slotBadges: HTMLElement[] = [];
  private actions: HudActions;

  constructor(actions: HudActions) {
    this.actions = actions;
    this.buildHotbarDom();

    document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = btn.dataset.tab as 'craft' | 'stations' | 'stash';
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.lastModalHash = '';
      });
    });

    document.getElementById('btn-close-craft')!.addEventListener('click', () => {
      this.setCraftOpen(false);
    });
  }

  private buildHotbarDom(): void {
    this.hotbarEl.innerHTML = '';
    this.slotEls = [];
    this.slotBadges = [];

    HOTBAR_SLOTS.forEach((slot, idx) => {
      const el = document.createElement('div');
      el.className = `hotbar-slot${idx === 0 ? ' active' : ''}`;
      el.title = `${slot.key}: ${slot.name} — ${slot.hint}`;

      const num = document.createElement('span');
      num.className = 'slot-num';
      num.textContent = String(slot.key);
      el.appendChild(num);

      const icon = document.createElement('canvas');
      icon.className = 'slot-icon';
      drawHotbarIcon(icon, slot.id);
      el.appendChild(icon);

      const badge = document.createElement('span');
      badge.className = 'slot-badge';
      el.appendChild(badge);

      el.addEventListener('click', () => {
        this.actions.onSelectHotbar(idx);
      });

      this.hotbarEl.appendChild(el);
      this.slotEls.push(el);
      this.slotBadges.push(badge);
    });
  }

  public setTouchVisible(visible: boolean): void {
    this.touchControlsEl.classList.toggle('hidden', !visible);
    this.touchToggleBtn.classList.toggle('active', visible);
  }

  public setRoomCode(code: string | null): void {
    if (code) {
      this.roomCodeText.textContent = code;
      this.roomBadge.classList.remove('hidden');
    } else {
      this.roomBadge.classList.add('hidden');
    }
  }

  public isCraftOpen(): boolean {
    return !this.craftModal.classList.contains('hidden');
  }

  public setCraftOpen(open: boolean): void {
    this.craftModal.classList.toggle('hidden', !open);
    if (open) this.lastModalHash = '';
  }

  public pushToast(text: string, kind: string = 'info'): void {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = text;
    this.toastFeed.prepend(el);
    while (this.toastFeed.children.length > 3) {
      this.toastFeed.lastElementChild?.remove();
    }
    window.setTimeout(() => el.remove(), 3400);
  }

  public update(
    world: WorldState,
    player: PlayerState,
    prompt: ContextPrompt,
    selectedSlotIdx: number,
    crouchingUI: boolean,
  ): void {
    // Vitals
    this.barHp.style.width = `${Math.max(0, Math.min(100, player.health))}%`;
    this.valHp.textContent = String(Math.round(player.health));
    this.barStm.style.width = `${Math.max(0, Math.min(100, player.stamina))}%`;
    this.valStm.textContent = String(Math.round(player.stamina));
    this.barFood.style.width = `${Math.max(0, Math.min(100, player.hunger))}%`;
    this.barWater.style.width = `${Math.max(0, Math.min(100, player.thirst))}%`;

    // Altitude & Zone
    const plat = world.platforms.find((p) => p.id === player.currentPlatformId);
    const zoneName =
      player.mode === 'gliding'
        ? 'GLIDING'
        : player.mode === 'ziplining'
          ? 'ZIPLINING'
          : plat?.label ?? (plat?.tier === 'low_ruin' ? 'Low Ruin' : 'Canopy');
    this.altPill.innerHTML = `ALT <strong>${Math.round(player.z)}m</strong> · ${zoneName}`;

    // Time & Wind
    const phase =
      world.timeOfDay < 0.35
        ? 'Morning'
        : world.timeOfDay < 0.68
          ? 'Day'
          : world.timeOfDay < 0.85
            ? 'Dusk'
            : 'Night';
    this.windPill.textContent = `DAY ${world.dayCount} · ${phase}`;

    // Gear Summary
    const parts: string[] = [];
    if (player.gliderTier === 2) parts.push('Reinforced Glider');
    else if (player.gliderTier === 1) parts.push('Hang Glider');
    else parts.push('No Glider');
    if (player.hasSafetyGrapple) parts.push('Grapple');
    if (player.hasBranchSpear) parts.push('Spear');
    this.gearPill.textContent = parts.join(' · ');

    // Contextual Interact Prompt above Hotbar
    if (prompt.kind !== 'none') {
      const hintKey = prompt.kind === 'gather' ? '[L-Click / E]' : '[R-Click / E]';
      this.interactPromptEl.textContent = `${hintKey} ${prompt.label}`;
      this.interactPromptEl.classList.remove('hidden');
    } else {
      this.interactPromptEl.classList.add('hidden');
    }

    // Touch button dynamic labels
    this.touchStealthBtn.classList.toggle('active', crouchingUI);
    this.touchJumpLabel.textContent =
      player.mode === 'gliding'
        ? '🪂 Land'
        : player.gliderTier > 0
          ? '🪁 Jump / Glide'
          : '⬆️ Jump';

    // Update 1–9 Hotbar selection & live availability counts
    const atMother = plat?.tier === 'mother';
    const pool = atMother ? world.sharedStash : undefined;
    const countOf = (id: ResourceId) => (player.inventory[id] ?? 0) + (pool?.[id] ?? 0);

    const slot = HOTBAR_SLOTS[selectedSlotIdx] ?? HOTBAR_SLOTS[0];
    this.touchPlaceLabel.textContent =
      slot.id === 'hands'
        ? prompt.kind === 'zipline'
          ? 'Ride Zip'
          : prompt.kind === 'stairs'
            ? 'Use Lift'
            : 'Use'
        : slot.id === 'food'
          ? 'Eat'
          : slot.id === 'water_med'
            ? 'Drink'
            : slot.id === 'decoy'
              ? 'Toss'
              : 'Place';

    const woodN = countOf('wood');
    const vineN = countOf('vines');
    const resinN = countOf('resin');
    const cableN = countOf('cable');
    const foodN = (player.inventory.berries ?? 0) + (player.inventory.canned_food ?? 0);
    const waterMedN = (player.inventory.water ?? 0) + (player.inventory.medkit ?? 0);

    const hotbarHash = `${selectedSlotIdx}|${woodN}|${vineN}|${resinN}|${cableN}|${player.gliderTier}|${player.hasBranchSpear}|${player.decoys}|${foodN}|${waterMedN}`;
    if (hotbarHash !== this.lastHotbarHash) {
      this.lastHotbarHash = hotbarHash;

      const labelExtra =
        slot.id === 'hands' && player.hasBranchSpear
          ? 'Branch Spear'
          : slot.id === 'glider_perch' && player.gliderTier > 0
            ? `Hang Glider T${player.gliderTier} / Launch Perch`
            : slot.name;
      this.selectedBannerEl.textContent = `${slot.key} · ${labelExtra} — ${slot.hint}`;

      const badges: Array<{ text: string; available: boolean }> = [
        { text: player.hasBranchSpear ? 'SPR' : '', available: true },
        { text: `${woodN}`, available: woodN >= 1 },
        { text: `${Math.min(woodN, vineN)}`, available: woodN >= 1 && vineN >= 1 },
        { text: `${Math.floor(Math.min(woodN / 4, vineN / 3))}`, available: woodN >= 4 && vineN >= 3 },
        {
          text: cableN >= 2 ? 'STL' : `${Math.floor(Math.min(woodN / 3, vineN / 4, resinN))}`,
          available: (woodN >= 3 && vineN >= 4 && resinN >= 1) || (woodN >= 3 && cableN >= 2),
        },
        {
          text: player.gliderTier > 0 ? `T${player.gliderTier}` : `${Math.floor(Math.min(woodN / 5, vineN / 3))}`,
          available: player.gliderTier > 0 || (woodN >= 5 && vineN >= 3),
        },
        { text: `${player.decoys}`, available: player.decoys > 0 },
        { text: `${foodN}`, available: foodN > 0 },
        { text: `${waterMedN}`, available: waterMedN > 0 },
      ];

      this.slotEls.forEach((el, i) => {
        el.classList.toggle('active', i === selectedSlotIdx);
        el.classList.toggle('dim', !badges[i].available);
        this.slotBadges[i].textContent = badges[i].text;
      });
    }

    // Resource Strip
    const resHash = ORDERED_RESOURCES.map((k) => `${k}:${player.inventory[k] ?? 0}`).join('|');
    if (resHash !== this.lastResourceHash) {
      this.lastResourceHash = resHash;
      this.resourceStrip.innerHTML = ORDERED_RESOURCES.slice(0, 6)
        .map((k) => {
          const meta = RESOURCE_META[k];
          const qty = player.inventory[k] ?? 0;
          return `<span class="res-chip" title="${meta.label}"><span class="res-dot" style="background:${meta.color}"></span>${meta.short} ${qty}</span>`;
        })
        .join('');
    }

    if (this.isCraftOpen()) {
      this.renderCraftModal(world, player);
    }
  }

  private renderCraftModal(world: WorldState, player: PlayerState): void {
    const plat = world.platforms.find((p) => p.id === player.currentPlatformId);
    const atMother = plat?.tier === 'mother';
    const stashHash = JSON.stringify(world.sharedStash);
    const stationsHash = world.stations.map((s) => `${s.id}:${s.builtKind}`).join(',');
    const modalHash = `${this.activeTab}|${atMother}|${this.lastResourceHash}|${stashHash}|${stationsHash}|${player.gliderTier}|${player.hasSafetyGrapple}|${player.hasBranchSpear}`;
    if (modalHash === this.lastModalHash) return;
    this.lastModalHash = modalHash;

    this.craftLocationNote.textContent = atMother
      ? 'At Mother Tree — Crafting automatically draws from your backpack + Shared Stash.'
      : 'Out in the forest — Return to the Mother Tree to build stations or craft Glider/Workbench gear.';

    this.craftTabBody.innerHTML = '';
    const pool = atMother ? world.sharedStash : undefined;

    if (this.activeTab === 'craft') {
      for (const r of CRAFT_RECIPES) {
        const hasStation = !r.requiresStation || world.stations.some((s) => s.builtKind === r.requiresStation);
        const owned =
          (r.id === 'glider_t1' && player.gliderTier >= 1) ||
          (r.id === 'glider_t2' && player.gliderTier >= 2) ||
          (r.id === 'safety_grapple' && player.hasSafetyGrapple) ||
          (r.id === 'branch_spear' && player.hasBranchSpear);
        const canAfford = hasResources(player.inventory, r.cost, pool);
        const locationOk = !r.requiresStation || atMother;
        const canCraft = !owned && hasStation && locationOk && canAfford;

        const card = document.createElement('div');
        card.className = 'recipe-card';
        const reqLabel = r.requiresStation
          ? `Requires: ${r.requiresStation.replace('_', ' ')}`
          : 'Field Craftable';
        card.innerHTML = `
          <div>
            <h4>${r.name}</h4>
            <p>${r.description}</p>
            <p style="color:${hasStation ? '#6ee7b7' : '#fda4af'}">${reqLabel}</p>
          </div>
          <div class="recipe-footer">
            <span class="recipe-cost">${formatCost(r.cost)}</span>
            <button class="mini-cta" ${canCraft ? '' : 'disabled'}>${owned ? 'Equipped' : 'Craft'}</button>
          </div>
        `;
        card.querySelector('button')!.addEventListener('click', () => this.actions.onCraft(r.id));
        this.craftTabBody.appendChild(card);
      }
      return;
    }

    if (this.activeTab === 'stations') {
      const openPads = world.stations.filter((s) => s.builtKind === null);
      for (const recipe of Object.values(STATION_RECIPES)) {
        const alreadyBuilt = world.stations.some((s) => s.builtKind === recipe.kind);
        const canAfford = hasResources(player.inventory, recipe.cost, pool);
        const pad = openPads[0];
        const canBuild = !alreadyBuilt && atMother && Boolean(pad) && canAfford;

        const card = document.createElement('div');
        card.className = 'recipe-card';
        card.innerHTML = `
          <div>
            <h4>${recipe.name}</h4>
            <p>${recipe.description}</p>
          </div>
          <div class="recipe-footer">
            <span class="recipe-cost">${formatCost(recipe.cost)}</span>
            <button class="mini-cta" ${canBuild ? '' : 'disabled'}>${alreadyBuilt ? 'Built ✓' : 'Build'}</button>
          </div>
        `;
        if (pad) {
          card
            .querySelector('button')!
            .addEventListener('click', () => this.actions.onBuildStation(pad.id, recipe.kind));
        }
        this.craftTabBody.appendChild(card);
      }
      return;
    }

    for (const id of ORDERED_RESOURCES) {
      const meta = RESOURCE_META[id];
      const bagQty = player.inventory[id] ?? 0;
      const stashQty = world.sharedStash[id] ?? 0;
      const row = document.createElement('div');
      row.className = 'stash-row';
      row.innerHTML = `
        <div>
          <strong>${meta.label}</strong>
          <div style="font-size:12px;color:#94b5a6">Backpack: ${bagQty} · Mother Stash: ${stashQty}</div>
        </div>
        <div class="stash-actions">
          <button class="mini-cta dep" ${atMother && bagQty > 0 ? '' : 'disabled'}>Store +1</button>
          <button class="mini-cta wdr" ${atMother && stashQty > 0 ? '' : 'disabled'}>Take +1</button>
        </div>
      `;
      row.querySelector('.dep')!.addEventListener('click', () => this.actions.onStashTransfer(id, 'deposit', 1));
      row.querySelector('.wdr')!.addEventListener('click', () => this.actions.onStashTransfer(id, 'withdraw', 1));
      this.craftTabBody.appendChild(row);
    }
  }
}
