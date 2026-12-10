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

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : (v > hi ? hi : v);
}

/**
 * Binds the exact 289x289 (5.56m spacing, 1:1 visual-mesh vertex match!) native binary
 * `HeightfieldCollider3D` (`ranch_heightfield.bin`) on `RanchTerrainRoot`, and provides O(1)
 * exact triangulated height, slope, biome wing, and surface queries for Build Mode,
 * GPU Foliage Scatter, and Dino AI — zero hill collision dips or buried foliage!
 */
@serializable()
export class RanchTerrainPhysics extends BehaviourComponent {
    @property({ group: 'Terrain', tooltip: 'Native HeightfieldCollider3D sibling backed by ranch_heightfield.bin.' })
    public heightfield: HeightfieldCollider3D | null = null;

    @skipSerialize() public static activeHeightfield: HeightfieldCollider3D | null = null;
    @skipSerialize() public static binaryReady: boolean = false;
    @skipSerialize() private populated: boolean = false;

    public static isBinaryHeightfieldReady(): boolean {
        const liveHf = RanchTerrainPhysics.activeHeightfield;
        if (liveHf === null || liveHf.destroyed || !RanchTerrainPhysics.binaryReady) return false;
        const data = liveHf.heightfieldData;
        return data !== null && data.rows >= 64 && (data.maxHeight - data.minHeight) > 0.5;
    }

    public static sampleHeight(x: number, z: number): number {
        const liveHf = RanchTerrainPhysics.activeHeightfield;
        if (liveHf !== null && !liveHf.destroyed && RanchTerrainPhysics.binaryReady) {
            const data = liveHf.heightfieldData;
            if (data !== null && data.rows >= 64 && (data.maxHeight - data.minHeight) > 0.5) {
                return data.sampleHeight(x, z);
            }
        }
        const n: number = RANCH_HF_GRID;
        const fx: number = clamp(((x + RANCH_WORLD_HALF) / RANCH_WORLD_SIZE) * (n - 1), 0.0, n - 1.0001);
        const fz: number = clamp(((z + RANCH_WORLD_HALF) / RANCH_WORLD_SIZE) * (n - 1), 0.0, n - 1.0001);
        const ix: number = Math.floor(fx);
        const iz: number = Math.floor(fz);
        const u: number = fx - ix;
        const v: number = fz - iz;
        const row0: number = iz * n + ix;
        const row1: number = (iz + 1) * n + ix;
        const h00: number = RANCH_HEIGHTS[row0] ?? 0.0;
        const h10: number = RANCH_HEIGHTS[row0 + 1] ?? h00;
        const h01: number = RANCH_HEIGHTS[row1] ?? h00;
        const h11: number = RANCH_HEIGHTS[row1 + 1] ?? h00;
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
        const n: number = RANCH_HF_GRID;
        const ix: number = clamp(Math.round(((x + RANCH_WORLD_HALF) / RANCH_WORLD_SIZE) * (n - 1)), 0, n - 1);
        const iz: number = clamp(Math.round(((z + RANCH_WORLD_HALF) / RANCH_WORLD_SIZE) * (n - 1)), 0, n - 1);
        return RANCH_WINGS[iz * n + ix] ?? 0;
    }

    public static sampleWing(x: number, z: number): string {
        return RANCH_WING_NAMES[RanchTerrainPhysics.sampleWingCode(x, z)] ?? 'homestead';
    }

    public static sampleSurfaceCode(x: number, z: number): number {
        const n: number = RANCH_HF_GRID;
        const ix: number = clamp(Math.round(((x + RANCH_WORLD_HALF) / RANCH_WORLD_SIZE) * (n - 1)), 0, n - 1);
        const iz: number = clamp(Math.round(((z + RANCH_WORLD_HALF) / RANCH_WORLD_SIZE) * (n - 1)), 0, n - 1);
        return RANCH_SURFACES[iz * n + ix] ?? 0;
    }

    public static sampleSurface(x: number, z: number): string {
        return RANCH_SURFACE_NAMES[RanchTerrainPhysics.sampleSurfaceCode(x, z)] ?? 'grass';
    }

    public override awake(): void {
        RanchTerrainPhysics.binaryReady = false;
        this.populated = false;
        this.populateHeightfield();
    }

    public override onEnable(): void {
        this.populateHeightfield();
    }

    public override onEditorPreview(): void {
        this.populated = false;
        this.populateHeightfield();
        // Phase 1 prepareEditorPreview() already finished loading HeightfieldCollider3D.dataAsset!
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

        // If backed by native 289x289 `ranch_heightfield.bin` dataAsset, await dataReady() cleanly!
        if (hf.dataAsset.length > 0) {
            if (!this.populated) {
                this.populated = true;
                void this.awaitBinaryHeightfield(hf);
            }
            return;
        }
        if (this.populated) return;
        const count: number = RANCH_HF_GRID * RANCH_HF_GRID;
        const buf = new Float32Array(count);
        for (let i: number = 0; i < count; i++) {
            buf[i] = RANCH_HEIGHTS[i] ?? 0.0;
        }
        hf.setHeights(RANCH_HF_GRID, RANCH_HF_GRID, RANCH_HF_CELL_SIZE, RANCH_HF_CELL_SIZE, buf, true);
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
