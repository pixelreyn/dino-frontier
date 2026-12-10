import { Asset } from '@engine/assets/asset';
import { BoxCollider3D } from '@engine/component/box_collider_3d';
import { Component } from '@engine/component/component';
import { RigidBody3D } from '@engine/component/rigid_body_3d';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import type { SceneContext } from '@engine/scene/scene_context';
import { DinoHerdAI } from '../dino_herd_ai';
import { getWorldPos, ObstacleCircle } from '../dino_snapshot';
import { DinoHurtbox } from '../dinos/dino_hurtbox';
import type { PlayerController } from '../player/player_controller';

/**
 * Inspector-linked DinoManager that discovers all placed Dinosaur PrefabInstances
 * in the scene, wires herd groups by species, and automatically builds the 2D
 * obstacle registry from static scene colliders (boulders, trunks, pillars, ramp).
 */
@serializable()
export class DinoManager extends Component {
    @property({ group: 'Prefabs', display: 'prefab', tooltip: 'Velociraptor prefab (.node).' })
    public velociraptorPrefab: Asset = new Asset('assets/prefabs/dinos/velociraptor.node');

    @property({ group: 'Prefabs', display: 'prefab', tooltip: 'Triceratops prefab (.node).' })
    public triceratopsPrefab: Asset = new Asset('assets/prefabs/dinos/triceratops.node');

    @property({ group: 'Prefabs', display: 'prefab', tooltip: 'Gallimimus prefab (.node).' })
    public gallimimusPrefab: Asset = new Asset('assets/prefabs/dinos/gallimimus.node');

    @skipSerialize() public readonly allDinos: DinoHerdAI[] = [];
    @skipSerialize() public readonly allHurtboxes: DinoHurtbox[] = [];
    @skipSerialize() public readonly obstacles: ObstacleCircle[] = [];

    public bindSceneHerds(scene: SceneContext, rigNode: Node | null, player: PlayerController | null): void {
        this.allDinos.length = 0;
        this.allHurtboxes.length = 0;
        this.obstacles.length = 0;

        for (let i: number = 0; i < scene.roots.length; i++) {
            this.scanSubtree(scene.roots[i]!);
        }

        // Group herds by species so Gallimimus, Triceratops, and Velociraptors flock cohesively
        const galliGroup: DinoHerdAI[] = [];
        const trikeGroup: DinoHerdAI[] = [];
        const raptorGroup: DinoHerdAI[] = [];

        for (let i: number = 0; i < this.allDinos.length; i++) {
            const ai = this.allDinos[i]!;
            if (ai.netId === 0) {
                ai.netId = 100 + i;
                ai.rngSeed = 900 + ai.netId * 17;
            }
            ai.rigTarget = rigNode;
            ai.playerTarget = player;
            ai.obstacles = this.obstacles;
            if (player?.combat?.gadgets !== null && player?.combat?.gadgets !== undefined) {
                ai.activeLures = player.combat.gadgets.activeLures;
            }
            if (ai.species === 'gallimimus') galliGroup.push(ai);
            else if (ai.species === 'triceratops') trikeGroup.push(ai);
            else raptorGroup.push(ai);
        }

        for (let i: number = 0; i < galliGroup.length; i++) galliGroup[i]!.herdMates = galliGroup;
        for (let i: number = 0; i < trikeGroup.length; i++) trikeGroup[i]!.herdMates = trikeGroup;
        for (let i: number = 0; i < raptorGroup.length; i++) raptorGroup[i]!.herdMates = raptorGroup;
    }

    private scanSubtree(node: Node): void {
        const ai = node.getComponent(DinoHerdAI);
        if (ai !== null) {
            this.allDinos.push(ai);
        }
        const hb = node.getComponent(DinoHurtbox);
        if (hb !== null) {
            hb.resolveLinks();
            this.allHurtboxes.push(hb);
        }

        // Auto-register static upright obstacles (tree trunks, boulders, pillars, ramp) while skipping flat ground/walls
        const box = node.getComponent(BoxCollider3D);
        const rb = node.getComponent(RigidBody3D);
        if (box !== null && rb === null && !node.name.startsWith('Col_Wall')) {
            const isGroundSurface: boolean = box.surfaceTag !== 'default' && box.size.y <= 1.2 && box.size.x > 12.0;
            const isSpeedBump: boolean = node.name.startsWith('Col_Bump_');
            if (!isGroundSurface && !isSpeedBump) {
                const wp = getWorldPos(node);
                const ws = node.transform.scale;
                const sx: number = box.size.x * Math.abs(ws.x);
                const sz: number = box.size.z * Math.abs(ws.z);
                // Tree trunks use tight 0.48m radius; boulders/pillars use half-diagonal footprint
                const isTrunk: boolean = node.name.startsWith('Palm_') || node.name.startsWith('Redwood_') || node.name === 'TrunkCollider';
                const radius: number = isTrunk
                    ? 0.48 * Math.max(Math.abs(ws.x), Math.abs(ws.z))
                    : Math.max(sx, sz) * 0.56;
                if (radius > 0.25 && radius < 20.0) {
                    this.obstacles.push(new ObstacleCircle(wp.x, wp.z, radius));
                }
            }
        }

        for (let i: number = 0; i < node.children.length; i++) {
            this.scanSubtree(node.children[i]!);
        }
    }
}
