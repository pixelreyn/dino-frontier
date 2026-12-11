import { BehaviourComponent } from '@engine/component/behaviour_component';
import { Mesh3D } from '@engine/component/mesh_3d';
import { Primitive3D } from '@engine/component/primitive_3d';
import { VehicleController3D } from '@engine/component/vehicle_controller_3d';
import { InputSystem } from '@engine/input/input_system';
import { Vector4 } from '@engine/math/Vector4';
import { serializable, skipSerialize } from '@engine/metadata/fields';
import { Node } from '@engine/node/node';
import { SceneManager } from '@engine/scene/scene_manager';
import { StorageService } from '@engine/storage/storage_service';
import { getWorldPos } from '../dino_snapshot';
import { GameFlowController } from '../managers/game_flow_controller';
import { SCENE_EXPEDITION_MEADOW } from '../managers/scene_paths';
import type { CoopNetworkManager } from '../net/coop_network_manager';
import type { FieldPhotoCamera } from '../photo/field_photo_camera';
import type { PlayerController } from '../player/player_controller';
import { ProceduralDinoMesh } from '../procedural_dino_mesh';
import type { RigFlatbedController } from '../vehicle/rig_flatbed_controller';
import { RanchTerrainPhysics } from '../world/ranch_terrain_physics';
import { EnclosureInfo, pointInPolygonXZ } from './enclosure_solver';
import { RanchBuildSystem } from './ranch_build_system';
import {
    SavedPhotoEntry,
    SavedRanchDino,
    SavedRigConfig,
    cameraZoomUpgradeResearchCost,
    dinoCreditsPerMin,
    dinoDeliveryBonus,
    dinoDisplayNameForSpecies,
    dinoIsQuadruped,
    dinoModelAssetForSpecies,
    holdingPadAssetForTier,
    holdingPadRadiusForTier,
    holdingPadUpgradeCost,
    nextLockedWingCode,
    rigPaintLabel,
    wingDisplayName,
    wingUnlockResearchCost,
} from './ranch_build_types';
import { RanchDinoAI, evaluateDinoHappiness } from './ranch_dino_ai';
import { cloneRanchSave, saveRanchToStorage } from './ranch_save_service';

const GARAGE_X: number = 28.0;
const GARAGE_Z: number = -326.0;
const LODGE_X: number = -26.0;
const LODGE_Z: number = -328.0;
const LODGE_YAW: number = 0.12;
const HOLDING_PAD_X: number = 54.0;
const HOLDING_PAD_Z: number = -298.0;
const ROAD_GATE_X: number = 0.0;
const ROAD_GATE_Z: number = -490.0;

// Safari Lodge local-space station coordinates (matching bake-ranch-assets.mjs)
const LODGE_DESK_LX: number = 5.6;
const LODGE_DESK_LZ: number = 3.2;
const LODGE_BUNK_LX: number = -6.2;
const LODGE_BUNK_LZ: number = 3.2;
const LODGE_GALLERY_LX: number = -6.8;
const LODGE_GALLERY_LZ: number = 0.3;

class LodgeFrameVisual {
    public readonly canvasPrim: Primitive3D;
    public readonly groundPrim: Primitive3D;
    public readonly subjectPrim: Primitive3D;
    public readonly starPrims: Primitive3D[];
    public readonly groundNode: Node;
    public readonly subjectNode: Node;
    public readonly starNodes: Node[];

    constructor(
        canvasPrim: Primitive3D,
        groundPrim: Primitive3D,
        subjectPrim: Primitive3D,
        starPrims: Primitive3D[],
        groundNode: Node,
        subjectNode: Node,
        starNodes: Node[],
    ) {
        this.canvasPrim = canvasPrim;
        this.groundPrim = groundPrim;
        this.subjectPrim = subjectPrim;
        this.starPrims = starPrims;
        this.groundNode = groundNode;
        this.subjectNode = subjectNode;
        this.starNodes = starNodes;
    }
}

const DINO_NAMES: readonly string[] = [
    'Pip', 'Clover', 'Bramble', 'Pebble', 'Fern', 'Amber', 'Tango', 'Sunny',
    'Ridge', 'Canyon', 'Moss', 'Echo', 'Nova', 'Basil', 'Sage', 'Rusty',
];

export function applyRigConfigToVehicle(
    rigNode: Node | null,
    vehicle: VehicleController3D | null,
    flatbed: RigFlatbedController | null,
    cfg: SavedRigConfig,
): void {
    if (rigNode !== null) {
        const mesh = rigNode.getComponent(Mesh3D);
        if (mesh !== null) {
            const p: number = ((Math.floor(cfg.paintIndex) % 5) + 5) % 5;
            if (p === 0) {
                mesh.setSurfaceOverride('SafariCream', null);
                mesh.setSurfaceOverride('SafariCoral', null);
            } else if (p === 1) {
                // Ranger Emerald + Gold Accent
                mesh.setSurfaceOverride('SafariCream', { baseColor: new Vector4(0.26, 0.56, 0.36, 1.0) });
                mesh.setSurfaceOverride('SafariCoral', { baseColor: new Vector4(0.95, 0.76, 0.24, 1.0) });
            } else if (p === 2) {
                // Canyon Ochre + Sun Cream Accent
                mesh.setSurfaceOverride('SafariCream', { baseColor: new Vector4(0.84, 0.44, 0.22, 1.0) });
                mesh.setSurfaceOverride('SafariCoral', { baseColor: new Vector4(0.96, 0.90, 0.74, 1.0) });
            } else if (p === 3) {
                // Volcanic Slate + HV Cyan Accent
                mesh.setSurfaceOverride('SafariCream', { baseColor: new Vector4(0.28, 0.32, 0.38, 1.0) });
                mesh.setSurfaceOverride('SafariCoral', { baseColor: new Vector4(0.20, 0.88, 0.84, 1.0) });
            } else {
                // Expedition Teal + Bright Coral Accent
                mesh.setSurfaceOverride('SafariCream', { baseColor: new Vector4(0.18, 0.64, 0.64, 1.0) });
                mesh.setSurfaceOverride('SafariCoral', { baseColor: new Vector4(0.96, 0.46, 0.22, 1.0) });
            }
        }
    }
    if (vehicle !== null) {
        if (cfg.engineTier >= 3) {
            vehicle.peakTorqueNm = 820.0;
            vehicle.redlineRpm = 7600.0;
        } else if (cfg.engineTier === 2) {
            vehicle.peakTorqueNm = 630.0;
            vehicle.redlineRpm = 7100.0;
        } else {
            vehicle.peakTorqueNm = 460.0;
            vehicle.redlineRpm = 6600.0;
        }

        if (cfg.suspensionTier >= 3) {
            vehicle.tireTread = 'rally';
            vehicle.suspensionRestLength = 0.54;
            vehicle.springStiffness = 48000.0;
            vehicle.antiRollStiffness = 13500.0;
        } else if (cfg.suspensionTier === 2) {
            vehicle.tireTread = 'mud-terrain';
            vehicle.suspensionRestLength = 0.48;
            vehicle.springStiffness = 42000.0;
            vehicle.antiRollStiffness = 11500.0;
        } else {
            vehicle.tireTread = 'all-terrain';
            vehicle.suspensionRestLength = 0.42;
            vehicle.springStiffness = 36000.0;
            vehicle.antiRollStiffness = 9500.0;
        }
    }
    if (flatbed !== null) {
        if (cfg.containmentTier >= 3) {
            flatbed.livelyWakeSeconds = 105.0;
        } else if (cfg.containmentTier === 2) {
            flatbed.livelyWakeSeconds = 72.0;
        } else {
            flatbed.livelyWakeSeconds = 48.0;
        }
    }
}

