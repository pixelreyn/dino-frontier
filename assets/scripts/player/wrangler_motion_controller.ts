import { AnimatedMesh3D } from '@engine/component/animated_mesh_3d';
import { Matrix4 } from '@engine/math/Matrix4';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import type { HitWeight } from './player_hurtbox';
import type { WranglerAttackKind } from './procedural_wrangler_mesh';
import { MOTION_CLIPS, MOTION_DB_COUNT, MOTION_DB_DATA, MOTION_DB_STRIDE } from './wrangler_motion_db';

const AXIS_X: Vector3 = new Vector3(1.0, 0.0, 0.0);
const AXIS_Y: Vector3 = new Vector3(0.0, 1.0, 0.0);
const AXIS_Z: Vector3 = new Vector3(0.0, 0.0, 1.0);

const CHAIN_PELVIS: readonly string[] = ['root', 'pelvis'];
const CHAIN_FOOT_L: readonly string[] = ['root', 'pelvis', 'thigh_l', 'calf_l', 'foot_l'];
const CHAIN_FOOT_R: readonly string[] = ['root', 'pelvis', 'thigh_r', 'calf_r', 'foot_r'];

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : (v > hi ? hi : v);
}

export type WranglerThrowKind = 'none' | 'bola' | 'lure' | 'trap';

/**
 * UE5-inspired Pose Search Motion Matching + Procedural Style Augmentation + Bone-Socket Costume Controller.
 *
 * Drives the 65-joint CC0 `wrangler_rig.glb` (47 merged UAL1 Pro + UAL2 clips):
 * - Real-time Pose Search across `wrangler_motion_db.ts` (394 locomotion frames @ 20Hz) matching
 *   character-local velocity, turn yaw-rate, stamina exhaustion, and live L/R foot positions/velocities.
 * - Priority Action Montage layer for 3-Hit Combo, Heavy Slam, Directional Dodges/Roll, Weighted Hits +
 *   Knockdown/LayToIdle getup, Ledge Mantling (`ClimbUp_1m` / `ClimbLedge`), and Gadget Throws.
 * - Procedural Style & Augmentation in `onPostAnimate(dt)` (posture bias, turn banking, locked-dino look-at).
 * - Modular Bone-Socket Attachments (`Head` Safari Hat, `spine_02` Wrangler Backpack, `hand_r` Shock Baton).
 */
@serializable()
export class WranglerMotionController extends AnimatedMesh3D {
    @property({ group: 'Motion Matching', min: 0.04, max: 0.30, step: 0.01, tooltip: 'Seconds between routine Pose Search evaluations.' })
    public searchInterval: number = 0.08;

    @property({ group: 'Motion Matching', min: 0.04, max: 0.25, step: 0.01, tooltip: 'Crisp cross-fade duration when Motion Matching switches pose.' })
    public matchBlendSeconds: number = 0.07;

    @property({ group: 'Motion Matching', min: 0.06, max: 0.35, step: 0.02, tooltip: 'Minimum hold time between locomotion clip switches (prevents mid-blend hang!).' })
    public minSwitchCooldown: number = 0.14;

    @property({ group: 'Style & Augmentation', min: -0.25, max: 0.25, step: 0.02, tooltip: 'Personality spine posture bias (upright vs forward hunter lean).' })
    public postureSlouch: number = 0.06;

    @property({ group: 'Style & Augmentation', min: 0.0, max: 1.5, step: 0.05, tooltip: 'Dynamic torso banking lean when cutting turns at speed.' })
    public turnBankStrength: number = 0.75;

    @property({ group: 'Style & Augmentation', min: 0.0, max: 1.0, step: 0.05, tooltip: 'Head & upper-spine look-at weight toward locked dinosaur.' })
    public lookAtWeight: number = 0.85;

    @property({ group: 'Costume Sockets', tooltip: 'Child Safari Hat node snapped to Head bone socket.' })
    public hatNode: Node | null = null;

    @property({ group: 'Costume Sockets', tooltip: 'Child Wrangler Backpack node snapped to spine_02 bone socket.' })
    public backpackNode: Node | null = null;

    @property({ group: 'Costume Sockets', tooltip: 'Child Shock Baton node snapped to hand_r bone socket.' })
    public batonNode: Node | null = null;

