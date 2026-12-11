import { BehaviourComponent } from '@engine/component/behaviour_component';
import { Time } from '@engine/game_loop/time';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import { GameAudioManager } from './audio/game_audio_manager';
import {
    CreatureSnapshot,
    type DinoBehaviorState,
    type DinoSpeciesId,
    getWorldPos,
    getWorldRot,
    ObstacleCircle,
    SeededRng,
} from './dino_snapshot';
import { DinoVitals } from './dinos/dino_vitals';
import type { PlayerController } from './player/player_controller';
import type { ActiveLure } from './player/player_gadgets';
import type { HitWeight } from './player/player_hurtbox';
import { ProceduralDinoMesh } from './procedural_dino_mesh';
import { WorldVfxManager } from './vfx/world_vfx_manager';
import { RanchTerrainPhysics } from './world/ranch_terrain_physics';
import { WorldFloraColliderManager } from './world/world_flora_collider_manager';
import { WorldNavigationManager } from './world/world_navigation_manager';

const AXIS_Y: Vector3 = new Vector3(0.0, 1.0, 0.0);

function sampleGroundY(x: number, z: number): number {
    return RanchTerrainPhysics.sampleHeightOrZero(x, z);
}

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : (v > hi ? hi : v);
}

function wrapAngle(a: number): number {
    let r: number = a;
    while (r > Math.PI) r -= Math.PI * 2.0;
    while (r < -Math.PI) r += Math.PI * 2.0;
    return r;
}

/**
 * Layer 1 Encounter-First + Herd/Ambient Dinosaur AI.
 *
 * Strictly netcode-ready:
 * - Uses deterministic SeededRng (zero Math.random()).
 * - Supports 'authoritative' simulation and 'replicated' snapshot interpolation.
 * - Feeds compact CreatureSnapshot into sibling ProceduralDinoMesh (zero bone sync).
 *
 * Distinct species behaviors:
 * - Gallimimus (Herd Fleer): grazes in cohesive flock; spooks & stampedes away from approaching Safari Rig.
 * - Triceratops (Defensive Charger): grazes calmly; turns to bellow warning when crowded; coils & charges!
 * - Velociraptor (Pack Flanker): patrols in agile pack; circles & flanks the Safari Rig at mid-range!
 */
@serializable()
export class DinoHerdAI extends BehaviourComponent {
    @property({ group: 'Species', options: ['velociraptor', 'triceratops', 'gallimimus'] })
    public species: string = 'gallimimus';
    @property({ group: 'Network', options: ['authoritative', 'replicated'] })
    public authorityMode: string = 'authoritative';
    @property({ group: 'Network' }) public netId: number = 0;
    @property({ group: 'Simulation' }) public rngSeed: number = 101;
    @property({ group: 'Territory' }) public homeX: number = 0.0;
    @property({ group: 'Territory' }) public homeZ: number = 0.0;
    @property({ group: 'Territory' }) public territoryRadius: number = 28.0;
    @property({ group: 'Collision', min: 0.4, max: 3.0, step: 0.1 }) public bodyRadius: number = 1.1;

    @skipSerialize() public rigTarget: Node | null = null;
    @skipSerialize() public playerTarget: PlayerController | null = null;
    @skipSerialize() public activeLures: ActiveLure[] = [];
    @skipSerialize() public herdMates: DinoHerdAI[] = [];
    @skipSerialize() public obstacles: ObstacleCircle[] = [];
    @skipSerialize() public readonly snapshot: CreatureSnapshot = new CreatureSnapshot();

    private vitals: DinoVitals | null = null;
    private rng: SeededRng = new SeededRng(101);
    private goalX: number = 0.0;
    private goalZ: number = 0.0;
    private chargeDirX: number = 0.0;
    private chargeDirZ: number = 1.0;
    private flankSign: number = 1.0;
    private speedScale: number = 1.0;
    private replicatedTarget: CreatureSnapshot = new CreatureSnapshot();
    private hasReplicated: boolean = false;
    private prevPosX: number = 0.0;
    private prevPosY: number = 0.0;
    private prevPosZ: number = 0.0;
    private prevYaw: number = 0.0;
    private activeStateDuration: number = 1.0;
    private boidX: number = 0.0;
    private boidZ: number = 0.0;
    private avoidX: number = 0.0;
    private avoidZ: number = 0.0;
    private avoidRigActive: boolean = false;
    private avoidRigX: number = 0.0;
    private avoidRigZ: number = 0.0;
    private stuckTimer: number = 0.0;
    private stuckAnchorX: number = 0.0;
    private stuckAnchorZ: number = 0.0;
    private unstickTimer: number = 0.0;
    private unstickDirX: number = 0.0;
    private unstickDirZ: number = 1.0;
    private farAiTick: number = 0;
    private farAiDt: number = 0.0;
    private syncedBinaryHeight: boolean = false;
    private lastVisX: number = NaN;
    private lastVisY: number = NaN;
    private lastVisZ: number = NaN;
    private lastVisYaw: number = NaN;
    private lastAudioState: string = 'graze';
    private vocalCooldown: number = 0.0;
    private trackStampTimer: number = 0.0;
    private readonly vfxPosScratch: Vector3 = new Vector3();
    private readonly navDryScratch: Vector3 = new Vector3();
    private readonly navWaypoints: Vector3[] = [];
    private navWpIndex: number = 0;
    private navRepathTimer: number = 0.0;
    private steerTargetX: number = 0.0;
    private steerTargetZ: number = 0.0;
    private readonly qYaw: Quaternion = new Quaternion();
    private readonly parentPosScratch: Vector3 = new Vector3();
    private readonly localPosScratch: Vector3 = new Vector3();
    private readonly invParentRotScratch: Quaternion = new Quaternion();

    public override start(): void {
        this.rng = new SeededRng(this.rngSeed + this.netId * 7919);
        this.flankSign = this.rng.next() > 0.5 ? 1.0 : -1.0;
        const node = this.node;
        if (node !== null) {
            this.vitals = node.getComponent(DinoVitals);
            this.vitals?.ensureInit();
            const wp = getWorldPos(node);
            let sx: number = wp.x;
            let sz: number = wp.z;
            if (RanchTerrainPhysics.hasActiveTerrain() && RanchTerrainPhysics.isNearWater(sx, sz, 6.5)) {
                if (WorldNavigationManager.sampleNearestDry(sx, sz, 28.0, this.navDryScratch)) {
                    sx = this.navDryScratch.x;
                    sz = this.navDryScratch.z;
                } else {
                    for (let ring: number = 1; ring <= 3; ring++) {
                        const dist: number = ring * 8.0;
                        let foundDry: boolean = false;
                        for (let k: number = 0; k < 8; k++) {
                            const a: number = k * (Math.PI * 0.25);
                            const tx: number = sx + Math.cos(a) * dist;
                            const tz: number = sz + Math.sin(a) * dist;
                            if (!RanchTerrainPhysics.isNearWater(tx, tz, 6.5) && RanchTerrainPhysics.sampleSlope(tx, tz) < 0.45) {
                                sx = tx;
                                sz = tz;
                                foundDry = true;
                                break;
                            }
                        }
                        if (foundDry) break;
                    }
                }
            }
            this.snapshot.posX = sx;
            this.snapshot.posY = sampleGroundY(sx, sz);
            this.snapshot.posZ = sz;
            if (this.homeX === 0.0 && this.homeZ === 0.0) {
                this.homeX = sx;
                this.homeZ = sz;
            }
            this.snapshot.yaw = this.rng.range(-Math.PI, Math.PI);
            this.prevPosX = this.snapshot.posX;
            this.prevPosY = this.snapshot.posY;
            this.prevPosZ = this.snapshot.posZ;
            this.stuckAnchorX = this.snapshot.posX;
            this.stuckAnchorZ = this.snapshot.posZ;
            this.prevYaw = this.snapshot.yaw;
        }
        this.snapshot.netId = this.netId;
        this.snapshot.species = this.parseSpecies(this.species);
        this.snapshot.stamina = this.vitals?.stamina ?? 100.0;
        this.snapshot.maxStamina = this.vitals?.maxStamina ?? 100.0;
        this.snapshot.behaviorState = 'graze';
        this.snapshot.stateTimer = this.rng.range(2.0, 5.5);
        this.pickNewPatrolPoint();
        this.pushToMeshAndTransform();
    }

    public onWrangleHit(sourceX: number, sourceZ: number, justFainted: boolean, snared: boolean): void {
        this.snapshot.hitRecoil = 1.0;
        if (justFainted) {
            this.snapshot.behaviorState = 'fainted';
            this.snapshot.snared = false;
            this.snapshot.velX = 0.0;
            this.snapshot.velZ = 0.0;
            this.snapshot.speed = 0.0;
            this.vfxPosScratch.set(this.snapshot.posX, this.snapshot.posY + 1.2, this.snapshot.posZ);
            WorldVfxManager.emitGoldSparkles(this.vfxPosScratch, 18);
            WorldVfxManager.emitDustPuff(this.vfxPosScratch, 6);
            GameAudioManager.playDinoCall(this.node?.scene?.services ?? null, this.species, 'faint', this.vfxPosScratch);
            GameAudioManager.playCaptureChime(this.node?.scene?.services ?? null);
            return;
        }
        // Snaring interrupts active charge / bite / claw / airborne jump attacks cleanly!
        if (snared && (
            this.snapshot.behaviorState === 'charge'
            || this.snapshot.behaviorState === 'charge_windup'
            || this.snapshot.behaviorState === 'bite'
            || this.snapshot.behaviorState === 'bite_windup'
            || this.snapshot.behaviorState === 'claw_swipe'
            || this.snapshot.behaviorState === 'claw_windup'
            || this.snapshot.behaviorState === 'jump_attack'
            || this.snapshot.behaviorState === 'jump_windup'
        )) {
            this.snapshot.behaviorState = 'recover';
            this.snapshot.stateTimer = 1.6;
            this.snapshot.posY = sampleGroundY(this.snapshot.posX, this.snapshot.posZ);
            this.snapshot.velX *= 0.2;
            this.snapshot.velZ *= 0.2;
        }
        // Spook Gallimimus away or provoke Triceratops/Raptor when hit
        const sp = this.parseSpecies(this.species);
        if (sp === 'gallimimus') {
            this.snapshot.behaviorState = 'stampede';
            this.snapshot.stateTimer = 4.0;
        } else if (sp === 'triceratops' && !snared && this.snapshot.behaviorState !== 'charge') {
            this.snapshot.behaviorState = 'warn';
            this.snapshot.stateTimer = 0.9;
            this.snapshot.lookTargetX = sourceX;
            this.snapshot.lookTargetZ = sourceZ;
        }
    }

