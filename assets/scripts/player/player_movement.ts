import { CharacterController3D } from '@engine/component/character_controller_3d';
import { Component } from '@engine/component/component';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector3 } from '@engine/math/Vector3';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import { PhysicsService } from '@engine/physics/physics_service';
import type { QueryFilter3D } from '@engine/physics/queries_3d';
import { getWorldPos } from '../dino_snapshot';
import type { PlayerIntent } from './player_intent';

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

/**
 * Inspector-tunable third-person Wrangler ground movement, sprint, jump & dodge-roll
 * built cleanly on Gate's CharacterController3D (strictly intent-driven for netcode).
 */
@serializable()
export class PlayerMovement extends Component {
    @property({ group: 'Speed', min: 2, max: 14, step: 0.2, tooltip: 'Base jogging speed on foot (m/s).' })
    public walkSpeed: number = 5.0;

    @property({ group: 'Speed', min: 4, max: 16, step: 0.2, tooltip: 'Sprinting speed on foot (m/s) — drains Wrangler energy.' })
    public sprintSpeed: number = 7.4;

    @property({ group: 'Speed', min: 4, max: 16, step: 0.2, tooltip: 'Tactical dodge-roll speed (m/s) — ~2.5m crisp evade.' })
    public dodgeSpeed: number = 8.6;

    @property({ group: 'Speed', min: 0.15, max: 0.6, step: 0.02, tooltip: 'Dodge-roll active duration (s).' })
    public dodgeDuration: number = 0.30;

    @property({ group: 'Speed', min: 0.3, max: 2.5, step: 0.05, tooltip: 'Cooldown between dodge-rolls (s).' })
    public dodgeCooldown: number = 0.72;

    @property({ group: 'Energy', min: 40, max: 200, step: 10, tooltip: 'Wrangler action stamina / energy pool.' })
    public maxEnergy: number = 100.0;

    @property({ group: 'Energy', min: 5, max: 60, step: 2, tooltip: 'Energy regenerated per second when not spending.' })
    public energyRegenPerSec: number = 20.0;

    @property({ group: 'Energy', min: 0.2, max: 2.0, step: 0.05, tooltip: 'Brief pause after spending energy before recovery begins (s).' })
    public energyRegenDelay: number = 0.95;

    @property({ group: 'Energy', min: 5, max: 40, step: 1, tooltip: 'Energy drained per second while sprinting.' })
    public sprintEnergyPerSec: number = 16.0;

    @property({ group: 'Energy', min: 10, max: 50, step: 2, tooltip: 'Energy cost for a tactical dodge-roll.' })
    public dodgeEnergyCost: number = 26.0;

    @property({ group: 'Jump & Gravity', min: 3, max: 18, step: 0.2, tooltip: 'Upward jump velocity (m/s).' })
    public jumpSpeed: number = 8.0;

    @property({ group: 'Jump & Gravity', min: 8, max: 40, step: 0.5, tooltip: 'Gravity acceleration (m/s^2).' })
    public gravity: number = 22.0;

    @property({ group: 'Jump & Gravity', min: 0.02, max: 0.3, step: 0.01, tooltip: 'Coyote-time grace window (s).' })
    public coyoteTime: number = 0.12;

    @property({ group: 'Feel', min: 4, max: 30, step: 0.5, tooltip: 'Horizontal ground acceleration blend rate.' })
    public groundAccel: number = 12.0;

    @property({ group: 'Feel', min: 3, max: 20, step: 0.5, tooltip: 'Avatar facing turn speed (rad/s) — smooth carving lean when turning at speed.' })
    public turnRate: number = 7.2;

