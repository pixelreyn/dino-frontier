import { Component } from '@engine/component/component';
import { Mesh3D } from '@engine/component/mesh_3d';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import { Node } from '@engine/node/node';
import { getWorldPos } from '../dino_snapshot';
import type { DinoHurtbox } from '../dinos/dino_hurtbox';
import { PlayerGadgets } from './player_gadgets';
import { PlayerHurtbox } from './player_hurtbox';
import type { PlayerIntent } from './player_intent';
import { PlayerMelee } from './player_melee';
import type { PlayerMovement } from './player_movement';
import type { WranglerThrowKind } from './wrangler_motion_controller';

const AXIS_Y: Vector3 = new Vector3(0.0, 1.0, 0.0);

/**
 * Coordinates the Player's Monster Hunter-lite combat loop:
 * - Timed 3-phase Light Combo (LMB) + Heavy Stun Slam (RMB) synced to ProceduralWranglerMesh
 * - Behavior-shaping gadgets (Q Bolas, G Sonic Lure, T Spring Net Trap)
 * - Soft Target Lock-On (Tab / Middle Click) with a spinning 3D glowing Lock-On Reticle!
 */
@serializable()
export class PlayerCombatSystem extends Component {
    @property({ group: 'Modules', tooltip: 'Melee tranquilizer baton / wrangler prod component.' })
    public melee: PlayerMelee | null = null;

    @property({ group: 'Modules', tooltip: 'Ranged behavior-shaping gadgets (Bolas, Sonic Lure, Net Trap).' })
    public gadgets: PlayerGadgets | null = null;

    @property({ group: 'Modules', tooltip: 'Player composure hurtbox component.' })
    public hurtbox: PlayerHurtbox | null = null;

    @property({ group: 'Visuals', tooltip: 'GLB asset for the glowing 3D target lock-on reticle.' })
    public lockReticleModel: string = 'assets/models/props/lock_reticle.glb';

    @skipSerialize() public lastTargetDino: DinoHurtbox | null = null;
    @skipSerialize() public lockedDino: DinoHurtbox | null = null;
    @skipSerialize() public targetDisplayTimer: number = 0.0;
    @skipSerialize() public combatBannerText: string = '';
    @skipSerialize() public throwAnimTimer: number = 0.0;
    @skipSerialize() public throwAnimKind: WranglerThrowKind = 'none';
    @skipSerialize() public onCombatAction: ((
        kind: number,
        targetNetId: number,
        px: number,
        py: number,
        pz: number,
        dx: number,
        dy: number,
        dz: number,
        amount: number,
        flags: number,
    ) => void) | null = null;

    @skipSerialize() private reticleNode: Node | null = null;
    @skipSerialize() private reticlePhase: number = 0.0;
    @skipSerialize() private readonly qReticle: Quaternion = new Quaternion();
    @skipSerialize() private readonly scratchReticlePos: Vector3 = new Vector3();

    public resolveModules(): void {
        const node = this.node;
        if (node === null) return;
        if (this.melee === null) this.melee = node.getComponent(PlayerMelee);
        if (this.gadgets === null) this.gadgets = node.getComponent(PlayerGadgets);
        if (this.hurtbox === null) this.hurtbox = node.getComponent(PlayerHurtbox);
    }

    public toggleLockOn(originX: number, originZ: number, dinoTargets: DinoHurtbox[]): void {
        if (this.lockedDino !== null) {
            this.lockedDino = null;
            this.combatBannerText = 'Target Lock released';
            return;
        }
        let best: DinoHurtbox | null = null;
        let bestDSq: number = 99999.0;
        for (let i: number = 0; i < dinoTargets.length; i++) {
            const hb = dinoTargets[i]!;
            const n = hb.node;
            if (n === null || !n.active || n.destroyed || hb.isLoadedOrUnavailable()) continue;
            const wp = getWorldPos(n);
            const dx: number = wp.x - originX;
            const dz: number = wp.z - originZ;
            const dSq: number = dx * dx + dz * dz;
            // Respect per-species size-scaled acquire range (tighter for Raptors, wider for Triceratops/Apex!)
            const maxR: number = hb.lockAcquireRange;
            if (dSq <= maxR * maxR && dSq < bestDSq) {
                bestDSq = dSq;
                best = hb;
            }
        }
        if (best !== null) {
            this.lockedDino = best;
            this.lastTargetDino = best;
            this.targetDisplayTimer = 8.0;
            this.combatBannerText = `Locked onto ${best.displayName()}!`;
        } else {
            this.combatBannerText = 'No dinosaur within lock-on range';
        }
    }

