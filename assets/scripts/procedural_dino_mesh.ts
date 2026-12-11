import { AnimatedMesh3D } from '@engine/component/animated_mesh_3d';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import { CreatureSnapshot } from './dino_snapshot';

const HIND_L_UPPER: string = 'hind.L.upper';
const HIND_L_LOWER: string = 'hind.L.lower';
const HIND_L_FOOT: string  = 'hind.L.foot';
const HIND_R_UPPER: string = 'hind.R.upper';
const HIND_R_LOWER: string = 'hind.R.lower';
const HIND_R_FOOT: string  = 'hind.R.foot';
const FORE_L_UPPER: string = 'fore.L.upper';
const FORE_L_LOWER: string = 'fore.L.lower';
const FORE_L_FOOT: string  = 'fore.L.foot';
const FORE_R_UPPER: string = 'fore.R.upper';
const FORE_R_LOWER: string = 'fore.R.lower';
const FORE_R_FOOT: string  = 'fore.R.foot';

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
 * Species-agnostic GPU-skinned procedural dinosaur animator built on Gate's AnimatedMesh3D.
 * Discovers bones dynamically by shared naming contract (`hips`, `spine.*`, `neck.*`,
 * `head`, `jaw`, `crest.*`, `tail.*`, `hind.L/R.*`, `fore.L/R.*`) and synthesizes:
 * - Biped & Quadruped gait cycles + hip bob/pitch
 * - Grazing dip & nibbling jaw
 * - Head/neck look-at tracking & roar/warning jaw open
 * - Coiled charge wind-up telegraph
 * - Phase-delayed tail & crest secondary motion
 * - Stamina exhaustion droop & faint collapse
 */
@serializable()
export class ProceduralDinoMesh extends AnimatedMesh3D {
    @property({ group: 'Rig' }) public isQuadruped: boolean = false;
    @property({ group: 'Rig' }) public strideFrequency: number = 1.15;
    @property({ group: 'Rig' }) public legSwingMax: number = 0.62;
    @property({ group: 'Rig' }) public bobAmplitude: number = 0.06;

    @skipSerialize() public readonly snapshot: CreatureSnapshot = new CreatureSnapshot();

    // Shared active-camera viewer state updated once per frame by GameManager for distance/frustum animation LOD!
    @skipSerialize() public static viewerX: number = 0.0;
    @skipSerialize() public static viewerZ: number = 0.0;
    @skipSerialize() public static viewerFwdX: number = 0.0;
    @skipSerialize() public static viewerFwdZ: number = 1.0;
    @skipSerialize() public static hasViewer: boolean = false;
    @skipSerialize() public static frameIndex: number = 0;

    public static setViewer(x: number, z: number, fwdX: number, fwdZ: number): void {
        ProceduralDinoMesh.viewerX = x;
        ProceduralDinoMesh.viewerZ = z;
        ProceduralDinoMesh.viewerFwdX = fwdX;
        ProceduralDinoMesh.viewerFwdZ = fwdZ;
        ProceduralDinoMesh.hasViewer = true;
    }

    public static tickFrame(): void {
        ProceduralDinoMesh.frameIndex = (ProceduralDinoMesh.frameIndex + 1) & 0x7fffffff;
    }

    private bonesDiscovered: boolean = false;
    private hasInitialPose: boolean = false;
    private skippedDt: number = 0.0;
    private spineBones: string[] = [];
    private neckBones: string[] = [];
    private tailBones: string[] = [];
    private crestBones: string[] = [];
    private hasHead: boolean = false;
    private hasJaw: boolean = false;
    private hasHips: boolean = false;
    private hasForeFoot: boolean = false;
    private hipsRestPos: Vector3 = new Vector3();

    private gaitPhase: number = 0.0;
    private breathPhase: number = 0.0;
    private grazeBlend: number = 0.0;
    private warnBlend: number = 0.0;
    private chargeBlend: number = 0.0;
    private faintBlend: number = 0.0;
    private smoothedLookYaw: number = 0.0;
    private smoothedTurnSway: number = 0.0;

