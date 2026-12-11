import { Component } from '@engine/component/component';
import { Mesh3D } from '@engine/component/mesh_3d';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import { Node } from '@engine/node/node';
import { GameAudioManager } from '../audio/game_audio_manager';
import { getWorldPos } from '../dino_snapshot';
import type { DinoHurtbox } from '../dinos/dino_hurtbox';
import { WorldVfxManager } from '../vfx/world_vfx_manager';
import type { PlayerMovement } from './player_movement';
import type { WranglerAttackKind } from './procedural_wrangler_mesh';
import { WranglerMotionController } from './wrangler_motion_controller';

class ActiveBurstFx {
    public node: Node;
    public age: number = 0.0;
    public duration: number;
    public maxScale: number;
    constructor(node: Node, duration: number, maxScale: number) {
        this.node = node;
        this.duration = duration;
        this.maxScale = maxScale;
    }
}

/**
 * Monster Hunter-lite timed melee system synced frame-for-frame with ProceduralWranglerMesh!
 * Every swing runs a 3-phase arc: Wind-Up -> Impact Frame (spawns VFX & deals stamina drain!) -> Recovery,
 * with smooth combo input buffering so light combos & heavy slams feel rhythmic and deliberate.
 */
@serializable()
export class PlayerMelee extends Component {
    @property({ group: 'Assets', tooltip: 'GLB shockwave ring VFX spawned on melee impact & heavy slam.' })
    public burstFxModel: string = 'assets/models/props/stun_burst.glb';

    @property({ group: 'Light Combo', min: 1.5, max: 6.0, step: 0.2 }) public swingRange: number = 3.7;
    @property({ group: 'Light Combo', min: 0.0, max: 0.9, step: 0.05 }) public swingConeCos: number = 0.18;
    @property({ group: 'Light Combo', min: 5, max: 60, step: 1 }) public baseStaminaDrain: number = 18.0;
    @property({ group: 'Light Combo', min: 1.0, max: 2.5, step: 0.05 }) public finisherMultiplier: number = 1.88;
    @property({ group: 'Light Combo', min: 0.35, max: 1.3, step: 0.02 }) public lightDuration: number = 0.64;
    @property({ group: 'Light Combo', min: 5, max: 40, step: 1 }) public lightEnergyCost: number = 20.0;
    @property({ group: 'Light Combo', min: 0.4, max: 2.5, step: 0.1 }) public comboWindow: number = 1.35;

    @property({ group: 'Heavy Slam (RMB)', min: 2.0, max: 7.0, step: 0.2 }) public heavyRadius: number = 4.2;
    @property({ group: 'Heavy Slam (RMB)', min: 15, max: 100, step: 2 }) public heavyStaminaDrain: number = 44.0;
    @property({ group: 'Heavy Slam (RMB)', min: 0.55, max: 1.8, step: 0.04 }) public heavyDuration: number = 1.08;
    @property({ group: 'Heavy Slam (RMB)', min: 15, max: 60, step: 2 }) public heavyEnergyCost: number = 38.0;

    @skipSerialize() public activeAttack: WranglerAttackKind = 'none';
    @skipSerialize() public attackElapsed: number = 0.0;
    @skipSerialize() public attackDuration: number = 0.44;
    @skipSerialize() public impactTime: number = 0.15;
    @skipSerialize() public impactFired: boolean = false;
    @skipSerialize() public comboStep: number = 0;
    @skipSerialize() public comboResetTimer: number = 0.0;
    @skipSerialize() public bufferedNext: 'none' | 'light' | 'heavy' = 'none';
    @skipSerialize() public lastHitDino: DinoHurtbox | null = null;
    @skipSerialize() public lastHitSummary: string = '';
    @skipSerialize() public avatarRoot: Node | null = null;
    @skipSerialize() public batonNode: Node | null = null;

    @skipSerialize() private swingAimYaw: number = 0.0;
    @skipSerialize() private readonly activeFx: ActiveBurstFx[] = [];
    @skipSerialize() private readonly scratchTip: Vector3 = new Vector3();

    public get isAttacking(): boolean {
        return this.activeAttack !== 'none';
    }

    public get attackProgress(): number {
        if (this.activeAttack === 'none' || this.attackDuration <= 1e-4) return 0.0;
        const p: number = this.attackElapsed / this.attackDuration;
        return p < 0.0 ? 0.0 : (p > 1.0 ? 1.0 : p);
    }

