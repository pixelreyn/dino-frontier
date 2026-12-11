import { BehaviourComponent } from '@engine/component/behaviour_component';
import { HeightfieldCollider3D } from '@engine/component/heightfield_collider_3d';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import {
    RANCH_HEIGHTS,
    RANCH_HF_CELL_SIZE,
    RANCH_HF_GRID,
    RANCH_SURFACE_NAMES,
    RANCH_SURFACES,
    RANCH_WING_NAMES,
    RANCH_WINGS,
    RANCH_WORLD_HALF,
    RANCH_WORLD_SIZE,
} from './ranch_terrain_data';
import {
    SUNLIT_MEADOW_HEIGHTS,
    SUNLIT_MEADOW_HF_CELL_SIZE,
    SUNLIT_MEADOW_HF_GRID,
    SUNLIT_MEADOW_SURFACE_NAMES,
    SUNLIT_MEADOW_SURFACES,
    SUNLIT_MEADOW_WING_NAMES,
    SUNLIT_MEADOW_WINGS,
    SUNLIT_MEADOW_WORLD_HALF,
    SUNLIT_MEADOW_WORLD_SIZE,
} from './sunlit_meadow_terrain_data';

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : (v > hi ? hi : v);
}

/**
 * Generalized world heightfield & terrain-metadata provider supporting BOTH
 * Ranch Valley (`ranch.node`) and Expedition Destination 1 (`main.node` / `sunlit_meadow`).
 * Binds each scene's 289x289 native GTHF binary heightfield and provides O(1)
 * exact height, slope, wing/zone, and surface queries for Build Mode, Grass/Wildflowers, and AI!
 */
@serializable()
export class RanchTerrainPhysics extends BehaviourComponent {
    @property({ group: 'Terrain', tooltip: 'Native HeightfieldCollider3D sibling backed by GTHF .bin.' })
    public heightfield: HeightfieldCollider3D | null = null;

    @property({ group: 'Terrain', options: ['ranch', 'sunlit_meadow'], tooltip: 'Active world metadata dataset.' })
    public worldId: string = 'ranch';

    @skipSerialize() public static activeHeightfield: HeightfieldCollider3D | null = null;
    @skipSerialize() public static activeWorldId: string = 'ranch';
    @skipSerialize() public static binaryReady: boolean = false;
    @skipSerialize() private populated: boolean = false;

    public static hasActiveTerrain(): boolean {
        const liveHf = RanchTerrainPhysics.activeHeightfield;
        return liveHf !== null && !liveHf.destroyed;
    }

    public static isBinaryHeightfieldReady(): boolean {
        const liveHf = RanchTerrainPhysics.activeHeightfield;
        if (liveHf === null || liveHf.destroyed || !RanchTerrainPhysics.binaryReady) return false;
        const data = liveHf.heightfieldData;
        return data !== null && data.rows >= 64 && (data.maxHeight - data.minHeight) > 0.5;
    }

    public static sampleHeightOrZero(x: number, z: number): number {
        if (!RanchTerrainPhysics.hasActiveTerrain()) return 0.0;
        return RanchTerrainPhysics.sampleHeight(x, z);
    }

    public static sampleHeight(x: number, z: number): number {
        const liveHf = RanchTerrainPhysics.activeHeightfield;
        if (liveHf !== null && !liveHf.destroyed && RanchTerrainPhysics.binaryReady) {
            const data = liveHf.heightfieldData;
            if (data !== null && data.rows >= 64 && (data.maxHeight - data.minHeight) > 0.5) {
                return data.sampleHeight(x, z);
            }
        }
        const isExp: boolean = RanchTerrainPhysics.activeWorldId === 'sunlit_meadow';
        const n: number = isExp ? SUNLIT_MEADOW_HF_GRID : RANCH_HF_GRID;
        const half: number = isExp ? SUNLIT_MEADOW_WORLD_HALF : RANCH_WORLD_HALF;
        const size: number = isExp ? SUNLIT_MEADOW_WORLD_SIZE : RANCH_WORLD_SIZE;
        const heights: readonly number[] = isExp ? SUNLIT_MEADOW_HEIGHTS : RANCH_HEIGHTS;
        const fx: number = clamp(((x + half) / size) * (n - 1), 0.0, n - 1.0001);
        const fz: number = clamp(((z + half) / size) * (n - 1), 0.0, n - 1.0001);
        const ix: number = Math.floor(fx);
        const iz: number = Math.floor(fz);
        const u: number = fx - ix;
        const v: number = fz - iz;
        const row0: number = iz * n + ix;
        const row1: number = (iz + 1) * n + ix;
        const h00: number = heights[row0] ?? 0.0;
        const h10: number = heights[row0 + 1] ?? h00;
        const h01: number = heights[row1] ?? h00;
        const h11: number = heights[row1 + 1] ?? h00;
        if (u >= v) {
            return h00 + (h10 - h00) * u + (h11 - h10) * v;
        }
        return h00 + (h11 - h01) * u + (h01 - h00) * v;
    }

