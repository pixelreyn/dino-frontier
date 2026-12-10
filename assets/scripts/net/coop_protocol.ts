import { ByteReader, ByteWriter } from '@engine/network/byte_buffer';
import { VehicleSnapshot3D } from '@engine/physics/vehicle_types_3d';
import { CreatureSnapshot, type DinoBehaviorState } from '../dino_snapshot';

export const COOP_PROTOCOL_VERSION: number = 1;
export const COOP_DEFAULT_PORT: number = 7777;

// Packet type IDs (little-endian u8 header)
export const MSG_HELLO: number = 1;
export const MSG_WELCOME: number = 2;
export const MSG_PLAYER_STATE: number = 3;
export const MSG_VEHICLE_STATE: number = 4;
export const MSG_SEAT_REQUEST: number = 5;
export const MSG_SEAT_UPDATE: number = 6;
export const MSG_DINO_BATCH: number = 7;
export const MSG_RANCH_DINO_BATCH: number = 8;
export const MSG_COMBAT_ACTION: number = 9;
export const MSG_RANCH_SYNC: number = 10;
export const MSG_SCENE_TRANSITION: number = 11;
export const MSG_PING: number = 12;
export const MSG_PONG: number = 13;

// Seat roles
export const SEAT_NONE: number = 0;
export const SEAT_DRIVER: number = 1;
export const SEAT_PASSENGER: number = 2;

// Combat / Gadget RPC action kinds
export const COMBAT_ACT_MELEE_HIT: number = 1;
export const COMBAT_ACT_BOLA_THROW: number = 2;
export const COMBAT_ACT_LURE_THROW: number = 3;
export const COMBAT_ACT_TRAP_DEPLOY: number = 4;
export const COMBAT_ACT_LOAD_DINO: number = 5;
export const COMBAT_ACT_UNLOAD_CARGO: number = 6;

const BEHAVIOR_STATES: readonly DinoBehaviorState[] = [
    'idle',
    'graze',
    'patrol',
    'stampede',
    'warn',
    'charge_windup',
    'charge',
    'flank',
    'pounce_windup',
    'pounce',
    'bite_windup',
    'bite',
    'claw_windup',
    'claw_swipe',
    'jump_windup',
    'jump_attack',
    'recover',
    'fainted',
];

const RANCH_ACTIVITIES: readonly string[] = ['wander', 'graze', 'drink', 'enrich', 'rest'];
const ATTACK_KINDS: readonly string[] = ['none', 'light1', 'light2', 'light3', 'heavy'];
const THROW_KINDS: readonly string[] = ['none', 'bola', 'lure', 'trap'];
const HIT_WEIGHTS: readonly string[] = ['none', 'light', 'heavy'];

export function encodeEnumIndex(list: readonly string[], value: string): number {
    for (let i: number = 0; i < list.length; i++) {
        if (list[i] === value) return i;
    }
    return 0;
}

export function decodeEnumValue(list: readonly string[], code: number): string {
    if (code >= 0 && code < list.length) return list[code]!;
    return list[0]!;
}

export class PlayerNetSnapshot {
    public peerId: number = 0;
    public posX: number = 0.0;
    public posY: number = 0.0;
    public posZ: number = 0.0;
    public velX: number = 0.0;
    public velY: number = 0.0;
    public velZ: number = 0.0;
    public yaw: number = 0.0;
    public aimYaw: number = 0.0;
    public aimPitch: number = 0.0;
    public seatRole: number = SEAT_NONE;
    public grounded: boolean = true;
    public dodging: boolean = false;
    public photoMode: boolean = false;
    public attackKind: string = 'none';
    public throwKind: string = 'none';
    public hitWeight: string = 'none';
    public avatarVariant: string = 'f';

    public copy(other: PlayerNetSnapshot): this {
        this.peerId = other.peerId;
        this.posX = other.posX;
        this.posY = other.posY;
        this.posZ = other.posZ;
        this.velX = other.velX;
        this.velY = other.velY;
        this.velZ = other.velZ;
        this.yaw = other.yaw;
        this.aimYaw = other.aimYaw;
        this.aimPitch = other.aimPitch;
        this.seatRole = other.seatRole;
        this.grounded = other.grounded;
        this.dodging = other.dodging;
        this.photoMode = other.photoMode;
        this.attackKind = other.attackKind;
        this.throwKind = other.throwKind;
        this.hitWeight = other.hitWeight;
        this.avatarVariant = other.avatarVariant;
        return this;
    }
}

