import { BehaviourComponent } from '@engine/component/behaviour_component';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { serializable, skipSerialize } from '@engine/metadata/fields';
import type { DinoBehaviorState } from '../dino_snapshot';
import { ProceduralDinoMesh } from '../procedural_dino_mesh';
import { RanchTerrainPhysics } from '../world/ranch_terrain_physics';
import { WorldNavigationManager } from '../world/world_navigation_manager';
import { EnclosureInfo, PolygonVertex2D, pointInPolygonXZ } from './enclosure_solver';
import {
    SavedRanchDino,
    SavedRanchProp,
    dinoIsCarnivore,
    dinoIsQuadruped,
    dinoMinAreaSqm,
    dinoMinFenceTier,
    findBuildItem,
} from './ranch_build_types';

const AXIS_Y: Vector3 = new Vector3(0.0, 1.0, 0.0);

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : (v > hi ? hi : v);
}

function wrapAngle(a: number): number {
    let r: number = a;
    while (r > Math.PI) r -= Math.PI * 2.0;
    while (r < -Math.PI) r += Math.PI * 2.0;
    return r;
}

function pointToSegDistSq(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
    const vx: number = bx - ax;
    const vz: number = bz - az;
    const lenSq: number = vx * vx + vz * vz;
    if (lenSq < 1e-5) {
        const dx: number = px - ax;
        const dz: number = pz - az;
        return dx * dx + dz * dz;
    }
    const t: number = clamp(((px - ax) * vx + (pz - az) * vz) / lenSq, 0.0, 1.0);
    const cx: number = ax + vx * t;
    const cz: number = az + vz * t;
    const dx: number = px - cx;
    const dz: number = pz - cz;
    return dx * dx + dz * dz;
}

function minEdgeDistSq(poly: readonly PolygonVertex2D[], x: number, z: number): number {
    let best: number = 1e9;
    const n: number = poly.length;
    for (let i: number = 0; i < n; i++) {
        const a = poly[i]!;
        const b = poly[(i + 1) % n]!;
        const d2: number = pointToSegDistSq(x, z, a.x, a.z, b.x, b.z);
        if (d2 < best) best = d2;
    }
    return best;
}

/** Solid obstacle avoidance radius around placed pen props (keeps dinos outside pond rims, boulders & troughs!). */
function propAvoidRadius(itemId: string): number {
    if (itemId === 'water_s') return 3.85;
    if (itemId === 'water_m') return 6.75;
    if (itemId === 'water_l') return 11.40;
    if (itemId === 'feeder_herb') return 2.25;
    if (itemId === 'feeder_carn') return 1.85;
    if (itemId === 'enrich_scratch') return 1.15;
    return 0.0; // Shade canopies & small decor are walk-under / non-blocking
}

export class HappinessReport {
    public readonly score: number;
    public readonly missingHint: string;

    constructor(score: number, missingHint: string) {
        this.score = score;
        this.missingHint = missingHint;
    }
}

/**
 * Cozy, low-chore Happiness evaluator (zero starvation or death — strictly positive sanctuary care!).
 */
export function evaluateDinoHappiness(
    species: string,
    enclosure: EnclosureInfo | null,
    holdingPadTier: number,
): HappinessReport {
    if (enclosure === null) {
        // Cozy temporary quarantine holding pad (safe, capped around 48-60% until moved into a full pen!)
        const padScore: number = holdingPadTier >= 3 ? 62 : (holdingPadTier === 2 ? 55 : 48);
        return new HappinessReport(padScore, 'Build a fenced pen & drive rig inside to relocate');
    }

    let score: number = 30; // Guaranteed cozy baseline
    let hint: string = '';

    const needArea: number = dinoMinAreaSqm(species);
    if (enclosure.areaSqm >= needArea) {
        score += 18;
    } else {
        score += Math.round(18 * clamp(enclosure.areaSqm / needArea, 0.25, 0.95));
        hint = `Needs ${needArea}m² space (has ${Math.round(enclosure.areaSqm)}m²)`;
    }

    const needTier: number = dinoMinFenceTier(species);
    if (enclosure.minFenceTier >= needTier) {
        score += 15;
    } else {
        score += 5;
        if (hint === '') hint = `Upgrade fences to Tier ${needTier}`;
    }

    if (enclosure.waterScore >= 1 || enclosure.hasNaturalWater) {
        score += 15;
    } else if (hint === '') {
        hint = 'Add a Watering Hole';
    }

    const isCarn: boolean = dinoIsCarnivore(species);
    const hasFeeder: boolean = isCarn ? (enclosure.carnivoreFeeders >= 1) : (enclosure.herbivoreFeeders >= 1);
    if (hasFeeder) {
        score += 14;
    } else if (hint === '') {
        hint = isCarn ? 'Add a Carnivore Bio-Feeder' : 'Add a Herbivore Feeder';
    }

    if (enclosure.enrichmentCount >= 1) {
        score += 8;
    } else if (hint === '') {
        hint = 'Add a Scratching Post or Shade Canopy';
    }

    return new HappinessReport(clamp(Math.round(score), 30, 100), hint === '' ? 'Thriving!' : hint);
}

