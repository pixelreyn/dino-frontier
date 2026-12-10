import { Asset } from '@engine/assets/asset';
import { Component } from '@engine/component/component';
import { VehicleController3D } from '@engine/component/vehicle_controller_3d';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import type { SceneContext } from '@engine/scene/scene_context';
import { RigFlatbedController } from '../vehicle/rig_flatbed_controller';

/**
 * Inspector-linked VehicleManager binding the editable `SafariRig` PrefabInstance
 * (`assets/prefabs/vehicles/safari_rig.node`), its VehicleController3D, and its RigFlatbedController.
 */
@serializable()
export class VehicleManager extends Component {
    @property({ group: 'Prefab', display: 'prefab', tooltip: 'Editable Safari Rig prefab (.node).' })
    public safariRigPrefab: Asset = new Asset('assets/prefabs/vehicles/safari_rig.node');

    @property({ group: 'Scene', excludeSelf: true, tooltip: 'Pre-placed SafariRig PrefabInstance node in the scene.' })
    public safariRigInstance: Node | null = null;

    @skipSerialize() public rigNode: Node | null = null;
    @skipSerialize() public vehicle: VehicleController3D | null = null;
    @skipSerialize() public flatbed: RigFlatbedController | null = null;

    public resolveVehicle(scene: SceneContext, defaultHaulMode: string): Node | null {
        let controller: VehicleController3D | null = null;
        if (this.safariRigInstance !== null) {
            controller = this.findVehicle(this.safariRigInstance);
        }
        if (controller === null) {
            for (let i: number = 0; i < scene.roots.length; i++) {
                controller = this.findVehicle(scene.roots[i]!);
                if (controller !== null) break;
            }
        }
        if (controller !== null && controller.node !== null) {
            this.vehicle = controller;
            this.rigNode = controller.node;
            this.flatbed = controller.node.getComponent(RigFlatbedController);
            if (this.flatbed !== null) {
                this.flatbed.resolveLinks();
                this.flatbed.haulMode = defaultHaulMode;
            }
            // Ensure wheelNodes array resolves child Wheel_FL/FR/RL/RR nodes cleanly after prefab expansion
            if (controller.wheelNodes.length < 4) {
                const names: string[] = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'];
                const resolved: Node[] = [];
                for (let nIdx: number = 0; nIdx < names.length; nIdx++) {
                    const targetName = names[nIdx]!;
                    for (let c: number = 0; c < controller.node.children.length; c++) {
                        if (controller.node.children[c]!.name === targetName) {
                            resolved.push(controller.node.children[c]!);
                            break;
                        }
                    }
                }
                if (resolved.length === 4) {
                    controller.wheelNodes = resolved;
                }
            }
        }
        return this.rigNode;
    }

    private findVehicle(root: Node): VehicleController3D | null {
        const direct = root.getComponent(VehicleController3D);
        if (direct !== null) return direct;
        for (let i: number = 0; i < root.children.length; i++) {
            const sub = this.findVehicle(root.children[i]!);
            if (sub !== null) return sub;
        }
        return null;
    }
}
