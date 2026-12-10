import {
    findBuildItem,
    wingLabel,
    type SavedFencePost,
    type SavedFenceSegment,
    type SavedRanchProp,
} from './ranch_build_types';
import { RanchTerrainPhysics } from '../world/ranch_terrain_physics';

export class PolygonVertex2D {
    public readonly x: number;
    public readonly z: number;

    constructor(x: number, z: number) {
        this.x = x;
        this.z = z;
    }
}

export class EnclosureInfo {
    public readonly id: number;
    public readonly name: string;
    public readonly polygon: PolygonVertex2D[];
    public readonly centerX: number;
    public readonly centerZ: number;
    public readonly areaSqm: number;
    public readonly minFenceTier: number;
    public readonly hasGate: boolean;
    public readonly hasNaturalWater: boolean;
    public readonly waterScore: number;
    public readonly herbivoreFeeders: number;
    public readonly carnivoreFeeders: number;
    public readonly enrichmentCount: number;
    public readonly wingCode: number;

    constructor(
        id: number,
        name: string,
        polygon: PolygonVertex2D[],
        centerX: number,
        centerZ: number,
        areaSqm: number,
        minFenceTier: number,
        hasGate: boolean,
        hasNaturalWater: boolean,
        waterScore: number,
        herbivoreFeeders: number,
        carnivoreFeeders: number,
        enrichmentCount: number,
        wingCode: number,
    ) {
        this.id = id;
        this.name = name;
        this.polygon = polygon;
        this.centerX = centerX;
        this.centerZ = centerZ;
        this.areaSqm = areaSqm;
        this.minFenceTier = minFenceTier;
        this.hasGate = hasGate;
        this.hasNaturalWater = hasNaturalWater;
        this.waterScore = waterScore;
        this.herbivoreFeeders = herbivoreFeeders;
        this.carnivoreFeeders = carnivoreFeeders;
        this.enrichmentCount = enrichmentCount;
        this.wingCode = wingCode;
    }

    public summaryLine(): string {
        const gateTag: string = this.hasGate ? 'Gate OK' : 'No Gate';
        const waterTag: string = this.waterScore > 0
            ? (this.hasNaturalWater ? `Water ${this.waterScore} (Natural)` : `Water ${this.waterScore}`)
            : 'No Water';
        const feedTag: string = `Feed H:${this.herbivoreFeeders} C:${this.carnivoreFeeders}`;
        return `${this.name} (${Math.round(this.areaSqm)} m2 | T${this.minFenceTier} | ${gateTag} | ${waterTag} | ${feedTag} | Enrich:${this.enrichmentCount} | ${wingLabel(this.wingCode)})`;
    }
}

class HalfEdge {
    public readonly index: number;
    public readonly from: number; // post array index
    public readonly to: number;   // post array index
    public readonly twin: number;  // half-edge index of reverse
    public readonly angle: number;
    public readonly tier: number;
    public readonly isGate: boolean;
    public visited: boolean = false;

    constructor(
        index: number,
        from: number,
        to: number,
        twin: number,
        angle: number,
        tier: number,
        isGate: boolean,
    ) {
        this.index = index;
        this.from = from;
        this.to = to;
        this.twin = twin;
        this.angle = angle;
        this.tier = tier;
        this.isGate = isGate;
    }
}

/** Standard ray-casting point-in-polygon test in XZ world coordinates. */
export function pointInPolygonXZ(poly: readonly PolygonVertex2D[], x: number, z: number): boolean {
    const n: number = poly.length;
    if (n < 3) return false;
    let inside: boolean = false;
    for (let i: number = 0, j: number = n - 1; i < n; j = i++) {
        const pi = poly[i]!;
        const pj = poly[j]!;
        const crosses: boolean = (pi.z > z) !== (pj.z > z);
        if (crosses) {
            const hitX: number = ((pj.x - pi.x) * (z - pi.z)) / (pj.z - pi.z) + pi.x;
            if (x < hitX) inside = !inside;
        }
    }
    return inside;
}

/**
 * Deterministic Planar Polygon Enclosure Solver:
 * Extracts all minimal closed pen polygons from the post-and-segment fence graph,
 * computes exact Shoelace area, bounding min fence tier, drivable gate presence,
 * natural + placed water coverage, feeders, enrichment, and biome wing!
 */