    public static sampleSlope(x: number, z: number): number {
        const eps: number = 4.0;
        const hL: number = RanchTerrainPhysics.sampleHeight(x - eps, z);
        const hR: number = RanchTerrainPhysics.sampleHeight(x + eps, z);
        const hD: number = RanchTerrainPhysics.sampleHeight(x, z - eps);
        const hU: number = RanchTerrainPhysics.sampleHeight(x, z + eps);
        const dx: number = (hR - hL) / (2.0 * eps);
        const dz: number = (hU - hD) / (2.0 * eps);
        return Math.sqrt(dx * dx + dz * dz);
    }

    public static sampleWingCode(x: number, z: number): number {
        const isExp: boolean = RanchTerrainPhysics.activeWorldId === 'sunlit_meadow';
        const n: number = isExp ? SUNLIT_MEADOW_HF_GRID : RANCH_HF_GRID;
        const half: number = isExp ? SUNLIT_MEADOW_WORLD_HALF : RANCH_WORLD_HALF;
        const size: number = isExp ? SUNLIT_MEADOW_WORLD_SIZE : RANCH_WORLD_SIZE;
        const wings: readonly number[] = isExp ? SUNLIT_MEADOW_WINGS : RANCH_WINGS;
        const ix: number = clamp(Math.round(((x + half) / size) * (n - 1)), 0, n - 1);
        const iz: number = clamp(Math.round(((z + half) / size) * (n - 1)), 0, n - 1);
        return wings[iz * n + ix] ?? 0;
    }

    public static sampleWing(x: number, z: number): string {
        const names: readonly string[] = RanchTerrainPhysics.activeWorldId === 'sunlit_meadow'
            ? SUNLIT_MEADOW_WING_NAMES
            : RANCH_WING_NAMES;
        return names[RanchTerrainPhysics.sampleWingCode(x, z)] ?? 'homestead';
    }

    public static sampleSurfaceCode(x: number, z: number): number {
        const isExp: boolean = RanchTerrainPhysics.activeWorldId === 'sunlit_meadow';
        const n: number = isExp ? SUNLIT_MEADOW_HF_GRID : RANCH_HF_GRID;
        const half: number = isExp ? SUNLIT_MEADOW_WORLD_HALF : RANCH_WORLD_HALF;
        const size: number = isExp ? SUNLIT_MEADOW_WORLD_SIZE : RANCH_WORLD_SIZE;
        const surfs: readonly number[] = isExp ? SUNLIT_MEADOW_SURFACES : RANCH_SURFACES;
        const ix: number = clamp(Math.round(((x + half) / size) * (n - 1)), 0, n - 1);
        const iz: number = clamp(Math.round(((z + half) / size) * (n - 1)), 0, n - 1);
        return surfs[iz * n + ix] ?? 0;
    }

    public static sampleSurface(x: number, z: number): string {
        const names: readonly string[] = RanchTerrainPhysics.activeWorldId === 'sunlit_meadow'
            ? SUNLIT_MEADOW_SURFACE_NAMES
            : RANCH_SURFACE_NAMES;
        return names[RanchTerrainPhysics.sampleSurfaceCode(x, z)] ?? 'grass';
    }

    public static isWaterSurface(x: number, z: number): boolean {
        return RanchTerrainPhysics.sampleSurfaceCode(x, z) === 3;
    }