    private readonly qA: Quaternion = new Quaternion();
    private readonly qB: Quaternion = new Quaternion();
    private readonly qC: Quaternion = new Quaternion();
    private readonly vPos: Vector3 = new Vector3();

    public override update(deltaTime: number): void {
        const dt: number = Number.isFinite(deltaTime) && deltaTime > 0.0 ? (deltaTime < 0.1 ? deltaTime : 0.1) : 1.0 / 60.0;
        if (!this.bonesDiscovered) {
            this.discoverBones();
            if (!this.bonesDiscovered) return;
        }
        // Always synthesize at least one posed frame on startup so distant silhouettes never freeze in bind pose.
        if (this.hasInitialPose && ProceduralDinoMesh.hasViewer) {
            const snap = this.snapshot;
            const dx: number = snap.posX - ProceduralDinoMesh.viewerX;
            const dz: number = snap.posZ - ProceduralDinoMesh.viewerZ;
            const dSq: number = dx * dx + dz * dz;
            // Dot with camera forward to detect dinos cleanly behind the camera (> 28m away)
            const behindCam: boolean = dSq > 784.0
                && (dx * ProceduralDinoMesh.viewerFwdX + dz * ProceduralDinoMesh.viewerFwdZ) < -0.25 * Math.sqrt(dSq);

            // Very far (>280m) or far behind camera (>110m): skip bone updates completely (0 sin/cos, 0 GPU skin upload!)
            if (dSq >= 78400.0 || (behindCam && dSq >= 12100.0)) {
                this.skippedDt = Math.min(0.25, this.skippedDt + dt);
                return;
            }
            const slot: number = snap.netId & 0xFF;
            const frame: number = ProceduralDinoMesh.frameIndex;
            // Far (165m..280m) or mid behind camera (55m..110m): throttle to ~5 Hz (every 12th frame staggered by netId)
            if (dSq >= 27225.0 || (behindCam && dSq >= 3025.0)) {
                if (((frame + slot) % 12) !== 0 && this.skippedDt < 0.20) {
                    this.skippedDt += dt;
                    return;
                }
            } else if (dSq >= 7225.0) {
                // Mid-range (85m..165m): throttle to ~15 Hz (every 4th frame staggered by netId)
                if (((frame + slot) & 3) !== 0 && this.skippedDt < 0.068) {
                    this.skippedDt += dt;
                    return;
                }
            }
        }
        const effDt: number = Math.min(0.25, dt + this.skippedDt);
        this.skippedDt = 0.0;
        this.hasInitialPose = true;
        // ProceduralDinoMesh drives all bones via procedural overrides; skip redundant clip-player advance & pose directly!
        this.onPostAnimate(effDt);
    }