    @skipSerialize() public facingYaw: number = 0.0;
    @skipSerialize() public yawRate: number = 0.0;
    @skipSerialize() public velX: number = 0.0;
    @skipSerialize() public velY: number = 0.0;
    @skipSerialize() public velZ: number = 0.0;
    @skipSerialize() public wishVelX: number = 0.0;
    @skipSerialize() public wishVelZ: number = 0.0;
    @skipSerialize() public speedXZ: number = 0.0;
    @skipSerialize() public coyoteTimer: number = 0.0;
    @skipSerialize() public dodgeTimer: number = 0.0;
    @skipSerialize() public dodgeCooldownTimer: number = 0.0;
    @skipSerialize() public dodgeDirX: number = 0.0;
    @skipSerialize() public dodgeDirZ: number = 1.0;
    @skipSerialize() public energy: number = 100.0;
    @skipSerialize() public energyRegenTimer: number = 0.0;
    @skipSerialize() public isAttackingLock: boolean = false;
    @skipSerialize() public isHitStunLock: boolean = false;
    @skipSerialize() public isSlidingSlope: boolean = false;
    @skipSerialize() public hasLockFacing: boolean = false;
    @skipSerialize() public lockFacingYaw: number = 0.0;
    @skipSerialize() public mantleTimer: number = 0.0;
    @skipSerialize() public mantleDuration: number = 0.48;
    @skipSerialize() public mantleHigh: boolean = false;
    @skipSerialize() private energyInit: boolean = false;
    @skipSerialize() private readonly mantleStart: Vector3 = new Vector3();
    @skipSerialize() private readonly mantleEnd: Vector3 = new Vector3();
    @skipSerialize() private readonly rayOrigin: Vector3 = new Vector3();
    @skipSerialize() private readonly rayDir: Vector3 = new Vector3();
    @skipSerialize() private readonly prevWorldPos: Vector3 = new Vector3();
    @skipSerialize() private readonly currWorldPos: Vector3 = new Vector3();
    @skipSerialize() private prevYaw: number = 0.0;
    @skipSerialize() private hasPoseHistory: boolean = false;
    @skipSerialize() private readonly qRot: Quaternion = new Quaternion();

    public get isDodging(): boolean {
        return this.dodgeTimer > 0.0;
    }

    public get isMantling(): boolean {
        return this.mantleTimer > 0.0;
    }

    public hasEnergy(cost: number): boolean {
        if (!this.energyInit) {
            this.energy = this.maxEnergy;
            this.energyInit = true;
        }
        return this.energy >= cost;
    }

    public consumeEnergy(cost: number): boolean {
        if (!this.energyInit) {
            this.energy = this.maxEnergy;
            this.energyInit = true;
        }
        if (this.energy < cost) return false;
        this.energy = Math.max(0.0, this.energy - cost);
        this.energyRegenTimer = this.energyRegenDelay;
        return true;
    }

    public getInterpolatedPos(alpha: number, out: Vector3): Vector3 {
        if (!this.hasPoseHistory && this.node !== null) {
            return getWorldPos(this.node, out);
        }
        const a: number = clamp(alpha, 0.0, 1.0);
        out.set(
            this.prevWorldPos.x + (this.currWorldPos.x - this.prevWorldPos.x) * a,
            this.prevWorldPos.y + (this.currWorldPos.y - this.prevWorldPos.y) * a,
            this.prevWorldPos.z + (this.currWorldPos.z - this.prevWorldPos.z) * a,
        );
        return out;
    }

    public applyVisualInterpolation(alpha: number): void {
        const node = this.node;
        if (node === null || !this.hasPoseHistory) return;
        const a: number = clamp(alpha, 0.0, 1.0);
        const ix: number = this.prevWorldPos.x + (this.currWorldPos.x - this.prevWorldPos.x) * a;
        const iy: number = this.prevWorldPos.y + (this.currWorldPos.y - this.prevWorldPos.y) * a;
        const iz: number = this.prevWorldPos.z + (this.currWorldPos.z - this.prevWorldPos.z) * a;
        const iyaw: number = wrapAngle(this.prevYaw + wrapAngle(this.facingYaw - this.prevYaw) * a);

        const parent = node.parent;
        if (parent !== null) {
            const pwp = getWorldPos(parent);
            node.transform.position.set(ix - pwp.x, iy - pwp.y, iz - pwp.z);
        } else {
            node.transform.position.set(ix, iy, iz);
        }
        this.qRot.setFromAxisAngle(AXIS_Y, iyaw);
        node.transform.rotation.copy(this.qRot);
    }

