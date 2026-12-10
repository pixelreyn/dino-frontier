import { BehaviourComponent } from '@engine/component/behaviour_component';
import { Camera } from '@engine/component/camera';
import { HeightfieldCollider3D } from '@engine/component/heightfield_collider_3d';
import { InstancedMesh3D } from '@engine/component/instanced_mesh_3d';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import { RenderDeviceService } from '@engine/render/render_device_service';
import type { RenderDevice, TextureHandle } from '@engine/render/render_resources';
import { getWorldPos } from '../dino_snapshot';
import { ShellGrassMaterial } from '../materials/shell_grass_material';
import { PlayerController } from '../player/player_controller';
import { RanchBuildSystem } from '../ranch/ranch_build_system';
import { RanchSanctuaryManager } from '../ranch/ranch_sanctuary_manager';
import { VehicleManager } from '../managers/vehicle_manager';
import { RANCH_WORLD_HALF } from './ranch_terrain_data';
import { RanchTerrainPhysics } from './ranch_terrain_physics';

const TERRAIN_CELL: number = 1600.0 / 288.0; // Exact 5.5556m cell of ranch_heightfield.bin & chunk_x_z.glb!
const PATCH_STEP: number = TERRAIN_CELL * 0.5; // Exact 2.7778m half-cell (every 2nd vert lands bit-for-bit on terrain vertex!)
const PATCH_QUADS: number = 64; // 64x64 quads = 177.8m x 177.8m carpet around camera (89m radius!)
const PATCH_VERTS_SIDE: number = PATCH_QUADS + 1;
const PATCH_VERT_COUNT: number = PATCH_VERTS_SIDE * PATCH_VERTS_SIDE;
const PATCH_INDEX_COUNT: number = PATCH_QUADS * PATCH_QUADS * 6;

const PATTERN_SIZE: number = 256;
const TRAMPLE_SIZE: number = 128;
const TRAMPLE_WORLD_SIZE: number = 80.0; // 0.625m per texel around player/Rig (40m radius!)
const TRAMPLE_TEXEL_SIZE: number = TRAMPLE_WORLD_SIZE / TRAMPLE_SIZE;

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : (v > hi ? hi : v);
}

/**
 * Dino Frontier — Stylized Multi-Layer Shell-Textured Grass Carpet + Live Trample Trails.
 *
 * Renders an entire lush 133m x 133m meadow carpet around the active camera in **1 single
 * GPU-instanced draw call** (`InstancedMesh3D` x 14 shells) with:
 * - Exact 1:1 half-cell conformity to `ranch_heightfield.bin` (zero floating/buried grass!)
 * - Clean automatic road, water, cliff, Lodge, Garage & Holding Pad masking
 * - Biome-reactive emerald meadow vs golden savanna tip tints
 * - Sweeping dual-wave wind shear, root AO, sun-grazed rim sheen & real-time Gate shadow reception
 * - Live rolling 128x128 `trampleMap` for persistent Safari Rig tire ruts, Wrangler footsteps & Ranch dinos!
 */
@serializable()
export class RanchShellGrass extends BehaviourComponent {
    @property({ group: 'Shells', min: 6, max: 20, step: 1, tooltip: 'Number of extruded grass shells (1 draw call total).' })
    public shellCount: number = 16;

    @property({ group: 'Shells', min: 0.15, max: 0.85, step: 0.02, tooltip: 'Maximum lush grass blade height in meters.' })
    public maxGrassHeight: number = 0.54;

    @property({ group: 'Shells', min: 0.10, max: 0.60, step: 0.02, tooltip: 'World-space blade clump pattern frequency.' })
    public bladeScale: number = 0.24;

    @property({ group: 'Shells', min: 24.0, max: 80.0, step: 2.0, tooltip: 'Distance from camera where grass begins tapering down (m).' })
    public fadeStart: number = 46.0;

    @property({ group: 'Shells', min: 40.0, max: 110.0, step: 2.0, tooltip: 'Distance from camera where grass blends seamlessly into terrain (m).' })
    public fadeEnd: number = 86.0;

    @property({ group: 'Trample', min: 1.5, max: 10.0, step: 0.5, tooltip: 'Seconds for trampled tire ruts & footsteps to spring back up.' })
    public trampleRecoverySeconds: number = 4.5;

    @property({ group: 'Mesh', tooltip: 'Sibling or target InstancedMesh3D component using shell_grass.material.' })
    public shellMesh: InstancedMesh3D | null = null;

    // Reusable CPU buffers for zero-GC patch regeneration
    @skipSerialize() private positions: Float32Array = new Float32Array(PATCH_VERT_COUNT * 3);
    @skipSerialize() private normals: Float32Array = new Float32Array(PATCH_VERT_COUNT * 3);
    @skipSerialize() private uvs: Float32Array = new Float32Array(PATCH_VERT_COUNT * 2);
    @skipSerialize() private colors: Float32Array = new Float32Array(PATCH_VERT_COUNT * 4);
    @skipSerialize() private indices: Uint32Array = new Uint32Array(PATCH_INDEX_COUNT);
    @skipSerialize() private indicesBuilt: boolean = false;

    @skipSerialize() private snappedOriginX: number = 1e9;
    @skipSerialize() private snappedOriginZ: number = 1e9;
    @skipSerialize() private builtWithBinaryHf: boolean = false;
    @skipSerialize() private shellsConfigured: boolean = false;

    // Procedural GPU textures
    @skipSerialize() private ownedDevice: RenderDevice | null = null;
    @skipSerialize() private grassPatternTex: TextureHandle | null = null;
    @skipSerialize() private trampleTex: TextureHandle | null = null;
    @skipSerialize() private texturesBoundToMat: ShellGrassMaterial | null = null;

    // Rolling 128x128 CPU trample trail grid (float buffers for silky decay + u8 upload buffer)
    @skipSerialize() private trampleCrush: Float32Array = new Float32Array(TRAMPLE_SIZE * TRAMPLE_SIZE);
    @skipSerialize() private trampleDark: Float32Array = new Float32Array(TRAMPLE_SIZE * TRAMPLE_SIZE);
    @skipSerialize() private trampleDirX: Float32Array = new Float32Array(TRAMPLE_SIZE * TRAMPLE_SIZE);
    @skipSerialize() private trampleDirZ: Float32Array = new Float32Array(TRAMPLE_SIZE * TRAMPLE_SIZE);
    @skipSerialize() private trampleRgba: Uint8Array = new Uint8Array(TRAMPLE_SIZE * TRAMPLE_SIZE * 4);
    @skipSerialize() private trampleCellX: number = 0;
    @skipSerialize() private trampleCellZ: number = 0;
    @skipSerialize() private trampleInit: boolean = false;
    @skipSerialize() private trampleUploadToggle: boolean = false;
    @skipSerialize() private prevRigX: number = 0.0;
    @skipSerialize() private prevRigZ: number = 0.0;
    @skipSerialize() private hasPrevRig: boolean = false;
    @skipSerialize() private prevPlayerX: number = 0.0;
    @skipSerialize() private prevPlayerZ: number = 0.0;
    @skipSerialize() private hasPrevPlayer: boolean = false;

