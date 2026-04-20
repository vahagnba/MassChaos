import { Room, Client } from 'colyseus';
import { Schema, defineTypes, MapSchema } from '@colyseus/schema';
import { gameConfig } from 'shared/config';

class PlayerSchema extends Schema {
  id: string = '';
  x: number = 0;
  z: number = 0;
  color: string = '#ffffff';
  score: number = 0;
}
defineTypes(PlayerSchema, {
  id: 'string',
  x: 'float32',
  z: 'float32',
  color: 'string',
  score: 'float32',
});

class ArenaSchema extends Schema {
  tiltDirX: number = 0;
  tiltDirY: number = 0;
  tiltAngleRad: number = 0;
}
defineTypes(ArenaSchema, {
  tiltDirX: 'float32',
  tiltDirY: 'float32',
  tiltAngleRad: 'float32',
});

class GameState extends Schema {
  players = new MapSchema<PlayerSchema>();
  arena = new ArenaSchema();
  phase: string = 'waiting';
}
defineTypes(GameState, {
  players: { map: PlayerSchema },
  arena: ArenaSchema,
  phase: 'string',
});

export class GameRoom extends Room<GameState> {
  private playerCount = 0;

  onCreate() {
    this.setState(new GameState());
    this.setSimulationInterval((dt) => this.update(dt), 1000 / gameConfig.serverTickRate);
    console.log('[GameRoom] Room created');
  }

  onJoin(client: Client) {
    const colorIndex = this.playerCount % gameConfig.teamColors.length;
    const player = new PlayerSchema();
    player.id = client.sessionId;
    player.color = gameConfig.teamColors[colorIndex];
    this.state.players.set(client.sessionId, player);
    this.playerCount++;
    console.log(`[GameRoom] Player joined: ${client.sessionId} (${this.playerCount} total)`);
  }

  onLeave(client: Client) {
    this.state.players.delete(client.sessionId);
    this.playerCount--;
    console.log(`[GameRoom] Player left: ${client.sessionId} (${this.playerCount} total)`);
  }

  onMessage(client: Client, type: string, message: unknown) {
    // Input handling will be added in Day 2+
  }

  private update(dt: number) {
    // Simulation tick — will be implemented in Day 3
  }
}
