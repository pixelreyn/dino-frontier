import { BehaviourComponent } from '@engine/component/behaviour_component';
import { BoxCollider3D } from '@engine/component/box_collider_3d';
import { Mesh3D } from '@engine/component/mesh_3d';
import { RigidBody3D } from '@engine/component/rigid_body_3d';
import { VehicleChaseCamera } from '@engine/component/vehicle_chase_camera';
import { VehicleController3D } from '@engine/component/vehicle_controller_3d';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { serializable } from '@engine/metadata/fields';
import { Node } from '@engine/node/node';
import { DinoHerdAI } from './dino_herd_ai';
import { ObstacleCircle, SeededRng } from './dino_snapshot';
import { DrivingHud } from './driving_hud';
import { ProceduralDinoMesh } from './procedural_dino_mesh';
import { VehicleInputAdapter } from './vehicle_input_adapter';

const AXIS_X: Vector3 = new Vector3(1.0, 0.0, 0.0);
const AXIS_Y: Vector3 = new Vector3(0.0, 1.0, 0.0);

/**
 * Spawns the M0 Sunlit Meadow surface-tagged colliders, the Safari Rig (chassis + 4 wheels
 * + toggleable containment crate), and wires VehicleChaseCamera + DrivingHud.
 */
@serializable()
export class TestbedBootstrap extends BehaviourComponent {
    private built: boolean = false;
    private readonly obstacles: ObstacleCircle[] = [];

    public override start(): void {
        if (this.built) return;
        const root = this.node;
        const scene = root?.scene ?? null;
        if (root === null || scene === null) return;
        this.built = true;

        this.buildCourseColliders(root);
        this.buildPrehistoricFoliage(root);
        const rigNode = this.buildSafariRig(root);
        this.buildLivingDinoHerds(root, rigNode);

        // Wire chase camera & HUD sitting on sibling nodes under the scene
        const roots = scene.roots;
        for (let i: number = 0; i < roots.length; i++) {
            const candidate = roots[i]!;
            const chase = candidate.getComponent(VehicleChaseCamera);
            if (chase !== null) {
                chase.target = rigNode;
                chase.snapToTarget();
            }
            const hud = candidate.getComponent(DrivingHud);
            if (hud !== null) {
                hud.vehicleNode = rigNode;
            }
        }
    }

    private addStaticBox(
        parent: Node,
        name: string,
        x: number,
        y: number,
        z: number,
        sx: number,
        sy: number,
        sz: number,
        surfaceTag: string,
        rotX: number = 0.0,
        rotY: number = 0.0,
    ): void {
        const n = new Node(name);
        n.transform.renderSpace = 'world';
        n.transform.position.set(x, y, z);
        if (rotX !== 0.0 || rotY !== 0.0) {
            const qy = new Quaternion().setFromAxisAngle(AXIS_Y, rotY);
            const qx = new Quaternion().setFromAxisAngle(AXIS_X, rotX);
            qy.multiply(qx).normalize();
            n.transform.rotation.copy(qy);
        }
        const col = n.addComponent(new BoxCollider3D());
        col.size.set(sx, sy, sz);
        col.surfaceTag = surfaceTag;
        col.friction = 0.85;
        parent.addChild(n);
    }

