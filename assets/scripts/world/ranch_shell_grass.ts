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
import { WildflowerGrassMaterial } from '../materials/wildflower_grass_material';
import { PlayerController } from '../player/player_controller';
import { RanchBuildSystem } from '../ranch/ranch_build_system';
import { RanchSanctuaryManager } from '../ranch/ranch_sanctuary_manager';
import { VehicleManager } from '../managers/vehicle_manager';
import { RANCH_WORLD_HALF } from './ranch_terrain_data';
import { RanchTerrainPhysics } from './ranch_terrain_physics';

const NEAR_CELL_STEP: number = 1.32; // World-locked jittered grid spacing for close-up curved 3-seg patches
const NEAR_RADIUS: number = 38.0; // Near ring outer fade radius (m)
const NEAR_BLADES_PER_PATCH: number = 64; // 64 wide curved 3-seg stylized blades per patch (192 tris)
const NEAR_PATCH_RADIUS: number = 1.48; // 2.96m diameter -> >50% overlap across adjacent 1.32m cells (zero bald gaps!)

const MID_CELL_STEP: number = 2.64; // World-locked jittered grid spacing for mid-range 1-tri patches
const MID_BLADES_PER_PATCH: number = 72; // 72 wide 1-tri stylized blades per patch (72 tris -> lush seamless density!)
const MID_PATCH_RADIUS: number = 2.55; // 5.10m diameter -> generous overlap at mid range!

const TRAMPLE_SIZE: number = 128;
const TRAMPLE_WORLD_SIZE: number = 64.0; // 0.50m crisp texel resolution around player/Rig (32m radius!)
const TRAMPLE_TEXEL_SIZE: number = TRAMPLE_WORLD_SIZE / TRAMPLE_SIZE;

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : (v > hi ? hi : v);
}

