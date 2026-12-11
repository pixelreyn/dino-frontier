import { BehaviourComponent } from '@engine/component/behaviour_component';
import { BoxCollider3D } from '@engine/component/box_collider_3d';
import { CharacterController3D } from '@engine/component/character_controller_3d';
import { VehicleController3D } from '@engine/component/vehicle_controller_3d';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import { Node } from '@engine/node/node';
import { getWorldPos } from '../dino_snapshot';
import { ProceduralDinoMesh } from '../procedural_dino_mesh';
import { SUNLIT_MEADOW_PROP_COLLIDERS } from './sunlit_meadow_colliders';

const STRIDE: number = 7; // [cx, cy, cz, yaw, sx, sy, sz]
const CELL_SIZE: number = 32.0;
const WORLD_OFFSET: number = 832.0;
const GRID_DIM: number = 54; // 54 * 32 = 1728m (> 1600m)
const POOL_SIZE: number = 128;
const STREAM_RADIUS: number = 54.0;

class ColliderPoolSlot {
    public readonly node: Node;
    public readonly box: BoxCollider3D;
    public propIndex: number = -1;

    constructor(node: Node, box: BoxCollider3D) {
        this.node = node;
        this.box = box;
    }
}

/**
 * Spatial-streamed static `BoxCollider3D` pool for instanced world flora & geology
 * (Giant Redwoods, Pines, Spruces, Willows, Mossy Boulders, Basalt Columns & Fallen Logs).
 *
 * Tracks the ACTUAL moving `VehicleController3D` and `CharacterController3D` child nodes
 * (not the static root `PrefabInstance` wrappers!) and keeps 128 reusable static `BoxCollider3D`
 * nodes pinned to every solid tree/boulder/log within 54m of both the player and Safari Rig.
 */
@serializable()
export class WorldFloraColliderManager extends BehaviourComponent {
    @property({ group: 'World', options: ['sunlit_meadow', 'none'], tooltip: 'Baked prop-collider dataset.' })
    public worldId: string = 'sunlit_meadow';

    @skipSerialize() public static active: WorldFloraColliderManager | null = null;

    @skipSerialize() private data: readonly number[] = [];
    @skipSerialize() private propCount: number = 0;
    @skipSerialize() private readonly cellBuckets: number[][] = [];
    @skipSerialize() private readonly pool: ColliderPoolSlot[] = [];
    @skipSerialize() private readonly desiredIndices: number[] = [];
    @skipSerialize() private readonly desiredSet: Set<number> = new Set<number>();
    @skipSerialize() private readonly assignedSet: Set<number> = new Set<number>();
    @skipSerialize() private lastAnchorAX: number = 1e9;
    @skipSerialize() private lastAnchorAZ: number = 1e9;
    @skipSerialize() private lastAnchorBX: number = 1e9;
    @skipSerialize() private lastAnchorBZ: number = 1e9;
    @skipSerialize() private refreshTimer: number = 0.0;
    @skipSerialize() private readonly rotScratch: Quaternion = new Quaternion();
    @skipSerialize() private readonly posScratchA: Vector3 = new Vector3();
    @skipSerialize() private readonly posScratchB: Vector3 = new Vector3();
    @skipSerialize() private rigNode: Node | null = null;
    @skipSerialize() private playerNode: Node | null = null;

    public override start(): void {
        WorldFloraColliderManager.active = this;
        this.data = this.worldId === 'sunlit_meadow' ? SUNLIT_MEADOW_PROP_COLLIDERS : [];
        this.propCount = Math.floor(this.data.length / STRIDE);
        this.buildSpatialGrid();
        this.buildColliderPool();
        this.resolveAnchors();
        this.refreshPool(true);
    }

    public override onDestroy(): void {
        if (WorldFloraColliderManager.active === this) {
            WorldFloraColliderManager.active = null;
        }
    }

    public override update(dt: number): void {
        if (this.propCount === 0) return;
        const safeDt: number = Number.isFinite(dt) && dt > 0.0 ? Math.min(dt, 0.1) : 1.0 / 60.0;
        this.refreshTimer += safeDt;
        if (this.refreshTimer < 0.08) return;
        this.refreshTimer = 0.0;
        this.refreshPool(false);
    }

