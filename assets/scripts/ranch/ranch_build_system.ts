import { BehaviourComponent } from '@engine/component/behaviour_component';
import { BoxCollider3D } from '@engine/component/box_collider_3d';
import { Camera } from '@engine/component/camera';
import { HeightfieldCollider3D } from '@engine/component/heightfield_collider_3d';
import { InstancedMesh3D } from '@engine/component/instanced_mesh_3d';
import { Mesh3D } from '@engine/component/mesh_3d';
import { Primitive3D } from '@engine/component/primitive_3d';
import { InputSystem } from '@engine/input/input_system';
import { Matrix4 } from '@engine/math/Matrix4';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { Vector4 } from '@engine/math/Vector4';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import { Node } from '@engine/node/node';
import { StorageService } from '@engine/storage/storage_service';
import { GameAudioManager } from '../audio/game_audio_manager';
import { getWorldPos } from '../dino_snapshot';
import { ensureGameInputActions } from '../input/game_input_actions';
import { PlayerController } from '../player/player_controller';
import { WorldVfxManager } from '../vfx/world_vfx_manager';
import { RanchTerrainPhysics } from '../world/ranch_terrain_physics';
import { WorldNavigationManager } from '../world/world_navigation_manager';
import { EnclosureInfo, EnclosureSolver } from './enclosure_solver';
import {
    BuildItemDef,
    BuildToolDef,
    RANCH_BUILD_CATEGORIES,
    RANCH_BUILD_TOOLS,
    RanchSaveData,
    SavedFencePost,
    SavedFenceSegment,
    SavedRanchProp,
    fenceGateAssetForTier,
    fenceHeightForTier,
    fencePostAssetForTier,
    fenceRailAssetForTier,
    fenceWallAssetForTier,
    findBuildItem,
    getItemsInCategory,
    getToolVariantItems,
    wingLabel,
} from './ranch_build_types';
import {
    cloneRanchSave,
    createDefaultRanchSave,
    decodeRanchSaveJson,
    encodeRanchSaveJson,
    loadRanchSaveFromStorage,
    saveRanchToStorage,
} from './ranch_save_service';

const AXIS_Y: Vector3 = new Vector3(0.0, 1.0, 0.0);
const AXIS_Z: Vector3 = new Vector3(0.0, 0.0, 1.0);
const UP_VEC: Vector3 = new Vector3(0.0, 1.0, 0.0);

// SafariLodge world footprint constants (matches bake-ranch-world.mjs!)
const LODGE_X: number = -26.0;
const LODGE_Z: number = -328.0;
const LODGE_YAW: number = 0.12;
const LODGE_FLOOR_Y: number = 7.90;

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : (v > hi ? hi : v);
}

function distSqXZ(ax: number, az: number, bx: number, bz: number): number {
    const dx: number = ax - bx;
    const dz: number = az - bz;
    return dx * dx + dz * dz;
}

class InstancedPieceRecord {
    public readonly x: number;
    public readonly y: number;
    public readonly z: number;
    public readonly qx: number;
    public readonly qy: number;
    public readonly qz: number;
    public readonly qw: number;
    public readonly sx: number;
    public readonly sy: number;
    public readonly sz: number;

    public constructor(
        x: number,
        y: number,
        z: number,
        qx: number,
        qy: number,
        qz: number,
        qw: number,
        sx: number,
        sy: number,
        sz: number,
    ) {
        this.x = x;
        this.y = y;
        this.z = z;
        this.qx = qx;
        this.qy = qy;
        this.qz = qz;
        this.qw = qw;
        this.sx = sx;
        this.sy = sy;
        this.sz = sz;
    }
}

/**
 * Dino Frontier — Phase 3C Modular Ranch Build System
 *
 * - Press [B] on foot to open/close the Build Tablet.
 * - Press [Tab] in Build Mode to toggle between Walk-Around Build Cam & Elevated Free-Pan Drone Overview Cam!
 * - Hybrid Modular Pen Building: click-to-place post-to-post free-angle fences (auto-snapping to existing
 *   posts and auto-subdividing into 4m walls or 10m drivable gates!) + placeable Habitat Kits + Lodge Interior Decor!
 * - Real-time deterministic `EnclosureSolver` + `StorageService` JSON auto-save (`ranch_save_v1.json`) + Undo stack (`Z`).
 */
@serializable()
export class RanchBuildSystem extends BehaviourComponent {
    @property({ group: 'Tuning', min: 1.0, max: 6.0, step: 0.25, tooltip: 'Grid snap increment (meters) when Grid Snap [G] is active.' })
    public gridSnapMeters: number = 2.0;

    @property({ group: 'Tuning', min: 1.0, max: 6.0, step: 0.2, tooltip: 'Snap radius (meters) to merge with an existing fence post.' })
    public postSnapRadius: number = 3.6;

    @property({ group: 'Tuning', min: 4.0, max: 18.0, step: 0.5, tooltip: 'Aim projection distance ahead of player in Walk-Around Build Mode.' })
    public walkAimDistance: number = 6.5;

    @property({ group: 'Drone Cam', min: 15.0, max: 90.0, step: 2.0, tooltip: 'Horizontal pan speed (m/s) in Drone Overview Cam.' })
    public dronePanSpeed: number = 42.0;

    @property({ group: 'Drone Cam', min: 12.0, max: 95.0, step: 2.0, tooltip: 'Initial height above terrain (m) in Drone Overview Cam.' })
    public droneDefaultHeight: number = 34.0;

    @skipSerialize() public isBuildMode: boolean = false;
    @skipSerialize() public isDroneMode: boolean = false;
    @skipSerialize() public isDemolishMode: boolean = false;
    @skipSerialize() public activeToolIndex: number = 0;
    @skipSerialize() public toolVariantIndices: number[] = [0, 0, 0, 0, 0, 0, 0];
    @skipSerialize() public activeWheel: 'none' | 'tools' | 'variants' = 'none';
    @skipSerialize() public wheelHighlightIndex: number = 0;
    @skipSerialize() public wheelInitialIndex: number = 0;
    @skipSerialize() public wheelInDeadzone: boolean = true;
    @skipSerialize() public wheelCursorX: number = 0.0;
    @skipSerialize() public wheelCursorY: number = 0.0;
    @skipSerialize() public wheelSensitivity: number = 0.55;
    @skipSerialize() private lastSnapTag: string = '';
    @skipSerialize() private lastPlaceToolIndex: number = 0;
    @skipSerialize() private suppressClickFrames: number = 0;
    @skipSerialize() public snapEnabled: boolean = true;
    @skipSerialize() public activeCategoryIndex: number = 0;
    @skipSerialize() public activeItemIndex: number = 0;
    @skipSerialize() public aimX: number = -54.0;
    @skipSerialize() public aimY: number = 7.5;
    @skipSerialize() public aimZ: number = -274.0;
    @skipSerialize() public aimIndoor: boolean = false;
    @skipSerialize() public aimYaw: number = 0.0;
    @skipSerialize() public canPlaceCurrent: boolean = true;
    @skipSerialize() public placementHint: string = '';
    @skipSerialize() public pendingStartPostId: number = -1;
    @skipSerialize() public demolishTargetKind: string = ''; // 'prop' | 'segment' | 'post' | ''
    @skipSerialize() public demolishTargetIndex: number = -1;
    @skipSerialize() public demolishTargetLabel: string = '';
    @skipSerialize() public demolishTargetRefund: number = 0;
    @skipSerialize() public demolishTargetX: number = 0.0;
    @skipSerialize() public demolishTargetY: number = 7.5;
    @skipSerialize() public demolishTargetZ: number = 0.0;
    @skipSerialize() public enclosures: EnclosureInfo[] = [];
    @skipSerialize() public hoveredEnclosure: EnclosureInfo | null = null;
    @skipSerialize() public lastActionMessage: string = '';
    @skipSerialize() public lastActionTimer: number = 0.0;
    @skipSerialize() public saveStateLabel: string = 'Ready';

    @skipSerialize() public saveData: RanchSaveData = new RanchSaveData();

    @skipSerialize() private terrain: RanchTerrainPhysics | null = null;
    @skipSerialize() private player: PlayerController | null = null;
    @skipSerialize() private mainCameraNode: Node | null = null;
    @skipSerialize() private builtRoot: Node | null = null;
    @skipSerialize() private instancedRoot: Node | null = null;
    @skipSerialize() private readonly instPoolAssets: string[] = [];
    @skipSerialize() private readonly instPoolMeshes: InstancedMesh3D[] = [];
    @skipSerialize() private readonly batchAssets: string[] = [];
    @skipSerialize() private readonly batchBuckets: InstancedPieceRecord[][] = [];
    @skipSerialize() private previewRoot: Node | null = null;
    @skipSerialize() private ghostNode: Node | null = null;
    @skipSerialize() private ghostAssetPath: string = '';
    @skipSerialize() private fencePreviewNode: Node | null = null;
    @skipSerialize() private fencePreviewAssetPath: string = '';
    @skipSerialize() private demolishMarkerNode: Node | null = null;
    @skipSerialize() private demolishMarkerPrim: Primitive3D | null = null;
    @skipSerialize() private demolishRingNode: Node | null = null;
    @skipSerialize() private demolishRingPrim: Primitive3D | null = null;
    @skipSerialize() private buildRingNode: Node | null = null;
    @skipSerialize() private buildRingPrim: Primitive3D | null = null;
    @skipSerialize() private demolishPulse: number = 0.0;
    @skipSerialize() private walkAimYaw: number = 0.0;
    @skipSerialize() private walkAimYawInit: boolean = false;

    @skipSerialize() private readonly undoStack: RanchSaveData[] = [];
    @skipSerialize() private readonly navObstacleKeys: string[] = [];
    @skipSerialize() private navCarvedOnce: boolean = false;
    @skipSerialize() private droneTargetX: number = -46.0;
    @skipSerialize() private droneTargetZ: number = -280.0;
    @skipSerialize() private droneHeight: number = 34.0;
    @skipSerialize() private droneYaw: number = 0.0;
    @skipSerialize() private storageLoaded: boolean = false;
    @skipSerialize() public rebuildVersion: number = 0;
    @skipSerialize() private snappedToBinaryHf: boolean = false;
    @skipSerialize() private initialized: boolean = false;

    @skipSerialize() private readonly scratchCamPos: Vector3 = new Vector3();
    @skipSerialize() private readonly scratchLookTarget: Vector3 = new Vector3();
    @skipSerialize() private readonly scratchFwd: Vector3 = new Vector3();
    @skipSerialize() private readonly scratchPos: Vector3 = new Vector3();
    @skipSerialize() private readonly scratchScale: Vector3 = new Vector3(1.0, 1.0, 1.0);
    @skipSerialize() private readonly scratchMat: Matrix4 = new Matrix4();
    @skipSerialize() private readonly scratchQuat: Quaternion = new Quaternion();
    @skipSerialize() private readonly scratchTiltQuat: Quaternion = new Quaternion();

