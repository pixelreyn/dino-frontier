import { BehaviourComponent } from '@engine/component/behaviour_component';
import { Camera } from '@engine/component/camera';
import { CharacterController3D } from '@engine/component/character_controller_3d';
import { VehicleChaseCamera } from '@engine/component/vehicle_chase_camera';
import { Time } from '@engine/game_loop/time';
import { InputSystem } from '@engine/input/input_system';
import { Matrix4 } from '@engine/math/Matrix4';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import { getWorldPos } from '../dino_snapshot';
import type { DinoHurtbox } from '../dinos/dino_hurtbox';
import { ensureGameInputActions } from '../input/game_input_actions';
import type { RigFlatbedController } from '../vehicle/rig_flatbed_controller';
import { PlayerCombatSystem } from './player_combat_system';
import { PlayerInteraction } from './player_interaction';
import { PlayerIntent } from './player_intent';
import { PlayerMovement } from './player_movement';
import { PlayerVehicle } from './player_vehicle';
import { ProceduralWranglerMesh } from './procedural_wrangler_mesh';
import { WranglerMotionController, type WranglerThrowKind } from './wrangler_motion_controller';

const UP_VEC: Vector3 = new Vector3(0.0, 1.0, 0.0);
const AXIS_X: Vector3 = new Vector3(1.0, 0.0, 0.0);
const AXIS_Y: Vector3 = new Vector3(0.0, 1.0, 0.0);

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : (v > hi ? hi : v);
}

/**
 * Top-level PlayerController orchestrating sibling prefab modules:
 *   PlayerController -> PlayerMovement, PlayerInteraction, PlayerVehicle, PlayerCombatSystem
 *
 * Strictly netcode-ready:
 * - Local InputSystem is sampled ONLY into `intent: PlayerIntent`.
 * - Every sibling module consumes `PlayerIntent` deterministically in `fixedUpdate()`.
 */
@serializable()
export class PlayerController extends BehaviourComponent {
    @property({ group: 'Network', options: ['authoritative', 'replicated'] })
    public authorityMode: string = 'authoritative';

    @property({ group: 'Modules', tooltip: 'On-foot CharacterController3D movement module.' })
    public movement: PlayerMovement | null = null;

    @property({ group: 'Modules', tooltip: 'Context-sensitive interaction module (E).' })
    public interaction: PlayerInteraction | null = null;

    @property({ group: 'Modules', tooltip: 'Safari Rig boarding & driving intent handoff module.' })
    public vehicle: PlayerVehicle | null = null;

    @property({ group: 'Modules', tooltip: 'Wrangling melee + gadgets + composure hurtbox module.' })
    public combat: PlayerCombatSystem | null = null;

    @property({ group: 'Visuals', tooltip: 'Child avatar root node hidden while seated inside the Safari Rig.' })
    public avatarRoot: Node | null = null;

    @property({ group: 'Visuals', tooltip: 'Child wrangler prod / baton visual animated during melee swings.' })
    public batonNode: Node | null = null;

    @property({ group: 'On-Foot Camera', min: 3.0, max: 12.0, step: 0.2 })
    public followDistance: number = 6.2;

    @property({ group: 'On-Foot Camera', min: 1.5, max: 6.0, step: 0.2 })
    public followHeight: number = 2.65;

    @property({ group: 'On-Foot Camera', min: 0.5, max: 3.0, step: 0.1 })
    public lookAtHeight: number = 1.35;

    @property({ group: 'On-Foot Camera', min: 0.001, max: 0.015, step: 0.0005 })
    public mouseOrbitSensitivity: number = 0.0032;

    @property({ group: 'On-Foot Camera', tooltip: 'Invert vertical mouse look pitch.' })
    public invertY: boolean = false;

    @skipSerialize() public readonly intent: PlayerIntent = new PlayerIntent();
    @skipSerialize() public mainCameraNode: Node | null = null;
    @skipSerialize() public chaseCamera: VehicleChaseCamera | null = null;
    @skipSerialize() public rigFlatbed: RigFlatbedController | null = null;
    @skipSerialize() public worldRoot: Node | null = null;
    @skipSerialize() public dinoTargets: DinoHurtbox[] = [];
    @skipSerialize() public statusBanner: string = '';
    @skipSerialize() public statusBannerTimer: number = 0.0;
    @skipSerialize() public haulModeToggleRequested: boolean = false;
    @skipSerialize() public buildModeActive: boolean = false;
    @skipSerialize() public buildWheelOpen: boolean = false;
    @skipSerialize() public droneCameraActive: boolean = false;
    @skipSerialize() public photoModeActive: boolean = false;
    @skipSerialize() public uiOverlayOpen: boolean = false;
    @skipSerialize() public suppressVehiclePresets: boolean = false;
    @skipSerialize() public seatSwitchRequested: boolean = false;
    @skipSerialize() public seatChangedCallback: ((seatRole: number) => void) | null = null;
    @skipSerialize() public loadDinoCallback: ((dinoNetId: number) => void) | null = null;
    @skipSerialize() public passengerThrowKind: WranglerThrowKind = 'none';
    @skipSerialize() public passengerThrowTimer: number = 0.0;