    public updateReticleVisual(dt: number, fixedAlpha: number, worldRoot: Node | null): void {
        const locked = this.lockedDino;
        if (locked === null || locked.node === null || locked.node.destroyed || !locked.node.active || locked.isLoadedOrUnavailable()) {
            if (this.reticleNode !== null) this.reticleNode.visible = false;
            return;
        }
        if (this.reticleNode === null && worldRoot !== null) {
            const n = new Node('LockOnReticle3D');
            n.transform.renderSpace = 'world';
            const m = n.addComponent(new Mesh3D());
            m.asset = this.lockReticleModel;
            m.castShadows = false;
            m.receiveShadows = false;
            worldRoot.addChild(n);
            this.reticleNode = n;
        }
        if (this.reticleNode !== null) {
            this.reticlePhase += dt;
            locked.resolveLinks();
            const wp = locked.ai !== null
                ? locked.ai.getInterpolatedPos(fixedAlpha, this.scratchReticlePos)
                : getWorldPos(locked.node, this.scratchReticlePos);
            // Float cleanly above the dinosaur's back/head with gentle bob & crisp spin
            const baseHeight: number = locked.hitRadius > 1.7 ? 2.75 : (locked.isFainted() ? 1.15 : 2.15);
            const bob: number = Math.sin(this.reticlePhase * 5.0) * 0.14;
            const pulse: number = 1.0 + Math.sin(this.reticlePhase * 6.5) * 0.10;
            this.reticleNode.visible = true;
            this.reticleNode.transform.position.set(wp.x, baseHeight + bob, wp.z);
            this.reticleNode.transform.scale.set(pulse, pulse, pulse);
            this.qReticle.setFromAxisAngle(AXIS_Y, this.reticlePhase * 2.6);
            this.reticleNode.transform.rotation.copy(this.qReticle);
        }
    }