    public get activeTool(): BuildToolDef {
        const idx: number = clamp(this.activeToolIndex, 0, RANCH_BUILD_TOOLS.length - 1);
        return RANCH_BUILD_TOOLS[idx]!;
    }

    public get activeCategory(): string {
        return RANCH_BUILD_CATEGORIES[this.activeCategoryIndex] ?? 'fences';
    }

    public get selectedItem(): BuildItemDef {
        const tool = this.activeTool;
        if (!tool.isDemolish && tool.itemIds.length > 0) {
            const vIdx: number = clamp(this.toolVariantIndices[this.activeToolIndex] ?? 0, 0, tool.itemIds.length - 1);
            const found = findBuildItem(tool.itemIds[vIdx]!);
            if (found !== null) return found;
        }
        const fallbackTool = RANCH_BUILD_TOOLS[this.lastPlaceToolIndex] ?? RANCH_BUILD_TOOLS[0]!;
        if (fallbackTool.itemIds.length > 0) {
            const vIdx: number = clamp(this.toolVariantIndices[this.lastPlaceToolIndex] ?? 0, 0, fallbackTool.itemIds.length - 1);
            const found = findBuildItem(fallbackTool.itemIds[vIdx]!);
            if (found !== null) return found;
        }
        const items = getItemsInCategory(this.activeCategory);
        const idx: number = clamp(this.activeItemIndex, 0, Math.max(0, items.length - 1));
        return items[idx]!;
    }

    public getWheelLabels(): string[] {
        const out: string[] = [];
        if (this.activeWheel === 'tools') {
            for (let i: number = 0; i < RANCH_BUILD_TOOLS.length; i++) {
                const t = RANCH_BUILD_TOOLS[i]!;
                out.push(t.label);
            }
        } else if (this.activeWheel === 'variants') {
            const variants = getToolVariantItems(this.activeTool);
            for (let i: number = 0; i < variants.length; i++) {
                const it = variants[i]!;
                out.push(`${it.label} (${it.cost} Cr)`);
            }
        }
        return out;
    }

    public selectBuildTool(toolIndex: number): void {
        const idx: number = clamp(toolIndex, 0, RANCH_BUILD_TOOLS.length - 1);
        const tool = RANCH_BUILD_TOOLS[idx]!;
        this.activeToolIndex = idx;
        this.pendingStartPostId = -1;
        if (tool.isDemolish) {
            this.setDemolishMode(true);
            return;
        }
        this.lastPlaceToolIndex = idx;
        this.isDemolishMode = false;
        this.clearDemolishTarget();
        if (this.demolishMarkerNode !== null) this.demolishMarkerNode.visible = false;
        if (this.demolishRingNode !== null) this.demolishRingNode.visible = false;
        const item = this.selectedItem;
        this.pushAction(`Tool: ${tool.label} — ${item.label} (${item.cost} Cr)`, 2.0);
    }

    public selectToolVariant(variantIndex: number): void {
        const tool = this.activeTool;
        if (tool.isDemolish || tool.itemIds.length === 0) return;
        const vIdx: number = clamp(variantIndex, 0, tool.itemIds.length - 1);
        this.toolVariantIndices[this.activeToolIndex] = vIdx;
        this.isDemolishMode = false;
        this.pendingStartPostId = -1;
        const item = this.selectedItem;
        this.pushAction(`Variant: ${item.label} (${item.cost} Cr)`, 2.0);
    }

    public get credits(): number {
        return this.saveData.credits;
    }

    public override start(): void {
        if (this.initialized) return;
        this.initialized = true;
        this.resolveSceneRefs();

        const owner = this.node;
        const scene = owner?.scene ?? null;
        if (owner === null || scene === null) return;

        // Hide static Editor-preview StarterPaddock_01 so Play Mode owns the 100% live editable version (zero overlap!)
        for (let i: number = 0; i < scene.roots.length; i++) {
            const rootNode = scene.roots[i]!;
            if (rootNode.name === 'StarterPaddock_01') {
                rootNode.active = false;
                rootNode.visible = false;
                break;
            }
        }

        // Create dedicated runtime root nodes for editable ranch colliders, GPU-instanced meshes & ghost preview
        const built = new Node('RanchBuiltRoot');
        built.transform.renderSpace = 'world';
        owner.addChild(built);
        this.builtRoot = built;

        const instRoot = new Node('RanchBuiltInstancedRoot');
        instRoot.transform.renderSpace = 'world';
        owner.addChild(instRoot);
        this.instancedRoot = instRoot;

        const prev = new Node('RanchGhostPreviewRoot');
        prev.transform.renderSpace = 'world';
        prev.visible = false;
        owner.addChild(prev);
        this.previewRoot = prev;

        // Hydrate starter Homestead paddock immediately on frame 0 so there is zero pop-in
        this.saveData = createDefaultRanchSave(this.terrain);
        this.rebuildVisualsAndSolve();

        // Asynchronously hydrate persisted `ranch_save_v1.json` from Gate's StorageService!
        const storage = scene.services.find(StorageService);
        if (storage !== null) {
            void this.hydrateFromStorage(storage);
        }

        // Re-snap all placed fence posts/panels once the exact 289x289 binary heightfield finishes loading!
        const hf = RanchTerrainPhysics.activeHeightfield;
        if (hf !== null && hf.dataAsset.length > 0) {
            void this.resnapWhenHeightfieldReady(hf);
        }
    }

    private async resnapWhenHeightfieldReady(hf: HeightfieldCollider3D): Promise<void> {
        try {
            await hf.dataReady();
            if (this.node === null || this.node.destroyed) return;
            this.rebuildVisualsAndSolve();
        } catch {
            // Fallback heights already hydrated
        }
    }

    private async hydrateFromStorage(storage: StorageService): Promise<void> {
        const loaded = await loadRanchSaveFromStorage(storage, this.terrain);
        if (this.node === null || this.node.destroyed) return;
        this.storageLoaded = true;
        this.saveData = loaded;
        this.rebuildVisualsAndSolve();
        this.saveStateLabel = 'Loaded';
    }

    private triggerAsyncSave(): void {
        const scene = this.node?.scene ?? null;
        if (scene === null) return;
        const storage = scene.services.find(StorageService);
        if (storage === null) return;
        this.saveStateLabel = 'Saving...';
        const snapshot = cloneRanchSave(this.saveData);
        void saveRanchToStorage(storage, snapshot).then((ok: boolean) => {
            if (this.node !== null && !this.node.destroyed) {
                this.saveStateLabel = ok ? 'Saved' : 'Local Only';
            }
        });
    }

    private resolveSceneRefs(): void {
        const scene = this.node?.scene ?? null;
        if (scene === null) return;
        if (this.terrain === null) {
            for (let i: number = 0; i < scene.roots.length; i++) {
                const found = this.findTerrain(scene.roots[i]!);
                if (found !== null) { this.terrain = found; break; }
            }
        }
        if (this.player === null) {
            for (let i: number = 0; i < scene.roots.length; i++) {
                const found = this.findPlayer(scene.roots[i]!);
                if (found !== null) { this.player = found; break; }
            }
        }
        if (this.mainCameraNode === null) {
            for (let i: number = 0; i < scene.roots.length; i++) {
                const found = this.findMainCamera(scene.roots[i]!);
                if (found !== null) { this.mainCameraNode = found.node; break; }
            }
        }
    }

    private findTerrain(root: Node): RanchTerrainPhysics | null {
        const direct = root.getComponent(RanchTerrainPhysics);
        if (direct !== null) return direct;
        for (let i: number = 0; i < root.children.length; i++) {
            const sub = this.findTerrain(root.children[i]!);
            if (sub !== null) return sub;
        }
        return null;
    }

    private findPlayer(root: Node): PlayerController | null {
        const direct = root.getComponent(PlayerController);
        if (direct !== null) return direct;
        for (let i: number = 0; i < root.children.length; i++) {
            const sub = this.findPlayer(root.children[i]!);
            if (sub !== null) return sub;
        }
        return null;
    }

    private findMainCamera(root: Node): Camera | null {
        const direct = root.getComponent(Camera);
        if (direct !== null && direct.isMain) return direct;
        for (let i: number = 0; i < root.children.length; i++) {
            const sub = this.findMainCamera(root.children[i]!);
            if (sub !== null) return sub;
        }
        return null;
    }

