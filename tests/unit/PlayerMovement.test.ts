/**
 * Unit tests for client/src/sim/player/PlayerMovement.ts
 *
 * Covers:
 *   - Idle behavior on a flat arena (no input, no slope → no motion).
 *   - Pure input acceleration (a = F/m) and drag-driven terminal speed.
 *   - Camera-relative rotation of input.
 *   - Heavier mass accelerates more slowly under the same input force.
 *   - Slope adds downhill force = mass × slopeGravity × sin(tilt).
 *   - Grip → slide transition above gripThreshold.
 *   - Slide → grip transition below gripReleaseThreshold (hysteresis).
 *   - Hysteresis band: between the two thresholds, state does NOT flip.
 *   - Sliding scales input by slideInputInfluence and uses slideDrag.
 *   - Facing only updates when input is present.
 */
import { describe, expect, it } from 'vitest';
import {
  updatePlayerMovement,
  type PlayerMovementConfig,
  type PlayerMovementState,
} from '../../client/src/sim/player/PlayerMovement';

const baseConfig: PlayerMovementConfig = {
  playerInputForce: 40,
  slopeGravity: 25,
  baseDrag: 4,
  gripThreshold: 15,
  gripReleaseThreshold: 10,
  slideInputInfluence: 0.3,
  slideDrag: 1.0,
};

function makeState(overrides: Partial<PlayerMovementState> = {}): PlayerMovementState {
  return {
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    facing: { x: 0, y: -1 },
    mass: 1.5,
    isSliding: false,
    ...overrides,
  };
}

describe('updatePlayerMovement — idle', () => {
  it('flat arena, no input → no motion', () => {
    const state = makeState();
    updatePlayerMovement(
      state,
      { move: { x: 0, y: 0 }, cameraForwardAngleRad: 0, slopeVec: { x: 0, y: 0 } },
      0.016,
      baseConfig,
    );
    expect(state.velocity.x).toBe(0);
    expect(state.velocity.y).toBe(0);
    expect(state.position.x).toBe(0);
    expect(state.position.y).toBe(0);
    expect(state.isSliding).toBe(false);
  });

  it('returns the same state reference (in-place mutation)', () => {
    const state = makeState();
    const out = updatePlayerMovement(
      state,
      { move: { x: 0, y: 0 }, cameraForwardAngleRad: 0, slopeVec: { x: 0, y: 0 } },
      0.016,
      baseConfig,
    );
    expect(out).toBe(state);
  });
});