export function engineUpgradeCost(tier: number): number {
    if (tier === 1) return 450;
    if (tier === 2) return 1100;
    return 0;
}

export function suspensionUpgradeCost(tier: number): number {
    if (tier === 1) return 400;
    if (tier === 2) return 950;
    return 0;
}

export function containmentUpgradeCost(tier: number): number {
    if (tier === 1) return 350;
    if (tier === 2) return 850;
    return 0;
}

/**
 * Dino Frontier — Phase 3D Ranch Sanctuary Loop Coordinator (`ranch.node`).
 *
 * Orchestrates:
 * 1. Cozy live Ranch Dinosaurs (`RanchDinoAI` + GPU-skinned `ProceduralDinoMesh`) inside solved pens & Holding Pad.
 * 2. Direct-drive Pen Gate unloading & upgradeable Tier 1-3 Quarantine Holding Pad (`holding_pad_t{1,2,3}.glb`).
 * 3. Live Garage Bay Rig Paint & Engine / Suspension / Containment upgrades (`SafariGarageBay`).
 * 4. Road-Gate Archway Expedition Transition (`ranch.node` -> `main.node` via Gate `SceneManager`).
 * 5. Passive + Expedition-Return Sanctuary Credit yields scaled by cozy Happiness (0-100%).
 */
@serializable()
export class RanchSanctuaryManager extends BehaviourComponent {
    @skipSerialize() public ranchBuild: RanchBuildSystem | null = null;
    @skipSerialize() public player: PlayerController | null = null;
    @skipSerialize() public photoCamera: FieldPhotoCamera | null = null;
    @skipSerialize() public coopNet: CoopNetworkManager | null = null;
    @skipSerialize() public rigNode: Node | null = null;
    @skipSerialize() public vehicle: VehicleController3D | null = null;
    @skipSerialize() public flatbed: RigFlatbedController | null = null;

    @skipSerialize() public readonly liveDinos: RanchDinoAI[] = [];
    @skipSerialize() public totalYieldPerMin: number = 0;
    @skipSerialize() public averageHappiness: number = 0;

    // Live interactive zone state read by GameHud
    @skipSerialize() public inGarageStation: boolean = false;
    @skipSerialize() public inRoadGateZone: boolean = false;
    @skipSerialize() public activeZonePrompt: string = '';
    @skipSerialize() public inspectedPenTitle: string = '';
    @skipSerialize() public inspectedPenDetail: string = '';
    @skipSerialize() public lastSanctuaryEvent: string = '';
    @skipSerialize() public lastSanctuaryTimer: number = 0.0;

    @skipSerialize() private dinosRoot: Node | null = null;
    @skipSerialize() private holdingPadMesh: Mesh3D | null = null;
    @skipSerialize() private lodgeFrames: LodgeFrameVisual[] = [];
    @skipSerialize() private lodgeFramesBuilt: boolean = false;
    @skipSerialize() private lastSyncedBuildVersion: number = -1;
    @skipSerialize() private lastSyncedGalleryVersion: number = -1;
    @skipSerialize() private lastAppliedHoldingTier: number = -1;
    @skipSerialize() private rigSyncedOnce: boolean = false;
    @skipSerialize() private cargoHydratedFromSave: boolean = false;
    @skipSerialize() private passiveYieldTimer: number = 0.0;
    @skipSerialize() private bunkRestCooldown: number = 0.0;
    @skipSerialize() private transitioning: boolean = false;
    @skipSerialize() private activeActionKind: string = ''; // 'unload_pen' | 'unload_pad' | 'upgrade_pad' | 'depart_gate' | 'upgrade_zoom' | 'unlock_wing' | 'rest_bunk'
    @skipSerialize() private targetUnloadEnclosureId: number = -1;
    @skipSerialize() private targetUnlockWingCode: number = -1;

    public override start(): void {
        const owner = this.node;
        if (owner === null) return;
        const root = new Node('RanchDinosRoot');
        root.transform.renderSpace = 'world';
        owner.addChild(root);
        this.dinosRoot = root;
        this.resolveHoldingPadMesh();
        this.ensureLodgePhotoGallery();
    }

