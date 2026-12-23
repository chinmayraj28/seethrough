export interface Note { t: number; d: number; midi: number; v: number; track: number }
export interface Voice { wave: OscillatorType; attack: number; decay: number; sustain: number; release: number; gain: number; soft: number; drums: boolean }

/** A plain sound for each family of General MIDI instruments. */
export function voice(program: number, drums: boolean): Voice {
  const v = (wave: OscillatorType, attack: number, decay: number, sustain: number, release: number, gain: number, soft: number): Voice => ({ wave, attack, decay, sustain, release, gain, soft, drums });
  if (drums) return v('sine', 0.001, 0.1, 0, 0.05, 0.6, 8000);
  const f = program >> 3;
  if (f <= 1) return v('triangle', 0.003, 0.9, 0.12, 0.18, 0.5, 5000); // piano, bells
  if (f === 2) return v('sine', 0.01, 0.1, 0.9, 0.06, 0.35, 6000); // organ
  if (f === 3) return v('sawtooth', 0.003, 0.6, 0.1, 0.12, 0.26, 2600); // guitar
  if (f === 4) return v('triangle', 0.005, 0.5, 0.5, 0.08, 0.7, 1200); // bass
  if (f <= 6) return v('sawtooth', 0.07, 0.2, 0.8, 0.25, 0.17, 2400); // strings
  if (f <= 8) return v('sawtooth', 0.03, 0.15, 0.75, 0.1, 0.2, 2800); // brass, reeds
  if (f === 9) return v('sine', 0.04, 0.1, 0.85, 0.1, 0.4, 6000); // flutes
  if (f === 10) return v('square', 0.005, 0.1, 0.8, 0.05, 0.13, 4000); // lead
  if (f === 11) return v('triangle', 0.15, 0.3, 0.8, 0.5, 0.3, 2500); // pad
  return v('triangle', 0.005, 0.5, 0.2, 0.2, 0.4, 4000);
}

/** Plays notes a second or so ahead of the clock, so that a busy page does not make it stutter. */
export class Synth {
  private ctx: AudioContext | null = null;
  private bus: GainNode | null = null;
  private gains: GainNode[] = [];
  private noise: AudioBuffer | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private live = new Set<AudioScheduledSourceNode>();
  private next = 0;
  private from = 0; // place in the piece
  private began = 0; // audio clock at that place
  speed = 1;
  playing = false;
  onend = () => {};

  constructor(private notes: Note[], private voices: Voice[], readonly length: number, private on: boolean[]) {}

  get now(): number { return this.playing && this.ctx ? Math.min(this.length, Math.max(this.from, this.from + (this.ctx.currentTime - this.began) * this.speed)) : this.from; }

  async play() {
    if (this.playing) return;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate / 2, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    await this.ctx.resume();
    const squash = this.ctx.createDynamicsCompressor();
    this.bus = this.ctx.createGain();
    this.bus.gain.value = 0.5;
    this.bus.connect(squash).connect(this.ctx.destination);
    this.gains = this.voices.map((_, i) => { const g = this.ctx!.createGain(); g.gain.value = this.on[i] ? 1 : 0; g.connect(this.bus!); return g; });
    if (this.from >= this.length) this.from = 0;
    this.next = this.find(this.from);
    this.began = this.ctx.currentTime + 0.06;
    this.playing = true;
    this.fill();
    this.timer = setInterval(() => this.fill(), 60);
  }
  pause() {
    if (!this.playing) return;
    this.from = this.now;
    this.playing = false;
    clearInterval(this.timer);
    for (const s of this.live) try { s.stop(); } catch { /* already over */ }
    this.live.clear();
    this.bus?.disconnect();
    this.bus = null;
  }
  async seek(t: number) { const was = this.playing; this.pause(); this.from = Math.max(0, Math.min(this.length, t)); if (was) await this.play(); }
  async setSpeed(s: number) { const was = this.playing; this.pause(); this.speed = s; if (was) await this.play(); }
  mute(i: number, on: boolean) { this.on[i] = on; if (this.ctx && this.gains[i]) this.gains[i].gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.01); }
  close() { this.pause(); void this.ctx?.close(); this.ctx = null; }

  private find(t: number) { let a = 0, z = this.notes.length; while (a < z) { const m = (a + z) >> 1; if (this.notes[m]!.t < t) a = m + 1; else z = m; } return a; }
  private fill() {
    const c = this.ctx!, until = this.now + 1.3 * this.speed;
    for (let n = this.notes[this.next]; n && n.t <= until; n = this.notes[++this.next]) if (this.live.size < 220) this.sound(n, Math.max(c.currentTime, this.began + (n.t - this.from) / this.speed));
    if (this.now >= this.length) { this.pause(); this.from = 0; this.onend(); }
  }
  private sound(n: Note, at: number) {
    const c = this.ctx!, v = this.voices[n.track]!, g = c.createGain(), loud = v.gain * n.v * n.v;
    let s: AudioScheduledSourceNode, end: number;
    if (v.drums) {
      const low = n.midi <= 36 || (n.midi >= 41 && n.midi <= 50 && n.midi !== 42 && n.midi !== 44 && n.midi !== 46 && n.midi !== 49);
      const ring = low ? 0.22 : n.midi === 42 || n.midi === 44 ? 0.05 : n.midi >= 46 && n.midi !== 47 && n.midi !== 48 ? 0.4 : 0.15;
      if (low) { const o = c.createOscillator(), f = n.midi <= 36 ? 120 : 90 + (n.midi - 40) * 14; o.frequency.setValueAtTime(f, at); o.frequency.exponentialRampToValueAtTime(f * 0.4, at + ring); o.connect(g); s = o; } else { const b = c.createBufferSource(), f = c.createBiquadFilter(); b.buffer = this.noise; f.type = n.midi === 38 || n.midi === 40 || n.midi === 39 ? 'bandpass' : 'highpass'; f.frequency.value = f.type === 'bandpass' ? 1800 : 7000; b.connect(f).connect(g); s = b; }
      g.gain.setValueAtTime(loud * (low ? 1.4 : 0.7), at);
      g.gain.exponentialRampToValueAtTime(0.0008, at + ring);
      end = at + ring;
    } else {
      const o = c.createOscillator(), f = c.createBiquadFilter(), hold = Math.max(0.03, n.d / this.speed), hz = 440 * 2 ** ((n.midi - 69) / 12);
      o.type = v.wave; o.frequency.value = hz;
      f.type = 'lowpass'; f.frequency.value = Math.min(18000, Math.max(v.soft, hz * 2));
      const rise = Math.min(v.attack, hold / 2), level = Math.max(0.0002, loud * v.sustain);
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(loud, at + rise);
      g.gain.setTargetAtTime(level, at + rise, v.decay / 3);
      g.gain.setTargetAtTime(0, at + hold, v.release / 4);
      o.connect(f).connect(g);
      s = o; end = at + hold + v.release;
    }
    g.connect(this.gains[n.track]!);
    s.start(at);
    s.stop(end);
    this.live.add(s);
    s.onended = () => { this.live.delete(s); g.disconnect(); };
  }
}
