import { Component } from '@engine/component/component';
import { property, serializable } from '@engine/metadata/fields';
import { DinoHerdAI } from '../dino_herd_ai';
import { DinoVitals } from './dino_vitals';

/**
 * Hitbox/hurtbox bridge on every dinosaur prefab.
 * Connects PlayerMelee swings, Tangle Bolas, and Spring Net Traps cleanly to DinoVitals & DinoHerdAI.
 */
@serializable()
export class DinoHurtbox extends Component {
    @property({ group: 'Bounds', min: 0.4, max: 3.5, step: 0.1, tooltip: 'Horizontal wrangling hit radius (m).' })
    public hitRadius: number = 1.25;

    @property({ group: 'Lock-On', min: 8.0, max: 45.0, step: 1.0, tooltip: 'Max distance to acquire target lock-on (scaled by dino size: ~15m Raptor, ~23m Trike, ~34m Rex).' })
    public lockAcquireRange: number = 16.0;

    @property({ group: 'Lock-On', min: 10.0, max: 55.0, step: 1.0, tooltip: 'Distance at which active lock-on automatically releases.' })
    public lockBreakRange: number = 21.0;

    @property({ group: 'Lock-On', min: 0.0, max: 6.0, step: 0.25, tooltip: 'Extra camera pullback distance while locked onto this dinosaur (gives larger dinos room in viewport!).' })
    public lockCameraPullback: number = 0.0;

    @property({ group: 'Links', tooltip: 'Sibling DinoVitals component (auto-resolved if left empty).' })
    public vitals: DinoVitals | null = null;

    @property({ group: 'Links', tooltip: 'Sibling DinoHerdAI component (auto-resolved if left empty).' })
    public ai: DinoHerdAI | null = null;

    public resolveLinks(): void {
        const node = this.node;
        if (node === null) return;
        if (this.vitals === null) this.vitals = node.getComponent(DinoVitals);
        if (this.ai === null) this.ai = node.getComponent(DinoHerdAI);
    }

    public displayName(): string {
        this.resolveLinks();
        return this.vitals?.displayName ?? this.node?.name ?? 'Dinosaur';
    }

    public cargoMassKg(): number {
        this.resolveLinks();
        return this.vitals?.cargoMassKg ?? 300.0;
    }

    public creditReward(): number {
        this.resolveLinks();
        return this.vitals?.creditReward ?? 150;
    }

    public isFainted(): boolean {
        this.resolveLinks();
        return this.vitals !== null && this.vitals.isFainted;
    }

    public isLoadedOrUnavailable(): boolean {
        this.resolveLinks();
        if (this.vitals === null) return false;
        return this.vitals.isLoadedOnRig || this.vitals.isDelivered;
    }

    public isVulnerableCounterWindow(): boolean {
        this.resolveLinks();
        const recovering: boolean = this.ai !== null && this.ai.snapshot.behaviorState === 'recover';
        const snared: boolean = this.vitals !== null && this.vitals.snareTimer > 0.0;
        return recovering || snared;
    }

    public applyStaminaDrain(amount: number, staggerSeconds: number, sourceX: number, sourceZ: number, isHeavyOrFinisher: boolean = false): number {
        this.resolveLinks();
        if (this.vitals === null) return 0.0;
        const counterBonus: number = this.isVulnerableCounterWindow() ? 1.35 : 1.0;
        const effectiveDrain: number = amount * counterBonus;
        const justFainted: boolean = this.vitals.applyDrain(effectiveDrain, staggerSeconds, 0.0, isHeavyOrFinisher);
        this.ai?.onWrangleHit(sourceX, sourceZ, justFainted, false);
        return effectiveDrain;
    }

    public applySnare(staminaDrain: number, snareSeconds: number, sourceX: number, sourceZ: number): void {
        this.resolveLinks();
        if (this.vitals === null) return;
        const justFainted: boolean = this.vitals.applyDrain(staminaDrain, 0.35, snareSeconds, true);
        this.ai?.onWrangleHit(sourceX, sourceZ, justFainted, true);
    }
}