    public requestLight(aimYaw: number, movement: PlayerMovement | null): void {
        if (this.activeAttack !== 'none') {
            // Deliberate Monster Hunter-lite combo buffer window (only during late follow-through!)
            if (this.attackProgress >= 0.58) {
                this.bufferedNext = 'light';
                this.swingAimYaw = aimYaw;
            }
            return;
        }
        this.startLight(aimYaw, movement);
    }

    public requestHeavy(aimYaw: number, movement: PlayerMovement | null): void {
        if (this.activeAttack !== 'none') {
            if (this.attackProgress >= 0.62) {
                this.bufferedNext = 'heavy';
                this.swingAimYaw = aimYaw;
            }
            return;
        }
        this.startHeavy(aimYaw, movement);
    }

    public cancelForDodge(): void {
        this.activeAttack = 'none';
        this.bufferedNext = 'none';
        this.impactFired = false;
    }

    public step(
        dt: number,
        worldRoot: Node | null,
        originX: number,
        originY: number,
        originZ: number,
        movement: PlayerMovement | null,
        targets: DinoHurtbox[],
    ): void {
        if (this.comboResetTimer > 0.0) {
            this.comboResetTimer = Math.max(0.0, this.comboResetTimer - dt);
            if (this.comboResetTimer <= 0.0 && this.activeAttack === 'none') this.comboStep = 0;
        }

        // Update active impact shockwave VFX
        for (let i: number = this.activeFx.length - 1; i >= 0; i--) {
            const fx = this.activeFx[i]!;
            fx.age += dt;
            const t: number = fx.age / fx.duration;
            if (t >= 1.0) {
                fx.node.destroy();
                this.activeFx.splice(i, 1);
            } else {
                const s: number = 0.22 + (fx.maxScale - 0.22) * Math.sin(t * Math.PI * 0.5);
                fx.node.transform.scale.set(s, Math.max(0.20, 0.95 - t * 0.72), s);
            }
        }

        if (this.activeAttack === 'none') return;

        this.attackElapsed += dt;

        // Fire the physical strike & VFX right at the animation's exact Impact Frame!
        if (!this.impactFired && this.attackElapsed >= this.impactTime) {
            this.impactFired = true;
            const fwdX: number = Math.sin(this.swingAimYaw);
            const fwdZ: number = Math.cos(this.swingAimYaw);
            if (this.activeAttack === 'heavy') {
                movement?.applyAttackLunge(this.swingAimYaw, 10.5);
                this.resolveHeavyImpact(worldRoot, originX, originY, originZ, fwdX, fwdZ, targets);
            } else {
                movement?.applyAttackLunge(this.swingAimYaw, this.activeAttack === 'light3' ? 8.8 : 6.4);
                this.resolveLightImpact(worldRoot, originX, originY, originZ, fwdX, fwdZ, targets);
            }
        }

        if (this.attackElapsed >= this.attackDuration) {
            const next = this.bufferedNext;
            this.bufferedNext = 'none';
            this.activeAttack = 'none';
            if (next === 'light') this.startLight(this.swingAimYaw, movement);
            else if (next === 'heavy') this.startHeavy(this.swingAimYaw, movement);
        }
    }

    private startLight(aimYaw: number, movement: PlayerMovement | null): void {
        const nextStep: number = (this.comboStep % 3) + 1;
        const stepCost: number = nextStep === 1
            ? this.lightEnergyCost
            : (nextStep === 2 ? this.lightEnergyCost * 1.1 : this.lightEnergyCost * 1.4);
        if (movement !== null && !movement.consumeEnergy(stepCost)) return;
        this.comboStep = nextStep;
        this.activeAttack = this.comboStep === 1 ? 'light1' : (this.comboStep === 2 ? 'light2' : 'light3');
        this.attackElapsed = 0.0;
        this.attackDuration = this.comboStep === 3
            ? this.lightDuration * 1.44
            : (this.comboStep === 2 ? this.lightDuration * 1.06 : this.lightDuration * 0.90);
        // Synced directly to measured 3D baton-tip strike peaks in wrangler_rig.glb:
        // light1 (Sword_Regular_A): 0.27/0.433 = 0.62 | light2 (B): 0.30/0.533 = 0.56 | light3 (C): 0.75/1.48 = 0.51
        const impactFrac: number = this.comboStep === 1 ? 0.62 : (this.comboStep === 2 ? 0.56 : 0.51);
        this.impactTime = this.attackDuration * impactFrac;
        this.impactFired = false;
        this.comboResetTimer = this.comboWindow;
        this.swingAimYaw = aimYaw;
        if (movement !== null) movement.facingYaw = aimYaw;
    }