    // Cached scene references (resolved lazily)
    @skipSerialize() private cachedCamera: Camera | null = null;
    @skipSerialize() private cachedPlayer: PlayerController | null = null;
    @skipSerialize() private cachedVehicleMgr: VehicleManager | null = null;
    @skipSerialize() private cachedSanctuary: RanchSanctuaryManager | null = null;
    @skipSerialize() private cachedRanchBuild: RanchBuildSystem | null = null;
    @skipSerialize() private readonly scratchPos: Vector3 = new Vector3();

    public override awake(): void {
        this.bindSceneHeightfield();
        this.ensureIndices();
    }

    public override onEnable(): void {
        this.bindSceneHeightfield();
        this.ensureIndices();
        this.ensureGpuTextures();
        this.configureShellInstances();
        this.rebuildPatchCenteredAt(-12.0, -290.0, true);
    }

    public override prepareEditorPreview(): Promise<string> | null {
        this.ensureGpuTextures();
        const mesh = this.resolveShellMesh();
        if (mesh === null) return null;
        return mesh.materialReady().then(() => {
            this.bindMaterialTextures(false);
            return '';
        }, () => {
            this.bindMaterialTextures(false);
            return '';
        });
    }

    public override onEditorPreview(): void {
        const hf = this.bindSceneHeightfield();
        if (hf !== null && hf.dataAsset.length > 0) {
            RanchTerrainPhysics.binaryReady = true;
        }
        this.ensureIndices();
        this.ensureGpuTextures();
        this.shellsConfigured = false;
        this.configureShellInstances();
        this.bindMaterialTextures(false);
        this.uploadEditorPreviewClearances();
        this.rebuildPatchCenteredAt(-18.0, -290.0, true);
    }

    public override onEditorPreviewRelease(): void {
        this.releaseOwnedTextures();
    }

    public override onDisable(): void {
        this.releaseOwnedTextures();
    }

    protected override releaseResources(): void {
        this.releaseOwnedTextures();
    }

    public override update(dt: number): void {
        const safeDt: number = Number.isFinite(dt) && dt > 0.0 ? Math.min(dt, 0.1) : 1.0 / 60.0;
        this.resolveRefs();
        this.ensureGpuTextures();
        this.configureShellInstances();

        const mesh = this.resolveShellMesh();
        if (mesh === null) return;

        // Bind procedural grassPattern + trampleMap once ShellGrassMaterial finishes async loading!
        this.bindMaterialTextures(true);

        // Determine active camera / actor focus center in world XZ
        let focusX: number = -12.0;
        let focusZ: number = -290.0;
        if (this.cachedCamera !== null && this.cachedCamera.node !== null && !this.cachedCamera.node.destroyed) {
            const cp = getWorldPos(this.cachedCamera.node, this.scratchPos);
            focusX = cp.x;
            focusZ = cp.z;
        } else if (this.cachedPlayer !== null && this.cachedPlayer.node !== null) {
            const pp = getWorldPos(this.cachedPlayer.node, this.scratchPos);
            focusX = pp.x;
            focusZ = pp.z;
        }

        // Re-snap terrain-conformed base patch ONLY when focus crosses a 5.556m terrain cell boundary or binary HF finishes loading!
        const binReady: boolean = RanchTerrainPhysics.isBinaryHeightfieldReady();
        const forceRebuild: boolean = binReady && !this.builtWithBinaryHf;
        this.rebuildPatchCenteredAt(focusX, focusZ, forceRebuild);

        // Step live interactive trample trail grid (Safari Rig wheels + Wrangler boots + Ranch dinos!)
        this.stepTrampleMap(safeDt, focusX, focusZ);
    }

    private resolveShellMesh(): InstancedMesh3D | null {
        if (this.shellMesh !== null && !this.shellMesh.destroyed) return this.shellMesh;
        if (this.node !== null) {
            this.shellMesh = this.node.getComponent(InstancedMesh3D);
        }
        return this.shellMesh;
    }

    private bindSceneHeightfield(): HeightfieldCollider3D | null {
        if (RanchTerrainPhysics.activeHeightfield !== null && !RanchTerrainPhysics.activeHeightfield.destroyed) {
            return RanchTerrainPhysics.activeHeightfield;
        }
        const scene = this.node?.scene ?? null;
        if (scene === null) return null;
        for (let i: number = 0; i < scene.roots.length; i++) {
            const hf = scene.roots[i]!.getComponent(HeightfieldCollider3D);
            if (hf !== null) {
                RanchTerrainPhysics.activeHeightfield = hf;
                return hf;
            }
        }
        return null;
    }

    private resolveRefs(): void {
        const scene = this.node?.scene ?? null;
        if (scene === null) return;
        if (this.cachedCamera === null || this.cachedCamera.destroyed) {
            for (let i: number = 0; i < scene.roots.length; i++) {
                const c = this.findCamera(scene.roots[i]!);
                if (c !== null) { this.cachedCamera = c; break; }
            }
        }
        if (this.cachedPlayer === null || this.cachedPlayer.destroyed) {
            for (let i: number = 0; i < scene.roots.length; i++) {
                const p = this.findPlayer(scene.roots[i]!);
                if (p !== null) { this.cachedPlayer = p; break; }
            }
        }
        if (this.cachedVehicleMgr === null || this.cachedVehicleMgr.destroyed) {
            for (let i: number = 0; i < scene.roots.length; i++) {
                const v = this.findVehicleMgr(scene.roots[i]!);
                if (v !== null) { this.cachedVehicleMgr = v; break; }
            }
        }
        if (this.cachedSanctuary === null || this.cachedSanctuary.destroyed) {
            for (let i: number = 0; i < scene.roots.length; i++) {
                const s = this.findSanctuary(scene.roots[i]!);
                if (s !== null) { this.cachedSanctuary = s; break; }
            }
        }
        if (this.cachedRanchBuild === null || this.cachedRanchBuild.destroyed) {
            for (let i: number = 0; i < scene.roots.length; i++) {
                const rb = this.findRanchBuild(scene.roots[i]!);
                if (rb !== null) { this.cachedRanchBuild = rb; break; }
            }
        }
    }

    private findRanchBuild(n: Node): RanchBuildSystem | null {
        const rb = n.getComponent(RanchBuildSystem);
        if (rb !== null) return rb;
        for (let i: number = 0; i < n.children.length; i++) {
            const sub = this.findRanchBuild(n.children[i]!);
            if (sub !== null) return sub;
        }
        return null;
    }

    private findCamera(n: Node): Camera | null {
        const c = n.getComponent(Camera);
        if (c !== null && c.isMain) return c;
        for (let i: number = 0; i < n.children.length; i++) {
            const sub = this.findCamera(n.children[i]!);
            if (sub !== null) return sub;
        }
        return null;
    }

    private findPlayer(n: Node): PlayerController | null {
        const p = n.getComponent(PlayerController);
        if (p !== null) return p;
        for (let i: number = 0; i < n.children.length; i++) {
            const sub = this.findPlayer(n.children[i]!);
            if (sub !== null) return sub;
        }
        return null;
    }