    public override update(dt: number): void {
        const safeDt: number = Number.isFinite(dt) && dt > 0.0 ? Math.min(dt, 0.1) : 1.0 / 60.0;
        if (this.lastSanctuaryTimer > 0.0) {
            this.lastSanctuaryTimer = Math.max(0.0, this.lastSanctuaryTimer - safeDt);
        }
        if (this.bunkRestCooldown > 0.0) {
            this.bunkRestCooldown = Math.max(0.0, this.bunkRestCooldown - safeDt);
        }

        const build = this.ranchBuild;
        if (build === null || this.transitioning) return;

        // 1. Sync live Ranch dinos, Holding Pad tier mesh, Rig upgrades, Wing Barriers, Gallery Frames & expedition cargo
        if (build.rebuildVersion !== this.lastSyncedBuildVersion) {
            this.lastSyncedBuildVersion = build.rebuildVersion;
            this.syncDinosToSave();
            this.syncHoldingPadMesh();
            this.syncExpansionWingBarriers();
            this.applySavedRigConfig();
            this.hydratePendingExpeditionRewards();
            this.refreshLodgePhotoGallery();
        } else if (!this.rigSyncedOnce && this.rigNode !== null) {
            this.applySavedRigConfig();
        }

        // Refresh West-Wall Photo Gallery Frames live whenever a new Field Photo is snapped!
        const gVer: number = this.photoCamera !== null ? this.photoCamera.galleryVersion : 0;
        if (gVer !== this.lastSyncedGalleryVersion) {
            this.lastSyncedGalleryVersion = gVer;
            this.refreshLodgePhotoGallery();
        }

        // 2. Passive cozy Sanctuary Credit yield every 5 seconds
        this.passiveYieldTimer += safeDt;
        if (this.passiveYieldTimer >= 5.0) {
            this.passiveYieldTimer -= 5.0;
            this.awardPassiveYield(5.0);
        }

        // 3. Feed Wrangler/Rig look-interest position to nearby ranch dinos so they warmly look at you!
        const actorPos = this.getActiveActorPos();
        if (actorPos !== null) {
            for (let i: number = 0; i < this.liveDinos.length; i++) {
                const d = this.liveDinos[i]!;
                d.hasLookInterest = true;
                d.lookInterestX = actorPos.x;
                d.lookInterestZ = actorPos.z;
            }
        }

        // 4. Evaluate interactive Ranch zones (suppress while Build Tablet, Photo Mode, or Co-Op Lobby is open so keys never clash!)
        if (build.isBuildMode
            || (this.photoCamera !== null && this.photoCamera.isPhotoMode)
            || (this.coopNet !== null && this.coopNet.isLobbyMenuOpen)) {
            this.inGarageStation = false;
            this.inRoadGateZone = false;
            this.activeZonePrompt = '';
            this.activeActionKind = '';
            this.inspectedPenTitle = '';
            this.inspectedPenDetail = '';
            return;
        }

        this.updateInteractiveZones(actorPos);
        if (this.player !== null) {
            this.player.suppressVehiclePresets = this.inGarageStation;
        }
        this.handleZoneHotkeys();
    }

    public getGarageRigConfig(): SavedRigConfig {
        return this.ranchBuild !== null ? this.ranchBuild.saveData.rig : new SavedRigConfig();
    }

    public cycleRigPaint(): void {
        const build = this.ranchBuild;
        if (build === null) return;
        build.saveData.rig.paintIndex = (build.saveData.rig.paintIndex + 1) % 5;
        this.applySavedRigConfig();
        this.persistSave();
        this.pushEvent(`Rig Paint: ${rigPaintLabel(build.saveData.rig.paintIndex)}`, 2.6);
    }

    public tryUpgradeRigEngine(): boolean {
        const build = this.ranchBuild;
        if (build === null) return false;
        const cur: number = build.saveData.rig.engineTier;
        const cost: number = engineUpgradeCost(cur);
        if (cost <= 0) {
            this.pushEvent('Rig Engine is already Max Tier 3!', 2.2);
            return false;
        }
        if (build.saveData.credits < cost) {
            this.pushEvent(`Need ${cost} Cr for Engine Tier ${cur + 1}.`, 2.4);
            return false;
        }
        build.saveData.credits -= cost;
        build.saveData.rig.engineTier = cur + 1;
        this.applySavedRigConfig();
        this.persistSave();
        this.pushEvent(`Upgraded Safari Rig Engine -> Tier ${cur + 1}! (-${cost} Cr)`, 3.2);
        return true;
    }

    public tryUpgradeRigSuspension(): boolean {
        const build = this.ranchBuild;
        if (build === null) return false;
        const cur: number = build.saveData.rig.suspensionTier;
        const cost: number = suspensionUpgradeCost(cur);
        if (cost <= 0) {
            this.pushEvent('Rig Suspension is already Max Tier 3!', 2.2);
            return false;
        }
        if (build.saveData.credits < cost) {
            this.pushEvent(`Need ${cost} Cr for Suspension Tier ${cur + 1}.`, 2.4);
            return false;
        }
        build.saveData.credits -= cost;
        build.saveData.rig.suspensionTier = cur + 1;
        this.applySavedRigConfig();
        this.persistSave();
        this.pushEvent(`Upgraded Rig Suspension -> Tier ${cur + 1}! (-${cost} Cr)`, 3.2);
        return true;
    }

    public tryUpgradeRigContainment(): boolean {
        const build = this.ranchBuild;
        if (build === null) return false;
        const cur: number = build.saveData.rig.containmentTier;
        const cost: number = containmentUpgradeCost(cur);
        if (cost <= 0) {
            this.pushEvent('Flatbed Containment is already Max Tier 3!', 2.2);
            return false;
        }
        if (build.saveData.credits < cost) {
            this.pushEvent(`Need ${cost} Cr for Containment Tier ${cur + 1}.`, 2.4);
            return false;
        }
        build.saveData.credits -= cost;
        build.saveData.rig.containmentTier = cur + 1;
        this.applySavedRigConfig();
        this.persistSave();
        this.pushEvent(`Upgraded Containment Crate -> Tier ${cur + 1}! (-${cost} Cr)`, 3.2);
        return true;
    }

    public tryUpgradeHoldingPad(): boolean {
        const build = this.ranchBuild;
        if (build === null) return false;
        const cur: number = build.saveData.holdingPadTier;
        const cost: number = holdingPadUpgradeCost(cur);
        if (cost <= 0) {
            this.pushEvent('Holding Pad is already Max Tier 3!', 2.2);
            return false;
        }
        if (build.saveData.credits < cost) {
            this.pushEvent(`Need ${cost} Cr to upgrade Holding Pad to Tier ${cur + 1}.`, 2.4);
            return false;
        }
        build.saveData.credits -= cost;
        build.saveData.holdingPadTier = cur + 1;
        this.syncHoldingPadMesh();
        this.syncDinosToSave();
        this.persistSave();
        this.pushEvent(`Upgraded Quarantine Holding Pad -> Tier ${cur + 1}! (-${cost} Cr)`, 3.4);
        return true;
    }

    public unloadRigCargoIntoTarget(targetEnclosureId: number): boolean {
        const build = this.ranchBuild;
        const flatbed = this.flatbed;
        if (build === null || flatbed === null || !flatbed.hasCargo) return false;

        const species: string = flatbed.loadedSpecies;
        const res = flatbed.deliverAtSanctuary();
        if (res === null) return false;

        const netId: number = build.saveData.nextNetId++;
        const nick: string = DINO_NAMES[netId % DINO_NAMES.length]!;
        let spawnX: number = HOLDING_PAD_X;
        let spawnZ: number = HOLDING_PAD_Z;
        let destLabel: string = 'Quarantine Holding Pad';

        if (targetEnclosureId >= 1) {
            const enc = this.findEnclosureById(targetEnclosureId);
            if (enc !== null) {
                spawnX = enc.centerX;
                spawnZ = enc.centerZ;
                destLabel = enc.name;
            }
        }
        if (this.rigNode !== null && targetEnclosureId >= 1) {
            const rwp = getWorldPos(this.rigNode);
            const enc = this.findEnclosureById(targetEnclosureId);
            if (enc !== null && pointInPolygonXZ(enc.polygon, rwp.x, rwp.z)) {
                spawnX = rwp.x;
                spawnZ = rwp.z;
            }
        }

        const rec = new SavedRanchDino(netId, 0, species, nick, targetEnclosureId, spawnX, spawnZ, 0.0, 80);
        build.saveData.dinos.push(rec);
        build.saveData.pendingCargoSpecies = '';
        const bonus: number = dinoDeliveryBonus(species);
        build.saveData.credits += bonus;

        this.syncDinosToSave();
        this.persistSave();
        this.pushEvent(`Released ${nick} (${dinoDisplayNameForSpecies(species)}) into ${destLabel}! (+${bonus} Cr)`, 4.2);
        return true;
    }

