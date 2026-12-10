import { BehaviourComponent } from '@engine/component/behaviour_component';
import { Mesh3D } from '@engine/component/mesh_3d';
import { Primitive3D } from '@engine/component/primitive_3d';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { serializable, skipSerialize } from '@engine/metadata/fields';
import { Node } from '@engine/node/node';
import { getWorldPos, getWorldRot } from '../dino_snapshot';
import type { HitWeight } from '../player/player_hurtbox';
import type { WranglerAttackKind } from '../player/procedural_wrangler_mesh';
import { WranglerMotionController, type WranglerThrowKind } from '../player/wrangler_motion_controller';
import { PlayerNetSnapshot, SEAT_DRIVER, SEAT_PASSENGER } from './coop_protocol';

const AXIS_Y: Vector3 = new Vector3(0.0, 1.0, 0.0);

class RemoteBurstFx {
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

function wrapAngle(a: number): number {
    let r: number = a;
    while (r > Math.PI) r -= Math.PI * 2.0;
    while (r < -Math.PI) r += Math.PI * 2.0;
    return r;
}

/**
 * Smoothly interpolated Co-Op Partner Wrangler avatar (`RemotePlayerAvatar`).
 *
 * Strictly zero-bone-sync: drives `WranglerMotionController` purely from compact
 * `PlayerNetSnapshot` velocity/action scalars! Mounts visibly on the Safari Rig
 * Passenger Roof-Bar Turret when `seatRole === SEAT_PASSENGER` and hides cleanly
 * inside the cab when `seatRole === SEAT_DRIVER`.
 */
@serializable()
export class RemotePlayerAvatar extends BehaviourComponent {
    @skipSerialize() public rigNode: Node | null = null;
    @skipSerialize() public peerId: number = -1;
    @skipSerialize() public partnerName: string = 'Ranger P2';

    @skipSerialize() private visualRoot: Node | null = null;
    @skipSerialize() private motion: WranglerMotionController | null = null;
    @skipSerialize() private batonNode: Node | null = null;
    @skipSerialize() private beaconNode: Node | null = null;

    @skipSerialize() private readonly targetSnap: PlayerNetSnapshot = new PlayerNetSnapshot();
    @skipSerialize() private hasSnapshot: boolean = false;
    @skipSerialize() private curX: number = 0.0;
    @skipSerialize() private curY: number = 0.0;
    @skipSerialize() private curZ: number = 0.0;
    @skipSerialize() private curYaw: number = 0.0;
    @skipSerialize() private beaconClock: number = 0.0;
    @skipSerialize() private readonly qRot: Quaternion = new Quaternion();
    @skipSerialize() private readonly scratchRigPos: Vector3 = new Vector3();
    @skipSerialize() private readonly scratchRigRot: Quaternion = new Quaternion();
    @skipSerialize() private readonly scratchMount: Vector3 = new Vector3();
    @skipSerialize() private readonly scratchTip: Vector3 = new Vector3();
    @skipSerialize() private prevAttackKind: string = 'none';
    @skipSerialize() private attackAnimClock: number = 0.0;
    @skipSerialize() private attackBurstFired: boolean = false;
    @skipSerialize() private readonly activeFx: RemoteBurstFx[] = [];

    public buildVisual(avatarVariant: string = 'm'): void {
        const owner = this.node;
        if (owner === null || this.visualRoot !== null) return;

        const vis = new Node('RemoteWranglerVisual');
        vis.transform.position.set(0.0, -0.9, 0.0);

        const ctrl = vis.addComponent(new WranglerMotionController());
        // Use the polished mocap rig (both male/female supported; wrangler_rig.glb has full 60+ clip mocap set)
        ctrl.asset = avatarVariant === 'f'
            ? 'assets/models/character/wrangler_rig.glb'
            : 'assets/models/character/wrangler_rig.glb';
        ctrl.castShadows = true;
        ctrl.receiveShadows = true;
        ctrl.defaultClip = 'Idle_Loop';
        ctrl.loop = true;
        ctrl.playOnAwake = true;
        ctrl.playInEditor = false;

        // Safari Hat
        const hat = new Node('Remote_SafariHat');
        const hatMesh = hat.addComponent(new Mesh3D());
        hatMesh.asset = 'assets/models/props/safari_hat.glb';
        hatMesh.castShadows = true;
        hatMesh.receiveShadows = true;
        vis.addChild(hat);
        ctrl.hatNode = hat;

        // Field Backpack
        const pack = new Node('Remote_Backpack');
        const packMesh = pack.addComponent(new Mesh3D());
        packMesh.asset = 'assets/models/props/wrangler_backpack.glb';
        packMesh.castShadows = true;
        packMesh.receiveShadows = true;
        vis.addChild(pack);
        ctrl.backpackNode = pack;

        // Wrangler Baton
        const baton = new Node('Remote_Baton');
        const batonMesh = baton.addComponent(new Mesh3D());
        batonMesh.asset = 'assets/models/props/wrangler_baton.glb';
        batonMesh.castShadows = true;
        batonMesh.receiveShadows = true;
        vis.addChild(baton);
        ctrl.batonNode = baton;

        // Subtle warm-gold Co-Op Partner diamond beacon floating overhead so partners are easy to spot across 1.6km!
        const beacon = new Node('CoopPartnerBeacon');
        beacon.transform.position.set(0.0, 2.25, 0.0);
        beacon.transform.scale.set(0.16, 0.16, 0.16);
        const bp = beacon.addComponent(new Primitive3D());
        bp.primitiveType = 'sphere';
        bp.castShadows = false;
        bp.receiveShadows = false;
        bp.tint.set(0.99, 0.80, 0.22, 1.0);
        vis.addChild(beacon);

        owner.addChild(vis);
        this.visualRoot = vis;
        this.motion = ctrl;
        this.batonNode = baton;
        this.beaconNode = beacon;
    }

