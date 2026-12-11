import { Component } from '@engine/component/component';
import { Mesh3D } from '@engine/component/mesh_3d';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import { Node } from '@engine/node/node';
import { GameAudioManager } from '../audio/game_audio_manager';
import { getWorldPos } from '../dino_snapshot';
import type { DinoHurtbox } from '../dinos/dino_hurtbox';
import { WorldVfxManager } from '../vfx/world_vfx_manager';
import { RanchTerrainPhysics } from '../world/ranch_terrain_physics';

const AXIS_Y: Vector3 = new Vector3(0.0, 1.0, 0.0);

export class ActiveBola {
    public node: Node;
    public x: number;
    public y: number;
    public z: number;
    public vx: number;
    public vy: number;
    public vz: number;
    public spin: number = 0.0;
    public life: number = 1.6;
    constructor(node: Node, x: number, y: number, z: number, vx: number, vy: number, vz: number) {
        this.node = node;
        this.x = x; this.y = y; this.z = z;
        this.vx = vx; this.vy = vy; this.vz = vz;
    }
}

export class ActiveLure {
    public node: Node;
    public x: number;
    public z: number;
    public radius: number;
    public life: number;
    public pulsePhase: number = 0.0;
    constructor(node: Node, x: number, z: number, radius: number, life: number) {
        this.node = node;
        this.x = x; this.z = z;
        this.radius = radius;
        this.life = life;
    }
}

export class ActiveNetTrap {
    public node: Node;
    public x: number;
    public z: number;
    public triggerRadius: number;
    public life: number;
    public triggered: boolean = false;
    constructor(node: Node, x: number, z: number, triggerRadius: number, life: number) {
        this.node = node;
        this.x = x; this.z = z;
        this.triggerRadius = triggerRadius;
        this.life = life;
    }
}

/**
 * Behavior-shaping wrangling gadgets:
 * - Q: Tangle Bolas (projectile snare + stamina drain — ideal for fleeing Gallimimus / flanking Raptors)
 * - G: Sonic Lure Beacon (attracts nearby dinos — ideal for separating a target or baiting into a trap)
 * - T: Spring Net Trap (ground trap that stops a Triceratops charge cold & drains heavy stamina!)
 */
@serializable()
export class PlayerGadgets extends Component {
    @property({ group: 'Assets', tooltip: 'GLB asset for thrown Tangle Bolas.' })
    public bolaModel: string = 'assets/models/props/tranq_bolas.glb';

    @property({ group: 'Assets', tooltip: 'GLB asset for deployed Sonic Lure Beacon.' })
    public lureModel: string = 'assets/models/props/sonic_lure.glb';

    @property({ group: 'Assets', tooltip: 'GLB asset for deployed Spring Net Trap.' })
    public trapModel: string = 'assets/models/props/net_trap.glb';

    @property({ group: 'Tangle Bolas', min: 1.0, max: 12.0, step: 0.5 }) public bolaCooldown: number = 4.2;
    @property({ group: 'Tangle Bolas', min: 12, max: 40, step: 1 }) public bolaSpeed: number = 24.0;
    @property({ group: 'Tangle Bolas', min: 10, max: 60, step: 2 }) public bolaStaminaDrain: number = 20.0;
    @property({ group: 'Tangle Bolas', min: 1.5, max: 8.0, step: 0.2 }) public bolaSnareSeconds: number = 2.8;

    @property({ group: 'Sonic Lure', min: 2.0, max: 16.0, step: 0.5 }) public lureCooldown: number = 5.5;
    @property({ group: 'Sonic Lure', min: 10, max: 40, step: 1 }) public lureRadius: number = 26.0;
    @property({ group: 'Sonic Lure', min: 3.0, max: 15.0, step: 0.5 }) public lureDuration: number = 8.0;

    @property({ group: 'Net Trap', min: 2.0, max: 16.0, step: 0.5 }) public trapCooldown: number = 6.5;
    @property({ group: 'Net Trap', min: 1.5, max: 5.0, step: 0.2 }) public trapTriggerRadius: number = 2.6;
    @property({ group: 'Net Trap', min: 20, max: 90, step: 5 }) public trapStaminaDrain: number = 46.0;
    @property({ group: 'Net Trap', min: 1.5, max: 8.0, step: 0.2 }) public trapSnareSeconds: number = 3.0;

