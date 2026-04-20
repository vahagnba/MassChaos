export interface Vec2 {
  x: number;
  y: number;
}

export interface ArenaState {
  radius: number;
  homeRadius: number;
  zoneCount: number;
  maxTiltAngleRad: number;
  tiltDirection: Vec2;
  tiltAngleRad: number;
  angularVelocity: number;
  totalTorque: Vec2;
}

export interface PlayerState {
  id: string;
  teamId: string | null;
  position: Vec2;
  velocity: Vec2;
  facing: Vec2;
  baseMass: number;
  carriedItemIds: string[];
  totalMass: number;
  radius: number;
  color: string;
  isSliding: boolean;
  isRespawning: boolean;
  score: number;
}

export interface ItemState {
  id: string;
  position: Vec2;
  mass: number;
  radius: number;
  zoneIndex: number;
  state: 'idle' | 'carried' | 'delivered' | 'falling';
  carrierPlayerId: string | null;
  spawnPosition: Vec2;
}

export type GameMode = '1v1' | '2v2' | '3v3' | 'ffa';

export interface RoundState {
  phase: 'waiting' | 'countdown' | 'playing' | 'ended';
  timeRemainingMs: number;
  mode: GameMode;
}