    private buildCourseColliders(parent: Node): void {
        // Base sunlit meadow grass collider (top at y = 0.000)
        this.addStaticBox(parent, 'Col_Grass', 0.0, -0.5, 0.0, 280.0, 1.0, 280.0, 'grass');

        // Flush surface zones (only 2mm proud of grass so transitions have ZERO bump jitter!)
        this.addStaticBox(parent, 'Col_Tarmac', 0.0, -0.498, 25.0, 16.0, 1.0, 130.0, 'tarmac');
        this.addStaticBox(parent, 'Col_DirtW', -46.0, -0.497, 20.0, 18.0, 1.0, 140.0, 'dirt');
        this.addStaticBox(parent, 'Col_DirtE', 46.0, -0.497, 20.0, 18.0, 1.0, 140.0, 'dirt');
        this.addStaticBox(parent, 'Col_DirtN', 0.0, -0.497, 92.0, 110.0, 1.0, 18.0, 'dirt');
        this.addStaticBox(parent, 'Col_DirtS', 0.0, -0.497, -48.0, 110.0, 1.0, 18.0, 'dirt');

        // Mud bog (48m long), ice pond, and cyan boost pad (2mm proud of dirt/tarmac for clean raycast priority)
        this.addStaticBox(parent, 'Col_Mud', -46.0, -0.495, 30.0, 16.0, 1.0, 48.0, 'mud');
        this.addStaticBox(parent, 'Col_Ice', 46.0, -0.495, 30.0, 16.0, 1.0, 34.0, 'ice');
        this.addStaticBox(parent, 'Col_Boost', 0.0, -0.494, 34.0, 10.0, 1.0, 16.0, 'boost');

        // Main stunt jump ramp (matching addSlope w=10, h=1.9, l=12 at z=52)
        const rampAngle: number = -Math.atan2(1.9, 12.0);
        const rampLen: number = Math.sqrt(12.0 * 12.0 + 1.9 * 1.9);
        this.addStaticBox(parent, 'Col_JumpRamp', 0.0, 0.78, 52.0, 10.0, 0.36, rampLen, 'dirt', rampAngle, 0.0);

        // Suspension washboard bumps (x = 22, z = 10..36)
        for (let i: number = 0; i < 6; i++) {
            this.addStaticBox(parent, `Col_Bump_${i}`, 22.0, 0.14, 10.0 + i * 5.2, 9.0, 0.28, 1.1, 'dirt');
        }

        // Solid perimeter boundary walls (tall 16m catch fences so jumps can never exit the arena!)
        this.addStaticBox(parent, 'Col_WallN', 0.0, 8.0, 134.0, 252.0, 16.0, 3.0, 'default');
        this.addStaticBox(parent, 'Col_WallS', 0.0, 8.0, -104.0, 252.0, 16.0, 3.0, 'default');
        this.addStaticBox(parent, 'Col_WallW', -124.0, 8.0, 15.0, 3.0, 16.0, 242.0, 'default');
        this.addStaticBox(parent, 'Col_WallE', 124.0, 8.0, 15.0, 3.0, 16.0, 242.0, 'default');

        // Archway pillars, jump ramp & ALL 7 boulders (inner + rim) — also registered for DinoHerdAI obstacle avoidance!
        this.addStaticBox(parent, 'Col_ArchL', -7.2, 3.0, 14.0, 0.9, 6.0, 0.9, 'default');
        this.addStaticBox(parent, 'Col_ArchR', 7.2, 3.0, 14.0, 0.9, 6.0, 0.9, 'default');
        this.addStaticBox(parent, 'Col_RimBoulder1', -75.0, 4.5, 95.0, 16.0, 9.0, 14.0, 'default', 0.0, 0.3);
        this.addStaticBox(parent, 'Col_RimBoulder2', 78.0, 5.0, 100.0, 18.0, 10.0, 16.0, 'default', 0.0, -0.4);
        this.addStaticBox(parent, 'Col_RimBoulder3', -84.0, 3.8, -10.0, 14.0, 7.6, 18.0, 'default', 0.0, 0.6);
        this.addStaticBox(parent, 'Col_RimBoulder4', 86.0, 4.2, 15.0, 15.0, 8.4, 16.0, 'default', 0.0, -0.2);
        this.addStaticBox(parent, 'Col_RimBoulder5', 0.0, 6.0, 126.0, 26.0, 12.0, 14.0, 'default', 0.0, 0.1);
        this.addStaticBox(parent, 'Col_BoulderA', -22.0, 2.2, 35.0, 5.4, 4.4, 4.9, 'default', 0.0, 0.5);
        this.addStaticBox(parent, 'Col_BoulderB', 24.0, 1.8, -22.0, 4.7, 3.6, 4.5, 'default', 0.0, -0.5);

        this.obstacles.push(
            new ObstacleCircle(-7.2, 14.0, 0.85),
            new ObstacleCircle(7.2, 14.0, 0.85),
            new ObstacleCircle(0.0, 52.0, 6.2),
            new ObstacleCircle(-75.0, 95.0, 9.2),
            new ObstacleCircle(78.0, 100.0, 10.2),
            new ObstacleCircle(-84.0, -10.0, 9.5),
            new ObstacleCircle(86.0, 15.0, 9.2),
            new ObstacleCircle(0.0, 126.0, 13.5),
            new ObstacleCircle(-22.0, 35.0, 3.6),
            new ObstacleCircle(24.0, -22.0, 3.2),
        );
    }

