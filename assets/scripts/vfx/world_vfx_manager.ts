import { BehaviourComponent } from '@engine/component/behaviour_component';
import { Decal3D } from '@engine/component/decal_3d';
import { ParticleSystem } from '@engine/component/particle_system';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector2 } from '@engine/math/Vector2';
import { Vector3 } from '@engine/math/Vector3';
import { Vector4 } from '@engine/math/Vector4';
import { serializable, skipSerialize } from '@engine/metadata/fields';
import { Node } from '@engine/node/node';
import { Gradient, GradientStop } from '@engine/render/gradient';
import type { SceneContext } from '@engine/scene/scene_context';

function makeColorGradient(stops: readonly [number, number, number, number, number][]): Gradient {
    const out: GradientStop[] = [];
    for (let i: number = 0; i < stops.length; i++) {
        const s = stops[i]!;
        out.push(new GradientStop(s[0], new Vector4(s[1], s[2], s[3], s[4])));
    }
    return new Gradient('linear', new Vector2(0, 0.5), new Vector2(1, 0.5), out);
}

const TEX_SOFT_PUFF: string = 'assets/textures/vfx/vfx_soft_puff.png';
const TEX_SPARK_STAR: string = 'assets/textures/vfx/vfx_spark_star.png';
const TEX_TIRE_TRACK: string = 'assets/textures/vfx/decal_tire_track.png';
const TEX_DINO_TRACK: string = 'assets/textures/vfx/decal_dino_track.png';
const TEX_SCORCH_RING: string = 'assets/textures/vfx/decal_scorch_ring.png';
const AXIS_Y: Vector3 = new Vector3(0.0, 1.0, 0.0);

/**
 * Scene-scoped pooled 3D Soft Particle & Projected `Decal3D` VFX controller.
 *
 * Uses Gate's native depth-faded `ParticleSystem` (`softFadeDistance`, HDR `emissiveIntensity`,
 * `emitAt`) and ring-buffered `Decal3D` stamp pools (`addStamp`) for zero-GC-pressure combat sparks,
 * tire tracks, dinosaur footprints, ground dust, and electric scorch rings.
 */
@serializable()
export class WorldVfxManager extends BehaviourComponent {
    @skipSerialize() public static active: WorldVfxManager | null = null;

    @skipSerialize() private electricSparks: ParticleSystem | null = null;
    @skipSerialize() private goldStars: ParticleSystem | null = null;
    @skipSerialize() private groundDust: ParticleSystem | null = null;
    @skipSerialize() private campfireSmoke: ParticleSystem | null = null;
    @skipSerialize() private campfireEmbers: ParticleSystem | null = null;

    @skipSerialize() private tireTrackPool: Decal3D | null = null;
    @skipSerialize() private dinoTrackPool: Decal3D | null = null;
    @skipSerialize() private scorchPool: Decal3D | null = null;

    @skipSerialize() private readonly rotScratch: Quaternion = new Quaternion();
    @skipSerialize() private readonly sizeScratch: Vector3 = new Vector3();

    /** Ensure a `WorldVfxManager` exists in the given scene and return it. */
    public static ensureInScene(scene: SceneContext | null): WorldVfxManager | null {
        if (scene === null) return null;
        if (WorldVfxManager.active !== null && WorldVfxManager.active.node !== null && !WorldVfxManager.active.node.destroyed && WorldVfxManager.active.node.scene === scene) {
            return WorldVfxManager.active;
        }
        const host = new Node('WorldVfxManager');
        host.transform.renderSpace = 'world';
        scene.addRoot(host);
        const mgr = new WorldVfxManager();
        host.addComponent(mgr);
        WorldVfxManager.active = mgr;
        return mgr;
    }