    public departToWildReserve(): void {
        if (this.transitioning) return;
        const scene = this.node?.scene ?? null;
        if (scene === null) return;
        const sceneMgr = scene.services.find(SceneManager);
        if (sceneMgr === null) {
            this.pushEvent('SceneManager unavailable in this session.', 2.5);
            return;
        }
        this.transitioning = true;
        const spawnMode: string = (this.player !== null && this.player.isSeated) ? 'portal_vehicle' : 'portal_foot';
        GameFlowController.setTransitionContext(spawnMode, '');
        this.coopNet?.notifySceneTransition(SCENE_EXPEDITION_MEADOW);
        this.pushEvent('Departing through Frontier Road-Gate to Sunlit Meadow Reserve...', 2.5);

        // Save latest ranch state (dinos, rig config, credits) before transitioning!
        const storage = scene.services.find(StorageService);
        const build = this.ranchBuild;
        const launchTransition = (): void => {
            GameFlowController.requestWorldTransition(scene, SCENE_EXPEDITION_MEADOW, 0.45);
        };
        if (storage !== null && build !== null) {
            const snap = cloneRanchSave(build.saveData);
            void saveRanchToStorage(storage, snap).then(launchTransition);
        } else {
            launchTransition();
        }
    }

    private handleZoneHotkeys(): void {
        const input = this.node?.scene?.services.find(InputSystem) ?? null;
        if (input === null) return;

        // Garage Bay Upgrade & Paint hotkeys [1]-[4]
        if (this.inGarageStation) {
            if (input.isKeyPressed('Digit1')) this.cycleRigPaint();
            else if (input.isKeyPressed('Digit2')) this.tryUpgradeRigEngine();
            else if (input.isKeyPressed('Digit3')) this.tryUpgradeRigSuspension();
            else if (input.isKeyPressed('Digit4')) this.tryUpgradeRigContainment();
        }

        // Context-sensitive Sanctuary action [U] (Pen Unload / Holding Pad / Road-Gate / Lodge Desk & Bunk!)
        if (input.isKeyPressed('KeyU') && this.activeActionKind !== '') {
            if (this.activeActionKind === 'unload_pen') {
                this.unloadRigCargoIntoTarget(this.targetUnloadEnclosureId);
            } else if (this.activeActionKind === 'unload_pad') {
                this.unloadRigCargoIntoTarget(-1);
            } else if (this.activeActionKind === 'upgrade_pad') {
                this.tryUpgradeHoldingPad();
            } else if (this.activeActionKind === 'depart_gate') {
                this.departToWildReserve();
            } else if (this.activeActionKind === 'upgrade_zoom') {
                this.tryUpgradeCameraZoom();
            } else if (this.activeActionKind === 'unlock_wing') {
                this.tryUnlockExpansionWing(this.targetUnlockWingCode);
            } else if (this.activeActionKind === 'rest_bunk') {
                this.tryRestAtLodgeBunk();
            }
        }
    }

    public tryUpgradeCameraZoom(): boolean {
        const build = this.ranchBuild;
        if (build === null) return false;
        const cur: number = build.saveData.cameraZoomTier;
        const cost: number = cameraZoomUpgradeResearchCost(cur);
        if (cost <= 0) {
            this.pushEvent('Field Camera Lens is already Max Tier 3 (6x Telephoto)!', 2.4);
            return false;
        }
        if (build.saveData.researchPoints < cost) {
            this.pushEvent(`Need ${cost} RP for Camera Zoom Tier ${cur + 1} (Snap wild/ranch dino photos with [P]!).`, 3.0);
            return false;
        }
        build.saveData.researchPoints -= cost;
        build.saveData.cameraZoomTier = cur + 1;
        this.persistSave();
        this.pushEvent(`Upgraded Field Camera Lens -> Tier ${cur + 1}! (-${cost} RP)`, 3.6);
        return true;
    }

    public tryUnlockExpansionWing(wingCode: number): boolean {
        const build = this.ranchBuild;
        if (build === null || wingCode < 2) return false;
        const cost: number = wingUnlockResearchCost(wingCode);
        if (cost <= 0) return false;
        if (build.saveData.researchPoints < cost) {
            this.pushEvent(`Need ${cost} RP to unlock ${wingDisplayName(wingCode)}!`, 3.0);
            return false;
        }
        build.saveData.researchPoints -= cost;
        let exists: boolean = false;
        for (let i: number = 0; i < build.saveData.unlockedWings.length; i++) {
            if (build.saveData.unlockedWings[i] === wingCode) { exists = true; break; }
        }
        if (!exists) build.saveData.unlockedWings.push(wingCode);
        this.syncExpansionWingBarriers();
        this.persistSave();
        this.pushEvent(`Unlocked ${wingDisplayName(wingCode)} Expansion Wing! Barrier cleared! (-${cost} RP)`, 4.5);
        return true;
    }

    public tryRestAtLodgeBunk(): boolean {
        const build = this.ranchBuild;
        if (build === null) return false;
        if (this.bunkRestCooldown > 0.5) {
            this.pushEvent(`Already well-rested! Next Lodge Bunk payout ready in ${Math.ceil(this.bunkRestCooldown)}s.`, 2.4);
            return false;
        }
        const payout: number = Math.max(60, this.totalYieldPerMin * 2);
        build.saveData.credits += payout;
        this.bunkRestCooldown = 45.0;
        this.persistSave();
        this.pushEvent(`Rested at Safari Lodge Bunk! Collected +${payout} Cr from your thriving sanctuary!`, 3.8);
        return true;
    }

