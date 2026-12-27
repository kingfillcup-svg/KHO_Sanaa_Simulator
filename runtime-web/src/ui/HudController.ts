import type { CameraMode, InputState, TimeMode, VehicleId, VehicleTelemetry, WeatherMode, WorldManifest } from '../types/world';

export interface HudCallbacks {
  onStartDrive: () => void;
  onPauseDrive: () => void;
  onVehicleChange: (v: VehicleId) => void;
  onColorChange: (hex: string) => void;
  onTimeChange: (t: TimeMode) => void;
  onWeatherChange: (w: WeatherMode) => void;
  onCycleCamera: () => CameraMode;
  onToggleMute: () => boolean;
  onRespawnCheckpoint: () => void;
}

export class HudController {
  public readonly input: InputState = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private readonly keys = new Set<string>();
  private readonly touch = { left: false, right: false, gas: false, brake: false };
  private readonly cb: HudCallbacks;

  private readonly elSpeed = document.getElementById('hud-speed')!;
  private readonly elGear = document.getElementById('hud-gear')!;
  private readonly elRpmFill = document.getElementById('hud-rpm-fill')!;
  private readonly elDist = document.getElementById('hud-dist')!;
  private readonly elTimer = document.getElementById('hud-timer')!;
  private readonly elLandmark = document.getElementById('hud-landmark')!;
  private readonly elGarage = document.getElementById('garage-panel')!;
  private readonly elHud = document.getElementById('drive-hud')!;
  private readonly elRadar = document.getElementById('hud-radar') as HTMLCanvasElement;

  constructor(cb: HudCallbacks) {
    this.cb = cb;
    this.bindControls();
  }

  private bindControls(): void {
    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.code === 'KeyC') this.cb.onCycleCamera();
      if (e.code === 'KeyM') this.cb.onToggleMute();
      if (e.code === 'KeyR') this.cb.onRespawnCheckpoint();
      if (e.code === 'KeyP' || e.code === 'Escape') { this.toggleGarage(true); this.cb.onPauseDrive(); }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));

    const bindHold = (id: string, key: keyof typeof this.touch) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      const set = (v: boolean) => {
        this.touch[key] = v;
        btn.classList.toggle('active', v);
      };
      btn.addEventListener('pointerdown', (e) => { e.preventDefault(); set(true); });
      btn.addEventListener('pointerup', () => set(false));
      btn.addEventListener('pointerleave', () => set(false));
      btn.addEventListener('pointercancel', () => set(false));
    };

    bindHold('btn-left', 'left');
    bindHold('btn-right', 'right');
    bindHold('btn-gas', 'gas');
    bindHold('btn-brake', 'brake');

    document.getElementById('btn-start')?.addEventListener('click', () => {
      this.toggleGarage(false);
      this.cb.onStartDrive();
    });
    document.getElementById('btn-pause')?.addEventListener('click', () => { this.toggleGarage(true); this.cb.onPauseDrive(); });
    document.getElementById('btn-cam')?.addEventListener('click', () => this.cb.onCycleCamera());
    document.getElementById('btn-mute')?.addEventListener('click', (e) => {
      const muted = this.cb.onToggleMute();
      (e.currentTarget as HTMLElement).textContent = muted ? '🔇' : '🔊';
    });
    document.getElementById('btn-respawn')?.addEventListener('click', () => this.cb.onRespawnCheckpoint());

    document.querySelectorAll<HTMLElement>('[data-vehicle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-vehicle]').forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
        this.cb.onVehicleChange(btn.dataset.vehicle as VehicleId);
      });
    });

    document.querySelectorAll<HTMLElement>('[data-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-color]').forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
        this.cb.onColorChange(btn.dataset.color!);
      });
    });

    document.querySelectorAll<HTMLElement>('[data-time]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-time]').forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
        this.cb.onTimeChange(btn.dataset.time as TimeMode);
      });
    });

    document.querySelectorAll<HTMLElement>('[data-weather]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-weather]').forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
        this.cb.onWeatherChange(btn.dataset.weather as WeatherMode);
      });
    });
  }

  public toggleGarage(show: boolean): void {
    this.elGarage.style.display = show ? 'flex' : 'none';
    this.elHud.style.display = show ? 'none' : 'block';
  }

  public sampleInput(): InputState {
    const up = this.keys.has('ArrowUp') || this.keys.has('KeyW') || this.touch.gas;
    const down = this.keys.has('ArrowDown') || this.keys.has('KeyS') || this.touch.brake;
    const left = this.keys.has('ArrowLeft') || this.keys.has('KeyA') || this.touch.left;
    const right = this.keys.has('ArrowRight') || this.keys.has('KeyD') || this.touch.right;

    this.input.throttle = up ? 1 : 0;
    this.input.brake = down ? 1 : 0;
    this.input.steer = (left ? 1 : 0) - (right ? 1 : 0);
    this.input.handbrake = this.keys.has('Space');
    return this.input;
  }

  public updateTelemetry(t: VehicleTelemetry, elapsedSec: number, manifest: WorldManifest): void {
    this.elSpeed.textContent = String(Math.round(t.speedKmh));
    this.elGear.textContent = t.gear;
    this.elRpmFill.style.width = `${Math.round(t.rpmNorm * 100)}%`;

    const distKm = Math.min(manifest.corridor_length_m / 1000, Math.hypot(t.x, t.z) / 1000);
    const totalKm = (manifest.corridor_length_m / 1000).toFixed(2);
    this.elDist.textContent = `${distKm.toFixed(2)} / ${totalKm} كم`;

    const mins = Math.floor(elapsedSec / 60).toString().padStart(2, '0');
    const secs = (elapsedSec % 60).toFixed(1).padStart(4, '0');
    this.elTimer.textContent = `${mins}:${secs}`;

    // Next real Sana'a checkpoint
    const nextCp = manifest.checkpoints.find((c) => c.distance_m > distKm * 1000) ?? manifest.checkpoints[manifest.checkpoints.length - 1];
    if (nextCp) {
      const rem = Math.max(0, Math.round(nextCp.distance_m - distKm * 1000));
      this.elLandmark.textContent = `📍 ${nextCp.name_ar} (${rem} م)`;
    }

    this.drawRadar(t, manifest);
  }

  private drawRadar(t: VehicleTelemetry, manifest: WorldManifest): void {
    const ctx = this.elRadar.getContext('2d');
    if (!ctx) return;
    const w = this.elRadar.width;
    const h = this.elRadar.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);

    // Draw checkpoints relative to car heading
    const scale = 0.08;
    const cosY = Math.cos(t.yaw);
    const sinY = Math.sin(t.yaw);
    for (const cp of manifest.checkpoints) {
      const dx = cp.position_enu[0] - t.x;
      const dz = cp.position_enu[2] - t.z;
      const rx = (dx * cosY - dz * sinY) * scale;
      const rz = (dx * sinY + dz * cosY) * scale;
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(w / 2 + rx, h / 2 + rz, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player arrow
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(w / 2, h / 2 - 7);
    ctx.lineTo(w / 2 - 5, h / 2 + 6);
    ctx.lineTo(w / 2 + 5, h / 2 + 6);
    ctx.closePath();
    ctx.fill();
  }
}