    // Live gameplay inputs fed by PlayerController each frame (strictly state/intent-driven!)
    @skipSerialize() public localVelX: number = 0.0;       // +X = right, -X = left
    @skipSerialize() public localVelZ: number = 0.0;       // +Z = character forward
    @skipSerialize() public wishLocalX: number = 0.0;      // desired local velocity from WASD intent
    @skipSerialize() public wishLocalZ: number = 0.0;
    @skipSerialize() public speedXZ: number = 0.0;
    @skipSerialize() public velY: number = 0.0;
    @skipSerialize() public yawRate: number = 0.0;         // + = turning right, - = turning left
    @skipSerialize() public isLockedOn: boolean = false;
    @skipSerialize() public grounded: boolean = true;
    @skipSerialize() public isExhausted: boolean = false;
    @skipSerialize() public lookAtLocalYaw: number = 0.0;  // target angle relative to facing (-PI..PI)
    @skipSerialize() public hasLookAtTarget: boolean = false;

    // Action montage inputs
    @skipSerialize() public dodging: boolean = false;
    @skipSerialize() public dodgeLocalX: number = 0.0;
    @skipSerialize() public dodgeLocalZ: number = 1.0;
    @skipSerialize() public mantling: boolean = false;
    @skipSerialize() public mantleHigh: boolean = false;
    @skipSerialize() public attackKind: WranglerAttackKind = 'none';
    @skipSerialize() public attackDuration: number = 0.64;
    @skipSerialize() public throwKind: WranglerThrowKind = 'none';
    @skipSerialize() public hitWeight: HitWeight = 'none';
    @skipSerialize() public hitProgress: number = 0.0;

    // Internal Motion Matcher & montage state (also readable by ActionRecorder!)
    @skipSerialize() public activeMode: string = 'none';
    @skipSerialize() public lastSwitchFromClip: string = '';
    @skipSerialize() public lastSwitchToClip: string = '';
    @skipSerialize() public lastSwitchSeekTime: number = 0.0;
    @skipSerialize() public clipSwitchCount: number = 0;
    @skipSerialize() private searchTimer: number = 0.0;
    @skipSerialize() private switchCooldownTimer: number = 0.0;
    @skipSerialize() private activeAttackTag: string = 'none';
    @skipSerialize() private activeHitTag: string = 'none';
    @skipSerialize() private hitVariantCounter: number = 0;
    @skipSerialize() private wasGrounded: boolean = true;
    @skipSerialize() private ungroundedTimer: number = 0.0;
    @skipSerialize() private landTimer: number = 0.0;
    @skipSerialize() private prevTargetVx: number = 0.0;
    @skipSerialize() private prevTargetVz: number = 0.0;

    // Live tracked foot state for Pose Search phase continuity
    @skipSerialize() private footInit: boolean = false;
    @skipSerialize() private lfX: number = 0.09;
    @skipSerialize() private lfY: number = 0.10;
    @skipSerialize() private lfZ: number = 0.0;
    @skipSerialize() private lfVx: number = 0.0;
    @skipSerialize() private lfVz: number = 0.0;
    @skipSerialize() private rfX: number = -0.09;
    @skipSerialize() private rfY: number = 0.10;
    @skipSerialize() private rfZ: number = 0.0;
    @skipSerialize() private rfVx: number = 0.0;
    @skipSerialize() private rfVz: number = 0.0;

    // Smoothed procedural augmentation state
    @skipSerialize() private smoothBank: number = 0.0;
    @skipSerialize() private smoothLookYaw: number = 0.0;
    @skipSerialize() private hasAugOverrides: boolean = false;
    @skipSerialize() private socketsResolved: boolean = false;