    private updateInteractiveZones(actorPos: { x: number; z: number } | null): void {
        const build = this.ranchBuild;
        this.inGarageStation = false;
        this.inRoadGateZone = false;
        this.activeZonePrompt = '';
        this.activeActionKind = '';
        this.targetUnloadEnclosureId = -1;
        this.inspectedPenTitle = '';
        this.inspectedPenDetail = '';

        if (build === null || actorPos === null) return;

        const px: number = actorPos.x;
        const pz: number = actorPos.z;
        const rigPos = this.rigNode !== null ? getWorldPos(this.rigNode) : null;
        const hasCargo: boolean = this.flatbed !== null && this.flatbed.hasCargo;

        // 1. Check Direct-Drive Pen Unloading if Safari Rig has a captured dinosaur on the flatbed!
        if (hasCargo && rigPos !== null) {
            for (let i: number = 0; i < build.enclosures.length; i++) {
                const enc = build.enclosures[i]!;
                if (pointInPolygonXZ(enc.polygon, rigPos.x, rigPos.z)) {
                    this.activeActionKind = 'unload_pen';
                    this.targetUnloadEnclosureId = enc.id;
                    this.activeZonePrompt = `[U] Unload ${this.flatbed!.loadedName} into ${enc.name} (${Math.round(enc.areaSqm)}m² | T${enc.minFenceTier})`;
                    break;
                }
            }
            if (this.activeActionKind === '') {
                const dPadSq: number = (rigPos.x - HOLDING_PAD_X) * (rigPos.x - HOLDING_PAD_X) + (rigPos.z - HOLDING_PAD_Z) * (rigPos.z - HOLDING_PAD_Z);
                const padTriggerR: number = holdingPadRadiusForTier(build.saveData.holdingPadTier) + 7.5;
                if (dPadSq <= padTriggerR * padTriggerR) {
                    this.activeActionKind = 'unload_pad';
                    this.targetUnloadEnclosureId = -1;
                    this.activeZonePrompt = `[U] Unload ${this.flatbed!.loadedName} onto Quarantine Holding Pad (T${build.saveData.holdingPadTier})`;
                }
            }
        }

        // 2. Check Holding Pad Upgrade zone (when not holding cargo)
        if (this.activeActionKind === '') {
            const dPadSq: number = (px - HOLDING_PAD_X) * (px - HOLDING_PAD_X) + (pz - HOLDING_PAD_Z) * (pz - HOLDING_PAD_Z);
            const padR: number = holdingPadRadiusForTier(build.saveData.holdingPadTier) + 6.0;
            if (dPadSq <= padR * padR) {
                const nextCost: number = holdingPadUpgradeCost(build.saveData.holdingPadTier);
                if (nextCost > 0) {
                    this.activeActionKind = 'upgrade_pad';
                    this.activeZonePrompt = `[U] Upgrade Holding Pad -> Tier ${build.saveData.holdingPadTier + 1} (${nextCost} Cr)`;
                } else {
                    this.activeZonePrompt = 'Quarantine Holding Pad (Max Tier 3 — 32m Pad)';
                }
            }
        }

        // 3. Check Safari Garage Bay Upgrade & Paint Station
        const dGarSq: number = (px - GARAGE_X) * (px - GARAGE_X) + (pz - GARAGE_Z) * (pz - GARAGE_Z);
        if (dGarSq <= 11.5 * 11.5) {
            this.inGarageStation = true;
        }

        // 4. Check Frontier Road-Gate Archway (Expedition departure to Wild Meadow Reserve!)
        const dGateSq: number = (px - ROAD_GATE_X) * (px - ROAD_GATE_X) + (pz - ROAD_GATE_Z) * (pz - ROAD_GATE_Z);
        if (dGateSq <= 18.0 * 18.0) {
            this.inRoadGateZone = true;
            this.activeActionKind = 'depart_gate';
            this.activeZonePrompt = '[U] Depart through Road-Gate -> Wild Meadow Reserve (Expedition)';
        }

        // 4B. Check Walk-In Safari Lodge Interior Stations (Research & Bestiary Desk, Ranger Bunk, West Wall Photo Gallery!)
        if (this.activeActionKind === '' && (this.player === null || !this.player.isSeated)) {
            const dxL: number = px - LODGE_X;
            const dzL: number = pz - LODGE_Z;
            if (dxL * dxL + dzL * dzL <= 11.5 * 11.5) {
                const cosY: number = Math.cos(-LODGE_YAW);
                const sinY: number = Math.sin(-LODGE_YAW);
                const lx: number = dxL * cosY + dzL * sinY;
                const lz: number = -dxL * sinY + dzL * cosY;

                const dDeskSq: number = (lx - LODGE_DESK_LX) * (lx - LODGE_DESK_LX) + (lz - LODGE_DESK_LZ) * (lz - LODGE_DESK_LZ);
                const dBunkSq: number = (lx - LODGE_BUNK_LX) * (lx - LODGE_BUNK_LX) + (lz - LODGE_BUNK_LZ) * (lz - LODGE_BUNK_LZ);
                const dGalSq: number = (lx - LODGE_GALLERY_LX) * (lx - LODGE_GALLERY_LX) + (lz - LODGE_GALLERY_LZ) * (lz - LODGE_GALLERY_LZ);

                if (dDeskSq <= 3.6 * 3.6) {
                    const zoomTier: number = build.saveData.cameraZoomTier;
                    const zoomCost: number = cameraZoomUpgradeResearchCost(zoomTier);
                    const nextWing: number = nextLockedWingCode(build.saveData.unlockedWings);
                    const wingCost: number = wingUnlockResearchCost(nextWing);
                    if (zoomCost > 0) {
                        this.activeActionKind = 'upgrade_zoom';
                        this.activeZonePrompt = `[U] Research Desk: Upgrade Camera Zoom T${zoomTier}->T${zoomTier + 1} (${zoomCost} RP) | [J] Bestiary`;
                    } else if (nextWing >= 2 && wingCost > 0) {
                        this.activeActionKind = 'unlock_wing';
                        this.targetUnlockWingCode = nextWing;
                        this.activeZonePrompt = `[U] Research Desk: Unlock ${wingDisplayName(nextWing)} Wing (${wingCost} RP) | [J] Bestiary`;
                    } else {
                        this.activeZonePrompt = 'Research Desk: All Lenses & Ranch Wings Unlocked! Press [J] for Bestiary';
                    }
                } else if (dBunkSq <= 3.2 * 3.2) {
                    const payout: number = Math.max(60, this.totalYieldPerMin * 2);
                    this.activeActionKind = 'rest_bunk';
                    this.activeZonePrompt = this.bunkRestCooldown > 0.5
                        ? `Ranger Bunk Beds: Well-rested (next payout in ${Math.ceil(this.bunkRestCooldown)}s)`
                        : `[U] Rest at Ranger Bunk Beds (+${payout} Cr Sanctuary Payout)`;
                } else if (dGalSq <= 3.4 * 3.4) {
                    let filled: number = 0;
                    const pins = build.saveData.pinnedFramePhotos;
                    for (let i: number = 0; i < pins.length; i++) {
                        if (pins[i]! > 0) filled++;
                    }
                    this.activeZonePrompt = `West Wall Photo Gallery: ${filled}/4 Bestiary Frames Displayed | [J] Open Album | [P] Snap Photos`;
                }
            }
        }

        // 5. Inspect nearest Enclosure within 18m (or currently standing/driving inside!)
        let bestEnc: EnclosureInfo | null = null;
        let bestDistSq: number = 22.0 * 22.0;
        for (let i: number = 0; i < build.enclosures.length; i++) {
            const enc = build.enclosures[i]!;
            if (pointInPolygonXZ(enc.polygon, px, pz)) {
                bestEnc = enc;
                break;
            }
            const dx: number = px - enc.centerX;
            const dz: number = pz - enc.centerZ;
            const d2: number = dx * dx + dz * dz;
            if (d2 < bestDistSq) {
                bestDistSq = d2;
                bestEnc = enc;
            }
        }

        if (bestEnc !== null) {
            let count: number = 0;
            let happySum: number = 0;
            let yieldSum: number = 0;
            let hint: string = '';
            for (let i: number = 0; i < this.liveDinos.length; i++) {
                const d = this.liveDinos[i]!;
                if (d.record !== null && d.record.enclosureId === bestEnc.id) {
                    count++;
                    happySum += d.happiness;
                    yieldSum += Math.round(dinoCreditsPerMin(d.record.species) * (d.happiness / 100.0));
                    if (hint === '' && d.happinessHint !== 'Thriving!') hint = d.happinessHint;
                }
            }
            if (count > 0) {
                const avgH: number = Math.round(happySum / count);
                this.inspectedPenTitle = `${bestEnc.name} — ${count} Dino${count === 1 ? '' : 's'} | Happiness ${avgH}% (+${yieldSum} Cr/min)`;
                this.inspectedPenDetail = hint === ''
                    ? `${Math.round(bestEnc.areaSqm)}m² | T${bestEnc.minFenceTier} | Water:${bestEnc.waterScore} | Feed H:${bestEnc.herbivoreFeeders} C:${bestEnc.carnivoreFeeders} | Thriving!`
                    : `${Math.round(bestEnc.areaSqm)}m² | Tip: ${hint}`;
            } else {
                this.inspectedPenTitle = `${bestEnc.name} — Empty Enclosure (${Math.round(bestEnc.areaSqm)}m² | Tier ${bestEnc.minFenceTier})`;
                this.inspectedPenDetail = bestEnc.hasGate
                    ? 'Drive Safari Rig inside with captured cargo & press [U] to release!'
                    : 'Tip: Add a 10m Drivable Gate to deliver dinosaurs by Safari Rig!';
            }
        }
    }