    @skipSerialize() public bolaCooldownTimer: number = 0.0;
    @skipSerialize() public lureCooldownTimer: number = 0.0;
    @skipSerialize() public trapCooldownTimer: number = 0.0;
    @skipSerialize() public readonly activeBolas: ActiveBola[] = [];
    @skipSerialize() public readonly activeLures: ActiveLure[] = [];
    @skipSerialize() public readonly activeTraps: ActiveNetTrap[] = [];
    @skipSerialize() public lastEventText: string = '';
    @skipSerialize() private readonly qSpin: Quaternion = new Quaternion();

    public tryThrowBola(parent: Node, ox: number, oy: number, oz: number, fwdX: number, fwdZ: number): boolean {
        if (this.bolaCooldownTimer > 0.0) return false;
        this.bolaCooldownTimer = this.bolaCooldown;

        const n = new Node('Gadget_Bola');
        n.transform.renderSpace = 'world';
        n.transform.position.set(ox + fwdX * 0.9, oy + 1.15, oz + fwdZ * 0.9);
        const m = n.addComponent(new Mesh3D());
        m.asset = this.bolaModel;
        m.castShadows = true;
        parent.addChild(n);

        this.activeBolas.push(new ActiveBola(
            n,
            ox + fwdX * 0.9,
            oy + 1.15,
            oz + fwdZ * 0.9,
            fwdX * this.bolaSpeed,
            3.2,
            fwdZ * this.bolaSpeed,
        ));
        this.lastEventText = 'Tangle Bolas thrown!';
        GameAudioManager.playBolaThrow(this.node?.scene?.services ?? null, n.transform.position);
        return true;
    }

    public tryDeployLure(parent: Node, ox: number, oz: number, fwdX: number, fwdZ: number): boolean {
        if (this.lureCooldownTimer > 0.0) return false;
        this.lureCooldownTimer = this.lureCooldown;

        // Keep at most 2 active sonic lures in the field
        while (this.activeLures.length >= 2) {
            const old = this.activeLures.shift()!;
            old.node.destroy();
        }

        const lx: number = ox + fwdX * 4.5;
        const lz: number = oz + fwdZ * 4.5;
        const ly: number = RanchTerrainPhysics.sampleHeightOrZero(lx, lz);
        const n = new Node('Gadget_SonicLure');
        n.transform.renderSpace = 'world';
        n.transform.position.set(lx, ly, lz);
        const m = n.addComponent(new Mesh3D());
        m.asset = this.lureModel;
        m.castShadows = true;
        parent.addChild(n);

        this.activeLures.push(new ActiveLure(n, lx, lz, this.lureRadius, this.lureDuration));
        this.lastEventText = 'Sonic Lure deployed — drawing nearby dinos!';
        GameAudioManager.playBuildPlace(this.node?.scene?.services ?? null, n.transform.position);
        return true;
    }

    public tryDeployTrap(parent: Node, ox: number, oz: number, fwdX: number, fwdZ: number): boolean {
        if (this.trapCooldownTimer > 0.0) return false;
        this.trapCooldownTimer = this.trapCooldown;

        while (this.activeTraps.length >= 3) {
            const old = this.activeTraps.shift()!;
            old.node.destroy();
        }

        const tx: number = ox + fwdX * 2.4;
        const tz: number = oz + fwdZ * 2.4;
        const ty: number = RanchTerrainPhysics.sampleHeightOrZero(tx, tz) + 0.02;
        const n = new Node('Gadget_NetTrap');
        n.transform.renderSpace = 'world';
        n.transform.position.set(tx, ty, tz);
        const m = n.addComponent(new Mesh3D());
        m.asset = this.trapModel;
        m.castShadows = true;
        parent.addChild(n);

        this.activeTraps.push(new ActiveNetTrap(n, tx, tz, this.trapTriggerRadius, 35.0));
        this.lastEventText = 'Spring Net Trap armed!';
        GameAudioManager.playBuildPlace(this.node?.scene?.services ?? null, n.transform.position);
        return true;
    }

