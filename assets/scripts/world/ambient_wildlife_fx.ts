import { BehaviourComponent } from '@engine/component/behaviour_component';
import { InstancedMesh3D } from '@engine/component/instanced_mesh_3d';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import { RanchTerrainPhysics } from './ranch_terrain_physics';

function applyButterflyMesh(mesh: InstancedMesh3D): void {
    const positions = new Float32Array([
        -0.15, 0.02,  0.09,
        -0.13, 0.01, -0.09,
         0.00, 0.00,  0.03,
         0.00, 0.00, -0.04,
         0.15, 0.02,  0.09,
         0.13, 0.01, -0.09,
         0.00, 0.00,  0.03,
         0.00, 0.00, -0.04,
    ]);
    const normals = new Float32Array([
        0, 1, 0,  0, 1, 0,  0, 1, 0,  0, 1, 0,
        0, 1, 0,  0, 1, 0,  0, 1, 0,  0, 1, 0,
    ]);
    const uvs = new Float32Array([
        0, 1,  0, 0,  0.5, 0.8,  0.5, 0.2,
        1, 1,  1, 0,  0.5, 0.8,  0.5, 0.2,
    ]);
    const colors = new Float32Array([
        1.0, 1.0, 1.0, 1.0,
        0.9, 0.9, 0.9, 1.0,
        0.05, 0.05, 0.05, 1.0,
        0.05, 0.05, 0.05, 1.0,
        1.0, 1.0, 1.0, 1.0,
        0.9, 0.9, 0.9, 1.0,
        0.05, 0.05, 0.05, 1.0,
        0.05, 0.05, 0.05, 1.0,
    ]);
    const indices = new Uint16Array([
        0, 2, 1,  1, 2, 3,
        4, 5, 6,  5, 7, 6,
    ]);
    mesh.setGeometry({
        positions,
        normals,
        uvs,
        colors,
        indices,
        bounds: { min: new Vector3(-0.3, -0.3, -0.3), max: new Vector3(0.3, 0.3, 0.3) },
    });
}

function applySunbeamTubeMesh(mesh: InstancedMesh3D): void {
    const sides = 8;
    const pos: number[] = [];
    const norm: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= sides; i++) {
        const u = i / sides;
        const a = u * Math.PI * 2.0;
        const ca = Math.cos(a), sa = Math.sin(a);
        pos.push(ca * 1.9, 0.0, sa * 1.9);
        norm.push(ca, 0.0, sa);
        uv.push(u, 0.0);
        col.push(1, 1, 1, 1);
        pos.push(ca * 0.95, 28.0, sa * 0.95);
        norm.push(ca, 0.0, sa);
        uv.push(u, 1.0);
        col.push(1, 1, 1, 1);
    }
    for (let i = 0; i < sides; i++) {
        const b0 = i * 2, t0 = b0 + 1, b1 = b0 + 2, t1 = b0 + 3;
        idx.push(b0, b1, t1, b0, t1, t0);
    }
    mesh.setGeometry({
        positions: new Float32Array(pos),
        normals: new Float32Array(norm),
        uvs: new Float32Array(uv),
        colors: new Float32Array(col),
        indices: new Uint16Array(idx),
        bounds: { min: new Vector3(-2.2, 0.0, -2.2), max: new Vector3(2.2, 28.5, 2.2) },
    });
}

/**
 * Hydrates GPU-instanced fluttering meadow butterflies, drifting golden sun-motes,
 * and tilted cathedral forest sunbeam shafts in 2 lightweight draw calls!
 */
@serializable()
export class AmbientWildlifeFX extends BehaviourComponent {
    @property({ group: 'World' })
    public worldId: string = 'ranch';

    @property({ group: 'Meshes' })
    public motesMesh: InstancedMesh3D | null = null;

    @property({ group: 'Meshes' })
    public sunbeamMesh: InstancedMesh3D | null = null;

    @skipSerialize() private built: boolean = false;
    @skipSerialize() private rng: number = 4207;

    private nextRand(): number {
        this.rng = (Math.imul(this.rng, 1664525) + 1013904223) >>> 0;
        return this.rng / 4294967296.0;
    }

    public override awake(): void {
        this.hydrate();
    }

    public override onEditorPreview(): void {
        this.built = false;
        this.hydrate();
    }

