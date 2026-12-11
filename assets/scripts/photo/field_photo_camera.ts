import { BehaviourComponent } from '@engine/component/behaviour_component';
import { Camera } from '@engine/component/camera';
import { RigidBody3D } from '@engine/component/rigid_body_3d';
import { InputSystem } from '@engine/input/input_system';
import { Vector3 } from '@engine/math/Vector3';
import { serializable, skipSerialize } from '@engine/metadata/fields';
import { PhysicsService } from '@engine/physics/physics_service';
import type { QueryFilter3D } from '@engine/physics/queries_3d';
import { CameraCaptureService, type CameraCaptureResult } from '@engine/render/camera_capture';
import { StorageService } from '@engine/storage/storage_service';
import { GameAudioManager } from '../audio/game_audio_manager';
import { getWorldPos } from '../dino_snapshot';
import { ensureGameInputActions } from '../input/game_input_actions';
import type { DinoManager } from '../managers/dino_manager';
import type { PlayerController } from '../player/player_controller';
import type { RanchBuildSystem } from '../ranch/ranch_build_system';
import {
    RanchSaveData,
    SavedPhotoEntry,
    cameraMaxZoomForTier,
    dinoDisplayNameForSpecies,
} from '../ranch/ranch_build_types';
import type { RanchSanctuaryManager } from '../ranch/ranch_sanctuary_manager';
import { cloneRanchSave, loadRanchSaveFromStorage, saveRanchToStorage } from '../ranch/ranch_save_service';

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : (v > hi ? hi : v);
}

class PhotoCandidate {
    public readonly species: string;
    public readonly behavior: string;
    public readonly x: number;
    public readonly y: number;
    public readonly z: number;
    public readonly bodyHeight: number;
    public readonly isWild: boolean;

    constructor(species: string, behavior: string, x: number, y: number, z: number, bodyHeight: number, isWild: boolean) {
        this.species = species;
        this.behavior = behavior;
        this.x = x;
        this.y = y;
        this.z = z;
        this.bodyHeight = bodyHeight;
        this.isWild = isWild;
    }
}

export class BestiarySpeciesSummary {
    public readonly species: string;
    public readonly displayName: string;
    public readonly discovered: boolean;
    public readonly bestStars: number;
    public readonly bestScore: number;
    public readonly photoCount: number;
    public readonly behaviors: string[];

    constructor(
        species: string,
        displayName: string,
        discovered: boolean,
        bestStars: number,
        bestScore: number,
        photoCount: number,
        behaviors: string[],
    ) {
        this.species = species;
        this.displayName = displayName;
        this.discovered = discovered;
        this.bestStars = bestStars;
        this.bestScore = bestScore;
        this.photoCount = photoCount;
        this.behaviors = behaviors;
    }
}

function formatBehaviorLabel(raw: string): string {
    if (raw === 'drink') return 'Drinking';
    if (raw === 'graze') return 'Grazing';
    if (raw === 'enrich') return 'Enrichment';
    if (raw === 'rest' || raw === 'idle') return 'Resting';
    if (raw === 'charge' || raw === 'charge_windup') return 'Charging';
    if (raw === 'pounce' || raw === 'pounce_windup' || raw === 'jump_attack') return 'Pouncing';
    if (raw === 'claw_swipe' || raw === 'bite') return 'Action Pose';
    if (raw === 'warn') return 'Roaring';
    if (raw === 'flank') return 'Flanking';
    if (raw === 'flee' || raw === 'stampede') return 'Stampeding';
    if (raw === 'fainted') return 'Sedated';
    return 'Roaming';
}

function behaviorBonusPoints(raw: string): number {
    if (raw === 'charge' || raw === 'pounce' || raw === 'claw_swipe' || raw === 'bite' || raw === 'jump_attack') return 320;
    if (raw === 'warn' || raw === 'flank' || raw === 'flee' || raw === 'stampede') return 230;
    if (raw === 'drink') return 210;
    if (raw === 'graze') return 190;
    if (raw === 'enrich') return 165;
    if (raw === 'fainted') return 150;
    if (raw === 'patrol' || raw === 'wander') return 115;
    return 85;
}

export function starString(stars: number): string {
    if (stars >= 3) return '***';
    if (stars === 2) return '**';
    if (stars === 1) return '*';
    return '-';
}