    public teleportAndSpook(x: number, z: number): void {
        const gy: number = sampleGroundY(x, z);
        this.prevPosX = x;
        this.prevPosY = gy;
        this.prevPosZ = z;
        this.snapshot.posX = x;
        this.snapshot.posY = gy;
        this.snapshot.posZ = z;
        this.snapshot.behaviorState = 'stampede';
        this.snapshot.stateTimer = 4.5;
        this.pushToMeshAndTransform();
    }

    public getInterpolatedPos(alpha: number, out: Vector3): Vector3 {
        const a: number = clamp(alpha, 0.0, 1.0);
        out.set(
            this.prevPosX + (this.snapshot.posX - this.prevPosX) * a,
            this.prevPosY + (this.snapshot.posY - this.prevPosY) * a,
            this.prevPosZ + (this.snapshot.posZ - this.prevPosZ) * a,
        );
        return out;
    }

    public getSnapshot(out?: CreatureSnapshot): CreatureSnapshot {
        return (out ?? new CreatureSnapshot()).copy(this.snapshot);
    }

    public applySnapshot(next: CreatureSnapshot, snapNow: boolean = false): void {
        this.replicatedTarget.copy(next);
        this.hasReplicated = true;
        if (snapNow) {
            this.prevPosX = next.posX;
            this.prevPosY = next.posY;
            this.prevPosZ = next.posZ;
            this.prevYaw = next.yaw;
            this.snapshot.copy(next);
            this.pushToMeshAndTransform();
        }
    }

    public override update(_dt: number): void {
        if (this.vitals !== null && (this.vitals.isDelivered || this.vitals.isLoadedOnRig)) return;
        const time = this.services.find(Time);
        const alpha: number = time !== null ? clamp(time.fixedAlpha, 0.0, 1.0) : 1.0;
        const ix: number = this.prevPosX + (this.snapshot.posX - this.prevPosX) * alpha;
        const iy: number = this.prevPosY + (this.snapshot.posY - this.prevPosY) * alpha;
        const iz: number = this.prevPosZ + (this.snapshot.posZ - this.prevPosZ) * alpha;
        const iyaw: number = wrapAngle(this.prevYaw + wrapAngle(this.snapshot.yaw - this.prevYaw) * alpha);
        // Skip redundant transform writes when idle or on throttled far-AI frames
        if (Math.abs(ix - this.lastVisX) < 1e-4
            && Math.abs(iy - this.lastVisY) < 1e-4
            && Math.abs(iz - this.lastVisZ) < 1e-4
            && Math.abs(iyaw - this.lastVisYaw) < 1e-4) {
            return;
        }
        this.lastVisX = ix;
        this.lastVisY = iy;
        this.lastVisZ = iz;
        this.lastVisYaw = iyaw;
        this.writeVisualTransform(ix, iy, iz, iyaw);
    }

