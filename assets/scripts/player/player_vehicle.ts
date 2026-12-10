import { CharacterController3D } from '@engine/component/character_controller_3d';
import { Component } from '@engine/component/component';
import { RigidBody3D } from '@engine/component/rigid_body_3d';
import { VehicleController3D } from '@engine/component/vehicle_controller_3d';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import { getWorldPos, getWorldRot } from '../dino_snapshot';
import type { PlayerIntent } from './player_intent';
import type { PlayerMovement } from './player_movement';

const AXIS_Y: Vector3 = new Vector3(0.0, 1.0, 0.0);

const PRESET_IDS: string[] = [
    'safari-tier-1',
    'safari-tier-2',
    'safari-tier-3',
    'sport-drift',
    'rally',
];

/**
 * Handles seamless Player ↔ Safari Rig boarding, dismounting, and forwarding PlayerIntent
 * into VehicleController3D while seated (netcode-ready intent handoff).
 */
@serializable()
export class PlayerVehicle extends Component {
    @property({ group: 'Interaction', min: 2.0, max: 8.0, step: 0.25, tooltip: 'Distance from Safari Rig to board with E (m).' })
    public boardRange: number = 4.2;

    @property({ group: 'Dismount', min: 1.8, max: 4.5, step: 0.1, tooltip: 'Lateral exit distance beside driver door on dismount (m).' })
    public exitSideOffset: number = 2.75;

    @property({ group: 'Spawn', tooltip: 'Safari Rig safe reset position.' })
    public resetPosition: Vector3 = new Vector3(0.0, 1.05, -14.0);

    @skipSerialize() public isSeated: boolean = true;
    @skipSerialize() public isPassenger: boolean = false;
    @skipSerialize() public driverOccupiedByRemote: boolean = false;
    @skipSerialize() public vehicleNode: Node | null = null;
    @skipSerialize() public vehicleController: VehicleController3D | null = null;
    @skipSerialize() private readonly scratchRight: Vector3 = new Vector3();
    @skipSerialize() private readonly scratchMount: Vector3 = new Vector3();
    @skipSerialize() private readonly scratchRigPos: Vector3 = new Vector3();
    @skipSerialize() private readonly scratchRigRot: Quaternion = new Quaternion();
    @skipSerialize() private readonly scratchYawQuat: Quaternion = new Quaternion();

    public get isDriver(): boolean {
        return this.isSeated && !this.isPassenger;
    }

    public bindVehicle(rigNode: Node | null): void {
        this.vehicleNode = rigNode;
        this.vehicleController = rigNode !== null ? rigNode.getComponent(VehicleController3D) : null;
    }

    public distanceToRig(px: number, pz: number): number {
        const rig = this.vehicleNode;
        if (rig === null || rig.destroyed) return 9999.0;
        const rwp = getWorldPos(rig);
        const dx: number = rwp.x - px;
        const dz: number = rwp.z - pz;
        return Math.sqrt(dx * dx + dz * dz);
    }

    public enterVehicle(playerNode: Node | null, avatarRoot: Node | null): boolean {
        if (this.vehicleNode === null || this.vehicleController === null) return false;
        this.isSeated = true;
        this.isPassenger = false;
        if (avatarRoot !== null) avatarRoot.visible = false;

        // Restore normal driving damping & release parking brake; upright rig if tipped!
        const rig = this.vehicleNode;
        const body = rig.getComponent(RigidBody3D);
        if (body !== null) {
            body.linearDamping = 0.02;
            body.angularDamping = 0.08;
            const upVec = new Vector3(0.0, 1.0, 0.0).applyQuaternion(getWorldRot(rig));
            if (upVec.y < 0.6 && body.body !== null) {
                const rwp = getWorldPos(rig);
                rwp.y = Math.max(1.15, rwp.y + 0.5);
                rig.transform.rotation.set(0.0, 0.0, 0.0, 1.0);
                body.body.setPose(rwp, rig.transform.rotation);
                body.setLinearVelocity(0.0, 0.0, 0.0);
                body.setAngularVelocity(0.0, 0.0, 0.0);
            }
        }
        this.vehicleController.intent.handbrake = 0.0;

        if (playerNode !== null) {
            // Park kinematic capsule out of physics raycast space while seated so VehicleChaseCamera never hits it!
            const cc = playerNode.getComponent(CharacterController3D);
            if (cc !== null) {
                cc.motorState.position.set(0.0, -200.0, 0.0);
                cc.motorState.velocity.set(0.0, 0.0, 0.0);
                cc.commitStateToNode();
                cc.active = false;
            }
            const rwp = getWorldPos(this.vehicleNode);
            const parent = playerNode.parent;
            if (parent !== null) {
                const pwp = getWorldPos(parent);
                playerNode.transform.position.set(rwp.x - pwp.x, rwp.y - pwp.y, rwp.z - pwp.z);
            } else {
                playerNode.transform.position.copy(rwp);
            }
        }
        return true;
    }