    public override update(dt: number): void {
        this.resolveSceneRefs();
        // Guarantee one exact re-snap the very first frame the 289x289 binary heightfield finishes loading!
        if (!this.snappedToBinaryHf && RanchTerrainPhysics.isBinaryHeightfieldReady()) {
            this.snappedToBinaryHf = true;
            this.rebuildVisualsAndSolve();
        } else if (!this.navCarvedOnce && WorldNavigationManager.isReady()) {
            this.rebuildVisualsAndSolve();
        }
        if (this.lastActionTimer > 0.0) {
            this.lastActionTimer = Math.max(0.0, this.lastActionTimer - dt);
        }

        const input = ensureGameInputActions(this.node?.scene?.services ?? null);
        if (input === null || input.isCapturingRebind) return;

        // Toggle Build Mode with named action [buildMode] (default B; requires being on foot and no UI modal open!)
        if (input.isActionPressed('buildMode') && !(this.player !== null && this.player.uiOverlayOpen)) {
            if (this.player !== null && this.player.isSeated) {
                this.pushAction('Dismount Safari Rig [E] first to open Build Tablet [B]!', 3.2);
                this.player.pushBanner('Dismount Safari Rig [E] to open Build Tablet [B]!', 3.2);
            } else {
                this.setBuildMode(!this.isBuildMode);
            }
        }

        // Update hovered/standing enclosure even outside Build Mode so HUD can show Pen Info!
        if (!this.isBuildMode) {
            if (this.player !== null && this.player.node !== null) {
                const pwp = getWorldPos(this.player.node);
                this.hoveredEnclosure = EnclosureSolver.findEnclosureAt(this.enclosures, pwp.x, pwp.z);
            }
            return;
        }

        // Exit active wheel first on Escape, or close Build Mode / if player boards Safari Rig
        if (this.player !== null && this.player.isSeated) {
            this.setBuildMode(false);
            return;
        }
        if (input.isKeyPressed('Escape')) {
            if (this.activeWheel !== 'none') {
                this.closeWheel();
                return;
            }
            this.setBuildMode(false);
            return;
        }

        if (this.suppressClickFrames > 0) this.suppressClickFrames--;

        // === DUAL ROTARY WHEELS: Hold [Q] = Tools Wheel, Hold [R] = Variants Wheel ===
        const qDown: boolean = !this.isDroneMode && input.isKeyDown('KeyQ');
        const rDown: boolean = !this.isDroneMode && input.isKeyDown('KeyR');
        if (input.isKeyPressed('KeyQ') && !this.isDroneMode) {
            this.openWheel('tools', this.activeToolIndex);
        } else if (input.isKeyPressed('KeyR') && !this.isDroneMode) {
            if (this.activeTool.isDemolish) {
                this.pushAction('Demolish Tool has no variants — hold [Q] to pick a build tool!', 2.0);
            } else {
                this.openWheel('variants', this.toolVariantIndices[this.activeToolIndex] ?? 0);
            }
        }

        if (this.activeWheel !== 'none') {
            const count: number = this.activeWheel === 'tools'
                ? RANCH_BUILD_TOOLS.length
                : this.activeTool.itemIds.length;
            if (count <= 0) {
                this.closeWheel();
            } else {
                const delta = input.getPointerDelta();
                if (delta !== null && (Math.abs(delta.x) > 0.01 || Math.abs(delta.y) > 0.01)) {
                    this.wheelCursorX += delta.x * this.wheelSensitivity;
                    this.wheelCursorY += delta.y * this.wheelSensitivity;
                    const mag: number = Math.sqrt(this.wheelCursorX * this.wheelCursorX + this.wheelCursorY * this.wheelCursorY);
                    if (mag > 135.0) {
                        this.wheelCursorX = (this.wheelCursorX / mag) * 135.0;
                        this.wheelCursorY = (this.wheelCursorY / mag) * 135.0;
                    }
                    // Center deadzone (radius 42): keep current selection unchanged when cursor is inside center!
                    if (mag < 42.0) {
                        this.wheelInDeadzone = true;
                        this.wheelHighlightIndex = this.wheelInitialIndex;
                    } else {
                        this.wheelInDeadzone = false;
                        // 0 at 12 o'clock (+Y in Gate Y-up pointer delta), sweeping clockwise!
                        let ang: number = Math.atan2(this.wheelCursorX, this.wheelCursorY);
                        if (ang < 0.0) ang += Math.PI * 2.0;
                        const slice: number = (Math.PI * 2.0) / count;
                        this.wheelHighlightIndex = Math.floor(((ang + slice * 0.5) % (Math.PI * 2.0)) / slice) % count;
                    }
                }
                const wheelScroll = input.getMouseWheelDelta();
                if (Math.abs(wheelScroll.y) > 0.01) {
                    const step: number = wheelScroll.y > 0.0 ? 1 : -1;
                    this.wheelHighlightIndex = (this.wheelHighlightIndex + step + count) % count;
                    this.wheelInDeadzone = false;
                }
                if (input.isKeyPressed('ArrowRight') || input.isKeyPressed('KeyD')) {
                    this.wheelHighlightIndex = (this.wheelHighlightIndex + 1) % count;
                    this.wheelInDeadzone = false;
                } else if (input.isKeyPressed('ArrowLeft') || input.isKeyPressed('KeyA')) {
                    this.wheelHighlightIndex = (this.wheelHighlightIndex - 1 + count) % count;
                    this.wheelInDeadzone = false;
                }
                for (let slot: number = 0; slot < 7 && slot < count; slot++) {
                    if (input.isKeyPressed(`Digit${slot + 1}`)) {
                        this.wheelHighlightIndex = slot;
                        this.commitWheelSelection();
                        return;
                    }
                }
                if (input.isMouseButtonPressed(2)) {
                    this.closeWheel();
                    return;
                }
                const releasedKey: boolean = (this.activeWheel === 'tools' && !qDown)
                    || (this.activeWheel === 'variants' && !rDown);
                if (releasedKey || input.isMouseButtonPressed(0) || input.isKeyPressed('Enter')) {
                    this.commitWheelSelection();
                    return;
                }
            }
            if (this.isDroneMode) this.stepDroneCamera(dt, input);
            else this.updateWalkAroundAim(dt);
            return;
        }

        // Toggle Drone Overview Cam <-> Walk-Around Build Cam with [V] (frees [Tab] for Stats Popover!)
        if (input.isKeyPressed('KeyV')) {
            this.setDroneMode(!this.isDroneMode);
        }

        // Quick toggle Demolish Mode [X] / [Delete]
        if (input.isKeyPressed('KeyX') || input.isKeyPressed('Delete') || input.isKeyPressed('Backspace')) {
            if (this.isDemolishMode) {
                this.selectBuildTool(this.lastPlaceToolIndex);
            } else {
                this.selectBuildTool(RANCH_BUILD_TOOLS.length - 1);
            }
        }

        // Quick variant hotkeys [1..5] for the active tool (plus '[' / ']' cycle)
        const activeVariants = getToolVariantItems(this.activeTool);
        for (let slot: number = 0; slot < 7 && slot < activeVariants.length; slot++) {
            if (input.isKeyPressed(`Digit${slot + 1}`)) {
                this.selectToolVariant(slot);
            }
        }
        if (input.isKeyPressed('BracketLeft') && activeVariants.length > 0) {
            const cur: number = this.toolVariantIndices[this.activeToolIndex] ?? 0;
            this.selectToolVariant((cur - 1 + activeVariants.length) % activeVariants.length);
        } else if (input.isKeyPressed('BracketRight') && activeVariants.length > 0) {
            const cur: number = this.toolVariantIndices[this.activeToolIndex] ?? 0;
            this.selectToolVariant((cur + 1) % activeVariants.length);
        }

        // Toggle Grid & Angle Snap [G]
        if (input.isKeyPressed('KeyG')) {
            this.snapEnabled = !this.snapEnabled;
            this.pushAction(this.snapEnabled ? 'Grid & Angle Snap: ON' : 'Free-Angle Placement: ON', 2.0);
        }

        // Rotate prop via Mouse Scroll Wheel or [F]!
        const scroll = input.getMouseWheelDelta();
        if (Math.abs(scroll.y) > 0.01) {
            const stepRad: number = this.snapEnabled ? (Math.PI * 0.25) : (Math.PI / 12.0);
            this.aimYaw += (scroll.y < 0.0 ? stepRad : -stepRad);
            while (this.aimYaw > Math.PI * 2.0) this.aimYaw -= Math.PI * 2.0;
            while (this.aimYaw < 0.0) this.aimYaw += Math.PI * 2.0;
        } else if (input.isKeyPressed('KeyF')) {
            const stepRad: number = this.snapEnabled ? (Math.PI * 0.25) : (Math.PI / 12.0);
            this.aimYaw += stepRad;
            if (this.aimYaw > Math.PI * 2.0) this.aimYaw -= Math.PI * 2.0;
        }

        // Undo last edit [Z]
        if (input.isKeyPressed('KeyZ')) {
            this.undoLastAction();
        }

        // Step either Drone Overview Camera or Walk-Around Aim Target
        if (this.isDroneMode) {
            this.stepDroneCamera(dt, input);
        } else {
            this.updateWalkAroundAim(dt);
        }

        this.demolishPulse += dt * 5.0;
        const canClick: boolean = this.suppressClickFrames <= 0;

        if (this.isDemolishMode) {
            // DEMOLISH MODE: strictly target & delete — NEVER places anything!
            const sample = this.samplePlacementY(this.aimX, this.aimZ);
            this.aimY = sample.y;
            this.aimIndoor = sample.indoor;
            this.scanDemolishTarget();
            this.updateDemolishPreview();
            this.hoveredEnclosure = EnclosureSolver.findEnclosureAt(this.enclosures, this.aimX, this.aimZ);

            if (canClick && (input.isMouseButtonPressed(0) || input.isKeyPressed('Enter'))) {
                this.executeDemolishTarget();
            }
            if (input.isMouseButtonPressed(2)) {
                this.selectBuildTool(this.lastPlaceToolIndex);
            }
        } else {
            // PLACE MODE: evaluate placement target & show live 3D Ghost Preview
            this.clearDemolishTarget();
            this.evaluatePlacementTarget();
            this.updateGhostPreview();
            this.hoveredEnclosure = EnclosureSolver.findEnclosureAt(this.enclosures, this.aimX, this.aimZ);

            if (canClick && (input.isMouseButtonPressed(0) || input.isKeyPressed('Enter'))) {
                this.tryPlaceAtAim();
            }
            if (input.isMouseButtonPressed(2)) {
                if (this.pendingStartPostId >= 0) {
                    this.pendingStartPostId = -1;
                    this.pushAction('Cancelled active fence chain.', 1.8);
                } else {
                    this.pushAction('Tip: Hold [Q] Tools Wheel | Hold [R] Variants Wheel | [X] Demolish', 2.4);
                }
            }
        }
    }

    private openWheel(kind: 'tools' | 'variants', initialIdx: number): void {
        this.activeWheel = kind;
        this.wheelInitialIndex = initialIdx;
        this.wheelHighlightIndex = initialIdx;
        this.wheelInDeadzone = true;
        this.wheelCursorX = 0.0;
        this.wheelCursorY = 0.0;
        if (this.player !== null) this.player.buildWheelOpen = true;
    }

    private closeWheel(): void {
        this.activeWheel = 'none';
        this.wheelInDeadzone = true;
        this.suppressClickFrames = 2;
        if (this.player !== null) this.player.buildWheelOpen = false;
    }

    private commitWheelSelection(): void {
        const wheel = this.activeWheel;
        const pick: number = this.wheelInDeadzone ? this.wheelInitialIndex : this.wheelHighlightIndex;
        const unchanged: boolean = this.wheelInDeadzone || pick === this.wheelInitialIndex;
        this.closeWheel();
        if (unchanged) return;
        if (wheel === 'tools') {
            this.selectBuildTool(pick);
        } else if (wheel === 'variants') {
            this.selectToolVariant(pick);
        }
    }

    public setBuildMode(active: boolean): void {
        this.isBuildMode = active;
        this.activeWheel = 'none';
        this.pendingStartPostId = -1;
        if (!active) {
            this.isDemolishMode = false;
            this.setDroneMode(false);
            this.clearDemolishTarget();
        }
        if (this.player !== null) {
            this.player.buildModeActive = active;
            this.player.buildWheelOpen = false;
            if (!active) this.player.droneCameraActive = false;
        }
        if (this.previewRoot !== null) {
            this.previewRoot.visible = active;
        }
        if (active) {
            if (this.activeTool.isDemolish) {
                this.activeToolIndex = this.lastPlaceToolIndex;
            }
            this.isDemolishMode = false;
            this.walkAimYawInit = false;
            this.updateWalkAroundAim(0.016);
            this.pushAction('Build Mode — Hold [Q] Tools Wheel | Hold [R] Variants Wheel | [Scroll] Rotate | [LMB] Place', 4.5);
        } else {
            this.pushAction('Build Mode closed.', 1.8);
        }
    }