    @skipSerialize() private camYaw: number = 0.0;
    @skipSerialize() private camPitch: number = 0.26;
    @skipSerialize() private camInitialized: boolean = false;
    @skipSerialize() private readonly camPos: Vector3 = new Vector3(0.0, 3.0, -8.0);
    @skipSerialize() private readonly lookTarget: Vector3 = new Vector3();
    @skipSerialize() private readonly smoothedLookTarget: Vector3 = new Vector3();
    @skipSerialize() private readonly interpPlayerPos: Vector3 = new Vector3();
    @skipSerialize() private readonly interpLockPos: Vector3 = new Vector3();
    @skipSerialize() private readonly lookMat: Matrix4 = new Matrix4();
    @skipSerialize() private readonly lookQuat: Quaternion = new Quaternion();
    @skipSerialize() private readonly scratchPos: Vector3 = new Vector3();
    @skipSerialize() private readonly scratchScale: Vector3 = new Vector3(1.0, 1.0, 1.0);
    @skipSerialize() private readonly qSwing: Quaternion = new Quaternion();
    @skipSerialize() private readonly qYaw: Quaternion = new Quaternion();

    public resolveModules(): void {
        const node = this.node;
        if (node === null) return;
        if (this.movement === null) this.movement = node.getComponent(PlayerMovement);
        if (this.interaction === null) this.interaction = node.getComponent(PlayerInteraction);
        if (this.vehicle === null) this.vehicle = node.getComponent(PlayerVehicle);
        if (this.combat === null) this.combat = node.getComponent(PlayerCombatSystem);
        if (this.avatarRoot === null) {
            for (let i: number = 0; i < node.children.length; i++) {
                if (node.children[i]!.name === 'WranglerVisual') {
                    this.avatarRoot = node.children[i]!;
                    break;
                }
            }
        }
        if (this.batonNode === null && this.avatarRoot !== null) {
            for (let i: number = 0; i < this.avatarRoot.children.length; i++) {
                const ch = this.avatarRoot.children[i]!;
                if (ch.name === 'Costume_ShockBaton' || ch.name === 'WranglerBaton') {
                    this.batonNode = ch;
                    break;
                }
            }
        }
        if (this.combat !== null && this.combat.melee !== null) {
            this.combat.melee.avatarRoot = this.avatarRoot;
            this.combat.melee.batonNode = this.batonNode;
        }
        this.combat?.resolveModules();
    }

    public configureRuntime(
        rigNode: Node | null,
        flatbed: RigFlatbedController | null,
        cameraComp: Camera | null,
        chaseCam: VehicleChaseCamera | null,
        worldRoot: Node | null,
        startInVehicle: boolean,
    ): void {
        this.resolveModules();
        this.worldRoot = worldRoot;
        this.rigFlatbed = flatbed;
        this.mainCameraNode = cameraComp?.node ?? null;
        this.chaseCamera = chaseCam;
        this.vehicle?.bindVehicle(rigNode);

        if (startInVehicle && this.vehicle !== null && rigNode !== null) {
            this.vehicle.enterVehicle(this.node, this.avatarRoot);
            if (this.chaseCamera !== null) {
                this.chaseCamera.active = true;
                this.chaseCamera.target = rigNode;
                this.chaseCamera.snapToTarget();
            }
        } else if (this.vehicle !== null) {
            this.vehicle.isSeated = false;
            if (this.avatarRoot !== null) this.avatarRoot.visible = true;
            if (this.chaseCamera !== null) this.chaseCamera.active = false;
        }
    }

    public pushBanner(text: string, seconds: number = 3.2): void {
        this.statusBanner = text;
        this.statusBannerTimer = seconds;
    }

    public get isSeated(): boolean {
        return this.vehicle !== null && this.vehicle.isSeated;
    }

    public get isPassenger(): boolean {
        return this.vehicle !== null && this.vehicle.isPassenger;
    }

    public get isDriver(): boolean {
        return this.vehicle !== null && this.vehicle.isDriver;
    }

    public get cameraYaw(): number {
        return this.camYaw;
    }

    public get cameraPitch(): number {
        return this.camPitch;
    }

    public snapOnFootCamera(yaw?: number): void {
        if (yaw !== undefined) this.camYaw = yaw;
        this.camInitialized = false;
    }

