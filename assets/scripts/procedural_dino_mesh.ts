import { AnimatedMesh3D } from '@engine/component/animated_mesh_3d';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import { CreatureSnapshot } from './dino_snapshot';

const AXIS_X: Vector3 = new Vector3(1.0, 0.0, 0.0);
const AXIS_Y: Vector3 = new Vector3(0.0, 1.0, 0.0);
const AXIS_Z: Vector3 = new Vector3(0.0, 0.0, 1.0);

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

    private bonesDiscovered: boolean = false;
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

    public override onPostAnimate(deltaTime: number): void {
        const dt: number = Number.isFinite(deltaTime) && deltaTime > 0.0 ? (deltaTime < 0.1 ? deltaTime : 0.1) : 1.0 / 60.0;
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

        // Smooth posture blend weights
        const blendRate: number = 1.0 - Math.exp(-7.0 * dt);
        const targetGraze: number = st === 'graze' ? 1.0 : 0.0;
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

        // 1. Hips vertical bounce, stride pitch/roll/counter-yaw, and faint collapse
        if (this.hasHips) {
            // Double-frequency vertical bounce: drops slightly at mid-stance (cos(2*phase) > 0), springs up at push-off!
            const bounce: number = -Math.cos(this.gaitPhase * 2.0) * this.bobAmplitude * moveFrac * (1.0 + sprintFrac * 0.45);
            const breathBob: number = Math.sin(this.breathPhase) * 0.014;
            const collapseY: number = -this.hipsRestPos.y * (0.62 - wakeP * 0.14) * this.faintBlend;
            let crouchY: number = 0.0;
            if (st === 'charge_windup' || st === 'pounce_windup') crouchY = -0.18 * (this.chargeBlend + this.warnBlend);
            else if (isJumpWind) crouchY = -0.28 * ap;
            else if (isBiteWind) crouchY = -0.10 * ap;
            else if (isClawWind) crouchY = 0.08 * ap;
            const grazeCrouchY: number = -this.grazeBlend * (this.isQuadruped ? 0.06 : 0.16);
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
            else if (isBite) { atkHipPitch = 0.24 * Math.sin(ap * Math.PI); }

            const hipPitch: number = Math.sin(this.gaitPhase * 2.0) * (this.isQuadruped ? 0.05 : 0.075) * moveFrac
                + sprintLean + this.grazeBlend * (this.isQuadruped ? 0.16 : 0.48) + this.chargeBlend * 0.10 + atkHipPitch - recoil * 0.28 + stirWave * 0.14;
            const hipRoll: number = Math.sin(this.gaitPhase) * (this.isQuadruped ? 0.085 : 0.070) * moveFrac
                + snareShake * 0.65 + (1.25 - wakeP * 0.26 + stirWave * 0.16) * this.faintBlend;
            const hipYaw: number = Math.sin(this.gaitPhase) * (this.isQuadruped ? 0.065 : 0.085) * moveFrac + snareShake + stirWave * 0.18 + atkHipYaw;
            this.composeEuler(hipPitch, hipYaw, hipRoll, this.qA);
            this.setBoneRotation('hips', this.qA);
        }

        // 2. Spine breathing, counter-twist & forward lunge / grazing flex / hit flinch
        for (let i: number = 0; i < this.spineBones.length; i++) {
            const bName = this.spineBones[i]!;
            const pitch: number = Math.sin(this.breathPhase + i * 0.5) * (0.02 + fatigue * 0.025)
                + Math.cos(this.gaitPhase * 2.0 - i * 0.5) * (this.isQuadruped ? 0.04 : 0.055) * moveFrac
                + this.grazeBlend * (this.isQuadruped ? 0.18 : 0.28)
                + this.chargeBlend * 0.08
                + recoverDroop * 0.25
                - this.warnBlend * 0.08
                - recoil * 0.24;
            // Counter-rotate spine against hip yaw for fluid natural stride!
            const yaw: number = this.smoothedTurnSway * 0.22 - Math.sin(this.gaitPhase) * (this.isQuadruped ? 0.08 : 0.06) * moveFrac - snareShake * 0.5;
            this.composeEuler(pitch, yaw, 0.0, this.qA);
            this.setBoneRotation(bName, this.qA);
        }

        // 3. Neck chain: deep drinking/grazing dip, stabilized stride bob, look-at tracking, fatigue droop, and warning rear-up
        const neckCount: number = this.neckBones.length;
        for (let i: number = 0; i < neckCount; i++) {
            const bName = this.neckBones[i]!;
            const frac: number = 1.0 / (neckCount > 0 ? neckCount : 1);
            const grazeDip: number = this.grazeBlend * (this.isQuadruped ? 0.72 : 1.18) * frac;
            const grazeNibble: number = this.grazeBlend * Math.sin(this.breathPhase * 2.4 + i * 0.4) * 0.09;
            const strideBob: number = Math.sin(this.gaitPhase * 2.0 - 0.6) * (this.isQuadruped ? 0.06 : 0.09) * moveFrac * frac;
            const runLean: number = moveFrac * (this.isQuadruped ? 0.10 : 0.18) * frac;
            const warnLift: number = -this.warnBlend * 0.22 * frac;
            const chargeLower: number = this.chargeBlend * 0.34 * frac;
            const fatigueDroop: number = (fatigue * 0.22 + recoverDroop * 0.45) * frac;
            const biteNeck: number = isBiteWind ? (-0.52 * ap * frac) : (isBite ? (0.68 * Math.sin(ap * Math.PI) * frac) : 0.0);
            const pitch: number = grazeDip + grazeNibble + strideBob + runLean + warnLift + chargeLower + fatigueDroop + biteNeck - recoil * 0.42 * frac - wakeP * 0.35 * frac + stirWave * 0.28 * frac;
            const yaw: number = this.smoothedLookYaw * 0.55 * frac + this.smoothedTurnSway * 0.25 * frac + snareShake * 0.8 * frac + stirWave * 0.45 * frac;
            this.composeEuler(pitch, yaw, 0.0, this.qA);
            this.setBoneRotation(bName, this.qA);
        }

        // 4. Head look-at + jaw roar/bark/nibble/hit flinch
        if (this.hasHead) {
            const headPitch: number = Math.sin(this.breathPhase) * 0.025
                - Math.sin(this.gaitPhase * 2.0 - 0.4) * 0.05 * moveFrac
                + this.grazeBlend * (this.isQuadruped ? 0.26 : 0.32)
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
            let jawOpen: number = 0.04 + Math.max(0.0, Math.sin(this.breathPhase)) * 0.04 * (0.3 + fatigue + recoverDroop);
            if (this.warnBlend > 0.1) jawOpen += this.warnBlend * (0.30 + 0.10 * Math.sin(this.breathPhase * 3.0));
            if (this.grazeBlend > 0.1) jawOpen += this.grazeBlend * Math.abs(Math.sin(this.breathPhase * 3.2)) * 0.16;
            if (st === 'flank' || st === 'pounce' || isJump || isClaw) jawOpen += 0.24;
            if (isBiteWind) jawOpen = 0.62 * ap;
            else if (isBite) jawOpen = Math.max(0.02, 0.62 * (1.0 - Math.sin(ap * Math.PI))); // crisp snapping chomp!
            if (recoil > 0.05) jawOpen += recoil * 0.45;
            if (snap.snared) jawOpen += 0.24;
            this.qA.setFromAxisAngle(AXIS_X, jawOpen);
            this.setBoneRotation('jaw', this.qA);
        }

        // 5. Crest secondary motion (feather plume / frill flutter)
        for (let i: number = 0; i < this.crestBones.length; i++) {
            const bName = this.crestBones[i]!;
            const pitch: number = -0.06 * moveFrac - this.warnBlend * 0.18 + Math.sin(this.gaitPhase * 2.0) * 0.06 * moveFrac;
            this.composeEuler(pitch, -this.smoothedTurnSway * 0.35, 0.0, this.qA);
            this.setBoneRotation(bName, this.qA);
        }

        // 6. Phase-delayed counterbalancing tail wave + turn inertia
        for (let i: number = 0; i < this.tailBones.length; i++) {
            const bName = this.tailBones[i]!;
            const phaseOffset: number = i * 0.65;
            const idleWave: number = Math.sin(this.breathPhase * 0.85 - phaseOffset) * (0.06 + i * 0.02);
            const runWave: number = Math.sin(this.gaitPhase - phaseOffset) * (0.12 + i * 0.035) * moveFrac;
            const yaw: number = idleWave + runWave + this.smoothedTurnSway * (0.30 + i * 0.12);
            const tailGrazeLift: number = i === 0 ? (-this.grazeBlend * (this.isQuadruped ? 0.08 : 0.26)) : 0.0;
            const pitch: number = Math.cos(this.gaitPhase * 2.0 - phaseOffset) * 0.06 * moveFrac - sprintFrac * 0.06 - fatigue * 0.06 + tailGrazeLift;
            this.composeEuler(pitch, yaw, 0.0, this.qA);
            this.setBoneRotation(bName, this.qA);
        }

        // 7. Hind & Fore limb gait animation (plus Raptor airborne jump talons, sickle claw slash & stirring kicks!)
        const swingAmp: number = this.legSwingMax * moveFrac * (1.0 - this.faintBlend);
        const pawScrape: number = st === 'charge_windup' ? Math.sin(this.breathPhase * 5.0) * 0.42 : 0.0;
        const faintLegTwitchL: number = stirKick * 0.46;
        const faintLegTwitchR: number = -stirKick * 0.38;

        if (!this.isQuadruped && isJump) {
            // Airborne predator leap: BOTH sickle-clawed legs thrust dramatically forward!
            const thrust: number = Math.sin(ap * Math.PI);
            this.qA.setFromAxisAngle(AXIS_X, -0.95 * thrust); this.setBoneRotation('hind.L.upper', this.qA);
            this.qB.setFromAxisAngle(AXIS_X, 0.55 * thrust);  this.setBoneRotation('hind.L.lower', this.qB);
            this.qA.setFromAxisAngle(AXIS_X, -0.85 * thrust); this.setBoneRotation('hind.R.upper', this.qA);
            this.qB.setFromAxisAngle(AXIS_X, 0.50 * thrust);  this.setBoneRotation('hind.R.lower', this.qB);
            // Fore-arms splayed forward ready to grab
            this.qA.setFromAxisAngle(AXIS_X, -1.15 * thrust); this.setBoneRotation('fore.L.upper', this.qA);
            this.qB.setFromAxisAngle(AXIS_X, -1.15 * thrust); this.setBoneRotation('fore.R.upper', this.qB);
        } else if (!this.isQuadruped && (isClawWind || isClaw)) {
            // Sickle Claw Swipe: raise right talon high during wind-up, slash downward-forward during swipe!
            this.animateLeg('hind.L', this.gaitPhase, swingAmp * 0.5, moveFrac, 0.0);
            const slashHip: number = isClawWind ? (-1.15 * ap) : (-1.15 + 1.55 * ap);
            const slashKnee: number = isClawWind ? (0.95 * ap) : (0.95 * (1.0 - ap));
            this.qA.setFromAxisAngle(AXIS_X, slashHip);  this.setBoneRotation('hind.R.upper', this.qA);
            this.qB.setFromAxisAngle(AXIS_X, slashKnee); this.setBoneRotation('hind.R.lower', this.qB);
            const armSlash: number = isClawWind ? (-1.25 * ap) : (-1.25 + 1.75 * ap);
            this.qA.setFromAxisAngle(AXIS_X, armSlash);       this.setBoneRotation('fore.L.upper', this.qA);
            this.qB.setFromAxisAngle(AXIS_X, armSlash * 0.8); this.setBoneRotation('fore.R.upper', this.qB);
        } else {
            this.animateLeg('hind.L', this.gaitPhase, swingAmp, moveFrac, faintLegTwitchL);
            this.animateLeg('hind.R', this.gaitPhase + Math.PI, swingAmp, moveFrac, faintLegTwitchR);

            if (this.isQuadruped) {
                const foreOffset: number = st === 'charge' ? 2.45 : Math.PI;
                this.animateLeg('fore.L', this.gaitPhase + foreOffset, swingAmp * 0.96, moveFrac, faintLegTwitchR * 0.85);
                this.animateLeg('fore.R', this.gaitPhase + foreOffset + Math.PI, swingAmp * 0.96, moveFrac, pawScrape + faintLegTwitchL * 0.85);
            } else {
                const armIdle: number = Math.sin(this.breathPhase) * 0.04;
                const armRun: number = Math.sin(this.gaitPhase + Math.PI) * 0.24 * moveFrac;
                this.qA.setFromAxisAngle(AXIS_X, armIdle + armRun);
                this.setBoneRotation('fore.L.upper', this.qA);
                this.qB.setFromAxisAngle(AXIS_X, armIdle - armRun);
                this.setBoneRotation('fore.R.upper', this.qB);
            }
        }
    }

    private animateLeg(prefix: string, phase: number, amp: number, moveFrac: number, extraScrape: number): void {
        // Right-handed +X axis: negative pitchX swings downward limb FORWARD (+Z); positive pitchX pushes BACKWARD (-Z).
        // Therefore:
        //   d(sin)/dt = +cos(phase) > 0 => leg sweeping BACKWARD = STANCE / PUSH-OFF phase.
        //   d(sin)/dt = +cos(phase) < 0 => leg sweeping FORWARD  = SWING / RECOVERY phase!
        const s: number = Math.sin(phase);
        const c: number = Math.cos(phase);
        const swingLift: number = Math.max(0.0, -c);   // peaks at 1.0 mid-swing forward
        const stanceMid: number = Math.max(0.0, c);    // peaks at 1.0 mid-stance pushing off

        // Hip swings smoothly + lifts higher during forward recovery swing (breaks stiff pendulum look!)
        const hipPitch: number = s * amp - swingLift * amp * 0.24 + extraScrape;

        // Knee folds cleanly BACKWARD (+pitchX) during SWING to lift foot off the ground,
        // and adds a subtle weight-absorbing cushion during mid-stance!
        const kneeFoldMax: number = this.isQuadruped ? 0.82 : 1.08;
        const kneeCushion: number = this.isQuadruped ? 0.16 : 0.22;
        const kneeBend: number = (swingLift * kneeFoldMax + stanceMid * kneeCushion) * moveFrac * (1.0 - this.faintBlend)
            + Math.max(0.0, -extraScrape) * 0.85;

        // Foot flexes gently downward during swing recovery & levels out flat during stance push-off
        const footPitch: number = (swingLift * 0.42 - s * amp * 0.35) * moveFrac * (1.0 - this.faintBlend);

        this.qA.setFromAxisAngle(AXIS_X, hipPitch);
        this.setBoneRotation(`${prefix}.upper`, this.qA);
        this.qB.setFromAxisAngle(AXIS_X, kneeBend);
        this.setBoneRotation(`${prefix}.lower`, this.qB);
        if (this.hasForeFoot || prefix.startsWith('hind')) {
            this.qC.setFromAxisAngle(AXIS_X, footPitch);
            this.setBoneRotation(`${prefix}.foot`, this.qC);
        }
    }

    private composeEuler(pitchX: number, yawY: number, rollZ: number, out: Quaternion): void {
        this.qB.setFromAxisAngle(AXIS_Y, yawY);
        this.qC.setFromAxisAngle(AXIS_X, pitchX);
        out.copy(this.qB).multiply(this.qC);
        if (Math.abs(rollZ) > 1e-5) {
            this.qB.setFromAxisAngle(AXIS_Z, rollZ);
            out.multiply(this.qB);
        }
        out.normalize();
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