    public applySnapshot(snap: PlayerNetSnapshot, snapNow: boolean = false): void {
        this.targetSnap.copy(snap);
        if (!this.hasSnapshot || snapNow) {
            this.curX = snap.posX;
            this.curY = snap.posY;
            this.curZ = snap.posZ;
            this.curYaw = snap.yaw;
            this.hasSnapshot = true;
        }
    }

    public override update(dt: number): void {
        const owner = this.node;
        if (owner === null || !this.hasSnapshot) return;
        const safeDt: number = Number.isFinite(dt) && dt > 0.0 ? Math.min(dt, 0.1) : 1.0 / 60.0;
        const s = this.targetSnap;

        if (this.visualRoot === null) {
            this.buildVisual(s.avatarVariant);
        }

        // Seat-aware visibility & mounting!
        if (s.seatRole === SEAT_DRIVER) {
            if (this.visualRoot !== null) this.visualRoot.visible = false;
            if (this.rigNode !== null) {
                getWorldPos(this.rigNode, this.scratchRigPos);
                owner.transform.position.copy(this.scratchRigPos);
            }
            return;
        }

        if (this.visualRoot !== null) this.visualRoot.visible = true;
        if (this.batonNode !== null) {
            this.batonNode.visible = !s.photoMode && s.seatRole !== SEAT_PASSENGER;
        }

        if (s.seatRole === SEAT_PASSENGER && this.rigNode !== null) {
            // Yaw updates here; exact chassis lock happens in lateUpdate() AFTER SafariRig interpolation!
            this.curYaw = wrapAngle(this.curYaw + wrapAngle(s.aimYaw - this.curYaw) * (1.0 - Math.exp(-16.0 * safeDt)));
        } else {
            // Smooth exponential interpolation with snap guard for large teleports (>12m)
            const dx: number = s.posX - this.curX;
            const dy: number = s.posY - this.curY;
            const dz: number = s.posZ - this.curZ;
            if (dx * dx + dy * dy + dz * dz > 144.0) {
                this.curX = s.posX;
                this.curY = s.posY;
                this.curZ = s.posZ;
                this.curYaw = s.yaw;
            } else {
                const alpha: number = 1.0 - Math.exp(-16.0 * safeDt);
                this.curX += dx * alpha;
                this.curY += dy * alpha;
                this.curZ += dz * alpha;
                this.curYaw = wrapAngle(this.curYaw + wrapAngle(s.yaw - this.curYaw) * alpha);
            }
        }

        owner.transform.position.set(this.curX, this.curY, this.curZ);
        this.qRot.setFromAxisAngle(AXIS_Y, this.curYaw);
        owner.transform.rotation.copy(this.qRot);

        if (this.beaconNode !== null) {
            this.beaconClock += safeDt;
            const bob: number = Math.sin(this.beaconClock * 4.0) * 0.06;
            this.beaconNode.transform.position.set(0.0, 2.25 + bob, 0.0);
        }

        // Feed zero-bone-sync locomotion & combat scalars into WranglerMotionController!
        const m = this.motion;
        if (m !== null) {
            if (s.seatRole === SEAT_PASSENGER) {
                m.localVelX = 0.0;
                m.localVelZ = 0.0;
                m.wishLocalX = 0.0;
                m.wishLocalZ = 0.0;
                m.speedXZ = 0.0;
                m.velY = 0.0;
                m.grounded = true;
                m.dodging = false;
                m.attackKind = 'none';
                m.throwKind = s.throwKind as WranglerThrowKind;
                m.hitWeight = 'none';
            } else {
                const sinY: number = Math.sin(this.curYaw);
                const cosY: number = Math.cos(this.curYaw);
                const lz: number = s.velX * sinY + s.velZ * cosY;
                const lx: number = s.velX * cosY - s.velZ * sinY;
                m.localVelZ = lz;
                m.localVelX = lx;
                m.wishLocalZ = lz;
                m.wishLocalX = lx;
                m.speedXZ = Math.sqrt(s.velX * s.velX + s.velZ * s.velZ);
                m.velY = s.velY;
                m.grounded = s.grounded;
                m.dodging = s.dodging;
                m.attackKind = s.attackKind as WranglerAttackKind;
                m.throwKind = s.throwKind as WranglerThrowKind;
                m.hitWeight = s.hitWeight as HitWeight;
            }
        }

        // Replicate P2's stun-rod impact burst VFX locally at their animated stun-rod head!
        this.stepAttackVfx(safeDt, s.seatRole === SEAT_PASSENGER ? 'none' : s.attackKind);
    }