/**
 * Dino Frontier — Phase 3E Interactive Field Photography Camera & Bestiary System.
 *
 * Works seamlessly in BOTH `ranch.node` AND `main.node`:
 * - Press [P] to raise/lower the Field Camera (zoom with [Q]/[E] or Up/Down, snap with [LMB]/[Space]/[Enter]).
 * - Real 3D frustum + raycast line-of-sight + optical-zoom coverage + behavior & herd composition scoring!
 * - Awards split-economy Research Points (RP) that unlock Zoom Lens Tiers & Ranch Expansion Wings!
 * - Press [J] anytime to open/close the Field Bestiary & Photo Album overlay!
 */
@serializable()
export class FieldPhotoCamera extends BehaviourComponent {
    @skipSerialize() public mainCamera: Camera | null = null;
    @skipSerialize() public player: PlayerController | null = null;
    @skipSerialize() public dinoManager: DinoManager | null = null;
    @skipSerialize() public ranchBuild: RanchBuildSystem | null = null;
    @skipSerialize() public sanctuary: RanchSanctuaryManager | null = null;
    @skipSerialize() public isWildScene: boolean = false;

    // Live UI state read by GameHud
    @skipSerialize() public isPhotoMode: boolean = false;
    @skipSerialize() public isBestiaryOpen: boolean = false;
    @skipSerialize() public currentZoom: number = 1.0;
    @skipSerialize() public shutterFlashTimer: number = 0.0;
    @skipSerialize() public resultCardTimer: number = 0.0;
    @skipSerialize() public lastPhotoTitle: string = '';
    @skipSerialize() public lastPhotoDetail: string = '';
    @skipSerialize() public galleryVersion: number = 0;

    // Live viewfinder autofocus telemetry
    @skipSerialize() public focusValid: boolean = false;
    @skipSerialize() public focusSpecies: string = '';
    @skipSerialize() public focusBehavior: string = '';
    @skipSerialize() public focusDistance: number = 0.0;
    @skipSerialize() public focusHerdCount: number = 0;
    @skipSerialize() public focusEstScore: number = 0;
    @skipSerialize() public focusEstStars: number = 0;
    @skipSerialize() public focusHint: string = 'Aim at any dinosaur to autofocus';

    // Standalone save copy when running inside wild `main.node` (where RanchBuildSystem is absent)
    @skipSerialize() private wildSaveData: RanchSaveData = new RanchSaveData();
    @skipSerialize() private wildSaveLoaded: boolean = false;
    @skipSerialize() private baseFov: number = 0.96;
    @skipSerialize() private baseChaseMaxFov: number = 1.22;
    @skipSerialize() private baseFovCaptured: boolean = false;
    @skipSerialize() private snapCooldown: number = 0.0;

    // Real GPU-captured photo textures (CameraCaptureService) keyed by SavedPhotoEntry.id
    @skipSerialize() private readonly photoTextures: Map<number, CameraCaptureResult> = new Map<number, CameraCaptureResult>();
    @skipSerialize() private readonly loadingPhotoIds: Set<number> = new Set<number>();
    @skipSerialize() private readonly missingPhotoIds: Set<number> = new Set<number>();
    @skipSerialize() private hydratedSavedPhotos: boolean = false;
    private static readonly PHOTO_CAPTURE_WIDTH: number = 512;
    private static readonly PHOTO_CAPTURE_HEIGHT: number = 384;
    private static readonly MAX_CACHED_TEXTURES: number = 16;

    @skipSerialize() private readonly scratchTargetPos: Vector3 = new Vector3();
    @skipSerialize() private readonly scratchScreenPos: Vector3 = new Vector3();
    @skipSerialize() private readonly scratchCamPos: Vector3 = new Vector3();
    @skipSerialize() private readonly scratchRayOrigin: Vector3 = new Vector3();
    @skipSerialize() private readonly scratchRayDir: Vector3 = new Vector3();

    public get activeSave(): RanchSaveData {
        return this.ranchBuild !== null ? this.ranchBuild.saveData : this.wildSaveData;
    }

    public get researchPoints(): number {
        return Math.round(this.activeSave.researchPoints);
    }

    public get zoomTier(): number {
        return Math.max(1, Math.min(3, this.activeSave.cameraZoomTier));
    }

    public get maxZoom(): number {
        return cameraMaxZoomForTier(this.zoomTier);
    }

    public override start(): void {
        if (this.ranchBuild === null && !this.wildSaveLoaded) {
            this.wildSaveLoaded = true;
            const storage = this.node?.scene?.services.find(StorageService) ?? null;
            if (storage !== null) {
                void loadRanchSaveFromStorage(storage, null).then((loaded) => {
                    if (this.node !== null && !this.node.destroyed) {
                        this.wildSaveData = loaded;
                        this.hydratedSavedPhotos = false;
                        this.hydrateSavedPhotoTextures();
                    }
                });
            }
        }
    }

