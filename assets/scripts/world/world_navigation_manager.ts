import { BehaviourComponent } from '@engine/component/behaviour_component';
import { Vector3 } from '@engine/math/Vector3';
import { serializable, skipSerialize } from '@engine/metadata/fields';
import {
    NAV_AREA_BRIDGE,
    NAV_AREA_GRASS,
    NAV_AREA_MASK_LAND,
    NAV_AREA_MUD,
    NAV_AREA_ROAD,
    NAV_AREA_WATER,
    type NavPathResult,
    type NavRaycastResult,
} from '@engine/navigation/nav_types';
import { NavigationService } from '@engine/navigation/navigation_service';
import type { NavGrid3D } from '@engine/navigation/nav_grid_3d';
import { Node } from '@engine/node/node';
import type { SceneContext } from '@engine/scene/scene_context';
import { RanchTerrainPhysics } from './ranch_terrain_physics';
import { SUNLIT_MEADOW_PROP_COLLIDERS } from './sunlit_meadow_colliders';

class DynamicObstacleEntry {
    public readonly key: string;
    public obstacleId: number;
    public enabled: boolean;

    constructor(key: string, obstacleId: number, enabled: boolean) {
        this.key = key;
        this.obstacleId = obstacleId;
        this.enabled = enabled;
    }
}

class NamedLinkEntry {
    public readonly tag: string;
    public readonly linkId: number;

    constructor(tag: string, linkId: number) {
        this.tag = tag;
        this.linkId = linkId;
    }
}

/**
 * Scene-scoped bridge between Dino Frontier's worlds (`ranch.node` & `sunlit_meadow.node`)
 * and Gate Engine's deterministic multi-layer `NavigationService` / `NavGrid3D`.
 *
 * - Builds the terrain + static-landmark NavGrid3D with water/road/mud/grass area tags.
 * - Carves large Sunlit Meadow redwood/boulder/log obstacles, live player-built Ranch fences/gates,
 *   and the parked Safari Rig.
 * - Registers toggleable off-mesh bridge/wing-gate links and exposes fast deterministic
 *   `findPath`, `sampleNearestDry`, and `raycastLand` queries for `DinoHerdAI`.
 */
@serializable()
export class WorldNavigationManager extends BehaviourComponent {
    @skipSerialize() public static active: WorldNavigationManager | null = null;

    @skipSerialize() private isRanch: boolean = false;
    @skipSerialize() private navGrid: NavGrid3D | null = null;
    @skipSerialize() private builtWithBinaryHf: boolean = false;
    @skipSerialize() private carvedStaticFlora: boolean = false;
    @skipSerialize() private rigObstacleId: number = -1;
    @skipSerialize() private rigObstacleEnabled: boolean = false;
    @skipSerialize() private lastRigObsX: number = 1e9;
    @skipSerialize() private lastRigObsZ: number = 1e9;
    @skipSerialize() private lastRigObsYaw: number = 0.0;

    @skipSerialize() private readonly dynamicObstacles: DynamicObstacleEntry[] = [];
    @skipSerialize() private readonly namedLinks: NamedLinkEntry[] = [];
    @skipSerialize() private readonly posScratchA: Vector3 = new Vector3();
    @skipSerialize() private readonly posScratchB: Vector3 = new Vector3();
    @skipSerialize() private readonly extScratch: Vector3 = new Vector3();

    public static ensureInScene(scene: SceneContext | null, isRanch: boolean): WorldNavigationManager | null {
        if (scene === null) return null;
        if (WorldNavigationManager.active !== null
            && WorldNavigationManager.active.node !== null
            && !WorldNavigationManager.active.node.destroyed
            && WorldNavigationManager.active.node.scene === scene) {
            return WorldNavigationManager.active;
        }
        const host = new Node('WorldNavigationManager');
        host.transform.renderSpace = 'world';
        scene.addRoot(host);
        const mgr = new WorldNavigationManager();
        mgr.isRanch = isRanch;
        host.addComponent(mgr);
        WorldNavigationManager.active = mgr;
        mgr.buildNavGrid(scene);
        return mgr;
    }

    public static isReady(): boolean {
        const mgr = WorldNavigationManager.active;
        return mgr !== null && mgr.navGrid !== null && mgr.navGrid.isBuilt;
    }

    public override onDestroy(): void {
        if (WorldNavigationManager.active === this) {
            WorldNavigationManager.active = null;
        }
        this.navGrid = null;
        this.dynamicObstacles.length = 0;
        this.namedLinks.length = 0;
    }