    public override fixedUpdate(dt: number): void {
        // Resnap to exact 289x289 binary heightfield once it finishes async load (prevents distant dinos hovering on 12.5m fallback!)
        if (!this.syncedBinaryHeight && RanchTerrainPhysics.isBinaryHeightfieldReady()) {
            this.syncedBinaryHeight = true;
            const exactY: number = sampleGroundY(this.snapshot.posX, this.snapshot.posZ);
            this.snapshot.posY = exactY;
            this.prevPosY = exactY;
            this.pushToMeshAndTransform();
        }
        // Throttle calm far-away wild dinos (>240m from camera) to ~10 Hz (1/6th heightfield/steering CPU!)
        if (this.authorityMode === 'authoritative'
            && ProceduralDinoMesh.hasViewer
            && (this.snapshot.behaviorState === 'graze' || this.snapshot.behaviorState === 'patrol')) {
            const vdx: number = this.snapshot.posX - ProceduralDinoMesh.viewerX;
            const vdz: number = this.snapshot.posZ - ProceduralDinoMesh.viewerZ;
            if (vdx * vdx + vdz * vdz > 57600.0) {
                this.farAiTick++;
                this.farAiDt += dt;
                if (((this.farAiTick + (this.netId & 0xFF)) % 6) !== 0) {
                    this.prevPosX = this.snapshot.posX;
                    this.prevPosY = this.snapshot.posY;
                    this.prevPosZ = this.snapshot.posZ;
                    this.prevYaw = this.snapshot.yaw;
                    return;
                }
                dt = Math.min(0.25, this.farAiDt);
                this.farAiDt = 0.0;
            } else {
                this.farAiDt = 0.0;
            }
        }
        this.prevPosX = this.snapshot.posX;
        this.prevPosY = this.snapshot.posY;
        this.prevPosZ = this.snapshot.posZ;
        this.prevYaw = this.snapshot.yaw;
        if (this.authorityMode === 'replicated') {
            if (this.hasReplicated) {
                const a: number = 1.0 - Math.exp(-12.0 * dt);
                this.snapshot.posX += (this.replicatedTarget.posX - this.snapshot.posX) * a;
                this.snapshot.posZ += (this.replicatedTarget.posZ - this.snapshot.posZ) * a;
                this.snapshot.yaw = wrapAngle(this.snapshot.yaw + wrapAngle(this.replicatedTarget.yaw - this.snapshot.yaw) * a);
                this.snapshot.speed = this.replicatedTarget.speed;
                this.snapshot.stamina = this.replicatedTarget.stamina;
                this.snapshot.behaviorState = this.replicatedTarget.behaviorState;
                this.snapshot.hasLookTarget = this.replicatedTarget.hasLookTarget;
                this.snapshot.lookTargetX = this.replicatedTarget.lookTargetX;
                this.snapshot.lookTargetY = this.replicatedTarget.lookTargetY;
                this.snapshot.lookTargetZ = this.replicatedTarget.lookTargetZ;
                this.pushToMeshAndTransform();
            }
            return;
        }

        const sp = this.parseSpecies(this.species);
        this.snapshot.species = sp;
        this.snapshot.stateTimer -= dt;
        if (this.vocalCooldown > 0.0) this.vocalCooldown = Math.max(0.0, this.vocalCooldown - dt);
        if (this.navRepathTimer > 0.0) this.navRepathTimer = Math.max(0.0, this.navRepathTimer - dt);

        // Emit 3D spatial dinosaur vocalizations on state transitions & stamp ground footprints when moving!
        const curState: string = this.snapshot.behaviorState;
        if (curState !== this.lastAudioState) {
            this.lastAudioState = curState;
            if (this.vocalCooldown <= 0.0) {
                this.vfxPosScratch.set(this.snapshot.posX, this.snapshot.posY + 1.1, this.snapshot.posZ);
                if (curState === 'charge' || curState === 'charge_windup' || curState === 'bite' || curState === 'jump_attack') {
                    GameAudioManager.playDinoCall(this.node?.scene?.services ?? null, this.species, 'attack', this.vfxPosScratch);
                    this.vocalCooldown = 2.6;
                } else if (curState === 'stampede' || curState === 'warn' || curState === 'pack_call') {
                    GameAudioManager.playDinoCall(this.node?.scene?.services ?? null, this.species, 'alert', this.vfxPosScratch);
                    this.vocalCooldown = 3.2;
                }
            }
        }
        if (this.snapshot.speed > 3.2 && ProceduralDinoMesh.hasViewer) {
            const ddx: number = this.snapshot.posX - ProceduralDinoMesh.viewerX;
            const ddz: number = this.snapshot.posZ - ProceduralDinoMesh.viewerZ;
            if (ddx * ddx + ddz * ddz < 4900.0) {
                this.trackStampTimer += dt;
                const stepInt: number = sp === 'triceratops' ? 0.42 : 0.34;
                if (this.trackStampTimer >= stepInt) {
                    this.trackStampTimer = 0.0;
                    this.vfxPosScratch.set(this.snapshot.posX, this.snapshot.posY + 0.05, this.snapshot.posZ);
                    const sc: number = RanchTerrainPhysics.hasActiveTerrain()
                        ? RanchTerrainPhysics.sampleSurfaceCode(this.snapshot.posX, this.snapshot.posZ)
                        : 1;
                    if (sc !== 3) {
                        WorldVfxManager.stampDinoTrack(this.vfxPosScratch, this.snapshot.yaw, sp === 'triceratops' ? 1.25 : 0.72);
                    }
                    if ((curState === 'charge' || curState === 'stampede') && (sc === 1 || sc === 4 || sc === 5)) {
                        WorldVfxManager.emitDustPuff(this.vfxPosScratch, sp === 'triceratops' ? 3 : 2);
                    }
                }
            }
        }
        if (this.snapshot.hitRecoil > 0.0) {
            this.snapshot.hitRecoil = Math.max(0.0, this.snapshot.hitRecoil - 4.2 * dt);
        }

        if (this.vitals === null && this.node !== null) {
            this.vitals = this.node.getComponent(DinoVitals);
        }
        if (this.vitals !== null) {
            const wokeUp: boolean = this.vitals.step(dt);
            this.snapshot.stamina = this.vitals.stamina;
            this.snapshot.maxStamina = this.vitals.maxStamina;
            this.snapshot.snared = this.vitals.snareTimer > 0.0;
            this.snapshot.faintWakeProgress = this.vitals.groundWakeProgress;
            if (this.vitals.isDelivered || this.vitals.isLoadedOnRig) return;
            if (this.vitals.isFainted) {
                this.snapshot.behaviorState = 'fainted';
                this.snapshot.snared = false;
                this.snapshot.velX *= 0.8;
                this.snapshot.velZ *= 0.8;
                this.snapshot.speed = 0.0;
                this.snapshot.hasLookTarget = false;
                this.pushToMeshAndTransform();
                return;
            }
            if (wokeUp) {
                this.snapshot.faintWakeProgress = 0.0;
                this.snapshot.behaviorState = 'stampede';
                this.snapshot.stateTimer = 3.5;
            }
            this.speedScale = this.vitals.snareTimer > 0.0 ? 0.30 : 1.0;
            if (this.vitals.staggerTimer > 0.0) {
                this.integrateSteering(dt, 0.0, 0.0, 10.0, 3.0);
                this.pushToMeshAndTransform();
                return;
            }
        } else {
            this.speedScale = 1.0;
            this.snapshot.snared = false;
        }

        // Target selection:
        // - When the Wrangler is ON FOOT, dinos ALWAYS aggro on the Wrangler (never an empty parked truck!),
        //   and smoothly steer around the parked Safari Rig as an obstacle.
        // - When the Wrangler is SEATED inside the Rig, dinos react to the occupied Safari Rig.
        let hasThreat: boolean = false;
        let threatX: number = 0.0;
        let threatZ: number = 0.0;
        let distToThreat: number = 999.0;
        let rigX: number = 0.0;
        let rigZ: number = 0.0;
        let hasRig: boolean = false;

        if (this.rigTarget !== null && !this.rigTarget.destroyed) {
            hasRig = true;
            const rwp = getWorldPos(this.rigTarget);
            rigX = rwp.x;
            rigZ = rwp.z;
        }

        const playerOnFoot: boolean =
            this.playerTarget !== null
            && !this.playerTarget.isSeated
            && this.playerTarget.node !== null
            && !this.playerTarget.node.destroyed;

        this.avoidRigActive = hasRig && playerOnFoot;
        this.avoidRigX = rigX;
        this.avoidRigZ = rigZ;

        if (playerOnFoot && this.playerTarget !== null && this.playerTarget.node !== null) {
            const pwp = getWorldPos(this.playerTarget.node);
            const dpx: number = pwp.x - this.snapshot.posX;
            const dpz: number = pwp.z - this.snapshot.posZ;
            hasThreat = true;
            threatX = pwp.x;
            threatZ = pwp.z;
            distToThreat = Math.sqrt(dpx * dpx + dpz * dpz);
        } else if (hasRig) {
            const dtx: number = rigX - this.snapshot.posX;
            const dtz: number = rigZ - this.snapshot.posZ;
            hasThreat = true;
            threatX = rigX;
            threatZ = rigZ;
            distToThreat = Math.sqrt(dtx * dtx + dtz * dtz);
        }

        // Check if an active Sonic Lure Beacon is calling this dinosaur!
        let lured: boolean = false;
        if (this.activeLures.length > 0 && this.snapshot.behaviorState !== 'charge' && this.snapshot.behaviorState !== 'charge_windup') {
            for (let i: number = 0; i < this.activeLures.length; i++) {
                const lure = this.activeLures[i]!;
                const lx: number = lure.x - this.snapshot.posX;
                const lz: number = lure.z - this.snapshot.posZ;
                const ld: number = Math.sqrt(lx * lx + lz * lz);
                if (ld <= lure.radius) {
                    lured = true;
                    this.snapshot.hasLookTarget = true;
                    this.snapshot.lookTargetX = lure.x;
                    this.snapshot.lookTargetY = 0.6;
                    this.snapshot.lookTargetZ = lure.z;
                    if (ld > 2.2) {
                        this.snapshot.behaviorState = 'patrol';
                        if (ld > 9.0 && this.navRepathTimer <= 0.0) {
                            this.computePatrolPath(lure.x, lure.z);
                            this.navRepathTimer = 0.9;
                        }
                        this.resolveActiveNavWaypoint(lure.x, lure.z);
                        const tlx: number = this.steerTargetX - this.snapshot.posX;
                        const tlz: number = this.steerTargetZ - this.snapshot.posZ;
                        const tld: number = Math.sqrt(tlx * tlx + tlz * tlz) || 1.0;
                        const lureSpd: number = (sp === 'triceratops' ? 4.2 : 5.4) * this.speedScale;
                        this.integrateSteering(dt, (tlx / tld) * lureSpd, (tlz / tld) * lureSpd, 4.5, 4.2);
                    } else {
                        this.snapshot.behaviorState = 'graze';
                        this.integrateSteering(dt, 0.0, 0.0, 5.5, 3.0);
                    }
                    break;
                }
            }
        }

        if (!lured) {
            this.snapshot.hasLookTarget = hasThreat && distToThreat < 34.0;
            if (this.snapshot.hasLookTarget) {
                this.snapshot.lookTargetX = threatX;
                this.snapshot.lookTargetY = 1.1;
                this.snapshot.lookTargetZ = threatZ;
            }

            if (sp === 'gallimimus') {
                this.stepGallimimus(dt, hasThreat, threatX, threatZ, distToThreat);
            } else if (sp === 'triceratops') {
                this.stepTriceratops(dt, hasThreat, threatX, threatZ, distToThreat);
            } else {
                this.stepVelociraptor(dt, hasThreat, threatX, threatZ, distToThreat);
            }
        }

        // Playful knockback & composure damage if an attacking Triceratops or Velociraptor lands a hit!
        if (this.playerTarget !== null && !this.playerTarget.isSeated && this.playerTarget.node !== null) {
            const pPos = getWorldPos(this.playerTarget.node);
            const dx: number = pPos.x - this.snapshot.posX;
            const dz: number = pPos.z - this.snapshot.posZ;
            const st = this.snapshot.behaviorState;
            const ap: number = this.snapshot.attackProgress;
            const extraReach: number = st === 'claw_swipe' ? 0.32 : (st === 'bite' ? 0.25 : 0.15);
            const bumpR: number = this.bodyRadius + (sp === 'triceratops' ? 0.78 : 0.50) + extraReach;
            const dSq: number = dx * dx + dz * dz;
            if (dSq < bumpR * bumpR && dSq > 1e-4) {
                const isTrikeCharge: boolean = sp === 'triceratops' && st === 'charge';
                const isRaptorJump: boolean = sp === 'velociraptor' && st === 'jump_attack' && ap >= 0.12 && ap <= 0.85;
                const isRaptorClaw: boolean = sp === 'velociraptor' && st === 'claw_swipe' && ap >= 0.08 && ap <= 0.82;
                const isRaptorBite: boolean = sp === 'velociraptor' && st === 'bite' && ap >= 0.08 && ap <= 0.82;
                if ((isTrikeCharge || isRaptorJump || isRaptorClaw || isRaptorBite)
                    && this.playerTarget.combat?.hurtbox !== null
                    && this.playerTarget.combat?.hurtbox !== undefined) {
                    const d: number = Math.sqrt(dSq);
                    const force: number = isTrikeCharge ? 13.0 : (isRaptorJump ? 11.0 : (isRaptorClaw ? 8.2 : 5.5));
                    const dmg: number = isTrikeCharge ? 34.0 : (isRaptorJump ? 32.0 : (isRaptorClaw ? 26.0 : 20.0));
                    const hitWeight: HitWeight = (isTrikeCharge || isRaptorJump) ? 'heavy' : (isRaptorClaw ? 'medium' : 'light');
                    const dodging: boolean = this.playerTarget.movement !== null && this.playerTarget.movement.isDodging;
                    this.playerTarget.combat.hurtbox.applyHit(
                        dmg,
                        (dx / d) * force,
                        (dz / d) * force,
                        this.playerTarget.movement,
                        dodging,
                        hitWeight,
                    );
                }
            }
        }

        // Hard push-out against static boulders, archway pillars, ramp, tree trunks & Safari Rig
        this.resolveObstacleCollisions(hasRig, rigX, rigZ);

        // Keep smoothly inside the active world perimeter (1.6km Expedition Reserve or flat testbed)
        const boundR: number = RanchTerrainPhysics.hasActiveTerrain() ? 680.0 : 112.0;
        this.snapshot.posX = clamp(this.snapshot.posX, -boundR, boundR);
        this.snapshot.posZ = clamp(this.snapshot.posZ, -boundR, boundR);
        if (this.snapshot.behaviorState !== 'jump_attack') {
            this.snapshot.posY = sampleGroundY(this.snapshot.posX, this.snapshot.posZ);
        }
        this.pushToMeshAndTransform();
    }

