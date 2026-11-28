export class SoundEngine {
  private ctx: AudioContext | null = null;
  public muted = false;

  public unlock(): void {
    if (this.muted) return;
    if (!this.ctx && typeof window !== 'undefined' && 'AudioContext' in window) {
      this.ctx = new AudioContext();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  public playGather(): void {
    this.tone(240, 140, 0.09, 'triangle', 0.14);
    this.tone(520, 680, 0.08, 'sine', 0.08, 0.05);
  }

  public playBuild(): void {
    this.tone(180, 260, 0.11, 'square', 0.08);
    this.tone(360, 540, 0.14, 'triangle', 0.12, 0.07);
  }

  public playCraft(): void {
    this.tone(440, 554, 0.12, 'triangle', 0.11);
    this.tone(659, 880, 0.18, 'sine', 0.11, 0.09);
  }

  public playZipline(): void {
    this.tone(520, 920, 0.28, 'sawtooth', 0.05);
  }

  public playGlideLaunch(): void {
    this.tone(220, 480, 0.25, 'sine', 0.09);
  }

  public playDanger(): void {
    this.tone(175, 92, 0.22, 'sawtooth', 0.13);
  }

  public playPing(): void {
    this.tone(740, 988, 0.15, 'sine', 0.1);
  }

  private tone(
    startFreq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType,
    gainVal: number,
    delay = 0,
  ): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(gainVal, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }
}
