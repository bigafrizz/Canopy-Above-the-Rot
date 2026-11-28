import type { PlayerInput } from '@canopy/shared';

export interface ControlCallbacks {
  isPlaying: () => boolean;
  onPrimaryAction: () => void; // Left-Click / Gather / Break Block / Shove
  onSecondaryAction: (screenX?: number, screenY?: number) => void; // Right-Click / E / Place Block / Build Link / Use
  onJumpGlide: () => void;
  onSelectHotbar: (slotIdx: number) => void; // 0..8 for keys 1..9
  onCycleHotbar: (delta: number) => void;
  onToggleCraft: () => void;
  onToggleCamera: () => void;
  onEscapeMenu: () => void;
  onZoomDelta: (delta: number) => void;
  onLookDelta: (dYaw: number, dPitch: number) => void;
  onPointerLockChange: (locked: boolean) => void;
  onFirstGesture: () => void;
}

export class TabletControlManager {
  private keys = new Set<string>();
  private joyX = 0;
  private joyY = 0;
  private joyPointerId: number | null = null;
  private joyCenter = { x: 0, y: 0 };
  private crouchToggle = false;
  private sprintHold = false;
  private activeCanvasPointers = new Map<
    number,
    { x: number; y: number; startX: number; startY: number; dragged: boolean; button: number }
  >();
  private lastPinchDist: number | null = null;
  private seq = 1;

  public pointerLocked = false;
  public isTouchDevice: boolean;
  public cameraRelativeMovement = true;
  public firstPersonFacingLock = false;

  private joyZone: HTMLElement;
  private joyKnob: HTMLElement;
  private canvas: HTMLCanvasElement;
  private callbacks: ControlCallbacks;

  constructor(
    canvas: HTMLCanvasElement,
    joyZone: HTMLElement,
    joyKnob: HTMLElement,
    callbacks: ControlCallbacks,
  ) {
    this.canvas = canvas;
    this.joyZone = joyZone;
    this.joyKnob = joyKnob;
    this.callbacks = callbacks;

    this.isTouchDevice =
      window.matchMedia('(pointer: coarse)').matches ||
      navigator.maxTouchPoints > 0 ||
      'ontouchstart' in window;

    this.bindJoystick();
    this.bindPointerAndMouse();
    this.bindKeyboard();
  }

