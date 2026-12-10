import { Component } from '@engine/component/component';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import { getWorldPos } from '../dino_snapshot';
import type { DinoHurtbox } from '../dinos/dino_hurtbox';
import type { RigFlatbedController } from '../vehicle/rig_flatbed_controller';
import type { PlayerVehicle } from './player_vehicle';

export type InteractActionKind = 'none' | 'dismount_rig' | 'board_rig' | 'board_passenger' | 'load_dino';

/**
 * Context-sensitive interaction detector (`E` key).
 * Evaluates priority between:
 *   1. Loading a nearby fainted dinosaur onto the Safari Rig flatbed,
 *   2. Boarding / dismounting the Safari Rig.
 * Exposes `promptText` for GameHud.
 */
@serializable()
export class PlayerInteraction extends Component {
    @property({ group: 'Ranges', min: 2.0, max: 8.0, step: 0.2, tooltip: 'Distance to hoist a fainted dinosaur into the Safari Rig flatbed (m).' })
    public loadDinoRange: number = 4.6;

    @property({ group: 'Ranges', min: 4.0, max: 22.0, step: 0.5, tooltip: 'Maximum distance the Safari Rig can be from a fainted dino to winch/load it (m).' })
    public maxRigWinchDistance: number = 14.0;

    @skipSerialize() public currentAction: InteractActionKind = 'none';
    @skipSerialize() public promptText: string = '';
    @skipSerialize() public candidateDino: DinoHurtbox | null = null;

    public evaluate(
        px: number,
        pz: number,
        vehicle: PlayerVehicle | null,
        flatbed: RigFlatbedController | null,
        dinos: DinoHurtbox[],
    ): void {
        this.currentAction = 'none';
        this.promptText = '';
        this.candidateDino = null;

        if (vehicle !== null && vehicle.isSeated) {
            this.currentAction = 'dismount_rig';
            if (vehicle.isPassenger) {
                this.promptText = vehicle.driverOccupiedByRemote
                    ? '[E] Dismount Passenger Mount | [P] Photo | [Q/LMB] Bolas | [G] Lure | [T] Trap'
                    : '[E] Dismount | [V] Switch to Driver | [P] Photo | [Q/LMB] Bolas | [G] Lure | [T] Trap';
            } else {
                this.promptText = '[E] Dismount Safari Rig | [V] Hop to Passenger Roof Mount';
            }
            return;
        }

        // 1. Check nearby fainted dinosaur ready to load onto empty flatbed
        if (flatbed !== null && !flatbed.hasCargo && vehicle?.vehicleNode !== null && vehicle?.vehicleNode !== undefined) {
            let bestDino: DinoHurtbox | null = null;
            let bestDSq: number = this.loadDinoRange * this.loadDinoRange;
            for (let i: number = 0; i < dinos.length; i++) {
                const d = dinos[i]!;
                const dn = d.node;
                if (dn === null || !dn.active || dn.destroyed || !d.isFainted() || d.isLoadedOrUnavailable()) continue;
                const dwp = getWorldPos(dn);
                const dx: number = dwp.x - px;
                const dz: number = dwp.z - pz;
                const dSq: number = dx * dx + dz * dz;
                if (dSq < bestDSq) {
                    bestDSq = dSq;
                    bestDino = d;
                }
            }
            if (bestDino !== null && bestDino.node !== null) {
                const rwp = getWorldPos(vehicle.vehicleNode);
                const bwp = getWorldPos(bestDino.node);
                const rx: number = rwp.x - bwp.x;
                const rz: number = rwp.z - bwp.z;
                const rigDist: number = Math.sqrt(rx * rx + rz * rz);
                if (rigDist <= this.maxRigWinchDistance) {
                    this.currentAction = 'load_dino';
                    this.candidateDino = bestDino;
                    this.promptText = `[E] Load Fainted ${bestDino.displayName()} (${bestDino.cargoMassKg()} kg) onto Flatbed`;
                    return;
                } else {
                    this.promptText = `Park Safari Rig closer (${Math.round(rigDist)}m / ${Math.round(this.maxRigWinchDistance)}m) to load ${bestDino.displayName()}`;
                }
            }
        }

        // 2. Check boarding the Safari Rig (auto-routes to Passenger Mount if Co-Op partner is driving!)
        if (vehicle !== null) {
            const rigDist: number = vehicle.distanceToRig(px, pz);
            if (rigDist <= vehicle.boardRange) {
                if (vehicle.driverOccupiedByRemote) {
                    this.currentAction = 'board_passenger';
                    this.promptText = '[E] Mount Safari Rig Passenger Roof Turret (Co-Op)';
                } else {
                    this.currentAction = 'board_rig';
                    this.promptText = '[E] Board Safari Rig (Driver)';
                }
                return;
            }
        }
    }
}
