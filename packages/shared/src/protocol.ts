import type { CraftRecipeId } from './recipes.js';
import type {
  BlockKind,
  PingKind,
  PlayerInput,
  ResourceId,
  StationKind,
  WorldState,
} from './types.js';

export type ClientMessage =
  | { type: 'create_room'; playerName: string; seed?: string }
  | { type: 'join_room'; code: string; playerName: string }
  | { type: 'input'; input: PlayerInput }
  | { type: 'interact' }
  | { type: 'jump_glide' }
  | {
      type: 'build_link';
      kind: 'bridge' | 'zipline';
      fromPlatformId: string;
      toPlatformId: string;
      useSteelCable?: boolean;
    }
  | { type: 'place_block'; kind: BlockKind; x: number; y: number; z: number }
  | { type: 'break_block'; blockId: string }
  | { type: 'build_launch_perch'; platformId: string }
  | { type: 'build_station'; padId: string; stationKind: Exclude<StationKind, 'stash_chest'> }
  | { type: 'craft'; recipeId: CraftRecipeId }
  | { type: 'consume'; resourceId: ResourceId }
  | { type: 'stash_transfer'; resourceId: ResourceId; direction: 'deposit' | 'withdraw'; amount: number }
  | { type: 'melee_shove' }
  | { type: 'throw_decoy' }
  | { type: 'send_ping'; kind: PingKind }
  | { type: 'ping_rtt'; ts: number };

export type ServerMessage =
  | {
      type: 'room_joined';
      code: string;
      playerId: string;
      world: WorldState;
      lanUrls: string[];
    }
  | {
      type: 'snapshot';
      world: WorldState;
    }
  | {
      type: 'error';
      message: string;
    }
  | {
      type: 'pong_rtt';
      ts: number;
    };