  public requestPointerLock(): void {
    if (this.isTouchDevice) return;
    try {
      const maybePromise = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      maybePromise?.catch?.(() => {});
    } catch {
      // Fallback drag-look stays seamlessly active if pointer lock is blocked
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
  }

  public clearInputs(): void {
    this.keys.clear();
    this.joyX = 0;
    this.joyY = 0;
    this.joyPointerId = null;
    this.sprintHold = false;
    this.joyKnob.style.transform = 'translate(0px, 0px)';
    this.activeCanvasPointers.clear();
    this.lastPinchDist = null;
  }

  public setCrouch(enabled: boolean): void {
    this.crouchToggle = enabled;
  }

  public isCrouching(): boolean {
    return this.crouchToggle;
  }

  public setSprint(held: boolean): void {
    this.sprintHold = held;
  }

  public isSprinting(): boolean {
    return this.sprintHold || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  public stepKeyboardLook(dt: number): void {
    if (!this.cameraRelativeMovement || !this.callbacks.isPlaying()) return;
    const yawRate = 2.25 * dt;
    const pitchRate = 1.45 * dt;
    let dYaw = 0;
    let dPitch = 0;
    if (this.keys.has('ArrowLeft')) dYaw -= yawRate;
    if (this.keys.has('ArrowRight')) dYaw += yawRate;
    if (this.keys.has('ArrowUp')) dPitch += pitchRate;
    if (this.keys.has('ArrowDown')) dPitch -= pitchRate;
    if (dYaw !== 0 || dPitch !== 0) {
      this.callbacks.onLookDelta(dYaw, dPitch);
    }
  }

  public sampleInput(cameraYaw?: number): PlayerInput {
    if (!this.callbacks.isPlaying()) {
      return {
        moveX: 0,
        moveY: 0,
        sprint: false,
        crouch: false,
        jumpGlide: false,
        interact: false,
        seq: this.seq++,
      };
    }

    let kx = 0;
    let ky = 0;
    if (this.keys.has('KeyW')) ky -= 1;
    if (this.keys.has('KeyS')) ky += 1;
    if (this.keys.has('KeyA')) kx -= 1;
    if (this.keys.has('KeyD')) kx += 1;

    if (!this.cameraRelativeMovement) {
      if (this.keys.has('ArrowUp')) ky -= 1;
      if (this.keys.has('ArrowDown')) ky += 1;
      if (this.keys.has('ArrowLeft')) kx -= 1;
      if (this.keys.has('ArrowRight')) kx += 1;
    }

    let rawX = Math.abs(this.joyX) > 0.05 ? this.joyX : kx;
    let rawY = Math.abs(this.joyY) > 0.05 ? this.joyY : ky;
    const len = Math.hypot(rawX, rawY);
    if (len > 1) {
      rawX /= len;
      rawY /= len;
    }

    let moveX = rawX;
    let moveY = rawY;

    if (this.cameraRelativeMovement && typeof cameraYaw === 'number') {
      const forward = -rawY;
      const strafe = rawX;
      const cos = Math.cos(cameraYaw);
      const sin = Math.sin(cameraYaw);
      moveX = forward * cos - strafe * sin;
      moveY = forward * sin + strafe * cos;
    }

    return {
      moveX,
      moveY,
      sprint: this.isSprinting(),
      crouch: this.isCrouching(),
      jumpGlide: false,
      interact: false,
      lookYaw: this.firstPersonFacingLock ? cameraYaw : undefined,
      seq: this.seq++,
    };
  }

  private bindJoystick(): void {
    const maxR = 44;

    const updateFromPointer = (clientX: number, clientY: number) => {
      const dx = clientX - this.joyCenter.x;
      const dy = clientY - this.joyCenter.y;
      const d = Math.hypot(dx, dy);
      const clamped = Math.min(maxR, d);
      const angle = Math.atan2(dy, dx);
      const kx = Math.cos(angle) * clamped;
      const ky = Math.sin(angle) * clamped;
      this.joyX = clamped > 5 ? kx / maxR : 0;
      this.joyY = clamped > 5 ? ky / maxR : 0;
      this.joyKnob.style.transform = `translate(${kx.toFixed(1)}px, ${ky.toFixed(1)}px)`;
    };

    this.joyZone.addEventListener('pointerdown', (e) => {
      this.callbacks.onFirstGesture();
      if (this.joyPointerId !== null) return;
      this.joyPointerId = e.pointerId;
      this.joyZone.setPointerCapture(e.pointerId);
      const rect = this.joyZone.getBoundingClientRect();
      this.joyCenter = { x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.44 };
      updateFromPointer(e.clientX, e.clientY);
    });

    this.joyZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.joyPointerId) return;
      updateFromPointer(e.clientX, e.clientY);
    });

