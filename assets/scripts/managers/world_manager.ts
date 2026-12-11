import { Component } from '@engine/component/component';
import type { VehicleController3D } from '@engine/component/vehicle_controller_3d';
import { InputSystem } from '@engine/input/input_system';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import type { SceneContext } from '@engine/scene/scene_context';
import { SceneManager } from '@engine/scene/scene_manager';
import { StorageService } from '@engine/storage/storage_service';
import { getWorldPos } from '../dino_snapshot';
import { GameFlowController } from './game_flow_controller';
import { SCENE_RANCH } from './scene_paths';
import type { CoopNetworkManager } from '../net/coop_network_manager';
import type { PlayerController } from '../player/player_controller';
import { dinoCreditsPerMin } from '../ranch/ranch_build_types';
import { applyRigConfigToVehicle } from '../ranch/ranch_sanctuary_manager';
import { cloneRanchSave, loadRanchSaveFromStorage, saveRanchToStorage } from '../ranch/ranch_save_service';
import type { RigFlatbedController } from '../vehicle/rig_flatbed_controller';

/**
 * Inspector-editable WorldManager tracking the Sanctuary Drop-off Pad,
 * Haul Mode default, Sanctuary Credits, secured dinosaur roster, and
 * seamless Expedition <-> Ranch Valley (`ranch.node`) scene transitions.
 */
@serializable()
export class WorldManager extends Component {
    @property({ group: 'Sanctuary', excludeSelf: true, tooltip: 'Scene node marking the glowing Sanctuary Drop-off Pad.' })
    public dropoffPadNode: Node | null = null;

    @property({ group: 'Sanctuary', min: 3.0, max: 16.0, step: 0.5, tooltip: 'Radius around the Drop-off Pad that automatically secures loaded dinos (m).' })
    public dropoffRadius: number = 7.0;

    @property({ group: 'Gameplay', options: ['lively', 'cozy'], tooltip: 'Default Safari Rig haul-back mode (toggle anytime with H).' })
    public defaultHaulMode: string = 'lively';

    @skipSerialize() public credits: number = 0;
    @skipSerialize() public deliveredCount: number = 0;
    @skipSerialize() public lastDeliveryMessage: string = '';
    @skipSerialize() public returnPrompt: string = '';
    @skipSerialize() public coopNet: CoopNetworkManager | null = null;
    @skipSerialize() private pendingReturnSpecies: string = '';
    @skipSerialize() private returningToRanch: boolean = false;
    @skipSerialize() private expeditionSaveSynced: boolean = false;

    /** Loads persistent Ranch Hub credits & Safari Rig paint/upgrades when arriving in `main.node`. */
    public hydrateExpeditionFromRanchSave(
        scene: SceneContext,
        rigNode: Node | null,
        vehicle: VehicleController3D | null,
        flatbed: RigFlatbedController | null,
    ): void {
        if (this.expeditionSaveSynced) return;
        this.expeditionSaveSynced = true;
        const storage = scene.services.find(StorageService);
        if (storage === null) return;
        void loadRanchSaveFromStorage(storage, null).then((save) => {
            if (this.node === null || this.node.destroyed) return;
            this.credits = Math.round(save.credits);
            applyRigConfigToVehicle(rigNode, vehicle, flatbed, save.rig);
        });
    }

    private findClosestExtractionPad(scene: SceneContext, x: number, z: number): { x: number; z: number; d2: number } {
        const pad = this.dropoffPadNode;
        const padPos = pad !== null ? getWorldPos(pad) : null;
        let bestX: number = padPos !== null ? padPos.x : 0.0;
        let bestZ: number = padPos !== null ? padPos.z : -30.0;
        let bestD2: number = (x - bestX) * (x - bestX) + (z - bestZ) * (z - bestZ);
        // Also check optional Northern Field Extraction Pad inside Expedition 1 (`NorthernFieldOutpost`)!
        for (let i: number = 0; i < scene.roots.length; i++) {
            const found = this.findNodeByName(scene.roots[i]!, 'NorthernFieldOutpost');
            if (found !== null) {
                const np = getWorldPos(found);
                const d2: number = (x - np.x) * (x - np.x) + (z - np.z) * (z - np.z);
                if (d2 < bestD2) {
                    bestX = np.x;
                    bestZ = np.z;
                    bestD2 = d2;
                }
                break;
            }
        }
        return { x: bestX, z: bestZ, d2: bestD2 };
    }

    private findNodeByName(n: Node, targetName: string): Node | null {
        if (n.name === targetName) return n;
        for (let i: number = 0; i < n.children.length; i++) {
            const sub = this.findNodeByName(n.children[i]!, targetName);
            if (sub !== null) return sub;
        }
        return null;
    }