    public setDemolishMode(active: boolean): void {
        if (!this.isBuildMode && active) return;
        this.isDemolishMode = active;
        this.pendingStartPostId = -1;
        if (active) {
            this.pushAction('DEMOLISH MODE — Aim at any fence, post, or prop & click [LMB/Enter] to delete! ([X/RMB] Exit)', 4.0);
        } else {
            this.clearDemolishTarget();
            if (this.demolishMarkerNode !== null) this.demolishMarkerNode.visible = false;
            if (this.demolishRingNode !== null) this.demolishRingNode.visible = false;
            this.pushAction(`Returned to Build Mode — ${this.selectedItem.label}`, 2.0);
        }
    }

    public setDroneMode(active: boolean): void {
        if (!this.isBuildMode && active) return;
        this.isDroneMode = active;
        if (this.player !== null) {
            this.player.droneCameraActive = active;
        }
        if (active && this.player !== null && this.player.node !== null) {
            const pwp = getWorldPos(this.player.node);
            this.droneTargetX = pwp.x;
            this.droneTargetZ = pwp.z + 10.0;
            this.droneHeight = this.droneDefaultHeight;
            this.droneYaw = this.player.intent.lookYaw;
            this.pushAction('Drone Overview Cam — WASD Pan | Q/E Rotate | Shift/C Altitude | [V] Return', 3.5);
        } else if (this.isBuildMode) {
            this.pushAction('Walk-Around Build Cam — Walk right into the Lodge to place interior decor!', 2.6);
        }
    }

    private stepDroneCamera(dt: number, input: InputSystem): void {
        const panFwd: number = (input.isKeyDown('KeyW') || input.isKeyDown('ArrowUp') ? 1.0 : 0.0)
            - (input.isKeyDown('KeyS') || input.isKeyDown('ArrowDown') ? 1.0 : 0.0);
        const panRight: number = (input.isKeyDown('KeyD') || input.isKeyDown('ArrowRight') ? 1.0 : 0.0)
            - (input.isKeyDown('KeyA') || input.isKeyDown('ArrowLeft') ? 1.0 : 0.0);
        const yawTurn: number = (input.isKeyDown('KeyE') ? 1.0 : 0.0) - (input.isKeyDown('KeyQ') ? 1.0 : 0.0);
        const altDelta: number = (input.isKeyDown('ShiftLeft') || input.isKeyDown('PageUp') ? 1.0 : 0.0)
            - (input.isKeyDown('KeyC') || input.isKeyDown('PageDown') ? 1.0 : 0.0);

        this.droneYaw += yawTurn * 1.45 * dt;
        this.droneHeight = clamp(this.droneHeight + altDelta * 26.0 * dt, 12.0, 95.0);

        const sinY: number = Math.sin(this.droneYaw);
        const cosY: number = Math.cos(this.droneYaw);
        const speed: number = this.dronePanSpeed * (0.65 + this.droneHeight * 0.018);

        this.droneTargetX = clamp(this.droneTargetX + (sinY * panFwd + cosY * panRight) * speed * dt, -720.0, 720.0);
        this.droneTargetZ = clamp(this.droneTargetZ + (cosY * panFwd - sinY * panRight) * speed * dt, -720.0, 720.0);

        this.aimX = this.droneTargetX;
        this.aimZ = this.droneTargetZ;

        // Position MainCamera at elevated isometric-style drone vantage looking straight at (aimX, groundY, aimZ)
        const cam = this.mainCameraNode;
        if (cam !== null) {
            const groundY: number = this.samplePlacementY(this.droneTargetX, this.droneTargetZ).y;
            const backDist: number = this.droneHeight * 0.62;
            const cx: number = this.droneTargetX - sinY * backDist;
            const cy: number = groundY + this.droneHeight;
            const cz: number = this.droneTargetZ - cosY * backDist;

            this.scratchCamPos.set(cx, cy, cz);
            this.scratchLookTarget.set(this.droneTargetX, groundY + 0.6, this.droneTargetZ);
            this.buildLookAtRotation(this.scratchCamPos, this.scratchLookTarget, this.scratchQuat);

            cam.transform.position.set(cx, cy, cz);
            cam.transform.rotation.copy(this.scratchQuat);
        }
    }

    private buildLookAtRotation(eye: Vector3, target: Vector3, out: Quaternion): void {
        let fx: number = target.x - eye.x;
        let fy: number = target.y - eye.y;
        let fz: number = target.z - eye.z;
        const fLen: number = Math.sqrt(fx * fx + fy * fy + fz * fz);
        if (fLen <= 1e-5) { out.identity(); return; }
        const invF: number = 1.0 / fLen;
        fx *= invF; fy *= invF; fz *= invF;

        let rx: number = fz;
        let rz: number = -fx;
        const rLen: number = Math.sqrt(rx * rx + rz * rz);
        if (rLen <= 1e-5) { rx = 1.0; rz = 0.0; }
        else { const invR: number = 1.0 / rLen; rx *= invR; rz *= invR; }

        const ux: number = fy * rz;
        const uy: number = fz * rx - fx * rz;
        const uz: number = -fy * rx;

        this.scratchMat.set(
            rx, ux, fx, 0.0,
            0.0, uy, fy, 0.0,
            rz, uz, fz, 0.0,
            0.0, 0.0, 0.0, 1.0,
        );
        this.scratchMat.decompose(this.scratchPos, out, this.scratchScale);
        out.normalize();
    }

    private updateWalkAroundAim(_dt: number): void {
        const item = this.selectedItem;
        const maxRange: number = item.category === 'decor' ? 12.0 : 24.0;
        const minRange: number = 3.2;

        // Compute un-lagged camera-center ray directly from player's live world position + raw (camYaw, camPitch)
        // so starting/stopping a sprint NEVER tilts the ray with 3rd-person spring lag or slides the ghost preview!
        if (this.player !== null && this.player.node !== null) {
            const pwp = getWorldPos(this.player.node, this.scratchPos);
            const yaw: number = this.player.cameraYaw;
            const pitch: number = this.player.cameraPitch;
            const followDist: number = this.player.followDistance;
            const followH: number = this.player.followHeight;
            const lookH: number = this.player.lookAtHeight;

            const horiz: number = Math.cos(pitch) * followDist;
            const vert: number = Math.sin(pitch) * followDist + followH * 0.65;
            const eyeX: number = pwp.x - Math.sin(yaw) * horiz;
            const eyeY: number = pwp.y + vert;
            const eyeZ: number = pwp.z - Math.cos(yaw) * horiz;

            // Exact un-lagged look vector from desired camera eye through player shoulder target
            let fx: number = pwp.x - eyeX;
            let fy: number = (pwp.y + lookH) - eyeY;
            let fz: number = pwp.z - eyeZ;
            const fLen: number = Math.sqrt(fx * fx + fy * fy + fz * fz);
            if (fLen > 1e-4) {
                fx /= fLen;
                fy /= fLen;
                fz /= fLen;
            } else {
                fx = Math.sin(yaw);
                fy = -0.22;
                fz = Math.cos(yaw);
            }

            // Start ray-march just past the player body (followDist + 1.8m) against exact 289x289 terrain / Lodge floor!
            const startT: number = followDist + minRange;
            const endT: number = followDist + maxRange;
            let prevT: number = startT;
            let prevDiff: number = (eyeY + fy * prevT) - this.samplePlacementY(eyeX + fx * prevT, eyeZ + fz * prevT).y;
            let hitT: number = -1.0;

            for (let t: number = startT + 0.6; t <= endT; t += 0.6) {
                const rx: number = eyeX + fx * t;
                const ry: number = eyeY + fy * t;
                const rz: number = eyeZ + fz * t;
                const surfY: number = this.samplePlacementY(rx, rz).y;
                const diff: number = ry - surfY;
                if (diff <= 0.0 && prevDiff >= 0.0) {
                    let lo: number = prevT;
                    let hi: number = t;
                    for (let k: number = 0; k < 6; k++) {
                        const mid: number = (lo + hi) * 0.5;
                        const mx: number = eyeX + fx * mid;
                        const my: number = eyeY + fy * mid;
                        const mz: number = eyeZ + fz * mid;
                        if (my - this.samplePlacementY(mx, mz).y > 0.0) lo = mid;
                        else hi = mid;
                    }
                    hitT = (lo + hi) * 0.5;
                    break;
                }
                prevT = t;
                prevDiff = diff;
            }

            if (hitT > 0.0) {
                this.aimX = eyeX + fx * hitT;
                this.aimZ = eyeZ + fz * hitT;
                return;
            }

            // Looking above horizon: project cleanly along raw yaw at comfortable reach
            const fallbackDist: number = item.category === 'decor' ? 5.5 : 10.5;
            this.aimX = pwp.x + Math.sin(yaw) * fallbackDist;
            this.aimZ = pwp.z + Math.cos(yaw) * fallbackDist;
            return;
        }
    }

    private isInsideLodgeFootprint(wx: number, wz: number): boolean {
        const dx: number = wx - LODGE_X;
        const dz: number = wz - LODGE_Z;
        const c: number = Math.cos(-LODGE_YAW);
        const s: number = Math.sin(-LODGE_YAW);
        const lx: number = dx * c + dz * s;
        const lz: number = -dx * s + dz * c;
        return lx >= -8.2 && lx <= 8.2 && lz >= -5.5 && lz <= 8.2;
    }

    private samplePlacementY(wx: number, wz: number): { y: number; indoor: boolean } {
        if (this.isInsideLodgeFootprint(wx, wz)) {
            return { y: LODGE_FLOOR_Y, indoor: true };
        }
        const ty: number = this.terrain !== null ? RanchTerrainPhysics.sampleHeight(wx, wz) : 7.5;
        return { y: ty, indoor: false };
    }

    private findNearestPost(wx: number, wz: number, maxRadius: number): SavedFencePost | null {
        let best: SavedFencePost | null = null;
        let bestD2: number = maxRadius * maxRadius;
        for (let i: number = 0; i < this.saveData.posts.length; i++) {
            const p = this.saveData.posts[i]!;
            const d2: number = distSqXZ(wx, wz, p.x, p.z);
            if (d2 <= bestD2) {
                bestD2 = d2;
                best = p;
            }
        }
        return best;
    }

    private findPostById(netId: number): SavedFencePost | null {
        for (let i: number = 0; i < this.saveData.posts.length; i++) {
            const p = this.saveData.posts[i]!;
            if (p.netId === netId) return p;
        }
        return null;
    }