    private findVehicleMgr(n: Node): VehicleManager | null {
        const v = n.getComponent(VehicleManager);
        if (v !== null) return v;
        for (let i: number = 0; i < n.children.length; i++) {
            const sub = this.findVehicleMgr(n.children[i]!);
            if (sub !== null) return sub;
        }
        return null;
    }

    private findSanctuary(n: Node): RanchSanctuaryManager | null {
        const s = n.getComponent(RanchSanctuaryManager);
        if (s !== null) return s;
        for (let i: number = 0; i < n.children.length; i++) {
            const sub = this.findSanctuary(n.children[i]!);
            if (sub !== null) return sub;
        }
        return null;
    }

    private ensureIndices(): void {
        if (this.indicesBuilt) return;
        this.indicesBuilt = true;
        let ptr: number = 0;
        for (let rz: number = 0; rz < PATCH_QUADS; rz++) {
            for (let cx: number = 0; cx < PATCH_QUADS; cx++) {
                const i00: number = rz * PATCH_VERTS_SIDE + cx;
                const i10: number = i00 + 1;
                const i01: number = i00 + PATCH_VERTS_SIDE;
                const i11: number = i01 + 1;
                // Exact same (0,0)->(1,1) diagonal split as world-terrain-gen.mjs & HeightfieldCollider3D!
                this.indices[ptr++] = i00;
                this.indices[ptr++] = i11;
                this.indices[ptr++] = i10;
                this.indices[ptr++] = i00;
                this.indices[ptr++] = i01;
                this.indices[ptr++] = i11;
            }
        }
    }

    private configureShellInstances(): void {
        const mesh = this.resolveShellMesh();
        if (mesh === null || this.shellsConfigured) return;
        const count: number = Math.max(6, Math.min(20, Math.round(this.shellCount)));
        mesh.castShadows = false;
        mesh.receiveShadows = true;
        mesh.setInstanceCapacity(count);
        mesh.setInstanceCount(count);
        for (let i: number = 0; i < count; i++) {
            // Draw shells top-down (highest -> lowest) so hardware Early-Z rejects lower shells behind upper blades.
            const layer: number = count - 1 - i;
            const lin: number = (layer + 1) / count;
            const h: number = Math.pow(lin, 1.08);
            mesh.setInstanceTransformRaw(i, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0);
            mesh.setInstanceColor(i, h, layer / count, 0.0, 1.0);
        }
        this.shellsConfigured = true;
    }

    private ensureGpuTextures(): void {
        if (this.grassPatternTex !== null && this.trampleTex !== null) return;
        const rds = this.services.find(RenderDeviceService);
        if (rds === null) return;
        const device = rds.device;
        this.ownedDevice = device;

        // 1. Synthesize tileable 256x256 multi-blade stylized grass tuft heightfield texture once!
        const patPixels = this.generateGrassPatternRgba(PATTERN_SIZE);
        const patTex = device.createTexture({
            width: PATTERN_SIZE,
            height: PATTERN_SIZE,
            format: 'rgba8unorm',
            sampled: true,
            renderTarget: false,
        });
        device.writeTexture({
            texture: patTex,
            data: patPixels,
            x: 0,
            y: 0,
            width: PATTERN_SIZE,
            height: PATTERN_SIZE,
            bytesPerRow: PATTERN_SIZE * 4,
        });
        this.grassPatternTex = patTex;

        // 2. Create 128x128 rolling interactive trample trail texture (neutral bend 0.5, 0 crush)
        for (let i: number = 0; i < TRAMPLE_SIZE * TRAMPLE_SIZE; i++) {
            const o: number = i * 4;
            this.trampleRgba[o] = 0;
            this.trampleRgba[o + 1] = 128;
            this.trampleRgba[o + 2] = 0;
            this.trampleRgba[o + 3] = 128;
        }
        const trTex = device.createTexture({
            width: TRAMPLE_SIZE,
            height: TRAMPLE_SIZE,
            format: 'rgba8unorm',
            sampled: true,
            renderTarget: false,
        });
        device.writeTexture({
            texture: trTex,
            data: this.trampleRgba,
            x: 0,
            y: 0,
            width: TRAMPLE_SIZE,
            height: TRAMPLE_SIZE,
            bytesPerRow: TRAMPLE_SIZE * 4,
        });
        this.trampleTex = trTex;
    }

    private bindMaterialTextures(trampleActive: boolean): void {
        const mesh = this.resolveShellMesh();
        if (mesh === null || this.grassPatternTex === null || this.trampleTex === null || this.ownedDevice === null) return;
        const mat = mesh.material;
        if (!(mat instanceof ShellGrassMaterial)) return;

        // Keep designer-tuned properties synced smoothly to material uniforms
        mat.grassParams.set(this.maxGrassHeight, this.bladeScale, this.fadeStart, this.fadeEnd);
        if (!trampleActive) {
            mat.trampleBounds.set(0.0, 0.0, 1.0 / TRAMPLE_WORLD_SIZE, 0.0);
        }

        if (this.texturesBoundToMat === mat) return;
        mat.bindings = {
            uniforms: mat.bindings.uniforms,
            textures: [
                { name: 'grassPattern', texture: this.grassPatternTex },
                { name: 'trampleMap', texture: this.trampleTex },
            ],
            samplers: mat.bindings.samplers,
        };
        mat.setSampler('grassPattern', {
            minFilter: 'linear',
            magFilter: 'linear',
            wrapU: 'repeat',
            wrapV: 'repeat',
        }, this.ownedDevice);
        mat.setSampler('trampleMap', {
            minFilter: 'linear',
            magFilter: 'linear',
            wrapU: 'clamp',
            wrapV: 'clamp',
        }, this.ownedDevice);
        this.texturesBoundToMat = mat;
    }

    private releaseOwnedTextures(): void {
        if (this.ownedDevice !== null) {
            if (this.grassPatternTex !== null) {
                this.ownedDevice.destroyTexture(this.grassPatternTex);
                this.grassPatternTex = null;
            }
            if (this.trampleTex !== null) {
                this.ownedDevice.destroyTexture(this.trampleTex);
                this.trampleTex = null;
            }
        }
        this.texturesBoundToMat = null;
        this.ownedDevice = null;
    }