export class EnclosureSolver {
    public static solve(
        posts: readonly SavedFencePost[],
        segments: readonly SavedFenceSegment[],
        props: readonly SavedRanchProp[],
        terrain: RanchTerrainPhysics | null = null,
    ): EnclosureInfo[] {
        const postCount: number = posts.length;
        if (postCount < 3 || segments.length < 3) return [];

        // Map post netId -> compact 0..N-1 index
        const idToIdx = new Map<number, number>();
        for (let i: number = 0; i < postCount; i++) {
            idToIdx.set(posts[i]!.netId, i);
        }

        // Build twin directed half-edges & per-vertex outgoing adjacency lists
        const edges: HalfEdge[] = [];
        const outgoing: number[][] = [];
        for (let i: number = 0; i < postCount; i++) outgoing.push([]);

        for (let i: number = 0; i < segments.length; i++) {
            const seg = segments[i]!;
            const a = idToIdx.get(seg.postA);
            const b = idToIdx.get(seg.postB);
            if (a === undefined || b === undefined || a === b) continue;
            const pa = posts[a]!;
            const pb = posts[b]!;
            const dx: number = pb.x - pa.x;
            const dz: number = pb.z - pa.z;
            if (dx * dx + dz * dz < 0.25) continue;

            const eAB: number = edges.length;
            const eBA: number = eAB + 1;
            const angAB: number = Math.atan2(dz, dx);
            const angBA: number = Math.atan2(-dz, -dx);
            edges.push(new HalfEdge(eAB, a, b, eBA, angAB, seg.tier, seg.isGate));
            edges.push(new HalfEdge(eBA, b, a, eAB, angBA, seg.tier, seg.isGate));
            outgoing[a]!.push(eAB);
            outgoing[b]!.push(eBA);
        }

        // Sort each vertex's outgoing half-edges strictly CCW by polar angle
        for (let v: number = 0; v < postCount; v++) {
            const list = outgoing[v]!;
            list.sort((ea, eb) => edges[ea]!.angle - edges[eb]!.angle);
        }

        // Extract minimal faces via planar half-edge left-turn walk
        const results: EnclosureInfo[] = [];
        const maxSteps: number = edges.length + 2;

        for (let startIdx: number = 0; startIdx < edges.length; startIdx++) {
            if (edges[startIdx]!.visited) continue;

            const faceEdges: HalfEdge[] = [];
            let cur: number = startIdx;
            let closed: boolean = false;
            let guard: number = 0;

            while (guard < maxSteps) {
                guard++;
                const he = edges[cur]!;
                if (he.visited) break;
                he.visited = true;
                faceEdges.push(he);

                // Find twin edge in destination vertex's CCW list and step to previous (sharpest left turn!)
                const vList = outgoing[he.to]!;
                const deg: number = vList.length;
                if (deg === 0) break;
                let twinPos: number = -1;
                for (let k: number = 0; k < deg; k++) {
                    if (vList[k]! === he.twin) {
                        twinPos = k;
                        break;
                    }
                }
                if (twinPos < 0) break;
                const nextEdge: number = vList[(twinPos - 1 + deg) % deg]!;
                if (nextEdge === startIdx) {
                    closed = true;
                    break;
                }
                cur = nextEdge;
            }

            if (!closed || faceEdges.length < 3) continue;

            // Reject degenerate faces that backtrack along dangling spurs (same edge + twin in one face)
            let hasSpur: boolean = false;
            for (let i: number = 0; i < faceEdges.length; i++) {
                const twinId: number = faceEdges[i]!.twin;
                for (let j: number = i + 1; j < faceEdges.length; j++) {
                    if (faceEdges[j]!.index === twinId) {
                        hasSpur = true;
                        break;
                    }
                }
                if (hasSpur) break;
            }
            if (hasSpur) continue;

            // Compute signed Shoelace area (positive = interior bounded face in our left-turn convention!)
            const poly: PolygonVertex2D[] = [];
            let signedArea2: number = 0.0;
            let minX: number = 1e9, maxX: number = -1e9;
            let minZ: number = 1e9, maxZ: number = -1e9;
            let minTier: number = 3;
            let hasGate: boolean = false;

            for (let i: number = 0; i < faceEdges.length; i++) {
                const he = faceEdges[i]!;
                const p0 = posts[he.from]!;
                const p1 = posts[he.to]!;
                poly.push(new PolygonVertex2D(p0.x, p0.z));
                signedArea2 += p0.x * p1.z - p1.x * p0.z;
                if (p0.x < minX) minX = p0.x;
                if (p0.x > maxX) maxX = p0.x;
                if (p0.z < minZ) minZ = p0.z;
                if (p0.z > maxZ) maxZ = p0.z;
                if (he.tier < minTier) minTier = he.tier;
                if (he.isGate) hasGate = true;
            }

            // Negative signed area corresponds to the unbounded exterior face; skip it!
            const signedArea: number = signedArea2 * 0.5;
            if (signedArea <= 36.0) continue;

            // Polygon centroid via area-weighted Shoelace formula
            let cx: number = 0.0;
            let cz: number = 0.0;
            for (let i: number = 0; i < poly.length; i++) {
                const a = poly[i]!;
                const b = poly[(i + 1) % poly.length]!;
                const cross: number = a.x * b.z - b.x * a.z;
                cx += (a.x + b.x) * cross;
                cz += (a.z + b.z) * cross;
            }
            const inv6A: number = 1.0 / (6.0 * signedArea);
            cx *= inv6A;
            cz *= inv6A;

            // Tally placed Habitat Kits inside this enclosure polygon
            let waterScore: number = 0;
            let herbFeeders: number = 0;
            let carnFeeders: number = 0;
            let enrichmentCount: number = 0;

            for (let i: number = 0; i < props.length; i++) {
                const pr = props[i]!;
                if (pr.indoor) continue;
                if (!pointInPolygonXZ(poly, pr.x, pr.z)) continue;
                const def = findBuildItem(pr.itemId);
                if (def === null) continue;
                if (def.waterScore > 0) waterScore += def.waterScore;
                if (def.kind === 'feeder_herbivore') herbFeeders++;
                else if (def.kind === 'feeder_carnivore') carnFeeders++;
                else if (def.kind === 'enrichment') enrichmentCount++;
            }

            // Detect natural creek/pond/oasis water inside the pen via a 5x5 interior sample grid!
            let hasNaturalWater: boolean = false;
            let wingCode: number = 0;
            if (terrain !== null) {
                wingCode = RanchTerrainPhysics.sampleWingCode(cx, cz);
                const steps: number = 5;
                for (let gx: number = 0; gx < steps && !hasNaturalWater; gx++) {
                    const sx: number = minX + ((gx + 0.5) / steps) * (maxX - minX);
                    for (let gz: number = 0; gz < steps; gz++) {
                        const sz: number = minZ + ((gz + 0.5) / steps) * (maxZ - minZ);
                        if (!pointInPolygonXZ(poly, sx, sz)) continue;
                        if (RanchTerrainPhysics.sampleSurfaceCode(sx, sz) === 3) {
                            hasNaturalWater = true;
                            waterScore += 2;
                            break;
                        }
                    }
                }
            }

            const penIndex: number = results.length + 1;
            results.push(new EnclosureInfo(
                penIndex,
                `Paddock #${penIndex}`,
                poly,
                cx,
                cz,
                signedArea,
                minTier,
                hasGate,
                hasNaturalWater,
                waterScore,
                herbFeeders,
                carnFeeders,
                enrichmentCount,
                wingCode,
            ));
        }

        // Deterministic sort by centroid so pen numbering never flickers across frames/saves!
        results.sort((a, b) => (a.centerZ - b.centerZ) || (a.centerX - b.centerX));
        return results;
    }

    public static findEnclosureAt(enclosures: readonly EnclosureInfo[], x: number, z: number): EnclosureInfo | null {
        for (let i: number = 0; i < enclosures.length; i++) {
            const enc = enclosures[i]!;
            if (pointInPolygonXZ(enc.polygon, x, z)) return enc;
        }
        return null;
    }
}