    private syncDinosToSave(): void {
        const build = this.ranchBuild;
        const root = this.dinosRoot;
        if (build === null || root === null) return;

        const dinos = build.saveData.dinos;
        const padTier: number = build.saveData.holdingPadTier;
        const padRadius: number = holdingPadRadiusForTier(padTier);

        // Remove live nodes whose SavedRanchDino was removed
        for (let i: number = this.liveDinos.length - 1; i >= 0; i--) {
            const ai = this.liveDinos[i]!;
            let exists: boolean = false;
            if (ai.record !== null) {
                for (let j: number = 0; j < dinos.length; j++) {
                    if (dinos[j]!.netId === ai.record.netId) {
                        ai.record = dinos[j]!;
                        exists = true;
                        break;
                    }
                }
            }
            if (!exists) {
                if (ai.node !== null) {
                    root.removeChild(ai.node);
                    ai.node.destroy();
                }
                this.liveDinos.splice(i, 1);
            }
        }

        // Spawn or update every SavedRanchDino
        for (let i: number = 0; i < dinos.length; i++) {
            const rec = dinos[i]!;
            let enc = this.resolveDinoEnclosure(rec, build.enclosures);
            rec.enclosureId = enc !== null ? enc.id : -1;

            let live: RanchDinoAI | null = null;
            for (let j: number = 0; j < this.liveDinos.length; j++) {
                const candidate = this.liveDinos[j]!;
                if (candidate.record !== null && candidate.record.netId === rec.netId) {
                    live = candidate;
                    break;
                }
            }

            if (live === null) {
                const n = new Node(`RanchDino_${rec.netId}_${rec.nickname}`);
                n.transform.renderSpace = 'world';
                const mesh = n.addComponent(new ProceduralDinoMesh());
                mesh.asset = dinoModelAssetForSpecies(rec.species);
                mesh.castShadows = true;
                mesh.receiveShadows = true;
                mesh.playOnAwake = false;
                const isQuad: boolean = dinoIsQuadruped(rec.species);
                mesh.isQuadruped = isQuad;
                mesh.strideFrequency = isQuad ? 1.05 : (rec.species === 'velociraptor' ? 1.45 : 1.35);
                mesh.legSwingMax = isQuad ? 0.56 : 0.78;
                mesh.bobAmplitude = isQuad ? 0.05 : 0.10;

                const ai = n.addComponent(new RanchDinoAI());
                ai.configure(rec, enc, build.saveData.props, HOLDING_PAD_X, HOLDING_PAD_Z, padRadius, padTier);
                root.addChild(n);
                this.liveDinos.push(ai);
            } else {
                live.updateEnclosureContext(enc, build.saveData.props, padRadius, padTier);
            }
        }

        // Wire penMates & compute aggregate happiness + Cr/min
        let totalH: number = 0;
        let totalYield: number = 0;
        for (let i: number = 0; i < this.liveDinos.length; i++) {
            const a = this.liveDinos[i]!;
            const mates: RanchDinoAI[] = [];
            const encId: number = a.record !== null ? a.record.enclosureId : -1;
            for (let j: number = 0; j < this.liveDinos.length; j++) {
                const b = this.liveDinos[j]!;
                if (b.record !== null && b.record.enclosureId === encId) {
                    mates.push(b);
                }
            }
            a.penMates = mates;
            totalH += a.happiness;
            if (a.record !== null) {
                totalYield += dinoCreditsPerMin(a.record.species) * (a.happiness / 100.0);
            }
        }
        this.averageHappiness = this.liveDinos.length > 0 ? Math.round(totalH / this.liveDinos.length) : 0;
        this.totalYieldPerMin = Math.round(totalYield);
    }