    private stepGallimimus(dt: number, hasThreat: boolean, tx: number, tz: number, dist: number): void {
        // Herd panic propagation: if a herd mate is stampeding nearby, join the stampede!
        let herdPanicking: boolean = false;
        for (let i: number = 0; i < this.herdMates.length; i++) {
            const mate = this.herdMates[i]!;
            if (mate !== this && mate.snapshot.behaviorState === 'stampede') {
                const dx: number = mate.snapshot.posX - this.snapshot.posX;
                const dz: number = mate.snapshot.posZ - this.snapshot.posZ;
                if (dx * dx + dz * dz < 26.0 * 26.0) {
                    herdPanicking = true;
                    break;
                }
            }
        }

        if ((hasThreat && dist < 24.0) || herdPanicking) {
            this.snapshot.behaviorState = 'stampede';
            this.snapshot.stateTimer = 3.2;
        } else if (this.snapshot.behaviorState === 'stampede' && this.snapshot.stateTimer <= 0.0 && dist > 32.0) {
            this.snapshot.behaviorState = 'graze';
            this.snapshot.stateTimer = this.rng.range(3.0, 6.0);
        }

        let desiredVx: number = 0.0;
        let desiredVz: number = 0.0;
        const maxSpeed: number = this.snapshot.behaviorState === 'stampede' ? 13.5 : 3.6;

        if (this.snapshot.behaviorState === 'stampede') {
            // Flee away from Rig + boids cohesion/alignment/separation + meadow boundary steering!
            let fleeX: number = this.snapshot.posX - tx;
            let fleeZ: number = this.snapshot.posZ - tz;
            const fl: number = Math.sqrt(fleeX * fleeX + fleeZ * fleeZ);
            if (fl > 0.1) { fleeX /= fl; fleeZ /= fl; }
            this.computeHerdBoids(4.2, 22.0);
            let dirX: number = fleeX * 1.45 + this.boidX * 0.95 + this.boundarySteerX();
            let dirZ: number = fleeZ * 1.45 + this.boidZ * 0.95 + this.boundarySteerZ();
            const dl: number = Math.sqrt(dirX * dirX + dirZ * dirZ);
            if (dl > 0.05) {
                let fx: number = dirX / dl;
                let fz: number = dirZ / dl;
                // Deterministic NavGrid raycast: deflect stampeding herd cleanly around ponds, cliffs & Ranch fences!
                if (WorldNavigationManager.isReady()) {
                    const ray = WorldNavigationManager.raycastLand(
                        this.snapshot.posX,
                        this.snapshot.posZ,
                        this.snapshot.posX + fx * 18.0,
                        this.snapshot.posZ + fz * 18.0,
                    );
                    if (ray !== null && ray.hit && ray.fraction < 0.65) {
                        const baseAng: number = Math.atan2(fx, fz);
                        const candAngles: readonly number[] = [
                            this.flankSign * 0.72, -this.flankSign * 0.72,
                            this.flankSign * 1.35, -this.flankSign * 1.35,
                            this.flankSign * 2.05, -this.flankSign * 2.05,
                        ];
                        let bestFrac: number = ray.fraction;
                        for (let ci: number = 0; ci < candAngles.length; ci++) {
                            const ca: number = baseAng + candAngles[ci]!;
                            const cx: number = Math.sin(ca);
                            const cz: number = Math.cos(ca);
                            const cr = WorldNavigationManager.raycastLand(
                                this.snapshot.posX,
                                this.snapshot.posZ,
                                this.snapshot.posX + cx * 18.0,
                                this.snapshot.posZ + cz * 18.0,
                            );
                            const frac: number = cr === null ? 0.0 : (cr.hit ? cr.fraction : 1.0);
                            if (frac > bestFrac + 0.05) {
                                bestFrac = frac;
                                fx = cx;
                                fz = cz;
                                if (frac >= 0.95) break;
                            }
                        }
                    }
                }
                desiredVx = fx * maxSpeed;
                desiredVz = fz * maxSpeed;
            }
        } else if (this.snapshot.behaviorState === 'patrol') {
            const goalDist: number = Math.sqrt(
                (this.goalX - this.snapshot.posX) * (this.goalX - this.snapshot.posX)
                + (this.goalZ - this.snapshot.posZ) * (this.goalZ - this.snapshot.posZ),
            );
            if (goalDist < 2.4 || this.snapshot.stateTimer <= 0.0) {
                this.snapshot.behaviorState = 'graze';
                this.snapshot.stateTimer = this.rng.range(3.5, 7.5);
            } else {
                this.resolveActiveNavWaypoint(this.goalX, this.goalZ);
                const gx: number = this.steerTargetX - this.snapshot.posX;
                const gz: number = this.steerTargetZ - this.snapshot.posZ;
                const gd: number = Math.sqrt(gx * gx + gz * gz) || 1.0;
                this.computeHerdBoids(3.4, 18.0);
                let dirX: number = (gx / gd) + this.boidX * 0.50;
                let dirZ: number = (gz / gd) + this.boidZ * 0.50;
                const dl: number = Math.sqrt(dirX * dirX + dirZ * dirZ);
                if (dl > 0.05) {
                    desiredVx = (dirX / dl) * maxSpeed;
                    desiredVz = (dirZ / dl) * maxSpeed;
                }
            }
        } else {
            if (this.snapshot.stateTimer <= 0.0) {
                this.pickNewPatrolPoint();
                this.snapshot.behaviorState = 'patrol';
                this.snapshot.stateTimer = this.rng.range(4.0, 8.0);
            }
        }

        this.integrateSteering(dt, desiredVx, desiredVz, 4.8, 5.2);
    }

    private stepTriceratops(dt: number, hasThreat: boolean, tx: number, tz: number, dist: number): void {
        const st = this.snapshot.behaviorState;
        let desiredVx: number = 0.0;
        let desiredVz: number = 0.0;

        if (st === 'charge_windup') {
            // Face the threat menacingly and paw-scrape; lock charge line in final 0.14s so timely dodges work!
            const playerOnFoot: boolean = this.playerTarget !== null && !this.playerTarget.isSeated;
            const leadVx: number = (playerOnFoot && this.playerTarget?.movement !== null && this.playerTarget?.movement !== undefined)
                ? this.playerTarget.movement.velX
                : 0.0;
            const leadVz: number = (playerOnFoot && this.playerTarget?.movement !== null && this.playerTarget?.movement !== undefined)
                ? this.playerTarget.movement.velZ
                : 0.0;
            const aimX: number = tx + leadVx * 0.42;
            const aimZ: number = tz + leadVz * 0.42;
            if (this.snapshot.stateTimer > 0.14) {
                this.turnTowardPoint(dt, aimX, aimZ, 5.2);
                const dx: number = aimX - this.snapshot.posX;
                const dz: number = aimZ - this.snapshot.posZ;
                const dl: number = Math.sqrt(dx * dx + dz * dz);
                if (dl > 0.1) { this.chargeDirX = dx / dl; this.chargeDirZ = dz / dl; }
            }
            if (this.snapshot.stateTimer <= 0.0) {
                this.snapshot.behaviorState = 'charge';
                this.snapshot.stateTimer = 1.65;
            }
            this.integrateSteering(dt, 0.0, 0.0, 6.0, 3.0);
            return;
        }

        if (st === 'recover') {
            // Post-charge panting turnaround window — golden MH punish opening!
            this.integrateSteering(dt, 0.0, 0.0, 5.5, 2.0);
            if (this.snapshot.stateTimer <= 0.0) {
                this.snapshot.behaviorState = hasThreat && dist < 24.0 ? 'warn' : 'graze';
                this.snapshot.stateTimer = 1.8;
            }
            return;
        }

        if (st === 'charge') {
            // Fast freight-train charge with assertive early homing so casually walking sideways gets you clipped!
            if (this.snapshot.stateTimer > 0.55 && hasThreat) {
                const dx: number = tx - this.snapshot.posX;
                const dz: number = tz - this.snapshot.posZ;
                const dl: number = Math.sqrt(dx * dx + dz * dz);
                if (dl > 2.2) {
                    const steerBlend: number = 1.0 - Math.exp(-1.55 * dt);
                    this.chargeDirX += ((dx / dl) - this.chargeDirX) * steerBlend;
                    this.chargeDirZ += ((dz / dl) - this.chargeDirZ) * steerBlend;
                    const cl: number = Math.sqrt(this.chargeDirX * this.chargeDirX + this.chargeDirZ * this.chargeDirZ) || 1.0;
                    this.chargeDirX /= cl;
                    this.chargeDirZ /= cl;
                }
            }
            desiredVx = this.chargeDirX * 14.5;
            desiredVz = this.chargeDirZ * 14.5;
            if (this.snapshot.stateTimer <= 0.0) {
                this.snapshot.behaviorState = 'recover';
                this.snapshot.stateTimer = 1.55;
            }
            this.integrateSteering(dt, desiredVx, desiredVz, 10.5, 3.8);
            return;
        }

        if (hasThreat && dist < 13.0 && st === 'warn' && this.snapshot.stateTimer <= 0.0) {
            this.snapshot.behaviorState = 'charge_windup';
            this.snapshot.stateTimer = 1.15;
            this.integrateSteering(dt, 0.0, 0.0, 6.0, 3.0);
            return;
        }

        if (hasThreat && dist < 21.0) {
            if (st !== 'warn') {
                this.snapshot.behaviorState = 'warn';
                this.snapshot.stateTimer = 1.8;
            }
            this.turnTowardPoint(dt, tx, tz, 3.2);
            this.integrateSteering(dt, 0.0, 0.0, 5.0, 2.5);
            return;
        }

        if (st === 'warn' && dist > 26.0) {
            this.snapshot.behaviorState = 'graze';
            this.snapshot.stateTimer = this.rng.range(4.0, 8.0);
        }

        if (this.snapshot.behaviorState === 'patrol') {
            const goalDist: number = Math.sqrt(
                (this.goalX - this.snapshot.posX) * (this.goalX - this.snapshot.posX)
                + (this.goalZ - this.snapshot.posZ) * (this.goalZ - this.snapshot.posZ),
            );
            if (goalDist < 2.6 || this.snapshot.stateTimer <= 0.0) {
                this.snapshot.behaviorState = 'graze';
                this.snapshot.stateTimer = this.rng.range(4.5, 9.0);
            } else {
                this.resolveActiveNavWaypoint(this.goalX, this.goalZ);
                const gx: number = this.steerTargetX - this.snapshot.posX;
                const gz: number = this.steerTargetZ - this.snapshot.posZ;
                const gd: number = Math.sqrt(gx * gx + gz * gz) || 1.0;
                this.computeHerdBoids(5.5, 22.0);
                let dirX: number = (gx / gd) + this.boidX * 0.42;
                let dirZ: number = (gz / gd) + this.boidZ * 0.42;
                const dl: number = Math.sqrt(dirX * dirX + dirZ * dirZ);
                if (dl > 0.05) {
                    desiredVx = (dirX / dl) * 2.6;
                    desiredVz = (dirZ / dl) * 2.6;
                }
            }
        } else if (this.snapshot.stateTimer <= 0.0) {
            this.pickNewPatrolPoint();
            this.snapshot.behaviorState = 'patrol';
            this.snapshot.stateTimer = this.rng.range(5.0, 9.0);
        }

        this.integrateSteering(dt, desiredVx, desiredVz, 3.2, 2.6);
    }