    private hydrate(): void {
        if (this.built) return;
        this.built = true;
        this.rng = this.worldId === 'sunlit_meadow' ? 88421 : 55109;

        if (this.motesMesh !== null) {
            applyButterflyMesh(this.motesMesh);
            const hotspots: readonly number[][] = this.worldId === 'sunlit_meadow'
                ? [
                    [  -95.0,  -220.0, 58.0, 56 ],
                    [  160.0,   -35.0, 62.0, 58 ],
                    [ -145.0,   255.0, 56.0, 52 ],
                    [  375.0,   215.0, 48.0, 74 ],
                    [  -10.0,  -385.0, 38.0, 34 ],
                    [   15.0,    65.0, 65.0, 46 ],
                    [ -455.0,  -345.0, 52.0, 42 ], // SW Mossy Fern Spring
                    [ -445.0,   385.0, 54.0, 44 ], // NW Elder Redwood Pond
                    [  445.0,  -345.0, 52.0, 40 ], // SE Basalt Spring Lagoon
                    [   35.0,   515.0, 46.0, 36 ], // Far-North Highland Tarn
                ]
                : [
                    [    0.0,  -315.0, 58.0, 42 ],
                    [  -35.0,    55.0, 52.0, 48 ],
                    [  -15.0,   -60.0, 42.0, 30 ],
                    [ -460.0,   260.0, 55.0, 36 ],
                ];

            let total: number = 0;
            for (let h = 0; h < hotspots.length; h++) total += hotspots[h]![3]!;
            this.motesMesh.setInstanceCapacity(total);
            let idx: number = 0;
            for (let h = 0; h < hotspots.length; h++) {
                const hs = hotspots[h]!;
                const cx = hs[0]!, cz = hs[1]!, rad = hs[2]!, count = hs[3]!;
                for (let k = 0; k < count; k++) {
                    const ang = this.nextRand() * Math.PI * 2.0;
                    const r = Math.sqrt(this.nextRand()) * rad;
                    const x = cx + Math.cos(ang) * r;
                    const z = cz + Math.sin(ang) * r;
                    const isButterfly = this.nextRand() < 0.62 ? 1.0 : 0.0;
                    const y = RanchTerrainPhysics.sampleHeight(x, z) + (isButterfly > 0.5 ? (1.0 + this.nextRand() * 2.6) : (1.5 + this.nextRand() * 6.5));
                    const yaw = this.nextRand() * Math.PI * 2.0;
                    const sc = isButterfly > 0.5 ? (0.85 + this.nextRand() * 0.55) : (0.28 + this.nextRand() * 0.25);
                    this.motesMesh.setInstanceTransformRaw(idx, x, y, z, 0.0, Math.sin(yaw * 0.5), 0.0, Math.cos(yaw * 0.5), sc, sc, sc);
                    this.motesMesh.setInstanceColor(idx, this.nextRand(), this.nextRand(), this.nextRand(), isButterfly);
                    idx++;
                }
            }
            this.motesMesh.setInstanceCount(idx);
            this.motesMesh.setLocalBounds({ min: new Vector3(-760, -20, -760), max: new Vector3(760, 80, 760) });
        }

        if (this.sunbeamMesh !== null) {
            applySunbeamTubeMesh(this.sunbeamMesh);
            const beams: readonly number[][] = this.worldId === 'sunlit_meadow'
                ? [
                    [  -12.0, -390.0, 2.2, 0.95 ],
                    [  -55.0, -310.0, 2.6, 0.88 ],
                    [  -92.0, -215.0, 3.0, 0.92 ],
                    [ -125.0, -110.0, 2.5, 0.85 ],
                    [   45.0,  -95.0, 2.8, 0.90 ],
                    [  155.0,  -30.0, 3.1, 0.95 ],
                    [   10.0,   75.0, 2.7, 0.85 ],
                    [  -80.0,  165.0, 2.6, 0.88 ],
                    [ -145.0,  255.0, 3.0, 0.92 ],
                    [  260.0,  140.0, 2.4, 0.88 ],
                    [  365.0,  210.0, 3.2, 1.15 ],
                    [  392.0,  235.0, 2.8, 1.10 ],
                    [  350.0,  245.0, 2.5, 1.00 ],
                    [ -455.0, -345.0, 3.1, 0.96 ], // SW Mossy Fern Spring beacon shaft
                    [ -445.0,  385.0, 3.2, 0.98 ], // NW Elder Redwood Pond beacon shaft
                    [  445.0, -345.0, 3.0, 0.94 ], // SE Basalt Spring Lagoon beacon shaft
                    [   35.0,  515.0, 2.8, 0.92 ], // Far-North Highland Tarn beacon shaft
                ]
                : [
                    [   -8.0, -310.0, 2.8, 0.65 ],
                    [  -35.0,   55.0, 3.0, 0.72 ],
                    [   85.0,  420.0, 2.6, 0.75 ],
                ];

            this.sunbeamMesh.setInstanceCapacity(beams.length);
            const qx = 0.16, qy = 0.0, qz = -0.16, qw = 0.974;
            for (let i = 0; i < beams.length; i++) {
                const bm = beams[i]!;
                const x = bm[0]!, z = bm[1]!, rad = bm[2]!, intensity = bm[3]!;
                const y = RanchTerrainPhysics.sampleHeight(x, z) - 1.2;
                this.sunbeamMesh.setInstanceTransformRaw(i, x, y, z, qx, qy, qz, qw, rad, 1.0, rad);
                this.sunbeamMesh.setInstanceColor(i, intensity, (i * 0.37) % 1.0, 1.0, 1.0);
            }
            this.sunbeamMesh.setInstanceCount(beams.length);
            this.sunbeamMesh.setLocalBounds({ min: new Vector3(-760, -20, -760), max: new Vector3(760, 120, 760) });
        }
    }
}