    public teleport(x: number, y: number, z: number, yaw: number): void {
        const node = this.node;
        const cc = node !== null ? node.getComponent(CharacterController3D) : null;
        this.velX = 0.0;
        this.velY = 0.0;
        this.velZ = 0.0;
        this.speedXZ = 0.0;
        this.dodgeTimer = 0.0;
        this.facingYaw = yaw;
        this.prevYaw = yaw;
        this.prevWorldPos.set(x, y, z);
        this.currWorldPos.set(x, y, z);
        this.hasPoseHistory = true;
        if (cc !== null) {
            cc.motorState.position.set(x, y, z);
            cc.motorState.velocity.set(0.0, 0.0, 0.0);
            cc.commitStateToNode();
        } else if (node !== null) {
            const parent = node.parent;
            if (parent !== null) {
                const pwp = getWorldPos(parent);
                node.transform.position.set(x - pwp.x, y - pwp.y, z - pwp.z);
            } else {
                node.transform.position.set(x, y, z);
            }
        }
        if (node !== null) {
            this.qRot.setFromAxisAngle(AXIS_Y, yaw);
            node.transform.rotation.copy(this.qRot);
        }
    }

    public applyKnockback(ix: number, iy: number, iz: number): void {
        this.velX += ix;
        this.velY = Math.max(this.velY, iy);
        this.velZ += iz;
    }

    /** Crisp forward lunge step during melee combos or heavy stun slams. */
    public applyAttackLunge(yaw: number, speed: number): void {
        this.facingYaw = yaw;
        this.velX = Math.sin(yaw) * speed;
        this.velZ = Math.cos(yaw) * speed;
    }