    public override update(dt: number): void {
        this.resolveModules();
        if (this.statusBannerTimer > 0.0) {
            this.statusBannerTimer = Math.max(0.0, this.statusBannerTimer - dt);
        }
        if (this.passengerThrowTimer > 0.0) {
            this.passengerThrowTimer = Math.max(0.0, this.passengerThrowTimer - dt);
            if (this.passengerThrowTimer <= 0.0) this.passengerThrowKind = 'none';
        }

        if (this.authorityMode === 'authoritative') {
            this.sampleLocalInput(dt);
        }

        // Phase-lock on-foot visual & camera using exact Time.fixedAlpha before render()!
        // (Passenger Roof-Bar Turret mount & camera run in lateUpdate() AFTER RigidBody3D / VehicleController3D interpolation!)
        const time = this.services.find(Time);
        const alpha: number = time !== null ? clamp(time.fixedAlpha, 0.0, 1.0) : 1.0;

        if (!this.isSeated && !this.isPassenger) {
            this.movement?.applyVisualInterpolation(alpha);
            if (!this.droneCameraActive) {
                this.updateOnFootCamera(dt, alpha);
            }
        }
        if (this.avatarRoot !== null) {
            // Hide local Wrangler mesh in First-Person Photo Mode (and when seated in driver seat)
            this.avatarRoot.visible = !this.isSeated && !this.photoModeActive;
        }
        if (this.batonNode !== null) {
            this.batonNode.visible = !this.isSeated && !this.buildModeActive && !this.photoModeActive;
        }
        this.combat?.updateReticleVisual(dt, alpha, this.worldRoot);

        // Drive UE5-style WranglerMotionController (or legacy ProceduralWranglerMesh fallback) from live state!
        if (this.avatarRoot !== null) {
            const motion = this.avatarRoot.getComponent(WranglerMotionController);
            const cc = this.node !== null ? this.node.getComponent(CharacterController3D) : null;
            const melee = this.combat?.melee ?? null;
            const hb = this.combat?.hurtbox ?? null;

            if (motion !== null && this.isPassenger) {
                motion.localVelZ = 0.0;
                motion.localVelX = 0.0;
                motion.wishLocalZ = 0.0;
                motion.wishLocalX = 0.0;
                motion.speedXZ = 0.0;
                motion.velY = 0.0;
                motion.yawRate = 0.0;
                motion.isLockedOn = false;
                motion.grounded = true;
                motion.isExhausted = false;
                motion.hasLookAtTarget = false;
                motion.dodging = false;
                motion.mantling = false;
                motion.attackKind = 'none';
                motion.throwKind = this.passengerThrowKind;
                motion.hitWeight = 'none';
                motion.hitProgress = 0.0;
            } else if (motion !== null && this.movement !== null) {
                // Project BOTH actual velocity and desired trajectory (wishVel) into character-local frame (+Z forward, +X right!)
                const yaw: number = this.movement.facingYaw;
                const sinY: number = Math.sin(yaw);
                const cosY: number = Math.cos(yaw);
                const vx: number = this.movement.velX;
                const vz: number = this.movement.velZ;
                const wx: number = this.movement.wishVelX;
                const wz: number = this.movement.wishVelZ;
                motion.localVelZ = vx * sinY + vz * cosY;
                motion.localVelX = vx * cosY - vz * sinY;
                motion.wishLocalZ = wx * sinY + wz * cosY;
                motion.wishLocalX = wx * cosY - wz * sinY;
                motion.speedXZ = this.movement.speedXZ;
                motion.velY = this.movement.velY;
                motion.yawRate = this.movement.yawRate;
                motion.isLockedOn = this.movement.hasLockFacing;
                motion.grounded = cc !== null ? cc.grounded : true;
                motion.isExhausted = this.movement.energy < 22.0;

                // Locked-target Head & Upper-Spine look-at angle relative to facing
                const locked = this.combat?.lockedDino ?? null;
                if (locked !== null && locked.node !== null && !locked.node.destroyed && this.node !== null) {
                    const pwp = getWorldPos(this.node);
                    const lwp = getWorldPos(locked.node);
                    const dx: number = lwp.x - pwp.x;
                    const dz: number = lwp.z - pwp.z;
                    if (dx * dx + dz * dz > 0.25) {
                        let rel: number = Math.atan2(dx, dz) - yaw;
                        while (rel > Math.PI) rel -= Math.PI * 2.0;
                        while (rel < -Math.PI) rel += Math.PI * 2.0;
                        motion.hasLookAtTarget = true;
                        motion.lookAtLocalYaw = rel;
                    } else {
                        motion.hasLookAtTarget = false;
                    }
                } else {
                    motion.hasLookAtTarget = false;
                }

                motion.dodging = this.movement.isDodging;
                motion.dodgeLocalZ = this.movement.dodgeDirX * sinY + this.movement.dodgeDirZ * cosY;
                motion.dodgeLocalX = this.movement.dodgeDirX * cosY - this.movement.dodgeDirZ * sinY;
                motion.mantling = this.movement.isMantling;
                motion.mantleHigh = this.movement.mantleHigh;
                motion.attackKind = melee !== null ? melee.activeAttack : 'none';
                motion.attackDuration = melee !== null ? melee.attackDuration : 0.64;
                motion.throwKind = this.combat !== null ? this.combat.throwAnimKind : 'none';
                motion.hitWeight = hb !== null ? hb.hitWeight : 'none';
                motion.hitProgress = hb !== null ? hb.hitStunProgress : 0.0;
            } else {
                const anim = this.avatarRoot.getComponent(ProceduralWranglerMesh);
                if (anim !== null) {
                    anim.moveSpeed = this.movement !== null ? this.movement.speedXZ : 0.0;
                    anim.grounded = cc !== null ? cc.grounded : true;
                    anim.dodging = this.movement !== null && this.movement.isDodging;
                    anim.dodgeProgress = (this.movement !== null && this.movement.dodgeDuration > 0.01)
                        ? (1.0 - this.movement.dodgeTimer / this.movement.dodgeDuration)
                        : 0.0;
                    anim.attackKind = melee !== null ? melee.activeAttack : 'none';
                    anim.attackProgress = melee !== null ? melee.attackProgress : 0.0;
                    anim.throwProgress = (this.combat !== null && this.combat.throwAnimTimer > 0.0)
                        ? (1.0 - this.combat.throwAnimTimer / 0.42)
                        : 0.0;
                    anim.hitWeight = hb !== null ? hb.hitWeight : 'none';
                    anim.hitProgress = hb !== null ? hb.hitStunProgress : 0.0;
                }
            }
        }
    }