export class RanchDinoNetPose {
    public netId: number = 0;
    public posX: number = 0.0;
    public posY: number = 0.0;
    public posZ: number = 0.0;
    public yaw: number = 0.0;
    public speed: number = 0.0;
    public activity: string = 'wander';
    public happiness: number = 80;

    constructor(
        netId: number = 0,
        posX: number = 0.0,
        posY: number = 0.0,
        posZ: number = 0.0,
        yaw: number = 0.0,
        speed: number = 0.0,
        activity: string = 'wander',
        happiness: number = 80,
    ) {
        this.netId = netId;
        this.posX = posX;
        this.posY = posY;
        this.posZ = posZ;
        this.yaw = yaw;
        this.speed = speed;
        this.activity = activity;
        this.happiness = happiness;
    }
}

export class CombatActionMsg {
    public kind: number = COMBAT_ACT_MELEE_HIT;
    public actorPeerId: number = 0;
    public targetNetId: number = 0;
    public posX: number = 0.0;
    public posY: number = 0.0;
    public posZ: number = 0.0;
    public dirX: number = 0.0;
    public dirY: number = 0.0;
    public dirZ: number = 1.0;
    public amount: number = 0.0;
    public flags: number = 0;
}

export class VehicleExtraNetState {
    public loadedSpecies: string = '';
    public wakeProgress: number = 0.0;
    public haulMode: string = 'lively';
}

// ============================================================================
// Binary Writers & Readers (using Gate Engine ByteWriter / ByteReader)
// ============================================================================

export function writeHelloPacket(w: ByteWriter, playerName: string, avatarVariant: string): Uint8Array {
    w.reset();
    w.writeU8(MSG_HELLO);
    w.writeU16(COOP_PROTOCOL_VERSION);
    w.writeString(playerName);
    w.writeString(avatarVariant);
    return w.toUint8Array();
}

export function writeWelcomePacket(
    w: ByteWriter,
    assignedPeerId: number,
    scenePath: string,
    driverPeerId: number,
    passengerPeerId: number,
    hostName: string,
    hostAvatar: string,
): Uint8Array {
    w.reset();
    w.writeU8(MSG_WELCOME);
    w.writeU16(COOP_PROTOCOL_VERSION);
    w.writeI32(assignedPeerId);
    w.writeString(scenePath);
    w.writeI32(driverPeerId);
    w.writeI32(passengerPeerId);
    w.writeString(hostName);
    w.writeString(hostAvatar);
    return w.toUint8Array();
}

export function writePlayerStatePacket(w: ByteWriter, snap: PlayerNetSnapshot): Uint8Array {
    w.reset();
    w.writeU8(MSG_PLAYER_STATE);
    w.writeI32(snap.peerId);
    w.writeF32(snap.posX);
    w.writeF32(snap.posY);
    w.writeF32(snap.posZ);
    w.writeF32(snap.velX);
    w.writeF32(snap.velY);
    w.writeF32(snap.velZ);
    w.writeF32(snap.yaw);
    w.writeF32(snap.aimYaw);
    w.writeF32(snap.aimPitch);
    w.writeU8(snap.seatRole);
    const flags: number = (snap.grounded ? 1 : 0) | (snap.dodging ? 2 : 0) | (snap.photoMode ? 4 : 0) | (snap.avatarVariant === 'f' ? 8 : 0);
    w.writeU8(flags);
    w.writeU8(encodeEnumIndex(ATTACK_KINDS, snap.attackKind));
    w.writeU8(encodeEnumIndex(THROW_KINDS, snap.throwKind));
    w.writeU8(encodeEnumIndex(HIT_WEIGHTS, snap.hitWeight));
    return w.toUint8Array();
}

export function readPlayerStatePacket(r: ByteReader, out: PlayerNetSnapshot): PlayerNetSnapshot {
    out.peerId = r.readI32();
    out.posX = r.readF32();
    out.posY = r.readF32();
    out.posZ = r.readF32();
    out.velX = r.readF32();
    out.velY = r.readF32();
    out.velZ = r.readF32();
    out.yaw = r.readF32();
    out.aimYaw = r.readF32();
    out.aimPitch = r.readF32();
    out.seatRole = r.readU8();
    const flags: number = r.readU8();
    out.grounded = (flags & 1) !== 0;
    out.dodging = (flags & 2) !== 0;
    out.photoMode = (flags & 4) !== 0;
    out.avatarVariant = (flags & 8) !== 0 ? 'f' : 'm';
    out.attackKind = decodeEnumValue(ATTACK_KINDS, r.readU8());
    out.throwKind = decodeEnumValue(THROW_KINDS, r.readU8());
    out.hitWeight = decodeEnumValue(HIT_WEIGHTS, r.readU8());
    return out;
}