    // Scratch math objects (zero per-frame heap allocations!)
    @skipSerialize() private readonly mAcc: Matrix4 = new Matrix4();
    @skipSerialize() private readonly mSpine2: Matrix4 = new Matrix4();
    @skipSerialize() private readonly mSpine3: Matrix4 = new Matrix4();
    @skipSerialize() private readonly mStep: Matrix4 = new Matrix4();
    @skipSerialize() private readonly mOff: Matrix4 = new Matrix4();
    @skipSerialize() private readonly vPos: Vector3 = new Vector3();
    @skipSerialize() private readonly vScale: Vector3 = new Vector3(1.0, 1.0, 1.0);
    @skipSerialize() private readonly vOff: Vector3 = new Vector3();
    @skipSerialize() private readonly qRot: Quaternion = new Quaternion();
    @skipSerialize() private readonly qOff: Quaternion = new Quaternion();
    @skipSerialize() private readonly qDelta: Quaternion = new Quaternion();
    @skipSerialize() private readonly qBaseSpine2: Quaternion = new Quaternion();
    @skipSerialize() private readonly qBaseSpine3: Quaternion = new Quaternion();
    @skipSerialize() private readonly qBaseHead: Quaternion = new Quaternion();
    @skipSerialize() private readonly qAugSpine2: Quaternion = new Quaternion();
    @skipSerialize() private readonly qAugSpine3: Quaternion = new Quaternion();
    @skipSerialize() private readonly qAugHead: Quaternion = new Quaternion();

    public override onPostAnimate(deltaTime: number): void {
        const dt: number = Number.isFinite(deltaTime) && deltaTime > 0.0 ? (deltaTime < 0.1 ? deltaTime : 0.1) : 1.0 / 60.0;
        if (this.getBoneNames().length === 0) return;

        this.resolveCostumeSockets();

        // 1. Clear prior augmentation overrides ONCE before any reads so GlbPlayback.prepare() runs AT MOST ONCE for all reads!
        if (this.hasAugOverrides) {
            this.clearBoneOverride('spine_02');
            this.clearBoneOverride('spine_03');
            this.clearBoneOverride('Head');
            this.hasAugOverrides = false;
        }

        // 2. Step action montages & Pose Search Motion Matching (reads feet only when Pose Search actually fires!)
        this.stepStateAndMotionMatching(dt);

        // 3. Single batched FK pass: computes augmentation + updates Hat / Backpack / Shock Baton sockets in ONE shared spine walk!
        this.applyAugmentationAndSockets(dt);
    }

    private resolveCostumeSockets(): void {
        if (this.socketsResolved) return;
        const n = this.node;
        if (n === null) return;
        for (let i: number = 0; i < n.children.length; i++) {
            const ch = n.children[i]!;
            if (this.hatNode === null && ch.name === 'Costume_SafariHat') this.hatNode = ch;
            else if (this.backpackNode === null && ch.name === 'Costume_Backpack') this.backpackNode = ch;
            else if (this.batonNode === null && ch.name === 'Costume_ShockBaton') this.batonNode = ch;
        }
        this.socketsResolved = true;
    }

