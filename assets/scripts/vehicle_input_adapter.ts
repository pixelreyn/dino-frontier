import { BehaviourComponent } from '@engine/component/behaviour_component';
import { RigidBody3D } from '@engine/component/rigid_body_3d';
import { VehicleController3D } from '@engine/component/vehicle_controller_3d';
import { InputSystem } from '@engine/input/input_system';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import { VehicleIntent3D } from '@engine/physics/vehicle_types_3d';

/**
 * Thin local input adapter that translates Keyboard + Gamepad into a plain VehicleIntent3D.
 * Keeps VehicleController3D 100% decoupled from InputSystem for clean LAN co-op.
 *
 * Controls (zero Ctrl combos — safe inside Electron editor!):
 * - W/S or Up/Down or RT/LT: Throttle / Brake (Auto-Reverse in Automatic mode)
 * - A/D or Left/Right or Left Stick: Steer
 * - Space or Gamepad B: Handbrake / Drift
 * - LeftShift or Gamepad X: Manual Clutch Pedal
 * - F or Gamepad A: Boost / Turbo
 * - Q / E or LB / RB: Manual Shift Down / Shift Up
 * - 1 / 2 / 3: Safari Rig Tier 1 / 2 / 3 (Automatic AWD)
 * - 4: Apex Forge Sport Drift (Manual RWD + Clutch)
 * - 5: Apex Forge Rally (Manual AWD)
 * - L: Toggle 600kg Dino Containment Cargo Load
 * - R: Upright & Reset Rig
 */
@serializable()
export class VehicleInputAdapter extends BehaviourComponent {
    @property({ group: 'Cargo' }) public cargoTestMassKg: number = 600.0;
    @property({ group: 'Cargo' }) public cargoVisualNode: Node | null = null;
    @property({ group: 'Reset' }) public spawnX: number = 0.0;
    @property({ group: 'Reset' }) public spawnY: number = 1.1;
    @property({ group: 'Reset' }) public spawnZ: number = -14.0;

    @skipSerialize() public cargoLoaded: boolean = false;
    @skipSerialize() public activePresetLabel: string = 'Safari Tier 1 (Auto AWD)';

    private readonly intent: VehicleIntent3D = new VehicleIntent3D();
    private prevShiftUpPad: boolean = false;
    private prevShiftDownPad: boolean = false;

    public override start(): void {
        this.syncCargoVisual();
    }