    public override onDestroy(): void {
        this.photoTextures.forEach((cap) => {
            cap.dispose();
        });
        this.photoTextures.clear();
        this.loadingPhotoIds.clear();
        this.missingPhotoIds.clear();
    }

    public getPhotoTexture(photoId: number): CameraCaptureResult | null {
        if (photoId <= 0) return null;
        return this.photoTextures.get(photoId) ?? null;
    }

    public isPhotoMissingFile(photoId: number): boolean {
        return this.missingPhotoIds.has(photoId);
    }

    public getGalleryPhotos(maxCount: number): SavedPhotoEntry[] {
        return this.getGalleryPhotosForSpecies('all', maxCount);
    }

    public getGalleryPhotosForSpecies(species: string, maxCount: number): SavedPhotoEntry[] {
        const photos = this.activeSave.photos;
        const out: SavedPhotoEntry[] = [];
        for (let i: number = 0; i < photos.length && out.length < maxCount; i++) {
            const p = photos[i]!;
            if (species === 'all' || species === '' || p.species === species) {
                out.push(p);
            }
        }
        return out;
    }

    public setBestiaryOpen(open: boolean): void {
        if (this.isBestiaryOpen === open) return;
        this.isBestiaryOpen = open;
        if (open && this.isPhotoMode) {
            this.setPhotoMode(false);
        }
        if (this.player !== null) {
            this.player.uiOverlayOpen = open;
        }
        const input = this.node?.scene?.services.find(InputSystem) ?? null;
        if (open && input !== null && input.isPointerLockedState()) {
            input.unlockPointer();
        }
    }

    public deletePhotoById(photoId: number): boolean {
        if (photoId <= 0) return false;
        const save = this.activeSave;
        let idx: number = -1;
        for (let i: number = 0; i < save.photos.length; i++) {
            if (save.photos[i]!.id === photoId) {
                idx = i;
                break;
            }
        }
        if (idx < 0) return false;

        save.photos.splice(idx, 1);
        const cap = this.photoTextures.get(photoId);
        if (cap !== undefined) {
            cap.dispose();
            this.photoTextures.delete(photoId);
        }
        this.loadingPhotoIds.delete(photoId);

        const storage = this.node?.scene?.services.find(StorageService) ?? null;
        if (storage !== null) {
            void this.removePhotoPngAsync(photoId, storage);
        }

        this.refreshPinnedLodgeFrames(save);
        this.galleryVersion++;
        this.persistPhotoSave();
        return true;
    }

    private async removePhotoPngAsync(photoId: number, storage: StorageService): Promise<void> {
        try {
            await storage.remove(`photos/shot_${photoId}.png`);
        } catch {
            // Ignore missing file on disk
        }
    }

    public ensurePhotoTextureLoaded(photoId: number): void {
        if (photoId <= 0) return;
        if (this.photoTextures.has(photoId) || this.loadingPhotoIds.has(photoId) || this.missingPhotoIds.has(photoId)) return;
        const storage = this.node?.scene?.services.find(StorageService) ?? null;
        const capture = this.node?.scene?.services.find(CameraCaptureService) ?? null;
        if (storage === null || capture === null) return;
        this.loadingPhotoIds.add(photoId);
        void this.loadSavedPhotoTextureAsync(photoId, storage, capture);
    }

    private async loadSavedPhotoTextureAsync(
        photoId: number,
        storage: StorageService,
        capture: CameraCaptureService,
    ): Promise<void> {
        try {
            const bytes = await storage.readBytes(`photos/shot_${photoId}.png`);
            if (this.node === null || this.node.destroyed) return;
            if (bytes === null || bytes.byteLength === 0) {
                this.missingPhotoIds.add(photoId);
                return;
            }
            const restored = await capture.loadEncodedImage(bytes, 'image/png');
            if (this.node === null || this.node.destroyed) {
                restored.dispose();
                return;
            }
            const existing = this.photoTextures.get(photoId);
            if (existing !== undefined) {
                existing.dispose();
            }
            this.missingPhotoIds.delete(photoId);
            this.photoTextures.set(photoId, restored);
            this.evictExcessPhotoTextures();
            this.galleryVersion++;
        } catch {
            this.missingPhotoIds.add(photoId);
        } finally {
            this.loadingPhotoIds.delete(photoId);
        }
    }