    public override lateUpdate(dt: number): void {
        if (this.isPassenger && this.node !== null) {
            // Runs AFTER RigidBody3D.update() / VehicleController3D.update() so Passenger & Camera lock 1:1 with the interpolated Safari Rig!
            this.vehicle?.stepPassengerMount(this.node, this.camYaw);
            if (!this.droneCameraActive && this.mainCameraNode !== null) {
                this.updatePassengerCamera(dt);
            }
        }
    }

    public override fixedUpdate(dt: number): void {
        this.resolveModules();
        const node = this.node;
        if (node === null) return;

        if (this.intent.toggleHaulModePressed) {
            this.haulModeToggleRequested = true;
        }

        const pwp = getWorldPos(node);
        const px: number = pwp.x;
        const pz: number = pwp.z;

        // Evaluate context-sensitive E prompt
        this.interaction?.evaluate(px, pz, this.vehicle, this.rigFlatbed, this.dinoTargets);

        // Handle [V] quick-switch between Driver Seat & Passenger Roof Mount (works in Solo AND Co-Op!)
        if (this.seatSwitchRequested && this.vehicle !== null && this.isSeated) {
            this.seatSwitchRequested = false;
            if (this.isPassenger) {
                if (!this.vehicle.driverOccupiedByRemote && this.vehicle.enterVehicle(node, this.avatarRoot)) {
                    if (this.chaseCamera !== null) {
                        this.chaseCamera.active = true;
                        this.chaseCamera.target = this.vehicle.vehicleNode;
                        this.chaseCamera.snapToTarget();
                    }
                    this.seatChangedCallback?.(1);
                    this.pushBanner('Switched to Safari Rig Driver Seat!', 2.6);
                } else {
                    this.pushBanner('Driver seat is occupied by your Co-Op partner!', 2.2);
                }
            } else if (this.vehicle.enterPassengerSeat(node, this.avatarRoot)) {
                if (this.chaseCamera !== null) this.chaseCamera.active = false;
                this.camInitialized = false;
                this.seatChangedCallback?.(2);
            }
        }

        // Handle E interaction press
        if (this.intent.interactPressed && this.interaction !== null) {
            const act = this.interaction.currentAction;
            if (act === 'dismount_rig' && this.vehicle !== null) {
                if (this.vehicle.exitVehicle(this.movement, this.avatarRoot)) {
                    if (this.chaseCamera !== null) this.chaseCamera.active = false;
                    this.camYaw = this.movement !== null ? this.movement.facingYaw : 0.0;
                    this.camInitialized = false;
                    this.seatChangedCallback?.(0);
                }
            } else if (act === 'board_rig' && this.vehicle !== null) {
                if (this.vehicle.enterVehicle(node, this.avatarRoot)) {
                    if (this.chaseCamera !== null) {
                        this.chaseCamera.active = true;
                        this.chaseCamera.target = this.vehicle.vehicleNode;
                        this.chaseCamera.snapToTarget();
                    }
                    this.seatChangedCallback?.(1);
                }
            } else if (act === 'board_passenger' && this.vehicle !== null) {
                if (this.vehicle.enterPassengerSeat(node, this.avatarRoot)) {
                    if (this.chaseCamera !== null) this.chaseCamera.active = false;
                    this.camInitialized = false;
                    this.seatChangedCallback?.(2);
                }
            } else if (act === 'load_dino' && this.interaction.candidateDino !== null && this.rigFlatbed !== null) {
                const dino = this.interaction.candidateDino;
                if (this.rigFlatbed.tryLoadDino(dino)) {
                    this.loadDinoCallback?.(dino.ai !== null ? dino.ai.netId : 0);
                    this.pushBanner(`Loaded ${dino.displayName()} (${dino.cargoMassKg()} kg) onto Flatbed!`, 4.0);
                }
            }
        }

        // Execute seated Driver driving, Passenger Roof-Mount gadgets, OR on-foot movement & combat
        if (this.isDriver) {
            this.vehicle?.stepSeatedDriving(this.intent, node);
            this.combat?.stepWhileDriving(dt, this.worldRoot, this.dinoTargets);
        } else if (this.isPassenger) {
            // Keep unoccupied Rig parked smoothly in Solo; let Co-Op Driver steer when occupied!
            if (this.vehicle !== null && !this.vehicle.driverOccupiedByRemote) {
                this.vehicle.stepParked();
            }
            this.vehicle?.stepPassengerMount(node, this.camYaw);
            const nwp = getWorldPos(node);
            const g = this.combat?.gadgets ?? null;
            if (g !== null && this.worldRoot !== null) {
                g.step(dt, this.dinoTargets);
                const aimX: number = Math.sin(this.camYaw);
                const aimZ: number = Math.cos(this.camYaw);
                const launchY: number = nwp.y + 0.55;
                if (this.intent.bolaPressed && g.tryThrowBola(this.worldRoot, nwp.x, launchY, nwp.z, aimX, aimZ)) {
                    this.passengerThrowKind = 'bola';
                    this.passengerThrowTimer = 0.42;
                    this.combat?.onCombatAction?.(2, 0, nwp.x, launchY, nwp.z, aimX, 0.0, aimZ, 0.0, 0);
                }
                if (this.intent.lurePressed && g.tryDeployLure(this.worldRoot, nwp.x, nwp.z, aimX, aimZ)) {
                    this.passengerThrowKind = 'lure';
                    this.passengerThrowTimer = 0.42;
                    this.combat?.onCombatAction?.(3, 0, nwp.x, nwp.y, nwp.z, aimX, 0.0, aimZ, 0.0, 0);
                }
                if (this.intent.trapPressed && g.tryDeployTrap(this.worldRoot, nwp.x, nwp.z, aimX, aimZ)) {
                    this.passengerThrowKind = 'trap';
                    this.passengerThrowTimer = 0.48;
                    this.combat?.onCombatAction?.(4, 0, nwp.x, nwp.y, nwp.z, aimX, 0.0, aimZ, 0.0, 0);
                }
                if (g.lastEventText !== '') {
                    this.pushBanner(g.lastEventText, 2.8);
                    g.lastEventText = '';
                }
            }
        } else {
            // Keep unmanned Safari Rig locked cleanly in Park (zero slow creep!)
            this.vehicle?.stepParked();
            if (this.movement !== null) {
                this.movement.isAttackingLock = this.combat?.melee?.isAttacking ?? false;
                this.movement.isHitStunLock = this.combat?.hurtbox?.isHitStunned ?? false;
                const locked = this.combat?.lockedDino ?? null;
                if (locked !== null && locked.node !== null && !locked.node.destroyed) {
                    const lwp = getWorldPos(locked.node);
                    const dx: number = lwp.x - px;
                    const dz: number = lwp.z - pz;
                    if (dx * dx + dz * dz > 0.16) {
                        this.movement.hasLockFacing = true;
                        this.movement.lockFacingYaw = Math.atan2(dx, dz);
                    } else {
                        this.movement.hasLockFacing = false;
                    }
                } else {
                    this.movement.hasLockFacing = false;
                }
                this.movement.stepOnFoot(dt, this.intent);
            }
            const nwp = getWorldPos(node);
            const nx: number = nwp.x;
            const ny: number = nwp.y;
            const nz: number = nwp.z;
            this.combat?.stepOnFoot(dt, this.intent, nx, ny, nz, this.movement, this.worldRoot, this.dinoTargets);

            // Surface combat & gadget feedback banners
            if (this.combat !== null && this.combat.combatBannerText !== '') {
                this.pushBanner(this.combat.combatBannerText, 2.4);
                this.combat.combatBannerText = '';
            } else if (this.combat?.gadgets !== null && this.combat?.gadgets !== undefined && this.combat.gadgets.lastEventText !== '') {
                this.pushBanner(this.combat.gadgets.lastEventText, 2.8);
                this.combat.gadgets.lastEventText = '';
            }

            // Gentle playful knockdown recovery back beside the Safari Rig
            if (this.combat?.hurtbox !== null && this.combat?.hurtbox !== undefined && this.combat.hurtbox.knockedDown) {
                this.combat.hurtbox.reset();
                this.vehicle?.exitVehicle(this.movement, this.avatarRoot);
                this.pushBanner('Knocked back! Dusted off beside the Safari Rig.', 3.2);
            }
        }

        this.intent.clearOneShots();
    }