    public override lateUpdate(_dt: number): void {
        const owner = this.node;
        if (owner === null || !this.hasSnapshot || this.rigNode === null) return;
        const s = this.targetSnap;
        if (s.seatRole === SEAT_PASSENGER) {
            // Lock 1:1 with the interpolated Safari Rig AFTER RigidBody3D / VehicleController3D update() (zero high-speed jitter!)
            getWorldPos(this.rigNode, this.scratchRigPos);
            getWorldRot(this.rigNode, this.scratchRigRot);
            this.scratchMount.set(0.0, 1.55, -0.45).applyQuaternion(this.scratchRigRot);
            this.curX = this.scratchRigPos.x + this.scratchMount.x;
            this.curY = this.scratchRigPos.y + this.scratchMount.y;
            this.curZ = this.scratchRigPos.z + this.scratchMount.z;
            owner.transform.position.set(this.curX, this.curY, this.curZ);
            this.qRot.setFromAxisAngle(AXIS_Y, this.curYaw);
            owner.transform.rotation.copy(this.qRot);
        } else if (s.seatRole === SEAT_DRIVER) {
            getWorldPos(this.rigNode, this.scratchRigPos);
            owner.transform.position.copy(this.scratchRigPos);
        }
    }

    public override onDestroy(): void {
        for (let i: number = 0; i < this.activeFx.length; i++) {
            const fx = this.activeFx[i]!;
            if (!fx.node.destroyed) fx.node.destroy();
        }
        this.activeFx.length = 0;
    }

    private stepAttackVfx(dt: number, attackKind: string): void {
        // Animate & clean up active remote bursts
        for (let i: number = this.activeFx.length - 1; i >= 0; i--) {
            const fx = this.activeFx[i]!;
            fx.age += dt;
            const t: number = fx.age / fx.duration;
            if (t >= 1.0) {
                if (!fx.node.destroyed) fx.node.destroy();
                this.activeFx.splice(i, 1);
            } else {
                const s: number = 0.22 + (fx.maxScale - 0.22) * Math.sin(t * Math.PI * 0.5);
                fx.node.transform.scale.set(s, Math.max(0.20, 0.95 - t * 0.72), s);
            }
        }

        if (attackKind !== this.prevAttackKind) {
            // If a brief swing ended before its local impact timer fired, still trigger its burst cleanly!
            if (this.prevAttackKind !== 'none' && !this.attackBurstFired) {
                this.spawnRemoteBurst(this.prevAttackKind);
            }
            this.prevAttackKind = attackKind;
            this.attackAnimClock = 0.0;
            this.attackBurstFired = false;
        }

        if (attackKind === 'none') return;
        this.attackAnimClock += dt;
        const impactDelay: number = attackKind === 'heavy'
            ? 0.41
            : (attackKind === 'light3' ? 0.47 : (attackKind === 'light2' ? 0.38 : 0.36));
        if (!this.attackBurstFired && this.attackAnimClock >= impactDelay) {
            this.attackBurstFired = true;
            this.spawnRemoteBurst(attackKind);
        }
    }

    private spawnRemoteBurst(attackKind: string): void {
        const owner = this.node;
        const scene = owner?.scene ?? null;
        if (owner === null || scene === null) return;

        const isHeavy: boolean = attackKind === 'heavy';
        const isFinisher: boolean = attackKind === 'light3';
        let bx: number = this.curX + Math.sin(this.curYaw) * (isHeavy ? 1.85 : 1.35);
        let by: number = isHeavy ? (this.curY - 0.65) : (this.curY + 0.15);
        let bz: number = this.curZ + Math.cos(this.curYaw) * (isHeavy ? 1.85 : 1.35);

        if (this.motion !== null && this.motion.getBatonHeadWorldPos(this.scratchTip)) {
            bx = this.scratchTip.x;
            by = isHeavy ? Math.max(this.curY - 0.82, this.scratchTip.y - 0.14) : (this.scratchTip.y - 0.14);
            bz = this.scratchTip.z;
        }

        const n = new Node('Vfx_RemoteStunBurst');
        n.transform.renderSpace = 'world';
        n.transform.position.set(bx, by, bz);
        n.transform.scale.set(0.22, 0.85, 0.22);
        const m = n.addComponent(new Mesh3D());
        m.asset = 'assets/models/props/stun_burst.glb';
        m.castShadows = false;
        m.receiveShadows = false;
        const parent = owner.parent ?? (scene.roots.length > 0 ? scene.roots[0]! : null);
        if (parent === null) return;
        parent.addChild(n);
        this.activeFx.push(new RemoteBurstFx(n, isHeavy ? 0.36 : 0.22, isHeavy ? 3.2 : (isFinisher ? 1.55 : 0.95)));
    }
}
