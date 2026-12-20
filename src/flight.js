// Always-upright 6-DOF hover flight controller + Floating Origin + Zero-Memory SDF Collision
// Includes lightweight touch fallback controls for mobile devices.

import { CHUNK_WORLD_SIZE, PLAYER_RADIUS, HORIZON_MODES } from './config.js';
import { evalDensity, evalDensityNormal, evalMacroHeight, findSafeSpawnY } from './world/density.js';

export class FlightController {
  constructor(canvas, onPauseRequest, onToggleHud, onAutoFlightChange = null) {
    this.canvas = canvas;
    this.onPauseRequest = onPauseRequest;
    this.onToggleHud = onToggleHud;
    this.onAutoFlightChange = onAutoFlightChange;

    // Floating-origin world coordinates: exact integer chunk + local float offset in [0, CHUNK_WORLD_SIZE)
    this.chunkX = 0;
    this.chunkY = 0;
    this.chunkZ = 0;
    this.local = new Float32Array([0, 40, 0]);

    this.vel = new Float32Array([0, 0, 0]);
    this.yaw = 0.45;   // radians (0 = -Z North)
    this.pitch = -0.14; // radians clamped to [-84°, +84°]
    this.cruiseSpeed = 15.0; // m/s (adjustable via mouse wheel)
    this.speed = 0.0;
    this.boosting = false;
    this.active = false; // true while flying (pointer locked or touch active)
    this.autoFlight = false; // smooth autonomous exploration mode (toggled via A)
    this.isTouchDevice = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);

    // Smooth non-deterministic Autopilot state (travel heading decoupled from mouse free-look)
    this._autoTime = Math.random() * 100.0;
    this._autoHeading = this.yaw;
    this._autoLookOffsetYaw = 0.0;
    this._autoYawRate = 0.0;
    this._autoTargetYawRate = 0.0;
    this._autoTurnTimer = 3.5 + Math.random() * 4.5;
    this._autoTargetAGL = 24.0;
    this._autoAltTimer = 7.0 + Math.random() * 7.0;
    this._autoSmoothTargetY = 40.0;
    this._autoSmoothVy = 0.0;
    this._autoSpeedFactor = 0.92;
    this._autoSpeedTimer = 7.0 + Math.random() * 6.0;
    this._autoUserLookTimer = 0.0;