    private buildSafariRig(parent: Node): Node {
        const rig = new Node('SafariRig');
        rig.transform.renderSpace = 'world';
        rig.transform.position.set(0.0, 1.05, -14.0);

        const body = rig.addComponent(new RigidBody3D());
        body.bodyType = 'dynamic';
        body.mass = 1650.0;
        body.linearDamping = 0.02;
        body.angularDamping = 0.08;
        body.canSleep = false;

        const chassisCol = rig.addComponent(new BoxCollider3D());
        chassisCol.offset.set(0.0, 0.62, 0.0);
        chassisCol.size.set(1.86, 0.85, 4.15);
        chassisCol.friction = 0.4;

        const chassisMesh = rig.addComponent(new Mesh3D());
        chassisMesh.asset = 'assets/models/safari_rig_chassis.glb';
        chassisMesh.castShadows = true;
        chassisMesh.receiveShadows = true;

        const vehicle = rig.addComponent(new VehicleController3D());
        vehicle.preset = 'safari-tier-1';
        vehicle.authorityMode = 'authoritative';

        // Four articulated visual wheel children synced automatically by VehicleController3D
        const wheelNames: string[] = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'];
        const wheelNodes: Node[] = [];
        for (let i: number = 0; i < wheelNames.length; i++) {
            const wn = new Node(wheelNames[i]!);
            wn.transform.renderSpace = 'world';
            const wm = wn.addComponent(new Mesh3D());
            wm.asset = 'assets/models/safari_wheel.glb';
            wm.castShadows = true;
            wm.receiveShadows = true;
            rig.addChild(wn);
            wheelNodes.push(wn);
        }
        vehicle.wheelNodes = wheelNodes;

        // Toggleable 600kg dino containment crate mounted on the rear flatbed
        const cargoNode = new Node('CargoCrateVisual');
        cargoNode.transform.renderSpace = 'world';
        cargoNode.transform.position.set(0.0, 0.56, -1.32);
        cargoNode.visible = false;
        const cargoMesh = cargoNode.addComponent(new Mesh3D());
        cargoMesh.asset = 'assets/models/cargo_crate.glb';
        cargoMesh.castShadows = true;
        cargoMesh.receiveShadows = true;
        rig.addChild(cargoNode);

        // Thin input adapter populating VehicleIntent3D
        const inputAdapter = rig.addComponent(new VehicleInputAdapter());
        inputAdapter.cargoVisualNode = cargoNode;
        inputAdapter.spawnX = 0.0;
        inputAdapter.spawnY = 1.05;
        inputAdapter.spawnZ = -14.0;

        parent.addChild(rig);
        return rig;
    }

    /** Populate the sunlit meadow with cohesive prehistoric palms, redwoods, cycads, ferns & mossy boulders. */
    private buildPrehistoricFoliage(parent: Node): void {
        const rng = new SeededRng(4207);
        const spawnProp = (name: string, asset: string, x: number, z: number, scale: number, yaw: number, addTrunkCollider: boolean): void => {
            const n = new Node(name);
            n.transform.renderSpace = 'world';
            n.transform.position.set(x, 0.0, z);
            n.transform.scale.set(scale, scale, scale);
            const q = new Quaternion().setFromAxisAngle(AXIS_Y, yaw);
            n.transform.rotation.copy(q);
            const m = n.addComponent(new Mesh3D());
            m.asset = asset;
            m.castShadows = true;
            m.receiveShadows = true;
            if (addTrunkCollider) {
                const col = n.addComponent(new BoxCollider3D());
                col.offset.set(0.0, 2.2, 0.0);
                col.size.set(0.85, 4.4, 0.85);
                col.surfaceTag = 'default';
                this.obstacles.push(new ObstacleCircle(x, z, 0.48 * scale));
            }
            parent.addChild(n);
        };

        // Palm groves along the meadow edges & mud bog oasis (clear of roads!)
        const palmCoords: number[] = [
            -26, 12,  -30, 48,  -64, 18,  -66, 56,  -58, -14,
             28, -8,   30, 62,   64, 12,   66, 52,   62, -26,
            -18, 74,   20, 74,  -16, -68,  22, -66,
        ];
        for (let i: number = 0; i < palmCoords.length; i += 2) {
            const s: number = rng.range(0.88, 1.24);
            spawnProp(`Palm_${i}`, 'assets/models/foliage/palm_tree.glb', palmCoords[i]!, palmCoords[i + 1]!, s, rng.range(0.0, 6.28), true);
        }

        // Tall prehistoric redwood pines framing the outer rim & ridge vista
        const pineCoords: number[] = [
            -92, 68,  -98, 22,  -94, -42,  -62, 110,  -28, 114,
             92, 72,   96, 28,   94, -38,   62, 112,   30, 114,
            -78, -78,  78, -78,
        ];
        for (let i: number = 0; i < pineCoords.length; i += 2) {
            const s: number = rng.range(0.92, 1.32);
            spawnProp(`Redwood_${i}`, 'assets/models/foliage/redwood_pine.glb', pineCoords[i]!, pineCoords[i + 1]!, s, rng.range(0.0, 6.28), true);
        }

        // Cycad bushes & lush fern clusters dotting the sunny meadow clearings & boulder bases
        const cycadCoords: number[] = [
            -21, 28,  -28, 18,  -62, 34,  -60, 44,   29, 48,
             62, 34,   60, 44,  -16, -24,  18, -28,  -32, 74,
             32, 74,  -14, 62,
        ];
        for (let i: number = 0; i < cycadCoords.length; i += 2) {
            spawnProp(`Cycad_${i}`, 'assets/models/foliage/cycad_bush.glb', cycadCoords[i]!, cycadCoords[i + 1]!, rng.range(0.85, 1.25), rng.range(0.0, 6.28), false);
        }

        const fernCoords: number[] = [
            -25, 34,  -19, 39,  -29, 44,  -61, 24,  -63, 40,  -59, 50,
             26, -18,  29, -24,  61, 20,   63, 38,   60, 48,   29, 54,
            -14, 16,   14, 16,  -16, 70,   16, 70,  -34, -22,  34, 66,
        ];
        for (let i: number = 0; i < fernCoords.length; i += 2) {
            spawnProp(`Fern_${i}`, 'assets/models/foliage/fern_cluster.glb', fernCoords[i]!, fernCoords[i + 1]!, rng.range(0.85, 1.35), rng.range(0.0, 6.28), false);
        }

        // Mossy scenic boulders near groves
        const mossyCoords: number[] = [-31, 62, 32, -32, -68, -2, 70, -8];
        for (let i: number = 0; i < mossyCoords.length; i += 2) {
            const x: number = mossyCoords[i]!;
            const z: number = mossyCoords[i + 1]!;
            spawnProp(`MossyBoulder_${i}`, 'assets/models/foliage/boulder_mossy.glb', x, z, rng.range(0.95, 1.25), rng.range(0.0, 6.28), false);
            this.addStaticBox(parent, `Col_Mossy_${i}`, x, 1.0, z, 2.8, 2.0, 2.6, 'default');
            this.obstacles.push(new ObstacleCircle(x, z, 2.1));
        }
    }