    private resolveDinoEnclosure(rec: SavedRanchDino, enclosures: readonly EnclosureInfo[]): EnclosureInfo | null {
        if (rec.enclosureId >= 1) {
            for (let i: number = 0; i < enclosures.length; i++) {
                if (enclosures[i]!.id === rec.enclosureId) return enclosures[i]!;
            }
        }
        // Check if current coordinates lie inside any solved enclosure
        for (let i: number = 0; i < enclosures.length; i++) {
            if (pointInPolygonXZ(enclosures[i]!.polygon, rec.x, rec.z)) {
                return enclosures[i]!;
            }
        }
        return null;
    }

    private findEnclosureById(id: number): EnclosureInfo | null {
        if (this.ranchBuild === null) return null;
        for (let i: number = 0; i < this.ranchBuild.enclosures.length; i++) {
            if (this.ranchBuild.enclosures[i]!.id === id) return this.ranchBuild.enclosures[i]!;
        }
        return null;
    }

    private resolveHoldingPadMesh(): void {
        if (this.holdingPadMesh !== null && !this.holdingPadMesh.destroyed) return;
        const scene = this.node?.scene ?? null;
        if (scene === null) return;
        for (let i: number = 0; i < scene.roots.length; i++) {
            const found = this.findNodeByName(scene.roots[i]!, 'HoldingPad_Tier1');
            if (found !== null) {
                this.holdingPadMesh = found.getComponent(Mesh3D);
                return;
            }
        }
    }

    private findNodeByName(node: Node, targetName: string): Node | null {
        if (node.name === targetName) return node;
        for (let i: number = 0; i < node.children.length; i++) {
            const sub = this.findNodeByName(node.children[i]!, targetName);
            if (sub !== null) return sub;
        }
        return null;
    }

    private syncHoldingPadMesh(): void {
        const build = this.ranchBuild;
        if (build === null) return;
        const tier: number = build.saveData.holdingPadTier;
        if (tier === this.lastAppliedHoldingTier) return;
        this.resolveHoldingPadMesh();
        if (this.holdingPadMesh !== null) {
            this.holdingPadMesh.asset = holdingPadAssetForTier(tier);
            this.lastAppliedHoldingTier = tier;
        }
    }

    private syncExpansionWingBarriers(): void {
        const build = this.ranchBuild;
        const scene = this.node?.scene ?? null;
        if (build === null || scene === null) return;
        const unlocked = build.saveData.unlockedWings;
        const hasWing = (code: number): boolean => {
            for (let i: number = 0; i < unlocked.length; i++) {
                if (unlocked[i] === code) return true;
            }
            return false;
        };
        this.applyBarrierUnlock(scene.roots, 'Barrier_RedRockMesa', hasWing(2));
        this.applyBarrierUnlock(scene.roots, 'Barrier_CypressBridge', hasWing(3));
        this.applyBarrierUnlock(scene.roots, 'Barrier_CalderaGate', hasWing(4));
    }

    private applyBarrierUnlock(roots: readonly Node[], nodeName: string, unlocked: boolean): void {
        for (let i: number = 0; i < roots.length; i++) {
            const found = this.findNodeByName(roots[i]!, nodeName);
            if (found !== null) {
                found.visible = !unlocked;
                found.active = !unlocked;
                return;
            }
        }
    }

    private ensureLodgePhotoGallery(): void {
        if (this.lodgeFramesBuilt) return;
        const scene = this.node?.scene ?? null;
        if (scene === null) return;
        let lodge: Node | null = null;
        for (let i: number = 0; i < scene.roots.length; i++) {
            lodge = this.findNodeByName(scene.roots[i]!, 'SafariLodge');
            if (lodge !== null) break;
        }
        if (lodge === null) return;
        this.lodgeFramesBuilt = true;

        const galleryRoot = new Node('LodgePhotoGalleryLive');
        lodge.addChild(galleryRoot);

        // Mounted flush inside the 4 built-in TimberDark West Wall frames (x=-8.13, y=2.85, z=-2.4 + i*1.8)
        for (let i: number = 0; i < 4; i++) {
            const fz: number = -2.4 + i * 1.8;
            const fy: number = 2.85;
            const frameNode = new Node(`WallPhotoFrame_${i + 1}`);
            frameNode.transform.position.set(-8.08, fy, fz);
            galleryRoot.addChild(frameNode);

            // Sky / backdrop canvas
            const canvasNode = new Node('CanvasBackdrop');
            const canvasPrim = canvasNode.addComponent(new Primitive3D());
            canvasPrim.primitiveType = 'cube';
            canvasPrim.castShadows = false;
            canvasPrim.receiveShadows = false;
            canvasPrim.tint.set(0.76, 0.72, 0.62, 1.0); // Empty warm parchment
            canvasNode.transform.scale.set(0.025, 0.88, 1.16);
            frameNode.addChild(canvasNode);

            // Lower meadow / canyon horizon strip (visible once photo pinned)
            const groundNode = new Node('CanvasGround');
            const groundPrim = groundNode.addComponent(new Primitive3D());
            groundPrim.primitiveType = 'cube';
            groundPrim.castShadows = false;
            groundPrim.receiveShadows = false;
            groundPrim.tint.set(0.32, 0.56, 0.28, 1.0);
            groundNode.transform.position.set(0.015, -0.25, 0.0);
            groundNode.transform.scale.set(0.02, 0.34, 1.12);
            groundNode.visible = false;
            frameNode.addChild(groundNode);

            // Stylized species centerpiece plaque (visible once photo pinned)
            const subjNode = new Node('CanvasSubject');
            const subjPrim = subjNode.addComponent(new Primitive3D());
            subjPrim.primitiveType = 'cube';
            subjPrim.castShadows = false;
            subjPrim.receiveShadows = false;
            subjPrim.tint.set(0.95, 0.78, 0.28, 1.0);
            subjNode.transform.position.set(0.028, 0.02, 0.0);
            subjNode.transform.scale.set(0.024, 0.42, 0.56);
            subjNode.visible = false;
            frameNode.addChild(subjNode);

            // 3 Golden Star Pips mounted along bottom frame rail
            const starPrims: Primitive3D[] = [];
            const starNodes: Node[] = [];
            for (let s: number = 0; s < 3; s++) {
                const sn = new Node(`StarPip_${s + 1}`);
                const sp = sn.addComponent(new Primitive3D());
                sp.primitiveType = 'cube';
                sp.castShadows = false;
                sp.receiveShadows = false;
                sp.tint.set(0.99, 0.84, 0.20, 1.0);
                sn.transform.position.set(0.04, -0.52, -0.24 + s * 0.24);
                sn.transform.scale.set(0.04, 0.11, 0.11);
                sn.visible = false;
                frameNode.addChild(sn);
                starPrims.push(sp);
                starNodes.push(sn);
            }

            this.lodgeFrames.push(new LodgeFrameVisual(
                canvasPrim,
                groundPrim,
                subjPrim,
                starPrims,
                groundNode,
                subjNode,
                starNodes,
            ));
        }
    }