    private startHeavy(aimYaw: number, movement: PlayerMovement | null): void {
        if (movement !== null && !movement.consumeEnergy(this.heavyEnergyCost)) return;
        this.comboStep = 0;
        this.activeAttack = 'heavy';
        this.attackElapsed = 0.0;
        this.attackDuration = this.heavyDuration;
        // Sword_Attack overhead ground slam hits y=0.2m at t=0.54s / 1.42s = 0.38!
        this.impactTime = this.heavyDuration * 0.38;
        this.impactFired = false;
        this.swingAimYaw = aimYaw;
        if (movement !== null) movement.facingYaw = aimYaw;
    }

    private resolveLightImpact(
        worldRoot: Node | null,
        originX: number,
        originY: number,
        originZ: number,
        fwdX: number,
        fwdZ: number,
        targets: DinoHurtbox[],
    ): void {
        const isFinisher: boolean = this.activeAttack === 'light3';
        const drain: number = this.baseStaminaDrain * (isFinisher ? this.finisherMultiplier : (this.activeAttack === 'light2' ? 1.22 : 1.0));
        const stagger: number = isFinisher ? 0.68 : 0.30;

        if (worldRoot !== null) {
            if (this.resolveBatonHeadWorldPos(this.scratchTip)) {
                WorldVfxManager.emitElectricBurst(this.scratchTip, isFinisher);
                GameAudioManager.playStunSwing(this.node?.scene?.services ?? null, this.scratchTip);
            } else {
                this.scratchTip.set(originX + fwdX * 1.45, Math.max(0.75, originY + 1.05), originZ + fwdZ * 1.45);
                WorldVfxManager.emitElectricBurst(this.scratchTip, isFinisher);
                GameAudioManager.playStunSwing(this.node?.scene?.services ?? null, this.scratchTip);
            }
        }

        let bestHit: DinoHurtbox | null = null;
        let bestDistSq: number = 9999.0;

        for (let i: number = 0; i < targets.length; i++) {
            const hb = targets[i]!;
            const n = hb.node;
            if (n === null || !n.active || n.destroyed || hb.isLoadedOrUnavailable()) continue;

            const dwp = getWorldPos(n);
            const dx: number = dwp.x - originX;
            const dz: number = dwp.z - originZ;
            const dSq: number = dx * dx + dz * dz;
            const maxR: number = this.swingRange + hb.hitRadius;
            if (dSq > maxR * maxR) continue;

            const d: number = Math.sqrt(dSq);
            if (d > 0.35) {
                const dot: number = (dx / d) * fwdX + (dz / d) * fwdZ;
                if (dot < this.swingConeCos) continue;
            }
            if (dSq < bestDistSq) {
                bestDistSq = dSq;
                bestHit = hb;
            }
        }

        if (bestHit !== null && bestHit.node !== null) {
            // Only combo finishers (light3) carry heavy stagger poise; light1/2 flinch without stun-locking!
            const wasCounter: boolean = bestHit.isVulnerableCounterWindow();
            const dealt: number = bestHit.applyStaminaDrain(drain, isFinisher ? stagger : 0.0, originX, originZ, isFinisher);
            this.lastHitDino = bestHit;
            const hp = getWorldPos(bestHit.node);
            hp.y += 1.05;
            WorldVfxManager.emitElectricBurst(hp, isFinisher || wasCounter);
            GameAudioManager.playHitImpact(this.node?.scene?.services ?? null, hp, isFinisher || wasCounter);
            const tag: string = wasCounter ? 'COUNTER ' : '';
            this.lastHitSummary = isFinisher
                ? `${tag}COMBO FINISHER on ${bestHit.displayName()}! (-${Math.round(dealt)} Stamina)`
                : `${tag}Prod Hit x${this.comboStep} on ${bestHit.displayName()} (-${Math.round(dealt)})`;
        }
    }

