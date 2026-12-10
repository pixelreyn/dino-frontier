import { BehaviourComponent } from '@engine/component/behaviour_component';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import { CoopNetworkManager } from '../net/coop_network_manager';
import { FieldPhotoCamera } from '../photo/field_photo_camera';
import { RanchBuildSystem } from '../ranch/ranch_build_system';
import { RanchSanctuaryManager } from '../ranch/ranch_sanctuary_manager';
import { ActionRecorder } from './action_recorder';
import { DinoManager } from './dino_manager';
import { GameHud } from './game_hud';
import { PlayerManager } from './player_manager';
import { VehicleManager } from './vehicle_manager';
import { WorldManager } from './world_manager';

/**
 * Top-level Dino Frontier GameManager (`assets/scenes/main.node`).
 * Connects inspector-editable scene managers (`PlayerManager`, `VehicleManager`,
 * `DinoManager`, `WorldManager`, `GameHud`) and runs the M2 wrangle-to-haul loop.
 */
@serializable()
export class GameManager extends BehaviourComponent {
    @property({ group: 'Managers', tooltip: 'PlayerManager binding the editable Player PrefabInstance & Camera.' })
    public playerManager: PlayerManager | null = null;

    @property({ group: 'Managers', tooltip: 'VehicleManager binding the SafariRig PrefabInstance & flatbed.' })
    public vehicleManager: VehicleManager | null = null;

    @property({ group: 'Managers', tooltip: 'DinoManager binding placed Dinosaur PrefabInstances & scene obstacles.' })
    public dinoManager: DinoManager | null = null;

    @property({ group: 'Managers', tooltip: 'WorldManager managing Sanctuary Drop-off Pad, Haul Mode & Credits.' })
    public worldManager: WorldManager | null = null;

    @property({ group: 'Managers', tooltip: 'Unified context-aware HUD controller.' })
    public hud: GameHud | null = null;

    @property({ group: 'Diagnostics', tooltip: 'Game-Action & Animation Telemetry Recorder (F9 dumps JSON to Console, F8 clears).' })
    public actionRecorder: ActionRecorder | null = null;

    @skipSerialize() private initialized: boolean = false;
    @skipSerialize() private isRanchScene: boolean = false;

    public override start(): void {
        if (this.initialized) return;
        const root = this.node;
        const scene = root?.scene ?? null;
        if (root === null || scene === null) return;
        this.initialized = true;

        this.resolveManagers();

        const defaultHaul: string = this.worldManager?.defaultHaulMode ?? 'lively';
        const rigNode = this.vehicleManager?.resolveVehicle(scene, defaultHaul) ?? null;
        const player = this.playerManager?.resolvePlayer(scene) ?? null;

        if (player !== null) {
            player.configureRuntime(
                rigNode,
                this.vehicleManager?.flatbed ?? null,
                this.playerManager?.mainCamera ?? null,
                this.playerManager?.chaseCamera ?? null,
                root,
                this.playerManager?.startInVehicle ?? true,
            );
        }

        if (this.dinoManager !== null) {
            this.dinoManager.bindSceneHerds(scene, rigNode, player);
            if (player !== null) {
                player.dinoTargets = this.dinoManager.allHurtboxes;
            }
        }

        const ranchBuild = this.findRanchBuildSystem(scene.roots);
        this.isRanchScene = ranchBuild !== null;

        let sanctuary: RanchSanctuaryManager | null = null;
        if (ranchBuild !== null && ranchBuild.node !== null) {
            sanctuary = ranchBuild.node.getComponent(RanchSanctuaryManager);
            if (sanctuary === null) {
                sanctuary = ranchBuild.node.addComponent(new RanchSanctuaryManager());
            }
            sanctuary.ranchBuild = ranchBuild;
            sanctuary.player = player;
            sanctuary.rigNode = rigNode;
            sanctuary.vehicle = this.vehicleManager?.vehicle ?? null;
            sanctuary.flatbed = this.vehicleManager?.flatbed ?? null;
        } else if (this.worldManager !== null) {
            // Wild expedition scene (`main.node`): hydrate saved Rig paint/upgrades & Credits!
            this.worldManager.hydrateExpeditionFromRanchSave(
                scene,
                rigNode,
                this.vehicleManager?.vehicle ?? null,
                this.vehicleManager?.flatbed ?? null,
            );
        }

        // Phase 3E Field Photography Camera & Bestiary (works in BOTH ranch.node AND main.node!)
        let photoCamera = root.getComponent(FieldPhotoCamera);
        if (photoCamera === null) {
            photoCamera = root.addComponent(new FieldPhotoCamera());
        }
        photoCamera.mainCamera = this.playerManager?.mainCamera ?? null;
        photoCamera.player = player;
        photoCamera.dinoManager = this.dinoManager;
        photoCamera.ranchBuild = ranchBuild;
        photoCamera.sanctuary = sanctuary;
        photoCamera.isWildScene = !this.isRanchScene;
        if (sanctuary !== null) {
            sanctuary.photoCamera = photoCamera;
        }

        // Milestone 4 Direct-Host LAN Co-Op Manager (persists seamlessly across ranch.node <-> main.node!)
        let coopNet = root.getComponent(CoopNetworkManager);
        if (coopNet === null) {
            coopNet = root.addComponent(new CoopNetworkManager());
        }
        coopNet.player = player;
        coopNet.rigNode = rigNode;
        coopNet.vehicle = this.vehicleManager?.vehicle ?? null;
        coopNet.flatbed = this.vehicleManager?.flatbed ?? null;
        coopNet.dinoManager = this.dinoManager;
        coopNet.ranchBuild = ranchBuild;
        coopNet.sanctuary = sanctuary;
        coopNet.photoCamera = photoCamera;
        coopNet.currentScenePath = this.isRanchScene ? 'assets/scenes/ranch.node' : 'assets/scenes/main.node';
        coopNet.bindPlayerCallbacks();
        if (sanctuary !== null) {
            sanctuary.coopNet = coopNet;
        }
        if (this.worldManager !== null) {
            this.worldManager.coopNet = coopNet;
        }

        if (this.hud !== null) {
            this.hud.player = player;
            this.hud.vehicleManager = this.vehicleManager;
            this.hud.worldManager = this.worldManager;
            this.hud.ranchBuild = ranchBuild;
            this.hud.sanctuary = sanctuary;
            this.hud.photoCamera = photoCamera;
            this.hud.coopNet = coopNet;
        }
    }