    public override onPostAnimate(deltaTime: number): void {
        const dt: number = Number.isFinite(deltaTime) && deltaTime > 0.0 ? (deltaTime < 0.25 ? deltaTime : 0.25) : 1.0 / 60.0;
        if (!this.bonesDiscovered) {
            this.discoverBones();
            if (!this.bonesDiscovered) return;
        }

        const snap = this.snapshot;
        const speed: number = snap.speed;
        const refSpeed: number = this.isQuadruped ? 7.5 : 10.5;
        const rawFrac: number = clamp(speed / refSpeed, 0.0, 1.35);
        // Root-curve amplitude so slow/medium patrols (e.g. Triceratops at 2.6 m/s) still take full, weighty strides!
        const walkStart: number = clamp((speed - 0.12) / 0.55, 0.0, 1.0);
        const moveFrac: number = walkStart * clamp(Math.sqrt(rawFrac), 0.0, 1.18);
        const sprintFrac: number = clamp((speed - (this.isQuadruped ? 5.0 : 6.0)) / 5.5, 0.0, 1.0);
        const staminaFrac: number = snap.maxStamina > 1.0 ? clamp(snap.stamina / snap.maxStamina, 0.0, 1.0) : 1.0;
        const fatigue: number = 1.0 - staminaFrac;

        const st = snap.behaviorState;
        const ap: number = clamp(snap.attackProgress, 0.0, 1.0);
        const isBiteWind: boolean = st === 'bite_windup';
        const isBite: boolean = st === 'bite';
        const isClawWind: boolean = st === 'claw_windup';
        const isClaw: boolean = st === 'claw_swipe';
        const isJumpWind: boolean = st === 'jump_windup';
        const isJump: boolean = st === 'jump_attack';

        // Smooth posture blend weights (never nose-down walk: only dip head to graze/drink when stationary!)
        const blendRate: number = 1.0 - Math.exp(-7.0 * dt);
        const targetGraze: number = (st === 'graze' && speed < 0.35) ? 1.0 : 0.0;
        const targetWarn: number = (st === 'warn' || st === 'pounce_windup' || isBiteWind || isClawWind || isJumpWind) ? 1.0 : 0.0;
        const targetCharge: number = (st === 'charge_windup' || st === 'charge' || st === 'pounce' || isBite || isClaw || isJump) ? 1.0 : 0.0;
        const targetFaint: number = st === 'fainted' ? 1.0 : 0.0;
        const recoil: number = clamp(snap.hitRecoil, 0.0, 1.0);
        const snareShake: number = snap.snared ? Math.sin(this.breathPhase * 7.5) * 0.22 : 0.0;
        const recoverDroop: number = st === 'recover' ? 0.35 : 0.0;
        // Ground-fainted stirring ramp: peaceful nap 0..35%, then visibly twitching & trying to rise 35..100%!
        const wakeP: number = this.faintBlend > 0.5 ? clamp((snap.faintWakeProgress - 0.35) / 0.65, 0.0, 1.0) : 0.0;
        const stirWave: number = wakeP * Math.sin(this.breathPhase * (4.2 + wakeP * 4.5));
        const stirKick: number = wakeP * Math.sin(this.breathPhase * (5.5 + wakeP * 5.0));

        this.grazeBlend += (targetGraze - this.grazeBlend) * blendRate;
        this.warnBlend += (targetWarn - this.warnBlend) * blendRate;
        this.chargeBlend += (targetCharge - this.chargeBlend) * blendRate;
        this.faintBlend += (targetFaint - this.faintBlend) * blendRate;

        // Physics-matched gait angular velocity (zero foot-skating at slow strolls, trots & sprints!)
        const effLegSwing: number = this.legSwingMax * moveFrac;
        const estLegLen: number = this.isQuadruped ? 1.05 : 1.32;
        const cycleMeters: number = Math.max(0.75, 4.0 * estLegLen * Math.sin(Math.min(1.15, Math.max(0.18, effLegSwing))));
        const freqScale: number = this.strideFrequency / (this.isQuadruped ? 1.05 : 1.35);
        const speedCycle: number = speed > 0.12 ? ((speed / cycleMeters) * (Math.PI * 2.0) * freqScale) : 0.0;
        this.gaitPhase += speedCycle * dt;
        this.breathPhase += (2.2 + fatigue * 2.5 + moveFrac * 1.8) * dt;
        this.smoothedTurnSway += (clamp(-snap.yawRate * 0.25, -0.35, 0.35) - this.smoothedTurnSway) * (1.0 - Math.exp(-8.0 * dt));

        // Compute relative head look-at yaw toward target (e.g. Safari Rig)
        let targetLookYaw: number = 0.0;
        if (snap.hasLookTarget && this.faintBlend < 0.5) {
            const dx: number = snap.lookTargetX - snap.posX;
            const dz: number = snap.lookTargetZ - snap.posZ;
            if (dx * dx + dz * dz > 0.25) {
                const worldToTarget: number = Math.atan2(dx, dz);
                targetLookYaw = clamp(wrapAngle(worldToTarget - snap.yaw), -0.85, 0.85);
            }
        }
        this.smoothedLookYaw += (targetLookYaw - this.smoothedLookYaw) * (1.0 - Math.exp(-7.0 * dt));

        // Hoist shared gait & breath trig once per tick (eliminates ~15 redundant sin/cos FFI calls per active dino!)
        const sinGait: number = Math.sin(this.gaitPhase);
        const cosGait: number = Math.cos(this.gaitPhase);
        const sinGait2: number = 2.0 * sinGait * cosGait;
        const cosGait2: number = cosGait * cosGait - sinGait * sinGait;
        const sinBreath: number = Math.sin(this.breathPhase);
        const cosBreath: number = Math.cos(this.breathPhase);
        const sinAttackPi: number = (isBite || isJump) ? Math.sin(ap * Math.PI) : 0.0;

        // 1. Hips vertical bounce, stride pitch/roll/counter-yaw, and faint collapse
        if (this.hasHips) {
            // Double-frequency vertical bounce: drops slightly at mid-stance (cos(2*phase) > 0), springs up at push-off!
            const bounce: number = -cosGait2 * this.bobAmplitude * moveFrac * (1.0 + sprintFrac * 0.45);
            const breathBob: number = sinBreath * 0.014;
            const collapseY: number = -this.hipsRestPos.y * (0.62 - wakeP * 0.14) * this.faintBlend;
            let crouchY: number = 0.0;
            if (st === 'charge_windup' || st === 'pounce_windup') crouchY = -0.18 * (this.chargeBlend + this.warnBlend);
            else if (isJumpWind) crouchY = -0.28 * ap;
            else if (isBiteWind) crouchY = -0.10 * ap;
            else if (isClawWind) crouchY = 0.08 * ap;
            const grazeCrouchY: number = -this.grazeBlend * (this.isQuadruped ? 0.05 : 0.16);
            this.vPos.set(this.hipsRestPos.x, this.hipsRestPos.y + bounce + breathBob + collapseY + crouchY + grazeCrouchY, this.hipsRestPos.z);
            this.setBoneTranslation('hips', this.vPos);

            // Dynamic forward sprint lean + stride pitch + weighty hip roll & yaw sway + distinct attack poses!
            const sprintLean: number = this.isQuadruped ? (sprintFrac * 0.08) : (sprintFrac * 0.22);
            let atkHipPitch: number = 0.0;
            let atkHipYaw: number = 0.0;
            if (isClawWind) { atkHipPitch = -0.34 * ap; atkHipYaw = 0.35 * ap; }
            else if (isClaw) { atkHipPitch = -0.18 + 0.42 * ap; atkHipYaw = 0.35 - 0.95 * ap; }
            else if (isJumpWind) { atkHipPitch = 0.26 * ap; }
            else if (isJump) { atkHipPitch = -0.25 + 0.45 * ap; }
            else if (isBite) { atkHipPitch = 0.24 * sinAttackPi; }

            const hipPitch: number = sinGait2 * (this.isQuadruped ? 0.05 : 0.075) * moveFrac
                + sprintLean + this.grazeBlend * (this.isQuadruped ? 0.12 : 0.18) + this.chargeBlend * 0.10 + atkHipPitch - recoil * 0.28 + stirWave * 0.14;
            const hipRoll: number = sinGait * (this.isQuadruped ? 0.085 : 0.070) * moveFrac
                + snareShake * 0.65 + (1.25 - wakeP * 0.26 + stirWave * 0.16) * this.faintBlend;
            const hipYaw: number = sinGait * (this.isQuadruped ? 0.065 : 0.085) * moveFrac + snareShake + stirWave * 0.18 + atkHipYaw;
            this.composeEuler(hipPitch, hipYaw, hipRoll, this.qA);
            this.setBoneRotation('hips', this.qA);
        }

        // 2. Spine breathing, counter-twist & forward lunge / grazing flex / hit flinch
        const spineCount: number = this.spineBones.length;
        const spineBreathAmp: number = 0.02 + fatigue * 0.025;
        const spineStrideAmp: number = (this.isQuadruped ? 0.04 : 0.055) * moveFrac;
        const spineBasePitch: number = this.grazeBlend * (this.isQuadruped ? 0.12 : 0.09)
            + this.chargeBlend * 0.08 + recoverDroop * 0.25 - this.warnBlend * 0.08 - recoil * 0.24;
        const spineYaw: number = this.smoothedTurnSway * 0.22 - sinGait * (this.isQuadruped ? 0.08 : 0.06) * moveFrac - snareShake * 0.5;
        for (let i: number = 0; i < spineCount; i++) {
            const bName = this.spineBones[i]!;
            const pitch: number = (i === 0 ? sinBreath : (sinBreath * 0.8776 + cosBreath * 0.4794)) * spineBreathAmp
                + (i === 0 ? cosGait2 : (cosGait2 * 0.8776 + sinGait2 * 0.4794)) * spineStrideAmp
                + spineBasePitch;
            this.composeEuler(pitch, spineYaw, 0.0, this.qA);
            this.setBoneRotation(bName, this.qA);
        }

        // 3. Neck chain: hinge forward-and-down from neck base (neck.01) while keeping mid/upper neck straight & reaching out!
        const neckCount: number = this.neckBones.length;
        const neckFrac: number = 1.0 / (neckCount > 0 ? neckCount : 1);
        const neckNibbleBase: number = this.grazeBlend > 0.02 ? (this.grazeBlend * Math.sin(this.breathPhase * 2.6) * 0.08) : 0.0;
        const neckStrideBob: number = (sinGait2 * 0.8253 - cosGait2 * 0.5646) * (this.isQuadruped ? 0.06 : 0.09) * moveFrac * neckFrac;
        const neckCommonPitch: number = neckStrideBob
            + moveFrac * (this.isQuadruped ? 0.10 : 0.18) * neckFrac
            - this.warnBlend * 0.22 * neckFrac
            + this.chargeBlend * 0.34 * neckFrac
            + (fatigue * 0.22 + recoverDroop * 0.45) * neckFrac
            + (isBiteWind ? (-0.52 * ap * neckFrac) : (isBite ? (0.68 * sinAttackPi * neckFrac) : 0.0))
            - recoil * 0.42 * neckFrac - wakeP * 0.35 * neckFrac + stirWave * 0.28 * neckFrac;
        const neckYaw: number = this.smoothedLookYaw * 0.55 * neckFrac + this.smoothedTurnSway * 0.25 * neckFrac + snareShake * 0.8 * neckFrac + stirWave * 0.45 * neckFrac;
        for (let i: number = 0; i < neckCount; i++) {
            const bName = this.neckBones[i]!;
            // Biped (Gallimimus/Raptor): base joint (neck.01) hinges down toward grass; upper segments stay extended forward (never curling into chest!)
            let segGrazePitch: number = 0.0;
            if (this.isQuadruped) {
                segGrazePitch = this.grazeBlend * 0.78 * neckFrac;
            } else if (i === 0) {
                segGrazePitch = this.grazeBlend * 1.18;
            } else if (i === 1) {
                segGrazePitch = this.grazeBlend * 0.06;
            } else {
                segGrazePitch = this.grazeBlend * -0.14;
            }
            this.composeEuler(neckCommonPitch + segGrazePitch + (i === 0 ? neckNibbleBase : neckNibbleBase * 0.25), neckYaw, 0.0, this.qA);
            this.setBoneRotation(bName, this.qA);
        }

        // 4. Head look-at + jaw roar/bark/nibble/hit flinch
        if (this.hasHead) {
            const headPeckBob: number = this.grazeBlend > 0.02 ? (this.grazeBlend * Math.sin(this.breathPhase * 2.8 + 0.6) * 0.10) : 0.0;
            const headPitch: number = sinBreath * 0.025
                - (sinGait2 * 0.9211 - cosGait2 * 0.3894) * 0.05 * moveFrac
                + this.grazeBlend * (this.isQuadruped ? 0.18 : -0.16)
                + headPeckBob
                - this.warnBlend * 0.12
                + this.chargeBlend * 0.18
                + fatigue * 0.15
                + recoverDroop * 0.25
                - recoil * 0.35;
            const headYaw: number = this.smoothedLookYaw * 0.45 - snareShake * 0.6;
            this.composeEuler(headPitch, headYaw, 0.0, this.qA);
            this.setBoneRotation('head', this.qA);
        }
        if (this.hasJaw) {
            let jawOpen: number = 0.04 + Math.max(0.0, sinBreath) * 0.04 * (0.3 + fatigue + recoverDroop);
            if (this.warnBlend > 0.1) jawOpen += this.warnBlend * (0.30 + 0.10 * Math.sin(this.breathPhase * 3.0));
            if (this.grazeBlend > 0.1) jawOpen += this.grazeBlend * Math.abs(Math.sin(this.breathPhase * 3.2)) * 0.16;
            if (st === 'flank' || st === 'pounce' || isJump || isClaw) jawOpen += 0.24;
            if (isBiteWind) jawOpen = 0.62 * ap;
            else if (isBite) jawOpen = Math.max(0.02, 0.62 * (1.0 - sinAttackPi));
            if (recoil > 0.05) jawOpen += recoil * 0.45;
            if (snap.snared) jawOpen += 0.24;
            this.setAxisX(jawOpen, this.qA);
            this.setBoneRotation('jaw', this.qA);
        }

        // 5. Crest secondary motion (feather plume / frill flutter)
        if (this.crestBones.length > 0) {
            const crestPitch: number = -0.06 * moveFrac - this.warnBlend * 0.18 + sinGait2 * 0.06 * moveFrac;
            const crestYaw: number = -this.smoothedTurnSway * 0.35;
            this.composeEuler(crestPitch, crestYaw, 0.0, this.qA);
            for (let i: number = 0; i < this.crestBones.length; i++) {
                this.setBoneRotation(this.crestBones[i]!, this.qA);
            }
        }

        // 6. Phase-delayed counterbalancing tail wave + turn inertia (angle-addition step avoids per-bone sin/cos!)
        const tailCount: number = this.tailBones.length;
        if (tailCount > 0) {
            // cos(0.65) = 0.7960838, sin(0.65) = 0.6051864
            let ibS: number = Math.sin(this.breathPhase * 0.85);
            let ibC: number = Math.cos(this.breathPhase * 0.85);
            let rgS: number = sinGait;
            let rgC: number = cosGait;
            let cgS: number = sinGait2;
            let cgC: number = cosGait2;
            const tailBasePitch: number = -sprintFrac * 0.06 - fatigue * 0.06;
            for (let i: number = 0; i < tailCount; i++) {
                const bName = this.tailBones[i]!;
                const idleWave: number = ibS * (0.06 + i * 0.02);
                const runWave: number = rgS * (0.12 + i * 0.035) * moveFrac;
                const yaw: number = idleWave + runWave + this.smoothedTurnSway * (0.30 + i * 0.12);
                const tailGrazeLift: number = i === 0 ? (-this.grazeBlend * (this.isQuadruped ? 0.08 : 0.26)) : 0.0;
                const pitch: number = cgC * 0.06 * moveFrac + tailBasePitch + tailGrazeLift;
                this.composeEuler(pitch, yaw, 0.0, this.qA);
                this.setBoneRotation(bName, this.qA);
                // Step phase by -0.65 rad algebraically (0 sin/cos calls!)
                const nIbS: number = ibS * 0.7960838 - ibC * 0.6051864;
                ibC = ibC * 0.7960838 + ibS * 0.6051864;
                ibS = nIbS;
                const nRgS: number = rgS * 0.7960838 - rgC * 0.6051864;
                rgC = rgC * 0.7960838 + rgS * 0.6051864;
                rgS = nRgS;
                const nCgS: number = cgS * 0.7960838 - cgC * 0.6051864;
                cgC = cgC * 0.7960838 + cgS * 0.6051864;
                cgS = nCgS;
            }
        }

        // 7. Hind & Fore limb gait animation (plus Raptor airborne jump talons, sickle claw slash & stirring kicks!)
        const swingAmp: number = this.legSwingMax * moveFrac * (1.0 - this.faintBlend);
        const pawScrape: number = st === 'charge_windup' ? Math.sin(this.breathPhase * 5.0) * 0.42 : 0.0;
        const faintLegTwitchL: number = stirKick * 0.46;
        const faintLegTwitchR: number = -stirKick * 0.38;

        if (!this.isQuadruped && isJump) {
            const thrust: number = sinAttackPi;
            this.setAxisX(-0.95 * thrust, this.qA); this.setBoneRotation(HIND_L_UPPER, this.qA);
            this.setAxisX( 0.55 * thrust, this.qB); this.setBoneRotation(HIND_L_LOWER, this.qB);
            this.setAxisX(-0.85 * thrust, this.qA); this.setBoneRotation(HIND_R_UPPER, this.qA);
            this.setAxisX( 0.50 * thrust, this.qB); this.setBoneRotation(HIND_R_LOWER, this.qB);
            this.setAxisX(-1.15 * thrust, this.qA); this.setBoneRotation(FORE_L_UPPER, this.qA);
            this.setAxisX(-1.15 * thrust, this.qB); this.setBoneRotation(FORE_R_UPPER, this.qB);
        } else if (!this.isQuadruped && (isClawWind || isClaw)) {
            this.animateLegTrig(HIND_L_UPPER, HIND_L_LOWER, HIND_L_FOOT, true, sinGait, cosGait, swingAmp * 0.5, moveFrac, 0.0);
            const slashHip: number = isClawWind ? (-1.15 * ap) : (-1.15 + 1.55 * ap);
            const slashKnee: number = isClawWind ? (0.95 * ap) : (0.95 * (1.0 - ap));
            this.setAxisX(slashHip, this.qA);  this.setBoneRotation(HIND_R_UPPER, this.qA);
            this.setAxisX(slashKnee, this.qB); this.setBoneRotation(HIND_R_LOWER, this.qB);
            const armSlash: number = isClawWind ? (-1.25 * ap) : (-1.25 + 1.75 * ap);
            this.setAxisX(armSlash, this.qA);       this.setBoneRotation(FORE_L_UPPER, this.qA);
            this.setAxisX(armSlash * 0.8, this.qB); this.setBoneRotation(FORE_R_UPPER, this.qB);
        } else {
            this.animateLegTrig(HIND_L_UPPER, HIND_L_LOWER, HIND_L_FOOT, true, sinGait, cosGait, swingAmp, moveFrac, faintLegTwitchL);
            this.animateLegTrig(HIND_R_UPPER, HIND_R_LOWER, HIND_R_FOOT, true, -sinGait, -cosGait, swingAmp, moveFrac, faintLegTwitchR);

            if (this.isQuadruped) {
                let fSin: number = -sinGait;
                let fCos: number = -cosGait;
                if (st === 'charge') {
                    // cos(2.45) = -0.7702313, sin(2.45) = 0.6377647
                    fSin = sinGait * -0.7702313 + cosGait * 0.6377647;
                    fCos = cosGait * -0.7702313 - sinGait * 0.6377647;
                }
                this.animateLegTrig(FORE_L_UPPER, FORE_L_LOWER, FORE_L_FOOT, this.hasForeFoot, fSin, fCos, swingAmp * 0.96, moveFrac, faintLegTwitchR * 0.85);
                this.animateLegTrig(FORE_R_UPPER, FORE_R_LOWER, FORE_R_FOOT, this.hasForeFoot, -fSin, -fCos, swingAmp * 0.96, moveFrac, pawScrape + faintLegTwitchL * 0.85);
            } else {
                const armIdle: number = sinBreath * 0.04;
                const armRun: number = -sinGait * 0.24 * moveFrac;
                this.setAxisX(armIdle + armRun, this.qA);
                this.setBoneRotation(FORE_L_UPPER, this.qA);
                this.setAxisX(armIdle - armRun, this.qB);
                this.setBoneRotation(FORE_R_UPPER, this.qB);
            }
        }
    }