    private stepVelociraptor(dt: number, hasThreat: boolean, tx: number, tz: number, dist: number): void {
        const st = this.snapshot.behaviorState;
        let desiredVx: number = 0.0;
        let desiredVz: number = 0.0;
        const playerOnFoot: boolean = this.playerTarget !== null && !this.playerTarget.isSeated;
        const leadVx: number = (playerOnFoot && this.playerTarget?.movement !== null && this.playerTarget?.movement !== undefined)
            ? this.playerTarget.movement.velX
            : 0.0;
        const leadVz: number = (playerOnFoot && this.playerTarget?.movement !== null && this.playerTarget?.movement !== undefined)
            ? this.playerTarget.movement.velZ
            : 0.0;

        this.snapshot.attackProgress = this.activeStateDuration > 0.01
            ? clamp(1.0 - this.snapshot.stateTimer / this.activeStateDuration, 0.0, 1.0)
            : 0.0;

        // 1A. Close-range BITE SNAP (coiled neck telegraph -> locks aim final 0.12s -> quick snap lunge!)
        if (st === 'bite_windup') {
            if (this.snapshot.stateTimer > 0.12) {
                this.turnTowardPoint(dt, tx, tz, 12.0);
                const dx: number = tx - this.snapshot.posX;
                const dz: number = tz - this.snapshot.posZ;
                const dl: number = Math.sqrt(dx * dx + dz * dz) || 1.0;
                this.chargeDirX = dx / dl; this.chargeDirZ = dz / dl;
            }
            if (this.snapshot.stateTimer <= 0.0) {
                this.snapshot.behaviorState = 'bite';
                this.activeStateDuration = 0.24;
                this.snapshot.stateTimer = 0.24;
            }
            this.integrateSteering(dt, 0.0, 0.0, 10.0, 6.0);
            return;
        }
        if (st === 'bite') {
            desiredVx = this.chargeDirX * 10.2;
            desiredVz = this.chargeDirZ * 10.2;
            if (this.snapshot.stateTimer <= 0.0) {
                this.snapshot.behaviorState = 'recover';
                this.activeStateDuration = 1.00;
                this.snapshot.stateTimer = 1.00;
            }
            this.integrateSteering(dt, desiredVx, desiredVz, 14.0, 5.0);
            return;
        }

        // 1B. Mid-close SICKLE CLAW SWIPE (rears up -> locks aim final 0.14s -> sweeping talon slash!)
        if (st === 'claw_windup') {
            if (this.snapshot.stateTimer > 0.14) {
                const aimX: number = tx + leadVx * 0.14;
                const aimZ: number = tz + leadVz * 0.14;
                this.turnTowardPoint(dt, aimX, aimZ, 11.0);
                const dx: number = aimX - this.snapshot.posX;
                const dz: number = aimZ - this.snapshot.posZ;
                const dl: number = Math.sqrt(dx * dx + dz * dz) || 1.0;
                this.chargeDirX = dx / dl; this.chargeDirZ = dz / dl;
            }
            if (this.snapshot.stateTimer <= 0.0) {
                this.snapshot.behaviorState = 'claw_swipe';
                this.activeStateDuration = 0.26;
                this.snapshot.stateTimer = 0.26;
            }
            this.integrateSteering(dt, 0.0, 0.0, 9.0, 5.5);
            return;
        }
        if (st === 'claw_swipe') {
            // Sweeping arc slash toward committed direction
            desiredVx = (this.chargeDirX - this.chargeDirZ * 0.22 * this.flankSign) * 12.2;
            desiredVz = (this.chargeDirZ + this.chargeDirX * 0.22 * this.flankSign) * 12.2;
            if (this.snapshot.stateTimer <= 0.0) {
                this.snapshot.behaviorState = 'recover';
                this.activeStateDuration = 1.25;
                this.snapshot.stateTimer = 1.25;
            }
            this.integrateSteering(dt, desiredVx, desiredVz, 14.0, 6.0);
            return;
        }

        // 1C. Mid-range AIRBORNE JUMP ATTACK (deep spring crouch -> locks aim final 0.16s -> 1.65m leaping talon pounce!)
        if (st === 'jump_windup') {
            if (this.snapshot.stateTimer > 0.16) {
                const aimX: number = tx + leadVx * 0.26;
                const aimZ: number = tz + leadVz * 0.26;
                this.turnTowardPoint(dt, aimX, aimZ, 10.5);
                const dx: number = aimX - this.snapshot.posX;
                const dz: number = aimZ - this.snapshot.posZ;
                const dl: number = Math.sqrt(dx * dx + dz * dz) || 1.0;
                this.chargeDirX = dx / dl; this.chargeDirZ = dz / dl;
            }
            if (this.snapshot.stateTimer <= 0.0) {
                this.snapshot.behaviorState = 'jump_attack';
                this.activeStateDuration = 0.52;
                this.snapshot.stateTimer = 0.52;
            }
            this.integrateSteering(dt, 0.0, 0.0, 8.5, 5.0);
            return;
        }
        if (st === 'jump_attack') {
            const arcP: number = clamp(1.0 - this.snapshot.stateTimer / 0.52, 0.0, 1.0);
            const gy: number = sampleGroundY(this.snapshot.posX, this.snapshot.posZ);
            this.snapshot.posY = gy + Math.sin(arcP * Math.PI) * 1.65;
            // Never sail out over a pond/river during a pounce!
            const aheadWater: boolean = RanchTerrainPhysics.hasActiveTerrain()
                && RanchTerrainPhysics.isNearWater(this.snapshot.posX + this.chargeDirX * 3.5, this.snapshot.posZ + this.chargeDirZ * 3.5, 4.0);
            desiredVx = aheadWater ? 0.0 : this.chargeDirX * 16.0;
            desiredVz = aheadWater ? 0.0 : this.chargeDirZ * 16.0;
            if (this.snapshot.stateTimer <= 0.0) {
                this.snapshot.posY = gy;
                this.snapshot.behaviorState = 'recover';
                this.activeStateDuration = 1.45;
                this.snapshot.stateTimer = 1.45;
            }
            this.integrateSteering(dt, desiredVx, desiredVz, 16.0, 4.5);
            return;
        }

        // 2. Post-attack Recovery Opening (golden window to counter-combo or slam!)
        if (st === 'recover') {
            this.snapshot.posY = sampleGroundY(this.snapshot.posX, this.snapshot.posZ);
            this.integrateSteering(dt, 0.0, 0.0, 7.5, 3.0);
            if (this.snapshot.stateTimer <= 0.0) {
                this.snapshot.behaviorState = hasThreat && dist < 30.0 ? 'flank' : 'patrol';
                this.snapshot.stateTimer = this.rng.range(1.6, 2.9);
            }
            return;
        }

        if (hasThreat && dist < 30.0) {
            if (st !== 'flank') {
                this.snapshot.behaviorState = 'flank';
                this.snapshot.stateTimer = this.rng.range(1.4, 2.6);
            }
            // Crowding a Raptor in melee range accelerates its counter-attack cadence!
            if (playerOnFoot && dist < 4.0 && !this.snapshot.snared) {
                this.snapshot.stateTimer -= dt * 1.15;
            }

            // Pick a readable distance-appropriate Raptor attack (Bite / Claw Swipe / Airborne Jump Attack!)
            // Skip lunges whose path crosses a pond/river so Raptors stay cleanly on dry banks!
            const lungeToWater: boolean = RanchTerrainPhysics.hasActiveTerrain() && (
                RanchTerrainPhysics.isNearWater(tx, tz, 3.5)
                || RanchTerrainPhysics.isNearWater((this.snapshot.posX + tx) * 0.5, (this.snapshot.posZ + tz) * 0.5, 4.0)
            );
            if (playerOnFoot && this.snapshot.stateTimer <= 0.0 && !this.snapshot.snared && !lungeToWater) {
                const roll: number = this.rng.next();
                if (dist < 4.0) {
                    // Punish greedy players hugging its face with quick Bite Snap or Claw Swipe!
                    if (roll < 0.65) {
                        this.snapshot.behaviorState = 'bite_windup';
                        this.activeStateDuration = 0.42;
                        this.snapshot.stateTimer = 0.42;
                    } else {
                        this.snapshot.behaviorState = 'claw_windup';
                        this.activeStateDuration = 0.50;
                        this.snapshot.stateTimer = 0.50;
                    }
                    this.integrateSteering(dt, 0.0, 0.0, 9.0, 5.0);
                    return;
                } else if (dist < 6.4) {
                    if (roll < 0.52) {
                        this.snapshot.behaviorState = 'claw_windup';
                        this.activeStateDuration = 0.50;
                        this.snapshot.stateTimer = 0.50;
                    } else {
                        this.snapshot.behaviorState = 'jump_windup';
                        this.activeStateDuration = 0.64;
                        this.snapshot.stateTimer = 0.64;
                    }
                    this.integrateSteering(dt, 0.0, 0.0, 8.5, 5.0);
                    return;
                } else if (dist < 13.5) {
                    this.snapshot.behaviorState = 'jump_windup';
                    this.activeStateDuration = 0.64;
                    this.snapshot.stateTimer = 0.64;
                    this.integrateSteering(dt, 0.0, 0.0, 8.5, 5.0);
                    return;
                }
            }

            // Circle-strafe / stalk around target!
            const toX: number = tx - this.snapshot.posX;
            const toZ: number = tz - this.snapshot.posZ;
            const dl: number = Math.sqrt(toX * toX + toZ * toZ);
            if (dl > 0.1) {
                const rx: number = toX / dl;
                const rz: number = toZ / dl;
                const tanX: number = -rz * this.flankSign;
                const tanZ: number = rx * this.flankSign;
                const orbitDist: number = playerOnFoot ? 5.2 : 11.5;
                const radialBias: number = clamp((dist - orbitDist) * 0.24, -0.75, 0.85);
                this.computeHerdBoids(3.6, 18.0);
                let dirX: number = tanX + rx * radialBias + this.boidX * 0.7;
                let dirZ: number = tanZ + rz * radialBias + this.boidZ * 0.7;
                const norm: number = Math.sqrt(dirX * dirX + dirZ * dirZ);
                const runSpd: number = dist > 14.0 ? 11.2 : (playerOnFoot ? 6.0 : 7.8);
                if (norm > 0.05) {
                    desiredVx = (dirX / norm) * runSpd;
                    desiredVz = (dirZ / norm) * runSpd;
                }
            }
        } else {
            if (this.snapshot.behaviorState === 'flank') {
                this.snapshot.behaviorState = 'patrol';
                this.pickNewPatrolPoint();
                this.snapshot.stateTimer = this.rng.range(4.0, 7.0);
            }
            if (this.snapshot.behaviorState === 'patrol') {
                const goalDist: number = Math.sqrt(
                    (this.goalX - this.snapshot.posX) * (this.goalX - this.snapshot.posX)
                    + (this.goalZ - this.snapshot.posZ) * (this.goalZ - this.snapshot.posZ),
                );
                if (goalDist < 2.4 || this.snapshot.stateTimer <= 0.0) {
                    this.snapshot.behaviorState = 'graze';
                    this.snapshot.stateTimer = this.rng.range(2.0, 4.5);
                } else {
                    this.resolveActiveNavWaypoint(this.goalX, this.goalZ);
                    const gx: number = this.steerTargetX - this.snapshot.posX;
                    const gz: number = this.steerTargetZ - this.snapshot.posZ;
                    const gd: number = Math.sqrt(gx * gx + gz * gz) || 1.0;
                    desiredVx = (gx / gd) * 4.4;
                    desiredVz = (gz / gd) * 4.4;
                }
            } else if (this.snapshot.stateTimer <= 0.0) {
                this.pickNewPatrolPoint();
                this.snapshot.behaviorState = 'patrol';
                this.snapshot.stateTimer = this.rng.range(4.0, 7.0);
            }
        }

        this.integrateSteering(dt, desiredVx, desiredVz, 5.5, 6.2);
    }