    public override update(_dt: number): void {
        // Once the async 289x289 binary heightfield finishes streaming, upgrade the nav grid once if needed
        if (!this.builtWithBinaryHf && RanchTerrainPhysics.isBinaryHeightfieldReady()) {
            const scene = this.node?.scene ?? null;
            if (scene !== null) {
                this.builtWithBinaryHf = true;
                this.buildNavGrid(scene);
            }
        }
    }

    private buildNavGrid(scene: SceneContext): void {
        const nav = scene.services.find(NavigationService);
        if (nav === null) return;
        const hasTerr: boolean = RanchTerrainPhysics.hasActiveTerrain();
        this.builtWithBinaryHf = RanchTerrainPhysics.isBinaryHeightfieldReady();

        const halfBound: number = hasTerr ? (this.isRanch ? 460.0 : 620.0) : 112.0;
        const cellSize: number = hasTerr ? (this.isRanch ? 2.5 : 3.5) : 2.0;

        const grid = nav.buildFromScene(scene, {
            cellSize,
            boundsMinX: -halfBound,
            boundsMaxX: halfBound,
            boundsMinZ: -halfBound,
            boundsMaxZ: halfBound,
            agentRadius: 0.75,
            agentHeight: 2.4,
            maxSlopeDegrees: 38.0,
            stepHeight: 0.95,
            buildWalkableSurfaces: true,
            minObstacleHeight: 0.35,
            heightSampler: (wx: number, wz: number): number => RanchTerrainPhysics.sampleHeightOrZero(wx, wz),
            areaClassifier: (wx: number, _wy: number, wz: number, slopeDeg: number): number => {
                if (!hasTerr) return NAV_AREA_GRASS;
                if (slopeDeg > 38.0) return 0;
                const sc: number = RanchTerrainPhysics.sampleSurfaceCode(wx, wz);
                if (sc === 3 || RanchTerrainPhysics.isNearWater(wx, wz, 5.0)) return NAV_AREA_WATER;
                if (sc === 1 || sc === 5) return NAV_AREA_ROAD;
                if (sc === 2) return NAV_AREA_MUD;
                return NAV_AREA_GRASS;
            },
        });
        this.navGrid = grid;

        // Carve large static forest obstacles once (NavGrid3D preserves existing obstacles across binary-HF re-bake!)
        if (!this.isRanch && hasTerr && !this.carvedStaticFlora) {
            this.carvedStaticFlora = true;
            const d = SUNLIT_MEADOW_PROP_COLLIDERS;
            const count: number = Math.floor(d.length / 7);
            for (let i: number = 0; i < count; i++) {
                const off: number = i * 7;
                const cx: number = d[off]!;
                const cy: number = d[off + 1]!;
                const cz: number = d[off + 2]!;
                const yaw: number = d[off + 3]!;
                const sx: number = d[off + 4]!;
                const sy: number = d[off + 5]!;
                const sz: number = d[off + 6]!;
                // Carve large trunks, boulders, logs & spires directly into NavGrid (thin pines handled by local avoidance)
                if (sx < 1.75 && sz < 1.75) continue;
                if (Math.abs(cx) > halfBound - 4.0 || Math.abs(cz) > halfBound - 4.0) continue;
                this.posScratchA.set(cx, cy, cz);
                this.extScratch.set(sx * 0.5, sy * 0.5, sz * 0.5);
                grid.addObstacle({
                    shape: 'box',
                    position: this.posScratchA,
                    halfExtents: this.extScratch,
                    yaw,
                    carveMargin: 0.45,
                    blocking: true,
                    enabled: true,
                });
            }
        }

        // Register off-mesh bridge links so herds & packs traverse bridges cleanly across rivers/creeks!
        if (this.namedLinks.length === 0 && hasTerr) {
            if (!this.isRanch) {
                // Sunlit Meadow Riverbend Timber Safari Bridges (Center, West & East crossings!)
                this.addNamedLink(
                    grid,
                    'riverbend_bridge',
                    14.0, RanchTerrainPhysics.sampleHeight(14.0, 42.0), 42.0,
                    36.0, RanchTerrainPhysics.sampleHeight(36.0, 68.0), 68.0,
                    true,
                );
                this.addNamedLink(
                    grid,
                    'west_riverbend_bridge',
                    -158.0, RanchTerrainPhysics.sampleHeight(-158.0, -70.0), -70.0,
                    -150.0, RanchTerrainPhysics.sampleHeight(-150.0, -34.0), -34.0,
                    true,
                );
                this.addNamedLink(
                    grid,
                    'east_riverbend_bridge',
                    161.0, RanchTerrainPhysics.sampleHeight(161.0, -101.0), -101.0,
                    175.0, RanchTerrainPhysics.sampleHeight(175.0, -139.0), -139.0,
                    true,
                );
            } else {
                // Ranch Homestead Creek Footbridge at (-98, -14)
                this.addNamedLink(
                    grid,
                    'creek_bridge',
                    -98.0, RanchTerrainPhysics.sampleHeight(-98.0, -28.0), -28.0,
                    -98.0, RanchTerrainPhysics.sampleHeight(-98.0, 0.0), 0.0,
                    true,
                );
            }
        }
    }