    private findRanchBuildSystem(roots: readonly Node[]): RanchBuildSystem | null {
        for (let i: number = 0; i < roots.length; i++) {
            const direct = roots[i]!.getComponent(RanchBuildSystem);
            if (direct !== null) return direct;
        }
        return null;
    }

    public override update(_dt: number): void {
        this.actionRecorder?.sampleHotkeys();
        if (!this.isRanchScene && this.worldManager !== null) {
            this.worldManager.stepExpeditionReturnPad(
                this.vehicleManager?.rigNode ?? null,
                this.playerManager?.player ?? null,
                this.vehicleManager?.flatbed ?? null,
            );
        }
    }

    public override fixedUpdate(dt: number): void {
        const player = this.playerManager?.player ?? null;
        const flatbed = this.vehicleManager?.flatbed ?? null;
        const rigNode = this.vehicleManager?.rigNode ?? null;

        if (player !== null && flatbed !== null && player.haulModeToggleRequested) {
            player.haulModeToggleRequested = false;
            flatbed.toggleHaulMode();
        }

        if (flatbed !== null && flatbed.lastFlatbedEvent !== '') {
            player?.pushBanner(flatbed.lastFlatbedEvent, 4.0);
            flatbed.lastFlatbedEvent = '';
        }

        if (!this.isRanchScene && this.worldManager !== null) {
            const deliveredMsg: string = this.worldManager.checkSanctuaryDropoff(rigNode, flatbed);
            if (deliveredMsg !== '') {
                player?.pushBanner(deliveredMsg, 5.0);
            }
        }

        this.actionRecorder?.step(dt, player, this.dinoManager);
    }

    private resolveManagers(): void {
        const root = this.node;
        if (root === null) return;
        if (this.hud === null) this.hud = root.getComponent(GameHud);
        if (this.actionRecorder === null) this.actionRecorder = root.getComponent(ActionRecorder);
        for (let i: number = 0; i < root.children.length; i++) {
            const child = root.children[i]!;
            if (this.playerManager === null) this.playerManager = child.getComponent(PlayerManager);
            if (this.vehicleManager === null) this.vehicleManager = child.getComponent(VehicleManager);
            if (this.dinoManager === null) this.dinoManager = child.getComponent(DinoManager);
            if (this.worldManager === null) this.worldManager = child.getComponent(WorldManager);
            if (this.hud === null) this.hud = child.getComponent(GameHud);
            if (this.actionRecorder === null) this.actionRecorder = child.getComponent(ActionRecorder);
        }
    }
}