    private stepStateAndMotionMatching(dt: number): void {
        // Track airborne duration (0.12s debounce prevents 1-frame floor-seam blips from triggering Jump_Loop@0!)
        if (this.grounded) {
            if (!this.wasGrounded && this.ungroundedTimer >= 0.14) {
                this.landTimer = 0.22;
            }
            this.ungroundedTimer = 0.0;
        } else {
            this.ungroundedTimer += dt;
        }
        this.wasGrounded = this.grounded;
        if (this.landTimer > 0.0) this.landTimer = Math.max(0.0, this.landTimer - dt);

        // 1. Highest priority: Weighted Hit-Stun / Knockdown & Scramble-Up
        if (this.hitWeight !== 'none') {
            this.speed = 1.0;
            if (this.hitWeight === 'heavy') {
                const phaseTag: string = this.hitProgress < 0.46 ? 'heavy_fall' : 'heavy_getup';
                if (this.activeMode !== 'hit' || this.activeHitTag !== phaseTag) {
                    this.activeMode = 'hit';
                    this.activeHitTag = phaseTag;
                    if (phaseTag === 'heavy_fall') {
                        this.speed = 1.6;
                        this.play('Death02', false, 0.08);
                        this.seek(0.10);
                    } else {
                        this.speed = 1.85;
                        this.play('LayToIdle', false, 0.14);
                        this.seek(0.18);
                    }
                }
            } else if (this.hitWeight === 'medium') {
                if (this.activeMode !== 'hit' || this.activeHitTag !== 'medium') {
                    this.activeMode = 'hit';
                    this.activeHitTag = 'medium';
                    this.speed = 1.25;
                    this.play('Hit_Knockback', false, 0.07);
                    this.seek(0.05);
                }
            } else {
                if (this.activeMode !== 'hit' || this.activeHitTag !== 'light') {
                    this.activeMode = 'hit';
                    this.activeHitTag = 'light';
                    this.hitVariantCounter = (this.hitVariantCounter + 1) % 4;
                    const clip: string =
                        this.hitVariantCounter === 0 ? 'Hit_Chest'
                        : (this.hitVariantCounter === 1 ? 'Hit_Shoulder_L'
                        : (this.hitVariantCounter === 2 ? 'Hit_Shoulder_R' : 'Hit_Head'));
                    this.speed = 1.15;
                    this.play(clip, false, 0.06);
                    this.seek(0.04);
                }
            }
            return;
        }
        this.activeHitTag = 'none';

        // 2. Ledge Mantle / Parkour Vault traversal
        if (this.mantling) {
            if (this.activeMode !== 'mantle') {
                this.activeMode = 'mantle';
                this.speed = 1.15;
                this.play(this.mantleHigh ? 'ClimbLedge' : 'ClimbUp_1m', false, 0.10);
            }
            return;
        }

        // 3. Directional Dodge / Roll
        if (this.dodging) {
            if (this.activeMode !== 'dodge') {
                this.activeMode = 'dodge';
                let clip: string = 'Roll';
                let spd: number = 2.6;
                if (Math.abs(this.dodgeLocalX) > Math.abs(this.dodgeLocalZ) * 1.15) {
                    clip = this.dodgeLocalX > 0.0 ? 'Dodge_Left' : 'Dodge_Right';
                    spd = 2.3;
                }
                this.speed = spd;
                this.play(clip, false, 0.07);
                this.seek(0.08);
            }
            return;
        }

        // 4. Timed Monster Hunter-Lite Melee Combo & Heavy Slam (synced frame-for-frame to measured GLB strike peaks!)
        if (this.attackKind !== 'none') {
            if (this.activeMode !== 'attack' || this.activeAttackTag !== this.attackKind) {
                this.activeMode = 'attack';
                this.activeAttackTag = this.attackKind;
                let clip: string = 'Sword_Regular_A';
                let baseClipDur: number = 0.433;
                if (this.attackKind === 'light2') {
                    clip = 'Sword_Regular_B';
                    baseClipDur = 0.533;
                } else if (this.attackKind === 'light3') {
                    clip = 'Sword_Regular_C';
                    baseClipDur = 1.48; // Cuts trailing idle hold past 1.48s; slam lands cleanly at t=0.75s (frac=0.51)!
                } else if (this.attackKind === 'heavy') {
                    clip = 'Sword_Attack'; // True overhead ground slam! Windup 0..0.38s -> ground impact at t=0.54s (frac=0.38)!
                    baseClipDur = 1.42;
                }
                this.speed = clamp(baseClipDur / Math.max(0.25, this.attackDuration), 0.72, 1.75);
                this.play(clip, false, 0.06);
            }
            return;
        }
        this.activeAttackTag = 'none';

        // 5. Gadget Throw / Trap Arming
        if (this.throwKind !== 'none') {
            if (this.activeMode !== 'throw') {
                this.activeMode = 'throw';
                this.speed = this.throwKind === 'trap' ? 2.4 : 2.0;
                this.play(this.throwKind === 'trap' ? 'PickUp_Kneeling' : 'OverhandThrow', false, 0.08);
                this.seek(this.throwKind === 'trap' ? 0.15 : 0.22);
            }
            return;
        }

        // 6. Airborne Jump / Fall (only after true jump upward velocity or >0.12s off ground!)
        if (!this.grounded && (this.velY > 2.2 || this.ungroundedTimer >= 0.12)) {
            if (this.activeMode !== 'air') {
                this.activeMode = 'air';
                this.speed = 1.25;
                this.play('Jump_Loop', true, 0.12);
                this.seek(0.10);
            }
            return;
        }

        // Brief touchdown knee-absorb when landing at low speed
        if (this.landTimer > 0.0 && this.speedXZ < 2.5) {
            if (this.activeMode !== 'land') {
                this.activeMode = 'land';
                this.speed = 1.8;
                this.play('Jump_Land', false, 0.08);
            }
            return;
        }

        // 7. POSE SEARCH MOTION MATCHING (Free Locomotion + 8-Way Lock-On Strafe + Turn Leans + Exhausted Idle!)
        const enteringLoco: boolean = this.activeMode !== 'loco';
        this.activeMode = 'loco';
        const wishSpd: number = Math.sqrt(this.wishLocalX * this.wishLocalX + this.wishLocalZ * this.wishLocalZ);
        const effSpd: number = Math.max(this.speedXZ, wishSpd * 0.85);
        this.speed = effSpd > 6.4 ? 1.12 : 1.0;

        this.searchTimer -= dt;
        if (this.switchCooldownTimer > 0.0) {
            this.switchCooldownTimer = Math.max(0.0, this.switchCooldownTimer - dt);
        }

        const curClip: string = this.currentClip;
        const isCurrentlyIdle: boolean = curClip === 'Idle_Loop' || curClip === 'Idle_Tired_Loop' || curClip === '';
        // Intent-driven starts/stops: NEVER dip into Idle_Loop while the player is actively holding WASD!
        const startingFromIdle: boolean = isCurrentlyIdle && (wishSpd > 0.5 || this.speedXZ > 0.65);
        const stoppingToIdle: boolean = !isCurrentlyIdle && wishSpd < 0.25 && this.speedXZ < 0.45;

        const canSearch: boolean = enteringLoco || startingFromIdle || stoppingToIdle
            || (this.switchCooldownTimer <= 0.0 && this.searchTimer <= 0.0);
        if (canSearch) {
            this.sampleLiveFootFeatures(Math.max(dt, this.searchInterval));
            this.searchTimer = this.searchInterval;
            this.prevTargetVx = this.localVelX;
            this.prevTargetVz = this.localVelZ;
            this.runPoseSearch(enteringLoco || startingFromIdle, wishSpd);
        }
    }