    /**
     * Checks whether (x, z) is on water or within `padMeters` of a water cell on the 12.5m surface table,
     * keeping AI herds cleanly on dry meadow banks instead of wading onto shallow pond surfaces.
     */
    public static isNearWater(x: number, z: number, padMeters: number = 6.5): boolean {
        if (RanchTerrainPhysics.sampleSurfaceCode(x, z) === 3) return true;
        if (padMeters <= 0.1) return false;
        if (RanchTerrainPhysics.sampleSurfaceCode(x + padMeters, z) === 3) return true;
        if (RanchTerrainPhysics.sampleSurfaceCode(x - padMeters, z) === 3) return true;
        if (RanchTerrainPhysics.sampleSurfaceCode(x, z + padMeters) === 3) return true;
        if (RanchTerrainPhysics.sampleSurfaceCode(x, z - padMeters) === 3) return true;
        const d: number = padMeters * 0.72;
        if (RanchTerrainPhysics.sampleSurfaceCode(x + d, z + d) === 3) return true;
        if (RanchTerrainPhysics.sampleSurfaceCode(x - d, z + d) === 3) return true;
        if (RanchTerrainPhysics.sampleSurfaceCode(x + d, z - d) === 3) return true;
        if (RanchTerrainPhysics.sampleSurfaceCode(x - d, z - d) === 3) return true;
        return false;
    }

    public override awake(): void {
        RanchTerrainPhysics.activeWorldId = this.worldId;
        RanchTerrainPhysics.binaryReady = false;
        this.populated = false;
        this.populateHeightfield();
    }

    public override onEnable(): void {
        RanchTerrainPhysics.activeWorldId = this.worldId;
        this.populateHeightfield();
    }

    public override onEditorPreview(): void {
        RanchTerrainPhysics.activeWorldId = this.worldId;
        this.populated = false;
        this.populateHeightfield();
        if (this.heightfield !== null && this.heightfield.dataAsset.length > 0) {
            RanchTerrainPhysics.binaryReady = true;
        }
    }

    public override onDisable(): void {
        if (RanchTerrainPhysics.activeHeightfield === this.heightfield) {
            RanchTerrainPhysics.activeHeightfield = null;
            RanchTerrainPhysics.binaryReady = false;
        }
    }

    public override onEditorPreviewRelease(): void {
        if (RanchTerrainPhysics.activeHeightfield === this.heightfield) {
            RanchTerrainPhysics.activeHeightfield = null;
            RanchTerrainPhysics.binaryReady = false;
        }
    }

    private populateHeightfield(): void {
        let hf = this.heightfield;
        if (hf === null && this.node !== null) {
            hf = this.node.getComponent(HeightfieldCollider3D);
            this.heightfield = hf;
        }
        if (hf === null) return;
        RanchTerrainPhysics.activeHeightfield = hf;
        RanchTerrainPhysics.activeWorldId = this.worldId;

        if (hf.dataAsset.length > 0) {
            if (!this.populated) {
                this.populated = true;
                void this.awaitBinaryHeightfield(hf);
            }
            return;
        }
        if (this.populated) return;
        const isExp: boolean = this.worldId === 'sunlit_meadow';
        const grid: number = isExp ? SUNLIT_MEADOW_HF_GRID : RANCH_HF_GRID;
        const cell: number = isExp ? SUNLIT_MEADOW_HF_CELL_SIZE : RANCH_HF_CELL_SIZE;
        const heights: readonly number[] = isExp ? SUNLIT_MEADOW_HEIGHTS : RANCH_HEIGHTS;
        const count: number = grid * grid;
        const buf = new Float32Array(count);
        for (let i: number = 0; i < count; i++) {
            buf[i] = heights[i] ?? 0.0;
        }
        hf.setHeights(grid, grid, cell, cell, buf, true);
        RanchTerrainPhysics.binaryReady = true;
        this.populated = true;
    }

    private async awaitBinaryHeightfield(hf: HeightfieldCollider3D): Promise<void> {
        try {
            await hf.dataReady();
            if (this.node !== null && !this.node.destroyed && RanchTerrainPhysics.activeHeightfield === hf) {
                RanchTerrainPhysics.binaryReady = true;
            }
        } catch {
            // Fallback heights remain active
        }
    }
}