    private evaluatePlacementTarget(): void {
        const item = this.selectedItem;
        let tx: number = this.aimX;
        let tz: number = this.aimZ;
        this.lastSnapTag = '';

        const isWalking: boolean = !this.isDroneMode && this.player !== null
            && (Math.abs(this.player.intent.moveX) > 0.05 || Math.abs(this.player.intent.moveZ) > 0.05);
        const isFenceTool: boolean = item.kind === 'fence_wall' || item.kind === 'fence_gate';
        const postRadius: number = this.snapEnabled ? this.postSnapRadius : 1.05;
        let snappedToPost: boolean = false;

        if (isFenceTool) {
            const snapPost = this.findNearestPost(tx, tz, postRadius);
            if (snapPost !== null) {
                tx = snapPost.x;
                tz = snapPost.z;
                snappedToPost = true;
                this.lastSnapTag = '[SNAPPED TO POST]';
            } else if (this.snapEnabled && this.pendingStartPostId >= 0) {
                const startPost = this.findPostById(this.pendingStartPostId);
                if (startPost !== null) {
                    const dx: number = tx - startPost.x;
                    const dz: number = tz - startPost.z;
                    const rawLen: number = Math.sqrt(dx * dx + dz * dz);
                    if (rawLen > 0.5) {
                        // Snap chain strictly to crisp 45/90-degree angles & 2.0m span increments!
                        const stepAngle: number = Math.PI * 0.25;
                        const snappedAng: number = Math.round(Math.atan2(dz, dx) / stepAngle) * stepAngle;
                        const minStep: number = item.kind === 'fence_gate' ? 10.0 : 4.0;
                        const snappedLen: number = Math.max(minStep, Math.round(rawLen / 2.0) * 2.0);
                        tx = startPost.x + Math.cos(snappedAng) * snappedLen;
                        tz = startPost.z + Math.sin(snappedAng) * snappedLen;
                        const deg: number = ((Math.round((snappedAng * 180.0) / Math.PI) % 360) + 360) % 360;
                        this.lastSnapTag = `[SNAP ${deg}deg | ${snappedLen.toFixed(0)}m]`;
                    }
                    // Also magnetically align X or Z to any existing post within 1.5m to square off rectangular pens!
                    for (let i: number = 0; i < this.saveData.posts.length; i++) {
                        const other = this.saveData.posts[i]!;
                        if (other.netId === startPost.netId) continue;
                        if (Math.abs(tx - other.x) < 1.5 && Math.abs(tz - other.z) > 2.0) {
                            tx = other.x;
                            this.lastSnapTag = '[CORNER ALIGNED]';
                        }
                        if (Math.abs(tz - other.z) < 1.5 && Math.abs(tx - other.x) > 2.0) {
                            tz = other.z;
                            this.lastSnapTag = '[CORNER ALIGNED]';
                        }
                    }
                }
            } else if (this.snapEnabled) {
                // Start post with Snap ON: align X/Z cleanly with nearby existing posts, and snap to 1m grid when stationary!
                let aligned: boolean = false;
                for (let i: number = 0; i < this.saveData.posts.length; i++) {
                    const other = this.saveData.posts[i]!;
                    if (Math.abs(tx - other.x) < 1.4 && Math.abs(tz - other.z) < 42.0) {
                        tx = other.x;
                        aligned = true;
                    }
                    if (Math.abs(tz - other.z) < 1.4 && Math.abs(tx - other.x) < 42.0) {
                        tz = other.z;
                        aligned = true;
                    }
                }
                if (!isWalking) {
                    if (!aligned) {
                        tx = Math.round(tx);
                        tz = Math.round(tz);
                        this.lastSnapTag = '[1m GRID SNAP]';
                    } else {
                        this.lastSnapTag = '[AXIS ALIGNED]';
                    }
                } else if (aligned) {
                    this.lastSnapTag = '[AXIS ALIGNED]';
                }
            }
        } else if (this.snapEnabled) {
            // Props & Decor with Snap ON: align cleanly to nearby props/posts + snap rotation to 45deg + 0.5m grid when stationary!
            this.aimYaw = Math.round(this.aimYaw / (Math.PI * 0.25)) * (Math.PI * 0.25);
            if (!isWalking) {
                const step: number = this.isInsideLodgeFootprint(tx, tz) ? 0.25 : 0.5;
                tx = Math.round(tx / step) * step;
                tz = Math.round(tz / step) * step;
                this.lastSnapTag = `[SNAP ${step}m | 45deg]`;
            } else {
                this.lastSnapTag = '[SNAP 45deg]';
            }
        }

        const sample = this.samplePlacementY(tx, tz);
        this.aimX = tx;
        this.aimY = sample.y;
        this.aimIndoor = sample.indoor;

        // Validate placement rules
        this.canPlaceCurrent = true;
        this.placementHint = '';

        if (sample.indoor && !item.indoorAllowed) {
            this.canPlaceCurrent = false;
            this.placementHint = 'Outdoor item — move outside Safari Lodge!';
            return;
        }
        if (!sample.indoor && !item.outdoorAllowed) {
            this.canPlaceCurrent = false;
            this.placementHint = 'Indoor item — move inside Safari Lodge!';
            return;
        }
        if (!sample.indoor && this.terrain !== null) {
            const wing: number = RanchTerrainPhysics.sampleWingCode(tx, tz);
            if (!this.isWingUnlocked(wing)) {
                this.canPlaceCurrent = false;
                this.placementHint = `Locked wing (${wingLabel(wing)}) — unlock barrier first!`;
                return;
            }
            const slope: number = RanchTerrainPhysics.sampleSlope(tx, tz);
            if (slope > 0.52) {
                this.canPlaceCurrent = false;
                this.placementHint = 'Slope too steep for construction!';
                return;
            }
        }
        if (isFenceTool && this.pendingStartPostId >= 0) {
            const startPost = this.findPostById(this.pendingStartPostId);
            if (startPost !== null) {
                const len: number = Math.sqrt(distSqXZ(startPost.x, startPost.z, tx, tz));
                if (len < 3.0) {
                    this.canPlaceCurrent = false;
                    this.placementHint = 'Fence run too short (min 3m).';
                    return;
                }
                if (item.kind === 'fence_gate' && len < 10.0) {
                    this.canPlaceCurrent = false;
                    this.placementHint = 'Drivable Gate needs at least a 10m span!';
                    return;
                }
                if (len > 90.0) {
                    this.canPlaceCurrent = false;
                    this.placementHint = 'Max single fence span is 90m.';
                    return;
                }
                const snapPrefix: string = this.lastSnapTag !== '' ? `${this.lastSnapTag} ` : '';
                this.placementHint = `${snapPrefix}Span ${len.toFixed(1)}m — Click to complete ${item.kind === 'fence_gate' ? 'Gate' : 'Fence'} run`;
                return;
            }
        }
        if (this.saveData.credits < item.cost) {
            this.canPlaceCurrent = false;
            this.placementHint = `Need ${item.cost} Credits (have ${Math.round(this.saveData.credits)}).`;
            return;
        }
        const snapTag: string = this.lastSnapTag !== '' ? `${this.lastSnapTag} ` : '';
        this.placementHint = isFenceTool
            ? `${snapTag}Click to place start post ([G] ${this.snapEnabled ? 'Free Mode' : 'Snap Mode'})`
            : `${snapTag}Ready — Click / Enter to place ${item.label} (${item.cost} Cr)`;
    }

    private isWingUnlocked(wingCode: number): boolean {
        if (wingCode <= 1) return true;
        for (let i: number = 0; i < this.saveData.unlockedWings.length; i++) {
            if (this.saveData.unlockedWings[i]! === wingCode) return true;
        }
        return false;
    }

    private updateGhostPreview(): void {
        const root = this.previewRoot;
        if (root === null) return;
        root.visible = this.isBuildMode;
        if (!this.isBuildMode) return;

        // Hide demolish beacon markers while in Place Mode
        if (this.demolishMarkerNode !== null) this.demolishMarkerNode.visible = false;
        if (this.demolishRingNode !== null) this.demolishRingNode.visible = false;
        if (this.ghostNode !== null) this.ghostNode.visible = true;

        const item = this.selectedItem;
        const isFenceTool: boolean = item.kind === 'fence_wall' || item.kind === 'fence_gate';
        const wantedGhostAsset: string = isFenceTool ? item.postAssetPath : item.assetPath;

        // Recreate ghost mesh whenever selected catalog asset changes
        if (this.ghostNode === null || this.ghostAssetPath !== wantedGhostAsset) {
            if (this.ghostNode !== null) {
                this.ghostNode.destroy();
                this.ghostNode = null;
            }
            const gn = new Node('BuildGhostMesh');
            gn.transform.renderSpace = 'world';
            const m = gn.addComponent(new Mesh3D());
            m.asset = wantedGhostAsset;
            m.castShadows = false;
            m.receiveShadows = false;
            root.addChild(gn);
            this.ghostNode = gn;
            this.ghostAssetPath = wantedGhostAsset;
        }

        if (this.ghostNode !== null) {
            this.ghostNode.transform.position.set(this.aimX, this.aimY + 0.04, this.aimZ);
            this.scratchQuat.setFromAxisAngle(AXIS_Y, isFenceTool ? 0.0 : this.aimYaw);
            this.ghostNode.transform.rotation.copy(this.scratchQuat);
        }

        // Distinct pulsing thin teal/red ground cursor pad under the Ghost Preview so it NEVER looks like a placed piece!
        if (this.buildRingNode === null) {
            const br = new Node('BuildGhostCursorRing');
            br.transform.renderSpace = 'world';
            const bp = br.addComponent(new Primitive3D());
            bp.primitiveType = 'cube';
            bp.primitiveSize.set(1.4, 0.07, 1.4);
            bp.tint = new Vector4(0.18, 0.92, 0.86, 1.0);
            bp.castShadows = false;
            bp.receiveShadows = false;
            root.addChild(br);
            this.buildRingNode = br;
            this.buildRingPrim = bp;
        }
        if (this.buildRingNode !== null && this.buildRingPrim !== null) {
            this.buildRingNode.visible = true;
            const pulse: number = 1.0 + Math.sin(this.demolishPulse) * 0.08;
            this.buildRingNode.transform.position.set(this.aimX, this.aimY + 0.06, this.aimZ);
            this.buildRingNode.transform.scale.set(pulse, 1.0, pulse);
            if (this.canPlaceCurrent) {
                this.buildRingPrim.tint.set(0.16, 0.92, 0.84, 1.0);
            } else {
                this.buildRingPrim.tint.set(0.98, 0.24, 0.20, 1.0);
            }
        }

        // If chaining a fence run from Post A -> Aim B, show live slope-aligned wall/gate preview at midpoint!
        const startPost = isFenceTool && this.pendingStartPostId >= 0 ? this.findPostById(this.pendingStartPostId) : null;
        if (startPost !== null) {
            const wantedSpanAsset: string = item.assetPath;
            if (this.fencePreviewNode === null || this.fencePreviewAssetPath !== wantedSpanAsset) {
                if (this.fencePreviewNode !== null) {
                    this.fencePreviewNode.destroy();
                    this.fencePreviewNode = null;
                }
                const fn = new Node('BuildFenceSpanGhost');
                fn.transform.renderSpace = 'world';
                const fm = fn.addComponent(new Mesh3D());
                fm.asset = wantedSpanAsset;
                fm.castShadows = false;
                fm.receiveShadows = false;
                root.addChild(fn);
                this.fencePreviewNode = fn;
                this.fencePreviewAssetPath = wantedSpanAsset;
            }
            const mx: number = (startPost.x + this.aimX) * 0.5;
            const mz: number = (startPost.z + this.aimZ) * 0.5;
            const startY: number = this.samplePlacementY(startPost.x, startPost.z).y;
            const my: number = (startY + this.aimY) * 0.5;
            const dx: number = this.aimX - startPost.x;
            const dz: number = this.aimZ - startPost.z;
            const len: number = Math.sqrt(dx * dx + dz * dz);
            const dy: number = this.aimY - startY;
            const slopeLen: number = Math.sqrt(len * len + dy * dy);
            const yaw: number = Math.atan2(-dz, dx);
            const slopePitch: number = len > 0.5 ? clamp(Math.atan2(dy, len), -0.58, 0.58) : 0.0;
            if (this.fencePreviewNode !== null) {
                this.fencePreviewNode.visible = len >= 2.0;
                this.fencePreviewNode.transform.position.set(mx, my + 0.05, mz);
                this.scratchQuat.setFromAxisAngle(AXIS_Y, yaw);
                this.scratchTiltQuat.setFromAxisAngle(AXIS_Z, slopePitch);
                this.scratchQuat.multiply(this.scratchTiltQuat);
                this.fencePreviewNode.transform.rotation.copy(this.scratchQuat);
                const baseLen: number = item.kind === 'fence_gate' ? 10.0 : 4.0;
                this.fencePreviewNode.transform.scale.set(Math.max(0.5, slopeLen / baseLen), 1.0, 1.0);
            }
        } else if (this.fencePreviewNode !== null) {
            this.fencePreviewNode.visible = false;
        }
    }