    private animateLegTrig(
        upperBone: string,
        lowerBone: string,
        footBone: string,
        withFoot: boolean,
        s: number,
        c: number,
        amp: number,
        moveFrac: number,
        extraScrape: number,
    ): void {
        const swingLift: number = c < 0.0 ? -c : 0.0;
        const stanceMid: number = c > 0.0 ? c : 0.0;
        const aliveScale: number = moveFrac * (1.0 - this.faintBlend);

        const grazeBend: number = this.grazeBlend * (1.0 - this.faintBlend);
        const crouchHip: number = -grazeBend * (this.isQuadruped ? 0.08 : 0.28);
        const crouchKnee: number = grazeBend * (this.isQuadruped ? 0.16 : 0.52);
        const crouchFoot: number = -grazeBend * (this.isQuadruped ? 0.08 : 0.24);

        const hipPitch: number = s * amp - swingLift * amp * 0.24 + extraScrape + crouchHip;
        const kneeFoldMax: number = this.isQuadruped ? 0.82 : 1.08;
        const kneeCushion: number = this.isQuadruped ? 0.16 : 0.22;
        const kneeBend: number = (swingLift * kneeFoldMax + stanceMid * kneeCushion) * aliveScale
            + (extraScrape < 0.0 ? -extraScrape * 0.85 : 0.0) + crouchKnee;
        const footPitch: number = (swingLift * 0.42 - s * amp * 0.35) * aliveScale + crouchFoot;

        this.setAxisX(hipPitch, this.qA);
        this.setBoneRotation(upperBone, this.qA);
        this.setAxisX(kneeBend, this.qB);
        this.setBoneRotation(lowerBone, this.qB);
        if (withFoot) {
            this.setAxisX(footPitch, this.qC);
            this.setBoneRotation(footBone, this.qC);
        }
    }