    private sampleLocalInput(dt: number): void {
        const input = ensureGameInputActions(this.node?.scene?.services ?? null);
        if (input === null) return;
        if (input.isCapturingRebind) return;

        // Shared interaction, seat switch, haul-mode (only while driving/near rig), and pointer-lock controls
        if (!this.droneCameraActive && !this.photoModeActive && !this.buildModeActive && input.isActionPressed('interact')) {
            this.intent.interactPressed = true;
        }
        if (!this.droneCameraActive && !this.buildModeActive && !this.photoModeActive && this.isSeated && input.isActionPressed('rigSeatSwitch')) {
            this.seatSwitchRequested = true;
        }
        if (!this.buildModeActive && !this.photoModeActive && this.isSeated && input.isActionPressed('rigHaulMode')) {
            this.intent.toggleHaulModePressed = true;
        }
        if (this.uiOverlayOpen) {
            if (input.isPointerLockedState()) input.unlockPointer();
            this.intent.moveX = 0.0;
            this.intent.moveZ = 0.0;
            this.intent.sprint = false;
            this.intent.throttle = 0.0;
            this.intent.brake = 0.0;
            this.intent.steer = 0.0;
            this.intent.handbrake = true;
            return;
        }
        if (!this.buildModeActive && !this.photoModeActive && input.isMouseButtonPressed(0) && !input.isPointerLockedState()) input.lockPointer();
        if (input.isKeyPressed('Escape') && input.isPointerLockedState()) input.unlockPointer();

        if (this.droneCameraActive && !this.isSeated) {
            // Drone Overview Cam owns WASD/camera completely; keep Wrangler standing calmly in place!
            this.intent.moveX = 0.0;
            this.intent.moveZ = 0.0;
            this.intent.sprint = false;
            return;
        }

        if (this.isDriver) {
            // Driving controls (Keyboard + Gamepad triggers & left stick!)
            const w: boolean = input.isKeyDown('KeyW') || input.isKeyDown('ArrowUp');
            const s: boolean = input.isKeyDown('KeyS') || input.isKeyDown('ArrowDown');
            const a: boolean = input.isKeyDown('KeyA') || input.isKeyDown('ArrowLeft');
            const d: boolean = input.isKeyDown('KeyD') || input.isKeyDown('ArrowRight');
            const rt: number = input.getRawAxis('rightTrigger');
            const lt: number = input.getRawAxis('leftTrigger');
            const stickX: number = input.getRawAxis('leftStickX');

            this.intent.throttle = Math.max(w ? 1.0 : 0.0, rt > 0.05 ? rt : 0.0);
            this.intent.brake = Math.max(s ? 1.0 : 0.0, lt > 0.05 ? lt : 0.0);
            let steerVal: number = (d ? 1.0 : 0.0) - (a ? 1.0 : 0.0);
            if (Math.abs(stickX) > 0.14 && Math.abs(stickX) > Math.abs(steerVal)) steerVal = stickX;
            this.intent.steer = steerVal;
            this.intent.handbrake = input.isActionDown('jump');
            this.intent.clutch = 0.0;
            this.intent.boost = input.isActionDown('sprint') || input.isActionDown('rigBoostAlt');
            // Mode-clean driving controls: removed stray [R] teleport-reset, [Z/X] manual gears & [1-5] debug physics presets!
            this.intent.shiftDown = false;
            this.intent.shiftUp = false;
            this.intent.resetRig = false;
        } else if (this.isPassenger) {
            // Passenger Roof-Bar Turret: 360° free aim + moving Bolas / Lure / Trap / Photo Camera!
            this.intent.moveX = 0.0;
            this.intent.moveZ = 0.0;
            this.intent.sprint = false;
            if (!this.photoModeActive) {
                if (input.isActionPressed('gadgetBola') || input.isActionPressed('attackLight')) this.intent.bolaPressed = true;
                if (input.isActionPressed('gadgetLure')) this.intent.lurePressed = true;
                if (input.isActionPressed('gadgetTrap')) this.intent.trapPressed = true;
            }
            const orbitArrow: number = (input.isKeyDown('ArrowRight') ? 1.0 : 0.0) - (input.isKeyDown('ArrowLeft') ? 1.0 : 0.0);
            const rStickX: number = input.getRawAxis('rightStickX');
            const rStickY: number = input.getRawAxis('rightStickY');
            this.camYaw += (orbitArrow + (Math.abs(rStickX) > 0.14 ? rStickX : 0.0)) * 2.2 * dt;
            if (Math.abs(rStickY) > 0.14) {
                const ySign: number = this.invertY ? -1.0 : 1.0;
                const minP: number = this.photoModeActive ? -1.05 : -0.35;
                const maxP: number = this.photoModeActive ? 1.05 : 0.65;
                this.camPitch = clamp(this.camPitch + rStickY * ySign * 1.8 * dt, minP, maxP);
            }
            if (!this.buildWheelOpen && input.isPointerLockedState()) {
                const delta = input.getPointerDelta();
                if (delta !== null) {
                    const ySign: number = this.invertY ? 1.0 : -1.0;
                    const sens: number = this.photoModeActive ? this.mouseOrbitSensitivity * 0.72 : this.mouseOrbitSensitivity;
                    this.camYaw += delta.x * sens;
                    const minP: number = this.photoModeActive ? -1.05 : -0.35;
                    const maxP: number = this.photoModeActive ? 1.05 : 0.65;
                    this.camPitch = clamp(this.camPitch + delta.y * ySign * sens * 0.78, minP, maxP);
                }
            }
            this.intent.lookYaw = this.camYaw;
            this.intent.lookPitch = this.camPitch;
        } else {
            // On-foot Wrangler controls (Keyboard + Gamepad sticks & rebindable named actions!)
            const w: boolean = input.isKeyDown('KeyW');
            const s: boolean = input.isKeyDown('KeyS');
            const a: boolean = input.isKeyDown('KeyA');
            const d: boolean = input.isKeyDown('KeyD');
            let mx: number = (d ? 1.0 : 0.0) - (a ? 1.0 : 0.0);
            let mz: number = (w ? 1.0 : 0.0) - (s ? 1.0 : 0.0);
            const lsx: number = input.getRawAxis('leftStickX');
            const lsy: number = input.getRawAxis('leftStickY');
            if (Math.abs(lsx) > 0.14 && Math.abs(lsx) > Math.abs(mx)) mx = lsx;
            if (Math.abs(lsy) > 0.14 && Math.abs(lsy) > Math.abs(mz)) mz = -lsy;
            this.intent.moveX = mx;
            this.intent.moveZ = mz;
            this.intent.sprint = input.isActionDown('sprint') || input.isKeyDown('ShiftRight');

            if (!this.photoModeActive && input.isActionPressed('jump')) this.intent.jumpPressed = true;
            if (!this.buildModeActive && !this.photoModeActive) {
                if (input.isActionPressed('dodge')) this.intent.dodgePressed = true;
                if (input.isActionPressed('lockOn') || input.isMouseButtonPressed(1)) this.intent.lockOnPressed = true;

                if (input.isActionPressed('attackLight')) {
                    this.intent.meleePressed = true;
                }
                if (input.isActionPressed('attackHeavy')) {
                    this.intent.heavyMeleePressed = true;
                }
                if (input.isActionPressed('gadgetBola')) this.intent.bolaPressed = true;
                if (input.isActionPressed('gadgetLure')) this.intent.lurePressed = true;
                if (input.isActionPressed('gadgetTrap')) this.intent.trapPressed = true;
            }

            // Free pointer-locked mouse look + gamepad right stick (paused while a Build Mode Rotary Wheel is open!)
            const orbitArrow: number = (input.isKeyDown('ArrowRight') ? 1.0 : 0.0) - (input.isKeyDown('ArrowLeft') ? 1.0 : 0.0);
            const rStickX: number = input.getRawAxis('rightStickX');
            const rStickY: number = input.getRawAxis('rightStickY');
            if (!this.buildWheelOpen) {
                this.camYaw += (orbitArrow + (Math.abs(rStickX) > 0.14 ? rStickX : 0.0)) * 2.2 * dt;
                if (Math.abs(rStickY) > 0.14) {
                    const ySign: number = this.invertY ? -1.0 : 1.0;
                    const minP: number = this.photoModeActive ? -1.05 : 0.08;
                    const maxP: number = this.photoModeActive ? 1.05 : 0.72;
                    this.camPitch = clamp(this.camPitch + rStickY * ySign * 1.8 * dt, minP, maxP);
                }
                if (input.isPointerLockedState()) {
                    const delta = input.getPointerDelta();
                    if (delta !== null) {
                        const ySign: number = this.invertY ? 1.0 : -1.0;
                        const sens: number = this.photoModeActive ? this.mouseOrbitSensitivity * 0.72 : this.mouseOrbitSensitivity;
                        this.camYaw += delta.x * sens;
                        const minP: number = this.photoModeActive ? -1.05 : 0.08;
                        const maxP: number = this.photoModeActive ? 1.05 : 0.72;
                        this.camPitch = clamp(this.camPitch + delta.y * ySign * sens * 0.78, minP, maxP);
                    }
                }
            }
            this.intent.lookYaw = this.camYaw;
            this.intent.lookPitch = this.camPitch;
        }
    }