    public override awake(): void {
        WorldVfxManager.active = this;
        const owner = this.node;
        if (owner === null) return;

        // 1. HDR Cyan Electric Sparks (Stun Rod, Shock Trap, Bola Zap)
        const sparkNode = new Node('VfxElectricSparks');
        owner.addChild(sparkNode);
        const sparks = new ParticleSystem();
        sparkNode.addComponent(sparks);
        sparks.maxParticles = 384;
        sparks.rateOverTime = 0;
        sparks.duration = 0;
        sparks.loop = true;
        sparks.playOnAwake = true;
        sparks.emitterShape = 'sphere';
        sparks.emitterRadius = 0.14;
        sparks.simulationSpace = 'world';
        sparks.draw3DBillboard = true;
        sparks.renderMode = 'billboard';
        sparks.blendMode = 'additive';
        sparks.emissiveIntensity = 4.6;
        sparks.softFadeDistance = 0.18;
        sparks.textureFrame.path = TEX_SPARK_STAR;
        sparks.lifetime = 0.38;
        sparks.lifetimeVariance.set(0.60, 1.30);
        sparks.startSize.set(0.22, 0.22);
        sparks.startSizeVariance.set(0.10, 0.10);
        sparks.startColor.set(0.34, 0.88, 1.0, 1.0);
        sparks.colorOverLifetime = makeColorGradient([
            [0.0, 0.85, 0.98, 1.0, 1.0],
            [0.35, 0.28, 0.82, 1.0, 0.95],
            [1.0, 0.10, 0.42, 0.95, 0.0],
        ]);
        sparks.startVelocity.set(0, 2.2, 0);
        sparks.velocityVariance.set(4.8, 3.2, 4.8);
        sparks.gravity.set(0, -7.5, 0);
        sparks.rotationVariance = 3.14;
        sparks.angularVelocityVariance = 6.0;
        sparks.play();
        this.electricSparks = sparks;

        // 2. HDR Gold Sparkles (Faint Stars, Capture, Sanctuary Feed/Build Chime)
        const goldNode = new Node('VfxGoldStars');
        owner.addChild(goldNode);
        const gold = new ParticleSystem();
        goldNode.addComponent(gold);
        gold.maxParticles = 256;
        gold.rateOverTime = 0;
        gold.duration = 0;
        gold.loop = true;
        gold.playOnAwake = true;
        gold.emitterShape = 'sphere';
        gold.emitterRadius = 0.55;
        gold.simulationSpace = 'world';
        gold.draw3DBillboard = true;
        gold.renderMode = 'billboard';
        gold.blendMode = 'additive';
        gold.emissiveIntensity = 3.8;
        gold.softFadeDistance = 0.25;
        gold.textureFrame.path = TEX_SPARK_STAR;
        gold.lifetime = 0.85;
        gold.lifetimeVariance.set(0.75, 1.25);
        gold.startSize.set(0.38, 0.38);
        gold.startSizeVariance.set(0.16, 0.16);
        gold.startColor.set(1.0, 0.86, 0.30, 1.0);
        gold.colorOverLifetime = makeColorGradient([
            [0.0, 1.0, 0.95, 0.65, 1.0],
            [0.55, 1.0, 0.80, 0.24, 0.90],
            [1.0, 0.95, 0.55, 0.12, 0.0],
        ]);
        gold.startVelocity.set(0, 1.6, 0);
        gold.velocityVariance.set(2.2, 1.4, 2.2);
        gold.gravity.set(0, -1.2, 0);
        gold.angularVelocity = 2.4;
        gold.play();
        this.goldStars = gold;

        // 3. Soft Depth-Faded Ground Dust (Dirt/Sand/Gravel Tires, Footsteps & Dino Stampedes)
        const dustNode = new Node('VfxGroundDust');
        dustNode.transform.renderSpace = 'world';
        owner.addChild(dustNode);
        const dust = new ParticleSystem();
        dustNode.addComponent(dust);
        dust.maxParticles = 380;
        dust.rateOverTime = 0;
        dust.duration = 0;
        dust.loop = true;
        dust.playOnAwake = true;
        dust.emitterShape = 'sphere';
        dust.emitterRadius = 0.22;
        dust.simulationSpace = 'world';
        dust.draw3DBillboard = true;
        dust.renderMode = 'billboard';
        dust.blendMode = 'alpha';
        dust.emissiveIntensity = 1.0;
        dust.softFadeDistance = 0.30;
        dust.textureFrame.path = TEX_SOFT_PUFF;
        dust.lifetime = 0.78;
        dust.lifetimeVariance.set(0.75, 1.30);
        dust.startSize.set(0.62, 0.62);
        dust.startSizeVariance.set(0.24, 0.24);
        dust.startColor.set(0.70, 0.58, 0.43, 0.44);
        dust.colorOverLifetime = makeColorGradient([
            [0.0, 0.72, 0.60, 0.45, 0.0],
            [0.18, 0.72, 0.60, 0.44, 0.44],
            [0.58, 0.66, 0.56, 0.42, 0.24],
            [1.0, 0.62, 0.53, 0.40, 0.0],
        ]);
        dust.startVelocity.set(0, 0.72, 0);
        dust.velocityVariance.set(1.05, 0.45, 1.05);
        dust.gravity.set(0, -0.35, 0);
        dust.rotationVariance = 3.14;
        dust.angularVelocityVariance = 0.85;
        dust.play();
        this.groundDust = dust;

        // 4. Rich Campfire Wood-Smoke + Warm Rising Embers
        const smokeNode = new Node('VfxCampfireSmoke');
        smokeNode.transform.renderSpace = 'world';
        owner.addChild(smokeNode);
        const smoke = new ParticleSystem();
        smokeNode.addComponent(smoke);
        smoke.maxParticles = 140;
        smoke.rateOverTime = 0;
        smoke.duration = 0;
        smoke.loop = true;
        smoke.playOnAwake = true;
        smoke.emitterShape = 'sphere';
        smoke.emitterRadius = 0.24;
        smoke.simulationSpace = 'world';
        smoke.draw3DBillboard = true;
        smoke.renderMode = 'billboard';
        smoke.blendMode = 'alpha';
        smoke.softFadeDistance = 0.22;
        smoke.textureFrame.path = TEX_SOFT_PUFF;
        smoke.lifetime = 3.2;
        smoke.lifetimeVariance.set(0.85, 1.25);
        smoke.startSize.set(1.10, 1.10);
        smoke.startSizeVariance.set(0.32, 0.32);
        smoke.startColor.set(0.28, 0.26, 0.25, 0.72);
        smoke.colorOverLifetime = makeColorGradient([
            [0.0, 0.38, 0.32, 0.27, 0.72],
            [0.42, 0.28, 0.27, 0.27, 0.54],
            [1.0, 0.32, 0.32, 0.34, 0.0],
        ]);
        smoke.startVelocity.set(0.18, 1.45, 0.12);
        smoke.velocityVariance.set(0.35, 0.35, 0.35);
        smoke.angularVelocityVariance = 0.55;
        smoke.play();
        this.campfireSmoke = smoke;

        const emberNode = new Node('VfxCampfireEmbers');
        emberNode.transform.renderSpace = 'world';
        owner.addChild(emberNode);
        const embers = new ParticleSystem();
        emberNode.addComponent(embers);
        embers.maxParticles = 96;
        embers.rateOverTime = 0;
        embers.duration = 0;
        embers.loop = true;
        embers.playOnAwake = true;
        embers.emitterShape = 'sphere';
        embers.emitterRadius = 0.34;
        embers.simulationSpace = 'world';
        embers.draw3DBillboard = true;
        embers.renderMode = 'billboard';
        embers.blendMode = 'additive';
        embers.emissiveIntensity = 4.2;
        embers.softFadeDistance = 0.12;
        embers.textureFrame.path = TEX_SPARK_STAR;
        embers.lifetime = 1.6;
        embers.lifetimeVariance.set(0.7, 1.3);
        embers.startSize.set(0.16, 0.16);
        embers.startSizeVariance.set(0.06, 0.06);
        embers.startColor.set(1.0, 0.56, 0.14, 1.0);
        embers.colorOverLifetime = makeColorGradient([
            [0.0, 1.0, 0.76, 0.28, 1.0],
            [0.55, 1.0, 0.42, 0.08, 0.90],
            [1.0, 0.85, 0.18, 0.02, 0.0],
        ]);
        embers.startVelocity.set(0.10, 1.85, 0.08);
        embers.velocityVariance.set(0.65, 0.65, 0.65);
        embers.play();
        this.campfireEmbers = embers;

        // 5. Projected Decal3D Pool: Safari Rig Tire Tracks
        const tireNode = new Node('DecalPoolTireTracks');
        tireNode.transform.renderSpace = 'world';
        owner.addChild(tireNode);
        const tirePool = new Decal3D();
        tireNode.addComponent(tirePool);
        tirePool.drawNodeDecal = false;
        tirePool.texturePath = TEX_TIRE_TRACK;
        tirePool.blendMode = 'alpha';
        tirePool.maxStamps = 320;
        tirePool.opacity = 0.78;
        tirePool.lifetime = 22.0;
        tirePool.fadeOutDuration = 5.0;
        tirePool.angleFade = 0.25;
        tirePool.edgeFade = 0.20;
        void tirePool.textureReady();
        this.tireTrackPool = tirePool;

        // 6. Projected Decal3D Pool: Dinosaur Footprints
        const trackNode = new Node('DecalPoolDinoTracks');
        trackNode.transform.renderSpace = 'world';
        owner.addChild(trackNode);
        const trackPool = new Decal3D();
        trackNode.addComponent(trackPool);
        trackPool.drawNodeDecal = false;
        trackPool.texturePath = TEX_DINO_TRACK;
        trackPool.blendMode = 'alpha';
        trackPool.maxStamps = 240;
        trackPool.opacity = 0.65;
        trackPool.lifetime = 28.0;
        trackPool.fadeOutDuration = 6.0;
        trackPool.angleFade = 0.25;
        trackPool.edgeFade = 0.20;
        void trackPool.textureReady();
        this.dinoTrackPool = trackPool;

        // 7. Projected Decal3D Pool: HDR Electric Stun-Slam & Shock-Trap Scorch Rings
        const scorchNode = new Node('DecalPoolElectricScorch');
        scorchNode.transform.renderSpace = 'world';
        owner.addChild(scorchNode);
        const scorchPool = new Decal3D();
        scorchNode.addComponent(scorchPool);
        scorchPool.drawNodeDecal = false;
        scorchPool.texturePath = TEX_SCORCH_RING;
        scorchPool.blendMode = 'additive';
        scorchPool.color.set(0.32, 0.88, 1.0, 0.95);
        scorchPool.emissiveColor.set(0.28, 0.86, 1.0, 1.0);
        scorchPool.emissiveIntensity = 3.6;
        scorchPool.maxStamps = 48;
        scorchPool.opacity = 0.92;
        scorchPool.lifetime = 4.2;
        scorchPool.fadeOutDuration = 1.8;
        scorchPool.angleFade = 0.20;
        scorchPool.edgeFade = 0.15;
        void scorchPool.textureReady();
        this.scorchPool = scorchPool;
    }