    public step(dt: number, targets: DinoHurtbox[]): void {
        if (this.bolaCooldownTimer > 0.0) this.bolaCooldownTimer = Math.max(0.0, this.bolaCooldownTimer - dt);
        if (this.lureCooldownTimer > 0.0) this.lureCooldownTimer = Math.max(0.0, this.lureCooldownTimer - dt);
        if (this.trapCooldownTimer > 0.0) this.trapCooldownTimer = Math.max(0.0, this.trapCooldownTimer - dt);

        // Step flying Tangle Bolas
        for (let i: number = this.activeBolas.length - 1; i >= 0; i--) {
            const b = this.activeBolas[i]!;
            b.life -= dt;
            b.vy -= 14.0 * dt;
            b.x += b.vx * dt;
            b.y += b.vy * dt;
            b.z += b.vz * dt;
            b.spin += 18.0 * dt;
            b.node.transform.position.set(b.x, Math.max(0.15, b.y), b.z);
            this.qSpin.setFromAxisAngle(AXIS_Y, b.spin);
            b.node.transform.rotation.copy(this.qSpin);

            let hit: boolean = false;
            for (let t: number = 0; t < targets.length; t++) {
                const hb = targets[t]!;
                const dn = hb.node;
                if (dn === null || !dn.active || dn.destroyed || hb.isLoadedOrUnavailable()) continue;
                const dwp = getWorldPos(dn);
                const dx: number = dwp.x - b.x;
                const dz: number = dwp.z - b.z;
                const hitR: number = hb.hitRadius + 0.75;
                if (dx * dx + dz * dz <= hitR * hitR && Math.abs(b.y - dwp.y) <= 2.6) {
                    hb.applySnare(this.bolaStaminaDrain, this.bolaSnareSeconds, b.x, b.z);
                    this.lastEventText = `Bolas tangled ${hb.displayName()}!`;
                    WorldVfxManager.emitElectricBurst(dwp, false);
                    GameAudioManager.playTrapSnap(this.node?.scene?.services ?? null, dwp);
                    hit = true;
                    break;
                }
            }

            const gy: number = RanchTerrainPhysics.sampleHeightOrZero(b.x, b.z);
            if (hit || b.life <= 0.0 || b.y < gy + 0.05) {
                b.node.destroy();
                this.activeBolas.splice(i, 1);
            }
        }

        // Step active Sonic Lures
        for (let i: number = this.activeLures.length - 1; i >= 0; i--) {
            const lure = this.activeLures[i]!;
            lure.life -= dt;
            lure.pulsePhase += 5.5 * dt;
            const s: number = 1.0 + Math.sin(lure.pulsePhase) * 0.08;
            lure.node.transform.scale.set(s, s, s);
            if (lure.life <= 0.0) {
                lure.node.destroy();
                this.activeLures.splice(i, 1);
            }
        }

        // Step active Spring Net Traps
        for (let i: number = this.activeTraps.length - 1; i >= 0; i--) {
            const trap = this.activeTraps[i]!;
            trap.life -= dt;
            if (!trap.triggered) {
                for (let t: number = 0; t < targets.length; t++) {
                    const hb = targets[t]!;
                    const dn = hb.node;
                    if (dn === null || !dn.active || dn.destroyed || hb.isLoadedOrUnavailable() || hb.isFainted()) continue;
                    const dwp = getWorldPos(dn);
                    const dx: number = dwp.x - trap.x;
                    const dz: number = dwp.z - trap.z;
                    const tr: number = trap.triggerRadius + hb.hitRadius * 0.5;
                    if (dx * dx + dz * dz <= tr * tr) {
                        hb.applySnare(this.trapStaminaDrain, this.trapSnareSeconds, trap.x, trap.z);
                        this.lastEventText = `Net Trap snared ${hb.displayName()}!`;
                        WorldVfxManager.emitElectricBurst(dwp, true);
                        WorldVfxManager.stampElectricScorch(dwp, 2.2);
                        GameAudioManager.playTrapSnap(this.node?.scene?.services ?? null, dwp);
                        trap.triggered = true;
                        trap.life = 0.6;
                        trap.node.transform.scale.set(1.25, 1.8, 1.25);
                        break;
                    }
                }
            }
            if (trap.life <= 0.0) {
                trap.node.destroy();
                this.activeTraps.splice(i, 1);
            }
        }
    }
}