    private resolveHeavyImpact(
        worldRoot: Node | null,
        originX: number,
        originY: number,
        originZ: number,
        fwdX: number,
        fwdZ: number,
        targets: DinoHurtbox[],
    ): void {
        let impactX: number = originX + fwdX * 1.95;
        let impactY: number = originY + 0.18;
        let impactZ: number = originZ + fwdZ * 1.95;
        if (this.resolveBatonHeadWorldPos(this.scratchTip)) {
            impactX = this.scratchTip.x;
            impactY = Math.max(originY + 0.08, this.scratchTip.y - 0.14);
            impactZ = this.scratchTip.z;
        }
        if (worldRoot !== null) {
            this.scratchTip.set(impactX, impactY, impactZ);
            WorldVfxManager.emitElectricBurst(this.scratchTip, true);
            this.scratchTip.y = originY + 0.05;
            WorldVfxManager.stampElectricScorch(this.scratchTip, 2.4);
            GameAudioManager.playStunSlam(this.node?.scene?.services ?? null, this.scratchTip);
        }

        let primaryHit: DinoHurtbox | null = null;
        let hitCount: number = 0;
        let primaryDealt: number = this.heavyStaminaDrain;
        let wasCounter: boolean = false;

        for (let i: number = 0; i < targets.length; i++) {
            const hb = targets[i]!;
            const n = hb.node;
            if (n === null || !n.active || n.destroyed || hb.isLoadedOrUnavailable()) continue;

            const dwp = getWorldPos(n);
            const dx: number = dwp.x - impactX;
            const dz: number = dwp.z - impactZ;
            const maxR: number = this.heavyRadius + hb.hitRadius * 0.65;
            if (dx * dx + dz * dz <= maxR * maxR) {
                const cWin: boolean = hb.isVulnerableCounterWindow();
                const dealt: number = hb.applyStaminaDrain(this.heavyStaminaDrain, 0.92, originX, originZ, true);
                dwp.y += 1.0;
                WorldVfxManager.emitElectricBurst(dwp, true);
                GameAudioManager.playHitImpact(this.node?.scene?.services ?? null, dwp, true);
                if (primaryHit === null) {
                    primaryHit = hb;
                    primaryDealt = dealt;
                    wasCounter = cWin;
                }
                hitCount++;
            }
        }

        if (primaryHit !== null) {
            this.lastHitDino = primaryHit;
            const tag: string = wasCounter ? 'COUNTER ' : '';
            this.lastHitSummary = hitCount > 1
                ? `${tag}HEAVY STUN SLAM hit ${hitCount} dinos! (-${Math.round(primaryDealt)} Stamina)`
                : `${tag}HEAVY STUN SLAM staggered ${primaryHit.displayName()}! (-${Math.round(primaryDealt)})`;
        }
    }

    private resolveBatonHeadWorldPos(out: Vector3): boolean {
        if (this.avatarRoot !== null && !this.avatarRoot.destroyed) {
            const motion = this.avatarRoot.getComponent(WranglerMotionController);
            if (motion !== null && motion.getBatonHeadWorldPos(out)) return true;
            for (let i: number = 0; i < this.avatarRoot.children.length; i++) {
                const ch = this.avatarRoot.children[i]!;
                if (ch.name === 'Costume_ShockBaton' || ch.name === 'WranglerBaton') {
                    out.set(0.0, 0.0, 1.00).applyMatrix4(ch.transform.worldMatrix);
                    return true;
                }
            }
        }
        if (this.batonNode !== null && !this.batonNode.destroyed) {
            out.set(0.0, 0.0, 1.00).applyMatrix4(this.batonNode.transform.worldMatrix);
            return true;
        }
        return false;
    }

    private spawnBurst(parent: Node, x: number, y: number, z: number, duration: number, maxScale: number): void {
        const n = new Node('Vfx_StunBurst');
        n.transform.renderSpace = 'world';
        n.transform.position.set(x, y, z);
        n.transform.scale.set(0.22, 0.85, 0.22);
        const m = n.addComponent(new Mesh3D());
        m.asset = this.burstFxModel;
        m.castShadows = false;
        m.receiveShadows = false;
        parent.addChild(n);
        this.activeFx.push(new ActiveBurstFx(n, duration, maxScale));
    }
}
