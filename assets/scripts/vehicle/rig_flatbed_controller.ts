import { BehaviourComponent } from '@engine/component/behaviour_component';
import { RigidBody3D } from '@engine/component/rigid_body_3d';
import { VehicleController3D } from '@engine/component/vehicle_controller_3d';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import { getWorldPos } from '../dino_snapshot';
import type { DinoHurtbox } from '../dinos/dino_hurtbox';
import {
    dinoCargoMassKgForSpecies,
    dinoDeliveryBonus,
    dinoDisplayNameForSpecies,
} from '../ranch/ranch_build_types';

/**
 * Safari Rig flatbed containment & hauling controller (`safari_rig.node`).
 * - Syncs loaded dinosaur weight (280–600 kg) directly into VehicleController3D's rear cargo mass & COM shift!
 * - Supports Designer-Confirmed **Lively vs. Cozy Haul-Back** toggle (`haulMode`):
 *     - 'lively': dinos gradually stir awake on the flatbed (faster when bouncing hard), escaping if wake reaches 100%!
 *     - 'cozy': loaded dinos nap peacefully all the way to the Ranch Drop-off Pad.
 */
@serializable()
export class RigFlatbedController extends BehaviourComponent {
    @property({ group: 'Haul Mode', options: ['lively', 'cozy'], tooltip: 'Lively: dinos stir & jostle on bumps; Cozy: peaceful nap back to Ranch.' })
    public haulMode: string = 'lively';

    @property({ group: 'Lively Mode', min: 15, max: 120, step: 5, tooltip: 'Seconds before a loaded dino wakes up in Lively mode (smooth driving).' })
    public livelyWakeSeconds: number = 48.0;

    @property({ group: 'Visuals', tooltip: 'Child flatbed containment crate visual node.' })
    public cargoCrateNode: Node | null = null;

    @property({ group: 'Links', tooltip: 'Sibling VehicleController3D component.' })
    public vehicle: VehicleController3D | null = null;

    @skipSerialize() public loadedDino: DinoHurtbox | null = null;
    @skipSerialize() public pendingSpecies: string = ''; // Carried across main.node -> ranch.node scene transition!
    @skipSerialize() public wakeProgress: number = 0.0; // 0..1 in Lively mode
    @skipSerialize() public lastFlatbedEvent: string = '';
    @skipSerialize() private prevVy: number = 0.0;
    @skipSerialize() private readonly scratchOffset: Vector3 = new Vector3(0.0, 0.45, -1.35);

    public get hasCargo(): boolean {
        return this.loadedDino !== null || this.pendingSpecies !== '';
    }

    public get loadedSpecies(): string {
        if (this.loadedDino !== null) {
            return this.loadedDino.ai?.species ?? 'gallimimus';
        }
        return this.pendingSpecies;
    }

    public get loadedName(): string {
        if (this.loadedDino !== null) return this.loadedDino.displayName();
        if (this.pendingSpecies !== '') return dinoDisplayNameForSpecies(this.pendingSpecies);
        return '';
    }

    public get loadedMassKg(): number {
        if (this.loadedDino !== null) return this.loadedDino.cargoMassKg();
        if (this.pendingSpecies !== '') return dinoCargoMassKgForSpecies(this.pendingSpecies);
        return 0.0;
    }

    public resolveLinks(): void {
        const node = this.node;
        if (node === null) return;
        if (this.vehicle === null) this.vehicle = node.getComponent(VehicleController3D);
        if (this.cargoCrateNode === null) {
            for (let i: number = 0; i < node.children.length; i++) {
                if (node.children[i]!.name === 'CargoCrateVisual') {
                    this.cargoCrateNode = node.children[i]!;
                    break;
                }
            }
        }
    }

    public toggleHaulMode(): string {
        this.haulMode = this.haulMode === 'lively' ? 'cozy' : 'lively';
        this.lastFlatbedEvent = this.haulMode === 'cozy'
            ? 'Haul Mode: COZY (loaded dinos nap peacefully)'
            : 'Haul Mode: LIVELY (watch bumps — dinos can stir awake!)';
        return this.haulMode;
    }