describe('updatePlayerMovement — input', () => {
  it('accelerates along input direction (world-relative)', () => {
    const state = makeState();
    // raw W = (0, -1). With angle 0 → world-relative.
    updatePlayerMovement(
      state,
      { move: { x: 0, y: -1 }, cameraForwardAngleRad: 0, slopeVec: { x: 0, y: 0 } },
      0.016,
      baseConfig,
    );
    // a = F/m = 40 / 1.5; v = a · dt; then drag exp(-4·0.016) ≈ 0.938.
    const expectedV = (40 / 1.5) * 0.016 * Math.exp(-4 * 0.016);
    expect(state.velocity.x).toBeCloseTo(0, 6);
    expect(state.velocity.y).toBeCloseTo(-expectedV, 4);
  });

  it('rotates input by cameraForwardAngleRad (camera-relative)', () => {
    const state = makeState();
    // raw W = (0, -1) rotated by +90° → (1, 0). So pawn drives +x.
    updatePlayerMovement(
      state,
      { move: { x: 0, y: -1 }, cameraForwardAngleRad: Math.PI / 2, slopeVec: { x: 0, y: 0 } },
      0.016,
      baseConfig,
    );
    expect(state.velocity.x).toBeGreaterThan(0);
    expect(Math.abs(state.velocity.y)).toBeLessThan(1e-9);
  });

  it('updates facing to match attempted input direction', () => {
    const state = makeState();
    updatePlayerMovement(
      state,
      { move: { x: 1, y: 0 }, cameraForwardAngleRad: 0, slopeVec: { x: 0, y: 0 } },
      0.016,
      baseConfig,
    );
    expect(state.facing.x).toBeCloseTo(1, 6);
    expect(state.facing.y).toBeCloseTo(0, 6);
  });

  it('keeps prior facing when input is zero (no snap-back)', () => {
    const state = makeState({ facing: { x: 1, y: 0 } });
    updatePlayerMovement(
      state,
      { move: { x: 0, y: 0 }, cameraForwardAngleRad: 0, slopeVec: { x: 0, y: 0 } },
      0.016,
      baseConfig,
    );
    expect(state.facing.x).toBe(1);
    expect(state.facing.y).toBe(0);
  });

  it('heavier mass accelerates more slowly under the same input', () => {
    const light = makeState({ mass: 1.0 });
    const heavy = makeState({ mass: 4.0 });
    const input = { move: { x: 1, y: 0 }, cameraForwardAngleRad: 0, slopeVec: { x: 0, y: 0 } };
    updatePlayerMovement(light, input, 0.016, baseConfig);
    updatePlayerMovement(heavy, input, 0.016, baseConfig);
    expect(light.velocity.x).toBeGreaterThan(heavy.velocity.x);
  });

  it('reaches a finite terminal speed under constant input (drag balance)', () => {
    const state = makeState();
    const input = { move: { x: 1, y: 0 }, cameraForwardAngleRad: 0, slopeVec: { x: 0, y: 0 } };
    for (let i = 0; i < 2000; i++) {
      updatePlayerMovement(state, input, 0.016, baseConfig);
    }
    // Continuous-time terminal speed: F / (m · k) = 40 / (1.5 · 4) ≈ 6.667
    expect(state.velocity.x).toBeGreaterThan(6.4);
    expect(state.velocity.x).toBeLessThan(6.9);
  });
});

describe('updatePlayerMovement — slope (grip mode)', () => {
  it('downhill force = mass × slopeGravity × |slopeVec| (under threshold)', () => {
    const state = makeState({ mass: 1.0 });
    // |slopeVec| × mass × slopeGravity = 0.3 × 1 × 25 = 7.5  (below gripThreshold = 15)
    updatePlayerMovement(
      state,
      { move: { x: 0, y: 0 }, cameraForwardAngleRad: 0, slopeVec: { x: 0.3, y: 0 } },
      0.016,
      baseConfig,
    );
    expect(state.isSliding).toBe(false);
    // a = F/m = (m · g · s) / m = g · s = 25 · 0.3 = 7.5
    const expected = 7.5 * 0.016 * Math.exp(-4 * 0.016);
    expect(state.velocity.x).toBeCloseTo(expected, 4);
  });
});