    const release = (e: PointerEvent) => {
      if (e.pointerId !== this.joyPointerId) return;
      this.joyPointerId = null;
      this.joyX = 0;
      this.joyY = 0;
      this.joyKnob.style.transform = 'translate(0px, 0px)';
    };
    this.joyZone.addEventListener('pointerup', release);
    this.joyZone.addEventListener('pointercancel', release);
  }

  private bindPointerAndMouse(): void {
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    // OtterCraft-style Pointer Lock mouse-look on PC!
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      if (!this.pointerLocked) {
        this.clearInputs();
      }
      this.callbacks.onPointerLockChange(this.pointerLocked);
    });

    document.addEventListener('mousemove', (e) => {
      if (!this.pointerLocked || !this.callbacks.isPlaying()) return;
      const sens = 0.0028;
      this.callbacks.onLookDelta(e.movementX * sens, -e.movementY * sens);
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (!this.callbacks.isPlaying()) return;
      this.callbacks.onFirstGesture();
      if (document.activeElement instanceof HTMLElement && document.activeElement.tagName === 'BUTTON') {
        document.activeElement.blur();
      }
      if (this.pointerLocked) {
        if (e.button === 0) this.callbacks.onPrimaryAction();
        else if (e.button === 2) this.callbacks.onSecondaryAction();
      }
    });

    // Touch swipe-look + non-locked fallback drag-look & click
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.callbacks.isPlaying() || this.pointerLocked) return;
      this.callbacks.onFirstGesture();
      if (document.activeElement instanceof HTMLElement && document.activeElement.tagName === 'BUTTON') {
        document.activeElement.blur();
      }
      this.canvas.setPointerCapture(e.pointerId);
      this.activeCanvasPointers.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        dragged: false,
        button: e.button,
      });
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (this.pointerLocked) return;
      const ptr = this.activeCanvasPointers.get(e.pointerId);
      if (!ptr) return;
      const dx = e.clientX - ptr.x;
      const dy = e.clientY - ptr.y;
      ptr.x = e.clientX;
      ptr.y = e.clientY;
      if (Math.hypot(e.clientX - ptr.startX, e.clientY - ptr.startY) > 8) {
        ptr.dragged = true;
      }

      if (this.activeCanvasPointers.size === 2) {
        const pts = Array.from(this.activeCanvasPointers.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (this.lastPinchDist !== null) {
          this.callbacks.onZoomDelta((dist - this.lastPinchDist) * 0.004);
        }
        this.lastPinchDist = dist;
      } else if (this.activeCanvasPointers.size === 1 && this.cameraRelativeMovement) {
        const sens = e.pointerType === 'touch' ? 0.006 : 0.0052;
        this.callbacks.onLookDelta(dx * sens, -dy * sens);
      }
    });

    const endPtr = (e: PointerEvent) => {
      if (this.pointerLocked) return;
      const ptr = this.activeCanvasPointers.get(e.pointerId);
      if (ptr && !ptr.dragged && this.activeCanvasPointers.size === 1) {
        if (e.pointerType === 'mouse') {
          if (ptr.button === 0) {
            // Left click on canvas enters Pointer Lock on PC (just like OtterCraft!) and acts
            this.requestPointerLock();
            this.callbacks.onPrimaryAction();
          } else if (ptr.button === 2) {
            this.callbacks.onSecondaryAction(e.clientX, e.clientY);
          }
        } else {
          // Single tap on a glowing tree on tablet builds/places cleanly!
          this.callbacks.onSecondaryAction(e.clientX, e.clientY);
        }
      }
      this.activeCanvasPointers.delete(e.pointerId);
      if (this.activeCanvasPointers.size < 2) {
        this.lastPinchDist = null;
      }
    };
    this.canvas.addEventListener('pointerup', endPtr);
    this.canvas.addEventListener('pointercancel', endPtr);

    // OtterCraft-style Scroll Wheel: cycles 1–9 hotbar (Shift+Scroll zooms 3rd-person camera!)
    window.addEventListener(
      'wheel',
      (e) => {
        if (!this.callbacks.isPlaying()) return;
        e.preventDefault();
        if (e.shiftKey) {
          this.callbacks.onZoomDelta(-Math.sign(e.deltaY) * 0.16);
        } else {
          this.callbacks.onCycleHotbar(e.deltaY > 0 ? 1 : -1);
        }
      },
      { passive: false },
    );
  }

  private bindKeyboard(): void {
    window.addEventListener('blur', () => this.clearInputs());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clearInputs();
    });

    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (
        e.code === 'Space' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight' ||
        e.code === 'Tab'
      ) {
        e.preventDefault();
      }

      if (e.code === 'Escape') {
        this.clearInputs();
        this.callbacks.onEscapeMenu();
        return;
      }

      if (e.code === 'KeyC' && !e.repeat) {
        this.clearInputs();
        this.callbacks.onToggleCraft();
        return;
      }

      if (!this.callbacks.isPlaying()) return;
      this.callbacks.onFirstGesture();

      // 1–9 Hotbar Keys (OtterCraft style!)
      if (!e.repeat && e.code.startsWith('Digit')) {
        const n = parseInt(e.code.slice(5), 10);
        if (n >= 1 && n <= 9) {
          this.callbacks.onSelectHotbar(n - 1);
          return;
        }
      }

      if (!e.repeat && !this.keys.has(e.code)) {
        if (e.code === 'Space') this.callbacks.onJumpGlide();
        if (e.code === 'KeyE') this.callbacks.onSecondaryAction();
        if (e.code === 'KeyV') this.callbacks.onToggleCamera();
        if (e.code === 'KeyX' || e.code === 'ControlLeft') {
          this.crouchToggle = !this.crouchToggle;
        }
      }
      this.keys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
  }
}