    /** Spawn living herds of GPU-skinned Gallimimus, Triceratops, and Velociraptors in the meadow! */
    private buildLivingDinoHerds(parent: Node, rigNode: Node): void {
        let nextNetId: number = 100;

        const spawnGroup = (
            species: string,
            asset: string,
            isQuad: boolean,
            strideFreq: number,
            legSwing: number,
            bobAmp: number,
            homeX: number,
            homeZ: number,
            radius: number,
            offsets: number[],
        ): void => {
            const group: DinoHerdAI[] = [];
            for (let i: number = 0; i < offsets.length; i += 2) {
                const netId: number = nextNetId++;
                const n = new Node(`Dino_${species}_${netId}`);
                n.transform.renderSpace = 'world';
                n.transform.position.set(homeX + offsets[i]!, 0.0, homeZ + offsets[i + 1]!);

                const mesh = n.addComponent(new ProceduralDinoMesh());
                mesh.asset = asset;
                mesh.castShadows = true;
                mesh.receiveShadows = true;
                mesh.playOnAwake = false;
                mesh.isQuadruped = isQuad;
                mesh.strideFrequency = strideFreq;
                mesh.legSwingMax = legSwing;
                mesh.bobAmplitude = bobAmp;

                const ai = n.addComponent(new DinoHerdAI());
                ai.species = species;
                ai.netId = netId;
                ai.rngSeed = 900 + netId * 17;
                ai.homeX = homeX;
                ai.homeZ = homeZ;
                ai.territoryRadius = radius;
                ai.rigTarget = rigNode;
                ai.obstacles = this.obstacles;
                ai.bodyRadius = isQuad ? 1.85 : 0.95;

                group.push(ai);
                parent.addChild(n);
            }
            for (let i: number = 0; i < group.length; i++) {
                group[i]!.herdMates = group;
            }
        };

        // 5 Gallimimus Herd Sprinters grazing in the sunlit East-North clearing (chase them in your Rig!)
        spawnGroup(
            'gallimimus', 'assets/models/dinos/gallimimus.glb', false, 1.35, 0.80, 0.11,
            24.0, 68.0, 28.0,
            [-5.0, -3.0,  0.0, 0.0,  5.5, -2.5,  -2.5, 5.0,  4.0, 4.5],
        );

        // 3 Triceratops Defensive Chargers near the West meadow clearing
        spawnGroup(
            'triceratops', 'assets/models/dinos/triceratops.glb', true, 1.65, 0.72, 0.085,
            -26.0, 4.0, 22.0,
            [-6.0, -4.0,  2.0, 2.0,  -2.0, 7.0],
        );

        // 3 Velociraptor Pack Flankers prowling the South-East sunlit palms
        spawnGroup(
            'velociraptor', 'assets/models/dinos/velociraptor.glb', false, 1.55, 0.78, 0.095,
            26.0, -14.0, 24.0,
            [-4.0, -3.0,  3.5, 1.5,  -1.0, 5.0],
        );
    }
}