    /**
     * O(1) spatial query: invokes `callback(x, z, radius)` for every solid tree/boulder
     * within `queryRadius` of `(qx, qz)`. Used by Dino AI to steer cleanly around instanced props.
     */
    public queryNearbyObstacles(
        qx: number,
        qz: number,
        queryRadius: number,
        callback: (ox: number, oz: number, radius: number) => void,
    ): void {
        if (this.propCount === 0) return;
        const d = this.data;
        const minCx: number = this.coordToCell(qx - queryRadius);
        const maxCx: number = this.coordToCell(qx + queryRadius);
        const minCz: number = this.coordToCell(qz - queryRadius);
        const maxCz: number = this.coordToCell(qz + queryRadius);

        for (let cz: number = minCz; cz <= maxCz; cz++) {
            const rowBase: number = cz * GRID_DIM;
            for (let cx: number = minCx; cx <= maxCx; cx++) {
                const bucket = this.cellBuckets[rowBase + cx];
                if (bucket === undefined || bucket.length === 0) continue;
                for (let i: number = 0; i < bucket.length; i++) {
                    const idx: number = bucket[i]!;
                    const off: number = idx * STRIDE;
                    const ox: number = d[off]!;
                    const oz: number = d[off + 2]!;
                    const sx: number = d[off + 4]!;
                    const sz: number = d[off + 6]!;
                    const rad: number = Math.max(sx, sz) * 0.52;
                    const dx: number = qx - ox;
                    const dz: number = qz - oz;
                    const lim: number = queryRadius + rad;
                    if (dx * dx + dz * dz < lim * lim) {
                        callback(ox, oz, rad);
                    }
                }
            }
        }
    }

    private coordToCell(v: number): number {
        const c: number = Math.floor((v + WORLD_OFFSET) / CELL_SIZE);
        return c < 0 ? 0 : (c >= GRID_DIM ? GRID_DIM - 1 : c);
    }

    private buildSpatialGrid(): void {
        this.cellBuckets.length = 0;
        const totalCells: number = GRID_DIM * GRID_DIM;
        for (let i: number = 0; i < totalCells; i++) {
            this.cellBuckets.push([]);
        }
        const d = this.data;
        for (let i: number = 0; i < this.propCount; i++) {
            const off: number = i * STRIDE;
            const cx: number = this.coordToCell(d[off]!);
            const cz: number = this.coordToCell(d[off + 2]!);
            this.cellBuckets[cz * GRID_DIM + cx]!.push(i);
        }
    }

    private buildColliderPool(): void {
        const owner = this.node;
        if (owner === null) return;
        this.pool.length = 0;
        for (let i: number = 0; i < POOL_SIZE; i++) {
            const n = new Node(`FloraColPool_${i}`);
            n.transform.renderSpace = 'world';
            n.transform.position.set(0.0, -500.0, 0.0);
            // Attach to scene FIRST so BoxCollider3D.onEnable() registers directly into PhysicsWorld3D!
            owner.addChild(n);
            const box = new BoxCollider3D();
            box.size.set(1.0, 4.0, 1.0);
            box.surfaceTag = 'default';
            n.addComponent(box);
            this.pool.push(new ColliderPoolSlot(n, box));
        }
    }

    private findVehicleNode(root: Node): Node | null {
        if (root.getComponent(VehicleController3D) !== null) return root;
        for (let i: number = 0; i < root.children.length; i++) {
            const found = this.findVehicleNode(root.children[i]!);
            if (found !== null) return found;
        }
        return null;
    }

    private findCharacterNode(root: Node): Node | null {
        if (root.getComponent(CharacterController3D) !== null) return root;
        for (let i: number = 0; i < root.children.length; i++) {
            const found = this.findCharacterNode(root.children[i]!);
            if (found !== null) return found;
        }
        return null;
    }

    private resolveAnchors(): void {
        const scene = this.node?.scene ?? null;
        if (scene === null) return;
        for (let i: number = 0; i < scene.roots.length; i++) {
            const r = scene.roots[i]!;
            if (this.rigNode === null || this.rigNode.destroyed) {
                const v = this.findVehicleNode(r);
                if (v !== null) this.rigNode = v;
            }
            if (this.playerNode === null || this.playerNode.destroyed) {
                const p = this.findCharacterNode(r);
                if (p !== null) this.playerNode = p;
            }
        }
    }