    this.keys = new Set();
    this.touchMove = { x: 0, y: 0, up: 0 };
    this._lookTouchId = null;
    this._lastTouchX = 0;
    this._lastTouchY = 0;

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
      this._autoHeading = this.yaw;
      this._autoLookOffsetYaw = 0.0;
      this._autoYawRate = 0.0;
      this._autoTargetYawRate = (Math.random() - 0.5) * 0.04;
      this._autoTurnTimer = 4.0 + Math.random() * 5.0;
      this._autoTargetAGL = 18.0 + Math.random() * 14.0;
      this._autoAltTimer = 6.0 + Math.random() * 7.0;
      this._autoSmoothTargetY = this.worldY;
      this._autoSmoothVy = this.vel[1];
      this._autoUserLookTimer = 0.0;
    }
    this.onAutoFlightChange?.(this.autoFlight);
  }

  toggleAutoFlight() {
    this.setAutoFlight(!this.autoFlight);
  }

  spawnAt(wx, wz, seed) {
    const wy = findSafeSpawnY(wx, wz, seed);
    this.chunkX = Math.floor(wx / CHUNK_WORLD_SIZE);
    this.chunkY = Math.floor(wy / CHUNK_WORLD_SIZE);
    this.chunkZ = Math.floor(wz / CHUNK_WORLD_SIZE);
    this.local[0] = wx - this.chunkX * CHUNK_WORLD_SIZE;
    this.local[1] = wy - this.chunkY * CHUNK_WORLD_SIZE;
    this.local[2] = wz - this.chunkZ * CHUNK_WORLD_SIZE;
    this.vel.fill(0);
    this.yaw = 0.45;
    this.pitch = -0.15;
    this._autoHeading = this.yaw;
    this._autoLookOffsetYaw = 0.0;
    this._autoSmoothTargetY = wy;
    this._autoSmoothVy = 0.0;
  }

  requestControl() {
    this.active = true;
    if (!this.isTouchDevice && this.canvas.requestPointerLock) {
      try {
        const res = this.canvas.requestPointerLock();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {
        // Fallback: drag-to-look still works if pointer lock is blocked
      }
    }
  }

  releaseControl() {
    this.active = false;
    this.keys.clear();
    if (document.pointerLockElement === this.canvas && document.exitPointerLock) {
      document.exitPointerLock();
    }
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
      this.keys.clear();
    });

    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === this.canvas;
      if (!locked && this.active && !this.isTouchDevice) {
        this.active = false;
        this.keys.clear();
        this.onPauseRequest?.();
      }
    });

    let dragging = false;
    this.canvas.addEventListener('mousedown', (e) => {
      if (e.button === 2) this.boosting = true;
      if (this.active && document.pointerLockElement !== this.canvas) {
        dragging = true;
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 2) this.boosting = false;
      dragging = false;
    });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('mousemove', (e) => {
      if (!this.active) return;
      if (document.pointerLockElement !== this.canvas && !dragging) return;
      const sens = 0.0022;
      if (this.autoFlight) {
        // Free-look only: moving the mouse does NOT alter autopilot course unless flight keys are pressed
        this._autoLookOffsetYaw = wrapAngle(this._autoLookOffsetYaw - e.movementX * sens);
        this.yaw = this._autoHeading + this._autoLookOffsetYaw;
        this.pitch = Math.max(-1.46, Math.min(1.46, this.pitch - e.movementY * sens));
        if (Math.abs(e.movementX) > 0 || Math.abs(e.movementY) > 0) {
          this._autoUserLookTimer = 2.6;
        }
      } else {
        this.yaw -= e.movementX * sens;
        this.pitch = Math.max(-1.46, Math.min(1.46, this.pitch - e.movementY * sens));
      }
    });

    window.addEventListener('wheel', (e) => {
      if (!this.active) return;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      this.cruiseSpeed = Math.max(6.0, Math.min(95.0, this.cruiseSpeed * factor));
    }, { passive: true });

    // Touch look on right half of canvas
    this.canvas.addEventListener('touchstart', (e) => {
      if (!this.active) return;
      for (const t of e.changedTouches) {
        if (this._lookTouchId === null && t.clientX > window.innerWidth * 0.35) {
          this._lookTouchId = t.identifier;
          this._lastTouchX = t.clientX;
          this._lastTouchY = t.clientY;
        }
      }
    }, { passive: true });

    this.canvas.addEventListener('touchmove', (e) => {
      if (!this.active) return;
      for (const t of e.changedTouches) {
        if (t.identifier === this._lookTouchId) {
          const dx = t.clientX - this._lastTouchX;
          const dy = t.clientY - this._lastTouchY;
          this._lastTouchX = t.clientX;
          this._lastTouchY = t.clientY;
          if (this.autoFlight) {
            this._autoLookOffsetYaw = wrapAngle(this._autoLookOffsetYaw - dx * 0.0042);
            this.yaw = this._autoHeading + this._autoLookOffsetYaw;
            this.pitch = Math.max(-1.46, Math.min(1.46, this.pitch - dy * 0.0042));
            this._autoUserLookTimer = 2.6;
          } else {
            this.yaw -= dx * 0.0042;
            this.pitch = Math.max(-1.46, Math.min(1.46, this.pitch - dy * 0.0042));
          }
        }
      }
    }, { passive: true });

    const endLook = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this._lookTouchId) this._lookTouchId = null;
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

  _updateAutoPilot(dt, seed, extendedHorizon) {
    this._autoTime += dt;
    if (this._autoUserLookTimer > 0) this._autoUserLookTimer = Math.max(0, this._autoUserLookTimer - dt);

    const mode = extendedHorizon ? HORIZON_MODES.extended : HORIZON_MODES.pureVoxels;
    const wx = this.worldX;
    const wy = this.worldY;
    const wz = this.worldZ;

    // 1. Course changes mirror manual flight: press W/ArrowUp to steer toward looked-at direction,
    //    Arrows/D/Q to curve left/right, Space/Shift to adjust altitude, S/ArrowDown to slow down.
    const steerForward = this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.touchMove.y > 0.25;
    const slowDown = this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.touchMove.y < -0.25;

    let userSteerYaw = 0;
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyQ'))  userSteerYaw += 1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) userSteerYaw -= 1;
    userSteerYaw -= this.touchMove.x;

    let userAltNudge = 0;
    if (this.keys.has('Space') || this.keys.has('KeyE')) userAltNudge += 1;
    if (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('KeyC')) userAltNudge -= 1;
    userAltNudge += this.touchMove.up;

    if (steerForward) {
      // Smoothly pull Autopilot travel heading onto current camera gaze (zero double-rotation!)
      const pull = this._autoLookOffsetYaw * Math.min(1.0, dt * 4.2);
      this._autoHeading += pull;
      this._autoLookOffsetYaw -= pull;
      this._autoTargetYawRate = 0.0;
      this._autoYawRate *= Math.exp(-3.0 * dt);
      this._autoTurnTimer = Math.max(this._autoTurnTimer, 4.5 + Math.random() * 3.0);
    }
    if (Math.abs(userSteerYaw) > 0.05) {
      this._autoTargetYawRate = 0.0;
      this._autoTurnTimer = Math.max(this._autoTurnTimer, 4.5 + Math.random() * 3.0);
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

    // 5. Proactive 3D SDF cliff/spire obstacle avoidance feelers along travel heading
    const hx = -Math.sin(this._autoHeading);
    const hz = -Math.cos(this._autoHeading);
    const dNear = evalDensity(wx + hx * 24.0, wy, wz + hz * 24.0, seed);
    const dMid  = evalDensity(wx + hx * 48.0, wy + 2.0, wz + hz * 48.0, seed);
    let avoidYaw = 0.0;
    let avoidClimb = 0.0;

    if (dNear < 14.0 || dMid < 10.0) {
      const yawL = this._autoHeading + 0.52;
      const yawR = this._autoHeading - 0.52;
      const dLeft  = evalDensity(wx - Math.sin(yawL) * 34.0, wy + 3.0, wz - Math.cos(yawL) * 34.0, seed);
      const dRight = evalDensity(wx - Math.sin(yawR) * 34.0, wy + 3.0, wz - Math.cos(yawR) * 34.0, seed);
      const urgency = Math.min(1.0, Math.max((14.0 - dNear) / 14.0, (10.0 - dMid) / 10.0));
      avoidYaw = (dLeft >= dRight ? 1.0 : -1.0) * (0.42 + 0.50 * urgency);
      avoidClimb = 3.5 + 8.0 * urgency;
    }

    // Ease travel heading smoothly
    const desiredYawRate = this._autoTargetYawRate + avoidYaw + userSteerYaw * 0.95;
    this._autoYawRate += (desiredYawRate - this._autoYawRate) * Math.min(1.0, dt * 1.6);
    this._autoHeading += this._autoYawRate * dt;

    // When not actively free-looking, gently recenter gaze back along travel heading
    if (this._autoUserLookTimer <= 0.01 && !steerForward) {
      this._autoLookOffsetYaw *= Math.exp(-1.1 * dt);
    }
    this.yaw = this._autoHeading + this._autoLookOffsetYaw;

    // 6. Silky-smooth low-pass filtered altitude tracking (4-point look-ahead averaging => zero bobbing!)
    const nhx = -Math.sin(this._autoHeading);
    const nhz = -Math.cos(this._autoHeading);
    const h0 = evalMacroHeight(wx, wz, seed).height;
    const h1 = evalMacroHeight(wx + nhx * 26.0, wz + nhz * 26.0, seed).height;
    const h2 = evalMacroHeight(wx + nhx * 56.0, wz + nhz * 56.0, seed).height;
    const h3 = evalMacroHeight(wx + nhx * 88.0, wz + nhz * 88.0, seed).height;
    const avgFloor = h0 * 0.34 + h1 * 0.30 + h2 * 0.22 + h3 * 0.14;
    const safeFloor = Math.max(avgFloor, h0 - 2.0, h1 - 5.0);

    const maxSafeY = mode.softCeilingStart - 16.0;
    const desiredAGL = Math.min(35.0, this._autoTargetAGL);
    const rawTargetY = Math.min(maxSafeY, Math.min(h0 + 38.0, safeFloor + desiredAGL));

    const yFilterAlpha = 1.0 - Math.exp(-0.85 * dt);
    this._autoSmoothTargetY += (rawTargetY - this._autoSmoothTargetY) * yFilterAlpha;
    if (this._autoSmoothTargetY < h0 + 10.0) {
      this._autoSmoothTargetY += (h0 + 10.0 - this._autoSmoothTargetY) * Math.min(1.0, dt * 3.0);
    }

    // While user actively steers forward (W/ArrowUp), pitch also gently guides cruising height
    const boostActive = this.boosting || this.keys.has('ControlLeft') || this.keys.has('ControlRight');
    const turnCalm = 1.0 - Math.min(0.22, Math.abs(this._autoYawRate) * 0.45);
    let speedMult = boostActive ? 1.85 : this._autoSpeedFactor;
    if (slowDown) speedMult *= 0.55;
    const targetSpeed = this.cruiseSpeed * speedMult * turnCalm;

    if (steerForward) {
      const pitchNudge = Math.sin(this.pitch) * targetSpeed * 0.45;
      this._autoSmoothTargetY = Math.max(h0 + 11.0, Math.min(h0 + 38.0, this._autoSmoothTargetY + pitchNudge * dt));
    }

    const altErr = this._autoSmoothTargetY - wy;
    const rawDesiredVy = Math.max(-7.5, Math.min(10.0, altErr * 0.38 + avoidClimb));
    const vyAlpha = 1.0 - Math.exp(-1.9 * dt);
    this._autoSmoothVy += (rawDesiredVy - this._autoSmoothVy) * vyAlpha;

    if (this._autoUserLookTimer <= 0.01 && !steerForward) {
      const gazeDrift = Math.sin(this._autoTime * 0.20) * 0.045 + Math.cos(this._autoTime * 0.09) * 0.03;
      const targetPitch = Math.max(-0.30, Math.min(0.22, -0.10 + (this._autoSmoothVy / Math.max(12.0, targetSpeed)) * 0.32 + gazeDrift));
      this.pitch += (targetPitch - this.pitch) * Math.min(1.0, dt * 0.85);
    }

    // Smooth horizontal & vertical velocity integration along travel heading
    const dampH = Math.exp(-2.4 * dt);
    const dampV = Math.exp(-2.0 * dt);
    this.vel[0] = this.vel[0] * dampH + nhx * targetSpeed * (1.0 - dampH);
    this.vel[1] = this.vel[1] * dampV + this._autoSmoothVy * (1.0 - dampV);
    this.vel[2] = this.vel[2] * dampH + nhz * targetSpeed * (1.0 - dampH);
  }

  update(dt, seed, extendedHorizon) {
    const { forward, right } = this.getBasis();

    // Gentle scenic idle drift when paused on start screen
    if (!this.active) {
      this.yaw += dt * 0.055;
      this.speed = 0;
      return;
    }

    if (this.autoFlight) {
      this._updateAutoPilot(dt, seed, extendedHorizon);
    } else {
      let moveF = 0, moveR = 0, moveU = 0;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp'))    moveF += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown'))  moveF -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveR += 1;
      if (this.keys.has('ArrowLeft'))                           moveR -= 1;
      if (this.keys.has('Space') || this.keys.has('KeyE'))      moveU += 1;
      if (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('KeyQ') || this.keys.has('KeyC')) moveU -= 1;

      moveF += this.touchMove.y;
      moveR += this.touchMove.x;
      moveU += this.touchMove.up;

      const boostActive = this.boosting || this.keys.has('ControlLeft') || this.keys.has('ControlRight');
      const targetSpeed = this.cruiseSpeed * (boostActive ? 2.15 : 1.0);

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

      // Clamp max velocity cleanly
      const curSpd = Math.hypot(this.vel[0], this.vel[1], this.vel[2]);
      if (curSpd > targetSpeed * 1.15) {
        const s = (targetSpeed * 1.15) / curSpd;
        this.vel[0] *= s; this.vel[1] *= s; this.vel[2] *= s;
      }
    }

    const curSpd = Math.hypot(this.vel[0], this.vel[1], this.vel[2]);

    // Soft altitude ceiling (adaptive to Extended Horizon toggle)
    const mode = extendedHorizon ? HORIZON_MODES.extended : HORIZON_MODES.pureVoxels;
    const curY = this.worldY;
    if (curY > mode.softCeilingStart && this.vel[1] > 0) {
      const t = Math.max(0.0, Math.min(1.0, (mode.softCeilingMax - curY) / (mode.softCeilingMax - mode.softCeilingStart)));
      this.vel[1] *= t * t;
    }
    if (curY > mode.softCeilingMax) {
      this.vel[1] -= (curY - mode.softCeilingMax) * 4.0 * dt;
    }

    // Substepped integration + zero-memory SDF sphere sliding collision
    const substeps = curSpd > 35.0 ? 2 : 1;
    const subDt = dt / substeps;
    for (let s = 0; s < substeps; s++) {
      this.local[0] += this.vel[0] * subDt;
      this.local[1] += this.vel[1] * subDt;
      this.local[2] += this.vel[2] * subDt;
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

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