    public stepOnFoot(
        dt: number,
        intent: PlayerIntent,
        originX: number,
        originY: number,
        originZ: number,
        movement: PlayerMovement | null,
        worldRoot: Node | null,
        dinoTargets: DinoHurtbox[],
    ): void {
        this.resolveModules();
        if (this.targetDisplayTimer > 0.0) this.targetDisplayTimer = Math.max(0.0, this.targetDisplayTimer - dt);
        if (this.throwAnimTimer > 0.0) {
            this.throwAnimTimer = Math.max(0.0, this.throwAnimTimer - dt);
            if (this.throwAnimTimer <= 0.0) this.throwAnimKind = 'none';
        }

        // Auto-release lock-on using the target dinosaur's size-scaled break range!
        if (this.lockedDino !== null) {
            const ln = this.lockedDino.node;
            if (ln === null || !ln.active || ln.destroyed || this.lockedDino.isLoadedOrUnavailable()) {
                this.lockedDino = null;
            } else {
                const lwp = getWorldPos(ln);
                const dx: number = lwp.x - originX;
                const dz: number = lwp.z - originZ;
                const breakR: number = this.lockedDino.lockBreakRange;
                if (dx * dx + dz * dz > breakR * breakR) {
                    this.lockedDino = null;
                } else {
                    this.lastTargetDino = this.lockedDino;
                    this.targetDisplayTimer = 2.0;
                }
            }
        }

        if (intent.lockOnPressed) {
            this.toggleLockOn(originX, originZ, dinoTargets);
        }

        const stunned: boolean = this.hurtbox !== null && this.hurtbox.isHitStunned;

        // Dodge-cancel or hit-stun interrupt out of swing cleanly!
        if (stunned || (movement !== null && movement.isDodging)) {
            this.melee?.cancelForDodge();
        }

        // Aim toward locked target if locked, otherwise along camera lookYaw!
        let aimYaw: number = intent.lookYaw;
        if (this.lockedDino !== null && this.lockedDino.node !== null) {
            const lwp = getWorldPos(this.lockedDino.node);
            const dx: number = lwp.x - originX;
            const dz: number = lwp.z - originZ;
            if (dx * dx + dz * dz > 0.04) aimYaw = Math.atan2(dx, dz);
        }
        const aimX: number = Math.sin(aimYaw);
        const aimZ: number = Math.cos(aimYaw);

        if (!stunned) {
            if (intent.meleePressed) {
                this.melee?.requestLight(aimYaw, movement);
            } else if (intent.heavyMeleePressed) {
                this.melee?.requestHeavy(aimYaw, movement);
            }
        }

        if (this.melee !== null) {
            this.melee.step(dt, worldRoot, originX, originY, originZ, movement, dinoTargets);
            if (this.melee.lastHitDino !== null) {
                const hitDino = this.melee.lastHitDino;
                this.lastTargetDino = hitDino;
                this.targetDisplayTimer = 6.0;
                const dNetId: number = hitDino.ai !== null ? hitDino.ai.netId : 0;
                const isHeavy: boolean = this.melee.activeAttack === 'heavy';
                const dmg: number = isHeavy ? this.melee.heavyStaminaDrain : this.melee.baseStaminaDrain;
                this.onCombatAction?.(1, dNetId, originX, originY, originZ, aimX, 0.0, aimZ, dmg, isHeavy ? 1 : 0);
                this.melee.lastHitDino = null;
            }
            if (this.melee.lastHitSummary !== '') {
                this.combatBannerText = this.melee.lastHitSummary;
                this.melee.lastHitSummary = '';
            }
        }

        this.gadgets?.step(dt, dinoTargets);
        this.hurtbox?.step(dt);

        if (!stunned && worldRoot !== null && this.gadgets !== null) {
            if (intent.bolaPressed && this.gadgets.tryThrowBola(worldRoot, originX, originY, originZ, aimX, aimZ)) {
                this.throwAnimTimer = 0.42;
                this.throwAnimKind = 'bola';
                this.onCombatAction?.(2, 0, originX, originY, originZ, aimX, 0.0, aimZ, 0.0, 0);
            }
            if (intent.lurePressed && this.gadgets.tryDeployLure(worldRoot, originX, originZ, aimX, aimZ)) {
                this.throwAnimTimer = 0.42;
                this.throwAnimKind = 'lure';
                this.onCombatAction?.(3, 0, originX, originY, originZ, aimX, 0.0, aimZ, 0.0, 0);
            }
            if (intent.trapPressed && this.gadgets.tryDeployTrap(worldRoot, originX, originZ, aimX, aimZ)) {
                this.throwAnimTimer = 0.48;
                this.throwAnimKind = 'trap';
                this.onCombatAction?.(4, 0, originX, originY, originZ, aimX, 0.0, aimZ, 0.0, 0);
            }
        }
    }

    public stepWhileDriving(dt: number, worldRoot: Node | null, dinoTargets: DinoHurtbox[]): void {
        this.resolveModules();
        this.lockedDino = null;
        if (this.reticleNode !== null) this.reticleNode.visible = false;
        if (this.targetDisplayTimer > 0.0) this.targetDisplayTimer = Math.max(0.0, this.targetDisplayTimer - dt);
        this.melee?.step(dt, worldRoot, 0.0, 0.0, 0.0, null, dinoTargets);
        this.gadgets?.step(dt, dinoTargets);
        this.hurtbox?.step(dt);
    }
}