    private async persistPhotoPngAsync(
        photoId: number,
        captured: CameraCaptureResult,
        storage: StorageService,
    ): Promise<void> {
        try {
            const pngBytes = await captured.encodePng();
            await storage.writeBytes(`photos/shot_${photoId}.png`, pngBytes);
        } catch {
            // Ignore readback/write failures on unsupported mock devices
        }
    }

    private hydrateSavedPhotoTextures(): void {
        if (this.hydratedSavedPhotos) return;
        const save = this.activeSave;
        const pins = save.pinnedFramePhotos;
        for (let i: number = 0; i < pins.length; i++) {
            if (pins[i]! > 0) this.ensurePhotoTextureLoaded(pins[i]!);
        }
        const topCount: number = Math.min(6, save.photos.length);
        for (let i: number = 0; i < topCount; i++) {
            this.ensurePhotoTextureLoaded(save.photos[i]!.id);
        }
        this.hydratedSavedPhotos = true;
    }

    private evictExcessPhotoTextures(): void {
        if (this.photoTextures.size <= FieldPhotoCamera.MAX_CACHED_TEXTURES) return;
        const save = this.activeSave;
        const protectedIds = new Set<number>();
        for (let i: number = 0; i < save.pinnedFramePhotos.length; i++) {
            if (save.pinnedFramePhotos[i]! > 0) protectedIds.add(save.pinnedFramePhotos[i]!);
        }
        const topKeep: number = Math.min(6, save.photos.length);
        for (let i: number = 0; i < topKeep; i++) {
            protectedIds.add(save.photos[i]!.id);
        }
        const toEvict: number[] = [];
        this.photoTextures.forEach((_cap, id) => {
            if (!protectedIds.has(id)) toEvict.push(id);
        });
        for (let i: number = 0; i < toEvict.length && this.photoTextures.size > FieldPhotoCamera.MAX_CACHED_TEXTURES; i++) {
            const id: number = toEvict[i]!;
            const cap = this.photoTextures.get(id);
            if (cap !== undefined) {
                cap.dispose();
                this.photoTextures.delete(id);
            }
        }
    }