    /** Core UE5-style Pose Search over baked 20Hz locomotion frames (with phase-locked Jog switching!) */
    private runPoseSearch(forceImmediate: boolean, wishSpd: number): void {
        // Blend predicted WASD intent (65%) with current momentum (35%) so rapid direction swaps never dip into Walk/Idle!
        let tVx: number = this.localVelX * 0.35 + this.wishLocalX * 0.65;
        let tVz: number = this.localVelZ * 0.35 + this.wishLocalZ * 0.65;
        if (!this.isLockedOn && wishSpd > 0.5) {
            // In free-run mode (character curves toward travel dir), project speed onto forward + yawRate for smooth leaning!
            tVx = 0.0;
            tVz = Math.max(this.speedXZ, wishSpd);
        }
        const tYaw: number = clamp(this.yawRate, -2.6, 2.6);
        const tExh: number = this.isExhausted && wishSpd < 0.25 && this.speedXZ < 0.8 ? 1.0 : 0.0;

        const curClip: string = this.currentClip;
        const curTime: number = this.animationTime;
        const curDur: number = this.animationDuration;

        let bestIdx: number = 0;
        let bestCost: number = 1e9;

        for (let i: number = 0; i < MOTION_DB_COUNT; i++) {
            const o: number = i * MOTION_DB_STRIDE;
            const clipIdx: number = MOTION_DB_DATA[o]!;
            const time: number = MOTION_DB_DATA[o + 1]!;
            const vx: number = MOTION_DB_DATA[o + 2]!;
            const vz: number = MOTION_DB_DATA[o + 3]!;
            const yr: number = MOTION_DB_DATA[o + 4]!;
            const exh: number = MOTION_DB_DATA[o + 5]!;

            const dvx: number = vx - tVx;
            const dvz: number = vz - tVz;
            const dyr: number = yr - tYaw;
            const dexh: number = exh - tExh;

            // Trajectory velocity + stronger yaw-lean weight (1.65) so carving a turn cleanly selects Jog_Fwd_LeanL/R!
            let cost: number =
                (dvx * dvx + dvz * dvz) * 1.35 +
                dyr * dyr * 1.65 +
                dexh * dexh * 6.0;

            // Live Left & Right Foot Position + Velocity Phase Continuity Cost
            const dLfX: number = MOTION_DB_DATA[o + 6]! - this.lfX;
            const dLfY: number = MOTION_DB_DATA[o + 7]! - this.lfY;
            const dLfZ: number = MOTION_DB_DATA[o + 8]! - this.lfZ;
            const dLfVx: number = MOTION_DB_DATA[o + 9]! - this.lfVx;
            const dLfVz: number = MOTION_DB_DATA[o + 10]! - this.lfVz;

            const dRfX: number = MOTION_DB_DATA[o + 11]! - this.rfX;
            const dRfY: number = MOTION_DB_DATA[o + 12]! - this.rfY;
            const dRfZ: number = MOTION_DB_DATA[o + 13]! - this.rfZ;
            const dRfVx: number = MOTION_DB_DATA[o + 14]! - this.rfVx;
            const dRfVz: number = MOTION_DB_DATA[o + 15]! - this.rfVz;

            cost +=
                (dLfX * dLfX + dLfY * dLfY + dLfZ * dLfZ + dRfX * dRfX + dRfY * dRfY + dRfZ * dRfZ) * 4.5 +
                (dLfVx * dLfVx + dLfVz * dLfVz + dRfVx * dRfVx + dRfVz * dRfVz) * 0.28;

            // Continuing-pose bias prevents chattering when already playing the optimal clip smoothly
            if (!forceImmediate && MOTION_CLIPS[clipIdx] === curClip) {
                const dtDiff: number = Math.abs(time - curTime);
                if (dtDiff < 0.22) {
                    cost -= 1.45;
                } else {
                    cost -= 0.50;
                }
            }

            if (cost < bestCost) {
                bestCost = cost;
                bestIdx = i;
            }
        }

        const bo: number = bestIdx * MOTION_DB_STRIDE;
        const bestClip: string = MOTION_CLIPS[MOTION_DB_DATA[bo]!] ?? 'Idle_Loop';
        let bestTime: number = MOTION_DB_DATA[bo + 1]!;

        // Only cross-fade when actually changing clips or recovering from an action montage!
        if (forceImmediate || bestClip !== curClip) {
            // All 10 Jog_*_Loop clips share an exact 0.93s synced stride cycle — preserve stride phase directly for ZERO hang!
            const bothJog: boolean = curClip.startsWith('Jog_') && bestClip.startsWith('Jog_');
            if (bothJog && curDur > 0.1) {
                bestTime = curTime;
            } else if ((curClip === 'Idle_Loop' || curClip === 'Idle_Tired_Loop') && bestClip !== 'Idle_Loop' && bestClip !== 'Idle_Tired_Loop' && bestTime < 0.08) {
                bestTime = 0.10;
            }
            const blendSec: number = bothJog ? 0.06 : this.matchBlendSeconds;
            this.lastSwitchFromClip = curClip;
            this.lastSwitchToClip = bestClip;
            this.lastSwitchSeekTime = bestTime;
            this.clipSwitchCount++;
            this.switchCooldownTimer = this.minSwitchCooldown;
            this.play(bestClip, true, blendSec);
            this.seek(bestTime);
        }
    }

