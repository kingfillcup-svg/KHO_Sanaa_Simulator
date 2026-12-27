export class EngineAudio {
  private ctx: AudioContext | null = null;
  private osc: OscillatorNode | null = null;
  private gain: GainNode | null = null;
  private muted = false;

  public unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.osc = this.ctx.createOscillator();
      this.gain = this.ctx.createGain();
      this.osc.type = 'sawtooth';
      this.osc.frequency.value = 55;
      this.gain.gain.value = 0.04;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 260;
      this.osc.connect(filter);
      filter.connect(this.gain);
      this.gain.connect(this.ctx.destination);
      this.osc.start();
    } catch {
      this.ctx = null;
    }
  }

  public update(rpmNorm: number): void {
    if (!this.osc || !this.gain || !this.ctx) return;
    this.osc.frequency.setTargetAtTime(48 + rpmNorm * 125, this.ctx.currentTime, 0.06);
    this.gain.gain.setTargetAtTime(this.muted ? 0 : 0.03 + rpmNorm * 0.045, this.ctx.currentTime, 0.06);
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }
}