    public override update(_dt: number): void {
        const node = this.node;
        if (node === null) return;
        const vehicle = node.getComponent(VehicleController3D);
        if (vehicle === null || vehicle.authorityMode !== 'authoritative') return;
        const input = this.services.find(InputSystem);
        if (input === null) return;

        // Preset hotkeys so you can compare Dino Frontier tiers & Apex Forge manual modes live
        let presetChanged: boolean = false;
        if (input.isKeyPressed('Digit1')) {
            vehicle.applyPreset('safari-tier-1');
            this.activePresetLabel = 'Safari Tier 1 (Plush Auto AWD)';
            presetChanged = true;
        } else if (input.isKeyPressed('Digit2')) {
            vehicle.applyPreset('safari-tier-2');
            this.activePresetLabel = 'Safari Tier 2 Heavy (Auto AWD)';
            presetChanged = true;
        } else if (input.isKeyPressed('Digit3')) {
            vehicle.applyPreset('safari-tier-3');
            this.activePresetLabel = 'Safari Tier 3 Tow (Mud-Terrain AWD)';
            presetChanged = true;
        } else if (input.isKeyPressed('Digit4')) {
            vehicle.applyPreset('sport-drift');
            this.activePresetLabel = 'Apex Forge Sport Drift (Manual RWD + Clutch)';
            presetChanged = true;
        } else if (input.isKeyPressed('Digit5')) {
            vehicle.applyPreset('rally');
            this.activePresetLabel = 'Apex Forge Rally (Manual Gravel AWD)';
            presetChanged = true;
        }
        if (presetChanged) {
            vehicle.setCargoLoad(this.cargoLoaded ? this.cargoTestMassKg : 0.0);
            this.syncWheelVisualSizes(vehicle);
        }

        // Toggle 600kg flatbed dino containment crate
        if (input.isKeyPressed('KeyL')) {
            this.cargoLoaded = !this.cargoLoaded;
            vehicle.setCargoLoad(this.cargoLoaded ? this.cargoTestMassKg : 0.0);
            this.syncCargoVisual();
        }

        // Upright / Reset rig
        if (input.isKeyPressed('KeyR')) {
            this.resetRig(vehicle);
        }

        // Analog + Digital Throttle / Brake / Steer
        let throttle: number = (input.isKeyDown('KeyW') || input.isKeyDown('ArrowUp')) ? 1.0 : 0.0;
        let brake: number = (input.isKeyDown('KeyS') || input.isKeyDown('ArrowDown')) ? 1.0 : 0.0;
        const rt: number = input.getRawAxis('rightTrigger');
        const lt: number = input.getRawAxis('leftTrigger');
        if (rt > throttle) throttle = rt;
        if (lt > brake) brake = lt;

        let steer: number = 0.0;
        if (input.isKeyDown('KeyD') || input.isKeyDown('ArrowRight')) steer += 1.0;
        if (input.isKeyDown('KeyA') || input.isKeyDown('ArrowLeft')) steer -= 1.0;
        const stickX: number = input.getRawAxis('leftStickX');
        if (Math.abs(stickX) > 0.12 && Math.abs(stickX) > Math.abs(steer)) {
            steer = stickX;
        }

        const handbrake: number = (input.isKeyDown('Space') || input.getGamepadButton('b')) ? 1.0 : 0.0;
        const clutch: number = (input.isKeyDown('ShiftLeft') || input.getGamepadButton('x')) ? 1.0 : 0.0;
        const boost: number = (input.isKeyDown('KeyF') || input.isKeyDown('ShiftRight') || input.getGamepadButton('a')) ? 1.0 : 0.0;

        const padUp: boolean = input.getGamepadButton('r');
        const padDown: boolean = input.getGamepadButton('l');
        const shiftUp: boolean = input.isKeyPressed('KeyE') || (padUp && !this.prevShiftUpPad);
        const shiftDown: boolean = input.isKeyPressed('KeyQ') || (padDown && !this.prevShiftDownPad);
        this.prevShiftUpPad = padUp;
        this.prevShiftDownPad = padDown;

        this.intent.throttle = throttle;
        this.intent.brake = brake;
        this.intent.steer = steer;
        this.intent.handbrake = handbrake;
        this.intent.boost = boost;
        this.intent.clutch = clutch;
        if (shiftUp) this.intent.shiftUp = true;
        if (shiftDown) this.intent.shiftDown = true;

        vehicle.setIntent(this.intent);
        this.intent.shiftUp = false;
        this.intent.shiftDown = false;
    }

    private syncCargoVisual(): void {
        if (this.cargoVisualNode !== null && !this.cargoVisualNode.destroyed) {
            this.cargoVisualNode.visible = this.cargoLoaded;
        }
    }

    private syncWheelVisualSizes(vehicle: VehicleController3D): void {
        const nodes = vehicle.wheelNodes;
        const wheels = vehicle.config.wheels;
        const count: number = nodes.length < wheels.length ? nodes.length : wheels.length;
        for (let i: number = 0; i < count; i++) {
            const wn = nodes[i];
            if (wn === undefined || wn === null || wn.destroyed) continue;
            const wc = wheels[i]!;
            const rScale: number = wc.radius / 0.42;
            const wScale: number = wc.width / 0.30;
            wn.transform.scale.set(wScale, rScale, rScale);
        }
    }

    private resetRig(vehicle: VehicleController3D): void {
        const node = this.node;
        if (node === null) return;
        const bodyComp = node.getComponent(RigidBody3D);
        node.transform.position.set(this.spawnX, this.spawnY, this.spawnZ);
        node.transform.rotation.set(0.0, 0.0, 0.0, 1.0);
        if (bodyComp !== null && bodyComp.body !== null) {
            bodyComp.body.setPose(node.transform.position, node.transform.rotation);
            bodyComp.setLinearVelocity(0.0, 0.0, 0.0);
            bodyComp.setAngularVelocity(0.0, 0.0, 0.0);
        }
        vehicle.motor.resetState(vehicle.config);
    }
}
