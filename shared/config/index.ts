export const gameConfig = {
  // Arena
  arenaRadius: 12,
  homeRadius: 2.5,
  maxTiltAngleRad: 0.45,
  tiltResponse: 2.0,
  tiltDamping: 0.85,

  // Items
  itemMasses: [1, 2, 3, 4, 5],
  pickupRange: 1.2,

  // Player
  playerBaseMass: 1.5,
  playerRadius: 0.35,
  baseMoveAccel: 25,
  baseMoveSpeed: 6,
  uphillPenalty: 0.5,
  downhillAssist: 1.3,
  gripThreshold: 0.4,
  slideAccel: 8,
  slideDamping: 0.92,
  carryMassPenaltyFactor: 0.08,
  fallRadius: 13,

  // Camera
  cameraDistance: 22,
  cameraAngle: 60,
  cameraOrbitSensitivity: 0.3,
  cameraZoomSensitivity: 0.5,
  cameraMinDistance: 5,
  cameraMaxDistance: 20,
  cameraDamping: 0.1,

  // Multiplayer / modes
  supportedModes: ['1v1', '2v2', '3v3', 'ffa'] as const,
  maxPlayersPerRoom: 6,
  teamColors: ['#00ffff', '#ff00ff', '#00ff66', '#ffaa00', '#ff3366', '#66aaff'],

  // Scoring
  scorePerKgDelivered: 1,

  // Round
  roundDurationMs: 120_000,
  respawnDelayMs: 2000,
  countdownMs: 3000,

  // Debug / visuals
  debugDefault: false,
  trailLength: 8,
  trailFadeTime: 0.5,

  // Network
  serverTickRate: 20,
  serverPort: 2567,
} as const;

export type GameConfig = typeof gameConfig;