/**
 * Cozy, low-chore Ranch Sanctuary Dinosaur AI (`ranch.node`).
 *
 * Contained cleanly within its assigned `EnclosureInfo` polygon (or Holding Pad circle),
 * wandering between placed feeders, watering holes, and enrichment props while driving
 * Gate's GPU-skinned `ProceduralDinoMesh`!
 */
@serializable()
export class RanchDinoAI extends BehaviourComponent {
    @skipSerialize() public record: SavedRanchDino | null = null;
    @skipSerialize() public enclosure: EnclosureInfo | null = null;
    @skipSerialize() public penProps: SavedRanchProp[] = [];
    @skipSerialize() public penMates: RanchDinoAI[] = [];
    @skipSerialize() public holdingPadX: number = 22.0;
    @skipSerialize() public holdingPadZ: number = -310.0;
    @skipSerialize() public holdingPadRadius: number = 5.0;
    @skipSerialize() public holdingPadTier: number = 1;
    @skipSerialize() public lookInterestX: number = 0.0;
    @skipSerialize() public lookInterestZ: number = 0.0;
    @skipSerialize() public hasLookInterest: boolean = false;

    @skipSerialize() public posX: number = 0.0;
    @skipSerialize() public posY: number = 7.5;
    @skipSerialize() public posZ: number = 0.0;
    @skipSerialize() public yaw: number = 0.0;
    @skipSerialize() public speed: number = 0.0;
    @skipSerialize() public activity: string = 'wander'; // 'wander' | 'graze' | 'drink' | 'enrich' | 'rest'
    @skipSerialize() public happiness: number = 80;
    @skipSerialize() public happinessHint: string = 'Thriving!';
    @skipSerialize() public replicatedMode: boolean = false;

    @skipSerialize() private repTargetX: number = 0.0;
    @skipSerialize() private repTargetY: number = 7.5;
    @skipSerialize() private repTargetZ: number = 0.0;
    @skipSerialize() private repTargetYaw: number = 0.0;
    @skipSerialize() private repTargetSpeed: number = 0.0;
    @skipSerialize() private hasRepPose: boolean = false;

    @skipSerialize() private mesh: ProceduralDinoMesh | null = null;
    @skipSerialize() private targetX: number = 0.0;
    @skipSerialize() private targetZ: number = 0.0;
    @skipSerialize() private readonly navWaypoints: Vector3[] = [];
    @skipSerialize() private navWpIndex: number = 0;
    @skipSerialize() private steerX: number = 0.0;
    @skipSerialize() private steerZ: number = 0.0;
    @skipSerialize() private stateTimer: number = 2.0;
    @skipSerialize() private stuckTimer: number = 0.0;
    @skipSerialize() private stuckCheckX: number = 0.0;
    @skipSerialize() private stuckCheckZ: number = 0.0;
    @skipSerialize() private rngState: number = 12345;
    @skipSerialize() private readonly qRot: Quaternion = new Quaternion();