    private pushUndoSnapshot(): void {
        this.undoStack.push(cloneRanchSave(this.saveData));
        if (this.undoStack.length > 24) {
            this.undoStack.shift();
        }
    }

    public exportSaveJson(): string {
        return encodeRanchSaveJson(this.saveData);
    }

    public applyExternalSaveJson(json: string, persistLocal: boolean = false): boolean {
        const parsed = decodeRanchSaveJson(json);
        if (parsed === null) return false;
        this.saveData = parsed;
        this.pendingStartPostId = -1;
        this.rebuildVisualsAndSolve();
        if (persistLocal) {
            this.triggerAsyncSave();
        }
        return true;
    }

    public undoLastAction(): boolean {
        if (this.undoStack.length === 0) {
            this.pushAction('Nothing to undo.', 1.6);
            return false;
        }
        const prev = this.undoStack.pop()!;
        this.saveData = prev;
        this.pendingStartPostId = -1;
        this.rebuildVisualsAndSolve();
        this.triggerAsyncSave();
        this.pushAction('Undid last Ranch build action.', 2.0);
        return true;
    }

    public tryPlaceAtAim(): boolean {
        this.evaluatePlacementTarget();
        if (!this.canPlaceCurrent) {
            this.pushAction(this.placementHint || 'Cannot place here.', 2.2);
            return false;
        }

        const item = this.selectedItem;
        const isFenceTool: boolean = item.kind === 'fence_wall' || item.kind === 'fence_gate';

        if (isFenceTool) {
            return this.placeFenceStep(item);
        }

        // Place Habitat Kit or Interior Decor prop
        this.pushUndoSnapshot();
        const id: number = this.saveData.nextNetId++;
        this.saveData.credits = Math.max(0, this.saveData.credits - item.cost);
        this.saveData.props.push(new SavedRanchProp(
            id,
            0,
            item.id,
            this.aimX,
            this.aimY,
            this.aimZ,
            this.aimYaw,
            this.aimIndoor,
        ));
        this.rebuildVisualsAndSolve();
        this.triggerAsyncSave();
        const fxPos = new Vector3(this.aimX, this.aimY + 0.5, this.aimZ);
        WorldVfxManager.emitGoldSparkles(fxPos, 10);
        GameAudioManager.playBuildPlace(this.node?.scene?.services ?? null, fxPos);
        this.pushAction(`Placed ${item.label} (-${item.cost} Cr).`, 2.4);
        return true;
    }

    private placeFenceStep(item: BuildItemDef): boolean {
        // Snap to existing post or create a new post at (aimX, aimZ)
        let targetPost = this.findNearestPost(this.aimX, this.aimZ, this.postSnapRadius);

        if (this.pendingStartPostId < 0) {
            // Start a new fence chain!
            if (targetPost === null) {
                this.pushUndoSnapshot();
                const newPostId: number = this.saveData.nextNetId++;
                targetPost = new SavedFencePost(newPostId, 0, this.aimX, this.aimZ, item.tier);
                this.saveData.posts.push(targetPost);
                this.rebuildVisualsAndSolve();
                this.triggerAsyncSave();
            }
            this.pendingStartPostId = targetPost.netId;
            const postPos = new Vector3(targetPost.x, this.aimY + 0.4, targetPost.z);
            WorldVfxManager.emitDustPuff(postPos, 3);
            GameAudioManager.playBuildPost(this.node?.scene?.services ?? null, postPos);
            this.pushAction(`Anchored Post #${targetPost.netId} — aim & click to stretch ${item.label}!`, 2.6);
            return true;
        }

        const startPost = this.findPostById(this.pendingStartPostId);
        if (startPost === null) {
            this.pendingStartPostId = -1;
            return false;
        }

        // Complete fence segment from startPost -> targetPost!
        this.pushUndoSnapshot();
        const snappedToExisting: boolean = targetPost !== null;
        if (targetPost === null) {
            const newPostId: number = this.saveData.nextNetId++;
            targetPost = new SavedFencePost(newPostId, 0, this.aimX, this.aimZ, item.tier);
            this.saveData.posts.push(targetPost);
        } else if (item.tier > targetPost.tier) {
            targetPost.tier = item.tier;
        }

        const segId: number = this.saveData.nextNetId++;
        const isGate: boolean = item.kind === 'fence_gate';
        this.saveData.segments.push(new SavedFenceSegment(segId, 0, startPost.netId, targetPost.netId, item.tier, isGate));
        this.saveData.credits = Math.max(0, this.saveData.credits - item.cost);

        const prevPenCount: number = this.enclosures.length;
        this.rebuildVisualsAndSolve();
        this.triggerAsyncSave();

        // If we closed onto an existing post, end chain cleanly; otherwise continue chaining from the new corner!
        if (snappedToExisting) {
            this.pendingStartPostId = -1;
        } else {
            this.pendingStartPostId = targetPost.netId;
        }

        if (this.enclosures.length > prevPenCount) {
            const newest = this.enclosures[this.enclosures.length - 1]!;
            GameAudioManager.playCaptureChime(this.node?.scene?.services ?? null);
            WorldVfxManager.emitGoldSparkles(new Vector3(this.aimX, this.aimY + 1.0, this.aimZ), 18);
            this.pushAction(`ENCLOSURE COMPLETE! ${newest.summaryLine()}`, 4.8);
            this.player?.pushBanner(`New Enclosure Ready! ${Math.round(newest.areaSqm)} m2 (Tier ${newest.minFenceTier})`, 4.5);
        } else {
            const fxPos = new Vector3(this.aimX, this.aimY + 0.5, this.aimZ);
            WorldVfxManager.emitGoldSparkles(fxPos, 8);
            GameAudioManager.playBuildPlace(this.node?.scene?.services ?? null, fxPos);
            this.pushAction(`Built ${item.label} (-${item.cost} Cr).`, 2.2);
        }
        return true;
    }

    private clearDemolishTarget(): void {
        this.demolishTargetKind = '';
        this.demolishTargetIndex = -1;
        this.demolishTargetLabel = '';
        this.demolishTargetRefund = 0;
    }

    /** Continuously highlights ONLY the exact closest removable piece within a tight surgical radius (2.2m walk / 3.4m drone)! */
    private scanDemolishTarget(): void {
        this.clearDemolishTarget();
        const maxRadius: number = this.isDroneMode ? 3.4 : 2.2;
        const maxDistSq: number = maxRadius * maxRadius;

        let bestKind: string = '';
        let bestIdx: number = -1;
        let bestD2: number = maxDistSq;
        let tx: number = this.aimX;
        let ty: number = this.aimY;
        let tz: number = this.aimZ;
        let label: string = '';
        let refund: number = 0;

        // 1. Placed Habitat Kits & Interior Decor props
        for (let i: number = 0; i < this.saveData.props.length; i++) {
            const pr = this.saveData.props[i]!;
            const d2: number = distSqXZ(this.aimX, this.aimZ, pr.x, pr.z);
            if (d2 < bestD2) {
                bestD2 = d2;
                bestKind = 'prop';
                bestIdx = i;
                tx = pr.x;
                ty = pr.y;
                tz = pr.z;
                const def = findBuildItem(pr.itemId);
                label = def !== null ? def.label : pr.itemId;
                refund = def !== null ? def.cost : 0;
            }
        }

        // 2. Fence segments (snap red beacon to the EXACT closest point on the targeted segment, never 20m away!)
        for (let i: number = 0; i < this.saveData.segments.length; i++) {
            const seg = this.saveData.segments[i]!;
            const pa = this.findPostById(seg.postA);
            const pb = this.findPostById(seg.postB);
            if (pa === null || pb === null) continue;
            const vx: number = pb.x - pa.x;
            const vz: number = pb.z - pa.z;
            const lenSq: number = vx * vx + vz * vz;
            const t: number = lenSq > 1e-4 ? clamp(((this.aimX - pa.x) * vx + (this.aimZ - pa.z) * vz) / lenSq, 0.0, 1.0) : 0.0;
            const cx: number = pa.x + vx * t;
            const cz: number = pa.z + vz * t;
            const d2: number = distSqXZ(this.aimX, this.aimZ, cx, cz);
            if (d2 < bestD2) {
                bestD2 = d2;
                bestKind = 'segment';
                bestIdx = i;
                tx = cx;
                tz = cz;
                ty = this.terrain !== null ? RanchTerrainPhysics.sampleHeight(tx, tz) : 7.5;
                label = seg.isGate ? `Tier-${seg.tier} Drivable Gate` : `Tier-${seg.tier} Fence Wall`;
                refund = seg.isGate ? (seg.tier === 3 ? 420 : (seg.tier === 2 ? 180 : 80)) : (seg.tier === 3 ? 200 : (seg.tier === 2 ? 75 : 25));
            }
        }

        // 3. Unconnected orphan/stray posts ONLY (degree 0 — never accidentally deletes connected fence walls!)
        for (let i: number = 0; i < this.saveData.posts.length; i++) {
            const p = this.saveData.posts[i]!;
            if (this.isPostConnected(p.netId)) continue;
            const d2: number = distSqXZ(this.aimX, this.aimZ, p.x, p.z);
            if (d2 < bestD2) {
                bestD2 = d2;
                bestKind = 'post';
                bestIdx = i;
                tx = p.x;
                tz = p.z;
                ty = this.terrain !== null ? RanchTerrainPhysics.sampleHeight(tx, tz) : 7.5;
                label = `Stray Fence Post #${p.netId}`;
                refund = 0;
            }
        }

        this.demolishTargetKind = bestKind;
        this.demolishTargetIndex = bestIdx;
        this.demolishTargetLabel = label;
        this.demolishTargetRefund = refund;
        this.demolishTargetX = tx;
        this.demolishTargetY = ty;
        this.demolishTargetZ = tz;
    }