function hash2D(ix: number, iz: number, salt: number): number {
    let h: number = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(salt, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296.0;
}

/**
 * Dino Frontier — 2-Tier GPU-Instanced Curved Multi-Blade Stylized Grass Carpet + Live Trample Trails.
 *
 * Uses opaque wide curved BotW/Genshin/Slime-Rancher multi-blade patches (ZERO alpha-test `discard`,
 * 100% TAA-clean with exact per-vertex `gate_prevWorldPos` motion vectors!):
 * - Near Ring (`0..38m`): ~2,000 overlapping 64-blade curved 3-seg patches (~128,000 blades, 1 draw call)
 * - Mid Ring (`27..94m`): ~2,400 overlapping 42-blade wide 1-tri patches (~100,000 blades, 1 draw call)
 * - Exact terrain-matched roots via vertex-stage `ranch_macro_albedo.png` sampling
 * - Live rolling 128x128 `trampleMap` for Safari Rig tire tracks, Wrangler footsteps, Ranch dinos & building clearances!
 */
@serializable()
export class RanchShellGrass extends BehaviourComponent {
    @property({ group: 'World', options: ['ranch', 'sunlit_meadow'], tooltip: 'Active world preset for clearances and wildflower clearings.' })
    public worldId: string = 'ranch';

    @property({ group: 'Grass', min: 0.35, max: 1.5, step: 0.05, tooltip: 'Overall blade height multiplier (0.62 = ankle/shin height ranch grass).' })
    public maxGrassHeight: number = 0.62;

    @property({ group: 'Grass', min: 24.0, max: 52.0, step: 2.0, tooltip: 'Outer distance of the high-detail curved 3-seg Near Ring (m).' })
    public nearFadeEnd: number = 38.0;

    @property({ group: 'Grass', min: 48.0, max: 96.0, step: 2.0, tooltip: 'Distance where Mid Ring begins tapering into terrain (m).' })
    public fadeStart: number = 74.0;

    @property({ group: 'Grass', min: 64.0, max: 120.0, step: 2.0, tooltip: 'Distance where Mid Ring finishes blending into terrain (m).' })
    public fadeEnd: number = 94.0;

    @property({ group: 'Trample', min: 1.5, max: 10.0, step: 0.5, tooltip: 'Seconds for trampled tire ruts & footsteps to spring back up.' })
    public trampleRecoverySeconds: number = 4.5;

    @property({ group: 'Mesh', tooltip: 'Near-ring InstancedMesh3D using shell_grass.material.' })
    public shellMesh: InstancedMesh3D | null = null;

    @property({ group: 'Mesh', tooltip: 'Mid-ring InstancedMesh3D using shell_grass.material.' })
    public midMesh: InstancedMesh3D | null = null;

    @property({ group: 'Mesh', tooltip: 'Optional Wildflower Carpet InstancedMesh3D using wildflower_grass.material.' })
    public flowerMesh: InstancedMesh3D | null = null;

    @skipSerialize() private nearMeshBuilt: boolean = false;
    @skipSerialize() private midMeshBuilt: boolean = false;
    @skipSerialize() private flowerMeshBuilt: boolean = false;
    @skipSerialize() private nearSnapX: number = 1e9;
    @skipSerialize() private nearSnapZ: number = 1e9;
    @skipSerialize() private midSnapX: number = 1e9;
    @skipSerialize() private midSnapZ: number = 1e9;
    @skipSerialize() private flowerSnapX: number = 1e9;
    @skipSerialize() private flowerSnapZ: number = 1e9;
    @skipSerialize() private builtWithBinaryHf: boolean = false;

    // Procedural GPU trample texture
    @skipSerialize() private ownedDevice: RenderDevice | null = null;
    @skipSerialize() private trampleTex: TextureHandle | null = null;
    @skipSerialize() private boundNearMat: ShellGrassMaterial | null = null;
    @skipSerialize() private boundMidMat: ShellGrassMaterial | null = null;
    @skipSerialize() private boundFlowerMat: WildflowerGrassMaterial | null = null;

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
    @skipSerialize() private ranchRefsScanned: boolean = false;
    @skipSerialize() private readonly scratchPos: Vector3 = new Vector3();

    public override awake(): void {
        this.bindSceneHeightfield();
    }

    private defaultFocusX(): number {
        return this.worldId === 'sunlit_meadow' ? 0.0 : -12.0;
    }

    private defaultFocusZ(): number {
        return this.worldId === 'sunlit_meadow' ? -504.0 : -290.0;
    }

    public override onEnable(): void {
        this.bindSceneHeightfield();
        this.ensureGpuTextures();
        this.ensurePatchMeshes();
        this.rebuildRingsCenteredAt(this.defaultFocusX(), this.defaultFocusZ(), true);
    }

    public override prepareEditorPreview(): Promise<string> | null {
        this.ensureGpuTextures();
        const near = this.resolveShellMesh();
        const mid = this.resolveMidMesh();
        const fl = this.resolveFlowerMesh();
        const promises: Promise<void>[] = [];
        if (near !== null) promises.push(near.materialReady().then(() => {}, () => {}));
        if (mid !== null) promises.push(mid.materialReady().then(() => {}, () => {}));
        if (fl !== null) promises.push(fl.materialReady().then(() => {}, () => {}));
        if (promises.length === 0) return null;
        return Promise.all(promises).then(() => {
            this.bindMaterialTextures(false);
            return '';
        });
    }

    public override onEditorPreview(): void {
        const hf = this.bindSceneHeightfield();
        if (hf !== null && hf.dataAsset.length > 0) {
            RanchTerrainPhysics.binaryReady = true;
        }
        this.ensureGpuTextures();
        this.nearMeshBuilt = false;
        this.midMeshBuilt = false;
        this.flowerMeshBuilt = false;
        this.ensurePatchMeshes();
        this.bindMaterialTextures(false);
        this.uploadEditorPreviewClearances();
        this.rebuildRingsCenteredAt(this.defaultFocusX(), this.defaultFocusZ(), true, true);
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
        this.ensurePatchMeshes();

        const mesh = this.resolveShellMesh();
        if (mesh === null) return;

        // Bind live trampleMap once ShellGrassMaterial finishes async loading (preserving macroAlbedo!)
        this.bindMaterialTextures(true);

        // Determine active camera / actor focus center in world XZ
        let focusX: number = this.defaultFocusX();
        let focusZ: number = this.defaultFocusZ();
        if (this.cachedCamera !== null && this.cachedCamera.node !== null && !this.cachedCamera.node.destroyed) {
            const cp = getWorldPos(this.cachedCamera.node, this.scratchPos);
            focusX = cp.x;
            focusZ = cp.z;
        } else if (this.cachedPlayer !== null && this.cachedPlayer.node !== null) {
            const pp = getWorldPos(this.cachedPlayer.node, this.scratchPos);
            focusX = pp.x;
            focusZ = pp.z;
        }

        const binReady: boolean = RanchTerrainPhysics.isBinaryHeightfieldReady();
        const forceRebuild: boolean = binReady && !this.builtWithBinaryHf;
        this.rebuildRingsCenteredAt(focusX, focusZ, forceRebuild);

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

    private resolveMidMesh(): InstancedMesh3D | null {
        if (this.midMesh !== null && !this.midMesh.destroyed) return this.midMesh;
        if (this.node !== null) {
            for (let i: number = 0; i < this.node.children.length; i++) {
                const c = this.node.children[i]!.getComponent(InstancedMesh3D);
                if (c !== null && c !== this.shellMesh && c !== this.flowerMesh) {
                    this.midMesh = c;
                    return c;
                }
            }
        }
        return this.midMesh;
    }

    private resolveFlowerMesh(): InstancedMesh3D | null {
        if (this.flowerMesh !== null && !this.flowerMesh.destroyed) return this.flowerMesh;
        return null;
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
        if (this.worldId === 'ranch' && !this.ranchRefsScanned) {
            this.ranchRefsScanned = true;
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

    private ensurePatchMeshes(): void {
        const near = this.resolveShellMesh();
        if (near !== null && !this.nearMeshBuilt) {
            near.castShadows = false;
            near.receiveShadows = true;
            this.buildCurvedNearPatchGeometry(near);
            this.nearMeshBuilt = true;
        }
        const mid = this.resolveMidMesh();
        if (mid !== null && !this.midMeshBuilt) {
            mid.castShadows = false;
            mid.receiveShadows = true;
            this.buildWideMidPatchGeometry(mid);
            this.midMeshBuilt = true;
        }
        const fl = this.resolveFlowerMesh();
        if (fl !== null && !this.flowerMeshBuilt) {
            fl.castShadows = false;
            fl.receiveShadows = true;
            this.buildWildflowerPatchGeometry(fl);
            this.flowerMeshBuilt = true;
        }
    }

    /**
     * Builds an opaque, TAA-clean 14-stem curved wildflower clump with sculpted 4-petal tilted blossom crowns!
     * Vertex color encodes: R = tipH (0..1), G = stemPhase (0..1), B = radialPetal (0 center..1 tip), A = isPetal (0 stem / 1 petal).
     */
    private buildWildflowerPatchGeometry(mesh: InstancedMesh3D): void {
        const stemCount: number = 14;
        // Each flower: 1 slender curved 2-tri stem (4 verts, 6 idx) + 4 sculpted petal diamonds around crown (13 verts, 24 idx) -> 17 verts, 30 idx
        const vertsPerFlower: number = 17;
        const idxPerFlower: number = 30;
        const positions = new Float32Array(stemCount * vertsPerFlower * 3);
        const normals = new Float32Array(stemCount * vertsPerFlower * 3);
        const uvs = new Float32Array(stemCount * vertsPerFlower * 2);
        const colors = new Float32Array(stemCount * vertsPerFlower * 4);
        const indices = new Uint32Array(stemCount * idxPerFlower);

        let rng: number = 0x77b4c2e1;
        const nextRand = (): number => {
            rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
            return rng / 4294967296.0;
        };

        let vOff: number = 0;
        let iOff: number = 0;
        const pushV = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, r: number, g: number, b: number, a: number): number => {
            const vi: number = vOff++;
            positions[vi * 3] = x; positions[vi * 3 + 1] = y; positions[vi * 3 + 2] = z;
            normals[vi * 3] = nx; normals[vi * 3 + 1] = ny; normals[vi * 3 + 2] = nz;
            uvs[vi * 2] = u; uvs[vi * 2 + 1] = v;
            colors[vi * 4] = r; colors[vi * 4 + 1] = g; colors[vi * 4 + 2] = b; colors[vi * 4 + 3] = a;
            return vi;
        };

        for (let k: number = 0; k < stemCount; k++) {
            const frac: number = (k + 0.5) / stemCount;
            const rad: number = Math.sqrt(frac) * 1.42;
            const ang: number = k * 2.39996323 + (nextRand() - 0.5) * 0.5;
            const bx: number = Math.cos(ang) * rad;
            const bz: number = Math.sin(ang) * rad;
            const h: number = 0.68 + nextRand() * 0.56;
            const leanAng: number = nextRand() * Math.PI * 2.0;
            const lean: number = 0.14 + nextRand() * 0.16;
            const tx: number = bx + Math.cos(leanAng) * lean;
            const tz: number = bz + Math.sin(leanAng) * lean;
            const phase: number = nextRand();
            const px: number = -Math.sin(leanAng) * 0.028;
            const pz: number = Math.cos(leanAng) * 0.028;

            // Stem quad (4 verts, 2 tris)
            const s0: number = pushV(bx - px, -0.04, bz - pz, 0, 1, 0, 0, 0, 0.0, phase, 0.0, 0.0);
            const s1: number = pushV(bx + px, -0.04, bz + pz, 0, 1, 0, 1, 0, 0.0, phase, 0.0, 0.0);
            const s2: number = pushV(tx - px * 0.6, h, tz - pz * 0.6, 0, 1, 0, 0, 1, 1.0, phase, 0.0, 0.0);
            const s3: number = pushV(tx + px * 0.6, h, tz + pz * 0.6, 0, 1, 0, 1, 1, 1.0, phase, 0.0, 0.0);
            indices[iOff++] = s0; indices[iOff++] = s1; indices[iOff++] = s3;
            indices[iOff++] = s0; indices[iOff++] = s3; indices[iOff++] = s2;

            // Sculpted 4-petal tilted wildflower blossom crown centered at (tx, h, tz)
            const bloomR: number = 0.11 + nextRand() * 0.075;
            const centerV: number = pushV(tx, h + 0.015, tz, 0, 1, 0, 0.5, 0.5, 1.0, phase, 0.05, 1.0);
            const baseYaw: number = nextRand() * Math.PI * 2.0;
            for (let p: number = 0; p < 4; p++) {
                const pa: number = baseYaw + p * (Math.PI * 0.5);
                const ca: number = Math.cos(pa);
                const sa: number = Math.sin(pa);
                const pLx: number = -sa * bloomR * 0.44;
                const pLz: number = ca * bloomR * 0.44;
                const vL: number = pushV(tx + ca * bloomR * 0.45 + pLx, h + 0.032, tz + sa * bloomR * 0.45 + pLz, 0, 1, 0, 0.2, 0.7, 1.0, phase, 0.62, 1.0);
                const vR: number = pushV(tx + ca * bloomR * 0.45 - pLx, h + 0.032, tz + sa * bloomR * 0.45 - pLz, 0, 1, 0, 0.8, 0.7, 1.0, phase, 0.62, 1.0);
                const vT: number = pushV(tx + ca * bloomR, h + 0.048, tz + sa * bloomR, 0, 1, 0, 0.5, 1.0, 1.0, phase, 1.0, 1.0);
                indices[iOff++] = centerV; indices[iOff++] = vL; indices[iOff++] = vT;
                indices[iOff++] = centerV; indices[iOff++] = vT; indices[iOff++] = vR;
            }
        }

        mesh.setGeometry({
            positions,
            indices,
            normals,
            uvs,
            colors,
            bounds: {
                min: new Vector3(-1.8, -0.1, -1.8),
                max: new Vector3(1.8, 1.6, 1.8),
            },
        });
    }

    /**
     * Builds the close-up multi-blade patch (`64` wide curved 3-segment BotW/Genshin blades = 192 tris)
     * using a Vogel golden-angle spiral so coverage across the 2.96m patch is lush & seamless.
     */
    private buildCurvedNearPatchGeometry(mesh: InstancedMesh3D): void {
        const bladeCount: number = NEAR_BLADES_PER_PATCH;
        const vertsPerBlade: number = 5;
        const idxPerBlade: number = 9; // 3 triangles (root quad + tapered curved tip)
        const positions = new Float32Array(bladeCount * vertsPerBlade * 3);
        const normals = new Float32Array(bladeCount * vertsPerBlade * 3);
        const uvs = new Float32Array(bladeCount * vertsPerBlade * 2);
        const colors = new Float32Array(bladeCount * vertsPerBlade * 4);
        const indices = new Uint32Array(bladeCount * idxPerBlade);

        let rng: number = 0x51a7c3d9;
        const nextRand = (): number => {
            rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
            return rng / 4294967296.0;
        };

        for (let b: number = 0; b < bladeCount; b++) {
            // Vogel sunflower disk scatter -> ultra-even density with zero artificial clumping or grid lines!
            const frac: number = (b + 0.5) / bladeCount;
            const rNorm: number = Math.sqrt(frac);
            const r: number = clamp(rNorm * NEAR_PATCH_RADIUS + (nextRand() - 0.5) * 0.16, 0.04, NEAR_PATCH_RADIUS);
            const ang: number = b * 2.39996323 + (nextRand() - 0.5) * 0.45;
            const bx: number = Math.cos(ang) * r;
            const bz: number = Math.sin(ang) * r;

            // Random 360-degree blade facing so every camera angle sees full curved wide faces!
            const yaw: number = nextRand() * Math.PI * 2.0;
            const dirX: number = Math.cos(yaw);
            const dirZ: number = Math.sin(yaw);
            const sideX: number = -dirZ;
            const sideZ: number = dirX;

            // Two-tier heights: 55% lush wide understory (hides ground straight down) + 45% tall arched meadow blades!
            const isHero: boolean = (b % 9) < 4;
            const h: number = isHero ? (0.44 + nextRand() * 0.24) : (0.25 + nextRand() * 0.19);
            const halfW: number = isHero ? (0.068 + nextRand() * 0.022) : (0.078 + nextRand() * 0.026);
            const lean: number = h * (isHero ? (0.36 + nextRand() * 0.22) : (0.42 + nextRand() * 0.20));
            const phase: number = nextRand();

            // Smooth upward-tilted stylized normal (washes sunlight softly across the meadow!)
            const nLen: number = Math.sqrt(dirX * dirX * 0.09 + 0.9025 + dirZ * dirZ * 0.09);
            const nx: number = (dirX * 0.30) / nLen;
            const ny: number = 0.95 / nLen;
            const nz: number = (dirZ * 0.30) / nLen;

            const vBase: number = b * vertsPerBlade;
            const writeVert = (
                slot: number,
                px: number,
                py: number,
                pz: number,
                u: number,
                v: number,
                tipH: number,
                ao: number,
            ): void => {
                const vi: number = vBase + slot;
                const p3: number = vi * 3;
                positions[p3] = px;
                positions[p3 + 1] = py;
                positions[p3 + 2] = pz;
                normals[p3] = nx;
                normals[p3 + 1] = ny;
                normals[p3 + 2] = nz;
                const p2: number = vi * 2;
                uvs[p2] = u;
                uvs[p2 + 1] = v;
                const p4: number = vi * 4;
                colors[p4] = tipH;
                colors[p4 + 1] = phase;
                colors[p4 + 2] = ao;
                colors[p4 + 3] = rNorm;
            };

            const midW: number = halfW * 0.62;
            const midLean: number = lean * 0.26;
            const midY: number = h * 0.52;

            // Root left & right (tucked 7cm below slope so blades never float on hills!)
            writeVert(0, bx - sideX * halfW, -0.07, bz - sideZ * halfW, 0.0, 0.0, 0.0, 0.48);
            writeVert(1, bx + sideX * halfW, -0.07, bz + sideZ * halfW, 1.0, 0.0, 0.0, 0.48);
            // Mid curved waist
            writeVert(2, bx + dirX * midLean - sideX * midW, midY, bz + dirZ * midLean - sideZ * midW, 0.0, 0.52, 0.52, 0.80);
            writeVert(3, bx + dirX * midLean + sideX * midW, midY, bz + dirZ * midLean + sideZ * midW, 1.0, 0.52, 0.52, 0.80);
            // Gracefully arched tapered tip
            writeVert(4, bx + dirX * lean, h * 0.96, bz + dirZ * lean, 0.5, 1.0, 1.0, 1.0);

            const io: number = b * idxPerBlade;
            indices[io] = vBase;
            indices[io + 1] = vBase + 1;
            indices[io + 2] = vBase + 3;
            indices[io + 3] = vBase;
            indices[io + 4] = vBase + 3;
            indices[io + 5] = vBase + 2;
            indices[io + 6] = vBase + 2;
            indices[io + 7] = vBase + 3;
            indices[io + 8] = vBase + 4;
        }

        const bounds = {
            min: new Vector3(-NEAR_PATCH_RADIUS - 0.6, -0.2, -NEAR_PATCH_RADIUS - 0.6),
            max: new Vector3(NEAR_PATCH_RADIUS + 0.6, 1.2, NEAR_PATCH_RADIUS + 0.6),
        };
        mesh.setGeometry({ positions, indices, normals, uvs, colors, bounds });
    }

    /**
     * Builds the mid-range multi-blade patch (`42` wider 1-tri blades = 42 tris across a 4.90m disk)
     * that crossfades seamlessly from 27m out to 94m at minimal vertex cost.
     */
    private buildWideMidPatchGeometry(mesh: InstancedMesh3D): void {
        const bladeCount: number = MID_BLADES_PER_PATCH;
        const vertsPerBlade: number = 3;
        const idxPerBlade: number = 3;
        const positions = new Float32Array(bladeCount * vertsPerBlade * 3);
        const normals = new Float32Array(bladeCount * vertsPerBlade * 3);
        const uvs = new Float32Array(bladeCount * vertsPerBlade * 2);
        const colors = new Float32Array(bladeCount * vertsPerBlade * 4);
        const indices = new Uint32Array(bladeCount * idxPerBlade);

        let rng: number = 0x92f3b117;
        const nextRand = (): number => {
            rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
            return rng / 4294967296.0;
        };

        for (let b: number = 0; b < bladeCount; b++) {
            const frac: number = (b + 0.5) / bladeCount;
            const rNorm: number = Math.sqrt(frac);
            const r: number = clamp(rNorm * MID_PATCH_RADIUS + (nextRand() - 0.5) * 0.28, 0.08, MID_PATCH_RADIUS);
            const ang: number = b * 2.39996323 + (nextRand() - 0.5) * 0.50;
            const bx: number = Math.cos(ang) * r;
            const bz: number = Math.sin(ang) * r;

            const yaw: number = nextRand() * Math.PI * 2.0;
            const dirX: number = Math.cos(yaw);
            const dirZ: number = Math.sin(yaw);
            const sideX: number = -dirZ;
            const sideZ: number = dirX;

            const h: number = 0.34 + nextRand() * 0.34;
            const halfW: number = 0.135 + nextRand() * 0.048;
            const lean: number = h * (0.34 + nextRand() * 0.24);
            const phase: number = nextRand();

            const nLen: number = Math.sqrt(dirX * dirX * 0.0625 + 0.9216 + dirZ * dirZ * 0.0625);
            const nx: number = (dirX * 0.25) / nLen;
            const ny: number = 0.96 / nLen;
            const nz: number = (dirZ * 0.25) / nLen;

            const vBase: number = b * vertsPerBlade;
            const writeVert = (slot: number, px: number, py: number, pz: number, u: number, v: number, tipH: number, ao: number): void => {
                const vi: number = vBase + slot;
                const p3: number = vi * 3;
                positions[p3] = px;
                positions[p3 + 1] = py;
                positions[p3 + 2] = pz;
                normals[p3] = nx;
                normals[p3 + 1] = ny;
                normals[p3 + 2] = nz;
                const p2: number = vi * 2;
                uvs[p2] = u;
                uvs[p2 + 1] = v;
                const p4: number = vi * 4;
                colors[p4] = tipH;
                colors[p4 + 1] = phase;
                colors[p4 + 2] = ao;
                colors[p4 + 3] = rNorm;
            };

            writeVert(0, bx - sideX * halfW, -0.09, bz - sideZ * halfW, 0.0, 0.0, 0.0, 0.50);
            writeVert(1, bx + sideX * halfW, -0.09, bz + sideZ * halfW, 1.0, 0.0, 0.0, 0.50);
            writeVert(2, bx + dirX * lean, h, bz + dirZ * lean, 0.5, 1.0, 1.0, 1.0);

            const io: number = b * idxPerBlade;
            indices[io] = vBase;
            indices[io + 1] = vBase + 1;
            indices[io + 2] = vBase + 2;
        }

        const bounds = {
            min: new Vector3(-MID_PATCH_RADIUS - 0.8, -0.25, -MID_PATCH_RADIUS - 0.8),
            max: new Vector3(MID_PATCH_RADIUS + 0.8, 1.25, MID_PATCH_RADIUS + 0.8),
        };
        mesh.setGeometry({ positions, indices, normals, uvs, colors, bounds });
    }

    private ensureGpuTextures(): void {
        if (this.trampleTex !== null) return;
        const rds = this.services.find(RenderDeviceService);
        if (rds === null) return;
        const device = rds.device;
        this.ownedDevice = device;

        // Create 128x128 rolling interactive trample trail texture (neutral bend 0.5, 0 crush)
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

    private bindTrampleToMaterial(mat: ShellGrassMaterial, isNear: boolean, trampleActive: boolean): void {
        if (this.trampleTex === null || this.ownedDevice === null) return;
        mat.grassParams.set(this.maxGrassHeight, this.nearFadeEnd, this.fadeStart, this.fadeEnd);
        if (!trampleActive) {
            mat.trampleBounds.set(0.0, 0.0, 1.0 / TRAMPLE_WORLD_SIZE, 0.0);
        }
        const alreadyBound: boolean = isNear ? (this.boundNearMat === mat) : (this.boundMidMat === mat);
        if (alreadyBound) return;

        // Preserve existing macroAlbedo binding loaded from shell_grass.material; only replace/append trampleMap!
        const nextTextures: { name: string; texture: TextureHandle }[] = [];
        for (let i: number = 0; i < mat.bindings.textures.length; i++) {
            const tb = mat.bindings.textures[i]!;
            if (tb.name !== 'trampleMap') {
                nextTextures.push(tb);
            }
        }
        nextTextures.push({ name: 'trampleMap', texture: this.trampleTex });
        mat.bindings = {
            uniforms: mat.bindings.uniforms,
            textures: nextTextures,
            samplers: mat.bindings.samplers,
        };
        mat.setSampler('trampleMap', {
            minFilter: 'linear',
            magFilter: 'linear',
            wrapU: 'clamp',
            wrapV: 'clamp',
        }, this.ownedDevice);
        if (isNear) this.boundNearMat = mat;
        else this.boundMidMat = mat;
    }

    private bindTrampleToFlowerMaterial(mat: WildflowerGrassMaterial, trampleActive: boolean): void {
        if (this.trampleTex === null || this.ownedDevice === null) return;
        if (!trampleActive) {
            mat.trampleBounds.set(0.0, 0.0, 1.0 / TRAMPLE_WORLD_SIZE, 0.0);
        }
        if (this.boundFlowerMat === mat) return;
        mat.bindings = {
            uniforms: mat.bindings.uniforms,
            textures: [{ name: 'trampleMap', texture: this.trampleTex }],
            samplers: mat.bindings.samplers,
        };
        mat.setSampler('trampleMap', {
            minFilter: 'linear',
            magFilter: 'linear',
            wrapU: 'clamp',
            wrapV: 'clamp',
        }, this.ownedDevice);
        this.boundFlowerMat = mat;
    }

    private bindMaterialTextures(trampleActive: boolean): void {
        if (this.trampleTex === null || this.ownedDevice === null) return;
        const near = this.resolveShellMesh();
        if (near !== null && near.material instanceof ShellGrassMaterial) {
            this.bindTrampleToMaterial(near.material, true, trampleActive);
        }
        const mid = this.resolveMidMesh();
        if (mid !== null && mid.material instanceof ShellGrassMaterial) {
            this.bindTrampleToMaterial(mid.material, false, trampleActive);
        }
        const fl = this.resolveFlowerMesh();
        if (fl !== null && fl.material instanceof WildflowerGrassMaterial) {
            this.bindTrampleToFlowerMaterial(fl.material, trampleActive);
        }
    }

    private releaseOwnedTextures(): void {
        if (this.ownedDevice !== null) {
            if (this.trampleTex !== null) {
                this.ownedDevice.destroyTexture(this.trampleTex);
                this.trampleTex = null;
            }
        }
        this.boundNearMat = null;
        this.boundMidMat = null;
        this.boundFlowerMat = null;
        this.ownedDevice = null;
    }

    /** Computes clean grass coverage (0..1), biome dryness (0..1), and lush height scale at (wx, wz). */
    private evaluateGrassVertex(wx: number, wz: number, _wy: number, slope: number): { mask: number; dry: number; heightMult: number } {
        // Hard cutoff outside world bounds (waterways across ALL elevations -5.45m..+6.95m are masked via surfaceCode === 3!)
        if (Math.abs(wx) > RANCH_WORLD_HALF - 16.0 || Math.abs(wz) > RANCH_WORLD_HALF - 16.0) {
            return { mask: 0.0, dry: 0.0, heightMult: 0.0 };
        }

        // Suppress grass cleanly on steep rock embankments (> ~22 deg)
        if (slope > 0.40) {
            return { mask: 0.0, dry: 0.4, heightMult: 0.0 };
        }
        const slopeFade: number = slope > 0.24 ? clamp(1.0 - (slope - 0.24) / 0.16, 0.0, 1.0) : 1.0;

        if (this.worldId === 'ranch') {
            // Safari Lodge (-26, -328, yaw +0.12)
            {
                const dx: number = wx - (-26.0);
                const dz: number = wz - (-328.0);
                const c: number = Math.cos(-0.12);
                const s: number = Math.sin(-0.12);
                const lx: number = dx * c + dz * s;
                const lz: number = -dx * s + dz * c;
                if (lx > -7.2 && lx < 7.2 && lz > -4.2 && lz < 6.8) return { mask: 0.0, dry: 0.0, heightMult: 0.0 };
            }
            // Safari Garage Bay (28, -326, yaw -0.14)
            {
                const dx: number = wx - 28.0;
                const dz: number = wz - (-326.0);
                const c: number = Math.cos(0.14);
                const s: number = Math.sin(0.14);
                const lx: number = dx * c + dz * s;
                const lz: number = -dx * s + dz * c;
                if (lx > -5.2 && lx < 5.2 && lz > -6.2 && lz < 6.2) return { mask: 0.0, dry: 0.0, heightMult: 0.0 };
            }
            // Holding Pad interior (54, -298)
            const padTier: number = this.cachedRanchBuild !== null ? this.cachedRanchBuild.saveData.holdingPadTier : 1;
            const padInnerR: number = (padTier >= 3 ? 16.0 : (padTier === 2 ? 10.2 : 6.2)) - 1.8;
            if (Math.hypot(wx - 54.0, wz + 298.0) < padInnerR) return { mask: 0.0, dry: 0.0, heightMult: 0.0 };
        } else {
            // Expedition 1 Extraction Outpost pads
            if (Math.hypot(wx, wz + 520.0) < 9.0) return { mask: 0.0, dry: 0.0, heightMult: 0.0 };
            if (Math.hypot(wx + 55.0, wz - 315.0) < 8.5) return { mask: 0.0, dry: 0.0, heightMult: 0.0 };
        }

        // Sample 5-point surface footprint so grass feathers cleanly at dirt roads & never spills onto pavement!
        const sC: number = RanchTerrainPhysics.sampleSurfaceCode(wx, wz);
        if (sC === 1 || sC === 3 || sC === 5) {
            return { mask: 0.0, dry: 0.2, heightMult: 0.0 };
        }
        const edgeProbe: number = 1.65;
        let blockedNeighbors: number = 0;
        const s1: number = RanchTerrainPhysics.sampleSurfaceCode(wx + edgeProbe, wz);
        const s2: number = RanchTerrainPhysics.sampleSurfaceCode(wx - edgeProbe, wz);
        const s3: number = RanchTerrainPhysics.sampleSurfaceCode(wx, wz + edgeProbe);
        const s4: number = RanchTerrainPhysics.sampleSurfaceCode(wx, wz - edgeProbe);
        if (s1 === 1 || s1 === 3 || s1 === 5) blockedNeighbors++;
        if (s2 === 1 || s2 === 3 || s2 === 5) blockedNeighbors++;
        if (s3 === 1 || s3 === 3 || s3 === 5) blockedNeighbors++;
        if (s4 === 1 || s4 === 3 || s4 === 5) blockedNeighbors++;
        // Skip patches right on the immediate road edge if 2+ cardinal neighbors are road so 1.48m patch radius stays clean!
        if (blockedNeighbors >= 2) {
            return { mask: 0.0, dry: 0.15, heightMult: 0.0 };
        }
        const roadEdgeFade: number = blockedNeighbors === 0 ? 1.0 : 0.42;

        const wing: number = RanchTerrainPhysics.sampleWingCode(wx, wz);
        let mask: number = 1.0;
        let dry: number = 0.08;
        let heightMult: number = 1.0;

        if (sC === 4) {
            // Dry sandy savanna / mesa ground gets sparse golden tufts
            mask = wing === 2 ? 0.48 : 0.34;
            dry = 0.90;
            heightMult = 0.68;
        } else if (sC === 2) {
            // Muddy cypress basin shoreline gets rich emerald marsh grass
            mask = 0.92;
            dry = 0.0;
            heightMult = 1.12;
        } else {
            // Lush grass surface customized per biome wing
            if (wing === 0) {
                // Homestead Plateau: cozy lush ranch grass
                mask = 0.96;
                dry = 0.06;
                heightMult = 0.96;
            } else if (wing === 1) {
                // Sunlit Creek Meadow: tall lush emerald savanna meadow!
                mask = 1.0;
                dry = 0.04;
                heightMult = 1.16;
            } else if (wing === 2) {
                // Red-Rock Mesa: sun-warmed golden steppe grass
                mask = 0.78;
                dry = 0.78;
                heightMult = 0.82;
            } else if (wing === 3) {
                // Misty Cypress Basin: deep emerald damp grass
                mask = 0.98;
                dry = 0.0;
                heightMult = 1.12;
            } else {
                // Caldera / Rim
                mask = 0.74;
                dry = 0.45;
                heightMult = 0.88;
            }
        }

        const finalMask: number = clamp(mask * slopeFade * roadEdgeFade, 0.0, 1.0);
        return { mask: finalMask, dry, heightMult };
    }

    private rebuildRingsCenteredAt(focusX: number, focusZ: number, force: boolean, isEditorPreview: boolean = false): void {
        this.builtWithBinaryHf = RanchTerrainPhysics.isBinaryHeightfieldReady();

        // 1. Near Ring (0..42m): world-locked 1.32m jittered grid of 64-blade curved 3-seg patches!
        const near = this.resolveShellMesh();
        if (near !== null) {
            const snapNx: number = Math.round(focusX / NEAR_CELL_STEP) * NEAR_CELL_STEP;
            const snapNz: number = Math.round(focusZ / NEAR_CELL_STEP) * NEAR_CELL_STEP;
            if (force || Math.abs(snapNx - this.nearSnapX) >= NEAR_CELL_STEP * 1.9 || Math.abs(snapNz - this.nearSnapZ) >= NEAR_CELL_STEP * 1.9) {
                this.nearSnapX = snapNx;
                this.nearSnapZ = snapNz;
                this.populateRingGrid(near, snapNx, snapNz, NEAR_CELL_STEP, 0.0, this.nearFadeEnd + 8.0, false);
            }
        }

        // 2. Mid Ring (innerR..98m): in Play keep innerR well below midRise (24m) even with 5m hysteresis;
        //    in Editor Preview fill from innerR=0 so flying the Free-Cam anywhere around the Homestead has ZERO ring hole!
        const mid = this.resolveMidMesh();
        if (mid !== null) {
            const snapMx: number = Math.round(focusX / MID_CELL_STEP) * MID_CELL_STEP;
            const snapMz: number = Math.round(focusZ / MID_CELL_STEP) * MID_CELL_STEP;
            if (force || Math.abs(snapMx - this.midSnapX) >= MID_CELL_STEP * 1.9 || Math.abs(snapMz - this.midSnapZ) >= MID_CELL_STEP * 1.9) {
                this.midSnapX = snapMx;
                this.midSnapZ = snapMz;
                const midInnerR: number = isEditorPreview ? 0.0 : Math.max(0.0, this.nearFadeEnd - 22.0);
                this.populateRingGrid(mid, snapMx, snapMz, MID_CELL_STEP, midInnerR, this.fadeEnd + 6.0, true);
            }
        }

        // 3. Sculpted Wildflower Carpet Ring (vibrant blooms ringing clearings, ponds & Secret Hidden Meadow!)
        const fl = this.resolveFlowerMesh();
        if (fl !== null) {
            const flStep: number = 2.65;
            const snapFx: number = Math.round(focusX / flStep) * flStep;
            const snapFz: number = Math.round(focusZ / flStep) * flStep;
            if (force || Math.abs(snapFx - this.flowerSnapX) >= flStep * 1.9 || Math.abs(snapFz - this.flowerSnapZ) >= flStep * 1.9) {
                this.flowerSnapX = snapFx;
                this.flowerSnapZ = snapFz;
                this.populateWildflowerGrid(fl, snapFx, snapFz, flStep, 72.0);
            }
        }
    }

    private evaluateWildflowerDensity(wx: number, wz: number): number {
        if (this.worldId === 'sunlit_meadow') {
            // Dense lush wildflower carpets around all 3 sunlit pond clearings + FULL blanket in Secret Hidden Meadow!
            const dSec: number = Math.hypot(wx - 385.0, wz - 225.0);
            if (dSec < 88.0) return clamp(1.0 - dSec / 92.0, 0.45, 1.0);
            const dSW: number = Math.hypot(wx + 95.0, wz + 215.0);
            if (dSW < 96.0) return clamp(1.0 - dSW / 102.0, 0.25, 0.95);
            const dEast: number = Math.hypot(wx - 165.0, wz + 25.0);
            if (dEast < 98.0) return clamp(1.0 - dEast / 104.0, 0.22, 0.90);
            const dNW: number = Math.hypot(wx + 145.0, wz - 255.0);
            if (dNW < 94.0) return clamp(1.0 - dNW / 100.0, 0.22, 0.90);
            // Light sunlit patches along South Outpost overlook & forest glades
            const patch: number = Math.sin(wx * 0.045 + 0.5) * Math.cos(wz * 0.042 - 0.8);
            return patch > 0.52 ? 0.45 : 0.0;
        }
        // Ranch Valley: cheerful wildflower drifts around Meadow Pond, Sunlit Creek & sunny meadow edges
        const wing: number = RanchTerrainPhysics.sampleWingCode(wx, wz);
        if (wing !== 0 && wing !== 1) return 0.0;
        const dPond: number = Math.hypot(wx + 35.0, wz - 55.0);
        if (dPond < 74.0) return 0.85;
        const patch: number = Math.sin(wx * 0.038 + 1.1) * Math.cos(wz * 0.036 - 0.4);
        return patch > 0.46 ? 0.55 : 0.0;
    }

    private populateWildflowerGrid(mesh: InstancedMesh3D, centerX: number, centerZ: number, step: number, outerR: number): void {
        const minIx: number = Math.floor((centerX - outerR) / step);
        const maxIx: number = Math.ceil((centerX + outerR) / step);
        const minIz: number = Math.floor((centerZ - outerR) / step);
        const maxIz: number = Math.ceil((centerZ + outerR) / step);
        const outerR2: number = outerR * outerR;
        const maxCap: number = 2200;
        if (mesh.instanceCapacity < maxCap) mesh.setInstanceCapacity(maxCap);

        let count: number = 0;
        let minY: number = 1e9;
        let maxY: number = -1e9;
        const eps: number = 1.6;

        for (let iz: number = minIz; iz <= maxIz; iz++) {
            for (let ix: number = minIx; ix <= maxIx; ix++) {
                if (count >= maxCap) break;
                const jx: number = (hash2D(ix, iz, 9127) - 0.5) * step * 0.82;
                const jz: number = (hash2D(ix, iz, 9241) - 0.5) * step * 0.82;
                const wx: number = ix * step + jx;
                const wz: number = iz * step + jz;
                const dxC: number = wx - centerX;
                const dzC: number = wz - centerZ;
                if (dxC * dxC + dzC * dzC > outerR2) continue;

                const flDensity: number = this.evaluateWildflowerDensity(wx, wz);
                if (flDensity <= 0.05) continue;
                if (hash2D(ix, iz, 9377) > flDensity) continue;

                const wy: number = RanchTerrainPhysics.sampleHeight(wx, wz);
                const hL: number = RanchTerrainPhysics.sampleHeight(wx - eps, wz);
                const hR: number = RanchTerrainPhysics.sampleHeight(wx + eps, wz);
                const hD: number = RanchTerrainPhysics.sampleHeight(wx, wz - eps);
                const hU: number = RanchTerrainPhysics.sampleHeight(wx, wz + eps);
                const slX: number = (hR - hL) / (2.0 * eps);
                const slZ: number = (hU - hD) / (2.0 * eps);
                const slope: number = Math.sqrt(slX * slX + slZ * slZ);
                const evalG = this.evaluateGrassVertex(wx, wz, wy, slope);
                if (evalG.mask < 0.25) continue;

                // Align patch +Y to exact terrain normal + deterministic yaw around normal!
                const invN: number = 1.0 / Math.sqrt(slX * slX + 1.0 + slZ * slZ);
                const nx: number = -slX * invN;
                const ny: number = invN;
                const nz: number = -slZ * invN;
                const tw0: number = 1.0 + ny;
                const invQ: number = 1.0 / Math.sqrt(nz * nz + nx * nx + tw0 * tw0);
                const tx: number = nz * invQ;
                const tz: number = -nx * invQ;
                const tw: number = tw0 * invQ;
                const yaw: number = hash2D(ix, iz, 9491) * 6.2831853;
                const sy: number = Math.sin(yaw * 0.5);
                const cy: number = Math.cos(yaw * 0.5);
                const qx: number = tx * cy - tz * sy;
                const qy: number = tw * sy;
                const qz: number = tz * cy + tx * sy;
                const qw: number = tw * cy;
                const sc: number = 0.85 + hash2D(ix, iz, 9601) * 0.55;

                mesh.setInstanceTransformRaw(count, wx, wy - 0.03, wz, qx, qy, qz, qw, sc, 1.0, sc);
                // Palette color bands clustered organically in broad painterly flower drifts!
                const drift: number = clamp(Math.sin(wx * 0.065 + wz * 0.045) * 0.5 + 0.5 + (hash2D(ix, iz, 9719) - 0.5) * 0.35, 0.0, 1.0);
                mesh.setInstanceColor(count, clamp(evalG.mask * flDensity * 1.15, 0.4, 1.0), drift, 0.85 + hash2D(ix, iz, 9833) * 0.45, hash2D(ix, iz, 9949));
                if (wy < minY) minY = wy;
                if (wy > maxY) maxY = wy;
                count++;
            }
        }
        mesh.setInstanceCount(count);
        if (count > 0) {
            mesh.setLocalBounds({
                min: new Vector3(centerX - outerR - 4.0, minY - 1.5, centerZ - outerR - 4.0),
                max: new Vector3(centerX + outerR + 4.0, maxY + 2.5, centerZ + outerR + 4.0),
            });
        }
    }

    private populateRingGrid(
        mesh: InstancedMesh3D,
        centerX: number,
        centerZ: number,
        step: number,
        innerR: number,
        outerR: number,
        isMidRing: boolean,
    ): void {
        const minIx: number = Math.floor((centerX - outerR) / step);
        const maxIx: number = Math.ceil((centerX + outerR) / step);
        const minIz: number = Math.floor((centerZ - outerR) / step);
        const maxIz: number = Math.ceil((centerZ + outerR) / step);
        const innerR2: number = innerR * innerR;
        const outerR2: number = outerR * outerR;
        const jitterAmp: number = step * 0.42;
        const salt: number = isMidRing ? 7919 : 3571;
        const eps: number = 1.6;

        let count: number = 0;
        let minY: number = 1e9;
        let maxY: number = -1e9;
        const maxCap: number = isMidRing ? 5200 : 4200;
        if (mesh.instanceCapacity < maxCap) {
            mesh.setInstanceCapacity(maxCap);
        }

        for (let iz: number = minIz; iz <= maxIz; iz++) {
            for (let ix: number = minIx; ix <= maxIx; ix++) {
                if (count >= maxCap) break;
                const jx: number = (hash2D(ix, iz, salt + 11) - 0.5) * 2.0 * jitterAmp;
                const jz: number = (hash2D(ix, iz, salt + 23) - 0.5) * 2.0 * jitterAmp;
                const wx: number = ix * step + jx;
                const wz: number = iz * step + jz;

                const ddx: number = wx - centerX;
                const ddz: number = wz - centerZ;
                const d2: number = ddx * ddx + ddz * ddz;
                if (d2 > outerR2 || d2 < innerR2) continue;

                const wy: number = RanchTerrainPhysics.sampleHeight(wx, wz);
                const hL: number = RanchTerrainPhysics.sampleHeight(wx - eps, wz);
                const hR: number = RanchTerrainPhysics.sampleHeight(wx + eps, wz);
                const hD: number = RanchTerrainPhysics.sampleHeight(wx, wz - eps);
                const hU: number = RanchTerrainPhysics.sampleHeight(wx, wz + eps);
                const gx: number = (hR - hL) / (2.0 * eps);
                const gz: number = (hU - hD) / (2.0 * eps);
                const slope: number = Math.sqrt(gx * gx + gz * gz);

                const evalV = this.evaluateGrassVertex(wx, wz, wy, slope);
                if (evalV.mask < 0.08) continue;

                // Align patch +Y to exact terrain normal + compose deterministic yaw around normal!
                const invN: number = 1.0 / Math.sqrt(gx * gx + 1.0 + gz * gz);
                const nx: number = -gx * invN;
                const ny: number = invN;
                const nz: number = -gz * invN;

                const tw0: number = 1.0 + ny;
                const invQ: number = 1.0 / Math.sqrt(nz * nz + nx * nx + tw0 * tw0);
                const tx: number = nz * invQ;
                const tz: number = -nx * invQ;
                const tw: number = tw0 * invQ;

                const yaw: number = hash2D(ix, iz, salt + 37) * 6.2831853;
                const sy: number = Math.sin(yaw * 0.5);
                const cy: number = Math.cos(yaw * 0.5);
                const qx: number = tx * cy - tz * sy;
                const qy: number = tw * sy;
                const qz: number = tz * cy + tx * sy;
                const qw: number = tw * cy;

                const patchRand: number = hash2D(ix, iz, salt + 53);
                const hVar: number = evalV.heightMult * (0.82 + patchRand * 0.36);
                const scaleXZ: number = 0.90 + hash2D(ix, iz, salt + 71) * 0.24;

                mesh.setInstanceTransformRaw(count, wx, wy, wz, qx, qy, qz, qw, scaleXZ, 1.0, scaleXZ);
                // instColor.a encodes ring flag (<0.5 Near, >=0.5 Mid) + patch random seed!
                const encodedA: number = isMidRing ? (0.52 + patchRand * 0.45) : (patchRand * 0.45);
                mesh.setInstanceColor(count, evalV.mask, evalV.dry, hVar, encodedA);
                count++;

                if (wy < minY) minY = wy;
                if (wy > maxY) maxY = wy;
            }
        }

        mesh.setInstanceCount(count);
        if (count > 0) {
            const pad: number = outerR + (isMidRing ? MID_PATCH_RADIUS : NEAR_PATCH_RADIUS) + 2.0;
            mesh.setLocalBounds({
                min: new Vector3(centerX - pad, minY - 2.0, centerZ - pad),
                max: new Vector3(centerX + pad, maxY + 3.0, centerZ + pad),
            });
        }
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

            // 4 wheel tracks + subtle chassis wake (capped at 0.88 so 1.0 stays reserved for hard structure clearance!)
            const trackW: number = 0.92;
            const wheelBase: number = 1.38;
            this.stampTrample(originX, originZ, rp.x + rightX * trackW + fwdX * wheelBase, rp.z + rightZ * trackW + fwdZ * wheelBase, 0.94, 0.86, 0.84, mvx, mvz);
            this.stampTrample(originX, originZ, rp.x - rightX * trackW + fwdX * wheelBase, rp.z - rightZ * trackW + fwdZ * wheelBase, 0.94, 0.86, 0.84, mvx, mvz);
            this.stampTrample(originX, originZ, rp.x + rightX * trackW - fwdX * wheelBase, rp.z + rightZ * trackW - fwdZ * wheelBase, 0.98, 0.88, 0.88, mvx, mvz);
            this.stampTrample(originX, originZ, rp.x - rightX * trackW - fwdX * wheelBase, rp.z - rightZ * trackW - fwdZ * wheelBase, 0.98, 0.88, 0.88, mvx, mvz);
            this.stampTrample(originX, originZ, rp.x, rp.z, 1.35, 0.62, 0.52, mvx, mvz);
            this.prevRigX = rp.x;
            this.prevRigZ = rp.z;
            this.hasPrevRig = true;
        }

        // 2. Stamp On-Foot Wrangler parting footsteps (visible crisp trail behind boots!)
        if (player !== null && !player.isSeated && player.node !== null) {
            const pp = getWorldPos(player.node, this.scratchPos);
            const mvx: number = this.hasPrevPlayer ? (pp.x - this.prevPlayerX) : 0.0;
            const mvz: number = this.hasPrevPlayer ? (pp.z - this.prevPlayerZ) : 0.0;
            this.stampTrample(originX, originZ, pp.x, pp.z, 0.95, 0.84, 0.72, mvx, mvz);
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
                    const rad: number = d.record !== null && d.record.species === 'triceratops' ? 1.75 : 1.10;
                    this.stampTrample(originX, originZ, d.posX, d.posZ, rad, 0.85, 0.68, Math.sin(d.yaw), Math.cos(d.yaw));
                }
            }
        }

        // Upload packed RGBA8 trample texture atomically with trampleBounds (NEVER update trampleBounds on a skipped
        // frame — that caused a 1-frame texel shift flicker whenever the camera/player crossed 0.625m!)
        this.trampleUploadToggle = !this.trampleUploadToggle;
        if (!gridShifted && !this.trampleUploadToggle) return;
        mat.trampleBounds.set(originX, originZ, 1.0 / TRAMPLE_WORLD_SIZE, 1.0);
        const midMesh = this.resolveMidMesh();
        if (midMesh !== null && midMesh.material instanceof ShellGrassMaterial && midMesh.material !== mat) {
            midMesh.material.trampleBounds.set(originX, originZ, 1.0 / TRAMPLE_WORLD_SIZE, 1.0);
        }
        const flMesh = this.resolveFlowerMesh();
        if (flMesh !== null && flMesh.material instanceof WildflowerGrassMaterial) {
            flMesh.material.trampleBounds.set(originX, originZ, 1.0 / TRAMPLE_WORLD_SIZE, 1.0);
        }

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
        // Starter Paddock preview watering hole (-58, -271), feeder (-48, -278) & east gate (-40, -274)
        this.stampClearCircleRgba(origX, origZ, -58.0, -271.0, 3.35, previewSize);
        this.stampClearBoxRgba(origX, origZ, -48.0, -278.0, 1.0, 0.0, 1.05, 0.62, previewSize);
        this.stampClearBoxRgba(origX, origZ, -40.0, -274.0, 0.0, 1.0, 5.38, 0.96, previewSize);
        mat.trampleBounds.set(origX, origZ, 1.0 / previewSize, 1.0);
        const midMesh = this.resolveMidMesh();
        if (midMesh !== null && midMesh.material instanceof ShellGrassMaterial && midMesh.material !== mat) {
            midMesh.material.trampleBounds.set(origX, origZ, 1.0 / previewSize, 1.0);
        }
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
        if (this.worldId !== 'ranch') {
            this.stampClearCircleRgba(originX, originZ, 0.0, -520.0, 9.5, worldSpan);
            this.stampClearCircleRgba(originX, originZ, -55.0, 315.0, 9.0, worldSpan);
            return;
        }
        // 1. Safari Lodge: exact rotated stone foundation (-26, -328, yaw +0.12, local X [-9..9], Z [-6..8.6] -> center offset +1.3Z)
        //    PLUS both South (-6.8Z) and North (+9.1Z) stone entry steps so zero grass pokes through the steps!
        const lSin: number = Math.sin(0.12);
        const lCos: number = Math.cos(0.12);
        const lodgeCx: number = -26.0 + lSin * 1.3;
        const lodgeCz: number = -328.0 + lCos * 1.3;
        this.stampClearBoxRgba(originX, originZ, lodgeCx, lodgeCz, lCos, -lSin, 9.15, 7.45, worldSpan);
        this.stampClearBoxRgba(originX, originZ, -26.0 - lSin * 6.8, -328.0 - lCos * 6.8, lCos, -lSin, 2.80, 1.05, worldSpan);
        this.stampClearBoxRgba(originX, originZ, -26.0 + lSin * 9.1, -328.0 + lCos * 9.1, lCos, -lSin, 3.00, 1.00, worldSpan);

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

        // 1. Watering holes & feeders: tight clearances hugging the actual stone rims & wooden trough footprints!
        for (let i: number = 0; i < save.props.length; i++) {
            const pr = save.props[i]!;
            if (pr.indoor) continue;
            if (pr.itemId === 'water_s') this.stampClearCircleRgba(originX, originZ, pr.x, pr.z, 3.35);
            else if (pr.itemId === 'water_m') this.stampClearCircleRgba(originX, originZ, pr.x, pr.z, 6.25);
            else if (pr.itemId === 'water_l') this.stampClearCircleRgba(originX, originZ, pr.x, pr.z, 10.75);
            else if (pr.itemId === 'feeder_herb') {
                this.stampClearBoxRgba(originX, originZ, pr.x, pr.z, Math.cos(pr.yaw), -Math.sin(pr.yaw), 1.05, 0.62);
            } else if (pr.itemId === 'feeder_carn') {
                this.stampClearBoxRgba(originX, originZ, pr.x, pr.z, Math.cos(pr.yaw), -Math.sin(pr.yaw), 0.90, 0.62);
            }
        }

        // 2. Drivable Gate concrete thresholds: tight 10.3m x 1.36m clearance hugging the concrete sill!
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
                5.38,
                0.96,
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
