import { InputAction, InputBinding, InputSystem } from '@engine/input/input_system';
import type { ServiceProvider } from '@engine/services/service_provider';

export interface RebindableActionMeta {
    readonly action: string;
    readonly label: string;
    readonly group: string;
    readonly primary: InputBinding;
    readonly gamepad: InputBinding;
}

/**
 * Canonical Dino Frontier action registry.
 * Slot 0 = Keyboard / Mouse binding; Slot 1 = Controller / Gamepad binding.
 * Registered once onto `InputSystem` before `settings/input.json` hydration.
 */
export const DINO_FRONTIER_ACTIONS: readonly RebindableActionMeta[] = [
    // On-Foot & Shared Actions
    { action: 'interact', label: 'Interact / Board Rig', group: 'Wrangler & Shared', primary: new InputBinding('key', 'KeyE'), gamepad: new InputBinding('gamepadButton', 'x') },
    { action: 'jump', label: 'Jump / Handbrake Drift', group: 'Wrangler & Shared', primary: new InputBinding('key', 'Space'), gamepad: new InputBinding('gamepadButton', 'a') },
    { action: 'sprint', label: 'Sprint / Rig Turbo Boost', group: 'Wrangler & Shared', primary: new InputBinding('key', 'ShiftLeft'), gamepad: new InputBinding('gamepadButton', 'leftStick') },
    { action: 'dodge', label: 'Dodge Roll', group: 'Wrangler & Shared', primary: new InputBinding('key', 'KeyC'), gamepad: new InputBinding('gamepadButton', 'b') },
    { action: 'lockOn', label: 'Lock-On Dinosaur', group: 'Wrangler & Shared', primary: new InputBinding('key', 'KeyR'), gamepad: new InputBinding('gamepadButton', 'rightStick') },
    // Combat & Gadgets
    { action: 'attackLight', label: 'Stun Rod Light Combo', group: 'Wrangling & Gadgets', primary: new InputBinding('mouseButton', 'left'), gamepad: new InputBinding('gamepadButton', 'zr') },
    { action: 'attackHeavy', label: 'Stun Rod Heavy Slam', group: 'Wrangling & Gadgets', primary: new InputBinding('mouseButton', 'right'), gamepad: new InputBinding('gamepadButton', 'zl') },
    { action: 'gadgetBola', label: 'Throw Tangle Bolas', group: 'Wrangling & Gadgets', primary: new InputBinding('key', 'KeyQ'), gamepad: new InputBinding('gamepadButton', 'l') },
    { action: 'gadgetLure', label: 'Deploy Sonic Lure', group: 'Wrangling & Gadgets', primary: new InputBinding('key', 'KeyG'), gamepad: new InputBinding('gamepadButton', 'dpadLeft') },
    { action: 'gadgetTrap', label: 'Deploy Spring Net Trap', group: 'Wrangling & Gadgets', primary: new InputBinding('key', 'KeyT'), gamepad: new InputBinding('gamepadButton', 'dpadRight') },
    // Safari Rig
    { action: 'rigSeatSwitch', label: 'Switch Rig Seat (Driver / Turret)', group: 'Safari Rig', primary: new InputBinding('key', 'KeyV'), gamepad: new InputBinding('gamepadButton', 'y') },
    { action: 'rigHaulMode', label: 'Toggle Flatbed Haul Mode', group: 'Safari Rig', primary: new InputBinding('key', 'KeyH'), gamepad: new InputBinding('gamepadButton', 'dpadUp') },
    { action: 'rigBoostAlt', label: 'Rig Turbo Boost (Alt)', group: 'Safari Rig', primary: new InputBinding('key', 'KeyF'), gamepad: new InputBinding('gamepadButton', 'r') },
    // Modes & Field Photography
    { action: 'buildMode', label: 'Toggle Ranch Build Mode', group: 'Modes & Field Camera', primary: new InputBinding('key', 'KeyB'), gamepad: new InputBinding('gamepadButton', 'dpadDown') },
    { action: 'photoMode', label: 'Toggle First-Person Photo Mode', group: 'Modes & Field Camera', primary: new InputBinding('key', 'KeyP'), gamepad: new InputBinding('gamepadButton', 'minus') },
    { action: 'bestiary', label: 'Open Field Bestiary & Album', group: 'Modes & Field Camera', primary: new InputBinding('key', 'KeyJ'), gamepad: new InputBinding('gamepadButton', 'plus') },
];

let registeredSystem: InputSystem | null = null;

/** Idempotently register all Dino Frontier named actions on the active `InputSystem`. */
export function ensureGameInputActions(services: ServiceProvider | null): InputSystem | null {
    if (services === null) return null;
    const input = services.find(InputSystem);
    if (input === null) return null;
    if (registeredSystem === input) return input;
    registeredSystem = input;

    for (let i: number = 0; i < DINO_FRONTIER_ACTIONS.length; i++) {
        const meta = DINO_FRONTIER_ACTIONS[i]!;
        input.registerAction(new InputAction(meta.action, [meta.primary, meta.gamepad]));
    }
    return input;
}