    private isPostConnected(postNetId: number): boolean {
        for (let i: number = 0; i < this.saveData.segments.length; i++) {
            const s = this.saveData.segments[i]!;
            if (s.postA === postNetId || s.postB === postNetId) return true;
        }
        return false;
    }

    private updateDemolishPreview(): void {
        const root = this.previewRoot;
        if (root === null) return;
        root.visible = this.isBuildMode;
        // Hide placement ghosts & build cursor completely while in Demolish Mode!
        if (this.ghostNode !== null) this.ghostNode.visible = false;
        if (this.fencePreviewNode !== null) this.fencePreviewNode.visible = false;
        if (this.buildRingNode !== null) this.buildRingNode.visible = false;

        if (this.demolishMarkerNode === null) {
            const mn = new Node('DemolishTargetBeacon');
            mn.transform.renderSpace = 'world';
            const mp = mn.addComponent(new Primitive3D());
            mp.primitiveType = 'cube';
            mp.primitiveSize.set(0.65, 3.6, 0.65);
            mp.tint = new Vector4(0.98, 0.22, 0.20, 1.0);
            mp.castShadows = false;
            mp.receiveShadows = false;
            root.addChild(mn);
            this.demolishMarkerNode = mn;
            this.demolishMarkerPrim = mp;
        }
        if (this.demolishRingNode === null) {
            const rn = new Node('DemolishTargetPad');
            rn.transform.renderSpace = 'world';
            const rp = rn.addComponent(new Primitive3D());
            rp.primitiveType = 'cube';
            rp.primitiveSize.set(1.8, 0.09, 1.8);
            rp.tint = new Vector4(0.98, 0.28, 0.24, 1.0);
            rp.castShadows = false;
            rp.receiveShadows = false;
            root.addChild(rn);
            this.demolishRingNode = rn;
            this.demolishRingPrim = rp;
        }

        const hasTarget: boolean = this.demolishTargetIndex >= 0;
        const pulse: number = 1.0 + Math.sin(this.demolishPulse) * 0.12;
        const mx: number = hasTarget ? this.demolishTargetX : this.aimX;
        const my: number = hasTarget ? this.demolishTargetY : this.aimY;
        const mz: number = hasTarget ? this.demolishTargetZ : this.aimZ;

        if (this.demolishMarkerNode !== null && this.demolishMarkerPrim !== null) {
            this.demolishMarkerNode.visible = true;
            this.demolishMarkerNode.transform.position.set(mx, my + (hasTarget ? 2.1 : 1.2), mz);
            this.demolishMarkerNode.transform.scale.set(hasTarget ? pulse : 0.45, hasTarget ? 1.0 : 0.55, hasTarget ? pulse : 0.45);
            this.demolishMarkerPrim.tint.set(
                hasTarget ? 1.0 : 0.96,
                hasTarget ? 0.18 : 0.58,
                hasTarget ? 0.16 : 0.22,
                1.0,
            );
        }
        if (this.demolishRingNode !== null && this.demolishRingPrim !== null) {
            this.demolishRingNode.visible = true;
            this.demolishRingNode.transform.position.set(mx, my + 0.14, mz);
            const rScale: number = hasTarget ? (1.25 * pulse) : 0.72;
            this.demolishRingNode.transform.scale.set(rScale, 1.0, rScale);
            this.demolishRingPrim.tint.set(
                hasTarget ? 1.0 : 0.96,
                hasTarget ? 0.20 : 0.62,
                hasTarget ? 0.18 : 0.24,
                1.0,
            );
        }
    }

    public executeDemolishTarget(): boolean {
        // Delete STRICTLY the exact piece currently locked in red (never re-scanning to another piece!)
        if (this.demolishTargetIndex < 0 || this.demolishTargetKind === '') {
            this.pushAction('No fence, post, or prop locked — move red reticle closer!', 1.8);
            return false;
        }

        this.pushUndoSnapshot();
        const kind: string = this.demolishTargetKind;
        const idx: number = this.demolishTargetIndex;
        const label: string = this.demolishTargetLabel;
        const refund: number = this.demolishTargetRefund;

        if (kind === 'prop' && idx < this.saveData.props.length) {
            this.saveData.props.splice(idx, 1);
            this.saveData.credits += refund;
        } else if (kind === 'segment' && idx < this.saveData.segments.length) {
            this.saveData.segments.splice(idx, 1);
            this.pruneOrphanPosts();
            this.saveData.credits += refund;
        } else if (kind === 'post' && idx < this.saveData.posts.length) {
            this.saveData.posts.splice(idx, 1);
        }

        this.rebuildVisualsAndSolve();
        this.triggerAsyncSave();
        const delPos = new Vector3(this.demolishTargetX, this.demolishTargetY + 0.5, this.demolishTargetZ);
        WorldVfxManager.emitDustPuff(delPos, 8);
        GameAudioManager.playBuildDemolish(this.node?.scene?.services ?? null, delPos);
        this.scanDemolishTarget();
        this.pushAction(refund > 0 ? `Deleted ${label} (+${refund} Cr).` : `Deleted ${label}.`, 2.2);
        return true;
    }

    public tryDemolishNearAim(): boolean {
        return this.executeDemolishTarget();
    }

    private pruneOrphanPosts(): void {
        const kept: SavedFencePost[] = [];
        for (let i: number = 0; i < this.saveData.posts.length; i++) {
            const p = this.saveData.posts[i]!;
            let used: boolean = false;
            for (let j: number = 0; j < this.saveData.segments.length; j++) {
                const s = this.saveData.segments[j]!;
                if (s.postA === p.netId || s.postB === p.netId) {
                    used = true;
                    break;
                }
            }
            if (used) kept.push(p);
        }
        this.saveData.posts = kept;
    }

    private pointToSegmentDistSqXZ(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
        const vx: number = bx - ax;
        const vz: number = bz - az;
        const lenSq: number = vx * vx + vz * vz;
        if (lenSq < 1e-4) return distSqXZ(px, pz, ax, az);
        const t: number = clamp(((px - ax) * vx + (pz - az) * vz) / lenSq, 0.0, 1.0);
        const cx: number = ax + vx * t;
        const cz: number = az + vz * t;
        return distSqXZ(px, pz, cx, cz);
    }

    /** Rebuilds all dynamic Ranch fence/prop colliders & GPU-instanced visual pools and re-runs `EnclosureSolver`! */
    public rebuildVisualsAndSolve(): void {
        // Clear previous dynamic NavGrid obstacles before re-carving current fences & solid props
        for (let i: number = 0; i < this.navObstacleKeys.length; i++) {
            WorldNavigationManager.removeDynamicObstacle(this.navObstacleKeys[i]!);
        }
        this.navObstacleKeys.length = 0;
        const navReady: boolean = WorldNavigationManager.isReady();
        if (navReady) {
            this.navCarvedOnce = true;
        }

        const root = this.builtRoot;
        if (root !== null) {
            // Detach & destroy previous collider child nodes cleanly (destroy() is deferred via DestructionQueue!)
            const existing: Node[] = [];
            for (let i: number = 0; i < root.children.length; i++) {
                existing.push(root.children[i]!);
            }
            for (let i: number = 0; i < existing.length; i++) {
                const child = existing[i]!;
                root.removeChild(child);
                child.destroy();
            }

            // Clear temporary per-asset instance queues (persistent InstancedMesh3D pools stay warm across edits!)
            this.batchAssets.length = 0;
            this.batchBuckets.length = 0;

            // 1. Queue Fence Posts
            for (let i: number = 0; i < this.saveData.posts.length; i++) {
                const p = this.saveData.posts[i]!;
                const y: number = this.terrain !== null ? RanchTerrainPhysics.sampleHeight(p.x, p.z) : 7.5;
                this.spawnStaticPiece(root, `Post_${p.netId}`, fencePostAssetForTier(p.tier), p.x, y, p.z, 0.0, 1.0, 0, 0, 0);
            }

            // 2. Queue Fence Runs (plumb posts + sloped rails + gates batched into InstancedMesh3D + Bay BoxColliders!)
            for (let i: number = 0; i < this.saveData.segments.length; i++) {
                const seg = this.saveData.segments[i]!;
                const pa = this.findPostById(seg.postA);
                const pb = this.findPostById(seg.postB);
                if (pa === null || pb === null) continue;
                this.spawnFenceSegment(root, seg, pa, pb);
            }

            // 3. Queue Habitat Kits & Interior Decor Props
            for (let i: number = 0; i < this.saveData.props.length; i++) {
                const pr = this.saveData.props[i]!;
                const def = findBuildItem(pr.itemId);
                if (def === null) continue;
                this.spawnStaticPiece(
                    root,
                    `Prop_${pr.netId}_${pr.itemId}`,
                    def.assetPath,
                    pr.x,
                    pr.y,
                    pr.z,
                    pr.yaw,
                    1.0,
                    def.colliderX,
                    def.colliderY,
                    def.colliderZ,
                );
                if (navReady && def.colliderX > 0.25 && def.colliderZ > 0.25 && def.colliderY > 0.45) {
                    const obsKey: string = `ranch_prop_${pr.netId}`;
                    WorldNavigationManager.setDynamicBoxObstacle(
                        obsKey,
                        pr.x,
                        pr.y + def.colliderY * 0.5,
                        pr.z,
                        def.colliderX * 0.5,
                        def.colliderY * 0.5,
                        def.colliderZ * 0.5,
                        pr.yaw,
                        true,
                        0.35,
                    );
                    this.navObstacleKeys.push(obsKey);
                }
            }

            // 4. Flush all collected visuals into persistent GPU-instanced InstancedMesh3D pools (1 draw group per GLB!)
            this.flushInstancedPools();
        }

        // Re-solve planar enclosures deterministically!
        this.enclosures = EnclosureSolver.solve(
            this.saveData.posts,
            this.saveData.segments,
            this.saveData.props,
            this.terrain,
        );
        this.rebuildVersion++;
    }