    /** Mount the Safari Rig Passenger Roof-Bar Turret (360° moving Field Photo Camera & Bola/Lure/Trap platform!). */
    public enterPassengerSeat(playerNode: Node | null, avatarRoot: Node | null): boolean {
        if (this.vehicleNode === null) return false;
        this.isSeated = true;
        this.isPassenger = true;
        if (avatarRoot !== null) avatarRoot.visible = true;

        if (playerNode !== null) {
            const cc = playerNode.getComponent(CharacterController3D);
            if (cc !== null) {
                cc.motorState.position.set(0.0, -200.0, 0.0);
                cc.motorState.velocity.set(0.0, 0.0, 0.0);
                cc.commitStateToNode();
                cc.active = false;
            }
            this.stepPassengerMount(playerNode, 0.0);
        }
        return true;
    }

    public stepPassengerMount(playerNode: Node | null, aimYaw: number): void {
        const rig = this.vehicleNode;
        if (rig === null || playerNode === null) return;
        getWorldPos(rig, this.scratchRigPos);
        getWorldRot(rig, this.scratchRigRot);
        this.scratchMount.set(0.0, 1.55, -0.45).applyQuaternion(this.scratchRigRot);
        const wx: number = this.scratchRigPos.x + this.scratchMount.x;
        const wy: number = this.scratchRigPos.y + this.scratchMount.y;
        const wz: number = this.scratchRigPos.z + this.scratchMount.z;
        const pParent = playerNode.parent;
        if (pParent !== null) {
            const pwp = getWorldPos(pParent);
            playerNode.transform.position.set(wx - pwp.x, wy - pwp.y, wz - pwp.z);
        } else {
            playerNode.transform.position.set(wx, wy, wz);
        }
        this.scratchYawQuat.setFromAxisAngle(AXIS_Y, aimYaw);
        playerNode.transform.rotation.copy(this.scratchYawQuat);
    }

    public exitVehicle(movement: PlayerMovement | null, avatarRoot: Node | null): boolean {
        const rig = this.vehicleNode;
        if (rig === null || rig.destroyed) return false;
        const wasPassenger: boolean = this.isPassenger;
        this.isSeated = false;
        this.isPassenger = false;

        // Re-enable CharacterController3D before teleporting beside door
        const playerNode = movement !== null ? movement.node : null;
        if (playerNode !== null) {
            const cc = playerNode.getComponent(CharacterController3D);
            if (cc !== null) cc.active = true;
        }

        // Only engage Park lock when local driver dismounts an authoritative Rig (never slam a Co-Op driver's brakes!)
        if (!wasPassenger && this.vehicleController !== null && this.vehicleController.authorityMode === 'authoritative') {
            const vi = this.vehicleController.intent;
            vi.throttle = 0.0;
            vi.brake = 0.0;
            vi.steer = 0.0;
            vi.handbrake = 1.0;
            vi.clutch = 0.0;
            vi.boost = 0.0;
            vi.shiftUp = false;
            vi.shiftDown = false;
            const body = rig.getComponent(RigidBody3D);
            if (body !== null) {
                body.linearDamping = 3.5;
                body.angularDamping = 4.5;
            }
        }

        // Driver exits left (-right); Passenger exits right (+right) so co-op partners never overlap on exit!
        const rwp = getWorldPos(rig);
        const rwq = getWorldRot(rig);
        this.scratchRight.set(1.0, 0.0, 0.0).applyQuaternion(rwq);
        const rx: number = this.scratchRight.x;
        const rz: number = this.scratchRight.z;
        const len: number = Math.sqrt(rx * rx + rz * rz) || 1.0;
        const sideSign: number = wasPassenger ? 1.0 : -1.0;
        const exitX: number = rwp.x + (rx / len) * this.exitSideOffset * sideSign;
        const exitZ: number = rwp.z + (rz / len) * this.exitSideOffset * sideSign;

        // Compute rig heading yaw
        const fwd = new Vector3(0.0, 0.0, 1.0).applyQuaternion(rwq);
        const yaw: number = Math.atan2(fwd.x, fwd.z);

        if (avatarRoot !== null) avatarRoot.visible = true;
        if (movement !== null) {
            movement.teleport(exitX, Math.max(1.05, rwp.y + 0.35), exitZ, yaw);
        }
        return true;
    }

