/**
 * client/src/game/Game.ts — Client-side engine class.
 *
 * Purpose:
 *   Glue renderer + scene + orbit camera + player mesh + trail together,
 *   own the requestAnimationFrame loop, and drive the per-frame
 *   input → simulation → render sync → draw pipeline.
 *
 * Day 2 scope:
 *   - One LOCAL player, simulated locally via the pure movement module.
 *   - World-relative WASD input; right-mouse orbit + scroll zoom camera.
 *   - Fading trail behind the pawn.
 *   - Remote players NOT rendered yet (Colyseus room is connected in
 *     main.ts but position sync is a Day 4 task).
 *
 * Why movement lives on the client for now:
 *   The movement integrator (sim/player/PlayerMovement.ts) is pure —
 *   no THREE, no DOM. When movement goes server-authoritative on Day
 *   3/4, that same file moves to the server untouched. Game.ts will
 *   then feed input to the server and reconcile against broadcast
 *   state instead of running updatePlayerMovement locally.
 */
import * as THREE from 'three';
import { Room } from 'colyseus.js';
import { createRenderer } from '../render/createRenderer';
import { ArenaScene } from '../render/createScene';
import { OrbitCamera } from '../render/OrbitCamera';
import { addLights } from '../render/lights';
import { createPlayerMesh, type PlayerMeshHandles } from '../render/playerMesh';
import { Trail } from '../render/trail';
import { PawnShatterVfx } from '../render/pawnShatterVfx';
import { ItemRenderer } from '../render/itemRenderer';
import { RemotePlayerRenderer } from '../render/remotePlayers';
import { HUD } from '../ui/hud';
import { Radar } from '../ui/radar';
import { updateDebugOverlay } from '../debug/debugOverlay';
import { debugFlags } from '../debug/debugFlags';
import { PlayerVectorsDebug } from '../debug/playerVectors';
import { ArenaVectorsDebug } from '../debug/arenaVectors';
import { getInputVector } from '../input/keyboard';
import {
  updatePlayerMovement,
  type PlayerMovementState,
} from '../sim/player/PlayerMovement';
import { gameConfig } from '../config/gameConfig';
import type { NetworkState, Vec2 } from 'shared/types';

/** Fixed Vec2 used as the spectator camera focal point (arena center).
 *  Hoisted so we don't allocate per frame in the hot loop. */
const CAMERA_TARGET_CENTER: Vec2 = { x: 0, y: 0 };

export class Game {
  private renderer: THREE.WebGLRenderer;
  private arenaScene: ArenaScene;
  private scene: THREE.Scene;
  private arenaGroup: THREE.Group;
  private orbitCamera: OrbitCamera;
  private playerMesh: PlayerMeshHandles;
  private trail: Trail;
  private pawnVfx!: PawnShatterVfx; // set in constructor (after scene exists)
  private itemRenderer: ItemRenderer;
  private remotePlayers: RemotePlayerRenderer;
  private hud: HUD;
  private radar: Radar;
  private vectorsDebug: PlayerVectorsDebug;
  private arenaDebug: ArenaVectorsDebug;
  private clock = new THREE.Clock();

  // Last arena radius we've rebuilt to. The schema's radius listener fires
  // on every snapshot patch; this guards against redundant rebuilds when
  // the value hasn't actually changed.
  private currentArenaRadius: number = gameConfig.arenaRadiusBase;

  // Network room handle. Null until attachRoom() is called by main.ts after
  // joinOrCreate resolves. The game loop gates all network I/O on this.
  private room: Room<NetworkState> | null = null;

  // Throttle outbound position messages. Server ticks at serverTickRate;
  // matching that rate is plenty — more just wastes bandwidth.
  private posSendIntervalSec = 1 / gameConfig.serverTickRate;
  private posSendAccum = 0;

  // Smoothed arena tilt applied visually. The server broadcasts a discrete
  // value per tick; a client-side lerp hides the stepping and makes the
  // arena feel like it's settling rather than teleporting.
  private visualTiltX = 0;
  private visualTiltZ = 0;