    public override onDestroy(): void {
        if (WorldVfxManager.active === this) {
            WorldVfxManager.active = null;
        }
    }

    public static emitElectricBurst(worldPos: Vector3, heavy: boolean = false): void {
        const mgr = WorldVfxManager.active;
        if (mgr === null || mgr.electricSparks === null) return;
        mgr.electricSparks.emitAt(worldPos, heavy ? 28 : 12);
        if (heavy && mgr.groundDust !== null) {
            mgr.groundDust.emitAt(worldPos, 10);
        }
    }

    public static emitGoldSparkles(worldPos: Vector3, count: number = 14): void {
        const mgr = WorldVfxManager.active;
        if (mgr === null || mgr.goldStars === null) return;
        mgr.goldStars.emitAt(worldPos, count);
    }

    public static emitDustPuff(worldPos: Vector3, count: number = 4): void {
        const mgr = WorldVfxManager.active;
        if (mgr === null || mgr.groundDust === null) return;
        mgr.groundDust.emitAt(worldPos, count);
    }

    public static emitCampfireSmoke(worldPos: Vector3, count: number = 2): void {
        const mgr = WorldVfxManager.active;
        if (mgr === null) return;
        mgr.campfireSmoke?.emitAt(worldPos, count);
        mgr.campfireEmbers?.emitAt(worldPos, Math.max(1, count));
    }