    public override update(dt: number): void {
        const safeDt: number = Number.isFinite(dt) && dt > 0.0 ? Math.min(dt, 0.1) : 1.0 / 60.0;
        if (this.shutterFlashTimer > 0.0) this.shutterFlashTimer = Math.max(0.0, this.shutterFlashTimer - safeDt);
        if (this.resultCardTimer > 0.0) this.resultCardTimer = Math.max(0.0, this.resultCardTimer - safeDt);
        if (this.snapCooldown > 0.0) this.snapCooldown = Math.max(0.0, this.snapCooldown - safeDt);

        if (!this.hydratedSavedPhotos) {
            const ready: boolean = this.ranchBuild !== null ? this.ranchBuild.isStorageLoaded : this.wildSaveLoaded;
            if (ready) {
                this.hydrateSavedPhotoTextures();
            }
        }

        const input = ensureGameInputActions(this.node?.scene?.services ?? null);
        if (input === null || input.isCapturingRebind) return;

        // Suppress [J]/[P] while another modal (e.g. Pause Menu) owns the screen
        const blockedByPause: boolean = this.player !== null && this.player.uiOverlayOpen && !this.isBestiaryOpen;

        // [bestiary] (default J) Toggles Field Bestiary & Photo Album anytime
        if (!blockedByPause && input.isActionPressed('bestiary')) {
            this.setBestiaryOpen(!this.isBestiaryOpen);
        }

        // [photoMode] (default P) Toggles Field Photo Camera Mode!
        if (!blockedByPause && input.isActionPressed('photoMode')) {
            if (this.isPhotoMode) {
                this.setPhotoMode(false);
            } else {
                this.setBestiaryOpen(false);
                // Close Ranch Build Tablet cleanly so keys never conflict
                if (this.ranchBuild !== null && this.ranchBuild.isBuildMode) {
                    this.ranchBuild.isBuildMode = false;
                    this.ranchBuild.isDroneMode = false;
                    if (this.player !== null) {
                        this.player.buildModeActive = false;
                        this.player.droneCameraActive = false;
                    }
                }
                this.setPhotoMode(true);
            }
        }

        if (input.isKeyPressed('Escape')) {
            if (this.isPhotoMode) this.setPhotoMode(false);
            if (this.isBestiaryOpen) this.setBestiaryOpen(false);
        }

        // Smooth optical FOV zoom in Photo Mode (syncs BOTH Camera.verticalFov and VehicleChaseCamera.baseFov!)
        if (this.mainCamera !== null) {
            const chase = this.player?.chaseCamera ?? null;
            if (!this.baseFovCaptured) {
                this.baseFov = chase !== null && chase.baseFov > 0.2
                    ? chase.baseFov
                    : (this.mainCamera.verticalFov > 0.2 ? this.mainCamera.verticalFov : 0.96);
                this.baseChaseMaxFov = chase !== null && chase.maxSpeedFov > 0.2 ? chase.maxSpeedFov : 1.22;
                this.baseFovCaptured = true;
            }
            if (this.isPhotoMode) {
                const maxZ: number = this.maxZoom;
                let zoomDelta: number = 0.0;
                if (input.isKeyDown('KeyE') || input.isKeyDown('ArrowUp') || input.isKeyDown('Equal')) zoomDelta += 1.65 * safeDt;
                if (input.isKeyDown('KeyQ') || input.isKeyDown('ArrowDown') || input.isKeyDown('Minus')) zoomDelta -= 1.65 * safeDt;
                const wheel = input.getMouseWheelDelta();
                if (Math.abs(wheel.y) > 0.01) {
                    zoomDelta += (wheel.y < 0.0 ? 0.35 : -0.35);
                }
                this.currentZoom = clamp(this.currentZoom + zoomDelta, 1.0, maxZ);
            } else {
                this.currentZoom += (1.0 - this.currentZoom) * (1.0 - Math.exp(-12.0 * safeDt));
                if (Math.abs(this.currentZoom - 1.0) < 0.005) this.currentZoom = 1.0;
            }
            const targetFov: number = clamp(this.baseFov / Math.max(1.0, this.currentZoom), 0.16, this.baseFov);
            const nextFov: number = this.mainCamera.verticalFov + (targetFov - this.mainCamera.verticalFov) * (1.0 - Math.exp(-14.0 * safeDt));
            this.mainCamera.verticalFov = nextFov;
            if (chase !== null) {
                chase.baseFov = this.isPhotoMode ? targetFov : this.baseFov;
                chase.maxSpeedFov = this.isPhotoMode ? (targetFov + 0.08) : this.baseChaseMaxFov;
            }
        }

        if (!this.isPhotoMode) return;

        // Live autofocus evaluation on every visible dinosaur in frustum
        const evalShot = this.evaluateCurrentViewfinder();
        this.focusValid = evalShot.valid;
        this.focusSpecies = evalShot.species;
        this.focusBehavior = evalShot.behavior;
        this.focusDistance = evalShot.distance;
        this.focusHerdCount = evalShot.herdCount;
        this.focusEstScore = evalShot.score;
        this.focusEstStars = evalShot.stars;
        this.focusHint = evalShot.hint;

        // Right-Click exits First-Person Photo Mode cleanly!
        if (input.isMouseButtonPressed(2)) {
            this.setPhotoMode(false);
            return;
        }

        // Snap photo on Left Click, Space, or Enter!
        const snapPressed: boolean = input.isMouseButtonPressed(0)
            || input.isKeyPressed('Space')
            || input.isKeyPressed('Enter');
        if (snapPressed && this.snapCooldown <= 0.0) {
            this.snapCooldown = 0.45;
            GameAudioManager.playCameraShutter(this.node?.scene?.services ?? null);
            this.capturePhoto(evalShot);
        }
    }

    public setPhotoMode(active: boolean): void {
        this.isPhotoMode = active;
        if (this.player !== null) {
            this.player.photoModeActive = active;
        }
        GameAudioManager.setMixSnapshot(this.node?.scene?.services ?? null, active ? 'photo' : '', 0.22);
        if (active) {
            this.currentZoom = Math.max(1.25, this.currentZoom);
        }
    }

    public getBestiarySummaries(): BestiarySpeciesSummary[] {
        const speciesList: string[] = ['gallimimus', 'triceratops', 'velociraptor'];
        const photos = this.activeSave.photos;
        const out: BestiarySpeciesSummary[] = [];

        for (let s: number = 0; s < speciesList.length; s++) {
            const sp: string = speciesList[s]!;
            let bestStars: number = 0;
            let bestScore: number = 0;
            let count: number = 0;
            const behaviors: string[] = [];
            for (let i: number = 0; i < photos.length; i++) {
                const ph = photos[i]!;
                if (ph.species !== sp) continue;
                count++;
                if (ph.stars > bestStars) bestStars = ph.stars;
                if (ph.score > bestScore) bestScore = ph.score;
                let hasBeh: boolean = false;
                for (let b: number = 0; b < behaviors.length; b++) {
                    if (behaviors[b] === ph.behavior) { hasBeh = true; break; }
                }
                if (!hasBeh) behaviors.push(ph.behavior);
            }
            out.push(new BestiarySpeciesSummary(
                sp,
                dinoDisplayNameForSpecies(sp),
                count > 0,
                bestStars,
                Math.round(bestScore),
                count,
                behaviors,
            ));
        }
        return out;
    }