    public stepOnFoot(dt: number, intent: PlayerIntent): void {
        const node = this.node;
        if (node === null) return;
        const cc = node.getComponent(CharacterController3D);
        if (cc === null) return;
        // PlayerMovement owns stepping via stepManual(); never double-step in PhysicsService.syncFromPhysics!
        if (cc.autoStep) cc.autoStep = false;

        // Snapshot previous physics pose for fixedAlpha render interpolation (zero 60Hz stutter!)
        if (!this.hasPoseHistory) {
            this.currWorldPos.copy(cc.motorState.position);
            this.prevWorldPos.copy(cc.motorState.position);
            this.prevYaw = this.facingYaw;
            this.hasPoseHistory = true;
        } else {
            this.prevWorldPos.copy(this.currWorldPos);
            this.prevYaw = this.facingYaw;
        }

        if (!this.energyInit) {
            this.energy = this.maxEnergy;
            this.energyInit = true;
        }
        if (this.dodgeCooldownTimer > 0.0) this.dodgeCooldownTimer = Math.max(0.0, this.dodgeCooldownTimer - dt);

        // Detect steep unwalkable slopes (angle > maxSlopeAngle, not vertical walls) from ground probe & contacts.
        const maxSlopeRad: number = clamp(cc.maxSlopeAngle, 1.0, 89.0) * (Math.PI / 180.0);
        const minFloorDot: number = Math.cos(maxSlopeRad);
        let steepContact: boolean = false;
        let onSteepSlope: boolean = false;
        let slopeNx: number = 0.0;
        let slopeNy: number = 1.0;
        let slopeNz: number = 0.0;

        if (!cc.grounded) {
            const probe = cc.probeGround(0.38);
            if (probe.hit && !probe.walkable && probe.normal.y > 0.08 && probe.normal.y < minFloorDot) {
                if (!this.isLowWalkableStepEdge(cc, probe.normal.x, probe.normal.z, minFloorDot)) {
                    onSteepSlope = true;
                    steepContact = true;
                    slopeNx = probe.normal.x;
                    slopeNy = probe.normal.y;
                    slopeNz = probe.normal.z;
                }
            }
        }
        const prevContacts = cc.lastStepResult.contacts;
        for (let ci: number = 0; ci < prevContacts.length; ci++) {
            const c = prevContacts[ci]!;
            if (c.kind === 'wall' && c.normal.y > 0.08 && c.normal.y < minFloorDot) {
                if (this.isLowWalkableStepEdge(cc, c.normal.x, c.normal.z, minFloorDot)) continue;
                steepContact = true;
                if (!onSteepSlope || c.normal.y < slopeNy) {
                    slopeNx = c.normal.x;
                    slopeNy = c.normal.y;
                    slopeNz = c.normal.z;
                }
                if (!cc.grounded) onSteepSlope = true;
            }
        }
        this.isSlidingSlope = onSteepSlope;

        // Downhill horizontal unit vector of any contacted steep slope
        let downX: number = 0.0;
        let downZ: number = 0.0;
        let slopeHoriz: number = 0.0;
        if (steepContact) {
            slopeHoriz = Math.sqrt(slopeNx * slopeNx + slopeNz * slopeNz);
            if (slopeHoriz > 1e-4) {
                downX = slopeNx / slopeHoriz;
                downZ = slopeNz / slopeHoriz;
            } else {
                steepContact = false;
                onSteepSlope = false;
                this.isSlidingSlope = false;
            }
        }

        if (cc.grounded && !onSteepSlope) {
            this.coyoteTimer = this.coyoteTime;
            // Always hold gentle downward floor-stick velocity while grounded (zero uphill slope-slide Y leak!)
            this.velY = -1.8;
        } else {
            this.coyoteTimer = onSteepSlope ? 0.0 : Math.max(0.0, this.coyoteTimer - dt);
        }

        // Camera-relative world movement direction (+Z forward at lookYaw=0, +X right at lookYaw=0)
        const sinY: number = Math.sin(intent.lookYaw);
        const cosY: number = Math.cos(intent.lookYaw);
        const fwdX: number = sinY;
        const fwdZ: number = cosY;
        const rightX: number = cosY;
        const rightZ: number = -sinY;

        let wishX: number = rightX * intent.moveX + fwdX * intent.moveZ;
        let wishZ: number = rightZ * intent.moveX + fwdZ * intent.moveZ;
        const wishLen: number = Math.sqrt(wishX * wishX + wishZ * wishZ);
        if (wishLen > 1.0) {
            wishX /= wishLen;
            wishZ /= wishLen;
        }

        // Never allow uphill movement input against a steep unwalkable slope!
        if (steepContact) {
            const wishDown: number = wishX * downX + wishZ * downZ;
            if (wishDown < 0.0) {
                wishX -= downX * wishDown;
                wishZ -= downZ * wishDown;
            }
        }

        // Tactical dodge-roll trigger (grounded only, blocked during hit-stun/mantle/steep slide, costs Wrangler energy!)
        if (!this.isHitStunLock && cc.grounded && !onSteepSlope && this.mantleTimer <= 0.0 && intent.dodgePressed && this.dodgeTimer <= 0.0 && this.dodgeCooldownTimer <= 0.0 && this.consumeEnergy(this.dodgeEnergyCost)) {
            this.dodgeTimer = this.dodgeDuration;
            this.dodgeCooldownTimer = this.dodgeCooldown;
            if (wishLen > 0.15) {
                this.dodgeDirX = wishX / wishLen;
                this.dodgeDirZ = wishZ / wishLen;
            } else {
                this.dodgeDirX = Math.sin(this.facingYaw);
                this.dodgeDirZ = Math.cos(this.facingYaw);
            }
            this.facingYaw = Math.atan2(this.dodgeDirX, this.dodgeDirZ);
        }

        const isSprinting: boolean = !this.isHitStunLock && !this.isAttackingLock && intent.sprint && wishLen > 0.15 && this.energy > 2.0 && this.dodgeTimer <= 0.0;
        if (isSprinting) {
            this.energy = Math.max(0.0, this.energy - this.sprintEnergyPerSec * dt);
            this.energyRegenTimer = this.energyRegenDelay * 0.6;
        } else if (this.energyRegenTimer > 0.0) {
            this.energyRegenTimer = Math.max(0.0, this.energyRegenTimer - dt);
        } else if (this.energy < this.maxEnergy) {
            this.energy = Math.min(this.maxEnergy, this.energy + this.energyRegenPerSec * dt);
        }

        if (this.isHitStunLock) {
            // Knockback skid/tumble deceleration while stunned or knocked down (no steering or jump!)
            this.dodgeTimer = 0.0;
            this.mantleTimer = 0.0;
            const drag: number = 1.0 - Math.exp(-(cc.grounded ? 6.5 : 1.8) * dt);
            this.velX += (0.0 - this.velX) * drag;
            this.velZ += (0.0 - this.velZ) * drag;
        } else if (this.mantleTimer > 0.0) {
            // Smooth Motion-Warped Ledge Mantle onto Safari Rig hood / mossy boulders / ledges!
            this.mantleTimer = Math.max(0.0, this.mantleTimer - dt);
            const p: number = 1.0 - this.mantleTimer / Math.max(0.01, this.mantleDuration);
            const smooth: number = p * p * (3.0 - 2.0 * p);
            const lift: number = Math.min(1.0, p * 1.35);
            const liftSmooth: number = lift * lift * (3.0 - 2.0 * lift);
            const mx: number = this.mantleStart.x + (this.mantleEnd.x - this.mantleStart.x) * smooth;
            const my: number = this.mantleStart.y + (this.mantleEnd.y - this.mantleStart.y) * liftSmooth;
            const mz: number = this.mantleStart.z + (this.mantleEnd.z - this.mantleStart.z) * smooth;
            this.velX = 0.0;
            this.velY = 0.0;
            this.velZ = 0.0;
            this.speedXZ = 0.0;
            this.yawRate = 0.0;
            cc.motorState.position.set(mx, my, mz);
            cc.motorState.velocity.set(0.0, 0.0, 0.0);
            cc.commitStateToNode();
            this.currWorldPos.copy(cc.motorState.position);
            this.qRot.setFromAxisAngle(AXIS_Y, this.facingYaw);
            node.transform.rotation.copy(this.qRot);
            return;
        } else if (onSteepSlope) {
            // Active downhill gravity slide on steep (> maxSlopeAngle) terrain: push downhill & allow gentle lateral steer only!
            this.dodgeTimer = 0.0;
            // Strip any residual uphill velocity component immediately
            const velDown: number = this.velX * downX + this.velZ * downZ;
            if (velDown < 0.0) {
                this.velX -= downX * velDown;
                this.velZ -= downZ * velDown;
            }
            const slideAccel: number = this.gravity * slopeHoriz * 1.15;
            const maxSlideSpeed: number = 6.0 + 6.0 * slopeHoriz;
            const curDown: number = Math.max(0.0, this.velX * downX + this.velZ * downZ);
            const nextDown: number = Math.min(maxSlideSpeed, curDown + slideAccel * dt);
            // Lateral (contour) steering from player input
            const latX: number = -downZ;
            const latZ: number = downX;
            const wishLat: number = (wishX * latX + wishZ * latZ) * this.walkSpeed * 0.45;
            const curLat: number = this.velX * latX + this.velZ * latZ;
            const nextLat: number = curLat + (wishLat - curLat) * (1.0 - Math.exp(-6.0 * dt));
            this.velX = downX * nextDown + latX * nextLat;
            this.velZ = downZ * nextDown + latZ * nextLat;
            this.wishVelX = this.velX;
            this.wishVelZ = this.velZ;
        } else if (this.dodgeTimer > 0.0) {
            this.dodgeTimer = Math.max(0.0, this.dodgeTimer - dt);
            this.velX = this.dodgeDirX * this.dodgeSpeed;
            this.velZ = this.dodgeDirZ * this.dodgeSpeed;
        } else {
            // Attack movement commitment: slow down cleanly during melee wind-up/swing so attacks have MH weight!
            const baseSpd: number = isSprinting ? this.sprintSpeed : this.walkSpeed;
            const maxSpd: number = this.isAttackingLock ? baseSpd * 0.24 : baseSpd;
            const targetVx: number = wishX * maxSpd;
            const targetVz: number = wishZ * maxSpd;
            this.wishVelX = targetVx;
            this.wishVelZ = targetVz;
            const accel: number = cc.grounded ? this.groundAccel : this.groundAccel * 0.45;
            const blend: number = 1.0 - Math.exp(-accel * dt);
            this.velX += (targetVx - this.velX) * blend;
            this.velZ += (targetVz - this.velZ) * blend;

            // When Locked-On (and not sprinting away), face the locked dinosaur for true 8-way Motion-Matched strafing!
            if (!this.isAttackingLock) {
                if (this.hasLockFacing && !isSprinting) {
                    const diff: number = wrapAngle(this.lockFacingYaw - this.facingYaw);
                    this.facingYaw = wrapAngle(this.facingYaw + clamp(diff, -this.turnRate * 1.45 * dt, this.turnRate * 1.45 * dt));
                } else if (wishLen > 0.12) {
                    // Smooth exponential turn curve (carves naturally into Jog_Fwd_LeanL/R instead of snapping!)
                    const targetYaw: number = Math.atan2(wishX, wishZ);
                    const diff: number = wrapAngle(targetYaw - this.facingYaw);
                    const turnAlpha: number = 1.0 - Math.exp(-this.turnRate * dt);
                    this.facingYaw = wrapAngle(this.facingYaw + diff * turnAlpha);
                }
            }
        }

        // Strip any residual uphill velocity when pushing into a steep slope from grounded edge
        if (steepContact && !onSteepSlope) {
            const velDown: number = this.velX * downX + this.velZ * downZ;
            if (velDown < 0.0) {
                this.velX -= downX * velDown;
                this.velZ -= downZ * velDown;
            }
        }

        let jumpedThisStep: boolean = false;
        // Jump OR Ledge Mantle / Vault when pressing Space near a climbable ledge (boulder / Safari Rig!)
        if (!this.isHitStunLock && !onSteepSlope && intent.jumpPressed && !this.isAttackingLock) {
            if (this.tryStartMantle(cc, wishX, wishZ, wishLen)) {
                return;
            }
            if (this.coyoteTimer > 0.0 && this.dodgeTimer <= 0.0) {
                this.velY = this.jumpSpeed;
                this.coyoteTimer = 0.0;
                jumpedThisStep = true;
            }
        }

        // Scale downward stick velocity on slopes so fast uphill/downhill running stays firmly grounded!
        if (onSteepSlope) {
            // Keep capsule hugging the slope face while sliding downhill — never float or launch upward!
            const tanSlope: number = slopeHoriz / Math.max(0.2, slopeNy);
            const horizSlide: number = Math.max(0.0, this.velX * downX + this.velZ * downZ);
            const targetSlideY: number = -(horizSlide * tanSlope + 2.2);
            this.velY = Math.min(this.velY - this.gravity * dt, targetSlideY);
            if (this.velY < -18.0) this.velY = -18.0;
        } else if (cc.grounded && !jumpedThisStep) {
            this.velY = -4.5;
        } else {
            this.velY -= this.gravity * dt;
        }
        cc.setVelocity(this.velX, this.velY, this.velZ);
        cc.stepManual(dt);

        // Check if this step hit any steep unwalkable slope so we NEVER feed upward slope-bounce back into velY!
        let hitSteepThisStep: boolean = onSteepSlope;
        const stepContacts = cc.lastStepResult.contacts;
        for (let ci: number = 0; ci < stepContacts.length; ci++) {
            const c = stepContacts[ci]!;
            if (c.kind === 'wall' && c.normal.y > 0.08 && c.normal.y < minFloorDot) {
                if (this.isLowWalkableStepEdge(cc, c.normal.x, c.normal.z, minFloorDot)) continue;
                hitSteepThisStep = true;
                // Push back against steep normal if still moving uphill into it
                const cHoriz: number = Math.sqrt(c.normal.x * c.normal.x + c.normal.z * c.normal.z);
                if (cHoriz > 1e-4) {
                    const cdx: number = c.normal.x / cHoriz;
                    const cdz: number = c.normal.z / cHoriz;
                    const vInto: number = this.velX * cdx + this.velZ * cdz;
                    if (vInto < 0.0) {
                        this.velX -= cdx * vInto;
                        this.velZ -= cdz * vInto;
                    }
                }
            }
        }
        // Never feed uphill slope-projection positive Y velocity back into the next frame!
        if ((cc.grounded || hitSteepThisStep) && !jumpedThisStep) {
            this.velY = Math.min(0.0, cc.velocity.y);
            cc.motorState.velocity.y = this.velY;
        } else {
            this.velY = cc.velocity.y;
        }
        this.speedXZ = Math.sqrt(this.velX * this.velX + this.velZ * this.velZ);
        this.yawRate = dt > 1e-4 ? wrapAngle(this.facingYaw - this.prevYaw) / dt : 0.0;

        // Keep avatar inside the active world perimeter
        const pos = cc.motorState.position;
        const clampedX: number = clamp(pos.x, -760.0, 760.0);
        const clampedZ: number = clamp(pos.z, -760.0, 760.0);
        if (clampedX !== pos.x || clampedZ !== pos.z) {
            pos.x = clampedX;
            pos.z = clampedZ;
            cc.commitStateToNode();
        }
        this.currWorldPos.copy(cc.motorState.position);

        this.qRot.setFromAxisAngle(AXIS_Y, this.facingYaw);
        node.transform.rotation.copy(this.qRot);
    }

