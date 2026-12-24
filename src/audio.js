// Procedural Web Audio Soundscape (zero external audio files):
// - Flight-speed reactive stereo wind
// - Biome-blended harmonic alien pad/drone
// - Occasional crystalline/bioluminescent chimes
// - SDF-enclosure-reactive cave acoustics (warm low-pass + deep cavern resonance)

import { SEA_LEVEL } from './config.js';
import { REGISTERED_BIOMES } from './biomes/index.js';

export class ProceduralAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.started = false;
    this.chimeTimer = 2.0;
    this.surfPhase = 0.0;
  }

  start() {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;
    this.started = true;

    // Master gain + cave acoustic low-pass filter
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0.0 : 0.36;

    this.caveFilter = ctx.createBiquadFilter();
    this.caveFilter.type = 'lowpass';
    this.caveFilter.frequency.value = 3200;
    this.caveFilter.Q.value = 0.7;

    this.caveFilter.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);

    // 1. Procedural stereo pink-ish noise loop (shared by breeze & ocean surf)
    const sr = ctx.sampleRate;
    const len = sr * 2;
    const noiseBuf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = noiseBuf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.950 * b2 + w * 0.048;
        data[i] = (b0 + b1 + b2 + w * 0.02) * 1.4;
      }
    }
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;

    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 260;
    this.windFilter.Q.value = 0.5;

    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.014;

    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.caveFilter);
    windSrc.start();

    // 1b. Gentle rhythmic ocean surf / swell layer (blends smoothly near ocean biomes & low altitude)
    const surfSrc = ctx.createBufferSource();
    surfSrc.buffer = noiseBuf;
    surfSrc.loop = true;
    surfSrc.playbackRate.value = 0.78;

    this.surfFilter = ctx.createBiquadFilter();
    this.surfFilter.type = 'bandpass';
    this.surfFilter.frequency.value = 240;
    this.surfFilter.Q.value = 0.75;

    this.surfGain = ctx.createGain();
    this.surfGain.gain.value = 0.0;

    surfSrc.connect(this.surfFilter);
    this.surfFilter.connect(this.surfGain);
    this.surfGain.connect(this.caveFilter);
    surfSrc.start();

    // 2. Biome-blended 4-voice ethereal alien harmonic pad
    this.padOscs = [];
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 480;
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0.16;
    this.padFilter.connect(this.padGain);
    this.padGain.connect(this.caveFilter);

    const detunes = [-5, 4, -3, 6];
    for (let i = 0; i < 4; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'sine' : 'triangle';
      osc.frequency.value = 65.41 * (i + 1);
      osc.detune.value = detunes[i];
      const vGain = ctx.createGain();
      vGain.gain.value = i === 0 ? 0.45 : (0.25 / i);
      osc.connect(vGain);
      vGain.connect(this.padFilter);
      osc.start();
      this.padOscs.push(osc);
    }

    // 3. Subtle deep cavern sub-hum (rises when inside caves)
    this.caveHumOsc = ctx.createOscillator();
    this.caveHumOsc.type = 'sine';
    this.caveHumOsc.frequency.value = 46.0;
    this.caveHumGain = ctx.createGain();
    this.caveHumGain.gain.value = 0.0;
    this.caveHumOsc.connect(this.caveHumGain);
    this.caveHumGain.connect(this.masterGain);
    this.caveHumOsc.start();
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(muted ? 0.0 : 0.36, this.ctx.currentTime, 0.08);
    }
  }

  update(dt, speed, biomeBlend, caveEnclosure, worldY = 20.0, effectAudio = null) {
    if (!this.started || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    const a0 = REGISTERED_BIOMES[biomeBlend.b0].audio;
    const a1 = REGISTERED_BIOMES[biomeBlend.b1].audio;
    const a2 = REGISTERED_BIOMES[biomeBlend.b2].audio;
    const a3 = REGISTERED_BIOMES[biomeBlend.b3].audio;
    const w0 = biomeBlend.w0;
    const w1 = biomeBlend.w1;
    const w2 = biomeBlend.w2;
    const w3 = biomeBlend.w3 ?? 0.0;

    const baseFreq = a0.baseFreq * w0 + a1.baseFreq * w1 + a2.baseFreq * w2 + a3.baseFreq * w3;
    const windBaseCutoff = a0.windCutoff * w0 + a1.windCutoff * w1 + a2.windCutoff * w2 + a3.windCutoff * w3;
    const chimeRate = a0.chimeRate * w0 + a1.chimeRate * w1 + a2.chimeRate * w2 + a3.chimeRate * w3;
    const surfStrength =
      (a0.surfStrength ?? 0) * w0 +
      (a1.surfStrength ?? 0) * w1 +
      (a2.surfStrength ?? 0) * w2 +
      (a3.surfStrength ?? 0) * w3;

    const effDetune = effectAudio ? (effectAudio.droneDetune || 0) : 0;
    const effShimmer = effectAudio ? (effectAudio.harmonicShimmer || 0) : 0;
    const effStormGain = effectAudio ? (effectAudio.stormWindGain || 0) : 0;
    const effStormCut = effectAudio ? (effectAudio.stormWindCutoff || 360) : 360;
    const effSub = effectAudio ? (effectAudio.subRumble || 0) : 0;
    const effOoze = effectAudio ? (effectAudio.oozePulse || 0) : 0;

    // Smoothly tune pad chord voices to current blended biome + regional anomaly detune/shimmer
    for (let i = 0; i < this.padOscs.length; i++) {
      const r0 = a0.chordRatios[i] ?? 1.0;
      const r1 = a1.chordRatios[i] ?? 1.0;
      const r2 = a2.chordRatios[i] ?? 1.0;
      const r3 = a3.chordRatios[i] ?? 1.0;
      const freq = baseFreq * (r0 * w0 + r1 * w1 + r2 * w2 + r3 * w3) * (1.0 + effDetune);
      this.padOscs[i].frequency.setTargetAtTime(freq, now, 0.6);
    }
    this.padFilter.frequency.setTargetAtTime(480 + effShimmer * 520 - effOoze * 160, now, 0.4);

    // Soft breeze + regional storm wind roar (damped inside caves)
    const spdNorm = Math.min(1.0, speed / 75.0);
    const windPulse = 0.85 + 0.15 * Math.sin(this.surfPhase * 1.15);
    const targetWindFreq = Math.min(920, Math.max(windBaseCutoff * (0.42 + spdNorm * 0.55), effStormCut * windPulse));
    const targetWindGain = (0.010 + spdNorm * 0.026 + effStormGain * windPulse) * (1.0 - caveEnclosure * 0.65);
    this.windFilter.frequency.setTargetAtTime(targetWindFreq, now, 0.18);
    this.windGain.gain.setTargetAtTime(targetWindGain, now, 0.18);

    // Rhythmic rolling ocean surf/swell (rises gently when skimming low over the Abyssal Archipelago)
    this.surfPhase += dt;
    const swell = 0.5 + 0.5 * Math.sin(this.surfPhase * 0.72 + Math.sin(this.surfPhase * 0.29) * 0.8);
    const altAboveSea = Math.max(0.0, worldY - SEA_LEVEL);
    const surfAltFade = Math.max(0.0, 1.0 - Math.max(0.0, altAboveSea - 6.0) / 88.0);
    const targetSurfGain = surfStrength * surfAltFade * (0.024 + swell * 0.048) * (1.0 - caveEnclosure * 0.5);
    const targetSurfFreq = 180 + swell * 240;
    this.surfFilter.frequency.setTargetAtTime(targetSurfFreq, now, 0.22);
    this.surfGain.gain.setTargetAtTime(targetSurfGain, now, 0.22);

    // Cave acoustics + regional sub-bass rumble (storms, grav-shear, ichor organic pulse)
    const caveCutoff = 3400 - caveEnclosure * 2450;
    this.caveFilter.frequency.setTargetAtTime(Math.max(450, caveCutoff), now, 0.25);
    const oozeMod = effOoze > 0.05 ? (0.6 + 0.4 * Math.sin(this.surfPhase * 2.1)) : 1.0;
    const targetSub = Math.min(0.18, caveEnclosure * 0.12 + effSub * oozeMod * (1.0 - caveEnclosure * 0.3));
    this.caveHumGain.gain.setTargetAtTime(targetSub, now, 0.3);

    // Occasional soft harmonic alien chimes
    this.chimeTimer -= dt * (0.5 + chimeRate + effShimmer * 0.45);
    if (this.chimeTimer <= 0 && !this.muted) {
      this.chimeTimer = 2.8 + Math.random() * 5.2;
      this._triggerChime(baseFreq, a0.chordRatios);
    }

    // Regional effect one-shot cues (Astral Spindle alien choir harmonics, Voltaic thunder/crackle)
    if (effectAudio && !this.muted) {
      if ((effectAudio.choirResonanceRate || 0) > 0.15) {
        this._choirTimer = (this._choirTimer ?? 1.8) - dt * effectAudio.choirResonanceRate;
        if (this._choirTimer <= 0) {
          this._choirTimer = 6.5 + Math.random() * 6.5;
          this._triggerAlienChoir(baseFreq * 2.0, effectAudio.choirResonanceRate);
        }
      }
      if ((effectAudio.lightningFlash || 0) > 0.45 && (this._thunderCooldown ?? 0) <= 0) {
        this._thunderCooldown = 2.2;
        this._triggerThunder(effectAudio.lightningFlash);
      }
      if (this._thunderCooldown > 0) this._thunderCooldown -= dt;
      if ((effectAudio.crackleRate || 0) > 0.15) {
        this._crackleTimer = (this._crackleTimer ?? 0.8) - dt * effectAudio.crackleRate;
        if (this._crackleTimer <= 0) {
          this._crackleTimer = 0.65 + Math.random() * 1.6;
          this._triggerStaticCrackle(effectAudio.crackleRate);
        }
      }
    }
  }

  _triggerChime(baseFreq, ratios) {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const ratio = ratios[Math.floor(Math.random() * ratios.length)] ?? 1.5;
    const octave = Math.random() > 0.5 ? 4 : 8;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = baseFreq * ratio * octave;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(0.055, now + 0.08);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 2.8);

    osc.connect(env);
    env.connect(this.caveFilter);
    osc.onended = () => {
      osc.disconnect();
      env.disconnect();
    };
    osc.start(now);
    osc.stop(now + 2.9);
  }

  _triggerAlienChoir(baseFreq, intensity) {
    // Haunting 3-voice suspended alien glass/brass harmonic cluster (non-oceanic)
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const root = Math.max(145, Math.min(320, baseFreq * (1.15 + Math.random() * 0.45)));
    const chordRatios = Math.random() > 0.5 ? [1.0, 1.498, 2.245] : [1.0, 1.414, 2.121];

    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(root * 2.1, now);
    filt.frequency.exponentialRampToValueAtTime(root * 2.9, now + 2.6);
    filt.frequency.exponentialRampToValueAtTime(root * 1.8, now + 5.2);
    filt.Q.value = 1.6;

    const env = ctx.createGain();
    const peak = Math.min(0.072, 0.032 + intensity * 0.035);
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(peak, now + 1.45);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 5.3);

    filt.connect(env);
    env.connect(this.caveFilter);

    const oscs = chordRatios.map((r, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(root * r, now);
      osc.detune.setValueAtTime((idx - 1) * 7, now);
      osc.detune.linearRampToValueAtTime((idx - 1) * -6, now + 5.2);
      const vg = ctx.createGain();
      vg.gain.value = idx === 0 ? 0.50 : (idx === 1 ? 0.34 : 0.22);
      osc.connect(vg);
      vg.connect(filt);
      osc.start(now);
      osc.stop(now + 5.4);
      return { osc, vg };
    });

    oscs[0].osc.onended = () => {
      for (const item of oscs) {
        item.osc.disconnect();
        item.vg.disconnect();
      }
      filt.disconnect();
      env.disconnect();
    };
  }

  _triggerThunder(intensity) {
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.18 + Math.random() * 0.35;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(62 + Math.random() * 18, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 2.4);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(Math.min(0.18, 0.12 * intensity), now + 0.14);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 2.6);

    osc.connect(env);
    env.connect(this.masterGain);
    osc.onended = () => {
      osc.disconnect();
      env.disconnect();
    };
    osc.start(now);
    osc.stop(now + 2.7);
  }

  _triggerStaticCrackle(intensity) {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1600 + Math.random() * 1800, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.06);

    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = 2100;
    filt.Q.value = 3.2;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(Math.min(0.032, 0.018 * intensity), now + 0.01);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);

    osc.connect(filt);
    filt.connect(env);
    env.connect(this.caveFilter);
    osc.onended = () => {
      osc.disconnect();
      filt.disconnect();
      env.disconnect();
    };
    osc.start(now);
    osc.stop(now + 0.09);
  }
}