    public configure(
        rec: SavedRanchDino,
        enclosure: EnclosureInfo | null,
        allProps: readonly SavedRanchProp[],
        holdingX: number,
        holdingZ: number,
        holdingRadius: number,
        holdingTier: number,
    ): void {
        this.record = rec;
        this.enclosure = enclosure;
        this.holdingPadX = holdingX;
        this.holdingPadZ = holdingZ;
        this.holdingPadRadius = holdingRadius;
        this.holdingPadTier = holdingTier;
        this.rngState = ((rec.netId * 1664525) + 1013904223) >>> 0;

        // Filter props belonging to this enclosure so the dino walks to real feeders/water/enrichment!
        this.penProps = [];
        if (enclosure !== null) {
            for (let i: number = 0; i < allProps.length; i++) {
                const pr = allProps[i]!;
                if (!pr.indoor && pointInPolygonXZ(enclosure.polygon, pr.x, pr.z)) {
                    this.penProps.push(pr);
                }
            }
        }

        const report = evaluateDinoHappiness(rec.species, enclosure, holdingTier);
        this.happiness = report.score;
        this.happinessHint = report.missingHint;
        rec.happiness = report.score;

        this.posX = rec.x;
        this.posZ = rec.z;
        this.yaw = rec.yaw;
        this.snapInsideBounds();
        this.posY = RanchTerrainPhysics.sampleHeight(this.posX, this.posZ);
        this.pickNextGoal();
        this.applyNodeTransform();
    }

    public updateEnclosureContext(
        enclosure: EnclosureInfo | null,
        allProps: readonly SavedRanchProp[],
        holdingRadius: number,
        holdingTier: number,
    ): void {
        this.enclosure = enclosure;
        this.holdingPadRadius = holdingRadius;
        this.holdingPadTier = holdingTier;
        this.penProps = [];
        if (enclosure !== null) {
            for (let i: number = 0; i < allProps.length; i++) {
                const pr = allProps[i]!;
                if (!pr.indoor && pointInPolygonXZ(enclosure.polygon, pr.x, pr.z)) {
                    this.penProps.push(pr);
                }
            }
        }
        if (this.record !== null) {
            const report = evaluateDinoHappiness(this.record.species, enclosure, holdingTier);
            this.happiness = report.score;
            this.happinessHint = report.missingHint;
            this.record.happiness = report.score;
        }
        this.snapInsideBounds();
    }

    public override start(): void {
        if (this.node !== null) {
            this.mesh = this.node.getComponent(ProceduralDinoMesh);
        }
    }

    public applyReplicatedPose(
        x: number,
        y: number,
        z: number,
        yaw: number,
        speed: number,
        activity: string,
        happiness: number,
    ): void {
        this.repTargetX = x;
        this.repTargetY = y;
        this.repTargetZ = z;
        this.repTargetYaw = yaw;
        this.repTargetSpeed = speed;
        this.activity = activity;
        this.happiness = happiness;
        if (!this.hasRepPose) {
            this.posX = x;
            this.posY = y;
            this.posZ = z;
            this.yaw = yaw;
            this.speed = speed;
            this.hasRepPose = true;
            this.applyNodeTransform();
        }
    }