    private collectSceneDinos(): PhotoCandidate[] {
        const list: PhotoCandidate[] = [];
        // 1. Ranch Sanctuary dinos (`ranch.node`)
        if (this.sanctuary !== null) {
            const rd = this.sanctuary.liveDinos;
            for (let i: number = 0; i < rd.length; i++) {
                const d = rd[i]!;
                if (d.record === null || d.node === null || d.node.destroyed) continue;
                const bh: number = d.record.species === 'triceratops' ? 1.45 : (d.record.species === 'velociraptor' ? 1.10 : 1.55);
                list.push(new PhotoCandidate(d.record.species, d.activity, d.posX, d.posY, d.posZ, bh, false));
            }
        }
        // 2. Wild Field dinos (`main.node`)
        if (this.dinoManager !== null) {
            const wd = this.dinoManager.allDinos;
            for (let i: number = 0; i < wd.length; i++) {
                const ai = wd[i]!;
                if (ai.node === null || ai.node.destroyed || !ai.node.visible) continue;
                const wp = getWorldPos(ai.node);
                const bh: number = ai.species === 'triceratops' ? 1.45 : (ai.species === 'velociraptor' ? 1.10 : 1.55);
                list.push(new PhotoCandidate(ai.species, ai.snapshot.behaviorState, wp.x, wp.y, wp.z, bh, true));
            }
        }
        return list;
    }