    public stepParked(): void {
        const rig = this.vehicleNode;
        const veh = this.vehicleController;
        if (rig === null || veh === null || veh.authorityMode !== 'authoritative') return;
        const vi = veh.intent;
        vi.throttle = 0.0;
        vi.brake = 0.0;
        vi.steer = 0.0;
        vi.handbrake = 1.0;
        vi.boost = 0.0;

        // Hold parked rig rock-steady once rolled to a stop (zero slow creep!)
        const body = rig.getComponent(RigidBody3D);
        if (body !== null) {
            const lv = body.linearVelocity;
            const spdSq: number = lv.x * lv.x + lv.z * lv.z;
            if (spdSq < 0.35 * 0.35) {
                body.setLinearVelocity(0.0, lv.y, 0.0);
                body.setAngularVelocity(0.0, 0.0, 0.0);
            }
        }
    }

    public stepSeatedDriving(intent: PlayerIntent, playerNode: Node | null): void {
        const rig = this.vehicleNode;
        const veh = this.vehicleController;
        if (rig === null || veh === null) return;

        // Forward clean VehicleIntent3D with true auto-hold when neither gas nor brake is pressed (zero idle creep!)
        const vi = veh.intent;
        const noPedals: boolean = intent.throttle <= 0.01 && intent.brake <= 0.01;
        const autoHold: boolean = noPedals && veh.speedMps < 1.25;
        vi.throttle = intent.throttle;
        vi.brake = intent.brake;
        vi.steer = intent.steer;
        vi.handbrake = (intent.handbrake || autoHold) ? 1.0 : 0.0;
        // Disengage clutch while idling at rest so automatic idle torque never creeps the front wheels forward!
        vi.clutch = autoHold ? 1.0 : intent.clutch;
        vi.boost = intent.boost ? 1.0 : 0.0;
        vi.shiftUp = intent.shiftUp;
        vi.shiftDown = intent.shiftDown;

        if (autoHold) {
            const body = rig.getComponent(RigidBody3D);
            if (body !== null) {
                const lv = body.linearVelocity;
                const spdSq: number = lv.x * lv.x + lv.z * lv.z;
                if (spdSq < 0.25 * 0.25) {
                    body.setLinearVelocity(0.0, lv.y, 0.0);
                    body.setAngularVelocity(0.0, 0.0, 0.0);
                } else {
                    body.setLinearVelocity(lv.x * 0.86, lv.y, lv.z * 0.86);
                }
            }
        }

        if (intent.presetSlot >= 1 && intent.presetSlot <= PRESET_IDS.length) {
            const targetPreset = PRESET_IDS[intent.presetSlot - 1]!;
            if (veh.preset !== targetPreset) {
                veh.preset = targetPreset;
                veh.applyPreset(targetPreset);
            }
        }

        if (intent.resetRig) {
            const rigParent = rig.parent;
            if (rigParent !== null) {
                const pwp = getWorldPos(rigParent);
                rig.transform.position.set(
                    this.resetPosition.x - pwp.x,
                    this.resetPosition.y - pwp.y,
                    this.resetPosition.z - pwp.z,
                );
            } else {
                rig.transform.position.copy(this.resetPosition);
            }
            rig.transform.rotation.set(0.0, 0.0, 0.0, 1.0);
            const body = rig.getComponent(RigidBody3D);
            if (body !== null && body.body !== null) {
                body.body.setPose(this.resetPosition, rig.transform.rotation);
                body.setLinearVelocity(0.0, 0.0, 0.0);
                body.setAngularVelocity(0.0, 0.0, 0.0);
            }
            veh.motor.resetState(veh.config);
        }

        // Keep player node tracking cab world position while seated
        if (playerNode !== null) {
            const rwp = getWorldPos(rig);
            const pParent = playerNode.parent;
            if (pParent !== null) {
                const pwp = getWorldPos(pParent);
                playerNode.transform.position.set(rwp.x - pwp.x, rwp.y + 0.9 - pwp.y, rwp.z - pwp.z);
            } else {
                playerNode.transform.position.set(rwp.x, rwp.y + 0.9, rwp.z);
            }
        }
    }
}