    public override fixedUpdate(dt: number): void {
        const rec = this.record;
        if (rec === null || this.node === null) return;
        if (this.mesh === null) {
            this.mesh = this.node.getComponent(ProceduralDinoMesh);
        }

        const safeDt: number = clamp(dt, 0.001, 0.05);

        if (this.replicatedMode) {
            if (this.hasRepPose) {
                const a: number = 1.0 - Math.exp(-12.0 * safeDt);
                this.posX += (this.repTargetX - this.posX) * a;
                this.posY += (this.repTargetY - this.posY) * a;
                this.posZ += (this.repTargetZ - this.posZ) * a;
                this.yaw = wrapAngle(this.yaw + wrapAngle(this.repTargetYaw - this.yaw) * a);
                this.speed += (this.repTargetSpeed - this.speed) * a;
                this.applyNodeTransform();
                if (this.mesh !== null) {
                    const snap = this.mesh.snapshot;
                    snap.posX = this.posX;
                    snap.posY = this.posY;
                    snap.posZ = this.posZ;
                    snap.yaw = this.yaw;
                    snap.speed = this.speed;
                    snap.stamina = 100.0;
                    snap.maxStamina = 100.0;
                    snap.behaviorState = (this.activity === 'graze' || this.activity === 'drink')
                        ? 'graze'
                        : (this.speed > 0.25 ? 'patrol' : 'idle');
                    snap.hasLookTarget = this.hasLookInterest && this.activity !== 'graze' && this.activity !== 'drink';
                    snap.lookTargetX = this.lookInterestX;
                    snap.lookTargetY = this.posY + 1.4;
                    snap.lookTargetZ = this.lookInterestZ;
                }
            }
            return;
        }

        this.stateTimer -= safeDt;

        const isQuad: boolean = dinoIsQuadruped(rec.species);
        const walkSpd: number = isQuad ? 1.85 : (rec.species === 'velociraptor' ? 2.55 : 2.35);
        const turnSpd: number = isQuad ? 1.9 : 3.2;

        let desiredSpeed: number = 0.0;
        let yawRate: number = 0.0;
        let animState: DinoBehaviorState = 'idle';

        if (this.activity === 'wander') {
            const goalDx: number = this.targetX - this.posX;
            const goalDz: number = this.targetZ - this.posZ;
            const goalDist: number = Math.sqrt(goalDx * goalDx + goalDz * goalDz);
            if (goalDist < 1.35 || this.stateTimer <= 0.0) {
                this.arriveAtGoal();
            } else {
                this.resolveNavWaypoint();
                const dx: number = this.steerX - this.posX;
                const dz: number = this.steerZ - this.posZ;
                const desiredYaw: number = Math.atan2(dx, dz);
                const diff: number = wrapAngle(desiredYaw - this.yaw);
                const maxStep: number = turnSpd * safeDt;
                const dYaw: number = clamp(diff, -maxStep, maxStep);
                this.yaw = wrapAngle(this.yaw + dYaw);
                yawRate = dYaw / safeDt;
                desiredSpeed = walkSpd * clamp(1.0 - Math.abs(diff) * 0.45, 0.35, 1.0);
                animState = 'patrol';
            }
        } else if (this.activity === 'graze' || this.activity === 'drink') {
            desiredSpeed = 0.0;
            animState = 'graze';
            if (this.stateTimer <= 0.0) {
                this.pickNextGoal();
            }
        } else if (this.activity === 'enrich') {
            desiredSpeed = 0.0;
            animState = 'idle';
            if (this.stateTimer <= 0.0) {
                this.pickNextGoal();
            }
        } else {
            // Calm cozy rest/idle
            desiredSpeed = 0.0;
            animState = 'idle';
            if (this.stateTimer <= 0.0) {
                this.pickNextGoal();
            }
        }

        // Smooth speed acceleration & gentle herdmate separation
        const accel: number = 1.0 - Math.exp(-5.0 * safeDt);
        this.speed += (desiredSpeed - this.speed) * accel;

        if (this.speed > 0.05) {
            let stepX: number = Math.sin(this.yaw) * this.speed * safeDt;
            let stepZ: number = Math.cos(this.yaw) * this.speed * safeDt;

            // Soft separation + tangential slide around pen mates so dinos never wedge next to each other!
            for (let i: number = 0; i < this.penMates.length; i++) {
                const mate = this.penMates[i]!;
                if (mate === this) continue;
                const mdx: number = this.posX - mate.posX;
                const mdz: number = this.posZ - mate.posZ;
                const d2: number = mdx * mdx + mdz * mdz;
                if (d2 > 0.0001 && d2 < 9.0) {
                    const d: number = Math.sqrt(d2);
                    const nx: number = mdx / d;
                    const nz: number = mdz / d;
                    const push: number = (3.0 - d) * 2.2 * safeDt;
                    // Add gentle tangential steer so two dinos glide smoothly around each other instead of locking head-on
                    const tx: number = -nz;
                    const tz: number = nx;
                    stepX += nx * push + tx * push * 0.45;
                    stepZ += nz * push + tz * push * 0.45;
                }
            }

            // Smooth obstacle avoidance around watering holes, boulders, feeders & scratching posts!
            const bodyPad: number = isQuad ? 1.15 : 0.72;
            for (let i: number = 0; i < this.penProps.length; i++) {
                const pr = this.penProps[i]!;
                const avoidR: number = propAvoidRadius(pr.itemId);
                if (avoidR <= 0.0) continue;
                const minR: number = avoidR + bodyPad;
                const pdx: number = (this.posX + stepX) - pr.x;
                const pdz: number = (this.posZ + stepZ) - pr.z;
                const d2: number = pdx * pdx + pdz * pdz;
                if (d2 < minR * minR) {
                    const d: number = Math.sqrt(Math.max(0.0001, d2));
                    const nx: number = pdx / d;
                    const nz: number = pdz / d;
                    // Push cleanly outside rim & slide tangentially around the prop
                    const pushOut: number = (minR - d) + 0.04;
                    stepX += nx * pushOut;
                    stepZ += nz * pushOut;
                }
            }

            const nx: number = this.posX + stepX;
            const nz: number = this.posZ + stepZ;
            if (this.isPointInsideAllowedArea(nx, nz)) {
                this.posX = nx;
                this.posZ = nz;
            } else {
                // Re-aim smoothly inward instead of pressing against fence rails or wedging against a prop
                this.pickNextGoal();
            }

            // Anti-wedge stuck detector: if stalled for 1.0s while wandering, pick a fresh open spot immediately!
            this.stuckTimer += safeDt;
            if (this.stuckTimer >= 1.0) {
                const movedSq: number = (this.posX - this.stuckCheckX) * (this.posX - this.stuckCheckX)
                    + (this.posZ - this.stuckCheckZ) * (this.posZ - this.stuckCheckZ);
                this.stuckCheckX = this.posX;
                this.stuckCheckZ = this.posZ;
                this.stuckTimer = 0.0;
                if (movedSq < 0.18) {
                    this.pickNextGoal();
                }
            }
        } else {
            this.stuckTimer = 0.0;
            this.stuckCheckX = this.posX;
            this.stuckCheckZ = this.posZ;
        }

        // Ground strictly to the 289x289 binary terrain heightfield
        this.posY = RanchTerrainPhysics.sampleHeight(this.posX, this.posZ);

        // Keep save record coordinates fresh for instant save/reload continuity
        rec.x = this.posX;
        rec.z = this.posZ;
        rec.yaw = this.yaw;

        this.applyNodeTransform();

        // Feed ProceduralDinoMesh GPU-skinned animator!
        if (this.mesh !== null) {
            const snap = this.mesh.snapshot;
            snap.speed = this.speed;
            snap.yawRate = yawRate;
            snap.behaviorState = animState;
            snap.stamina = 100.0;
            snap.maxStamina = 100.0;
            snap.hitRecoil = 0.0;
            snap.snared = false;
            snap.attackProgress = 0.0;
            snap.faintWakeProgress = 0.0;
            if (this.hasLookInterest && this.activity !== 'graze' && this.activity !== 'drink') {
                const ldx: number = this.lookInterestX - this.posX;
                const ldz: number = this.lookInterestZ - this.posZ;
                if (ldx * ldx + ldz * ldz < 16.0 * 16.0) {
                    snap.hasLookTarget = true;
                    snap.lookTargetX = this.lookInterestX;
                    snap.lookTargetZ = this.lookInterestZ;
                } else {
                    snap.hasLookTarget = false;
                }
            } else {
                snap.hasLookTarget = false;
            }
        }
    }