    public checkSanctuaryDropoff(rigNode: Node | null, flatbed: RigFlatbedController | null): string {
        // Keep captured dinos visibly strapped in the Safari Rig flatbed during the entire expedition!
        // Extracting to Ranch Valley happens cleanly when the player presses [U] at an Extraction Outpost Pad.
        void rigNode;
        void flatbed;
        return '';
    }

    /** Handles `[U]` Return-to-Ranch prompt when near any Extraction Outpost Pad in `main.node`. */
    public stepExpeditionReturnPad(
        rigNode: Node | null,
        player: PlayerController | null,
        flatbed: RigFlatbedController | null,
    ): void {
        if (this.returningToRanch) return;
        const scene = this.node?.scene ?? null;
        if (scene === null) return;

        let ax: number = 0.0;
        let az: number = 0.0;
        if (player !== null && !player.isSeated && player.node !== null) {
            const wp = getWorldPos(player.node);
            ax = wp.x;
            az = wp.z;
        } else if (rigNode !== null) {
            const wp = getWorldPos(rigNode);
            ax = wp.x;
            az = wp.z;
        } else {
            this.returnPrompt = '';
            return;
        }

        const nearest = this.findClosestExtractionPad(scene, ax, az);
        const triggerR: number = this.dropoffRadius + 5.0;
        if (nearest.d2 <= triggerR * triggerR) {
            const carrySpecies: string = flatbed !== null && flatbed.hasCargo
                ? flatbed.loadedSpecies
                : this.pendingReturnSpecies;
            this.returnPrompt = carrySpecies !== ''
                ? `[U] Return to Ranch Valley with captured ${carrySpecies.toUpperCase()}!`
                : '[U] Return to Ranch Valley (Sanctuary Hub)';

            const input = scene.services.find(InputSystem);
            if (input !== null && input.isKeyPressed('KeyU')) {
                let reward: number = 0;
                if (flatbed !== null && flatbed.hasCargo) {
                    const res = flatbed.deliverAtSanctuary();
                    if (res !== null) {
                        reward = res.reward;
                        this.credits += res.reward;
                        this.deliveredCount++;
                    }
                }
                const spawnMode: string = (player !== null && player.isSeated) ? 'portal_vehicle' : 'portal_foot';
                this.returnToRanchHub(scene, carrySpecies, reward, spawnMode);
            }
        } else {
            this.returnPrompt = '';
        }
    }

    private persistExpeditionCapture(species: string, reward: number): void {
        const scene = this.node?.scene ?? null;
        if (scene === null) return;
        const storage = scene.services.find(StorageService);
        if (storage === null) return;
        void loadRanchSaveFromStorage(storage, null).then((save) => {
            const updated = cloneRanchSave(save);
            updated.credits += reward;
            updated.pendingCargoSpecies = species;
            // Bank an expedition-return Sanctuary bonus from happy ranch dinos back home!
            let ranchBonus: number = 0;
            for (let i: number = 0; i < updated.dinos.length; i++) {
                const d = updated.dinos[i]!;
                ranchBonus += Math.round(dinoCreditsPerMin(d.species) * (d.happiness / 100.0) * 1.25);
            }
            updated.pendingExpeditionBonus += ranchBonus;
            void saveRanchToStorage(storage, updated);
        });
    }

    private returnToRanchHub(
        scene: SceneContext,
        carrySpecies: string,
        captureReward: number = 0,
        spawnMode: string = 'portal_vehicle',
    ): void {
        const sceneMgr = scene.services.find(SceneManager);
        if (sceneMgr === null) return;
        this.returningToRanch = true;
        this.coopNet?.notifySceneTransition(SCENE_RANCH);
        this.returnPrompt = 'Returning to Ranch Valley...';

        // Transfer extracted flatbed cargo strictly in-memory across the portal (zero disk persistence -> no quit/reload cheesing!)
        GameFlowController.setTransitionContext(spawnMode, carrySpecies);

        const launchReturn = (): void => {
            GameFlowController.requestWorldTransition(scene, SCENE_RANCH, 0.45);
        };
        const storage = scene.services.find(StorageService);
        if (storage !== null) {
            void loadRanchSaveFromStorage(storage, null).then((save) => {
                const updated = cloneRanchSave(save);
                if (captureReward > 0) {
                    updated.credits += captureReward;
                }
                updated.pendingCargoSpecies = '';
                let ranchBonus: number = 0;
                for (let i: number = 0; i < updated.dinos.length; i++) {
                    const d = updated.dinos[i]!;
                    ranchBonus += Math.round(dinoCreditsPerMin(d.species) * (d.happiness / 100.0));
                }
                if (ranchBonus > 0) {
                    updated.pendingExpeditionBonus += ranchBonus;
                }
                void saveRanchToStorage(storage, updated).then(launchReturn);
            });
        } else {
            launchReturn();
        }
    }
}