export function writeVehicleStatePacket(
    w: ByteWriter,
    snap: VehicleSnapshot3D,
    extra: VehicleExtraNetState,
): Uint8Array {
    w.reset();
    w.writeU8(MSG_VEHICLE_STATE);
    w.writeVector3(snap.position);
    w.writeQuaternion(snap.rotation);
    w.writeVector3(snap.linearVelocity);
    w.writeVector3(snap.angularVelocity);
    w.writeF32(snap.rpm);
    w.writeI8(snap.gear);
    w.writeF32(snap.steerInputSmoothed);
    w.writeF32(snap.speedMps);
    w.writeF32(snap.forwardSpeedMps);
    w.writeF32(snap.cargoMass);
    w.writeU8(snap.wheels.length);
    for (let i: number = 0; i < snap.wheels.length; i++) {
        const wh = snap.wheels[i]!;
        w.writeBool(wh.grounded);
        w.writeF32(wh.compression);
        w.writeF32(wh.suspensionLength);
        w.writeF32(wh.steerAngle);
        w.writeF32(wh.spinAngle);
        w.writeF32(wh.angularVelocity);
    }
    w.writeString(extra.loadedSpecies);
    w.writeF32(extra.wakeProgress);
    w.writeBool(extra.haulMode === 'cozy');
    return w.toUint8Array();
}

export function readVehicleStatePacket(
    r: ByteReader,
    outSnap: VehicleSnapshot3D,
    outExtra: VehicleExtraNetState,
): void {
    r.readVector3(outSnap.position);
    r.readQuaternion(outSnap.rotation);
    r.readVector3(outSnap.linearVelocity);
    r.readVector3(outSnap.angularVelocity);
    outSnap.rpm = r.readF32();
    outSnap.gear = r.readI8();
    outSnap.steerInputSmoothed = r.readF32();
    outSnap.speedMps = r.readF32();
    outSnap.forwardSpeedMps = r.readF32();
    outSnap.cargoMass = r.readF32();
    const wheelCount: number = r.readU8();
    outSnap.ensureWheelCount(wheelCount);
    for (let i: number = 0; i < wheelCount; i++) {
        const wh = outSnap.wheels[i]!;
        wh.grounded = r.readBool();
        wh.compression = r.readF32();
        wh.suspensionLength = r.readF32();
        wh.steerAngle = r.readF32();
        wh.spinAngle = r.readF32();
        wh.angularVelocity = r.readF32();
    }
    outExtra.loadedSpecies = r.readString();
    outExtra.wakeProgress = r.readF32();
    outExtra.haulMode = r.readBool() ? 'cozy' : 'lively';
}

export function writeSeatRequestPacket(w: ByteWriter, requestedSeat: number): Uint8Array {
    w.reset();
    w.writeU8(MSG_SEAT_REQUEST);
    w.writeU8(requestedSeat);
    return w.toUint8Array();
}

export function writeSeatUpdatePacket(w: ByteWriter, driverPeerId: number, passengerPeerId: number): Uint8Array {
    w.reset();
    w.writeU8(MSG_SEAT_UPDATE);
    w.writeI32(driverPeerId);
    w.writeI32(passengerPeerId);
    return w.toUint8Array();
}

export function writeDinoBatchPacket(w: ByteWriter, snaps: readonly CreatureSnapshot[]): Uint8Array {
    w.reset();
    w.writeU8(MSG_DINO_BATCH);
    w.writeU16(snaps.length);
    for (let i: number = 0; i < snaps.length; i++) {
        const s = snaps[i]!;
        w.writeI32(s.netId);
        w.writeF32(s.posX);
        w.writeF32(s.posY);
        w.writeF32(s.posZ);
        w.writeF32(s.yaw);
        w.writeF32(s.speed);
        w.writeF32(s.stamina);
        w.writeF32(s.maxStamina);
        w.writeU8(encodeEnumIndex(BEHAVIOR_STATES, s.behaviorState));
        const flags: number = (s.snared ? 1 : 0) | (s.hasLookTarget ? 2 : 0);
        w.writeU8(flags);
        w.writeF32(s.faintWakeProgress);
        if (s.hasLookTarget) {
            w.writeF32(s.lookTargetX);
            w.writeF32(s.lookTargetY);
            w.writeF32(s.lookTargetZ);
        }
    }
    return w.toUint8Array();
}