    /**
     * Single batched pass:
     * 1) Reads base bone transforms from ONE GlbPlayback.prepare()
     * 2) Computes additive posture / turn-banking / locked-target look-at rotations
     * 3) Walks shared spine FK ONCE to update Backpack (spine_02), Safari Hat (Head), and Shock Baton (hand_r)
     * 4) Writes bone overrides at the end (eliminates 5x redundant prepare() calls per frame!)
     */
    private applyAugmentationAndSockets(dt: number): void {
        const allowAug: boolean = this.hitWeight === 'none' && !this.dodging && !this.mantling;
        // Lean naturally INTO the turn (negative Z-roll banks into visual right when +yawRate > 0!)
        const targetBank: number = allowAug && this.speedXZ > 1.2
            ? clamp(-this.yawRate * 0.14 * this.turnBankStrength, -0.26, 0.26)
            : 0.0;
        const targetLook: number = allowAug && this.hasLookAtTarget
            ? clamp(this.lookAtLocalYaw, -1.15, 1.15) * this.lookAtWeight
            : 0.0;

        const a: number = 1.0 - Math.exp(-10.0 * dt);
        this.smoothBank += (targetBank - this.smoothBank) * a;
        this.smoothLookYaw += (targetLook - this.smoothLookYaw) * a;

        const useSpine2Aug: boolean = allowAug && (Math.abs(this.postureSlouch) > 0.005 || Math.abs(this.smoothBank) > 0.005);
        const useLookAug: boolean = allowAug && Math.abs(this.smoothLookYaw) > 0.01;

        // Shared FK base: root -> pelvis -> spine_01 -> spine_02
        const tRoot = this.getBoneTransform('root');
        const tPelvis = this.getBoneTransform('pelvis');
        const tSpine1 = this.getBoneTransform('spine_01');
        const tSpine2 = this.getBoneTransform('spine_02');
        const tSpine3 = this.getBoneTransform('spine_03');
        if (tRoot === null || tPelvis === null || tSpine1 === null || tSpine2 === null || tSpine3 === null) return;

        this.qBaseSpine2.copy(tSpine2.rotation);
        this.qAugSpine2.copy(this.qBaseSpine2);
        if (useSpine2Aug) {
            this.qDelta.setFromAxisAngle(AXIS_X, this.postureSlouch);
            this.qOff.setFromAxisAngle(AXIS_Z, this.smoothBank);
            this.qDelta.multiply(this.qOff);
            this.qAugSpine2.multiply(this.qDelta).normalize();
        }

        this.qBaseSpine3.copy(tSpine3.rotation);
        this.qAugSpine3.copy(this.qBaseSpine3);
        if (useLookAug) {
            this.qDelta.setFromAxisAngle(AXIS_Y, this.smoothLookYaw * 0.35);
            this.qAugSpine3.multiply(this.qDelta).normalize();
        }

        // Compose shared spine matrices up to spine_02 & spine_03
        this.mAcc.compose(tRoot.translation, tRoot.rotation, tRoot.scale);
        this.mStep.compose(tPelvis.translation, tPelvis.rotation, tPelvis.scale);
        this.mAcc.multiply(this.mStep);
        this.mStep.compose(tSpine1.translation, tSpine1.rotation, tSpine1.scale);
        this.mAcc.multiply(this.mStep);
        this.mStep.compose(tSpine2.translation, this.qAugSpine2, tSpine2.scale);
        this.mAcc.multiply(this.mStep);
        this.mSpine2.copy(this.mAcc);

        this.mStep.compose(tSpine3.translation, this.qAugSpine3, tSpine3.scale);
        this.mSpine3.copy(this.mSpine2).multiply(this.mStep);

        // Socket 1: Wrangler Backpack on spine_02
        if (this.backpackNode !== null && !this.backpackNode.destroyed) {
            this.mAcc.copy(this.mSpine2);
            this.vOff.set(0.0, 0.055, -0.075);
            this.qOff.identity();
            this.applySocketToNode(this.backpackNode);
        }

        // Socket 2: Safari Hat on Head (continues from mSpine3 -> neck_01 -> Head!)
        const tNeck = this.getBoneTransform('neck_01');
        const tHead = this.getBoneTransform('Head');
        if (tNeck !== null && tHead !== null) {
            this.qBaseHead.copy(tHead.rotation);
            this.qAugHead.copy(this.qBaseHead);
            if (useLookAug) {
                this.qDelta.setFromAxisAngle(AXIS_Y, this.smoothLookYaw * 0.65);
                this.qAugHead.multiply(this.qDelta).normalize();
            }
            if (this.hatNode !== null && !this.hatNode.destroyed) {
                this.mAcc.copy(this.mSpine3);
                this.mStep.compose(tNeck.translation, tNeck.rotation, tNeck.scale);
                this.mAcc.multiply(this.mStep);
                this.mStep.compose(tHead.translation, this.qAugHead, tHead.scale);
                this.mAcc.multiply(this.mStep);
                this.vOff.set(0.0, 0.185, 0.005);
                this.qOff.identity();
                this.applySocketToNode(this.hatNode);
            }
        }

        // Socket 3: Shock Baton on hand_r (continues from mSpine3 -> clavicle_r -> upperarm_r -> lowerarm_r -> hand_r!)
        if (this.batonNode !== null && !this.batonNode.destroyed) {
            const tClav = this.getBoneTransform('clavicle_r');
            const tUp = this.getBoneTransform('upperarm_r');
            const tLo = this.getBoneTransform('lowerarm_r');
            const tHand = this.getBoneTransform('hand_r');
            if (tClav !== null && tUp !== null && tLo !== null && tHand !== null) {
                this.mAcc.copy(this.mSpine3);
                this.mStep.compose(tClav.translation, tClav.rotation, tClav.scale);
                this.mAcc.multiply(this.mStep);
                this.mStep.compose(tUp.translation, tUp.rotation, tUp.scale);
                this.mAcc.multiply(this.mStep);
                this.mStep.compose(tLo.translation, tLo.rotation, tLo.scale);
                this.mAcc.multiply(this.mStep);
                this.mStep.compose(tHand.translation, tHand.rotation, tHand.scale);
                this.mAcc.multiply(this.mStep);
                // wrangler_baton.glb extends along +Z (matches hand_r +Z forward out of the fist!)
                this.vOff.set(0.0, 0.085, -0.06);
                this.qOff.setFromAxisAngle(AXIS_X, -0.18);
                this.applySocketToNode(this.batonNode);
            }
        }

        // Finally commit batched bone overrides ONCE at end of onPostAnimate (no mid-frame prepare() thrashing!)
        if (useSpine2Aug) {
            this.setBoneRotation('spine_02', this.qAugSpine2);
            this.hasAugOverrides = true;
        }
        if (useLookAug) {
            this.setBoneRotation('spine_03', this.qAugSpine3);
            if (tHead !== null) this.setBoneRotation('Head', this.qAugHead);
            this.hasAugOverrides = true;
        }
    }