  // Respawn edge tracker. We need to notice the frame when the server's
  // countdown flips from >0 → 0 so we can clear the trail (otherwise the
  // next trail.update would connect the fall spot to the home spawn with
  // a ribbon). A single boolean captures this transition cheaply.
  private wasRespawning = false;
  // Spectator edge tracker. Same pattern as wasRespawning: detect the
  // promotion frame so we can clear the trail and re-seed local sim
  // state from the server's authoritative home-spawn position.
  private wasSpectator = false;
  // Game mode plumbed in from main.ts → attachRoom. Drives the team-
  // parity message in HUD; stored here so HUD.attachRoom receives it
  // alongside the room.
  private mode: 'solo' | 'ffa' | 'teams' = 'ffa';
  // Color the local pawn + trail were built with. The constructor uses
  // gameConfig.teamColors[0] as a placeholder because the server-assigned
  // color isn't available until the room state replicates. Each frame
  // we compare against me.color and rebuild on mismatch — that's how
  // remote views and the local view converge on the same color.
  private currentLocalColor: string = gameConfig.teamColors[0];

  // Local player simulation state. Narrow subset of the shared PlayerState —
  // the movement integrator only reads/writes position, velocity, facing.
  // When movement moves to the server, this becomes a "predicted local view"
  // that reconciles against broadcast state.
  private playerState: PlayerMovementState = {
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    facing: { x: 0, y: 1 },
    // Day 4 Phase 2: base mass only. Day 5+ adds carried item mass outside
    // the home zone and restores base-only inside.
    mass: gameConfig.playerBaseMass,
    // Grip/slide state machine starts gripped (flat arena at spawn).
    isSliding: false,
  };