    /**
     * Deterministically generates a seamless tileable 256x256 stylized grass tuft heightfield:
     * - R: primary sharp tapered blade/tuft heights (0..1)
     * - G: secondary staggered blade/tuft heights for dual rotated anti-tiling lookup
     * - B: organic lush meadow clump fullness envelope
     * - A: subtle per-blade color micro-variation
     */
    private generateGrassPatternRgba(size: number): Uint8Array {
        const count: number = size * size;
        const chR = new Float32Array(count);
        const chG = new Float32Array(count);
        const out = new Uint8Array(count * 4);

        let rng: number = 48271913;
        const nextRand = (): number => {
            rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
            return rng / 4294967296.0;
        };

        // Stamp chunky, painterly splayed multi-blade tufts (broad silhouettes — ZERO salt-and-pepper static!)
        const stampTuftClusters = (buf: Float32Array, clusterCount: number): void => {
            for (let c: number = 0; c < clusterCount; c++) {
                const cx: number = nextRand() * size;
                const cy: number = nextRand() * size;
                const baseAngle: number = nextRand() * Math.PI * 2.0;
                const subBlades: number = 2 + Math.floor(nextRand() * 2); // 2-3 splayed blades per tuft
                const clusterPeak: number = 0.42 + Math.pow(nextRand(), 0.75) * 0.58;
                for (let s: number = 0; s < subBlades; s++) {
                    const ang: number = baseAngle + (s * 2.15) + (nextRand() - 0.5) * 0.55;
                    const splay: number = 2.2 + nextRand() * 3.8;
                    const bx: number = cx + Math.cos(ang) * splay;
                    const by: number = cy + Math.sin(ang) * splay;
                    // Anti-flicker painterly grass blade cross-section (~4.1-7.1px -> crisp tufts without sub-pixel camera shimmer!)
                    const rx: number = 4.1 + nextRand() * 3.0;
                    const ry: number = rx * (0.46 + nextRand() * 0.20);
                    const cosA: number = Math.cos(-ang);
                    const sinA: number = Math.sin(-ang);
                    const peak: number = clamp(clusterPeak * (0.82 + nextRand() * 0.24), 0.35, 1.0);
                    const ir: number = Math.ceil(rx + 1.0);
                    const ix0: number = Math.floor(bx);
                    const iy0: number = Math.floor(by);
                    for (let dy: number = -ir; dy <= ir; dy++) {
                        const py: number = ((iy0 + dy) % size + size) % size;
                        const fy: number = (iy0 + dy + 0.5) - by;
                        for (let dx: number = -ir; dx <= ir; dx++) {
                            const px: number = ((ix0 + dx) % size + size) % size;
                            const fx: number = (ix0 + dx + 0.5) - bx;
                            const lx: number = (fx * cosA - fy * sinA) / rx;
                            const ly: number = (fx * sinA + fy * cosA) / ry;
                            const d: number = Math.sqrt(lx * lx + ly * ly);
                            if (d < 1.0) {
                                // Crisp pointed cone taper so shells carve sharp individual stylized grass tips!
                                const h: number = peak * Math.pow(1.0 - d, 0.98);
                                const idx: number = py * size + px;
                                if (h > buf[idx]!) buf[idx] = h;
                            }
                        }
                    }
                }
            }
        };

        stampTuftClusters(chR, 380);
        stampTuftClusters(chG, 320);

        const twoPi: number = Math.PI * 2.0;
        for (let y: number = 0; y < size; y++) {
            const ty: number = (y / size) * twoPi;
            for (let x: number = 0; x < size; x++) {
                const tx: number = (x / size) * twoPi;
                const idx: number = y * size + x;
                // Smooth broad painterly clump fullness & gentle tonal variation (zero per-pixel static!)
                const clump: number = 0.66
                    + 0.22 * Math.sin(tx * 2.0 + ty * 2.0) * Math.cos(ty * 3.0 - tx * 1.0)
                    + 0.12 * Math.sin(tx * 4.0 - ty * 3.0);
                const micro: number = 0.50
                    + 0.36 * Math.sin(tx * 3.0 + ty * 4.0) * Math.cos(tx * 2.0 - ty * 5.0);

                const o: number = idx * 4;
                out[o] = Math.round(clamp(chR[idx]!, 0.0, 1.0) * 255.0);
                out[o + 1] = Math.round(clamp(chG[idx]!, 0.0, 1.0) * 255.0);
                out[o + 2] = Math.round(clamp(clump, 0.28, 1.0) * 255.0);
                out[o + 3] = Math.round(clamp(micro, 0.0, 1.0) * 255.0);
            }
        }
        return out;
    }

    /** Computes clean grass coverage (0..1), biome dryness (0..1), and lush height scale at (wx, wz). */
    private evaluateGrassVertex(wx: number, wz: number, wy: number, slope: number): { mask: number; dry: number; heightMult: number } {
        // Hard cutoff outside world bounds or in/near water
        if (Math.abs(wx) > RANCH_WORLD_HALF - 16.0 || Math.abs(wz) > RANCH_WORLD_HALF - 16.0 || wy < 0.28) {
            return { mask: 0.0, dry: 0.0, heightMult: 0.0 };
        }

        // Suppress grass cleanly on steep rock embankments (> ~22 deg)
        if (slope > 0.40) {
            return { mask: 0.0, dry: 0.4, heightMult: 0.0 };
        }
        const slopeFade: number = slope > 0.24 ? clamp(1.0 - (slope - 0.24) / 0.16, 0.0, 1.0) : 1.0;

        // Strictly INTERIOR rotated footprint cutouts (shrunk inward so zero bald ring ever extends outside stone slabs!
        // Tight perimeter trimming to the exact slab edge is handled at 0.625m precision by stampBuiltClearancesIntoRgba.)
        // Safari Lodge (-26, -328, yaw +0.12, local X [-9..9], Z [-6..8.6])
        {
            const dx: number = wx - (-26.0);
            const dz: number = wz - (-328.0);
            const c: number = Math.cos(-0.12);
            const s: number = Math.sin(-0.12);
            const lx: number = dx * c + dz * s;
            const lz: number = -dx * s + dz * c;
            if (lx > -7.2 && lx < 7.2 && lz > -4.2 && lz < 6.8) return { mask: 0.0, dry: 0.0, heightMult: 0.0 };
        }
        // Safari Garage Bay (28, -326, yaw -0.14, local 14x16)
        {
            const dx: number = wx - 28.0;
            const dz: number = wz - (-326.0);
            const c: number = Math.cos(0.14);
            const s: number = Math.sin(0.14);
            const lx: number = dx * c + dz * s;
            const lz: number = -dx * s + dz * c;
            if (lx > -5.2 && lx < 5.2 && lz > -6.2 && lz < 6.2) return { mask: 0.0, dry: 0.0, heightMult: 0.0 };
        }
        // Holding Pad interior (54, -298, dynamically sized to tier — shrunk inward by 1.8m!)
        const padTier: number = this.cachedRanchBuild !== null ? this.cachedRanchBuild.saveData.holdingPadTier : 1;
        const padInnerR: number = (padTier >= 3 ? 16.0 : (padTier === 2 ? 10.2 : 6.2)) - 1.8;
        if (Math.hypot(wx - 54.0, wz + 298.0) < padInnerR) return { mask: 0.0, dry: 0.0, heightMult: 0.0 };

        // Sample 5-point surface footprint so grass smoothly feathers at dirt roads & creek shorelines!
        const sC: number = RanchTerrainPhysics.sampleSurfaceCode(wx, wz);
        if (sC === 1 || sC === 3 || sC === 5) {
            return { mask: 0.0, dry: 0.2, heightMult: 0.0 };
        }
        const edgeProbe: number = 3.2;
        let blockedNeighbors: number = 0;
        const s1: number = RanchTerrainPhysics.sampleSurfaceCode(wx + edgeProbe, wz);
        const s2: number = RanchTerrainPhysics.sampleSurfaceCode(wx - edgeProbe, wz);
        const s3: number = RanchTerrainPhysics.sampleSurfaceCode(wx, wz + edgeProbe);
        const s4: number = RanchTerrainPhysics.sampleSurfaceCode(wx, wz - edgeProbe);
        if (s1 === 1 || s1 === 3 || s1 === 5) blockedNeighbors++;
        if (s2 === 1 || s2 === 3 || s2 === 5) blockedNeighbors++;
        if (s3 === 1 || s3 === 3 || s3 === 5) blockedNeighbors++;
        if (s4 === 1 || s4 === 3 || s4 === 5) blockedNeighbors++;
        const roadEdgeFade: number = blockedNeighbors === 0 ? 1.0 : clamp(1.0 - blockedNeighbors * 0.28, 0.18, 0.72);

        const wing: number = RanchTerrainPhysics.sampleWingCode(wx, wz);
        let mask: number = 1.0;
        let dry: number = 0.08;
        let heightMult: number = 0.72; // Encoded * 1.4 in VS -> ~1.0x

        if (sC === 4) {
            // Dry sandy savanna / mesa ground gets sparse golden tufts
            mask = wing === 2 ? 0.45 : 0.30;
            dry = 0.90;
            heightMult = 0.46;
        } else if (sC === 2) {
            // Muddy cypress basin shoreline gets rich emerald marsh grass
            mask = 0.88;
            dry = 0.0;
            heightMult = 0.82;
        } else {
            // Lush grass surface customized per biome wing
            if (wing === 0) {
                // Homestead Plateau: neat cozy ranch lawn
                mask = 0.96;
                dry = 0.06;
                heightMult = 0.68;
            } else if (wing === 1) {
                // Sunlit Creek Meadow: tall lush emerald savanna meadow!
                mask = 1.0;
                dry = 0.04;
                heightMult = 0.86;
            } else if (wing === 2) {
                // Red-Rock Mesa: sun-warmed golden steppe grass
                mask = 0.76;
                dry = 0.78;
                heightMult = 0.58;
            } else if (wing === 3) {
                // Misty Cypress Basin: deep emerald damp grass
                mask = 0.98;
                dry = 0.0;
                heightMult = 0.82;
            } else {
                // Caldera / Rim
                mask = 0.72;
                dry = 0.45;
                heightMult = 0.62;
            }
        }

        // Gentle feathering near water edge (0.28m..1.0m elevation)
        const waterFade: number = wy < 1.0 ? clamp((wy - 0.28) / 0.72, 0.0, 1.0) : 1.0;
        const finalMask: number = clamp(mask * slopeFade * roadEdgeFade * waterFade, 0.0, 1.0);
        return { mask: finalMask, dry, heightMult };
    }