    private applyNodeTransform(): void {
        if (this.node === null) return;
        this.node.transform.position.set(this.posX, this.posY, this.posZ);
        this.qRot.setFromAxisAngle(AXIS_Y, this.yaw);
        this.node.transform.rotation.copy(this.qRot);
    }

    private nextRand(): number {
        this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
        return this.rngState / 4294967296.0;
    }

    private isPointInsideAllowedArea(x: number, z: number): boolean {
        const enc = this.enclosure;
        if (enc === null) {
            const dx: number = x - this.holdingPadX;
            const dz: number = z - this.holdingPadZ;
            const r: number = Math.max(2.2, this.holdingPadRadius - 1.4);
            return dx * dx + dz * dz <= r * r;
        }
        if (!pointInPolygonXZ(enc.polygon, x, z)) return false;
        const isQuad: boolean = this.record !== null && dinoIsQuadruped(this.record.species);
        const margin: number = isQuad ? 2.5 : 1.9;
        if (minEdgeDistSq(enc.polygon, x, z) < margin * margin) return false;

        // Keep out of placed watering hole interiors, rim boulders, feeding troughs & scratching posts!
        const bodyPad: number = isQuad ? 1.05 : 0.65;
        for (let i: number = 0; i < this.penProps.length; i++) {
            const pr = this.penProps[i]!;
            const avoidR: number = propAvoidRadius(pr.itemId);
            if (avoidR <= 0.0) continue;
            const minR: number = avoidR + bodyPad;
            const pdx: number = x - pr.x;
            const pdz: number = z - pr.z;
            if (pdx * pdx + pdz * pdz < minR * minR) return false;
        }
        return true;
    }

