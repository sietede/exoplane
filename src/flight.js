// Always-upright 6-DOF hover flight controller + Floating Origin + Zero-Memory SDF Collision.
// Uses virtual-joystick click-drag / touch-drag steering (never locks browser pointer)
// with bounded turn speed and 30 m/s max flight speed so forward-shifted 3D chunk streaming stays pop-free.

import {
  CHUNK_WORLD_SIZE,
  SEA_LEVEL,
  PLAYER_RADIUS,
  ALTITUDE_LIMITS,
  MIN_FLIGHT_SPEED,
  MAX_FLIGHT_SPEED,
  DEFAULT_CRUISE_SPEED,
  MAX_YAW_RATE,
  MAX_PITCH_RATE,
} from './config.js';
import { evalDensity, evalDensityNormal, evalMacroHeight, findSafeSpawnY } from './world/density.js';

const JOYSTICK_DEADZONE_PX = 6.0;
const JOYSTICK_MAX_RADIUS_PX = 115.0;
const RETICLE_MAX_RADIUS_PX = 46.0;
const DOUBLE_TAP_MAX_GAP_MS = 360.0;
const DOUBLE_TAP_MAX_DIST_PX = 64.0;
const TAP_MAX_DURATION_MS = 280.0;
const TAP_MAX_MOVE_PX = 24.0;

export class FlightController {
  constructor(canvas, onPauseRequest, onToggleHud, onAutoFlightChange = null, onSteerUi = null) {
    this.canvas = canvas;
    this.onPauseRequest = onPauseRequest;
    this.onToggleHud = onToggleHud;
    this.onAutoFlightChange = onAutoFlightChange;
    this.onSteerUi = onSteerUi;

    // Floating-origin world coordinates: exact integer chunk + local float offset in [0, CHUNK_WORLD_SIZE)
    this.chunkX = 0;
    this.chunkY = 0;
    this.chunkZ = 0;
    this.local = new Float32Array([0, 40, 0]);

    this.vel = new Float32Array([0, 0, 0]);
    this.yaw = 0.45;    // radians (0 = -Z North)
    this.pitch = -0.14; // radians clamped to [-84°, +84°]
    this.cruiseSpeed = DEFAULT_CRUISE_SPEED; // 15 m/s (adjustable 6..30 m/s via scroll)
    this.speed = 0.0;
    this.boosting = false;
    this.active = false;    // true while flying
    this.autoFlight = true; // smooth autonomous exploration mode (ON by default, toggled via A or Esc menu)
    this.isTouchDevice = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);

    // Virtual-joystick click-drag / touch-drag state (no pointer lock!)
    this._steerActive = false;
    this._steerAnchorX = 0;
    this._steerAnchorY = 0;
    this._steerCurX = 0;
    this._steerCurY = 0;
    this._steerStickX = 0; // [-1..+1] right
    this._steerStickY = 0; // [-1..+1] down
    this._steerYawRate = 0;
    this._steerPitchRate = 0;

    // Smooth non-deterministic Autopilot state (moves in look direction; joystick drag redirects course)
    this._autoTime = Math.random() * 100.0;
    this._autoYawRate = 0.0;
    this._autoTargetYawRate = 0.0;
    this._autoTurnTimer = 3.5 + Math.random() * 4.5;
    this._autoTargetAGL = 24.0;
    this._autoAltTimer = 7.0 + Math.random() * 7.0;
    this._autoSmoothTargetY = 40.0;
    this._autoSmoothVy = 0.0;
    this._autoSpeedFactor = 0.92;
    this._autoSpeedTimer = 7.0 + Math.random() * 6.0;
    this._autoUserDragTimer = 0.0;

    this.keys = new Set();
    this._lookTouchId = null;
    this._touchForward = false;
    this._touchDownTime = 0;
    this._touchDownX = 0;
    this._touchDownY = 0;
    this._touchMovedMax = 0;
    this._lastTapTime = 0;
    this._lastTapX = 0;
    this._lastTapY = 0;
    this._lastTouchTime = -Infinity;