    private computeHerdBoids(sepDist: number, cohDist: number): void {
        let sepX: number = 0.0;
        let sepZ: number = 0.0;
        let cohX: number = 0.0;
        let cohZ: number = 0.0;
        let alignX: number = 0.0;
        let alignZ: number = 0.0;
        let count: number = 0;

        for (let i: number = 0; i < this.herdMates.length; i++) {
            const m = this.herdMates[i]!;
            if (m === this) continue;
            const dx: number = this.snapshot.posX - m.snapshot.posX;
            const dz: number = this.snapshot.posZ - m.snapshot.posZ;
            const dSq: number = dx * dx + dz * dz;
            if (dSq > 1e-4 && dSq < cohDist * cohDist) {
                const d: number = Math.sqrt(dSq);
                cohX += m.snapshot.posX;
                cohZ += m.snapshot.posZ;
                alignX += m.snapshot.velX;
                alignZ += m.snapshot.velZ;
                count++;
                if (d < sepDist) {
                    const push: number = (sepDist - d) / sepDist;
                    sepX += (dx / d) * push * 2.2;
                    sepZ += (dz / d) * push * 2.2;
                }
            }
        }

        let outX: number = sepX;
        let outZ: number = sepZ;
        if (count > 0) {
            const cx: number = (cohX / count) - this.snapshot.posX;
            const cz: number = (cohZ / count) - this.snapshot.posZ;
            const cl: number = Math.sqrt(cx * cx + cz * cz);
            if (cl > 0.5) {
                outX += (cx / cl) * 0.45;
                outZ += (cz / cl) * 0.45;
            }
            const al: number = Math.sqrt(alignX * alignX + alignZ * alignZ);
            if (al > 0.5) {
                outX += (alignX / al) * 0.55;
                outZ += (alignZ / al) * 0.55;
            }
        }
        this.boidX = outX;
        this.boidZ = outZ;
    }

    private boundarySteerX(): number {
        const lim: number = RanchTerrainPhysics.hasActiveTerrain() ? 640.0 : 92.0;
        if (this.snapshot.posX > lim) return -1.8;
        if (this.snapshot.posX < -lim) return 1.8;
        return 0.0;
    }

    private boundarySteerZ(): number {
        const hasTerr: boolean = RanchTerrainPhysics.hasActiveTerrain();
        const limHi: number = hasTerr ? 640.0 : 102.0;
        const limLo: number = hasTerr ? -640.0 : -74.0;
        if (this.snapshot.posZ > limHi) return -1.8;
        if (this.snapshot.posZ < limLo) return 1.8;
        return 0.0;
    }

    private turnTowardPoint(dt: number, tx: number, tz: number, turnRate: number): void {
        const dx: number = tx - this.snapshot.posX;
        const dz: number = tz - this.snapshot.posZ;
        if (dx * dx + dz * dz < 0.04) return;
        const desiredYaw: number = Math.atan2(dx, dz);
        const diff: number = wrapAngle(desiredYaw - this.snapshot.yaw);
        const step: number = clamp(diff, -turnRate * dt, turnRate * dt);
        this.snapshot.yawRate = step / dt;
        this.snapshot.yaw = wrapAngle(this.snapshot.yaw + step);
    }