    private evaluateCurrentViewfinder(): {
        valid: boolean;
        species: string;
        behavior: string;
        distance: number;
        herdCount: number;
        score: number;
        stars: number;
        isWild: boolean;
        hint: string;
    } {
        const cam = this.mainCamera;
        const camNode = cam?.node ?? null;
        if (cam === null || camNode === null) {
            return { valid: false, species: '', behavior: '', distance: 0, herdCount: 0, score: 0, stars: 0, isWild: false, hint: 'Camera unavailable' };
        }

        const candidates = this.collectSceneDinos();
        if (candidates.length === 0) {
            return { valid: false, species: '', behavior: '', distance: 0, herdCount: 0, score: 0, stars: 0, isWild: false, hint: 'No dinosaurs nearby' };
        }

        // Use Gate Engine's exact Camera.worldToScreen3D projection (100% immune to camera axis conventions!)
        getWorldPos(camNode, this.scratchCamPos);

        const tanHalfV: number = Math.tan(Math.max(0.12, cam.verticalFov) * 0.5);
        const vpW: number = 1600.0;
        const vpH: number = 900.0;

        const scene = this.node?.scene ?? null;
        const phys = scene !== null ? scene.services.find(PhysicsService) : null;
        const world = scene !== null && phys !== null ? phys.getWorld(scene) : null;
        const rigBody = this.player?.vehicle?.vehicleNode?.getComponent(RigidBody3D) ?? null;
        const filter: QueryFilter3D = { mask: -1, includeTriggers: false, ignoreBodyId: rigBody !== null ? rigBody.bodyId : -1 };

        let bestIdx: number = -1;
        let bestCenterScore: number = -1.0;
        let bestDist: number = 0.0;
        let bestCoverage: number = 0.0;
        let framedCount: number = 0;

        for (let i: number = 0; i < candidates.length; i++) {
            const c = candidates[i]!;
            const tx: number = c.x;
            const ty: number = c.y + c.bodyHeight * 0.65;
            const tz: number = c.z;
            this.scratchTargetPos.set(tx, ty, tz);

            const dx: number = tx - this.scratchCamPos.x;
            const dy: number = ty - this.scratchCamPos.y;
            const dz: number = tz - this.scratchCamPos.z;
            const dist: number = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (dist < 1.5 || dist > 95.0) continue;

            const screen = cam.worldToScreen3D(this.scratchTargetPos, vpW, vpH, this.scratchScreenPos);
            if (screen === null || screen.z < 0.0 || screen.z > 1.0) continue;

            const ndcX: number = (screen.x / vpW) * 2.0 - 1.0;
            const ndcY: number = (screen.y / vpH) * 2.0 - 1.0;
            if (Math.abs(ndcX) > 0.88 || Math.abs(ndcY) > 0.84) continue;

            // Optional 3D raycast occlusion check (ignores own Safari Rig; rejects solid walls/cliffs in between!)
            if (world !== null && dist > 3.5) {
                this.scratchRayDir.set(dx / dist, dy / dist, dz / dist);
                const startOffset: number = (this.player !== null && this.player.isSeated) ? 3.5 : 0.65;
                if (dist > startOffset + 2.5) {
                    this.scratchRayOrigin.set(
                        this.scratchCamPos.x + this.scratchRayDir.x * startOffset,
                        this.scratchCamPos.y + this.scratchRayDir.y * startOffset,
                        this.scratchCamPos.z + this.scratchRayDir.z * startOffset,
                    );
                    const hit = world.raycast(this.scratchRayOrigin, this.scratchRayDir, dist - startOffset - 2.0, filter);
                    if (hit !== null && hit.distance > 0.5 && hit.distance < dist - startOffset - 3.2) {
                        continue;
                    }
                }
            }

            framedCount++;
            const offCenter: number = Math.sqrt(ndcX * ndcX + ndcY * ndcY);
            const centerFactor: number = clamp(1.0 - offCenter * 0.95, 0.15, 1.0);
            // Apparent vertical height of dino in viewfinder (Zoom magnifies coverage!)
            const apparentFrac: number = c.bodyHeight / Math.max(0.5, dist * tanHalfV * 2.0);
            const coverageScore: number = clamp(apparentFrac / 0.24, 0.18, 1.0);
            const rank: number = centerFactor * 0.6 + coverageScore * 0.4;
            if (rank > bestCenterScore) {
                bestCenterScore = rank;
                bestIdx = i;
                bestDist = dist;
                bestCoverage = coverageScore;
            }
        }

        if (bestIdx < 0) {
            return { valid: false, species: '', behavior: '', distance: 0, herdCount: 0, score: 0, stars: 0, isWild: false, hint: 'Aim reticle at a dinosaur — [Q/E] Zoom' };
        }

        const subject = candidates[bestIdx]!;
        const behPts: number = behaviorBonusPoints(subject.behavior);
        const framePts: number = Math.round(bestCenterScore * 460.0);
        const herdPts: number = Math.min(220, Math.max(0, framedCount - 1) * 95);
        const wildMult: number = subject.isWild ? 1.20 : 1.0;
        const totalScore: number = clamp(Math.round((framePts + behPts + herdPts) * wildMult), 120, 1000);
        const stars: number = totalScore >= 720 ? 3 : (totalScore >= 440 ? 2 : 1);

        let hint: string = 'GOOD SHOT — [LMB / Space] Snap!';
        if (bestCoverage < 0.40) hint = 'A bit far — Zoom in [E] for higher score!';
        else if (stars === 3) hint = '3-STAR FRAME! Press [LMB / Space] to Snap!';
        else if (stars === 2) hint = 'GREAT 2-STAR SHOT! Press [LMB / Space] to Snap!';

        return {
            valid: true,
            species: subject.species,
            behavior: subject.behavior,
            distance: bestDist,
            herdCount: framedCount,
            score: totalScore,
            stars,
            isWild: subject.isWild,
            hint,
        };
    }