export function readDinoBatchPacket(r: ByteReader, out: CreatureSnapshot[]): number {
    const count: number = r.readU16();
    while (out.length < count) out.push(new CreatureSnapshot());
    for (let i: number = 0; i < count; i++) {
        const s = out[i]!;
        s.netId = r.readI32();
        s.posX = r.readF32();
        s.posY = r.readF32();
        s.posZ = r.readF32();
        s.yaw = r.readF32();
        s.speed = r.readF32();
        s.stamina = r.readF32();
        s.maxStamina = r.readF32();
        s.behaviorState = decodeEnumValue(BEHAVIOR_STATES, r.readU8()) as DinoBehaviorState;
        const flags: number = r.readU8();
        s.snared = (flags & 1) !== 0;
        s.hasLookTarget = (flags & 2) !== 0;
        s.faintWakeProgress = r.readF32();
        if (s.hasLookTarget) {
            s.lookTargetX = r.readF32();
            s.lookTargetY = r.readF32();
            s.lookTargetZ = r.readF32();
        }
    }
    return count;
}

export function writeRanchDinoBatchPacket(w: ByteWriter, poses: readonly RanchDinoNetPose[]): Uint8Array {
    w.reset();
    w.writeU8(MSG_RANCH_DINO_BATCH);
    w.writeU16(poses.length);
    for (let i: number = 0; i < poses.length; i++) {
        const p = poses[i]!;
        w.writeI32(p.netId);
        w.writeF32(p.posX);
        w.writeF32(p.posY);
        w.writeF32(p.posZ);
        w.writeF32(p.yaw);
        w.writeF32(p.speed);
        w.writeU8(encodeEnumIndex(RANCH_ACTIVITIES, p.activity));
        w.writeU8(Math.max(0, Math.min(100, Math.round(p.happiness))));
    }
    return w.toUint8Array();
}

export function readRanchDinoBatchPacket(r: ByteReader, out: RanchDinoNetPose[]): number {
    const count: number = r.readU16();
    while (out.length < count) out.push(new RanchDinoNetPose());
    for (let i: number = 0; i < count; i++) {
        const p = out[i]!;
        p.netId = r.readI32();
        p.posX = r.readF32();
        p.posY = r.readF32();
        p.posZ = r.readF32();
        p.yaw = r.readF32();
        p.speed = r.readF32();
        p.activity = decodeEnumValue(RANCH_ACTIVITIES, r.readU8());
        p.happiness = r.readU8();
    }
    return count;
}

export function writeCombatActionPacket(w: ByteWriter, msg: CombatActionMsg): Uint8Array {
    w.reset();
    w.writeU8(MSG_COMBAT_ACTION);
    w.writeU8(msg.kind);
    w.writeI32(msg.actorPeerId);
    w.writeI32(msg.targetNetId);
    w.writeF32(msg.posX);
    w.writeF32(msg.posY);
    w.writeF32(msg.posZ);
    w.writeF32(msg.dirX);
    w.writeF32(msg.dirY);
    w.writeF32(msg.dirZ);
    w.writeF32(msg.amount);
    w.writeU8(msg.flags);
    return w.toUint8Array();
}

export function readCombatActionPacket(r: ByteReader, out: CombatActionMsg): CombatActionMsg {
    out.kind = r.readU8();
    out.actorPeerId = r.readI32();
    out.targetNetId = r.readI32();
    out.posX = r.readF32();
    out.posY = r.readF32();
    out.posZ = r.readF32();
    out.dirX = r.readF32();
    out.dirY = r.readF32();
    out.dirZ = r.readF32();
    out.amount = r.readF32();
    out.flags = r.readU8();
    return out;
}

export function writeRanchSyncPacket(w: ByteWriter, saveJson: string, revision: number): Uint8Array {
    w.reset();
    w.writeU8(MSG_RANCH_SYNC);
    w.writeU32(revision);
    w.writeString(saveJson);
    return w.toUint8Array();
}

export function writeSceneTransitionPacket(w: ByteWriter, scenePath: string): Uint8Array {
    w.reset();
    w.writeU8(MSG_SCENE_TRANSITION);
    w.writeString(scenePath);
    return w.toUint8Array();
}

export function writePingPacket(w: ByteWriter, isPong: boolean, stampMs: number): Uint8Array {
    w.reset();
    w.writeU8(isPong ? MSG_PONG : MSG_PING);
    w.writeF64(stampMs);
    return w.toUint8Array();
}