    public tryLoadDino(dino: DinoHurtbox): boolean {
        this.resolveLinks();
        if (this.loadedDino !== null) return false;
        dino.resolveLinks();
        if (dino.vitals === null || !dino.vitals.isFainted || dino.vitals.isLoadedOnRig || dino.vitals.isDelivered) {
            return false;
        }

        this.loadedDino = dino;
        this.wakeProgress = 0.0;
        dino.vitals.markLoaded();

        // Hide the live ground dino while inside the flatbed containment crate
        if (dino.node !== null) {
            dino.node.visible = false;
            dino.node.active = false;
        }
        if (this.cargoCrateNode !== null) {
            this.cargoCrateNode.visible = true;
        }

        // Apply exact species cargo weight & rear COM shift to Gate's VehicleController3D!
        if (this.vehicle !== null) {
            this.vehicle.cargoOffset.copy(this.scratchOffset);
            this.vehicle.setCargoLoad(dino.cargoMassKg());
        }
        return true;
    }

    public loadPendingSpecies(species: string): boolean {
        this.resolveLinks();
        if (this.hasCargo || species === '') return false;
        this.pendingSpecies = species;
        this.wakeProgress = 0.0;
        if (this.cargoCrateNode !== null) {
            this.cargoCrateNode.visible = true;
        }
        if (this.vehicle !== null) {
            this.vehicle.cargoOffset.copy(this.scratchOffset);
            this.vehicle.setCargoLoad(dinoCargoMassKgForSpecies(species));
        }
        return true;
    }

    public deliverAtSanctuary(): { name: string; species: string; reward: number } | null {
        this.resolveLinks();
        const dino = this.loadedDino;
        if (dino !== null) {
            const name: string = dino.displayName();
            const species: string = dino.ai?.species ?? 'gallimimus';
            const reward: number = dino.creditReward();
            dino.vitals?.markDelivered();
            this.loadedDino = null;
            this.pendingSpecies = '';
            this.wakeProgress = 0.0;

            if (this.cargoCrateNode !== null) this.cargoCrateNode.visible = false;
            if (this.vehicle !== null) this.vehicle.setCargoLoad(0.0);
            this.lastFlatbedEvent = `Delivered ${name} to Sanctuary! +${reward} Credits`;
            return { name, species, reward };
        }
        if (this.pendingSpecies !== '') {
            const species: string = this.pendingSpecies;
            const name: string = dinoDisplayNameForSpecies(species);
            const reward: number = dinoDeliveryBonus(species);
            this.pendingSpecies = '';
            this.wakeProgress = 0.0;
            if (this.cargoCrateNode !== null) this.cargoCrateNode.visible = false;
            if (this.vehicle !== null) this.vehicle.setCargoLoad(0.0);
            this.lastFlatbedEvent = `Unloaded ${name} at Ranch! +${reward} Credits`;
            return { name, species, reward };
        }
        return null;
    }

    public override fixedUpdate(dt: number): void {
        this.resolveLinks();
        if (this.loadedDino === null) return;

        if (this.haulMode === 'lively') {
            let wakeRate: number = 1.0 / Math.max(10.0, this.livelyWakeSeconds);
            const body = this.node !== null ? this.node.getComponent(RigidBody3D) : null;
            if (body !== null) {
                const vy: number = body.linearVelocity.y;
                const bumpJolt: number = Math.abs(vy - this.prevVy);
                this.prevVy = vy;
                // Hard bumps or mud jolts stir the dino faster!
                if (bumpJolt > 1.4) {
                    wakeRate += bumpJolt * 0.045;
                }
            }
            this.wakeProgress = Math.min(1.0, this.wakeProgress + wakeRate * dt);

            if (this.wakeProgress >= 1.0) {
                this.releaseEscapedDino();
            }
        } else {
            this.wakeProgress = Math.max(0.0, this.wakeProgress - 0.15 * dt);
        }
    }

    private releaseEscapedDino(): void {
        const dino = this.loadedDino;
        const rig = this.node;
        if (dino === null || rig === null) return;

        this.loadedDino = null;
        this.wakeProgress = 0.0;
        if (this.cargoCrateNode !== null) this.cargoCrateNode.visible = false;
        if (this.vehicle !== null) this.vehicle.setCargoLoad(0.0);

        dino.vitals?.wakeAndEscapeFromRig();
        if (dino.node !== null) {
            // Hop out behind/beside the flatbed and sprint off!
            const rwp = getWorldPos(rig);
            dino.node.active = true;
            dino.node.visible = true;
            const ex: number = rwp.x + 3.2;
            const ez: number = rwp.z - 3.6;
            dino.ai?.teleportAndSpook(ex, ez);
        }
        this.lastFlatbedEvent = `${dino.displayName()} woke up and hopped off the flatbed!`;
    }
}