    private rebuildPatchCenteredAt(focusX: number, focusZ: number, force: boolean): void {
        const mesh = this.resolveShellMesh();
        if (mesh === null) return;

        // Snap center to exact integer multiples of TERRAIN_CELL (5.5556m) with 2-cell (11.1m) hysteresis
        // so tiny back-and-forth camera motion never ping-pongs mesh geometry rebuilds!
        const snapX: number = Math.round(focusX / TERRAIN_CELL) * TERRAIN_CELL;
        const snapZ: number = Math.round(focusZ / TERRAIN_CELL) * TERRAIN_CELL;
        if (!force && Math.abs(snapX - this.snappedOriginX) < TERRAIN_CELL * 1.9 && Math.abs(snapZ - this.snappedOriginZ) < TERRAIN_CELL * 1.9) {
            return;
        }

        this.snappedOriginX = snapX;
        this.snappedOriginZ = snapZ;
        this.builtWithBinaryHf = RanchTerrainPhysics.isBinaryHeightfieldReady();

        const halfPatch: number = PATCH_QUADS * PATCH_STEP * 0.5;
        const startX: number = snapX - halfPatch;
        const startZ: number = snapZ - halfPatch;
        const eps: number = PATCH_STEP;

        let minY: number = 1e9;
        let maxY: number = -1e9;

        for (let rz: number = 0; rz < PATCH_VERTS_SIDE; rz++) {
            const wz: number = startZ + rz * PATCH_STEP;
            for (let cx: number = 0; cx < PATCH_VERTS_SIDE; cx++) {
                const wx: number = startX + cx * PATCH_STEP;
                const wy: number = RanchTerrainPhysics.sampleHeight(wx, wz);

                const hL: number = RanchTerrainPhysics.sampleHeight(wx - eps, wz);
                const hR: number = RanchTerrainPhysics.sampleHeight(wx + eps, wz);
                const hD: number = RanchTerrainPhysics.sampleHeight(wx, wz - eps);
                const hU: number = RanchTerrainPhysics.sampleHeight(wx, wz + eps);
                const gx: number = (hR - hL) / (2.0 * eps);
                const gz: number = (hU - hD) / (2.0 * eps);
                const slope: number = Math.sqrt(gx * gx + gz * gz);
                const invN: number = 1.0 / Math.sqrt(gx * gx + 1.0 + gz * gz);
                const nx: number = -gx * invN;
                const ny: number = invN;
                const nz: number = -gz * invN;

                const evalV = this.evaluateGrassVertex(wx, wz, wy, slope);

                if (wy < minY) minY = wy;
                if (wy > maxY) maxY = wy;

                const vi: number = rz * PATCH_VERTS_SIDE + cx;
                const p3: number = vi * 3;
                this.positions[p3] = wx;
                this.positions[p3 + 1] = wy;
                this.positions[p3 + 2] = wz;

                this.normals[p3] = nx;
                this.normals[p3 + 1] = ny;
                this.normals[p3 + 2] = nz;

                const p2: number = vi * 2;
                this.uvs[p2] = wx * 0.25;
                this.uvs[p2 + 1] = wz * 0.25;

                const p4: number = vi * 4;
                this.colors[p4] = evalV.mask;
                this.colors[p4 + 1] = evalV.dry;
                this.colors[p4 + 2] = evalV.heightMult;
                this.colors[p4 + 3] = 1.0;
            }
        }

        const bounds = {
            min: new Vector3(startX - 2.0, minY - 2.0, startZ - 2.0),
            max: new Vector3(startX + PATCH_QUADS * PATCH_STEP + 2.0, maxY + 3.0, startZ + PATCH_QUADS * PATCH_STEP + 2.0),
        };
        mesh.setGeometry({
            positions: this.positions,
            indices: this.indices,
            normals: this.normals,
            uvs: this.uvs,
            colors: this.colors,
            bounds,
        });
        mesh.setLocalBounds(bounds);
    }

