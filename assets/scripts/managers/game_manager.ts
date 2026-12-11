import { BehaviourComponent } from '@engine/component/behaviour_component';
import { CharacterController3D } from '@engine/component/character_controller_3d';
import { RigidBody3D } from '@engine/component/rigid_body_3d';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import { GameAudioManager } from '../audio/game_audio_manager';
import { getWorldPos } from '../dino_snapshot';
import { CoopNetworkManager } from '../net/coop_network_manager';
import { FieldPhotoCamera } from '../photo/field_photo_camera';
import { ProceduralDinoMesh } from '../procedural_dino_mesh';
import { RanchBuildSystem } from '../ranch/ranch_build_system';
import { RanchSanctuaryManager } from '../ranch/ranch_sanctuary_manager';
import { GameSettingsStore } from '../settings/game_settings_store';
import { WorldVfxManager } from '../vfx/world_vfx_manager';
import { RanchTerrainPhysics } from '../world/ranch_terrain_physics';
import { WorldNavigationManager } from '../world/world_navigation_manager';
import { ActionRecorder } from './action_recorder';
import { DinoManager } from './dino_manager';
import { GameFlowController } from './game_flow_controller';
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
    @skipSerialize() private readonly rigPosScratch: Vector3 = new Vector3();
    @skipSerialize() private readonly wheelPosScratch: Vector3 = new Vector3();
    @skipSerialize() private readonly winchPosScratch: Vector3 = new Vector3();
    @skipSerialize() private readonly winchRotScratch: Quaternion = new Quaternion();
    @skipSerialize() private tireTrackTimer: number = 0.0;
    @skipSerialize() private tireDustTimer: number = 0.0;
    @skipSerialize() private wasRigBoosting: boolean = false;
    @skipSerialize() private footstepTimer: number = 0.0;
    @skipSerialize() private hasDryRigPose: boolean = false;
    @skipSerialize() private lastDryRigX: number = 0.0;
    @skipSerialize() private lastDryRigY: number = 1.2;
    @skipSerialize() private lastDryRigZ: number = 0.0;
    @skipSerialize() private lastDryRigYaw: number = 0.0;
    @skipSerialize() private deepWaterTimer: number = 0.0;

    public override start(): void {
        if (this.initialized) return;
        const root = this.node;
        const scene = root?.scene ?? null;
        if (root === null || scene === null) return;
        this.initialized = true;

        this.resolveManagers();
        WorldVfxManager.ensureInScene(scene);
        GameAudioManager.ensureInitialized(scene.services);
        GameAudioManager.setMixSnapshot(scene.services, '', 0.15);

        const ranchBuild = this.findRanchBuildSystem(scene.roots);
        this.isRanchScene = ranchBuild !== null;
        WorldNavigationManager.ensureInScene(scene, this.isRanchScene);

        const defaultHaul: string = this.worldManager?.defaultHaulMode ?? 'lively';
        const rigNode = this.vehicleManager?.resolveVehicle(scene, defaultHaul) ?? null;
        const player = this.playerManager?.resolvePlayer(scene) ?? null;
        const spawnIntent: string = GameFlowController.consumeSpawnIntent();
        let startInVehicle: boolean = this.playerManager?.startInVehicle ?? true;

        if (this.isRanchScene) {
            if (spawnIntent === 'portal_vehicle' || spawnIntent === 'portal_foot') {
                // Returning from an Expedition via Road-Gate: spawn inside the gate (seated if driving, on foot beside rig if walking!)
                const gateY: number = RanchTerrainPhysics.sampleHeightOrZero(0.0, -472.0);
                this.placeRigAtSpawn(rigNode, 0.0, gateY + 1.15, -472.0, 0.0);
                this.placePlayerAtSpawn(player?.node ?? null, -4.2, gateY + 1.05, -472.0, 0.0);
                startInVehicle = spawnIntent === 'portal_vehicle';
            } else {
                // Booting into Ranch from Main Menu (or standalone): wake up inside Safari Lodge with Rig parked in Safari Garage Bay!
                const lodgeY: number = RanchTerrainPhysics.sampleHeightOrZero(-26.0, -327.0);
                const garY: number = RanchTerrainPhysics.sampleHeightOrZero(28.0, -326.0);
                this.placeRigAtSpawn(rigNode, 28.0, garY + 1.18, -326.0, -0.14);
                this.placePlayerAtSpawn(player?.node ?? null, -26.0, lodgeY + 1.45, -327.0, 0.12);
                startInVehicle = false;
            }
        } else {
            // Arriving at Expedition from Ranch Road-Gate: preserve on-foot vs seated in Safari Rig!
            if (spawnIntent === 'portal_foot') {
                startInVehicle = false;
            } else if (spawnIntent === 'portal_vehicle') {
                startInVehicle = true;
            }
        }

        if (player !== null) {
            player.configureRuntime(
                rigNode,
                this.vehicleManager?.flatbed ?? null,
                this.playerManager?.mainCamera ?? null,
                this.playerManager?.chaseCamera ?? null,
                root,
                startInVehicle,
            );
        }

        if (this.dinoManager !== null) {
            this.dinoManager.bindSceneHerds(scene, rigNode, player);
            if (player !== null) {
                player.dinoTargets = this.dinoManager.allHurtboxes;
            }
        }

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

    public override onDestroy(): void {
        GameAudioManager.stopRigEngine();
    }

    public override update(dt: number): void {
        const safeDt: number = Number.isFinite(dt) && dt > 0.0 ? Math.min(dt, 0.1) : 1.0 / 60.0;
        const scene = this.node?.scene ?? null;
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

        if (scene !== null) {
            const services = scene.services;
            const player = this.playerManager?.player ?? null;
            const locked = player?.combat?.lockedDino ?? null;
            const isWrangling: boolean = !this.isRanchScene
                && locked !== null
                && !locked.isFainted();
            GameAudioManager.ensureWorldSoundscape(services, isWrangling ? 'wrangle' : 'calm', safeDt);

            // Subtle footstep audio & soft dust puff ONLY on dirt/sand/gravel (never on lush grass or water!)
            if (player !== null && !player.isSeated && player.movement !== null && player.node !== null) {
                const spd: number = player.movement.speedXZ;
                if (spd > 1.2 && player.movement.coyoteTimer > 0.0) {
                    const sprinting: boolean = spd > 6.4;
                    const stepPeriod: number = sprinting ? 0.28 : 0.42;
                    this.footstepTimer += safeDt;
                    if (this.footstepTimer >= stepPeriod) {
                        this.footstepTimer = 0.0;
                        const pp = getWorldPos(player.node, this.wheelPosScratch);
                        GameAudioManager.playFootstep(services, pp, sprinting);
                        if (sprinting && this.isDustyGround(pp.x, pp.z)) {
                            pp.y += 0.16;
                            WorldVfxManager.emitDustPuff(pp, 2);
                        }
                    }
                } else {
                    this.footstepTimer = 0.22;
                }
            }

            // Safari Rig live engine audio, turbo boost whoosh, Decal3D tire tracks, dirt-only dust & deep-water auto-winch!
            const veh = this.vehicleManager?.vehicle ?? null;
            const rigNode = this.vehicleManager?.rigNode ?? null;
            if (veh !== null && rigNode !== null && !rigNode.destroyed) {
                const rp = getWorldPos(rigNode, this.rigPosScratch);
                const speedMps: number = Math.abs(veh.speedKph) / 3.6;
                const seatedInRig: boolean = player !== null && player.isSeated;
                const throttleAbs: number = Math.abs(veh.intent.throttle) + Math.abs(veh.intent.brake) * 0.4;
                const boosting: boolean = veh.intent.boost > 0.5 && speedMps > 2.5;
                if (boosting && !this.wasRigBoosting) {
                    GameAudioManager.playBoostBurst(services, rp);
                }
                this.wasRigBoosting = boosting;
                GameAudioManager.updateRigEngine(services, rp, speedMps, throttleAbs, boosting, seatedInRig || speedMps > 1.2);

                const rrot = rigNode.transform.rotation;
                const rigYaw: number = Math.atan2(
                    2.0 * (rrot.x * rrot.z + rrot.w * rrot.y),
                    1.0 - 2.0 * (rrot.x * rrot.x + rrot.y * rrot.y),
                );
                // Carve parked Safari Rig into the NavGrid so dinos route cleanly around it
                WorldNavigationManager.updateRigObstacle(rp.x, rp.y, rp.z, rigYaw, speedMps < 1.2);

                // Deep-water auto-winch: remember last dry bank & rescue the Rig if submerged/stalled in deep water!
                if (RanchTerrainPhysics.hasActiveTerrain()) {
                    const inWater: boolean = RanchTerrainPhysics.isWaterSurface(rp.x, rp.z);
                    if (!inWater && !RanchTerrainPhysics.isNearWater(rp.x, rp.z, 4.0) && RanchTerrainPhysics.sampleSlope(rp.x, rp.z) < 0.48) {
                        this.hasDryRigPose = true;
                        this.lastDryRigX = rp.x;
                        this.lastDryRigY = RanchTerrainPhysics.sampleHeight(rp.x, rp.z) + 1.15;
                        this.lastDryRigZ = rp.z;
                        this.lastDryRigYaw = rigYaw;
                        this.deepWaterTimer = 0.0;
                    } else if (inWater) {
                        this.deepWaterTimer += safeDt;
                        const stuckInWater: boolean = (this.deepWaterTimer >= 1.35 && speedMps < 4.5) || this.deepWaterTimer >= 3.2;
                        if (stuckInWater) {
                            this.deepWaterTimer = 0.0;
                            this.winchRigToDryBank(rigNode, veh, rp.x, rp.z, rigYaw);
                            player?.pushBanner('Deep water! Winched Safari Rig back to the dry bank.', 4.0);
                        }
                    } else {
                        this.deepWaterTimer = Math.max(0.0, this.deepWaterTimer - safeDt * 2.0);
                    }
                }

                const drifting: boolean = veh.intent.handbrake > 0.5 && speedMps > 3.0;
                if (speedMps > 0.9) {
                    const trackInterval: number = Math.max(0.05, Math.min(0.26, 0.95 / Math.max(1.5, speedMps)));
                    this.tireTrackTimer += safeDt;
                    if (this.tireTrackTimer >= trackInterval) {
                        this.tireTrackTimer = 0.0;
                        // Stamp tracks under rear wheels (indices 2 & 3) on non-water terrain
                        const wNodes = veh.wheelNodes;
                        for (let wi: number = 2; wi < Math.min(4, wNodes.length); wi++) {
                            const wn = wNodes[wi];
                            if (wn === undefined || wn === null || wn.destroyed) continue;
                            const wp = getWorldPos(wn, this.wheelPosScratch);
                            if (RanchTerrainPhysics.hasActiveTerrain() && RanchTerrainPhysics.isWaterSurface(wp.x, wp.z)) continue;
                            wp.y -= 0.30;
                            WorldVfxManager.stampTireTrack(wp, rigYaw, drifting ? 0.58 : 0.46, 1.45, drifting ? 0.85 : 0.68);
                        }
                    }

                    const dustInterval: number = drifting ? 0.06 : 0.16;
                    this.tireDustTimer += safeDt;
                    if (this.tireDustTimer >= dustInterval && (speedMps > 2.4 || drifting)) {
                        this.tireDustTimer = 0.0;
                        const wNodes = veh.wheelNodes;
                        for (let wi: number = 2; wi < Math.min(4, wNodes.length); wi++) {
                            const wn = wNodes[wi];
                            if (wn === undefined || wn === null || wn.destroyed) continue;
                            const wp = getWorldPos(wn, this.wheelPosScratch);
                            if (!this.isDustyGround(wp.x, wp.z)) continue;
                            wp.y += 0.14;
                            WorldVfxManager.emitDustPuff(wp, drifting ? 4 : 2);
                        }
                    }
                }
            }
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

    private isDustyGround(x: number, z: number): boolean {
        if (!RanchTerrainPhysics.hasActiveTerrain()) return true;
        // Surface codes: 0=grass, 1=dirt/trail, 2=mud, 3=water, 4=sand, 5=gravel
        const sc: number = RanchTerrainPhysics.sampleSurfaceCode(x, z);
        return sc === 1 || sc === 4 || sc === 5;
    }

    private winchRigToDryBank(
        rigNode: Node,
        veh: { intent: { throttle: number; brake: number; boost: number } },
        curX: number,
        curZ: number,
        curYaw: number,
    ): void {
        let tx: number = this.lastDryRigX;
        let ty: number = this.lastDryRigY;
        let tz: number = this.lastDryRigZ;
        let yaw: number = this.lastDryRigYaw;

        const savedOk: boolean = this.hasDryRigPose
            && !RanchTerrainPhysics.isNearWater(tx, tz, 3.5)
            && RanchTerrainPhysics.sampleSlope(tx, tz) < 0.52;

        if (!savedOk) {
            let found: boolean = false;
            for (let ring: number = 1; ring <= 7 && !found; ring++) {
                const dist: number = ring * 8.0;
                for (let k: number = 0; k < 16; k++) {
                    const a: number = k * (Math.PI * 0.125);
                    const cx: number = curX + Math.cos(a) * dist;
                    const cz: number = curZ + Math.sin(a) * dist;
                    if (!RanchTerrainPhysics.isNearWater(cx, cz, 5.5) && RanchTerrainPhysics.sampleSlope(cx, cz) < 0.45) {
                        tx = cx;
                        tz = cz;
                        ty = RanchTerrainPhysics.sampleHeight(cx, cz) + 1.25;
                        yaw = curYaw;
                        found = true;
                        break;
                    }
                }
            }
            if (!found) {
                tx = curX;
                tz = curZ;
                ty = RanchTerrainPhysics.sampleHeight(curX, curZ) + 2.5;
                yaw = curYaw;
            }
        }

        const halfYaw: number = yaw * 0.5;
        this.winchPosScratch.set(tx, ty, tz);
        this.winchRotScratch.set(0.0, Math.sin(halfYaw), 0.0, Math.cos(halfYaw));
        const parent = rigNode.parent;
        if (parent !== null) {
            const pwp = getWorldPos(parent);
            rigNode.transform.position.set(tx - pwp.x, ty - pwp.y, tz - pwp.z);
        } else {
            rigNode.transform.position.copy(this.winchPosScratch);
        }
        rigNode.transform.rotation.copy(this.winchRotScratch);

        const body = rigNode.getComponent(RigidBody3D);
        if (body !== null) {
            if (body.body !== null) {
                body.body.setPose(this.winchPosScratch, this.winchRotScratch);
            }
            body.setLinearVelocity(0.0, 0.0, 0.0);
            body.setAngularVelocity(0.0, 0.0, 0.0);
        }
        veh.intent.throttle = 0.0;
        veh.intent.brake = 0.0;
        veh.intent.boost = 0.0;
    }

    private placeRigAtSpawn(rigNode: Node | null, x: number, y: number, z: number, yaw: number): void {
        if (rigNode === null || rigNode.destroyed) return;
        const halfYaw: number = yaw * 0.5;
        this.winchPosScratch.set(x, y, z);
        this.winchRotScratch.set(0.0, Math.sin(halfYaw), 0.0, Math.cos(halfYaw));
        const parent = rigNode.parent;
        if (parent !== null) {
            const pwp = getWorldPos(parent);
            rigNode.transform.position.set(x - pwp.x, y - pwp.y, z - pwp.z);
        } else {
            rigNode.transform.position.copy(this.winchPosScratch);
        }
        rigNode.transform.rotation.copy(this.winchRotScratch);
        const body = rigNode.getComponent(RigidBody3D);
        if (body !== null) {
            if (body.body !== null) {
                body.body.setPose(this.winchPosScratch, this.winchRotScratch);
            }
            body.setLinearVelocity(0.0, 0.0, 0.0);
            body.setAngularVelocity(0.0, 0.0, 0.0);
        }
    }

    private placePlayerAtSpawn(playerNode: Node | null, x: number, y: number, z: number, yaw: number): void {
        if (playerNode === null || playerNode.destroyed) return;
        const halfYaw: number = yaw * 0.5;
        this.winchPosScratch.set(x, y, z);
        this.winchRotScratch.set(0.0, Math.sin(halfYaw), 0.0, Math.cos(halfYaw));
        const parent = playerNode.parent;
        if (parent !== null) {
            const pwp = getWorldPos(parent);
            playerNode.transform.position.set(x - pwp.x, y - pwp.y, z - pwp.z);
        } else {
            playerNode.transform.position.copy(this.winchPosScratch);
        }
        playerNode.transform.rotation.copy(this.winchRotScratch);
        const cc = playerNode.getComponent(CharacterController3D);
        if (cc !== null) {
            cc.active = true;
            cc.motorState.position.copy(this.winchPosScratch);
            cc.motorState.velocity.set(0.0, 0.0, 0.0);
            cc.commitStateToNode();
        }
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