    private updateOnFootCamera(dt: number, fixedAlpha: number): void {
        const cam = this.mainCameraNode;
        const node = this.node;
        if (cam === null || node === null) return;

        const pwp = this.movement !== null
            ? this.movement.getInterpolatedPos(fixedAlpha, this.interpPlayerPos)
            : getWorldPos(node, this.interpPlayerPos);
        const px: number = pwp.x;
        const py: number = pwp.y;
        const pz: number = pwp.z;

        // True First-Person Viewfinder Camera in [P] Photo Mode (eye height +1.66m, zero 3rd-person obstruction, full pitch!)
        if (this.photoModeActive) {
            const eyeY: number = py + 1.66;
            const cosP: number = Math.cos(this.camPitch);
            const sinP: number = Math.sin(this.camPitch);
            const fx: number = Math.sin(this.camYaw) * cosP;
            const fy: number = -sinP;
            const fz: number = Math.cos(this.camYaw) * cosP;
            this.camPos.set(px, eyeY, pz);
            this.lookTarget.set(px + fx * 12.0, eyeY + fy * 12.0, pz + fz * 12.0);
            this.smoothedLookTarget.copy(this.lookTarget);
            this.camInitialized = false;
            cam.transform.position.copy(this.camPos);
            this.buildLookAtRotation(this.camPos, this.lookTarget, this.lookQuat);
            cam.transform.rotation.copy(this.lookQuat);
            return;
        }

        // Smooth Monster Hunter Target Lock-On using exact fixedAlpha-interpolated dinosaur pose (zero 60Hz jitter!)
        const locked = this.combat?.lockedDino ?? null;
        let hasLockPos: boolean = false;
        if (locked !== null && locked.node !== null && !locked.node.destroyed) {
            locked.resolveLinks();
            if (locked.ai !== null) {
                locked.ai.getInterpolatedPos(fixedAlpha, this.interpLockPos);
            } else {
                getWorldPos(locked.node, this.interpLockPos);
            }
            hasLockPos = true;

            const dx: number = this.interpLockPos.x - px;
            const dz: number = this.interpLockPos.z - pz;
            if (dx * dx + dz * dz > 0.25) {
                const targetYaw: number = Math.atan2(dx, dz);
                let diff: number = targetYaw - this.camYaw;
                while (diff > Math.PI) diff -= Math.PI * 2.0;
                while (diff < -Math.PI) diff += Math.PI * 2.0;
                this.camYaw += diff * (1.0 - Math.exp(-10.0 * dt));
            }
        }

        // Size-scaled camera pullback when locked onto bigger dinos (Trike +1.8m, future Rex +3.5m!)
        const extraPull: number = (hasLockPos && locked !== null) ? locked.lockCameraPullback : 0.0;
        const effectiveDist: number = this.followDistance + extraPull;
        const horiz: number = Math.cos(this.camPitch) * effectiveDist;
        const vert: number = Math.sin(this.camPitch) * effectiveDist + (this.followHeight + extraPull * 0.28) * 0.65;
        const desiredX: number = px - Math.sin(this.camYaw) * horiz;
        const desiredY: number = py + vert;
        const desiredZ: number = pz - Math.cos(this.camYaw) * horiz;

        if (hasLockPos) {
            this.lookTarget.set(
                px * 0.65 + this.interpLockPos.x * 0.35,
                py + this.lookAtHeight,
                pz * 0.65 + this.interpLockPos.z * 0.35,
            );
        } else {
            this.lookTarget.set(px, py + this.lookAtHeight, pz);
        }

        if (!this.camInitialized) {
            this.camPos.set(desiredX, desiredY, desiredZ);
            this.smoothedLookTarget.copy(this.lookTarget);
            this.camInitialized = true;
        } else {
            const posAlpha: number = 1.0 - Math.exp(-16.0 * dt);
            this.camPos.x += (desiredX - this.camPos.x) * posAlpha;
            this.camPos.y += (desiredY - this.camPos.y) * posAlpha;
            this.camPos.z += (desiredZ - this.camPos.z) * posAlpha;

            const lookAlpha: number = 1.0 - Math.exp(-18.0 * dt);
            this.smoothedLookTarget.x += (this.lookTarget.x - this.smoothedLookTarget.x) * lookAlpha;
            this.smoothedLookTarget.y += (this.lookTarget.y - this.smoothedLookTarget.y) * lookAlpha;
            this.smoothedLookTarget.z += (this.lookTarget.z - this.smoothedLookTarget.z) * lookAlpha;
        }

        cam.transform.position.copy(this.camPos);
        this.buildLookAtRotation(this.camPos, this.smoothedLookTarget, this.lookQuat);
        cam.transform.rotation.copy(this.lookQuat);
    }