    public static stampTireTrack(worldPos: Vector3, yawRad: number, width: number = 0.44, length: number = 1.35, opacity: number = 0.56): void {
        const mgr = WorldVfxManager.active;
        if (mgr === null || mgr.tireTrackPool === null || mgr.tireTrackPool.resolveTexture() === null) return;
        mgr.rotScratch.setFromAxisAngle(AXIS_Y, yawRad);
        mgr.sizeScratch.set(width, 1.4, length);
        mgr.tireTrackPool.addStamp({
            position: worldPos,
            rotation: mgr.rotScratch,
            size: mgr.sizeScratch,
            opacity,
        });
    }

    public static stampDinoTrack(worldPos: Vector3, yawRad: number, scale: number = 0.85): void {
        const mgr = WorldVfxManager.active;
        if (mgr === null || mgr.dinoTrackPool === null || mgr.dinoTrackPool.resolveTexture() === null) return;
        mgr.rotScratch.setFromAxisAngle(AXIS_Y, yawRad);
        mgr.sizeScratch.set(scale * 0.72, 1.4, scale * 0.92);
        mgr.dinoTrackPool.addStamp({
            position: worldPos,
            rotation: mgr.rotScratch,
            size: mgr.sizeScratch,
        });
    }

    public static stampElectricScorch(worldPos: Vector3, radius: number = 2.6): void {
        const mgr = WorldVfxManager.active;
        if (mgr === null || mgr.scorchPool === null || mgr.scorchPool.resolveTexture() === null) return;
        mgr.rotScratch.set(0, 0, 0, 1);
        mgr.sizeScratch.set(radius * 2.0, 1.2, radius * 2.0);
        mgr.scorchPool.addStamp({
            position: worldPos,
            rotation: mgr.rotScratch,
            size: mgr.sizeScratch,
        });
    }

    /** Ensure unused Vector2 import stays clean if needed later. */
    public static readonly ZERO_VEC2: Vector2 = new Vector2(0, 0);
}
