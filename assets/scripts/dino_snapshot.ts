import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import type { Node } from '@engine/node/node';

const SCRATCH_P: Vector3 = new Vector3();
const SCRATCH_S: Vector3 = new Vector3(1.0, 1.0, 1.0);

/** Extract world-space position cleanly from any Node (works identically inside PrefabInstance hosts!). */
export function getWorldPos(node: Node, out?: Vector3): Vector3 {
    const e = node.transform.worldMatrix.elements;
    const target = out ?? new Vector3();
    target.set(e[12]!, e[13]!, e[14]!);
    return target;
}

/** Extract world-space rotation quaternion cleanly from any Node. */
export function getWorldRot(node: Node, out?: Quaternion): Quaternion {
    const target = out ?? new Quaternion();
    node.transform.worldMatrix.decompose(SCRATCH_P, target, SCRATCH_S);
    target.normalize();
    return target;
}

/**
 * Compact netcode-ready dinosaur state snapshot & deterministic seeded RNG.
 * ProceduralDinoMesh drives all GPU-skinned bone animation purely from CreatureSnapshot + dt
 * (zero bone sync over LAN).
 */

export type DinoSpeciesId = 'velociraptor' | 'triceratops' | 'gallimimus';

export type DinoBehaviorState =
    | 'idle'
    | 'graze'
    | 'patrol'
    | 'stampede'
    | 'warn'
    | 'charge_windup'
    | 'charge'
    | 'flank'
    | 'pounce_windup'
    | 'pounce'
    | 'bite_windup'
    | 'bite'
    | 'claw_windup'
    | 'claw_swipe'
    | 'jump_windup'
    | 'jump_attack'
    | 'recover'
    | 'fainted';

export class CreatureSnapshot {
    public netId: number = 0;
    public species: DinoSpeciesId = 'velociraptor';
    public posX: number = 0.0;
    public posY: number = 0.0;
    public posZ: number = 0.0;
    public yaw: number = 0.0;
    public yawRate: number = 0.0;
    public velX: number = 0.0;
    public velZ: number = 0.0;
    public speed: number = 0.0;
    public stamina: number = 100.0;
    public maxStamina: number = 100.0;
    public hitRecoil: number = 0.0;
    public faintWakeProgress: number = 0.0;
    public attackProgress: number = 0.0;
    public snared: boolean = false;
    public behaviorState: DinoBehaviorState = 'graze';
    public stateTimer: number = 0.0;
    public hasLookTarget: boolean = false;
    public lookTargetX: number = 0.0;
    public lookTargetY: number = 1.0;
    public lookTargetZ: number = 0.0;

    public copy(other: CreatureSnapshot): this {
        this.netId = other.netId;
        this.species = other.species;
        this.posX = other.posX;
        this.posY = other.posY;
        this.posZ = other.posZ;
        this.yaw = other.yaw;
        this.yawRate = other.yawRate;
        this.velX = other.velX;
        this.velZ = other.velZ;
        this.speed = other.speed;
        this.stamina = other.stamina;
        this.maxStamina = other.maxStamina;
        this.hitRecoil = other.hitRecoil;
        this.faintWakeProgress = other.faintWakeProgress;
        this.attackProgress = other.attackProgress;
        this.snared = other.snared;
        this.behaviorState = other.behaviorState;
        this.stateTimer = other.stateTimer;
        this.hasLookTarget = other.hasLookTarget;
        this.lookTargetX = other.lookTargetX;
        this.lookTargetY = other.lookTargetY;
        this.lookTargetZ = other.lookTargetZ;
        return this;
    }
}

/** Deterministic Mulberry32 PRNG — keeps all simulation & ambient AI reproducible. */
export class SeededRng {
    private state: number;

    constructor(seed: number) {
        this.state = seed | 0;
        if (this.state === 0) this.state = 0x6d2b79f5;
    }

    public next(): number {
        this.state = (this.state + 0x6d2b79f5) | 0;
        let t: number = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296.0;
    }

    public range(min: number, max: number): number {
        return min + (max - min) * this.next();
    }
}

/** Lightweight 2D static obstacle circle used by DinoHerdAI for steering avoidance & hard collision push-out. */
export class ObstacleCircle {
    public x: number;
    public z: number;
    public r: number;

    constructor(x: number, z: number, r: number) {
        this.x = x;
        this.z = z;
        this.r = r;
    }
}