    private snapInsideBounds(): void {
        if (this.isPointInsideAllowedArea(this.posX, this.posZ)) return;
        const enc = this.enclosure;
        if (enc === null) {
            const ang: number = this.nextRand() * Math.PI * 2.0;
            const r: number = Math.max(1.0, (this.holdingPadRadius - 2.0) * 0.55);
            this.posX = this.holdingPadX + Math.cos(ang) * r;
            this.posZ = this.holdingPadZ + Math.sin(ang) * r;
            return;
        }
        // Pull back to enclosure center with slight jitter so multiple dinos don't overlap
        for (let attempt: number = 0; attempt < 16; attempt++) {
            const ang: number = this.nextRand() * Math.PI * 2.0;
            const rad: number = 1.5 + this.nextRand() * 4.5;
            const tx: number = enc.centerX + Math.cos(ang) * rad;
            const tz: number = enc.centerZ + Math.sin(ang) * rad;
            if (this.isPointInsideAllowedArea(tx, tz)) {
                this.posX = tx;
                this.posZ = tz;
                return;
            }
        }
        this.posX = enc.centerX;
        this.posZ = enc.centerZ;
    }

    private arriveAtGoal(): void {
        const roll: number = this.nextRand();
        // Check if we arrived right beside the rim of a watering hole, feeder, or enrichment prop
        for (let i: number = 0; i < this.penProps.length; i++) {
            const pr = this.penProps[i]!;
            const avoidR: number = propAvoidRadius(pr.itemId);
            const reachR: number = Math.max(3.2, avoidR + 2.4);
            const dx: number = this.posX - pr.x;
            const dz: number = this.posZ - pr.z;
            if (dx * dx + dz * dz < reachR * reachR) {
                const def = findBuildItem(pr.itemId);
                if (def !== null) {
                    if (def.kind === 'watering_hole') {
                        this.activity = 'drink';
                        this.stateTimer = 4.5 + this.nextRand() * 3.5;
                        this.yaw = Math.atan2(pr.x - this.posX, pr.z - this.posZ);
                        return;
                    }
                    if (def.kind === 'feeder_herbivore' || def.kind === 'feeder_carnivore') {
                        this.activity = 'graze';
                        this.stateTimer = 4.5 + this.nextRand() * 4.0;
                        this.yaw = Math.atan2(pr.x - this.posX, pr.z - this.posZ);
                        return;
                    }
                    if (def.kind === 'enrichment') {
                        this.activity = 'enrich';
                        this.stateTimer = 3.5 + this.nextRand() * 3.0;
                        this.yaw = Math.atan2(pr.x - this.posX, pr.z - this.posZ);
                        return;
                    }
                }
            }
        }
        if (roll < 0.48) {
            this.activity = 'graze';
            this.stateTimer = 3.5 + this.nextRand() * 3.5;
        } else {
            this.activity = 'rest';
            this.stateTimer = 3.0 + this.nextRand() * 3.5;
        }
    }

    private isGoalClearOfMates(gx: number, gz: number): boolean {
        const minMateDistSq: number = 3.4 * 3.4;
        for (let i: number = 0; i < this.penMates.length; i++) {
            const mate = this.penMates[i]!;
            if (mate === this) continue;
            const dx1: number = gx - mate.posX;
            const dz1: number = gz - mate.posZ;
            if (dx1 * dx1 + dz1 * dz1 < minMateDistSq) return false;
            const dx2: number = gx - mate.targetX;
            const dz2: number = gz - mate.targetZ;
            if (dx2 * dx2 + dz2 * dz2 < minMateDistSq) return false;
        }
        return true;
    }