  constructor() {
    this.renderer = createRenderer();
    this.arenaScene = new ArenaScene();
    this.scene = this.arenaScene.scene;
    this.arenaGroup = this.arenaScene.arenaGroup;
    this.orbitCamera = new OrbitCamera();
    addLights(this.scene);

    // Placeholder color — use first team slot until the server assigns
    // us one via the room state (wired on Day 4).
    const playerColor = gameConfig.teamColors[0];
    this.playerMesh = createPlayerMesh(playerColor);
    // Parent to arenaGroup (NOT scene) so the pawn rides the arena's tilt.
    // The sim stores `position` in arena-plane coords, so the same numeric
    // (x, 0, y) is the pawn's seat on the tilted surface once inherited
    // through arenaGroup's rotation. Without this, the arena tilts but the
    // pawn stays at world y=0 → clips through the uphill side.
    this.arenaGroup.add(this.playerMesh.group);

    // Trail ribbon width matches the tire's tread width so the pawn's
    // track looks like a real tire mark, not a hairline. Also parented to
    // arenaGroup — tire tracks belong on the arena surface, not the world
    // floor.
    this.trail = new Trail(playerColor, this.playerMesh.tireTubeR);
    this.arenaGroup.add(this.trail.mesh);

    // Visual debug gizmo (movement / forward / wings / downhill). Also rides
    // the arena so the slope arrow stays flush with the surface and the
    // wings don't clip through tilted ground.
    this.vectorsDebug = new PlayerVectorsDebug();
    this.arenaGroup.add(this.vectorsDebug.group);

    // Arena tilt gizmo (tilt arrow, torque arrow, per-player contributions).
    // Added to the world scene (NOT arenaGroup) so the arrows stay in
    // world coords — they visualize the tilt in an un-tilted reference
    // frame, which is easier to read.
    this.arenaDebug = new ArenaVectorsDebug();
    this.scene.add(this.arenaDebug.group);

    // Item renderer manages the lifecycle of item meshes from state.items.
    // Meshes parent under arenaGroup so they tilt with the arena.
    this.itemRenderer = new ItemRenderer(this.arenaGroup);

    // Remote-player renderer mirrors state.players (other clients) into the
    // scene as full pawn meshes + trails. Skips the local sessionId — that
    // mesh is owned by this class. Parented under arenaGroup so remote
    // pawns tilt with the arena, same as the local pawn and items.
    this.remotePlayers = new RemotePlayerRenderer(this.arenaGroup);

    // Pawn shatter VFX — parented to the world scene (NOT arenaGroup)
    // so fragments fly in straight world-space lines and don't follow
    // the arena's tilt after the pawn has fallen off.
    this.pawnVfx = new PawnShatterVfx(this.scene);

    // HUD owns the round/score/carry DOM overlay. No scene attachment —
    // it writes directly to the cached elements in index.html. Safe to
    // construct pre-attachRoom; update() no-ops without a room.
    this.hud = new HUD();

    // Radar (bottom-left minimap). Reads canvas from index.html, sizes
    // via config at construction. Transparent so zoomed-in 3D views
    // aren't obscured.
    this.radar = new Radar();

    // Q → drop all carried items. Server-authoritative: we just send the
    // intent, the server does the state mutation (items back to 'idle' at
    // the player's current position). No-op while in home because auto-
    // delivery will have already emptied our carry list before Q can fire.
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyQ') {
        this.room?.send('drop');
      }
    });
  }

  start(): void {
    this.clock.start();
    this.loop();
  }

  /** Attach a Colyseus room after join. Safe to call before or after start();
   *  the loop self-gates on `this.room`. Called from main.ts once the room
   *  handle resolves. `mode` is the menu-selected game mode — passed
   *  through to HUD for the team-parity spectator message. */
  attachRoom(room: Room<NetworkState>, mode: 'solo' | 'ffa' | 'teams' = 'ffa'): void {
    this.room = room;
    this.mode = mode;
    // Hook item add/remove listeners on the room's state.items MapSchema.
    // Safe to call now even if the initial snapshot hasn't arrived yet —
    // the onAdd handler fires retroactively for entries present at
    // attach time as well as future additions.
    this.itemRenderer.attachRoom(room);
    // Remote-player renderer wires its own players onAdd/onRemove. Must
    // run AFTER room.sessionId is set (it is by the time joinOrCreate
    // resolves in main.ts) so the local-player skip works.
    this.remotePlayers.attachRoom(room);
    // HUD wires its onRemove listener for the scoreboard row cleanup.
    // mode flows through so the spectator chip can detect the team-parity
    // odd-one-out condition.
    this.hud.attachRoom(room, this.mode);
    // Radar just stores the room ref — it reads the state map each
    // frame from update(), no listeners needed.
    this.radar.attachRoom(room);

    // Per-round arena resize listener. The server broadcasts new
    // dimensions on every startRound() (see server/src/rooms/GameRoom.ts).
    // Colyseus's listen('field', cb) fires whenever the schema's `radius`
    // field changes — including the first time it arrives, which serves
    // as our "first round dimensions delivered" signal.
    //
    // The local `currentArenaRadius` guard avoids rebuilding when the
    // value hasn't actually changed (e.g. duplicate patches, or two
    // consecutive rounds at the same player count).
    const arenaSchema = room.state.arena as unknown as {
      listen: (field: string, cb: (val: number) => void) => void;
    };
    arenaSchema.listen('radius', (newRadius: number) => {
      if (newRadius <= 0) return; // ignore the schema default
      if (Math.abs(newRadius - this.currentArenaRadius) < 1e-3) return;
      this.currentArenaRadius = newRadius;
      // Read homeRadius / fallRadius alongside — they were written in the
      // same startRound() tick on the server, so they're already on state.
      const a = room.state.arena;
      this.handleArenaResize(newRadius, a.homeRadius, a.fallRadius);
    });

    // Catch the case where the server already wrote dimensions BEFORE we
    // attached the listener — common because startRound() fires as soon
    // as minPlayersToStart=1 is met, and we usually attach after that.
    // Colyseus listen() only fires on future changes, not the current
    // value, so we have to check the initial snapshot ourselves.
    //
    // The state may not have arrived yet — onStateChange.once gives us
    // the first patch and we re-check then. If radius already arrived
    // (synchronous in some Colyseus versions), the immediate check below
    // catches it.
    const tryInitialResize = () => {
      const a = room.state.arena;
      const r = a?.radius ?? 0;
      if (r > 0 && Math.abs(r - this.currentArenaRadius) >= 1e-3) {
        this.currentArenaRadius = r;
        this.handleArenaResize(r, a.homeRadius, a.fallRadius);
      }
    };
    tryInitialResize();
    room.onStateChange.once(() => tryInitialResize());
  }

  /** Apply a per-round arena resize to every visual subsystem. Called from
   *  the radius listener above. Each subsystem owns its own rescale logic;
   *  this method just fans out. */
  private handleArenaResize(
    arenaRadius: number,
    homeRadius: number,
    fallRadius: number,
  ): void {
    this.arenaScene.rebuild(arenaRadius, homeRadius);
    this.orbitCamera.rescale(arenaRadius);
    this.radar.rescale(fallRadius);
    this.arenaDebug.rescale(arenaRadius, homeRadius);
    console.log(
      `[Game] Arena resized: R=${arenaRadius.toFixed(2)}, homeR=${homeRadius.toFixed(2)}, fallR=${fallRadius.toFixed(2)}`,
    );
  }

  private loop = (): void => {
    requestAnimationFrame(this.loop);
    const dt = this.clock.getDelta();
    // elapsedTime keeps counting after getDelta(). Used as an absolute
    // timestamp by the trail.
    const elapsed = this.clock.elapsedTime;
    this.update(dt, elapsed);
    this.render();
  };

  private update(dt: number, elapsed: number): void {
    // 1) Sample raw keyboard input (W/S on y-axis, A/D on x-axis).
    const input = getInputVector();

    // 1a) Mass source: server is authoritative (baseMass + sum of carried
    //     item masses, updated in GameRoom.recomputePlayerMasses each tick).
    //     The debug digit-key override stays as an escape hatch for tuning
    //     — if the user has nudged debugMass away from playerBaseMass via
    //     the 1–9 keys, honor that. Press 0 to release back to server mass.
    //     Same room read also grabs our respawn state and server position
    //     — cheap to fold into one lookup.
    let serverMass: number = gameConfig.playerBaseMass;
    let myRespawnTicks = 0;
    let myServerX = 0;
    let myServerZ = 0;
    let myIsSpectator = false;
    if (this.room?.state?.players) {
      const me = this.room.state.players.get(this.room.sessionId);
      if (me) {
        serverMass = me.totalMass ?? gameConfig.playerBaseMass;
        myRespawnTicks = me.respawnTicks ?? 0;
        myServerX = me.x ?? 0;
        myServerZ = me.z ?? 0;
        myIsSpectator = me.isSpectator ?? false;
        // Local-color sync: rebuild pawn + trail when the server's color
        // differs from what we built with. Normally fires exactly once,
        // a few frames after attachRoom when the schema's player.color
        // arrives. Self-corrects in the future if the slot ever rotates.
        if (me.color && me.color !== this.currentLocalColor) {
          this.rebuildLocalPawn(me.color);
        }
      }
    }
    const debugOverride = debugFlags.debugMass !== gameConfig.playerBaseMass;
    this.playerState.mass = debugOverride ? debugFlags.debugMass : serverMass;

    // 1b) Respawn state. While `isRespawning`, the server owns our position
    //     (frozen at fall spot, teleported home when the countdown ends).
    //     We mirror that into the local sim so when the pawn reappears it's
    //     at the server's coords with zero velocity — no local prediction
    //     divergence to reconcile. `justRespawned` fires on the single frame
    //     the teleport lands, so we can clear the trail exactly once.
    const isRespawning = myRespawnTicks > 0;
    const justFell = !this.wasRespawning && isRespawning;
    const justRespawned = this.wasRespawning && !isRespawning;
    this.wasRespawning = isRespawning;
    // Spectator transitions follow the same edge-detection pattern as
    // respawn. `justPromoted` is the single frame where the round-start
    // sweep flips us from spectator → active; we use it to clear the
    // trail (so the spawn-point doesn't streak from arena center) and
    // reseed the local sim from the server's home-spawn coordinates.
    const justPromoted = this.wasSpectator && !myIsSpectator;
    this.wasSpectator = myIsSpectator;
    // While spectator OR on the promotion frame, slave local sim state
    // to the server (which holds the player at (0,0) until promotion,
    // then teleports to home). Same shape as the respawn block — keeps
    // local prediction from drifting against the authoritative pose.
    if (myIsSpectator || justPromoted) {
      this.playerState.position.x = myServerX;
      this.playerState.position.y = myServerZ;
      this.playerState.velocity.x = 0;
      this.playerState.velocity.y = 0;
    }
    if (isRespawning || justRespawned) {
      this.playerState.position.x = myServerX;
      this.playerState.position.y = myServerZ;
      this.playerState.velocity.x = 0;
      this.playerState.velocity.y = 0;
    }
    if (justFell) {
      // Shatter VFX at the last on-arena position. Use the local
      // playerState (which we just synced to server coords above) so
      // the fragments spawn where the pawn was visibly standing the
      // frame before the fall, not at the server's clamped value. Read
      // player color from the server state — falls back to the default
      // team color if state isn't fully populated yet.
      let myColor: string = gameConfig.teamColors[0];
      if (this.room?.state?.players) {
        const me = this.room.state.players.get(this.room.sessionId);
        if (me && me.color) myColor = me.color;
      }
      this.pawnVfx.spawn(myServerX, myServerZ, myColor);
    }
    if (justRespawned || justPromoted) {
      // Drop the fall-spot samples so the first post-respawn trail.update
      // doesn't stitch a ribbon across the arena. Same logic for the
      // spectator → active transition: we teleport from (0,0) to home
      // and don't want a streak between them.
      this.trail.clear();
    }
    // Mesh visibility follows respawn AND spectator state every frame.
    // Spectators are invisible from the 3D scene — they're parked at (0,0)
    // server-side, but seeing a static pawn in the arena center would be
    // confusing. Trail mesh tracks the same flag so it doesn't render
    // a stale ribbon from a previous round.
    const localPawnVisible = !isRespawning && !myIsSpectator;
    this.playerMesh.group.visible = localPawnVisible;
    this.trail.mesh.visible = localPawnVisible;

    // 2) Pick the rotation angle to apply to input before integration.
    //    - Camera-relative (default): rotate by -cameraYaw so W always goes
    //      toward camera forward. See PlayerMovement's header for the math.
    //    - World-relative (M key): pass 0 → rotation is identity → W goes
    //      world-north regardless of camera.
    const cameraForwardAngleRad = debugFlags.cameraRelativeMovement
      ? -this.orbitCamera.getYawRad()
      : 0;

    // 2a) Sample server-authoritative arena state once at the top of the
    //     frame. Used by (a) the movement sim (slopeVec), (b) the visual
    //     tilt pipeline further down, and (c) the debug overlay. Reading
    //     all fields through `?? 0` keeps us safe against the "schema
    //     exists but fields are still default" window — see Colyseus
    //     default-value non-sync memory.
    let tiltAngleRad = 0;
    let tiltDirX = 0;
    let tiltDirY = 0;
    let totalTorqueX = 0;
    let totalTorqueY = 0;
    if (this.room?.state?.arena) {
      const a = this.room.state.arena;
      tiltAngleRad = a.tiltAngleRad ?? 0;
      tiltDirX = a.tiltDirX ?? 0;
      tiltDirY = a.tiltDirY ?? 0;
      totalTorqueX = a.totalTorqueX ?? 0;
      totalTorqueY = a.totalTorqueY ?? 0;
    }
    // slopeVec = downhill unit direction × sin(tilt). Dimensionless magnitude
    // in [0, sin(maxTiltAngleRad)]. Phase 2 multiplies this by mass × slopeGravity
    // to get the downhill force on the player; Phase 1 just plumbs it through.
    const slopeMag = Math.sin(tiltAngleRad);
    const slopeVec = { x: tiltDirX * slopeMag, y: tiltDirY * slopeMag };
    const torqueMag = Math.hypot(totalTorqueX, totalTorqueY);

    // 3) Step the simulation. Pure function — writes to playerState in place.
    //    Skipped while respawning OR spectating: local position is pinned to
    //    the server's authoritative value (fall spot → home on teleport;
    //    arena center while spectator → home on promotion). Integrating with
    //    any input would just re-introduce drift against the server.
    if (!isRespawning && !myIsSpectator) {
      updatePlayerMovement(
        this.playerState,
        { move: input, cameraForwardAngleRad, slopeVec },
        dt,
        gameConfig,
      );
    }

    // 4) Sync render transform from sim state.
    //    Sim Vec2: .x = world X, .y = world Z.
    const p = this.playerState.position;
    const g = this.playerMesh.group;
    g.position.x = p.x;
    g.position.z = p.y;
    const f = this.playerState.facing;
    if (f.x !== 0 || f.y !== 0) {
      // atan2(x, z) because THREE's "forward" for rotation.y=0 points
      // toward -Z, and we want the pawn to look along (f.x, f.y).
      g.rotation.y = Math.atan2(f.x, f.y);
    }

    // 4a) Roll the tire. For a wheel of radius r rolling without slipping,
    //     angular speed = linear speed / r. Because the tire is wrapped in
    //     `tireAxle` (which rotates its local Z to world-horizontal), we
    //     spin the tire around its own local Z for clean rolling. Facing
    //     is kept aligned with velocity by PlayerMovement, so using
    //     |velocity| is equivalent to projecting onto facing.
    const vx = this.playerState.velocity.x;
    const vy = this.playerState.velocity.y;
    const speed = Math.hypot(vx, vy);
    // Rolling animation. The per-pawn-impl `roll()` picks the right
    // rotation axis internally; Game.ts stays impl-agnostic so both
    // classic and dual pawns share this codepath.
    this.playerMesh.roll(-(speed * dt) / gameConfig.playerRadius);

    // 5) Trail + camera follow.
    //    Trail skipped during respawn: position is pinned, so trail.update
    //    would either do nothing (movement threshold) or, on the teleport
    //    frame, push a sample at home right next to the old fall-spot
    //    samples and draw a connecting ribbon. `justRespawned` already
    //    cleared the buffer; let the next "alive" frame seed it fresh.
    //    Camera always follows — when position snaps home on teleport,
    //    camera snaps with it (OrbitCamera reads playerPos directly, no
    //    damping on that input).
    if (!isRespawning && !myIsSpectator) {
      // Trail clamps samples to the arena edge — pass the live per-round
      // radius from network state with the N=2 base as fallback for the
      // pre-first-round window.
      const arenaRadiusForTrail =
        this.room?.state?.arena?.radius || gameConfig.arenaRadiusBase;
      this.trail.update(p, elapsed, arenaRadiusForTrail);
    }
    // Camera follow target: while spectating, lock the orbit camera on
    // arena center so the user can rotate / zoom and watch the round
    // unfold without a ghost-pawn following them. Active players get
    // chase-to-pawn as before. Minimum-impl: same orbit code path,
    // only the focal point changes.
    const cameraTarget = myIsSpectator ? CAMERA_TARGET_CENTER : p;
    this.orbitCamera.update(cameraTarget, dt);

    // 5b) Debug vectors (gated on debugFlags internally).
    this.vectorsDebug.update(
      p,
      this.playerState.facing,
      this.playerState.velocity,
      slopeVec,
    );

    // Colyseus populates `room.state` asynchronously. Nested schema
    // objects exist immediately, but individual fields only become numbers
    // AFTER the server has actually written to them — Colyseus doesn't
    // sync untouched default values in the initial snapshot. Read fields
    // through a `?? 0` fallback so undefined reads as zero rather than
    // poisoning downstream math with NaN.
    //
    // stateInfo: human-readable diagnostic surfaced in the debug HUD.
    let stateInfo = 'ready';
    let stateReady = false;
    if (!this.room) stateInfo = 'no-room';
    else if (!this.room.state) stateInfo = 'no-state';
    else if (!this.room.state.arena) stateInfo = 'no-arena';
    else if (!this.room.state.players) stateInfo = 'no-players';
    else stateReady = true;

    if (stateReady) {
      this.arenaDebug.update(this.room!.state.arena, this.room!.state.players);
    }

    // Sync item mesh positions from server state. No-op if no room yet.
    // Meshes themselves are created/destroyed via onAdd/onRemove wired in
    // attachRoom — this call is just per-frame position tracking.
    this.itemRenderer.update();

    // Sync remote-player pawn meshes + trails from state.players. Trail
    // edge-clamp uses the same per-round arena radius as the local trail —
    // pulled from arena schema with the N=2 base as fallback for the
    // pre-first-snapshot window.
    const arenaRadiusForRemotes =
      this.room?.state?.arena?.radius || gameConfig.arenaRadiusBase;
    this.remotePlayers.update(elapsed, dt, arenaRadiusForRemotes);

    // Advance the pawn shatter particles. No-op when no particles are
    // active; cheap under all conditions since active count is ≤ 8 for
    // the duration of a fall.
    this.pawnVfx.update(dt);

    // HUD: phase text, scoreboard, carry indicator. Pure state reader,
    // writes DOM text only. Safe even before the Colyseus room attaches
    // (self-guarded inside).
    this.hud.update();

    // Radar: 2D minimap redraw. Also a pure state reader, writes only
    // to the radar canvas. Self-guarded on room attachment.
    this.radar.update();

    // 5c) Network send. Day 3 stopgap: push local position to server at the
    //     server tick rate. Day 4 will replace this with input + reconcile.
    //     Safe to send as soon as the room exists — only READING state needs
    //     the sync guard above. Muted during respawn: the server also
    //     ignores inbound pos while respawnTicks > 0, but skipping on the
    //     client saves bandwidth and keeps the intent obvious.
    this.posSendAccum += dt;
    if (
      this.room &&
      !isRespawning &&
      !myIsSpectator &&
      this.posSendAccum >= this.posSendIntervalSec
    ) {
      this.posSendAccum = 0;
      this.room.send('pos', { x: p.x, z: p.y });
    }

    // 5d) Apply server-authoritative arena tilt.
    //     The server broadcasts the tilt vector in arena-plane coords
    //     (tiltDirX/Y is the unit downhill direction, tiltAngleRad its
    //     magnitude). We rotate arenaGroup around an axis perpendicular
    //     to that direction so the downhill side drops.
    //
    //     Axis derivation: for a downhill unit vector d = (dx, dz) on the
    //     XZ plane, we need the point at r × d to move in -Y under rotation.
    //     k × p has Y component = (kz·px − kx·pz); setting k = (dz, 0, -dx)
    //     gives -(dx²+dz²) = -1 which is exactly what we want. (The opposite
    //     sign was my earlier bug — it made the heavy side rise.)
    //     Smooth toward target each frame so tick granularity is hidden.
    //     Arena vars (tiltAngleRad, tiltDirX, tiltDirY) were sampled at top of frame.
    const targetTiltX = tiltDirX * tiltAngleRad;
    const targetTiltZ = tiltDirY * tiltAngleRad;
    // Frame-rate independent lerp: approach ~63% of the gap each 100ms.
    const tiltLerpAlpha = 1 - Math.exp(-dt / 0.1);
    this.visualTiltX += (targetTiltX - this.visualTiltX) * tiltLerpAlpha;
    this.visualTiltZ += (targetTiltZ - this.visualTiltZ) * tiltLerpAlpha;
    const mag = Math.hypot(this.visualTiltX, this.visualTiltZ);
    if (mag > 1e-6) {
      const invMag = 1 / mag;
      const axisX = this.visualTiltZ * invMag;
      const axisZ = -this.visualTiltX * invMag;
      this.arenaGroup.quaternion.setFromAxisAngle(
        new THREE.Vector3(axisX, 0, axisZ),
        mag,
      );
    } else {
      this.arenaGroup.quaternion.identity();
    }

    // 6) Debug overlay. The values compute every frame for FPS continuity;
    //    the DOM write is gated inside updateDebugOverlay. `speed` was
    //    already computed above for the tire rolling animation — reuse it.
    // Read the server's mirror of our own player position. If the `pos`
    // messages are flowing, this tracks our local pos with ~50ms lag. If
    // it stays at (0, 0), pos messages aren't arriving or the server isn't
    // handling them.
    let serverPos = 'n/a';
    let serverPlayers = 0;
    let mySid = '';
    if (stateReady) {
      const me = this.room!.state.players.get(this.room!.sessionId);
      if (me) serverPos = `(${(me.x ?? 0).toFixed(2)}, ${(me.z ?? 0).toFixed(2)})`;
      // Diagnostic: is the players map actually populated, and does MY
      // sessionId match any key in it? If size > 0 but `me` is undefined,
      // sessionId doesn't match — meaning client and server are probably
      // on different room instances (stale server code, HMR glitch, etc).
      serverPlayers = this.room!.state.players.size ?? 0;
      mySid = this.room!.sessionId.slice(0, 4);
    }

    // Force magnitudes the sim is actually acting on this frame. |F_input|
    // is 0 when no WASD is held, otherwise playerInputForce — blunted by
    // slideInputInfluence while sliding, which shows why uphill struggles
    // feel so weak once you lose grip.
    const inputActive = Math.hypot(input.x, input.y) > 1e-4;
    const fInputMag = inputActive
      ? gameConfig.playerInputForce *
        (this.playerState.isSliding ? gameConfig.slideInputInfluence : 1)
      : 0;
    const fDownMag = this.playerState.mass * gameConfig.slopeGravity * slopeMag;

    // Carried-items diagnostics: count + summed mass of items whose
    // carrierId matches our sessionId. O(items), items ≤ 30 → cheap.
    let carriedCount = 0;
    let carriedMass = 0;
    let score = 0;
    if (stateReady) {
      const mySid = this.room!.sessionId;
      this.room!.state.items.forEach((it) => {
        if (it.carrierId === mySid && it.state === 'carried') {
          carriedCount++;
          carriedMass += it.mass ?? 0;
        }
      });
      const me = this.room!.state.players.get(mySid);
      if (me) score = me.score ?? 0;
    }

    // Round phase diagnostics. `phaseEndsAt` is epoch ms (0 = untimed).
    // Formatted as MM:SS during playing, Ns for short phases, '-' when
    // untimed. Winner id is abbreviated so it fits in the overlay.
    let phase = 'n/a';
    let phaseRemaining = '-';
    let winner = '';
    if (stateReady) {
      phase = this.room!.state.phase ?? 'n/a';
      const endsAt = this.room!.state.phaseEndsAt ?? 0;
      if (endsAt > 0) {
        const remainMs = Math.max(0, endsAt - Date.now());
        if (phase === 'playing') {
          const totalSec = Math.ceil(remainMs / 1000);
          const mm = Math.floor(totalSec / 60);
          const ss = totalSec % 60;
          phaseRemaining = `${mm}:${ss.toString().padStart(2, '0')}`;
        } else {
          phaseRemaining = `${(remainMs / 1000).toFixed(1)}s`;
        }
      }
      winner = (this.room!.state.winnerId ?? '').slice(0, 4);
    }

    // Per-round arena dimensions sourced from network state. Falls back to
    // the N=2 base while the first snapshot is still pending.
    let arenaR: number = gameConfig.arenaRadiusBase;
    let homeR: number = gameConfig.arenaRadiusBase * gameConfig.homeRadiusFraction;
    let fallR: number = gameConfig.arenaRadiusBase + gameConfig.fallGraceMargin;
    let tiltSat: number = gameConfig.tiltSaturationK * gameConfig.arenaRadiusBase;
    if (this.room?.state?.arena) {
      const a = this.room.state.arena;
      if ((a.radius ?? 0) > 0) arenaR = a.radius;
      if ((a.homeRadius ?? 0) > 0) homeR = a.homeRadius;
      if ((a.fallRadius ?? 0) > 0) fallR = a.fallRadius;
      if ((a.tiltSaturationTorque ?? 0) > 0) tiltSat = a.tiltSaturationTorque;
    }

    updateDebugOverlay({
      input: `(${input.x.toFixed(2)}, ${input.y.toFixed(2)})`,
      pos: `(${p.x.toFixed(2)}, ${p.y.toFixed(2)})`,
      arenaR: arenaR.toFixed(2),
      homeR: homeR.toFixed(2),
      fallR: fallR.toFixed(2),
      tiltSat: tiltSat.toFixed(2),
      arenaMode: `${gameConfig.arenaRadiusMode} (N=${serverPlayers})`,
      serverPos,
      stateInfo,
      'server.players': `${serverPlayers} (me=${mySid})`,
      speed,
      'yaw (deg)': (this.orbitCamera.getYawRad() * 180) / Math.PI,
      move: debugFlags.cameraRelativeMovement ? 'camera-rel (M)' : 'world-rel (M)',
      'tilt (deg)': ((tiltAngleRad * 180) / Math.PI).toFixed(1),
      tiltDir: `(${tiltDirX.toFixed(2)}, ${tiltDirY.toFixed(2)})`,
      slopeMag: slopeMag.toFixed(3),
      '|torque|': torqueMag.toFixed(2),
      sliding: this.playerState.isSliding ? 'YES' : 'no',
      mass: this.playerState.mass.toFixed(1),
      carried: `${carriedCount} (${carriedMass.toFixed(1)}kg)`,
      score: score.toFixed(1),
      respawn: isRespawning ? `RESPAWNING (${myRespawnTicks})` : 'alive',
      phase: `${phase} ${phaseRemaining}`,
      winner: winner || '-',
      '|F_input|': fInputMag.toFixed(2),
      '|F_down|': fDownMag.toFixed(2),
    });
  }

  private render(): void {
    this.renderer.render(this.scene, this.orbitCamera.camera);
  }

  /** Swap the local pawn + trail to a new team color. Constructor uses
   *  a placeholder (teamColors[0]) because the server-assigned color
   *  isn't on the schema yet; this method runs once the real value
   *  arrives. Disposal mirrors RemotePlayerRenderer.disposeHandle —
   *  recursive geometry/material dispose on the pawn group, plus the
   *  trail's geometry/material. */
  private rebuildLocalPawn(color: string): void {
    // Tear down the old pawn + trail.
    this.arenaGroup.remove(this.playerMesh.group);
    this.playerMesh.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry?.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[];
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      }
    });
    this.arenaGroup.remove(this.trail.mesh);
    this.trail.mesh.geometry.dispose();
    (this.trail.mesh.material as THREE.Material).dispose();

    // Build replacements with the authoritative color.
    this.playerMesh = createPlayerMesh(color);
    this.arenaGroup.add(this.playerMesh.group);
    this.trail = new Trail(color, this.playerMesh.tireTubeR);
    this.arenaGroup.add(this.trail.mesh);
    this.currentLocalColor = color;
  }
}
