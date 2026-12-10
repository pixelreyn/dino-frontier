/**
 * Netcode-ready per-tick input intent for the on-foot Wrangler player.
 * Populated locally from InputSystem (or deserialized from network on a remote peer)
 * and consumed purely by PlayerMovement, PlayerVehicle, PlayerInteraction & PlayerCombatSystem.
 */
export class PlayerIntent {
    public moveX: number = 0.0;        // -1 left .. +1 right (camera-relative)
    public moveZ: number = 0.0;        // -1 back .. +1 forward (camera-relative)
    public lookYaw: number = 0.0;      // world camera yaw (radians, 0 = +Z)
    public lookPitch: number = 0.24;   // camera pitch (radians)
    public sprint: boolean = false;
    public jumpPressed: boolean = false;
    public dodgePressed: boolean = false;
    public interactPressed: boolean = false;
    public meleePressed: boolean = false;
    public heavyMeleePressed: boolean = false;
    public lockOnPressed: boolean = false;
    public bolaPressed: boolean = false;
    public lurePressed: boolean = false;
    public trapPressed: boolean = false;
    public toggleHaulModePressed: boolean = false;

    // Driving intent (forwarded to VehicleController3D when seated in Safari Rig)
    public throttle: number = 0.0;
    public brake: number = 0.0;
    public steer: number = 0.0;
    public handbrake: boolean = false;
    public clutch: number = 0.0;
    public boost: boolean = false;
    public shiftUp: boolean = false;
    public shiftDown: boolean = false;
    public resetRig: boolean = false;
    public presetSlot: number = 0; // 0 = none, 1..5 = preset switch

    public clearOneShots(): void {
        this.jumpPressed = false;
        this.dodgePressed = false;
        this.interactPressed = false;
        this.meleePressed = false;
        this.heavyMeleePressed = false;
        this.lockOnPressed = false;
        this.bolaPressed = false;
        this.lurePressed = false;
        this.trapPressed = false;
        this.toggleHaulModePressed = false;
        this.shiftUp = false;
        this.shiftDown = false;
        this.resetRig = false;
        this.presetSlot = 0;
    }

    public copy(other: PlayerIntent): this {
        this.moveX = other.moveX;
        this.moveZ = other.moveZ;
        this.lookYaw = other.lookYaw;
        this.lookPitch = other.lookPitch;
        this.sprint = other.sprint;
        this.jumpPressed = other.jumpPressed;
        this.dodgePressed = other.dodgePressed;
        this.interactPressed = other.interactPressed;
        this.meleePressed = other.meleePressed;
        this.heavyMeleePressed = other.heavyMeleePressed;
        this.lockOnPressed = other.lockOnPressed;
        this.bolaPressed = other.bolaPressed;
        this.lurePressed = other.lurePressed;
        this.trapPressed = other.trapPressed;
        this.toggleHaulModePressed = other.toggleHaulModePressed;
        this.throttle = other.throttle;
        this.brake = other.brake;
        this.steer = other.steer;
        this.handbrake = other.handbrake;
        this.clutch = other.clutch;
        this.boost = other.boost;
        this.shiftUp = other.shiftUp;
        this.shiftDown = other.shiftDown;
        this.resetRig = other.resetRig;
        this.presetSlot = other.presetSlot;
        return this;
    }
}