    private stepTrampleMap(dt: number, focusX: number, focusZ: number): void {
        if (this.trampleTex === null || this.ownedDevice === null) return;
        const mesh = this.resolveShellMesh();
        const mat = mesh !== null ? mesh.material : null;
        if (!(mat instanceof ShellGrassMaterial)) return;

        // Center trample grid on active player / Safari Rig snapped to integer texels (zero scroll blur!)
        let anchorX: number = focusX;
        let anchorZ: number = focusZ;
        const rigNode = this.cachedVehicleMgr?.rigNode ?? null;
        const player = this.cachedPlayer;
        if (player !== null && player.isSeated && rigNode !== null) {
            const rp = getWorldPos(rigNode, this.scratchPos);
            anchorX = rp.x;
            anchorZ = rp.z;
        } else if (player !== null && player.node !== null) {
            const pp = getWorldPos(player.node, this.scratchPos);
            anchorX = pp.x;
            anchorZ = pp.z;
        }

        const nextCellX: number = Math.round(anchorX / TRAMPLE_TEXEL_SIZE);
        const nextCellZ: number = Math.round(anchorZ / TRAMPLE_TEXEL_SIZE);
        let gridShifted: boolean = false;
        if (!this.trampleInit) {
            this.trampleCellX = nextCellX;
            this.trampleCellZ = nextCellZ;
            this.trampleInit = true;
            gridShifted = true;
        } else if (nextCellX !== this.trampleCellX || nextCellZ !== this.trampleCellZ) {
            this.shiftTrampleGrid(nextCellX - this.trampleCellX, nextCellZ - this.trampleCellZ);
            this.trampleCellX = nextCellX;
            this.trampleCellZ = nextCellZ;
            gridShifted = true;
        }

        const originX: number = this.trampleCellX * TRAMPLE_TEXEL_SIZE;
        const originZ: number = this.trampleCellZ * TRAMPLE_TEXEL_SIZE;

        // Smoothly spring crushed grass back up over `trampleRecoverySeconds`
        const decay: number = dt / Math.max(1.0, this.trampleRecoverySeconds);
        const totalCells: number = TRAMPLE_SIZE * TRAMPLE_SIZE;
        for (let i: number = 0; i < totalCells; i++) {
            const c: number = this.trampleCrush[i]!;
            if (c > 0.001) {
                const nc: number = c - decay;
                this.trampleCrush[i] = nc > 0.0 ? nc : 0.0;
            }
            const d: number = this.trampleDark[i]!;
            if (d > 0.001) {
                const nd: number = d - decay * 0.72;
                this.trampleDark[i] = nd > 0.0 ? nd : 0.0;
            }
        }

        // 1. Stamp Safari Rig twin tire tracks + belly wake!
        if (rigNode !== null && !rigNode.destroyed) {
            const rp = getWorldPos(rigNode, this.scratchPos);
            const mvx: number = this.hasPrevRig ? (rp.x - this.prevRigX) : 0.0;
            const mvz: number = this.hasPrevRig ? (rp.z - this.prevRigZ) : 0.0;
            const q = rigNode.transform.rotation;
            // Rig forward (+Z) and right (+X) rotated by chassis quaternion
            const fwdX: number = 2.0 * (q.x * q.z + q.w * q.y);
            const fwdZ: number = 1.0 - 2.0 * (q.x * q.x + q.y * q.y);
            const rightX: number = 1.0 - 2.0 * (q.y * q.y + q.z * q.z);
            const rightZ: number = 2.0 * (q.x * q.z - q.w * q.y);

            // 4 wheel tracks (distinct crisp twin tire ruts — capped at 0.88 so 1.0 stays reserved for hard structure clearance!)
            const trackW: number = 0.92;
            const wheelBase: number = 1.38;
            this.stampTrample(originX, originZ, rp.x + rightX * trackW + fwdX * wheelBase, rp.z + rightZ * trackW + fwdZ * wheelBase, 0.72, 0.86, 0.72, mvx, mvz);
            this.stampTrample(originX, originZ, rp.x - rightX * trackW + fwdX * wheelBase, rp.z - rightZ * trackW + fwdZ * wheelBase, 0.72, 0.86, 0.72, mvx, mvz);
            this.stampTrample(originX, originZ, rp.x + rightX * trackW - fwdX * wheelBase, rp.z + rightZ * trackW - fwdZ * wheelBase, 0.75, 0.88, 0.76, mvx, mvz);
            this.stampTrample(originX, originZ, rp.x - rightX * trackW - fwdX * wheelBase, rp.z - rightZ * trackW - fwdZ * wheelBase, 0.75, 0.88, 0.76, mvx, mvz);
            this.prevRigX = rp.x;
            this.prevRigZ = rp.z;
            this.hasPrevRig = true;
        }

        // 2. Stamp On-Foot Wrangler parting footsteps
        if (player !== null && !player.isSeated && player.node !== null) {
            const pp = getWorldPos(player.node, this.scratchPos);
            const mvx: number = this.hasPrevPlayer ? (pp.x - this.prevPlayerX) : 0.0;
            const mvz: number = this.hasPrevPlayer ? (pp.z - this.prevPlayerZ) : 0.0;
            this.stampTrample(originX, originZ, pp.x, pp.z, 0.92, 0.82, 0.36, mvx, mvz);
            this.prevPlayerX = pp.x;
            this.prevPlayerZ = pp.z;
            this.hasPrevPlayer = true;
        }

        // 3. Stamp nearby Ranch Dinosaurs (Pip, Clover & delivered sanctuary residents!)
        const sanct = this.cachedSanctuary;
        if (sanct !== null) {
            const dinos = sanct.liveDinos;
            for (let i: number = 0; i < dinos.length; i++) {
                const d = dinos[i]!;
                const dx: number = d.posX - originX;
                const dz: number = d.posZ - originZ;
                if (Math.abs(dx) < TRAMPLE_WORLD_SIZE * 0.48 && Math.abs(dz) < TRAMPLE_WORLD_SIZE * 0.48) {
                    const rad: number = d.record !== null && d.record.species === 'triceratops' ? 1.55 : 0.95;
                    this.stampTrample(originX, originZ, d.posX, d.posZ, rad, 0.78, 0.32, Math.sin(d.yaw), Math.cos(d.yaw));
                }
            }
        }

        // Upload packed RGBA8 trample texture atomically with trampleBounds (NEVER update trampleBounds on a skipped
        // frame — that caused a 1-frame texel shift flicker whenever the camera/player crossed 0.625m!)
        this.trampleUploadToggle = !this.trampleUploadToggle;
        if (!gridShifted && !this.trampleUploadToggle) return;
        mat.trampleBounds.set(originX, originZ, 1.0 / TRAMPLE_WORLD_SIZE, 1.0);

        for (let i: number = 0; i < totalCells; i++) {
            const o: number = i * 4;
            this.trampleRgba[o] = Math.round(clamp(this.trampleDark[i]!, 0.0, 1.0) * 255.0);
            this.trampleRgba[o + 1] = Math.round(clamp(this.trampleDirX[i]! * 0.5 + 0.5, 0.0, 1.0) * 255.0);
            this.trampleRgba[o + 2] = Math.round(clamp(this.trampleCrush[i]!, 0.0, 0.90) * 255.0);
            this.trampleRgba[o + 3] = Math.round(clamp(this.trampleDirZ[i]! * 0.5 + 0.5, 0.0, 1.0) * 255.0);
        }

        // 4. Stamp hard 255 clearance onto placed Watering Holes, Feeders & Drivable Gate concrete thresholds
        //    (writes directly into upload RGBA so dynamic trample never interferes & zero grass clips water/concrete!)
        this.stampBuiltClearancesIntoRgba(originX, originZ);

        this.ownedDevice.writeTexture({
            texture: this.trampleTex,
            data: this.trampleRgba,
            x: 0,
            y: 0,
            width: TRAMPLE_SIZE,
            height: TRAMPLE_SIZE,
            bytesPerRow: TRAMPLE_SIZE * 4,
        });
    }