    private sampleLiveFootFeatures(dt: number): void {
        if (!this.evalChainWorld(CHAIN_PELVIS)) return;
        const px: number = this.mAcc.elements[12]!;
        const pz: number = this.mAcc.elements[14]!;

        if (!this.evalChainWorld(CHAIN_FOOT_L)) return;
        const nlfx: number = this.mAcc.elements[12]! - px;
        const nlfy: number = this.mAcc.elements[13]!;
        const nlfz: number = this.mAcc.elements[14]! - pz;

        if (!this.evalChainWorld(CHAIN_FOOT_R)) return;
        const nrfx: number = this.mAcc.elements[12]! - px;
        const nrfy: number = this.mAcc.elements[13]!;
        const nrfz: number = this.mAcc.elements[14]! - pz;

        if (this.footInit && dt > 1e-4) {
            const invDt: number = 1.0 / dt;
            const blend: number = 1.0 - Math.exp(-16.0 * dt);
            this.lfVx += ((nlfx - this.lfX) * invDt - this.lfVx) * blend;
            this.lfVz += ((nlfz - this.lfZ) * invDt - this.lfVz) * blend;
            this.rfVx += ((nrfx - this.rfX) * invDt - this.rfVx) * blend;
            this.rfVz += ((nrfz - this.rfZ) * invDt - this.rfVz) * blend;
        }
        this.lfX = nlfx; this.lfY = nlfy; this.lfZ = nlfz;
        this.rfX = nrfx; this.rfY = nrfy; this.rfZ = nrfz;
        this.footInit = true;
    }