    private refreshLodgePhotoGallery(): void {
        this.ensureLodgePhotoGallery();
        const build = this.ranchBuild;
        if (build === null || this.lodgeFrames.length === 0) return;

        const pins = build.saveData.pinnedFramePhotos;
        const photos = build.saveData.photos;

        for (let i: number = 0; i < this.lodgeFrames.length; i++) {
            const vis = this.lodgeFrames[i]!;
            const photoId: number = i < pins.length ? pins[i]! : 0;
            let entry: SavedPhotoEntry | null = null;
            if (photoId > 0) {
                for (let j: number = 0; j < photos.length; j++) {
                    if (photos[j]!.id === photoId) {
                        entry = photos[j]!;
                        break;
                    }
                }
            }

            if (entry === null) {
                vis.canvasPrim.setTexture(null);
                vis.canvasPrim.tint.set(0.76, 0.72, 0.62, 1.0);
                vis.groundNode.visible = false;
                vis.subjectNode.visible = false;
                for (let s: number = 0; s < vis.starNodes.length; s++) {
                    vis.starNodes[s]!.visible = false;
                }
                continue;
            }

            // Display real GPU-captured photograph when available (CameraCaptureService + StorageService PNG)!
            const captured = this.photoCamera !== null ? this.photoCamera.getPhotoTexture(entry.id) : null;
            if (captured === null && this.photoCamera !== null) {
                this.photoCamera.ensurePhotoTextureLoaded(entry.id);
            }

            if (captured !== null) {
                vis.canvasPrim.setTexture(captured.texture);
                vis.canvasPrim.tint.set(1.0, 1.0, 1.0, 1.0);
                vis.groundNode.visible = false;
                vis.subjectNode.visible = false;
            } else {
                // Fallback palette for legacy pre-snapshot saves while PNG loads or if absent
                vis.canvasPrim.setTexture(null);
                if (entry.species === 'triceratops') {
                    vis.canvasPrim.tint.set(0.42, 0.72, 0.88, 1.0);
                    vis.groundPrim.tint.set(0.68, 0.40, 0.24, 1.0);
                    vis.subjectPrim.tint.set(0.28, 0.56, 0.34, 1.0);
                } else if (entry.species === 'velociraptor') {
                    vis.canvasPrim.tint.set(0.26, 0.42, 0.58, 1.0);
                    vis.groundPrim.tint.set(0.24, 0.36, 0.32, 1.0);
                    vis.subjectPrim.tint.set(0.18, 0.82, 0.76, 1.0);
                } else {
                    vis.canvasPrim.tint.set(0.46, 0.78, 0.94, 1.0);
                    vis.groundPrim.tint.set(0.36, 0.66, 0.30, 1.0);
                    vis.subjectPrim.tint.set(0.95, 0.76, 0.32, 1.0);
                }
                vis.groundNode.visible = true;
                vis.subjectNode.visible = true;
            }
            for (let s: number = 0; s < vis.starNodes.length; s++) {
                vis.starNodes[s]!.visible = s < entry.stars;
            }
        }
    }

    private applySavedRigConfig(): void {
        if (this.ranchBuild === null || this.rigNode === null) return;
        applyRigConfigToVehicle(this.rigNode, this.vehicle, this.flatbed, this.ranchBuild.saveData.rig);
        this.rigSyncedOnce = true;
    }

    private hydratePendingExpeditionRewards(): void {
        const build = this.ranchBuild;
        if (build === null || !build.isStorageLoaded || this.cargoHydratedFromSave) return;
        this.cargoHydratedFromSave = true;

        // 1. Load any legitimately extracted dinosaur carried back through the Outpost Portal (in-memory only — never stale disk cargo!)
        const pendingSpecies: string = GameFlowController.consumePendingReturnCargo();
        if (build.saveData.pendingCargoSpecies !== '') {
            build.saveData.pendingCargoSpecies = '';
            this.persistSave();
        }
        if (pendingSpecies !== '' && this.flatbed !== null && !this.flatbed.hasCargo) {
            this.flatbed.loadPendingSpecies(pendingSpecies);
            this.pushEvent(`Returned with captured ${dinoDisplayNameForSpecies(pendingSpecies)}! Drive into a pen & press [U] to release!`, 5.5);
        }

        // 2. Claim any expedition-return Sanctuary bonus earned by happy ranch dinos while you were away!
        if (build.saveData.pendingExpeditionBonus > 0) {
            const bonus: number = Math.round(build.saveData.pendingExpeditionBonus);
            build.saveData.credits += bonus;
            build.saveData.pendingExpeditionBonus = 0;
            this.persistSave();
            this.pushEvent(`Sanctuary Dinosaurs produced +${bonus} Cr while you were on expedition!`, 4.8);
        }
    }

    private awardPassiveYield(intervalSec: number): void {
        const build = this.ranchBuild;
        if (build === null || this.liveDinos.length === 0) return;
        let earned: number = 0.0;
        for (let i: number = 0; i < this.liveDinos.length; i++) {
            const d = this.liveDinos[i]!;
            if (d.record === null) continue;
            // Re-evaluate live happiness cleanly
            const rep = evaluateDinoHappiness(d.record.species, d.enclosure, build.saveData.holdingPadTier);
            d.happiness = rep.score;
            d.happinessHint = rep.missingHint;
            d.record.happiness = rep.score;
            earned += dinoCreditsPerMin(d.record.species) * (rep.score / 100.0) * (intervalSec / 60.0);
        }
        if (earned > 0.05) {
            build.saveData.credits += earned;
        }
    }

    private getActiveActorPos(): { x: number; z: number } | null {
        if (this.player !== null && this.player.isSeated && this.rigNode !== null) {
            const p = getWorldPos(this.rigNode);
            return { x: p.x, z: p.z };
        }
        if (this.player !== null && this.player.node !== null) {
            const p = getWorldPos(this.player.node);
            return { x: p.x, z: p.z };
        }
        if (this.rigNode !== null) {
            const p = getWorldPos(this.rigNode);
            return { x: p.x, z: p.z };
        }
        return null;
    }

    private persistSave(): void {
        const scene = this.node?.scene ?? null;
        const build = this.ranchBuild;
        if (scene === null || build === null) return;
        const storage = scene.services.find(StorageService);
        if (storage === null) return;
        const snapshot = cloneRanchSave(build.saveData);
        void saveRanchToStorage(storage, snapshot);
    }

    private pushEvent(msg: string, duration: number): void {
        this.lastSanctuaryEvent = msg;
        this.lastSanctuaryTimer = duration;
        this.player?.pushBanner(msg, duration);
    }
}