    private capturePhoto(evalShot: {
        valid: boolean;
        species: string;
        behavior: string;
        distance: number;
        herdCount: number;
        score: number;
        stars: number;
        isWild: boolean;
        hint: string;
    }): void {
        this.shutterFlashTimer = 0.20;
        this.resultCardTimer = 4.4;

        if (!evalShot.valid) {
            this.lastPhotoTitle = 'NO DINOSAUR IN FRAME';
            this.lastPhotoDetail = 'Aim at a dinosaur & zoom in [E] before snapping!';
            return;
        }

        const save = this.activeSave;
        const behLabel: string = formatBehaviorLabel(evalShot.behavior);
        const spName: string = dinoDisplayNameForSpecies(evalShot.species);
        const locLabel: string = this.isWildScene ? 'Wild Meadow Reserve' : 'Ranch Valley';

        // Check discovery / new behavior / new personal best bonuses!
        let seenSpecies: boolean = false;
        let seenBehavior: boolean = false;
        let prevBestScore: number = 0;
        for (let i: number = 0; i < save.photos.length; i++) {
            const p = save.photos[i]!;
            if (p.species === evalShot.species) {
                seenSpecies = true;
                if (p.score > prevBestScore) prevBestScore = p.score;
                if (p.behavior === behLabel) seenBehavior = true;
            }
        }

        let rp: number = Math.max(20, Math.round(evalShot.score / 11.0));
        const tags: string[] = [];
        if (!seenSpecies) {
            rp += 65;
            tags.push('NEW SPECIES +65 RP');
        }
        if (!seenBehavior) {
            rp += 35;
            tags.push(`NEW BEHAVIOR +35 RP`);
        }
        if (seenSpecies && evalShot.score > prevBestScore + 25) {
            rp += 25;
            tags.push('NEW BEST +25 RP');
        }
        if (evalShot.herdCount >= 2) {
            tags.push(`HERD x${evalShot.herdCount}`);
        }
        const creditBonus: number = Math.round(rp * 0.6);

        const photoId: number = save.nextNetId++;

        // Capture a real GPU snapshot from the Field Camera (HUD-free, isolated FXAA snapshot pass)
        const captureSvc = this.node?.scene?.services.find(CameraCaptureService) ?? null;
        if (captureSvc !== null) {
            try {
                const captured = captureSvc.capture({
                    camera: this.mainCamera,
                    width: FieldPhotoCamera.PHOTO_CAPTURE_WIDTH,
                    height: FieldPhotoCamera.PHOTO_CAPTURE_HEIGHT,
                    includeUi: false,
                });
                const prev = this.photoTextures.get(photoId);
                if (prev !== undefined) prev.dispose();
                this.missingPhotoIds.delete(photoId);
                this.photoTextures.set(photoId, captured);
                const storage = this.node?.scene?.services.find(StorageService) ?? null;
                if (storage !== null) {
                    void this.persistPhotoPngAsync(photoId, captured, storage);
                }
            } catch {
                // Keep gameplay photo scoring working even if capture fails
            }
        }

        const entry = new SavedPhotoEntry(
            photoId,
            evalShot.species,
            behLabel,
            evalShot.score,
            evalShot.stars,
            rp,
            evalShot.herdCount,
            locLabel,
        );
        save.photos.push(entry);
        // Keep top 24 photos sorted by score
        save.photos.sort((a, b) => b.score - a.score);
        if (save.photos.length > 24) {
            save.photos.length = 24;
        }
        save.researchPoints += rp;
        save.credits += creditBonus;

        // Auto-populate the 4 Safari Lodge Wall Photo Frames with your best distinct shots!
        this.refreshPinnedLodgeFrames(save);
        this.evictExcessPhotoTextures();
        this.galleryVersion++;
        this.persistPhotoSave();

        const starsTxt: string = starString(evalShot.stars);
        this.lastPhotoTitle = `[${starsTxt}] ${spName} — ${behLabel} (${evalShot.score} pts) | +${rp} RP  +${creditBonus} Cr`;
        this.lastPhotoDetail = tags.length > 0
            ? `${tags.join(' | ')} — Pinned to Bestiary & Safari Lodge Gallery!`
            : `Saved to Bestiary Album (${save.photos.length} photos | Total ${Math.round(save.researchPoints)} RP)`;
        this.player?.pushBanner(this.lastPhotoTitle, 4.0);
    }

    private refreshPinnedLodgeFrames(save: RanchSaveData): void {
        // Fill 4 gallery slots with the best shot of each unique species first, then top remaining shots!
        const picked: number[] = [];
        const speciesOrder: string[] = ['gallimimus', 'triceratops', 'velociraptor'];
        for (let s: number = 0; s < speciesOrder.length; s++) {
            for (let i: number = 0; i < save.photos.length; i++) {
                if (save.photos[i]!.species === speciesOrder[s]) {
                    picked.push(save.photos[i]!.id);
                    break;
                }
            }
        }
        for (let i: number = 0; i < save.photos.length && picked.length < 4; i++) {
            const id: number = save.photos[i]!.id;
            let exists: boolean = false;
            for (let k: number = 0; k < picked.length; k++) {
                if (picked[k] === id) { exists = true; break; }
            }
            if (!exists) picked.push(id);
        }
        save.pinnedFramePhotos = [
            picked[0] ?? -1,
            picked[1] ?? -1,
            picked[2] ?? -1,
            picked[3] ?? -1,
        ];
    }

    private persistPhotoSave(): void {
        const storage = this.node?.scene?.services.find(StorageService) ?? null;
        if (storage === null) return;
        const snapshot = cloneRanchSave(this.activeSave);
        void saveRanchToStorage(storage, snapshot);
    }
}