    private refreshPool(force: boolean): void {
        if (this.rigNode === null || this.rigNode.destroyed || this.playerNode === null || this.playerNode.destroyed) {
            this.resolveAnchors();
        }
        let ax: number = ProceduralDinoMesh.viewerX;
        let az: number = ProceduralDinoMesh.viewerZ;
        let hasSecond: boolean = false;
        let bx: number = ax;
        let bz: number = az;

        if (this.rigNode !== null && !this.rigNode.destroyed) {
            const rp = getWorldPos(this.rigNode, this.posScratchA);
            ax = rp.x;
            az = rp.z;
        }
        if (this.playerNode !== null && !this.playerNode.destroyed) {
            const pp = getWorldPos(this.playerNode, this.posScratchB);
            // Ignore parked capsule (-200m) while seated in Safari Rig
            if (pp.y > -50.0) {
                if (Math.abs(pp.x - ax) > 6.0 || Math.abs(pp.z - az) > 6.0) {
                    hasSecond = true;
                    bx = pp.x;
                    bz = pp.z;
                } else {
                    ax = pp.x;
                    az = pp.z;
                }
            }
        }

        const moveASq: number = (ax - this.lastAnchorAX) * (ax - this.lastAnchorAX)
            + (az - this.lastAnchorAZ) * (az - this.lastAnchorAZ);
        const moveBSq: number = hasSecond
            ? ((bx - this.lastAnchorBX) * (bx - this.lastAnchorBX) + (bz - this.lastAnchorBZ) * (bz - this.lastAnchorBZ))
            : 0.0;
        if (!force && moveASq < 6.25 && moveBSq < 6.25) {
            return;
        }
        this.lastAnchorAX = ax;
        this.lastAnchorAZ = az;
        this.lastAnchorBX = bx;
        this.lastAnchorBZ = bz;

        this.desiredIndices.length = 0;
        this.desiredSet.clear();
        this.collectWithin(ax, az, STREAM_RADIUS, POOL_SIZE);
        if (hasSecond && this.desiredIndices.length < POOL_SIZE) {
            this.collectWithin(bx, bz, STREAM_RADIUS * 0.80, POOL_SIZE);
        }

        // Keep already-assigned colliders pinned in place so untouched BVH entries stay clean (zero churn!)
        this.assignedSet.clear();
        for (let s: number = 0; s < this.pool.length; s++) {
            const slot = this.pool[s]!;
            if (slot.propIndex >= 0 && this.desiredSet.has(slot.propIndex)) {
                this.assignedSet.add(slot.propIndex);
            } else {
                slot.propIndex = -1;
            }
        }

        let slotCursor: number = 0;
        const d = this.data;
        for (let i: number = 0; i < this.desiredIndices.length; i++) {
            const propIdx: number = this.desiredIndices[i]!;
            if (this.assignedSet.has(propIdx)) continue;
            while (slotCursor < this.pool.length && this.pool[slotCursor]!.propIndex >= 0) {
                slotCursor++;
            }
            if (slotCursor >= this.pool.length) break;

            const slot = this.pool[slotCursor]!;
            slot.propIndex = propIdx;
            const off: number = propIdx * STRIDE;
            const cx: number = d[off]!;
            const cy: number = d[off + 1]!;
            const cz: number = d[off + 2]!;
            const yaw: number = d[off + 3]!;
            const sx: number = d[off + 4]!;
            const sy: number = d[off + 5]!;
            const sz: number = d[off + 6]!;
            const hy: number = yaw * 0.5;
            this.rotScratch.set(0.0, Math.sin(hy), 0.0, Math.cos(hy));
            slot.node.transform.position.set(cx, cy, cz);
            slot.node.transform.rotation.copy(this.rotScratch);
            slot.box.size.set(sx, sy, sz);
            slotCursor++;
        }

        // Park unused pool slots far below the terrain
        for (let s: number = 0; s < this.pool.length; s++) {
            const slot = this.pool[s]!;
            if (slot.propIndex < 0 && slot.node.transform.position.y > -400.0) {
                slot.node.transform.position.set(0.0, -500.0, 0.0);
            }
        }
    }

    private collectWithin(cxW: number, czW: number, radius: number, maxCount: number): void {
        const d = this.data;
        const rSq: number = radius * radius;
        const minCx: number = this.coordToCell(cxW - radius);
        const maxCx: number = this.coordToCell(cxW + radius);
        const minCz: number = this.coordToCell(czW - radius);
        const maxCz: number = this.coordToCell(czW + radius);

        for (let cz: number = minCz; cz <= maxCz; cz++) {
            const rowBase: number = cz * GRID_DIM;
            for (let cx: number = minCx; cx <= maxCx; cx++) {
                const bucket = this.cellBuckets[rowBase + cx];
                if (bucket === undefined || bucket.length === 0) continue;
                for (let i: number = 0; i < bucket.length; i++) {
                    const idx: number = bucket[i]!;
                    if (this.desiredSet.has(idx)) continue;
                    const off: number = idx * STRIDE;
                    const dx: number = d[off]! - cxW;
                    const dz: number = d[off + 2]! - czW;
                    if (dx * dx + dz * dz <= rSq) {
                        this.desiredSet.add(idx);
                        this.desiredIndices.push(idx);
                        if (this.desiredIndices.length >= maxCount) return;
                    }
                }
            }
        }
    }
}