    private updatePassengerCamera(_dt: number): void {
        const cam = this.mainCameraNode;
        const node = this.node;
        if (cam === null || node === null) return;
        const pwp = getWorldPos(node, this.interpPlayerPos);
        if (this.photoModeActive) {
            // True First-Person Viewfinder on the Safari Rig Passenger Roof-Bar Turret!
            const eyeY: number = pwp.y + 1.62;
            const cosP: number = Math.cos(this.camPitch);
            const sinP: number = Math.sin(this.camPitch);
            const fx: number = Math.sin(this.camYaw) * cosP;
            const fy: number = -sinP;
            const fz: number = Math.cos(this.camYaw) * cosP;
            this.camPos.set(pwp.x, eyeY, pwp.z);
            this.lookTarget.set(pwp.x + fx * 12.0, eyeY + fy * 12.0, pwp.z + fz * 12.0);
            this.smoothedLookTarget.copy(this.lookTarget);
            this.camInitialized = true;
            cam.transform.position.copy(this.camPos);
            this.buildLookAtRotation(this.camPos, this.lookTarget, this.lookQuat);
            cam.transform.rotation.copy(this.lookQuat);
            return;
        }
        const dist: number = 4.2;
        const horiz: number = Math.cos(this.camPitch) * dist;
        const vert: number = Math.sin(this.camPitch) * dist + 1.35;
        const desiredX: number = pwp.x - Math.sin(this.camYaw) * horiz;
        const desiredY: number = pwp.y + vert;
        const desiredZ: number = pwp.z - Math.cos(this.camYaw) * horiz;
        this.lookTarget.set(
            pwp.x + Math.sin(this.camYaw) * 8.0,
            pwp.y + 1.15 - Math.sin(this.camPitch) * 4.0,
            pwp.z + Math.cos(this.camYaw) * 8.0,
        );
        // Rigidly lock camera anchor to the interpolated Passenger mount (zero high-speed spring lag/jitter!)
        this.camPos.set(desiredX, desiredY, desiredZ);
        this.smoothedLookTarget.copy(this.lookTarget);
        this.camInitialized = true;
        cam.transform.position.copy(this.camPos);
        this.buildLookAtRotation(this.camPos, this.smoothedLookTarget, this.lookQuat);
        cam.transform.rotation.copy(this.lookQuat);
    }

    private buildLookAtRotation(eye: Vector3, target: Vector3, out: Quaternion): void {
        let fx: number = target.x - eye.x;
        let fy: number = target.y - eye.y;
        let fz: number = target.z - eye.z;
        const fLen: number = Math.sqrt(fx * fx + fy * fy + fz * fz);
        if (fLen <= 1e-5) {
            out.identity();
            return;
        }
        const invF: number = 1.0 / fLen;
        fx *= invF; fy *= invF; fz *= invF;

        let rx: number = fz;
        let rz: number = -fx;
        const rLen: number = Math.sqrt(rx * rx + rz * rz);
        if (rLen <= 1e-5) {
            rx = 1.0; rz = 0.0;
        } else {
            const invR: number = 1.0 / rLen;
            rx *= invR; rz *= invR;
        }

        const ux: number = fy * rz;
        const uy: number = fz * rx - fx * rz;
        const uz: number = -fy * rx;

        this.lookMat.set(
            rx, ux, fx, 0.0,
            0.0, uy, fy, 0.0,
            rz, uz, fz, 0.0,
            0.0, 0.0, 0.0, 1.0,
        );
        this.lookMat.decompose(this.scratchPos, out, this.scratchScale);
        out.normalize();
    }
}