    private spawnFenceSegment(root: Node, seg: SavedFenceSegment, pa: SavedFencePost, pb: SavedFencePost): void {
        const dx: number = pb.x - pa.x;
        const dz: number = pb.z - pa.z;
        const totalLen: number = Math.sqrt(dx * dx + dz * dz);
        if (totalLen < 1.0) return;

        const dirX: number = dx / totalLen;
        const dirZ: number = dz / totalLen;
        // Local +X of wall/gate GLB runs along segment direction (dirX, dirZ) -> yaw = atan2(-dirZ, dirX)
        const yaw: number = Math.atan2(-dirZ, dirX);
        const wallAsset: string = fenceWallAssetForTier(seg.tier);
        const wallH: number = fenceHeightForTier(seg.tier);

        if (seg.isGate && totalLen >= 10.0) {
            // Centered 10m Drivable Gate (open center pass-through for Safari Rig!) + flanking wall spans
            const gateSpan: number = 10.0;
            const flankLen: number = (totalLen - gateSpan) * 0.5;
            const midX: number = (pa.x + pb.x) * 0.5;
            const midZ: number = (pa.z + pb.z) * 0.5;
            const midY: number = this.terrain !== null ? RanchTerrainPhysics.sampleHeight(midX, midZ) : 7.5;

            this.spawnStaticPiece(root, `Gate_${seg.netId}`, fenceGateAssetForTier(seg.tier), midX, midY, midZ, yaw, 1.0, 0, 0, 0);

            if (flankLen >= 1.0) {
                this.spawnWallSubspan(root, `GateFlankA_${seg.netId}`, seg.tier, fencePostAssetForTier(seg.tier), pa.x, pa.z, dirX, dirZ, 0.0, flankLen, yaw, wallH);
                this.spawnWallSubspan(root, `GateFlankB_${seg.netId}`, seg.tier, fencePostAssetForTier(seg.tier), pa.x, pa.z, dirX, dirZ, flankLen + gateSpan, flankLen, yaw, wallH);
            }
        } else {
            this.spawnWallSubspan(root, `Wall_${seg.netId}`, seg.tier, fencePostAssetForTier(seg.tier), pa.x, pa.z, dirX, dirZ, 0.0, totalLen, yaw, wallH);
        }
    }

    private spawnWallSubspan(
        root: Node,
        prefix: string,
        tier: number,
        postAsset: string,
        startX: number,
        startZ: number,
        dirX: number,
        dirZ: number,
        startOffset: number,
        spanLen: number,
        yaw: number,
        wallH: number,
    ): void {
        const count: number = Math.max(1, Math.round(spanLen / 4.0));
        const panelLen: number = spanLen / count;
        const railCount: number = tier === 1 ? 3 : (tier === 2 ? 4 : 5);
        for (let k: number = 0; k < count; k++) {
            const d0: number = startOffset + k * panelLen;
            const d1: number = d0 + panelLen;
            const x0: number = startX + dirX * d0;
            const z0: number = startZ + dirZ * d0;
            const x1: number = startX + dirX * d1;
            const z1: number = startZ + dirZ * d1;
            const y0: number = this.terrain !== null ? RanchTerrainPhysics.sampleHeight(x0, z0) : 7.5;
            const y1: number = this.terrain !== null ? RanchTerrainPhysics.sampleHeight(x1, z1) : 7.5;

            // 1. Plumb-vertical intermediate post at every 4m bay junction
            if (k > 0) {
                this.spawnStaticPiece(root, `${prefix}_P${k}`, postAsset, x0, y0, z0, yaw, 1.0, 0, 0, 0, 0.0);
            }

            const wx: number = (x0 + x1) * 0.5;
            const wz: number = (z0 + z1) * 0.5;
            const wy: number = (y0 + y1) * 0.5;
            const dy: number = y1 - y0;
            const slopePitch: number = clamp(Math.atan2(dy, panelLen), -0.85, 0.85);
            const slopeLen: number = Math.sqrt(panelLen * panelLen + dy * dy);
            const scaleX: number = slopeLen / 4.0;

            // 2. Spawn each individual Y=0-centered rail at (wx, wy + ry, wz) tilted by slopePitch:
            //    Zero rigid-rotation sideways shift — left end hits (x0, y0+ry, z0) & right end hits (x1, y1+ry, z1) EXACTLY!
            for (let r: number = 0; r < railCount; r++) {
                const ry: number = 0.50 + (r / (railCount - 1)) * (wallH - 0.82);
                const useEnergy: boolean = tier >= 2 && (r === railCount - 1 || (tier === 3 && r === Math.floor(railCount / 2)));
                const railAsset: string = fenceRailAssetForTier(tier, useEnergy);
                this.spawnStaticPiece(root, `${prefix}_${k}_R${r}`, railAsset, wx, wy + ry, wz, yaw, scaleX, 0, 0, 0, slopePitch);
            }

            // 3. Single solid collider node spanning the bay
            const colNode = new Node(`${prefix}_${k}_Col`);
            colNode.transform.renderSpace = 'world';
            colNode.transform.position.set(wx, wy, wz);
            this.scratchQuat.setFromAxisAngle(AXIS_Y, yaw);
            colNode.transform.rotation.copy(this.scratchQuat);
            const col = colNode.addComponent(new BoxCollider3D());
            col.offset.set(0.0, wallH * 0.5, 0.0);
            col.size.set(panelLen, wallH + Math.abs(dy) * 0.5, 0.34);
            col.surfaceTag = 'default';
            if (WorldNavigationManager.isReady()) {
                const segObsKey: string = `ranch_seg_${prefix}_${k}`;
                WorldNavigationManager.setDynamicBoxObstacle(
                    segObsKey,
                    wx,
                    wy + wallH * 0.5,
                    wz,
                    panelLen * 0.5,
                    (wallH + Math.abs(dy) * 0.5) * 0.5,
                    0.34,
                    yaw,
                    true,
                    0.45,
                );
                this.navObstacleKeys.push(segObsKey);
            }
            root.addChild(colNode);
        }
    }

    private spawnStaticPiece(
        parent: Node,
        name: string,
        assetPath: string,
        x: number,
        y: number,
        z: number,
        yaw: number,
        scaleX: number,
        colX: number,
        colY: number,
        colZ: number,
        slopePitch: number = 0.0,
    ): void {
        this.scratchQuat.setFromAxisAngle(AXIS_Y, yaw);
        if (Math.abs(slopePitch) > 0.002) {
            this.scratchTiltQuat.setFromAxisAngle(AXIS_Z, slopePitch);
            this.scratchQuat.multiply(this.scratchTiltQuat);
        }

        // Queue visual transform into GPU-instanced per-GLB bucket (collapses 100s of fence/prop draws into ~8-12!)
        let bucketIdx: number = -1;
        for (let i: number = 0; i < this.batchAssets.length; i++) {
            if (this.batchAssets[i] === assetPath) {
                bucketIdx = i;
                break;
            }
        }
        if (bucketIdx < 0) {
            bucketIdx = this.batchAssets.length;
            this.batchAssets.push(assetPath);
            this.batchBuckets.push([]);
        }
        this.batchBuckets[bucketIdx]!.push(
            new InstancedPieceRecord(
                x,
                y,
                z,
                this.scratchQuat.x,
                this.scratchQuat.y,
                this.scratchQuat.z,
                this.scratchQuat.w,
                scaleX,
                1.0,
                1.0,
            ),
        );

        // Only spawn a lightweight collider node when this piece actually needs physics collision!
        if (colX > 0.05 && colY > 0.05 && colZ > 0.05) {
            const n = new Node(name);
            n.transform.renderSpace = 'world';
            n.transform.position.set(x, y, z);
            n.transform.rotation.copy(this.scratchQuat);
            if (Math.abs(scaleX - 1.0) > 0.005) {
                n.transform.scale.set(scaleX, 1.0, 1.0);
            }
            const col = n.addComponent(new BoxCollider3D());
            col.offset.set(0.0, colY * 0.5, 0.0);
            col.size.set(colX / Math.max(0.25, scaleX), colY, colZ);
            col.surfaceTag = 'default';
            parent.addChild(n);
        }
    }

    private flushInstancedPools(): void {
        const instRoot = this.instancedRoot;
        if (instRoot === null) return;

        // Zero out all persistent pools first (unused pools cost 0 draws!)
        for (let i: number = 0; i < this.instPoolMeshes.length; i++) {
            this.instPoolMeshes[i]!.setInstanceCount(0);
        }

        for (let b: number = 0; b < this.batchAssets.length; b++) {
            const assetPath: string = this.batchAssets[b]!;
            const items = this.batchBuckets[b]!;
            const count: number = items.length;
            if (count <= 0) continue;

            let poolIdx: number = -1;
            for (let i: number = 0; i < this.instPoolAssets.length; i++) {
                if (this.instPoolAssets[i] === assetPath) {
                    poolIdx = i;
                    break;
                }
            }
            let comp: InstancedMesh3D;
            if (poolIdx < 0) {
                const poolNode = new Node(`InstPool_${this.instPoolAssets.length}`);
                poolNode.transform.renderSpace = 'world';
                comp = poolNode.addComponent(new InstancedMesh3D());
                comp.asset = assetPath;
                comp.castShadows = true;
                comp.receiveShadows = true;
                instRoot.addChild(poolNode);
                this.instPoolAssets.push(assetPath);
                this.instPoolMeshes.push(comp);
            } else {
                comp = this.instPoolMeshes[poolIdx]!;
            }

            if (comp.instanceCapacity < count) {
                comp.setInstanceCapacity(count);
            }
            comp.setInstanceCount(count);
            for (let k: number = 0; k < count; k++) {
                const it = items[k]!;
                comp.setInstanceTransformRaw(k, it.x, it.y, it.z, it.qx, it.qy, it.qz, it.qw, it.sx, it.sy, it.sz);
                comp.setInstanceColor(k, 1.0, 1.0, 1.0, 1.0);
            }
        }
    }

    private pushAction(msg: string, duration: number): void {
        this.lastActionMessage = msg;
        this.lastActionTimer = duration;
    }

    public get isStorageLoaded(): boolean {
        return this.storageLoaded;
    }
}