describe('updatePlayerMovement — grip / slide state machine', () => {
  it('grip → slide when |F_downhill| > gripThreshold', () => {
    const state = makeState({ mass: 2.0 });
    // 2 · 25 · 0.4 = 20  (> gripThreshold 15)
    updatePlayerMovement(
      state,
      { move: { x: 0, y: 0 }, cameraForwardAngleRad: 0, slopeVec: { x: 0.4, y: 0 } },
      0.016,
      baseConfig,
    );
    expect(state.isSliding).toBe(true);
  });

  it('slide → grip when |F_downhill| < gripReleaseThreshold', () => {
    const state = makeState({ mass: 1.0, isSliding: true });
    // 1 · 25 · 0.3 = 7.5  (< gripReleaseThreshold 10)
    updatePlayerMovement(
      state,
      { move: { x: 0, y: 0 }, cameraForwardAngleRad: 0, slopeVec: { x: 0.3, y: 0 } },
      0.016,
      baseConfig,
    );
    expect(state.isSliding).toBe(false);
  });

  it('hysteresis band: between thresholds, state stays put (gripped)', () => {
    const state = makeState({ mass: 1.0, isSliding: false });
    // 1 · 25 · 0.5 = 12.5  (> 10 but < 15) — must NOT flip while gripped
    updatePlayerMovement(
      state,
      { move: { x: 0, y: 0 }, cameraForwardAngleRad: 0, slopeVec: { x: 0.5, y: 0 } },
      0.016,
      baseConfig,
    );
    expect(state.isSliding).toBe(false);
  });

  it('hysteresis band: between thresholds, state stays put (sliding)', () => {
    const state = makeState({ mass: 1.0, isSliding: true });
    // Same 12.5 — must NOT flip back to grip either.
    updatePlayerMovement(
      state,
      { move: { x: 0, y: 0 }, cameraForwardAngleRad: 0, slopeVec: { x: 0.5, y: 0 } },
      0.016,
      baseConfig,
    );
    expect(state.isSliding).toBe(true);
  });

  it('sliding scales input force by slideInputInfluence', () => {
    // Slope perpendicular to input so it keeps state pinned (hysteresis band:
    // |F_downhill| = 1.5·25·0.3 = 11.25 — above gripReleaseThreshold=10 keeps
    // slider sliding, below gripThreshold=15 keeps gripper gripped) without
    // contaminating the x-velocity we want to compare.
    const grip = makeState({ mass: 1.5, isSliding: false });
    const slide = makeState({ mass: 1.5, isSliding: true });
    const input = { move: { x: 1, y: 0 }, cameraForwardAngleRad: 0, slopeVec: { x: 0, y: 0.3 } };
    updatePlayerMovement(grip, input, 0.016, baseConfig);
    updatePlayerMovement(slide, input, 0.016, baseConfig);
    expect(slide.isSliding).toBe(true);
    expect(grip.isSliding).toBe(false);
    // slide x-input force = 0.3× grip's; drag differs but doesn't act on the
    // x component of the slope, so the x-velocity ratio is dominated by the
    // input-force ratio. Allow slack for drag asymmetry.
    expect(slide.velocity.x).toBeLessThan(grip.velocity.x * 0.5);
  });
});

describe('updatePlayerMovement — drag', () => {
  it('decays velocity exponentially when no force is applied (gripped)', () => {
    const state = makeState({ velocity: { x: 5, y: 0 } });
    updatePlayerMovement(
      state,
      { move: { x: 0, y: 0 }, cameraForwardAngleRad: 0, slopeVec: { x: 0, y: 0 } },
      0.1,
      baseConfig,
    );
    // v0 · exp(-4 · 0.1) ≈ 5 · 0.6703 ≈ 3.3516
    expect(state.velocity.x).toBeCloseTo(5 * Math.exp(-4 * 0.1), 6);
  });

  it('uses slideDrag when sliding', () => {
    const state = makeState({ velocity: { x: 5, y: 0 }, isSliding: true });
    // Provide a slope ABOVE gripReleaseThreshold so we stay in slide.
    // 1.5 · 25 · 0.4 = 15 > 10. But 15 also = gripThreshold so it's borderline;
    // use a clearly-above-release downhill but still keep sliding flag honored.
    updatePlayerMovement(
      state,
      { move: { x: 0, y: 0 }, cameraForwardAngleRad: 0, slopeVec: { x: 0.4, y: 0 } },
      0.1,
      baseConfig,
    );
    expect(state.isSliding).toBe(true);
    // slide drag is 1.0 — much weaker than base 4 — so velocity barely bleeds
    // (and slope adds force in +x). Check that the bleed is consistent with
    // slideDrag rather than baseDrag.
    const v0 = 5;
    const slopeAccel = 25 * 0.4; // = 10 m/s²
    const expectedAfterSlope = v0 + slopeAccel * 0.1;
    const expected = expectedAfterSlope * Math.exp(-1.0 * 0.1);
    expect(state.velocity.x).toBeCloseTo(expected, 4);
  });
});

describe('updatePlayerMovement — integration', () => {
  it('Euler-integrates position from velocity', () => {
    const state = makeState({ velocity: { x: 2, y: 0 } });
    updatePlayerMovement(
      state,
      { move: { x: 0, y: 0 }, cameraForwardAngleRad: 0, slopeVec: { x: 0, y: 0 } },
      0.5,
      baseConfig,
    );
    // After drag: v = 2 · exp(-4 · 0.5) ≈ 0.2707. Position = v_after_drag · dt.
    const vAfter = 2 * Math.exp(-4 * 0.5);
    expect(state.position.x).toBeCloseTo(vAfter * 0.5, 6);
  });
});
