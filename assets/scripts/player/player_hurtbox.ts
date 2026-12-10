import { Component } from '@engine/component/component';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import type { PlayerMovement } from './player_movement';

export type HitWeight = 'none' | 'light' | 'medium' | 'heavy';

/**
 * Player composure / grit hurtbox with attack-weighted hit penalties:
 * - light  (Raptor Bite):         0.36s flinch, cancels active swing
 * - medium (Raptor Claw Swipe):   0.62s stagger + knockback
 * - heavy  (Raptor Jump / Trike): 1.15s full knockdown + tumble + scramble-up
 */
@serializable()
export class PlayerHurtbox extends Component {
    @property({ group: 'Composure', min: 20, max: 300, step: 10, tooltip: 'Maximum player composure before a playful tumble back to the Rig.' })
    public maxComposure: number = 100.0;

    @property({ group: 'Composure', min: 1, max: 30, step: 0.5, tooltip: 'Passive composure regeneration per second after calm delay.' })
    public regenPerSecond: number = 5.5;

    @property({ group: 'Composure', min: 1.0, max: 20.0, step: 0.5, tooltip: 'Seconds out of danger before composure regenerates.' })
    public regenDelay: number = 9.0;

    @property({ group: 'Composure', min: 0.2, max: 2.0, step: 0.1, tooltip: 'Base invulnerability window after taking a hit (s).' })
    public invulnSeconds: number = 0.85;

    @skipSerialize() public composure: number = 100.0;
    @skipSerialize() public invulnTimer: number = 0.0;
    @skipSerialize() public regenTimer: number = 0.0;
    @skipSerialize() public lastHitFlash: number = 0.0;
    @skipSerialize() public hitStunTimer: number = 0.0;
    @skipSerialize() public hitStunDuration: number = 0.0;
    @skipSerialize() public hitWeight: HitWeight = 'none';
    @skipSerialize() public knockedDown: boolean = false;

    public get isHitStunned(): boolean {
        return this.hitStunTimer > 0.0;
    }

    public get hitStunProgress(): number {
        if (this.hitStunTimer <= 0.0 || this.hitStunDuration <= 1e-4) return 0.0;
        const p: number = 1.0 - this.hitStunTimer / this.hitStunDuration;
        return p < 0.0 ? 0.0 : (p > 1.0 ? 1.0 : p);
    }

    public reset(): void {
        this.composure = this.maxComposure;
        this.invulnTimer = 0.0;
        this.regenTimer = 0.0;
        this.lastHitFlash = 0.0;
        this.hitStunTimer = 0.0;
        this.hitStunDuration = 0.0;
        this.hitWeight = 'none';
        this.knockedDown = false;
    }

    public step(dt: number): void {
        if (this.invulnTimer > 0.0) this.invulnTimer = Math.max(0.0, this.invulnTimer - dt);
        if (this.lastHitFlash > 0.0) this.lastHitFlash = Math.max(0.0, this.lastHitFlash - dt);
        if (this.hitStunTimer > 0.0) {
            this.hitStunTimer = Math.max(0.0, this.hitStunTimer - dt);
            if (this.hitStunTimer <= 0.0) {
                this.hitWeight = 'none';
            }
        }
        if (this.regenTimer > 0.0) {
            this.regenTimer = Math.max(0.0, this.regenTimer - dt);
        } else if (this.composure < this.maxComposure) {
            this.composure = Math.min(this.maxComposure, this.composure + this.regenPerSecond * dt);
        }
    }

    public applyHit(
        amount: number,
        knockX: number,
        knockZ: number,
        movement: PlayerMovement | null,
        isDodging: boolean,
        weight: HitWeight = 'light',
    ): boolean {
        if (this.invulnTimer > 0.0 || isDodging) return false;
        this.composure = Math.max(0.0, this.composure - amount);
        const stunSec: number = weight === 'heavy' ? 1.15 : (weight === 'medium' ? 0.62 : 0.36);
        const knockY: number = weight === 'heavy' ? 6.2 : (weight === 'medium' ? 4.6 : 3.2);
        this.hitStunDuration = stunSec;
        this.hitStunTimer = stunSec;
        this.hitWeight = weight;
        // Heavy knockdowns grant slightly longer getup i-frames so multi-dino packs can't stunlock you on the ground
        this.invulnTimer = Math.max(this.invulnSeconds, weight === 'heavy' ? 1.30 : (weight === 'medium' ? 0.95 : this.invulnSeconds));
        this.regenTimer = this.regenDelay;
        this.lastHitFlash = 0.42;
        if (movement !== null) {
            movement.applyKnockback(knockX, knockY, knockZ);
            // Face the incoming blow so knockdown/flinch pitch bends away from impact!
            const kLen: number = Math.sqrt(knockX * knockX + knockZ * knockZ);
            if (kLen > 0.25) {
                movement.facingYaw = Math.atan2(-knockX / kLen, -knockZ / kLen);
            }
        }
        if (this.composure <= 0.0) {
            this.knockedDown = true;
        }
        return true;
    }
}