    private addNamedLink(
        grid: NavGrid3D,
        tag: string,
        x0: number, y0: number, z0: number,
        x1: number, y1: number, z1: number,
        enabled: boolean,
    ): void {
        this.posScratchA.set(x0, y0, z0);
        this.posScratchB.set(x1, y1, z1);
        const id: number = grid.addLink({
            start: this.posScratchA,
            end: this.posScratchB,
            bidirectional: true,
            costMultiplier: 0.9,
            area: NAV_AREA_BRIDGE,
            tag,
            snapRadius: 8.0,
            enabled,
        });
        if (id >= 0) {
            this.namedLinks.push(new NamedLinkEntry(tag, id));
        }
    }

    public static setLinkEnabledByTag(tag: string, enabled: boolean): void {
        const mgr = WorldNavigationManager.active;
        if (mgr === null || mgr.navGrid === null) return;
        for (let i: number = 0; i < mgr.namedLinks.length; i++) {
            const entry = mgr.namedLinks[i]!;
            if (entry.tag === tag) {
                mgr.navGrid.setLinkEnabled(entry.linkId, enabled);
                return;
            }
        }
    }

    /** Keep the parked Safari Rig carved in the NavGrid so dinos route cleanly around it (disabled while speeding). */
    public static updateRigObstacle(x: number, y: number, z: number, yaw: number, shouldCarve: boolean): void {
        const mgr = WorldNavigationManager.active;
        if (mgr === null || mgr.navGrid === null || !mgr.navGrid.isBuilt) return;
        const grid = mgr.navGrid;

        if (!shouldCarve) {
            if (mgr.rigObstacleId >= 0 && mgr.rigObstacleEnabled) {
                grid.setObstacleEnabled(mgr.rigObstacleId, false);
                mgr.rigObstacleEnabled = false;
            }
            return;
        }

        const dx: number = x - mgr.lastRigObsX;
        const dz: number = z - mgr.lastRigObsZ;
        const dyaw: number = Math.abs(yaw - mgr.lastRigObsYaw);
        if (mgr.rigObstacleId < 0) {
            mgr.posScratchA.set(x, y + 1.1, z);
            mgr.extScratch.set(1.55, 1.35, 2.65);
            mgr.rigObstacleId = grid.addObstacle({
                shape: 'box',
                position: mgr.posScratchA,
                halfExtents: mgr.extScratch,
                yaw,
                carveMargin: 0.55,
                blocking: true,
                enabled: true,
            });
            mgr.rigObstacleEnabled = true;
            mgr.lastRigObsX = x;
            mgr.lastRigObsZ = z;
            mgr.lastRigObsYaw = yaw;
        } else if ((dx * dx + dz * dz) > 2.25 || dyaw > 0.22) {
            mgr.posScratchA.set(x, y + 1.1, z);
            mgr.extScratch.set(1.55, 1.35, 2.65);
            grid.updateObstacle(mgr.rigObstacleId, {
                shape: 'box',
                position: mgr.posScratchA,
                halfExtents: mgr.extScratch,
                yaw,
                carveMargin: 0.55,
                blocking: true,
                enabled: true,
            });
            mgr.rigObstacleEnabled = true;
            mgr.lastRigObsX = x;
            mgr.lastRigObsZ = z;
            mgr.lastRigObsYaw = yaw;
        } else if (!mgr.rigObstacleEnabled) {
            grid.setObstacleEnabled(mgr.rigObstacleId, true);
            mgr.rigObstacleEnabled = true;
        }
    }

