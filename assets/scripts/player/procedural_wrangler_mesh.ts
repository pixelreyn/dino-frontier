import { AnimatedMesh3D } from '@engine/component/animated_mesh_3d';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { serializable, skipSerialize } from '@engine/metadata/fields';
import type { HitWeight } from './player_hurtbox';

const AXIS_X: Vector3 = new Vector3(1.0, 0.0, 0.0);
const AXIS_Y: Vector3 = new Vector3(0.0, 1.0, 0.0);
const AXIS_Z: Vector3 = new Vector3(0.0, 0.0, 1.0);

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : (v > hi ? hi : v);
}

function smoothstep(a: number, b: number, x: number): number {
    const t: number = clamp((x - a) / Math.max(1e-4, b - a), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
}

export type WranglerAttackKind = 'none' | 'light1' | 'light2' | 'light3' | 'heavy';

/**
 * GPU-skinned procedural animator for the 13-joint `wrangler_avatar.glb`.
 * Drives readable Monster Hunter-lite locomotion, dodge-roll tuck, gadget throws,
 * and 3-phase melee animations (Wind-Up -> Active Strike -> Follow-Through) synced
 * frame-for-frame with PlayerMelee's timed hit windows!
 */
@serializable()
export class ProceduralWranglerMesh extends AnimatedMesh3D {
    @skipSerialize() public moveSpeed: number = 0.0;
    @skipSerialize() public grounded: boolean = true;
    @skipSerialize() public dodging: boolean = false;
    @skipSerialize() public dodgeProgress: number = 0.0;
    @skipSerialize() public attackKind: WranglerAttackKind = 'none';
    @skipSerialize() public attackProgress: number = 0.0; // 0..1 across Wind-Up -> Strike -> Recovery
    @skipSerialize() public throwProgress: number = 0.0;  // 0 = idle, >0 = throwing gadget
    @skipSerialize() public hitWeight: HitWeight = 'none';
    @skipSerialize() public hitProgress: number = 0.0;     // 0..1 across impact -> tumble -> scramble-up

    @skipSerialize() private bonesReady: boolean = false;
    @skipSerialize() private hipsRest: Vector3 = new Vector3(0.0, 0.88, 0.0);
    @skipSerialize() private runPhase: number = 0.0;
    @skipSerialize() private idlePhase: number = 0.0;

    @skipSerialize() private readonly qA: Quaternion = new Quaternion();
    @skipSerialize() private readonly qB: Quaternion = new Quaternion();
    @skipSerialize() private readonly qC: Quaternion = new Quaternion();
    @skipSerialize() private readonly vHips: Vector3 = new Vector3();

    public override onPostAnimate(deltaTime: number): void {
        const dt: number = Number.isFinite(deltaTime) && deltaTime > 0.0 ? (deltaTime < 0.1 ? deltaTime : 0.1) : 1.0 / 60.0;
        if (!this.bonesReady) {
            const names = this.getBoneNames();
            if (names.length === 0) return;
            const rest = this.getBoneTransform('hips');
            if (rest !== null) this.hipsRest.copy(rest.translation);
            this.bonesReady = true;
        }

        const speed: number = this.moveSpeed;
        const runFrac: number = clamp(speed / 8.5, 0.0, 1.15);
        this.idlePhase += 2.6 * dt;
        if (speed > 0.25 && this.grounded && !this.dodging) {
            this.runPhase += (2.4 + speed * 1.15) * dt;
        }

        // Base locomotion pose variables
        let hipYOffset: number = Math.sin(this.idlePhase) * 0.015;
        let hipPitch: number = 0.0;
        let hipYaw: number = 0.0;
        let hipRoll: number = 0.0;

        let spinePitch: number = 0.05 + runFrac * 0.18;
        let spineYaw: number = 0.0;
        let headPitch: number = -spinePitch * 0.6;
        let headYaw: number = 0.0;

        let lLegUp: number = 0.0;
        let lLegLo: number = 0.0;
        let rLegUp: number = 0.0;
        let rLegLo: number = 0.0;

        // Ready combat stance for arms (baton angled out-front in right hand!)
        let lArmUpX: number = -0.25;
        let lArmUpZ: number = -0.14;
        let lArmLoX: number = -0.45;

        let rArmUpX: number = -0.42;
        let rArmUpY: number = 0.0;
        let rArmUpZ: number = 0.16;
        let rArmLoX: number = -0.55;
        let batonPitch: number = -0.35;
        let batonYaw: number = 0.0;

        // 1. Locomotion (Jog / Sprint / Jump / Dodge-Roll)
        if (this.dodging) {
            const p: number = clamp(this.dodgeProgress, 0.0, 1.0);
            hipYOffset = -0.28 * Math.sin(p * Math.PI);
            hipPitch = p * Math.PI * 2.0; // crisp full forward tuck roll!
            spinePitch = 0.55;
            lLegUp = -0.85; lLegLo = 1.35;
            rLegUp = -0.75; rLegLo = 1.35;
            lArmUpX = -0.95; lArmLoX = -1.1;
            rArmUpX = -0.95; rArmLoX = -1.1;
        } else if (!this.grounded) {
            // Crisp airborne jump tuck
            spinePitch = 0.14;
            lLegUp = -0.55; lLegLo = 0.85;
            rLegUp = 0.20;  rLegLo = 0.45;
            lArmUpX = -0.85; lArmUpZ = -0.40;
            rArmUpX = -0.70; rArmUpZ = 0.35;
        } else if (runFrac > 0.05) {
            const s: number = Math.sin(this.runPhase);
            const c: number = Math.cos(this.runPhase);
            const amp: number = 0.78 * runFrac;

            hipYOffset += -Math.cos(this.runPhase * 2.0) * 0.055 * runFrac;
            hipRoll = s * 0.05 * runFrac;
            hipYaw = s * 0.10 * runFrac;
            spineYaw = -s * 0.14 * runFrac;

            // Left leg (negative X swings leg forward, positive knee bends shin backward!)
            const lSwing: number = Math.max(0.0, -c);
            lLegUp = s * amp - lSwing * 0.20 * runFrac;
            lLegLo = (lSwing * 1.05 + Math.max(0.0, c) * 0.16) * runFrac;

            // Right leg (opposite phase)
            const rSwing: number = Math.max(0.0, c);
            rLegUp = -s * amp - rSwing * 0.20 * runFrac;
            rLegLo = (rSwing * 1.05 + Math.max(0.0, -c) * 0.16) * runFrac;

            // Natural counter-swinging arms
            lArmUpX = -s * 0.72 * runFrac - 0.18;
            lArmLoX = -0.55 - Math.max(0.0, s) * 0.45 * runFrac;
            rArmUpX = s * 0.55 * runFrac - 0.35;
            rArmLoX = -0.60;
        }

        // 2. Monster Hunter-Lite 3-Phase Melee Combat Animations (override upper body & add lunge stance!)
        const ak = this.attackKind;
        if (ak !== 'none' && !this.dodging) {
            const p: number = clamp(this.attackProgress, 0.0, 1.0);
            if (ak === 'light1') {
                // Forehand Horizontal Slash (Right -> Left) — weighted wind-up -> crisp impact @ 0.38!
                const wind: number = smoothstep(0.0, 0.32, p);
                const strike: number = smoothstep(0.30, 0.56, p);
                const recov: number = smoothstep(0.68, 1.0, p);
                const active: number = 1.0 - recov;
                spineYaw = (0.65 * wind - 1.45 * strike) * active;
                spinePitch = (0.18 + 0.16 * strike) * active;
                rArmUpX = (-0.95 * wind - 0.45 * strike) * active - 0.30 * recov;
                rArmUpY = (0.95 * wind - 1.85 * strike) * active;
                rArmUpZ = (0.85 * wind - 0.55 * strike) * active;
                rArmLoX = -0.25;
                batonPitch = (0.45 * strike) * active;
                batonYaw = (-0.55 * strike) * active;
                lArmUpX = 0.25 * strike; lArmUpZ = -0.45;
            } else if (ak === 'light2') {
                // Backhand Cleave (Left -> Right)
                const wind: number = smoothstep(0.0, 0.32, p);
                const strike: number = smoothstep(0.30, 0.58, p);
                const recov: number = smoothstep(0.68, 1.0, p);
                const active: number = 1.0 - recov;
                spineYaw = (-0.75 * wind + 1.55 * strike) * active;
                spinePitch = (0.16 + 0.18 * strike) * active;
                rArmUpX = (-0.90 * wind - 0.35 * strike) * active - 0.30 * recov;
                rArmUpY = (-1.15 * wind + 2.05 * strike) * active;
                rArmUpZ = (-0.30 * wind + 1.05 * strike) * active;
                rArmLoX = -0.20;
                batonPitch = (0.55 * strike) * active;
                batonYaw = (0.45 * strike) * active;
                lArmUpX = -0.45 * wind + 0.35 * strike;
            } else if (ak === 'light3') {
                // Overhead Combo Finisher!
                const wind: number = smoothstep(0.0, 0.34, p);
                const strike: number = smoothstep(0.32, 0.60, p);
                const recov: number = smoothstep(0.72, 1.0, p);
                const active: number = 1.0 - recov;
                hipYOffset += (0.12 * wind - 0.16 * strike) * active;
                spinePitch = (-0.28 * wind + 0.72 * strike) * active;
                rArmUpX = (-2.45 * wind + 2.10 * strike) * active - 0.35 * recov;
                rArmUpZ = 0.22 * active;
                rArmLoX = (-0.45 * wind + 0.30 * strike) * active;
                batonPitch = (-0.30 * wind + 0.85 * strike) * active;
                lArmUpX = (-1.55 * wind + 1.40 * strike) * active;
            } else if (ak === 'heavy') {
                // RMB Heavy Stun Slam — Dramatic 2-Hand Overhead Wind-Up -> Ground Smash @ 0.45!
                const wind: number = smoothstep(0.0, 0.40, p);
                const strike: number = smoothstep(0.38, 0.62, p);
                const recov: number = smoothstep(0.76, 1.0, p);
                const active: number = 1.0 - recov;
                hipYOffset += (-0.12 * wind + 0.18 * Math.sin(strike * Math.PI) - 0.22 * strike) * active;
                spinePitch = (-0.38 * wind + 0.96 * strike) * active;
                rArmUpX = (-2.75 * wind + 2.55 * strike) * active - 0.35 * recov;
                rArmUpZ = (0.18 - 0.28 * strike) * active;
                rArmLoX = (-0.55 * wind + 0.45 * strike) * active;
                lArmUpX = (-2.55 * wind + 2.35 * strike) * active;
                lArmUpZ = (-0.18 + 0.32 * strike) * active;
                batonPitch = (-0.35 * wind + 1.05 * strike) * active;
                // Wide grounded power stance legs during wind-up & slam
                if (runFrac < 0.3) {
                    lLegUp = -0.35 * active; lLegLo = 0.45 * active;
                    rLegUp = 0.32 * active;  rLegLo = 0.35 * active;
                }
            }
            headYaw = -spineYaw * 0.55;
            headPitch = -spinePitch * 0.5;
        } else if (this.throwProgress > 0.0 && !this.dodging) {
            // Crisp left-arm gadget toss!
            const tp: number = clamp(this.throwProgress, 0.0, 1.0);
            const toss: number = Math.sin(tp * Math.PI);
            spineYaw = -0.45 * toss;
            lArmUpX = -1.65 * toss;
            lArmLoX = -0.25;
        }

        // 3. Weighted Hit-Reaction Overrides (Light Flinch / Medium Stagger / Heavy Knockdown + Scramble-Up!)
        if (this.hitWeight !== 'none') {
            const hp: number = clamp(this.hitProgress, 0.0, 1.0);
            if (this.hitWeight === 'light') {
                // Crisp torso recoil + flinch guard
                const k: number = Math.sin(hp * Math.PI);
                hipYOffset = -0.06 * k;
                hipPitch = -0.22 * k;
                spinePitch = -0.38 * k;
                spineYaw = 0.35 * k;
                headPitch = -0.28 * k;
                lArmUpX = -1.05 * k; lArmUpZ = -0.55 * k;
                rArmUpX = -0.85 * k; rArmUpZ = 0.45 * k;
            } else if (this.hitWeight === 'medium') {
                // Heavy stagger knockback step + torso twist + stumble recovery
                const hit: number = smoothstep(0.0, 0.22, hp);
                const rec: number = smoothstep(0.58, 1.0, hp);
                const k: number = hit * (1.0 - rec);
                hipYOffset = -0.18 * k;
                hipPitch = -0.45 * k;
                hipRoll = 0.25 * k;
                spinePitch = -0.58 * k;
                spineYaw = -0.65 * k;
                headPitch = -0.35 * k;
                lLegUp = -0.42 * k; lLegLo = 0.65 * k;
                rLegUp = 0.38 * k;  rLegLo = 0.45 * k;
                lArmUpX = -1.45 * k; lArmUpZ = -0.85 * k;
                rArmUpX = -1.25 * k; rArmUpZ = 0.75 * k;
            } else {
                // Heavy Knockdown (Jump Attack / Triceratops Charge): launch -> flat on back -> scramble back up!
                const fall: number = smoothstep(0.0, 0.24, hp);
                const getup: number = smoothstep(0.64, 1.0, hp);
                const down: number = fall * (1.0 - getup);
                const risePush: number = Math.sin(getup * Math.PI);
                hipYOffset = -0.66 * down - 0.18 * risePush;
                hipPitch = -1.42 * down + 0.35 * risePush;
                hipRoll = 0.22 * down;
                spinePitch = -0.22 * down + 0.42 * risePush;
                headPitch = 0.35 * down;
                lLegUp = -0.32 * down - 0.55 * risePush;
                lLegLo = 0.52 * down + 0.95 * risePush;
                rLegUp = -0.18 * down + 0.25 * risePush;
                rLegLo = 0.38 * down + 0.60 * risePush;
                lArmUpX = -0.45 * down - 0.90 * risePush;
                lArmUpZ = -1.05 * down - 0.35 * risePush;
                rArmUpX = -0.35 * down - 0.85 * risePush;
                rArmUpZ = 0.95 * down + 0.35 * risePush;
            }
        }

        // Write final procedural joint transforms to GPU skin palette
        this.vHips.set(this.hipsRest.x, this.hipsRest.y + hipYOffset, this.hipsRest.z);
        this.setBoneTranslation('hips', this.vHips);
        this.composeEuler(hipPitch, hipYaw, hipRoll, this.qA);
        this.setBoneRotation('hips', this.qA);

        this.composeEuler(spinePitch, spineYaw, 0.0, this.qA);
        this.setBoneRotation('spine', this.qA);

        this.composeEuler(headPitch, headYaw, 0.0, this.qA);
        this.setBoneRotation('head', this.qA);

        this.qA.setFromAxisAngle(AXIS_X, lLegUp); this.setBoneRotation('leg.L.upper', this.qA);
        this.qA.setFromAxisAngle(AXIS_X, lLegLo); this.setBoneRotation('leg.L.lower', this.qA);
        this.qA.setFromAxisAngle(AXIS_X, rLegUp); this.setBoneRotation('leg.R.upper', this.qA);
        this.qA.setFromAxisAngle(AXIS_X, rLegLo); this.setBoneRotation('leg.R.lower', this.qA);

        this.composeEuler(lArmUpX, 0.0, lArmUpZ, this.qA); this.setBoneRotation('arm.L.upper', this.qA);
        this.qA.setFromAxisAngle(AXIS_X, lArmLoX); this.setBoneRotation('arm.L.lower', this.qA);

        this.composeEuler(rArmUpX, rArmUpY, rArmUpZ, this.qA); this.setBoneRotation('arm.R.upper', this.qA);
        this.qA.setFromAxisAngle(AXIS_X, rArmLoX); this.setBoneRotation('arm.R.lower', this.qA);

        this.composeEuler(batonPitch, batonYaw, 0.0, this.qA); this.setBoneRotation('baton', this.qA);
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
}