    private uploadEditorPreviewClearances(): void {
        if (this.trampleTex === null || this.ownedDevice === null) return;
        const mesh = this.resolveShellMesh();
        const mat = mesh !== null ? mesh.material : null;
        if (!(mat instanceof ShellGrassMaterial)) return;
        for (let i: number = 0; i < TRAMPLE_SIZE * TRAMPLE_SIZE; i++) {
            const o: number = i * 4;
            this.trampleRgba[o] = 0;
            this.trampleRgba[o + 1] = 128;
            this.trampleRgba[o + 2] = 0;
            this.trampleRgba[o + 3] = 128;
        }
        // Center Scene View clearance texture on Homestead plaza (128m span covers Lodge, Garage, Holding Pad & Starter Paddock!)
        const previewSize: number = 140.0;
        const origX: number = -2.0;
        const origZ: number = -304.0;
        this.stampStaticLandmarksRgba(origX, origZ, previewSize, 1);
        // Starter Paddock preview watering hole (-58, -271) & east gate (-40, -274)
        this.stampClearCircleRgba(origX, origZ, -58.0, -271.0, 3.75, previewSize);
        this.stampClearCircleRgba(origX, origZ, -48.0, -278.0, 2.05, previewSize);
        this.stampClearBoxRgba(origX, origZ, -40.0, -274.0, 0.0, 1.0, 5.45, 1.55, previewSize);
        mat.trampleBounds.set(origX, origZ, 1.0 / previewSize, 1.0);
        this.ownedDevice.writeTexture({
            texture: this.trampleTex,
            data: this.trampleRgba,
            x: 0,
            y: 0,
            width: TRAMPLE_SIZE,
            height: TRAMPLE_SIZE,
            bytesPerRow: TRAMPLE_SIZE * 4,
        });
    }

    private stampStaticLandmarksRgba(originX: number, originZ: number, worldSpan: number, padTier: number): void {
        // 1. Safari Lodge: exact rotated stone foundation (-26, -328, yaw +0.12, local X [-9..9], Z [-6..8.6] -> center offset +1.3Z)
        const lSin: number = Math.sin(0.12);
        const lCos: number = Math.cos(0.12);
        const lodgeCx: number = -26.0 + lSin * 1.3;
        const lodgeCz: number = -328.0 + lCos * 1.3;
        this.stampClearBoxRgba(originX, originZ, lodgeCx, lodgeCz, lCos, -lSin, 9.15, 7.45, worldSpan);

        // 2. Safari Garage Bay: exact rotated 14m x 16m concrete slab (28, -326, yaw -0.14)
        const gSin: number = Math.sin(-0.14);
        const gCos: number = Math.cos(-0.14);
        this.stampClearBoxRgba(originX, originZ, 28.0, -326.0, gCos, -gSin, 7.15, 8.15, worldSpan);

        // 3. Quarantine Holding Pad: exact octagonal pad radius for active tier (6.2m / 10.2m / 16.0m)
        const padR: number = padTier >= 3 ? 16.25 : (padTier === 2 ? 10.45 : 6.45);
        this.stampClearCircleRgba(originX, originZ, 54.0, -298.0, padR, worldSpan);
    }

    private stampClearCircleRgba(
        originX: number,
        originZ: number,
        wx: number,
        wz: number,
        radius: number,
        worldSpan: number = TRAMPLE_WORLD_SIZE,
    ): void {
        const halfW: number = worldSpan * 0.5 + radius;
        if (Math.abs(wx - originX) > halfW || Math.abs(wz - originZ) > halfW) return;
        const texelSize: number = worldSpan / TRAMPLE_SIZE;
        const fx: number = ((wx - originX) / worldSpan + 0.5) * TRAMPLE_SIZE;
        const fz: number = ((wz - originZ) / worldSpan + 0.5) * TRAMPLE_SIZE;
        const rTex: number = radius / texelSize;
        const minX: number = Math.max(0, Math.floor(fx - rTex));
        const maxX: number = Math.min(TRAMPLE_SIZE - 1, Math.ceil(fx + rTex));
        const minZ: number = Math.max(0, Math.floor(fz - rTex));
        const maxZ: number = Math.min(TRAMPLE_SIZE - 1, Math.ceil(fz + rTex));
        const r2: number = rTex * rTex;
        for (let z: number = minZ; z <= maxZ; z++) {
            const dz: number = (z + 0.5) - fz;
            const row: number = z * TRAMPLE_SIZE;
            for (let x: number = minX; x <= maxX; x++) {
                const dx: number = (x + 0.5) - fx;
                if (dx * dx + dz * dz <= r2) {
                    this.trampleRgba[(row + x) * 4 + 2] = 255;
                }
            }
        }
    }

    private stampClearBoxRgba(
        originX: number,
        originZ: number,
        cx: number,
        cz: number,
        dirX: number,
        dirZ: number,
        halfLen: number,
        halfThick: number,
        worldSpan: number = TRAMPLE_WORLD_SIZE,
    ): void {
        const boundR: number = Math.sqrt(halfLen * halfLen + halfThick * halfThick);
        const halfW: number = worldSpan * 0.5 + boundR;
        if (Math.abs(cx - originX) > halfW || Math.abs(cz - originZ) > halfW) return;
        const perpX: number = -dirZ;
        const perpZ: number = dirX;
        const minX: number = Math.max(0, Math.floor((((cx - boundR - originX) / worldSpan) + 0.5) * TRAMPLE_SIZE));
        const maxX: number = Math.min(TRAMPLE_SIZE - 1, Math.ceil((((cx + boundR - originX) / worldSpan) + 0.5) * TRAMPLE_SIZE));
        const minZ: number = Math.max(0, Math.floor((((cz - boundR - originZ) / worldSpan) + 0.5) * TRAMPLE_SIZE));
        const maxZ: number = Math.min(TRAMPLE_SIZE - 1, Math.ceil((((cz + boundR - originZ) / worldSpan) + 0.5) * TRAMPLE_SIZE));
        for (let z: number = minZ; z <= maxZ; z++) {
            const wz: number = originZ + ((z + 0.5) / TRAMPLE_SIZE - 0.5) * worldSpan;
            const dz: number = wz - cz;
            const row: number = z * TRAMPLE_SIZE;
            for (let x: number = minX; x <= maxX; x++) {
                const wx: number = originX + ((x + 0.5) / TRAMPLE_SIZE - 0.5) * worldSpan;
                const dx: number = wx - cx;
                const along: number = Math.abs(dx * dirX + dz * dirZ);
                const across: number = Math.abs(dx * perpX + dz * perpZ);
                if (along <= halfLen && across <= halfThick) {
                    this.trampleRgba[(row + x) * 4 + 2] = 255;
                }
            }
        }
    }