    this._bindEvents();
  }

  get worldX() { return this.chunkX * CHUNK_WORLD_SIZE + this.local[0]; }
  get worldY() { return this.chunkY * CHUNK_WORLD_SIZE + this.local[1]; }
  get worldZ() { return this.chunkZ * CHUNK_WORLD_SIZE + this.local[2]; }

  setAutoFlight(enabled) {
    const next = Boolean(enabled);
    if (this.autoFlight === next) return;
    this.autoFlight = next;
    if (this.autoFlight) {
      this._autoYawRate = 0.0;
      this._autoTargetYawRate = (Math.random() - 0.5) * 0.04;
      this._autoTurnTimer = 4.0 + Math.random() * 5.0;
      this._autoTargetAGL = 18.0 + Math.random() * 14.0;
      this._autoAltTimer = 6.0 + Math.random() * 7.0;
      this._autoSmoothTargetY = this.worldY;
      this._autoSmoothVy = this.vel[1];
      this._autoUserDragTimer = 0.0;
    }
    this.onAutoFlightChange?.(this.autoFlight);
  }

  toggleAutoFlight() {
    this.setAutoFlight(!this.autoFlight);
  }

  spawnAt(wx, wz, seed, wyOverride = null) {
    let wy;
    if (wyOverride !== null && Number.isFinite(wyOverride)) {
      wy = Math.max(-44.0, Math.min(ALTITUDE_LIMITS.softCeilingMax, wyOverride));
      if (evalDensity(wx, wy, wz, seed) < PLAYER_RADIUS + 1.0) {
        let safeY = wy;
        for (let iter = 0; iter < 40; iter++) {
          safeY += 4.0;
          if (evalDensity(wx, safeY, wz, seed) >= PLAYER_RADIUS + 2.0) {
            wy = Math.min(ALTITUDE_LIMITS.softCeilingMax, safeY);
            break;
          }
        }
      }
    } else {
      wy = findSafeSpawnY(wx, wz, seed);
    }
    this.chunkX = Math.floor(wx / CHUNK_WORLD_SIZE);
    this.chunkY = Math.floor(wy / CHUNK_WORLD_SIZE);
    this.chunkZ = Math.floor(wz / CHUNK_WORLD_SIZE);
    this.local[0] = wx - this.chunkX * CHUNK_WORLD_SIZE;
    this.local[1] = wy - this.chunkY * CHUNK_WORLD_SIZE;
    this.local[2] = wz - this.chunkZ * CHUNK_WORLD_SIZE;
    this.vel.fill(0);
    this.yaw = 0.45;
    this.pitch = -0.15;
    this._autoSmoothTargetY = wy;
    this._autoSmoothVy = 0.0;
  }

  requestControl() {
    this.active = true;
    // Never capture/lock the browser pointer — click/touch-drag acts as a smooth virtual joystick
  }

  releaseControl() {
    this.active = false;
    this._lastTapTime = 0;
    this._endSteer();
    this.boosting = false;
    this.keys.clear();
  }

  _beginSteer(x, y) {
    this._steerActive = true;
    this._steerAnchorX = x;
    this._steerAnchorY = y;
    this._steerCurX = x;
    this._steerCurY = y;
    this._steerStickX = 0;
    this._steerStickY = 0;
    this._emitSteerUi();
  }

  _moveSteer(x, y) {
    if (!this._steerActive) return;
    this._steerCurX = x;
    this._steerCurY = y;
    const dx = x - this._steerAnchorX;
    const dy = y - this._steerAnchorY;
    const dist = Math.hypot(dx, dy);

    if (dist <= JOYSTICK_DEADZONE_PX) {
      this._steerStickX = 0;
      this._steerStickY = 0;
    } else {
      const linear = Math.min(1.0, (dist - JOYSTICK_DEADZONE_PX) / (JOYSTICK_MAX_RADIUS_PX - JOYSTICK_DEADZONE_PX));
      // Smooth nonlinear curve: fine precision near center, full bounded turn speed at outer rim
      const curved = linear * (0.42 + 0.58 * linear);
      this._steerStickX = (dx / dist) * curved;
      this._steerStickY = (dy / dist) * curved;
    }
    this._emitSteerUi();
  }

  _endSteer() {
    const wasActive = this._steerActive;
    this._steerActive = false;
    this._steerStickX = 0;
    this._steerStickY = 0;
    this._touchForward = false;
    this._lookTouchId = null;
    if (wasActive) this._emitSteerUi();
  }

  _emitSteerUi() {
    if (!this.onSteerUi) return;
    if (!this._steerActive) {
      this.onSteerUi({ active: false, forward: false, anchorX: 0, anchorY: 0, knobX: 0, knobY: 0 });
      return;
    }
    const dx = this._steerCurX - this._steerAnchorX;
    const dy = this._steerCurY - this._steerAnchorY;
    const dist = Math.hypot(dx, dy);
    const scale = dist > RETICLE_MAX_RADIUS_PX ? (RETICLE_MAX_RADIUS_PX / dist) : 1.0;
    this.onSteerUi({
      active: true,
      forward: this._touchForward,
      anchorX: this._steerAnchorX,
      anchorY: this._steerAnchorY,
      knobX: this._steerAnchorX + dx * scale,
      knobY: this._steerAnchorY + dy * scale,
    });
  }

  _bindEvents() {
    window.addEventListener('keydown', (e) => {
      if (isTypingInInput(e.target)) return;
      if (e.code === 'KeyH') {
        this.onToggleHud?.();
        return;
      }
      if (e.code === 'KeyA' && !e.repeat && this.active) {
        this.toggleAutoFlight();
        return;
      }
      if (e.code === 'Escape') {
        if (this.active) {
          this.releaseControl();
          this.onPauseRequest?.();
        }
        return;
      }
      if (!this.active) return;
      this.keys.add(e.code);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this._lastTapTime = 0;
      this._endSteer();
      this.boosting = false;
      this.keys.clear();
    });

    const isSyntheticMouse = () =>
      this._lookTouchId !== null || (performance.now() - this._lastTouchTime < 800);

    this.canvas.addEventListener('mousedown', (e) => {
      if (!this.active || isSyntheticMouse()) return;
      if (e.button === 2) {
        this.boosting = true;
      } else if (e.button === 0) {
        this._beginSteer(e.clientX, e.clientY);
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (isSyntheticMouse()) return;
      if (e.button === 2) this.boosting = false;
      if (e.button === 0) this._endSteer();
    });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('mousemove', (e) => {
      if (!this.active || !this._steerActive || isSyntheticMouse()) return;
      if (typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
        this._endSteer();
        return;
      }
      this._moveSteer(e.clientX, e.clientY);
    });

    window.addEventListener('wheel', (e) => {
      if (!this.active) return;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      this.cruiseSpeed = Math.max(MIN_FLIGHT_SPEED, Math.min(MAX_FLIGHT_SPEED, this.cruiseSpeed * factor));
    }, { passive: true });

    // Full-screen touch virtual-joystick steering; double-tap & hold flies forward while steering
    this.canvas.addEventListener('touchstart', (e) => {
      if (!this.active) return;
      e.preventDefault();
      const now = performance.now();
      this._lastTouchTime = now;
      if (this._lookTouchId !== null) return;

      const t = e.changedTouches[0];
      if (!t) return;
      const dtTap = now - this._lastTapTime;
      const distTap = Math.hypot(t.clientX - this._lastTapX, t.clientY - this._lastTapY);
      const isDoubleTap = dtTap <= DOUBLE_TAP_MAX_GAP_MS && distTap <= DOUBLE_TAP_MAX_DIST_PX;

      this._lookTouchId = t.identifier;
      this._touchDownTime = now;
      this._touchDownX = t.clientX;
      this._touchDownY = t.clientY;
      this._touchMovedMax = 0;
      this._touchForward = isDoubleTap;
      if (isDoubleTap) this._lastTapTime = 0;

      this._beginSteer(t.clientX, t.clientY);
    }, { passive: false });

    this.canvas.addEventListener('touchmove', (e) => {
      if (!this.active) return;
      e.preventDefault();
      this._lastTouchTime = performance.now();
      if (this._lookTouchId === null) return;

      for (const t of e.changedTouches) {
        if (t.identifier === this._lookTouchId) {
          const moved = Math.hypot(t.clientX - this._touchDownX, t.clientY - this._touchDownY);
          if (moved > this._touchMovedMax) this._touchMovedMax = moved;
          this._moveSteer(t.clientX, t.clientY);
        }
      }
    }, { passive: false });

    const endLook = (e) => {
      const now = performance.now();
      this._lastTouchTime = now;
      for (const t of e.changedTouches) {
        if (t.identifier === this._lookTouchId) {
          if (e.type === 'touchend' && !this._touchForward) {
            const tapDur = now - this._touchDownTime;
            if (tapDur <= TAP_MAX_DURATION_MS && this._touchMovedMax <= TAP_MAX_MOVE_PX) {
              this._lastTapTime = now;
              this._lastTapX = t.clientX;
              this._lastTapY = t.clientY;
            } else {
              this._lastTapTime = 0;
            }
          }
          this._endSteer();
        }
      }
    };
    this.canvas.addEventListener('touchend', endLook, { passive: true });
    this.canvas.addEventListener('touchcancel', endLook, { passive: true });
  }

  // Forward, right, up unit vectors (always upright: roll === 0)
  getBasis() {
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const forward = [-sy * cp, sp, -cy * cp];
    const right   = [cy, 0, -sy];
    const up      = [sy * sp, cp, cy * sp];
    return { forward, right, up };
  }

  _updateJoystickRates(dt) {
    const targetYawRate = -this._steerStickX * MAX_YAW_RATE;
    const targetPitchRate = -this._steerStickY * MAX_PITCH_RATE;
    const rateAlpha = 1.0 - Math.exp(-9.5 * dt);
    this._steerYawRate += (targetYawRate - this._steerYawRate) * rateAlpha;
    this._steerPitchRate += (targetPitchRate - this._steerPitchRate) * rateAlpha;
    if (!this._steerActive && Math.abs(this._steerYawRate) < 1e-4) this._steerYawRate = 0;
    if (!this._steerActive && Math.abs(this._steerPitchRate) < 1e-4) this._steerPitchRate = 0;
  }

  _updateAutoPilot(dt, seed) {
    this._autoTime += dt;
    if (this._autoUserDragTimer > 0) this._autoUserDragTimer = Math.max(0, this._autoUserDragTimer - dt);

    const wx = this.worldX;
    const wy = this.worldY;
    const wz = this.worldZ;

    // 1. Live user course adjustments (virtual joystick steers yaw/pitch; keys or double-tap-hold adjust speed)
    const slowDown = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const speedUp  = this.keys.has('KeyW') || this.keys.has('ArrowUp') || this._touchForward;

    let userSteerYaw = 0;
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyQ'))  userSteerYaw += 1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) userSteerYaw -= 1;

    let userAltNudge = 0;
    if (this.keys.has('Space') || this.keys.has('KeyE')) userAltNudge += 1;
    if (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('KeyC')) userAltNudge -= 1;

    const userDragging = this._steerActive && (Math.abs(this._steerStickX) > 0.01 || Math.abs(this._steerStickY) > 0.01);
    if (userDragging || Math.abs(userSteerYaw) > 0.05) {
      this._autoTargetYawRate = 0.0;
      this._autoTurnTimer = Math.max(this._autoTurnTimer, 4.5 + Math.random() * 3.0);
      if (userDragging) this._autoUserDragTimer = 2.4;
    }
    if (Math.abs(userAltNudge) > 0.05) {
      this._autoTargetAGL = Math.max(10.0, Math.min(40.0, this._autoTargetAGL + userAltNudge * 14.0 * dt));
      this._autoAltTimer = Math.max(this._autoAltTimer, 6.0);
    }

    // 2. Mostly straight scenic cruising with organic, human-like gentle random turns
    this._autoTurnTimer -= dt;
    if (this._autoTurnTimer <= 0) {
      const r = Math.random();
      if (r < 0.58) {
        this._autoTargetYawRate = (Math.random() - 0.5) * 0.05;
        this._autoTurnTimer = 4.5 + Math.random() * 6.5;
      } else if (r < 0.88) {
        const dir = Math.random() < 0.5 ? -1 : 1;
        this._autoTargetYawRate = dir * (0.09 + Math.random() * 0.16);
        this._autoTurnTimer = 2.8 + Math.random() * 3.5;
      } else {
        const dir = Math.random() < 0.5 ? -1 : 1;
        this._autoTargetYawRate = dir * (0.24 + Math.random() * 0.16);
        this._autoTurnTimer = 2.0 + Math.random() * 2.2;
      }
    }

    // 3. Smoothly varying preferred height above ground (13..32 m AGL, staying within 40 m of surface)
    this._autoAltTimer -= dt;
    if (this._autoAltTimer <= 0) {
      const r = Math.random();
      if (r < 0.72) {
        this._autoTargetAGL = 13.0 + Math.random() * 11.0; // 13..24 m
      } else {
        this._autoTargetAGL = 22.0 + Math.random() * 10.0; // 22..32 m
      }
      this._autoAltTimer = 8.0 + Math.random() * 9.0;
    }

    // 4. Subtle human speed cadence
    this._autoSpeedTimer -= dt;
    if (this._autoSpeedTimer <= 0) {
      this._autoSpeedFactor = 0.85 + Math.random() * 0.25;
      this._autoSpeedTimer = 6.5 + Math.random() * 8.0;
    }

    // 5. Proactive 3D SDF cliff/spire obstacle avoidance feelers along look direction
    const hx = -Math.sin(this.yaw);
    const hz = -Math.cos(this.yaw);
    const dNear = evalDensity(wx + hx * 24.0, wy, wz + hz * 24.0, seed);
    const dMid  = evalDensity(wx + hx * 48.0, wy + 2.0, wz + hz * 48.0, seed);
    let avoidYaw = 0.0;
    let avoidClimb = 0.0;

    if (dNear < 14.0 || dMid < 10.0) {
      const yawL = this.yaw + 0.52;
      const yawR = this.yaw - 0.52;
      const dLeft  = evalDensity(wx - Math.sin(yawL) * 34.0, wy + 3.0, wz - Math.cos(yawL) * 34.0, seed);
      const dRight = evalDensity(wx - Math.sin(yawR) * 34.0, wy + 3.0, wz - Math.cos(yawR) * 34.0, seed);
      const urgency = Math.min(1.0, Math.max((14.0 - dNear) / 14.0, (10.0 - dMid) / 10.0));
      avoidYaw = (dLeft >= dRight ? 1.0 : -1.0) * (0.42 + 0.50 * urgency);
      avoidClimb = 3.5 + 8.0 * urgency;
    }

    // Combine Autopilot + joystick + keys, strictly bounded by MAX_YAW_RATE so forward streaming stays pop-free
    const autoDesired = this._steerActive ? (avoidYaw * 0.45) : (this._autoTargetYawRate + avoidYaw);
    const rawYawRate = autoDesired + this._steerYawRate + userSteerYaw * 0.95;
    const clampedYawRate = Math.max(-MAX_YAW_RATE, Math.min(MAX_YAW_RATE, rawYawRate));
    const yawEase = this._steerActive ? 6.5 : 1.8;
    this._autoYawRate += (clampedYawRate - this._autoYawRate) * Math.min(1.0, dt * yawEase);
    this.yaw += this._autoYawRate * dt;

    // 6. Silky-smooth low-pass filtered altitude tracking (4-point look-ahead averaging => zero bobbing)
    const nhx = -Math.sin(this.yaw);
    const nhz = -Math.cos(this.yaw);
    const h0 = Math.max(SEA_LEVEL, evalMacroHeight(wx, wz, seed).height);
    const h1 = Math.max(SEA_LEVEL, evalMacroHeight(wx + nhx * 26.0, wz + nhz * 26.0, seed).height);
    const h2 = Math.max(SEA_LEVEL, evalMacroHeight(wx + nhx * 56.0, wz + nhz * 56.0, seed).height);
    const h3 = Math.max(SEA_LEVEL, evalMacroHeight(wx + nhx * 88.0, wz + nhz * 88.0, seed).height);
    const avgFloor = h0 * 0.34 + h1 * 0.30 + h2 * 0.22 + h3 * 0.14;
    const safeFloor = Math.max(avgFloor, h0 - 2.0, h1 - 5.0);

    const maxSafeY = ALTITUDE_LIMITS.softCeilingStart - 16.0;
    const desiredAGL = Math.min(35.0, this._autoTargetAGL);
    const rawTargetY = Math.min(maxSafeY, Math.min(h0 + 38.0, safeFloor + desiredAGL));

    const yFilterAlpha = 1.0 - Math.exp(-(wy > h0 + 36.0 ? 1.85 : 0.85) * dt);
    this._autoSmoothTargetY += (rawTargetY - this._autoSmoothTargetY) * yFilterAlpha;
    if (this._autoSmoothTargetY < h0 + 10.0) {
      this._autoSmoothTargetY += (h0 + 10.0 - this._autoSmoothTargetY) * Math.min(1.0, dt * 3.0);
    }

    const boostActive = this.boosting || this.keys.has('ControlLeft') || this.keys.has('ControlRight');
    const turnCalm = 1.0 - Math.min(0.22, Math.abs(this._autoYawRate) * 0.35);
    let speedMult = boostActive ? 1.65 : this._autoSpeedFactor;
    if (speedUp && !boostActive) speedMult *= 1.35;
    if (slowDown) speedMult *= 0.55;
    const targetSpeed = Math.min(MAX_FLIGHT_SPEED, this.cruiseSpeed * speedMult * turnCalm);

    // Apply virtual-joystick pitch smoothly while dragging
    if (this._steerActive || Math.abs(this._steerPitchRate) > 1e-4) {
      this.pitch = Math.max(-1.46, Math.min(1.46, this.pitch + this._steerPitchRate * dt));
    }
    if (this._steerActive || this._autoUserDragTimer > 0.01) {
      const pitchNudge = Math.sin(this.pitch) * targetSpeed * 0.45;
      this._autoSmoothTargetY = Math.max(h0 + 11.0, Math.min(h0 + 38.0, this._autoSmoothTargetY + pitchNudge * dt));
    }

    const altErr = this._autoSmoothTargetY - wy;
    const highDropBoost = wy > h0 + 38.0 ? -Math.min(5.0, (wy - (h0 + 38.0)) * 0.45) : 0.0;
    const rawDesiredVy = Math.max(-11.5, Math.min(10.0, altErr * 0.42 + highDropBoost + avoidClimb));
    const vyAlpha = 1.0 - Math.exp(-1.9 * dt);
    this._autoSmoothVy += (rawDesiredVy - this._autoSmoothVy) * vyAlpha;

    if (!this._steerActive && this._autoUserDragTimer <= 0.01) {
      const gazeDrift = Math.sin(this._autoTime * 0.20) * 0.045 + Math.cos(this._autoTime * 0.09) * 0.03;
      const targetPitch = Math.max(-0.30, Math.min(0.22, -0.10 + (this._autoSmoothVy / Math.max(12.0, targetSpeed)) * 0.32 + gazeDrift));
      this.pitch += (targetPitch - this.pitch) * Math.min(1.0, dt * 0.85);
    }

    // Smooth horizontal & vertical velocity integration in the direction we are looking
    const dampH = Math.exp(-2.4 * dt);
    const dampV = Math.exp(-2.0 * dt);
    this.vel[0] = this.vel[0] * dampH + nhx * targetSpeed * (1.0 - dampH);
    this.vel[1] = this.vel[1] * dampV + this._autoSmoothVy * (1.0 - dampV);
    this.vel[2] = this.vel[2] * dampH + nhz * targetSpeed * (1.0 - dampH);
  }

  update(dt, seed, effectForces = null) {
    // Gentle scenic idle drift when paused on start screen
    if (!this.active) {
      this.yaw += dt * 0.055;
      this.speed = 0;
      return;
    }

    this._updateJoystickRates(dt);

    if (this.autoFlight) {
      this._updateAutoPilot(dt, seed);
    } else {
      // Virtual-joystick bounded turning in manual flight
      this.yaw += this._steerYawRate * dt;
      this.pitch = Math.max(-1.46, Math.min(1.46, this.pitch + this._steerPitchRate * dt));

      const { forward, right } = this.getBasis();

      let moveF = 0, moveR = 0, moveU = 0;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp'))    moveF += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown'))  moveF -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveR += 1;
      if (this.keys.has('ArrowLeft'))                           moveR -= 1;
      if (this.keys.has('Space') || this.keys.has('KeyE'))      moveU += 1;
      if (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('KeyQ') || this.keys.has('KeyC')) moveU -= 1;

      if (this._touchForward) moveF += 1;

      const boostActive = this.boosting || this.keys.has('ControlLeft') || this.keys.has('ControlRight');
      const targetSpeed = Math.min(MAX_FLIGHT_SPEED, this.cruiseSpeed * (boostActive ? 1.65 : 1.0));

      let ax = forward[0] * moveF + right[0] * moveR;
      let ay = forward[1] * moveF + moveU;
      let az = forward[2] * moveF + right[2] * moveR;
      const alen = Math.hypot(ax, ay, az);
      if (alen > 1.0) { ax /= alen; ay /= alen; az /= alen; }

      // Smooth exponential thrust & atmospheric hover damping
      const accel = 5.5;
      const damp = Math.exp(-3.4 * dt);
      this.vel[0] = this.vel[0] * damp + ax * targetSpeed * (1.0 - damp) * (accel / 3.4);
      this.vel[1] = this.vel[1] * damp + ay * targetSpeed * (1.0 - damp) * (accel / 3.4);
      this.vel[2] = this.vel[2] * damp + az * targetSpeed * (1.0 - damp) * (accel / 3.4);
    }

    // Gentle biome-independent regional weather/anomaly aerodynamic forces (damped comfortably in Autopilot)
    if (effectForces) {
      const autoScale = this.autoFlight ? 0.45 : 1.0;
      const t = this._autoTime;
      const gust = 0.72 + 0.28 * Math.sin(t * 1.45) * Math.cos(t * 0.63);
      const turb = (effectForces.turbulence || 0) * autoScale;
      const wxForce = (effectForces.windX || 0) * gust * autoScale;
      const wzForce = (effectForces.windZ || 0) * gust * autoScale;
      const buoy = (effectForces.buoyancy || 0) * autoScale;
      this.vel[0] += (wxForce + Math.sin(t * 2.7 + 0.4) * turb * 0.85) * dt;
      this.vel[1] += (buoy + Math.sin(t * 3.1 + 1.2) * turb * 0.65) * dt;
      this.vel[2] += (wzForce + Math.cos(t * 2.3 + 2.1) * turb * 0.85) * dt;
    }

    // Strict hard speed clamp (<= 30 m/s) across both manual and Autopilot modes
    const curSpd = Math.hypot(this.vel[0], this.vel[1], this.vel[2]);
    if (curSpd > MAX_FLIGHT_SPEED) {
      const s = MAX_FLIGHT_SPEED / curSpd;
      this.vel[0] *= s; this.vel[1] *= s; this.vel[2] *= s;
    }

    // Soft altitude ceiling (135..160 m) & ocean surface skim cushion
    const curY = this.worldY;
    const minWaterY = SEA_LEVEL + PLAYER_RADIUS + 1.2; // 3.4 m above SEA_LEVEL (clears wave crests cleanly)
    const waterCushionTop = minWaterY + 3.2;
    if (curY > ALTITUDE_LIMITS.softCeilingStart && this.vel[1] > 0) {
      const t = Math.max(
        0.0,
        Math.min(1.0, (ALTITUDE_LIMITS.softCeilingMax - curY) / (ALTITUDE_LIMITS.softCeilingMax - ALTITUDE_LIMITS.softCeilingStart))
      );
      this.vel[1] *= t * t;
    }
    if (curY > ALTITUDE_LIMITS.softCeilingMax) {
      this.vel[1] -= (curY - ALTITUDE_LIMITS.softCeilingMax) * 4.0 * dt;
    }
    if (curY < waterCushionTop && this.vel[1] < 0) {
      const t = Math.max(0.0, Math.min(1.0, (curY - minWaterY) / (waterCushionTop - minWaterY)));
      this.vel[1] *= t * t;
    }

    // Integration + zero-memory SDF sphere sliding collision
    this.local[0] += this.vel[0] * dt;
    this.local[1] += this.vel[1] * dt;
    this.local[2] += this.vel[2] * dt;
    this._wrapOrigin();

    const wx = this.worldX;
    const wy = this.worldY;
    const wz = this.worldZ;
    const d = evalDensity(wx, wy, wz, seed);
    if (d < PLAYER_RADIUS) {
      const n = evalDensityNormal(wx, wy, wz, seed, 0.45);
      const push = (PLAYER_RADIUS - d) + 0.04;
      this.local[0] += n[0] * push;
      this.local[1] += n[1] * push;
      this.local[2] += n[2] * push;
      this._wrapOrigin();

      const vn = this.vel[0] * n[0] + this.vel[1] * n[1] + this.vel[2] * n[2];
      if (vn < 0) {
        this.vel[0] -= vn * n[0];
        this.vel[1] -= vn * n[1];
        this.vel[2] -= vn * n[2];
      }
    }

    // Ocean surface flight boundary (smoothly skim above the waves)
    const afterY = this.worldY;
    if (afterY < minWaterY) {
      this.local[1] += (minWaterY - afterY);
      this._wrapOrigin();
      if (this.vel[1] < 0) this.vel[1] = 0;
    }

    this.speed = Math.hypot(this.vel[0], this.vel[1], this.vel[2]);
  }

  _wrapOrigin() {
    for (let i = 0; i < 3; i++) {
      if (this.local[i] < 0 || this.local[i] >= CHUNK_WORLD_SIZE) {
        const shift = Math.floor(this.local[i] / CHUNK_WORLD_SIZE);
        this.local[i] -= shift * CHUNK_WORLD_SIZE;
        if (i === 0) this.chunkX += shift;
        else if (i === 1) this.chunkY += shift;
        else this.chunkZ += shift;
      }
    }
  }
}

function isTypingInInput(el) {
  return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
}