    private setAxisX(angle: number, out: Quaternion): void {
        const half: number = angle * 0.5;
        out.set(Math.sin(half), 0.0, 0.0, Math.cos(half));
    }

    /** Closed-form unit Y*X*Z quaternion composition (zero Quaternion.multiply / normalize overhead!). */
    private composeEuler(pitchX: number, yawY: number, rollZ: number, out: Quaternion): void {
        const hx: number = pitchX * 0.5;
        const sx: number = Math.sin(hx);
        const cx: number = Math.cos(hx);
        if (Math.abs(yawY) <= 1e-5 && Math.abs(rollZ) <= 1e-5) {
            out.set(sx, 0.0, 0.0, cx);
            return;
        }
        const hy: number = yawY * 0.5;
        const sy: number = Math.sin(hy);
        const cy: number = Math.cos(hy);
        if (Math.abs(rollZ) <= 1e-5) {
            // qY * qX
            out.set(cy * sx, sy * cx, -sy * sx, cy * cx);
            return;
        }
        const hz: number = rollZ * 0.5;
        const sz: number = Math.sin(hz);
        const cz: number = Math.cos(hz);
        // (qY * qX) * qZ
        const yxX: number = cy * sx;
        const yxY: number = sy * cx;
        const yxZ: number = -sy * sx;
        const yxW: number = cy * cx;
        out.set(
            yxX * cz + yxY * sz,
            yxY * cz - yxX * sz,
            yxZ * cz + yxW * sz,
            yxW * cz - yxZ * sz,
        );
    }