    /**
     * Distinguishes a sharp 90° box-slab curb/step edge (Garage pad, Lodge steps, Holding Pad)
     * from a genuine steep unwalkable hillside (> maxSlopeAngle).
     * When the rounded bottom hemisphere of the capsule touches a flat slab corner, its contact
     * normal has 0.08 < normal.y < minFloorDot — checking slightly past the lip confirms whether
     * a flat walkable top face lies within `cc.stepOffset`.
     */
    private isLowWalkableStepEdge(
        cc: CharacterController3D,
        contactNx: number,
        contactNz: number,
        minFloorDot: number,
    ): boolean {
        const horiz: number = Math.sqrt(contactNx * contactNx + contactNz * contactNz);
        if (horiz <= 1e-4) return false;
        const scene = this.node?.scene ?? null;
        if (scene === null) return false;
        const phys = scene.services.find(PhysicsService);
        if (phys === null) return false;
        const world = phys.getWorld(scene);
        if (world === null) return false;

        const inX: number = -contactNx / horiz;
        const inZ: number = -contactNz / horiz;
        const pos = cc.motorState.position;
        const feetY: number = pos.y - cc.height * 0.5;
        const stepH: number = Math.max(0.25, cc.stepOffset);
        const probeAhead: number = cc.radius + 0.16;

        this.rayOrigin.set(pos.x + inX * probeAhead, feetY + stepH + 0.08, pos.z + inZ * probeAhead);
        this.rayDir.set(0.0, -1.0, 0.0);
        const filter: QueryFilter3D = { mask: cc.collisionMask, includeTriggers: false, ignoreBodyId: -1 };
        const hit = world.raycast(this.rayOrigin, this.rayDir, stepH + 0.14, filter);
        if (hit === null) return false;
        const topHeightAboveFeet: number = hit.point.y - feetY;
        return hit.normal.y >= minFloorDot && topHeightAboveFeet > 0.02 && topHeightAboveFeet <= stepH + 0.03;
    }