    private stampBuiltClearancesIntoRgba(originX: number, originZ: number): void {
        const rb = this.cachedRanchBuild;
        const padTier: number = rb !== null ? rb.saveData.holdingPadTier : 1;

        // 0. Exact tight rotated footprints for Safari Lodge, Garage Bay & active-tier Holding Pad!
        this.stampStaticLandmarksRgba(originX, originZ, TRAMPLE_WORLD_SIZE, padTier);

        if (rb === null) return;
        const save = rb.saveData;

        // 1. Watering holes & feeders: keep water basins and troughs 100% grass-free!
        for (let i: number = 0; i < save.props.length; i++) {
            const pr = save.props[i]!;
            if (pr.indoor) continue;
            if (pr.itemId === 'water_s') this.stampClearCircleRgba(originX, originZ, pr.x, pr.z, 3.75);
            else if (pr.itemId === 'water_m') this.stampClearCircleRgba(originX, originZ, pr.x, pr.z, 6.75);
            else if (pr.itemId === 'water_l') this.stampClearCircleRgba(originX, originZ, pr.x, pr.z, 11.35);
            else if (pr.itemId === 'feeder_herb') this.stampClearCircleRgba(originX, originZ, pr.x, pr.z, 2.05);
            else if (pr.itemId === 'feeder_carn') this.stampClearCircleRgba(originX, originZ, pr.x, pr.z, 1.70);
        }

        // 2. Drivable Gate concrete thresholds: crisp 10.6m x 2.2m clearance along every gate span!
        for (let i: number = 0; i < save.segments.length; i++) {
            const seg = save.segments[i]!;
            if (!seg.isGate) continue;
            let paX: number = 0.0;
            let paZ: number = 0.0;
            let pbX: number = 0.0;
            let pbZ: number = 0.0;
            let foundA: boolean = false;
            let foundB: boolean = false;
            for (let j: number = 0; j < save.posts.length; j++) {
                const p = save.posts[j]!;
                if (p.netId === seg.postA) { paX = p.x; paZ = p.z; foundA = true; }
                if (p.netId === seg.postB) { pbX = p.x; pbZ = p.z; foundB = true; }
            }
            if (!foundA || !foundB) continue;
            const dx: number = pbX - paX;
            const dz: number = pbZ - paZ;
            const len: number = Math.sqrt(dx * dx + dz * dz);
            if (len < 8.0) continue;
            this.stampClearBoxRgba(
                originX,
                originZ,
                (paX + pbX) * 0.5,
                (paZ + pbZ) * 0.5,
                dx / len,
                dz / len,
                5.45,
                1.55,
            );
        }
    }

    private shiftTrampleGrid(shiftX: number, shiftZ: number): void {
        if (Math.abs(shiftX) >= TRAMPLE_SIZE || Math.abs(shiftZ) >= TRAMPLE_SIZE) {
            this.trampleCrush.fill(0.0);
            this.trampleDark.fill(0.0);
            this.trampleDirX.fill(0.0);
            this.trampleDirZ.fill(0.0);
            return;
        }
        const zStart: number = shiftZ >= 0 ? 0 : TRAMPLE_SIZE - 1;
        const zEnd: number = shiftZ >= 0 ? TRAMPLE_SIZE : -1;
        const zStep: number = shiftZ >= 0 ? 1 : -1;
        const xStart: number = shiftX >= 0 ? 0 : TRAMPLE_SIZE - 1;
        const xEnd: number = shiftX >= 0 ? TRAMPLE_SIZE : -1;
        const xStep: number = shiftX >= 0 ? 1 : -1;

        for (let z: number = zStart; z !== zEnd; z += zStep) {
            const srcZ: number = z + shiftZ;
            const zValid: boolean = srcZ >= 0 && srcZ < TRAMPLE_SIZE;
            const dstRow: number = z * TRAMPLE_SIZE;
            const srcRow: number = srcZ * TRAMPLE_SIZE;
            for (let x: number = xStart; x !== xEnd; x += xStep) {
                const srcX: number = x + shiftX;
                const dstIdx: number = dstRow + x;
                if (zValid && srcX >= 0 && srcX < TRAMPLE_SIZE) {
                    const srcIdx: number = srcRow + srcX;
                    this.trampleCrush[dstIdx] = this.trampleCrush[srcIdx]!;
                    this.trampleDark[dstIdx] = this.trampleDark[srcIdx]!;
                    this.trampleDirX[dstIdx] = this.trampleDirX[srcIdx]!;
                    this.trampleDirZ[dstIdx] = this.trampleDirZ[srcIdx]!;
                } else {
                    this.trampleCrush[dstIdx] = 0.0;
                    this.trampleDark[dstIdx] = 0.0;
                    this.trampleDirX[dstIdx] = 0.0;
                    this.trampleDirZ[dstIdx] = 0.0;
                }
            }
        }
    }

    private stampTrample(
        originX: number,
        originZ: number,
        wx: number,
        wz: number,
        radius: number,
        crushStrength: number,
        darkStrength: number,
        moveX: number,
        moveZ: number,
    ): void {
        const fx: number = ((wx - originX) / TRAMPLE_WORLD_SIZE + 0.5) * TRAMPLE_SIZE;
        const fz: number = ((wz - originZ) / TRAMPLE_WORLD_SIZE + 0.5) * TRAMPLE_SIZE;
        const rTex: number = radius / TRAMPLE_TEXEL_SIZE;
        const minX: number = Math.max(0, Math.floor(fx - rTex));
        const maxX: number = Math.min(TRAMPLE_SIZE - 1, Math.ceil(fx + rTex));
        const minZ: number = Math.max(0, Math.floor(fz - rTex));
        const maxZ: number = Math.min(TRAMPLE_SIZE - 1, Math.ceil(fz + rTex));

        const mvLen: number = Math.sqrt(moveX * moveX + moveZ * moveZ);
        const hasMove: boolean = mvLen > 0.01;
        const mdx: number = hasMove ? (moveX / mvLen) : 0.0;
        const mdz: number = hasMove ? (moveZ / mvLen) : 0.0;

        for (let z: number = minZ; z <= maxZ; z++) {
            const dz: number = (z + 0.5) - fz;
            const row: number = z * TRAMPLE_SIZE;
            for (let x: number = minX; x <= maxX; x++) {
                const dx: number = (x + 0.5) - fx;
                const dist: number = Math.sqrt(dx * dx + dz * dz);
                if (dist >= rTex) continue;
                const falloff: number = 1.0 - dist / rTex;
                const smooth: number = falloff * falloff * (3.0 - 2.0 * falloff);
                const idx: number = row + x;

                const c: number = crushStrength * smooth;
                if (c > this.trampleCrush[idx]!) {
                    this.trampleCrush[idx] = c;
                    // Push grass radially outward from contact center + slightly along travel direction
                    const invD: number = dist > 0.05 ? (1.0 / dist) : 0.0;
                    const bx: number = dx * invD * 0.7 + mdx * 0.3;
                    const bz: number = dz * invD * 0.7 + mdz * 0.3;
                    const bl: number = Math.sqrt(bx * bx + bz * bz);
                    if (bl > 1e-3) {
                        this.trampleDirX[idx] = bx / bl;
                        this.trampleDirZ[idx] = bz / bl;
                    }
                }
                const d: number = darkStrength * smooth;
                if (d > this.trampleDark[idx]!) {
                    this.trampleDark[idx] = d;
                }
            }
        }
    }
}