    private integrateSteering(dt: number, desiredVx: number, desiredVz: number, accel: number, turnRate: number): void {
        // Apply snare slowdown cleanly when tangled by Bolas or Net Trap
        const scaledVx: number = desiredVx * this.speedScale;
        const scaledVz: number = desiredVz * this.speedScale;
        // Blend smooth tangential obstacle avoidance so dinos curve around boulders/trees/Safari Rig at full speed!
        const desiredSpd: number = Math.sqrt(scaledVx * scaledVx + scaledVz * scaledVz);
        let steerVx: number = scaledVx;
        let steerVz: number = scaledVz;

        // Anti-wedge stuck-escape guard: if trying to move yet wedged on a car/pole/boulder for >0.55s, sidestep cleanly!
        if (this.unstickTimer > 0.0) {
            this.unstickTimer = Math.max(0.0, this.unstickTimer - dt);
            const escSpd: number = Math.max(desiredSpd, 4.8);
            steerVx = this.unstickDirX * escSpd;
            steerVz = this.unstickDirZ * escSpd;
        } else if (desiredSpd > 1.5) {
            const moveDistSq: number =
                (this.snapshot.posX - this.stuckAnchorX) * (this.snapshot.posX - this.stuckAnchorX) +
                (this.snapshot.posZ - this.stuckAnchorZ) * (this.snapshot.posZ - this.stuckAnchorZ);
            if (moveDistSq > 0.45 * 0.45) {
                this.stuckAnchorX = this.snapshot.posX;
                this.stuckAnchorZ = this.snapshot.posZ;
                this.stuckTimer = 0.0;
            } else {
                this.stuckTimer += dt;
                if (this.stuckTimer >= 0.55) {
                    this.stuckTimer = 0.0;
                    this.flankSign = -this.flankSign;
                    const dirX: number = scaledVx / desiredSpd;
                    const dirZ: number = scaledVz / desiredSpd;
                    // Perpendicular + slight back-off sidestep breaks any corner/car/pole deadlock cleanly
                    const ex: number = -dirZ * this.flankSign * 0.92 - dirX * 0.39;
                    const ez: number = dirX * this.flankSign * 0.92 - dirZ * 0.39;
                    const el: number = Math.sqrt(ex * ex + ez * ez) || 1.0;
                    this.unstickDirX = ex / el;
                    this.unstickDirZ = ez / el;
                    this.unstickTimer = 0.65;
                }
            }
        } else {
            this.stuckAnchorX = this.snapshot.posX;
            this.stuckAnchorZ = this.snapshot.posZ;
            this.stuckTimer = 0.0;
        }

        if (desiredSpd > 0.25 && (this.obstacles.length > 0 || this.avoidRigActive || WorldFloraColliderManager.active !== null)) {
            const steerSpd: number = Math.sqrt(steerVx * steerVx + steerVz * steerVz) || desiredSpd;
            const dirX: number = steerVx / steerSpd;
            const dirZ: number = steerVz / steerSpd;
            this.computeObstacleAvoidance(dirX, dirZ);
            if (Math.abs(this.avoidX) > 1e-3 || Math.abs(this.avoidZ) > 1e-3) {
                let bx: number = dirX + this.avoidX;
                let bz: number = dirZ + this.avoidZ;
                const bLen: number = Math.sqrt(bx * bx + bz * bz);
                if (bLen > 1e-4) {
                    // Maintain desired speed while curving cleanly around the obstacle (no head-on cancellation stall!)
                    steerVx = (bx / bLen) * steerSpd;
                    steerVz = (bz / bLen) * steerSpd;
                }
            }
        }

        // Proactive shoreline & sheer-cliff steering so wild herds gracefully curve around ponds, rivers & cliffs!
        const hasTerr: boolean = RanchTerrainPhysics.hasActiveTerrain();
        if (hasTerr && desiredSpd > 0.25) {
            const steerSpd: number = Math.sqrt(steerVx * steerVx + steerVz * steerVz) || desiredSpd;
            const dX: number = steerVx / steerSpd;
            const dZ: number = steerVz / steerSpd;
            const px: number = this.snapshot.posX;
            const pz: number = this.snapshot.posZ;
            const nearBlocked: boolean = RanchTerrainPhysics.isNearWater(px + dX * 5.0, pz + dZ * 5.0, 6.0)
                || RanchTerrainPhysics.sampleSlope(px + dX * 5.0, pz + dZ * 5.0) > 0.52;
            const farBlocked: boolean = !nearBlocked && (
                RanchTerrainPhysics.isNearWater(px + dX * 10.0, pz + dZ * 10.0, 6.0)
                || RanchTerrainPhysics.sampleSlope(px + dX * 10.0, pz + dZ * 10.0) > 0.56
            );
            if (nearBlocked || farBlocked) {
                const baseAng: number = Math.atan2(dX, dZ);
                const probeD: number = nearBlocked ? 6.5 : 10.0;
                const offsets: readonly number[] = [
                    this.flankSign * 0.95, -this.flankSign * 0.95,
                    this.flankSign * 1.65, -this.flankSign * 1.65,
                    this.flankSign * 2.45, -this.flankSign * 2.45,
                    Math.PI,
                ];
                let turned: boolean = false;
                for (let oi: number = 0; oi < offsets.length; oi++) {
                    const candAng: number = baseAng + offsets[oi]!;
                    const cx: number = Math.sin(candAng);
                    const cz: number = Math.cos(candAng);
                    const tx: number = px + cx * probeD;
                    const tz: number = pz + cz * probeD;
                    if (!RanchTerrainPhysics.isNearWater(tx, tz, 6.0) && RanchTerrainPhysics.sampleSlope(tx, tz) <= 0.50) {
                        steerVx = cx * steerSpd;
                        steerVz = cz * steerSpd;
                        turned = true;
                        break;
                    }
                }
                if (!turned) {
                    steerVx = -dX * steerSpd * 0.7;
                    steerVz = -dZ * steerSpd * 0.7;
                }
            }
        }

        const blend: number = 1.0 - Math.exp(-accel * dt);
        this.snapshot.velX += (steerVx - this.snapshot.velX) * blend;
        this.snapshot.velZ += (steerVz - this.snapshot.velZ) * blend;
        this.snapshot.posX += this.snapshot.velX * dt;
        this.snapshot.posZ += this.snapshot.velZ * dt;

        const spd: number = Math.sqrt(this.snapshot.velX * this.snapshot.velX + this.snapshot.velZ * this.snapshot.velZ);
        this.snapshot.speed = spd;
        if (spd > 0.35) {
            const desiredYaw: number = Math.atan2(this.snapshot.velX, this.snapshot.velZ);
            const diff: number = wrapAngle(desiredYaw - this.snapshot.yaw);
            const step: number = clamp(diff, -turnRate * dt, turnRate * dt);
            this.snapshot.yawRate = step / dt;
            this.snapshot.yaw = wrapAngle(this.snapshot.yaw + step);
        } else {
            this.snapshot.yawRate *= 0.85;
        }
    }

    private computeObstacleAvoidance(dirX: number, dirZ: number): void {
        let ax: number = 0.0;
        let az: number = 0.0;
        const px: number = this.snapshot.posX;
        const pz: number = this.snapshot.posZ;
        const pad: number = this.bodyRadius + 1.45;

        for (let i: number = 0; i < this.obstacles.length; i++) {
            const obs = this.obstacles[i]!;
            const rx: number = px - obs.x;
            const rz: number = pz - obs.z;
            const avoidR: number = obs.r + pad;
            const dSq: number = rx * rx + rz * rz;
            if (dSq < avoidR * avoidR && dSq > 1e-4) {
                const d: number = Math.sqrt(dSq);
                const nx: number = rx / d;
                const nz: number = rz / d;
                // Only steer around obstacles we are actually approaching (not ones behind us!)
                const approach: number = -(dirX * nx + dirZ * nz);
                if (approach < -0.15) continue;

                const urgency: number = (avoidR - d) / avoidR;
                const weight: number = urgency * (0.45 + Math.max(0.0, approach) * 1.15);
                // Project dir onto CCW tangent (-nz, nx): dot(dir, t) = -dirX*nz + dirZ*nx!
                // Steer WITH the dino's chosen pass side (never back across the obstacle center!), committing to flankSign when dead-center.
                const tanDot: number = -dirX * nz + dirZ * nx;
                const side: number = Math.abs(tanDot) < 0.30 ? this.flankSign : (tanDot > 0.0 ? 1.0 : -1.0);
                const tx: number = -nz * side;
                const tz: number = nx * side;
                // Dominant tangential curve + gentle radial cushion keeps dino gliding around the obstacle
                ax += (tx * 1.85 + nx * 0.55) * weight;
                az += (tz * 1.85 + nz * 0.55) * weight;
            }
        }
        // O(1) spatial query against nearby instanced forest trunks, boulders & logs!
        const floraCols = WorldFloraColliderManager.active;
        if (floraCols !== null) {
            floraCols.queryNearbyObstacles(px, pz, pad + 2.2, (ox: number, oz: number, orad: number): void => {
                const rx: number = px - ox;
                const rz: number = pz - oz;
                const avoidR: number = orad + pad;
                const dSq: number = rx * rx + rz * rz;
                if (dSq < avoidR * avoidR && dSq > 1e-4) {
                    const d: number = Math.sqrt(dSq);
                    const nx: number = rx / d;
                    const nz: number = rz / d;
                    const approach: number = -(dirX * nx + dirZ * nz);
                    if (approach < -0.15) return;
                    const urgency: number = (avoidR - d) / avoidR;
                    const weight: number = urgency * (0.45 + Math.max(0.0, approach) * 1.15);
                    const tanDot: number = -dirX * nz + dirZ * nx;
                    const side: number = Math.abs(tanDot) < 0.30 ? this.flankSign : (tanDot > 0.0 ? 1.0 : -1.0);
                    ax += (-nz * side * 1.85 + nx * 0.55) * weight;
                    az += (nx * side * 1.85 + nz * 0.55) * weight;
                }
            });
        }
        // Smoothly steer around the empty parked Safari Rig when chasing an on-foot Wrangler!
        if (this.avoidRigActive) {
            const rx: number = px - this.avoidRigX;
            const rz: number = pz - this.avoidRigZ;
            const avoidR: number = 2.6 + pad;
            const dSq: number = rx * rx + rz * rz;
            if (dSq < avoidR * avoidR && dSq > 1e-4) {
                const d: number = Math.sqrt(dSq);
                const nx: number = rx / d;
                const nz: number = rz / d;
                const approach: number = -(dirX * nx + dirZ * nz);
                if (approach >= -0.15) {
                    const urgency: number = (avoidR - d) / avoidR;
                    const weight: number = urgency * (0.60 + Math.max(0.0, approach) * 1.35);
                    const tanDot: number = -dirX * nz + dirZ * nx;
                    const side: number = Math.abs(tanDot) < 0.30 ? this.flankSign : (tanDot > 0.0 ? 1.0 : -1.0);
                    ax += (-nz * side * 2.1 + nx * 0.65) * weight;
                    az += (nx * side * 2.1 + nz * 0.65) * weight;
                }
            }
        }
        this.avoidX = ax;
        this.avoidZ = az;
    }

