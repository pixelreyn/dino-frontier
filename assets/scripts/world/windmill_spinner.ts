import { BehaviourComponent } from '@engine/component/behaviour_component';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';

const AXIS_Z: Vector3 = new Vector3(0.0, 0.0, 1.0);

/**
 * Gently spins the Homestead Windmill rotor blades around their local Z hub axis
 * with organic breeze speed modulation.
 */
@serializable()
export class WindmillSpinner extends BehaviourComponent {
    @property({ group: 'Motion', min: 0.1, max: 4.0, step: 0.05 })
    public baseRadiansPerSec: number = 0.88;

    @skipSerialize() private angle: number = 0.0;
    @skipSerialize() private elapsed: number = 0.0;
    @skipSerialize() private readonly tmpQuat: Quaternion = new Quaternion();

    public override update(dt: number): void {
        if (this.node === null || dt <= 0.0) return;
        this.elapsed += dt;
        const breeze: number = 0.78 + 0.36 * Math.sin(this.elapsed * 0.42) + 0.14 * Math.cos(this.elapsed * 1.15);
        this.angle += dt * this.baseRadiansPerSec * breeze;
        this.tmpQuat.setFromAxisAngle(AXIS_Z, this.angle);
        this.node.transform.rotation.copy(this.tmpQuat);
    }
}
