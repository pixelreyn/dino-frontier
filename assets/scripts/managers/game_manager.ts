import { BehaviourComponent } from '@engine/component/behaviour_component';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import { getWorldPos } from '../dino_snapshot';
import { CoopNetworkManager } from '../net/coop_network_manager';
import { FieldPhotoCamera } from '../photo/field_photo_camera';
import { ProceduralDinoMesh } from '../procedural_dino_mesh';
import { RanchBuildSystem } from '../ranch/ranch_build_system';
import { RanchSanctuaryManager } from '../ranch/ranch_sanctuary_manager';
import { GameSettingsStore } from '../settings/game_settings_store';
import { ActionRecorder } from './action_recorder';
import { DinoManager } from './dino_manager';
import { GameHud } from './game_hud';
import { PlayerManager } from './player_manager';
import { SCENE_EXPEDITION_MEADOW, SCENE_RANCH } from './scene_paths';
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
    @skipSerialize() private readonly viewerPosScratch: Vector3 = new Vector3();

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

        // Hydrate saved Graphics & Gameplay settings even when launched standalone (without main.node)!
        void GameSettingsStore.hydrateAll(scene.services).then(() => {
            if (this.node === null || this.node.destroyed) return;
            const gp = GameSettingsStore.gameplay;
            if (player !== null) {
                player.mouseOrbitSensitivity = gp.mouseOrbitSensitivity;
                player.invertY = gp.invertY;
            }
            if (ranchBuild !== null) {
                ranchBuild.wheelSensitivity = gp.wheelSensitivity;
            }
            const fb = this.vehicleManager?.flatbed ?? null;
            if (fb !== null) {
                fb.haulMode = gp.defaultHaulMode;
            }
        });

        // Milestone 4 Direct-Host LAN Co-Op Manager (persists seamlessly across ranch.node <-> sunlit_meadow.node!)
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
        coopNet.currentScenePath = this.isRanchScene ? SCENE_RANCH : SCENE_EXPEDITION_MEADOW;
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
        // Publish active camera position & horizontal forward once per frame for ProceduralDinoMesh & AI distance LOD!
        ProceduralDinoMesh.tickFrame();
        const camNode = this.playerManager?.mainCamera?.node ?? null;
        if (camNode !== null && !camNode.destroyed) {
            const cp = getWorldPos(camNode, this.viewerPosScratch);
            const rot = camNode.rotation;
            // Gate LH +Z forward rotated by root MainCamera quaternion: (2*(xz + wy), 1 - 2*(xx + yy))
            const fx: number = 2.0 * (rot.x * rot.z + rot.w * rot.y);
            const fz: number = 1.0 - 2.0 * (rot.x * rot.x + rot.y * rot.y);
            const fl: number = Math.sqrt(fx * fx + fz * fz);
            ProceduralDinoMesh.setViewer(cp.x, cp.z, fl > 1e-4 ? fx / fl : 0.0, fl > 1e-4 ? fz / fl : 1.0);
        }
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