    private discoverBones(): void {
        const names = this.getBoneNames();
        if (names.length === 0) return;

        this.spineBones = [];
        this.neckBones = [];
        this.tailBones = [];
        this.crestBones = [];
        this.hasHead = false;
        this.hasJaw = false;
        this.hasHips = false;
        this.hasForeFoot = false;

        for (let i: number = 0; i < names.length; i++) {
            const n = names[i]!;
            if (n === 'hips') {
                this.hasHips = true;
                const rest = this.getBoneTransform('hips');
                if (rest !== null) this.hipsRestPos.copy(rest.translation);
            } else if (n === 'head') {
                this.hasHead = true;
            } else if (n === 'jaw') {
                this.hasJaw = true;
            } else if (n === 'fore.L.foot') {
                this.hasForeFoot = true;
            } else if (n.startsWith('spine.')) {
                this.spineBones.push(n);
            } else if (n.startsWith('neck.')) {
                this.neckBones.push(n);
            } else if (n.startsWith('tail.')) {
                this.tailBones.push(n);
            } else if (n.startsWith('crest.')) {
                this.crestBones.push(n);
            }
        }
        this.spineBones.sort();
        this.neckBones.sort();
        this.tailBones.sort();
        this.crestBones.sort();
        this.bonesDiscovered = true;
    }
}