    private resolveObstacleCollisions(hasThreat: boolean, tx: number, tz: number): void {
        // Hard circle push-out against every static obstacle (boulders, archway pillars, ramp, trees)
        for (let i: number = 0; i < this.obstacles.length; i++) {
            const obs = this.obstacles[i]!;
            const dx: number = this.snapshot.posX - obs.x;
            const dz: number = this.snapshot.posZ - obs.z;
            const minD: number = obs.r + this.bodyRadius;
            const dSq: number = dx * dx + dz * dz;
            if (dSq < minD * minD) {
                const d: number = dSq > 1e-6 ? Math.sqrt(dSq) : 0.001;
                const nx: number = dx / d;
                const nz: number = dz / d;
                this.snapshot.posX = obs.x + nx * minD;
                this.snapshot.posZ = obs.z + nz * minD;
                // Remove inward velocity component so dino slides cleanly along obstacle surface
                const vn: number = this.snapshot.velX * nx + this.snapshot.velZ * nz;
                if (vn < 0.0) {
                    this.snapshot.velX -= nx * vn;
                    this.snapshot.velZ -= nz * vn;
                }
            }
        }

        // Hard circle push-out against nearby instanced forest trunks, boulders & logs (O(1) spatial hash)
        const floraCols = WorldFloraColliderManager.active;
        if (floraCols !== null) {
            floraCols.queryNearbyObstacles(this.snapshot.posX, this.snapshot.posZ, this.bodyRadius + 0.6, (ox: number, oz: number, orad: number): void => {
                const dx: number = this.snapshot.posX - ox;
                const dz: number = this.snapshot.posZ - oz;
                const minD: number = orad + this.bodyRadius;
                const dSq: number = dx * dx + dz * dz;
                if (dSq < minD * minD) {
                    const d: number = dSq > 1e-6 ? Math.sqrt(dSq) : 0.001;
                    const nx: number = dx / d;
                    const nz: number = dz / d;
                    this.snapshot.posX = ox + nx * minD;
                    this.snapshot.posZ = oz + nz * minD;
                    const vn: number = this.snapshot.velX * nx + this.snapshot.velZ * nz;
                    if (vn < 0.0) {
                        this.snapshot.velX -= nx * vn;
                        this.snapshot.velZ -= nz * vn;
                    }
                }
            });
        }

        // Also prevent clipping straight through the Safari Rig chassis!
        if (hasThreat) {
            const dx: number = this.snapshot.posX - tx;
            const dz: number = this.snapshot.posZ - tz;
            const minRigD: number = 2.4 + this.bodyRadius;
            const dSq: number = dx * dx + dz * dz;
            if (dSq < minRigD * minRigD) {
                const d: number = dSq > 1e-6 ? Math.sqrt(dSq) : 0.001;
                const nx: number = dx / d;
                const nz: number = dz / d;
                this.snapshot.posX = tx + nx * minRigD;
                this.snapshot.posZ = tz + nz * minRigD;
                const vn: number = this.snapshot.velX * nx + this.snapshot.velZ * nz;
                if (vn < 0.0) {
                    this.snapshot.velX -= nx * vn;
                    this.snapshot.velZ -= nz * vn;
                }
            }
        }
        // Hard dry-shore & steep-cliff safety clamp so no dino ever wades or floats over water surfaces!
        if (RanchTerrainPhysics.hasActiveTerrain()) {
            const onWater: boolean = RanchTerrainPhysics.isWaterSurface(this.snapshot.posX, this.snapshot.posZ);
            const curWater: boolean = onWater || RanchTerrainPhysics.isNearWater(this.snapshot.posX, this.snapshot.posZ, 5.5);
            const curSteep: boolean = RanchTerrainPhysics.sampleSlope(this.snapshot.posX, this.snapshot.posZ) > 0.64;
            if (curWater || curSteep) {
                const prevDry: boolean = !RanchTerrainPhysics.isNearWater(this.prevPosX, this.prevPosZ, 5.5)
                    && RanchTerrainPhysics.sampleSlope(this.prevPosX, this.prevPosZ) <= 0.64;
                if (prevDry) {
                    this.snapshot.posX = this.prevPosX;
                    this.snapshot.posZ = this.prevPosZ;
                    this.snapshot.velX *= -0.25;
                    this.snapshot.velZ *= -0.25;
                } else if (onWater) {
                    // Immediate NavGrid dry-bank escape if somehow displaced onto water!
                    if (WorldNavigationManager.sampleNearestDry(this.snapshot.posX, this.snapshot.posZ, 30.0, this.navDryScratch)) {
                        this.snapshot.posX = this.navDryScratch.x;
                        this.snapshot.posZ = this.navDryScratch.z;
                        this.snapshot.posY = sampleGroundY(this.navDryScratch.x, this.navDryScratch.z);
                        this.snapshot.velX = 0.0;
                        this.snapshot.velZ = 0.0;
                    } else {
                        let rescued: boolean = false;
                        for (let ring: number = 1; ring <= 6 && !rescued; ring++) {
                            const dist: number = ring * 6.0;
                            for (let k: number = 0; k < 12; k++) {
                                const a: number = k * (Math.PI / 6.0);
                                const txw: number = this.snapshot.posX + Math.cos(a) * dist;
                                const tzw: number = this.snapshot.posZ + Math.sin(a) * dist;
                                if (!RanchTerrainPhysics.isNearWater(txw, tzw, 6.0) && RanchTerrainPhysics.sampleSlope(txw, tzw) < 0.50) {
                                    this.snapshot.posX = txw;
                                    this.snapshot.posZ = tzw;
                                    this.snapshot.posY = sampleGroundY(txw, tzw);
                                    this.snapshot.velX = 0.0;
                                    this.snapshot.velZ = 0.0;
                                    rescued = true;
                                    break;
                                }
                            }
                        }
                    }
                } else {
                    // Decisively push toward the nearest dry shore if in the shallow shoreline margin!
                    let pushX: number = 0.0;
                    let pushZ: number = 0.0;
                    for (let k: number = 0; k < 12; k++) {
                        const a: number = k * (Math.PI / 6.0);
                        const dx: number = Math.cos(a);
                        const dz: number = Math.sin(a);
                        if (!RanchTerrainPhysics.isNearWater(this.snapshot.posX + dx * 10.0, this.snapshot.posZ + dz * 10.0, 5.5)) {
                            pushX += dx;
                            pushZ += dz;
                        }
                    }
                    const pl: number = Math.sqrt(pushX * pushX + pushZ * pushZ);
                    if (pl > 0.1) {
                        this.snapshot.posX += (pushX / pl) * 1.1;
                        this.snapshot.posZ += (pushZ / pl) * 1.1;
                    }
                }
            }
        }
    }

    private pickNewPatrolPoint(): void {
        const hasTerr: boolean = RanchTerrainPhysics.hasActiveTerrain();
        const boundR: number = hasTerr ? 620.0 : 104.0;
        for (let attempt: number = 0; attempt < 14; attempt++) {
            const ang: number = this.rng.range(0.0, Math.PI * 2.0);
            const r: number = this.rng.range(5.0, this.territoryRadius);
            let gx: number = clamp(this.homeX + Math.cos(ang) * r, -boundR, boundR);
            let gz: number = clamp(this.homeZ + Math.sin(ang) * r, -boundR, boundR);
            if (WorldNavigationManager.sampleNearestDry(gx, gz, 10.0, this.navDryScratch)) {
                gx = this.navDryScratch.x;
                gz = this.navDryScratch.z;
            }
            let blocked: boolean = false;
            if (hasTerr) {
                const slope: number = RanchTerrainPhysics.sampleSlope(gx, gz);
                if (RanchTerrainPhysics.isNearWater(gx, gz, 7.5) || slope > 0.45) blocked = true;
            }
            for (let i: number = 0; !blocked && i < this.obstacles.length; i++) {
                const obs = this.obstacles[i]!;
                const dx: number = gx - obs.x;
                const dz: number = gz - obs.z;
                const minR: number = obs.r + this.bodyRadius + 1.5;
                if (dx * dx + dz * dz < minR * minR) {
                    blocked = true;
                    break;
                }
            }
            this.goalX = gx;
            this.goalZ = gz;
            if (!blocked) {
                this.computePatrolPath(gx, gz);
                return;
            }
        }
        this.navWaypoints.length = 0;
        this.navWpIndex = 0;
    }

    private computePatrolPath(gx: number, gz: number): void {
        this.navWaypoints.length = 0;
        this.navWpIndex = 0;
        if (!WorldNavigationManager.isReady()) return;
        const res = WorldNavigationManager.findLandPath(this.snapshot.posX, this.snapshot.posZ, gx, gz, true, 1600);
        if (res === null || !res.found || res.points.length < 2) return;
        for (let i: number = 0; i < res.points.length; i++) {
            this.navWaypoints.push(res.points[i]!);
        }
        this.navWpIndex = 1;
    }

    private resolveActiveNavWaypoint(fallbackX: number, fallbackZ: number): void {
        while (this.navWpIndex < this.navWaypoints.length) {
            const wp = this.navWaypoints[this.navWpIndex]!;
            const dx: number = wp.x - this.snapshot.posX;
            const dz: number = wp.z - this.snapshot.posZ;
            if (dx * dx + dz * dz < 6.25) {
                this.navWpIndex++;
            } else {
                this.steerTargetX = wp.x;
                this.steerTargetZ = wp.z;
                return;
            }
        }
        this.steerTargetX = fallbackX;
        this.steerTargetZ = fallbackZ;
    }

    private pushToMeshAndTransform(): void {
        this.writeVisualTransform(this.snapshot.posX, this.snapshot.posY, this.snapshot.posZ, this.snapshot.yaw);
        const node = this.node;
        if (node === null) return;
        const mesh = node.getComponent(ProceduralDinoMesh);
        if (mesh !== null) {
            mesh.snapshot.copy(this.snapshot);
        }
    }

    private writeVisualTransform(wx: number, wy: number, wz: number, yaw: number): void {
        const node = this.node;
        if (node === null) return;
        this.qYaw.setFromAxisAngle(AXIS_Y, yaw);
        const parent = node.parent;
        if (parent !== null) {
            getWorldPos(parent, this.parentPosScratch);
            getWorldRot(parent, this.invParentRotScratch);
            this.invParentRotScratch.conjugate();
            this.localPosScratch
                .set(wx - this.parentPosScratch.x, wy - this.parentPosScratch.y, wz - this.parentPosScratch.z)
                .applyQuaternion(this.invParentRotScratch);
            node.transform.position.copy(this.localPosScratch);
            this.invParentRotScratch.multiply(this.qYaw);
            node.transform.rotation.copy(this.invParentRotScratch);
        } else {
            node.transform.position.set(wx, wy, wz);
            node.transform.rotation.copy(this.qYaw);
        }
    }

    private parseSpecies(raw: string): DinoSpeciesId {
        if (raw === 'triceratops') return 'triceratops';
        if (raw === 'gallimimus') return 'gallimimus';
        return 'velociraptor';
    }
}