    /** Register or update a named dynamic box obstacle (Ranch fence segments, toggleable gates, troughs, etc.). */
    public static setDynamicBoxObstacle(
        key: string,
        x: number,
        y: number,
        z: number,
        hx: number,
        hy: number,
        hz: number,
        yaw: number,
        enabled: boolean = true,
        carveMargin: number = 0.45,
    ): void {
        const mgr = WorldNavigationManager.active;
        if (mgr === null || mgr.navGrid === null || !mgr.navGrid.isBuilt) return;
        const grid = mgr.navGrid;
        mgr.posScratchA.set(x, y, z);
        mgr.extScratch.set(hx, hy, hz);

        for (let i: number = 0; i < mgr.dynamicObstacles.length; i++) {
            const e = mgr.dynamicObstacles[i]!;
            if (e.key === key) {
                grid.updateObstacle(e.obstacleId, {
                    shape: 'box',
                    position: mgr.posScratchA,
                    halfExtents: mgr.extScratch,
                    yaw,
                    carveMargin,
                    blocking: true,
                    enabled,
                });
                e.enabled = enabled;
                return;
            }
        }
        const id: number = grid.addObstacle({
            shape: 'box',
            position: mgr.posScratchA,
            halfExtents: mgr.extScratch,
            yaw,
            carveMargin,
            blocking: true,
            enabled,
        });
        if (id >= 0) {
            mgr.dynamicObstacles.push(new DynamicObstacleEntry(key, id, enabled));
        }
    }

    /** Toggle an existing named dynamic obstacle (e.g. opening/closing a Ranch paddock gate!). */
    public static setDynamicObstacleEnabled(key: string, enabled: boolean): void {
        const mgr = WorldNavigationManager.active;
        if (mgr === null || mgr.navGrid === null) return;
        for (let i: number = 0; i < mgr.dynamicObstacles.length; i++) {
            const e = mgr.dynamicObstacles[i]!;
            if (e.key === key) {
                if (e.enabled !== enabled) {
                    mgr.navGrid.setObstacleEnabled(e.obstacleId, enabled);
                    e.enabled = enabled;
                }
                return;
            }
        }
    }

    /** Remove a named dynamic obstacle (e.g. when demolishing a Ranch fence or prop). */
    public static removeDynamicObstacle(key: string): void {
        const mgr = WorldNavigationManager.active;
        if (mgr === null || mgr.navGrid === null) return;
        for (let i: number = 0; i < mgr.dynamicObstacles.length; i++) {
            const e = mgr.dynamicObstacles[i]!;
            if (e.key === key) {
                mgr.navGrid.removeObstacle(e.obstacleId);
                mgr.dynamicObstacles.splice(i, 1);
                return;
            }
        }
    }

    /** Deterministic land pathfinding query (`NAV_AREA_MASK_LAND`, smoothed, bridge-enabled). */
    public static findLandPath(
        fromX: number,
        fromZ: number,
        toX: number,
        toZ: number,
        allowPartial: boolean = true,
        maxIterations: number = 2400,
    ): NavPathResult | null {
        const mgr = WorldNavigationManager.active;
        if (mgr === null || mgr.navGrid === null || !mgr.navGrid.isBuilt) return null;
        mgr.posScratchA.set(fromX, RanchTerrainPhysics.sampleHeightOrZero(fromX, fromZ), fromZ);
        mgr.posScratchB.set(toX, RanchTerrainPhysics.sampleHeightOrZero(toX, toZ), toZ);
        return mgr.navGrid.findPath(mgr.posScratchA, mgr.posScratchB, {
            areaMask: NAV_AREA_MASK_LAND,
            smooth: true,
            allowPartial,
            allowLinks: true,
            snapRadius: 10.0,
            maxIterations,
        });
    }

    /** Deterministic nearest dry walkable point search (for water-free spawns and unstuck recovery). */
    public static sampleNearestDry(x: number, z: number, maxRadius: number, out: Vector3): boolean {
        const mgr = WorldNavigationManager.active;
        if (mgr === null || mgr.navGrid === null || !mgr.navGrid.isBuilt) return false;
        mgr.posScratchA.set(x, RanchTerrainPhysics.sampleHeightOrZero(x, z), z);
        const hit = mgr.navGrid.sampleNearestWalkable(mgr.posScratchA, maxRadius, {
            areaMask: NAV_AREA_MASK_LAND,
        });
        if (hit === null) return false;
        out.copy(hit.position);
        return true;
    }

    /** Fast 2D DDA line-of-sight nav raycast across walkable land (blocked by water, cliffs, fences & boulders). */
    public static raycastLand(fromX: number, fromZ: number, toX: number, toZ: number): NavRaycastResult | null {
        const mgr = WorldNavigationManager.active;
        if (mgr === null || mgr.navGrid === null || !mgr.navGrid.isBuilt) return null;
        mgr.posScratchA.set(fromX, RanchTerrainPhysics.sampleHeightOrZero(fromX, fromZ), fromZ);
        mgr.posScratchB.set(toX, RanchTerrainPhysics.sampleHeightOrZero(toX, toZ), toZ);
        return mgr.navGrid.raycastNav(mgr.posScratchA, mgr.posScratchB, {
            areaMask: NAV_AREA_MASK_LAND,
        });
    }
}