    private pickNextGoal(): void {
        this.activity = 'wander';
        this.stateTimer = 6.0 + this.nextRand() * 6.0;
        this.stuckTimer = 0.0;
        this.stuckCheckX = this.posX;
        this.stuckCheckZ = this.posZ;

        // 55% chance to visit the outer rim of a placed watering hole, matching feeder, or enrichment prop!
        if (this.penProps.length > 0 && this.nextRand() < 0.55) {
            const idx: number = Math.floor(this.nextRand() * this.penProps.length);
            const pr = this.penProps[idx]!;
            const isQuad: boolean = this.record !== null && dinoIsQuadruped(this.record.species);
            const avoidR: number = propAvoidRadius(pr.itemId);
            const standOff: number = avoidR > 0.0 ? (avoidR + (isQuad ? 1.35 : 0.95)) : 2.2;
            for (let attempt: number = 0; attempt < 16; attempt++) {
                const ang: number = this.nextRand() * Math.PI * 2.0;
                const gx: number = pr.x + Math.cos(ang) * standOff;
                const gz: number = pr.z + Math.sin(ang) * standOff;
                if (this.isPointInsideAllowedArea(gx, gz) && this.isGoalClearOfMates(gx, gz)) {
                    this.targetX = gx;
                    this.targetZ = gz;
                    this.planNavPathToTarget();
                    return;
                }
            }
        }

        const enc = this.enclosure;
        if (enc === null) {
            const ang: number = this.nextRand() * Math.PI * 2.0;
            const r: number = Math.max(0.8, (this.holdingPadRadius - 2.0) * (0.3 + 0.65 * this.nextRand()));
            this.targetX = this.holdingPadX + Math.cos(ang) * r;
            this.targetZ = this.holdingPadZ + Math.sin(ang) * r;
            this.planNavPathToTarget();
            return;
        }

        // Compute bounding box of enclosure polygon and sample a safe interior wander target
        let minX: number = 1e9;
        let maxX: number = -1e9;
        let minZ: number = 1e9;
        let maxZ: number = -1e9;
        for (let i: number = 0; i < enc.polygon.length; i++) {
            const v = enc.polygon[i]!;
            if (v.x < minX) minX = v.x;
            if (v.x > maxX) maxX = v.x;
            if (v.z < minZ) minZ = v.z;
            if (v.z > maxZ) maxZ = v.z;
        }
        for (let attempt: number = 0; attempt < 28; attempt++) {
            const gx: number = minX + (maxX - minX) * this.nextRand();
            const gz: number = minZ + (maxZ - minZ) * this.nextRand();
            if (this.isPointInsideAllowedArea(gx, gz) && this.isGoalClearOfMates(gx, gz)) {
                this.targetX = gx;
                this.targetZ = gz;
                this.planNavPathToTarget();
                return;
            }
        }
        this.targetX = enc.centerX;
        this.targetZ = enc.centerZ;
        this.planNavPathToTarget();
    }

    private planNavPathToTarget(): void {
        this.navWaypoints.length = 0;
        this.navWpIndex = 0;
        if (!WorldNavigationManager.isReady()) return;
        const res = WorldNavigationManager.findLandPath(this.posX, this.posZ, this.targetX, this.targetZ, true, 900);
        if (res === null || !res.found || res.points.length < 2) return;
        for (let i: number = 0; i < res.points.length; i++) {
            this.navWaypoints.push(res.points[i]!);
        }
        this.navWpIndex = 1;
    }

    private resolveNavWaypoint(): void {
        while (this.navWpIndex < this.navWaypoints.length) {
            const wp = this.navWaypoints[this.navWpIndex]!;
            const dx: number = wp.x - this.posX;
            const dz: number = wp.z - this.posZ;
            if (dx * dx + dz * dz < 3.24) {
                this.navWpIndex++;
            } else {
                this.steerX = wp.x;
                this.steerZ = wp.z;
                return;
            }
        }
        this.steerX = this.targetX;
        this.steerZ = this.targetZ;
    }
}
