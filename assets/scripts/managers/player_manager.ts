import { Asset } from '@engine/assets/asset';
import { Camera } from '@engine/component/camera';
import { Component } from '@engine/component/component';
import { VehicleChaseCamera } from '@engine/component/vehicle_chase_camera';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import type { SceneContext } from '@engine/scene/scene_context';
import { PlayerController } from '../player/player_controller';

/**
 * Inspector-linked PlayerManager binding the editable `Player` PrefabInstance
 * (`assets/prefabs/player/player.node`) and main Camera.
 */
@serializable()
export class PlayerManager extends Component {
    @property({ group: 'Prefab', display: 'prefab', tooltip: 'Editable Wrangler Player prefab (.node).' })
    public playerPrefab: Asset = new Asset('assets/prefabs/player/player.node');

    @property({ group: 'Scene', excludeSelf: true, tooltip: 'Pre-placed Player PrefabInstance node in the scene.' })
    public playerInstance: Node | null = null;

    @property({ group: 'Scene', tooltip: 'Main Camera component shared between Safari Rig chase cam & on-foot follow cam.' })
    public mainCamera: Camera | null = null;

    @property({ group: 'Start', tooltip: 'Start the expedition seated inside the Safari Rig (press E anytime to dismount).' })
    public startInVehicle: boolean = true;

    @skipSerialize() public player: PlayerController | null = null;
    @skipSerialize() public chaseCamera: VehicleChaseCamera | null = null;

    public resolvePlayer(scene: SceneContext): PlayerController | null {
        if (this.playerInstance !== null) {
            this.player = this.findController(this.playerInstance);
        }
        if (this.player === null) {
            for (let i: number = 0; i < scene.roots.length; i++) {
                const found = this.findController(scene.roots[i]!);
                if (found !== null) {
                    this.player = found;
                    break;
                }
            }
        }
        if (this.mainCamera === null) {
            for (let i: number = 0; i < scene.roots.length; i++) {
                const cam = this.findCamera(scene.roots[i]!);
                if (cam !== null) {
                    this.mainCamera = cam;
                    break;
                }
            }
        }
        const camNode = this.mainCamera !== null ? this.mainCamera.node : null;
        this.chaseCamera = camNode !== null ? camNode.getComponent(VehicleChaseCamera) : null;
        return this.player;
    }

    private findController(root: Node): PlayerController | null {
        const direct = root.getComponent(PlayerController);
        if (direct !== null) return direct;
        for (let i: number = 0; i < root.children.length; i++) {
            const sub = this.findController(root.children[i]!);
            if (sub !== null) return sub;
        }
        return null;
    }

    private findCamera(root: Node): Camera | null {
        const direct = root.getComponent(Camera);
        if (direct !== null && direct.isMain) return direct;
        for (let i: number = 0; i < root.children.length; i++) {
            const sub = this.findCamera(root.children[i]!);
            if (sub !== null) return sub;
        }
        return null;
    }
}