    /** Multiplies local GlbNodeTransform matrices down a bone chain into `this.mAcc` (model space!). */
    private evalChainWorld(chain: readonly string[]): boolean {
        this.mAcc.identity();
        for (let i: number = 0; i < chain.length; i++) {
            const bt = this.getBoneTransform(chain[i]!);
            if (bt === null) return false;
            this.mStep.compose(bt.translation, bt.rotation, bt.scale);
            this.mAcc.multiply(this.mStep);
        }
        return true;
    }

    /** Computes the live 3D world position of the Shock Baton's glowing stun-head tip (local Z = 1.00). */
    public getBatonHeadWorldPos(out: Vector3): boolean {
        const baton = this.batonNode;
        if (baton === null || baton.destroyed) return false;
        out.set(0.0, 0.0, 1.00).applyMatrix4(baton.transform.worldMatrix);
        return true;
    }

    private applySocketToNode(target: Node): void {
        this.vScale.set(1.0, 1.0, 1.0);
        this.mOff.compose(this.vOff, this.qOff, this.vScale);
        this.mStep.copy(this.mAcc).multiply(this.mOff);
        this.mStep.decompose(this.vPos, this.qRot, this.vScale);
        target.transform.position.copy(this.vPos);
        target.transform.rotation.copy(this.qRot);
    }
}