    /** 2-ray ledge classifier (UE5 Parkour Warping style) — mantles onto boulders, ledges & Safari Rig! */
    private tryStartMantle(cc: CharacterController3D, wishX: number, wishZ: number, wishLen: number): boolean {
        const scene = this.node?.scene ?? null;
        const phys = scene !== null ? scene.services.find(PhysicsService) : null;
        const world = scene !== null && phys !== null ? phys.getWorld(scene) : null;
        if (world === null) return false;

        const dirX: number = wishLen > 0.2 ? (wishX / wishLen) : Math.sin(this.facingYaw);
        const dirZ: number = wishLen > 0.2 ? (wishZ / wishLen) : Math.cos(this.facingYaw);
        const pos = cc.motorState.position;
        const feetY: number = pos.y - 0.9;

        const filter: QueryFilter3D = { mask: -1, includeTriggers: false, ignoreBodyId: -1 };
        // 1. Forward chest ray finds an obstacle directly in front (0.25..1.15m)
        this.rayOrigin.set(pos.x, feetY + 0.72, pos.z);
        this.rayDir.set(dirX, 0.0, dirZ);
        const wallHit = world.raycast(this.rayOrigin, this.rayDir, 1.15, filter);
        if (wallHit === null || wallHit.distance < 0.18) return false;

        // 2. Downward ray just past the wall face finds a climbable top ledge (0.55..1.90m high)
        const probeX: number = pos.x + dirX * (wallHit.distance + 0.42);
        const probeZ: number = pos.z + dirZ * (wallHit.distance + 0.42);
        this.rayOrigin.set(probeX, feetY + 2.15, probeZ);
        this.rayDir.set(0.0, -1.0, 0.0);
        const topHit = world.raycast(this.rayOrigin, this.rayDir, 1.85, filter);
        if (topHit === null || topHit.normal.y < 0.65) return false;

        const ledgeY: number = this.rayOrigin.y - topHit.distance;
        const rise: number = ledgeY - feetY;
        if (rise < 0.55 || rise > 1.90) return false;

        this.mantleStart.copy(pos);
        this.mantleEnd.set(probeX, ledgeY + 0.92, probeZ);
        this.mantleHigh = rise > 1.15;
        this.mantleDuration = this.mantleHigh ? 0.54 : 0.44;
        this.mantleTimer = this.mantleDuration;
        this.facingYaw = Math.atan2(dirX, dirZ);
        this.velX = 0.0;
        this.velY = 0.0;
        this.velZ = 0.0;
        return true;
    }
}
