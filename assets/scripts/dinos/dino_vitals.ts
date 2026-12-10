import { Component } from '@engine/component/component';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';

/**
 * Dinosaur wrangling vitals (non-lethal Stamina, Snare/Stagger timers, Fainting & Cargo Specs).
 * Attached to every dinosaur prefab (`velociraptor.node`, `triceratops.node`, `gallimimus.node`).
 */
@serializable()
export class DinoVitals extends Component {
    @property({ group: 'Identity', tooltip: 'Human-readable species display name for HUD & Sanctuary roster.' })
    public displayName: string = 'Velociraptor';

    @property({ group: 'Stamina', min: 30, max: 400, step: 10, tooltip: 'Total wrangling stamina before dinosaur faints.' })
    public maxStamina: number = 180.0;

    @property({ group: 'Stamina', min: 0, max: 20, step: 0.5, tooltip: 'Passive stamina recovery per second when undisturbed.' })
    public staminaRegenPerSec: number = 4.5;

    @property({ group: 'Stamina', min: 1.0, max: 15.0, step: 0.5, tooltip: 'Seconds after last wrangle hit before stamina regenerates.' })
    public regenDelay: number = 8.0;

    @property({ group: 'Capture', min: 10, max: 90, step: 5, tooltip: 'How long a fainted dino naps on the ground before waking up (s).' })
    public groundFaintDuration: number = 28.0;

    @property({ group: 'Combat', tooltip: 'If true, only Heavy Slam, Combo Finisher, Bolas, or Net Trap can interrupt/stagger this dino.' })
    public heavyPoise: boolean = false;

    @property({ group: 'Capture', min: 100, max: 1200, step: 20, tooltip: 'Weight added to Safari Rig flatbed when loaded (kg).' })
    public cargoMassKg: number = 280.0;

    @property({ group: 'Capture', min: 50, max: 1000, step: 25, tooltip: 'Sanctuary delivery reward (Credits).' })
    public creditReward: number = 180;

    @skipSerialize() public stamina: number = 95.0;
    @skipSerialize() public regenTimer: number = 0.0;
    @skipSerialize() public snareTimer: number = 0.0;
    @skipSerialize() public staggerTimer: number = 0.0;
    @skipSerialize() public faintTimer: number = 0.0;
    @skipSerialize() public isFainted: boolean = false;
    @skipSerialize() public isLoadedOnRig: boolean = false;
    @skipSerialize() public isDelivered: boolean = false;
    @skipSerialize() public initialized: boolean = false;

    public ensureInit(): void {
        if (this.initialized) return;
        this.initialized = true;
        this.stamina = this.maxStamina;
    }

    public step(dt: number): boolean {
        this.ensureInit();
        if (this.isDelivered || this.isLoadedOnRig) return false;

        if (this.staggerTimer > 0.0) this.staggerTimer = Math.max(0.0, this.staggerTimer - dt);
        if (this.snareTimer > 0.0) this.snareTimer = Math.max(0.0, this.snareTimer - dt);

        if (this.isFainted) {
            this.faintTimer -= dt;
            if (this.faintTimer <= 0.0) {
                // Woke up on the ground! Regains 45% stamina and bolts
                this.isFainted = false;
                this.stamina = this.maxStamina * 0.45;
                this.regenTimer = this.regenDelay;
                return true;
            }
            return false;
        }

        if (this.regenTimer > 0.0) {
            this.regenTimer = Math.max(0.0, this.regenTimer - dt);
        } else if (this.stamina < this.maxStamina) {
            this.stamina = Math.min(this.maxStamina, this.stamina + this.staminaRegenPerSec * dt);
        }
        return false;
    }

    public get groundWakeProgress(): number {
        if (!this.isFainted || this.groundFaintDuration <= 0.1) return 0.0;
        const p: number = 1.0 - this.faintTimer / this.groundFaintDuration;
        return p < 0.0 ? 0.0 : (p > 1.0 ? 1.0 : p);
    }

    public applyDrain(amount: number, staggerSeconds: number, snareSeconds: number, isHeavyOrFinisher: boolean = false): boolean {
        this.ensureInit();
        if (this.isDelivered || this.isLoadedOnRig || this.isFainted) return false;

        this.stamina = Math.max(0.0, this.stamina - amount);
        this.regenTimer = this.regenDelay;
        // Heavy-poise dinos (like Triceratops) shrug off light-combo staggers; only finishers, heavy slams, or snares stagger them!
        const allowStagger: boolean = !this.heavyPoise || isHeavyOrFinisher || snareSeconds > 0.0;
        if (allowStagger && staggerSeconds > this.staggerTimer) this.staggerTimer = staggerSeconds;
        if (snareSeconds > this.snareTimer) this.snareTimer = snareSeconds;

        if (this.stamina <= 0.0) {
            this.isFainted = true;
            this.faintTimer = this.groundFaintDuration;
            this.snareTimer = 0.0;
            this.staggerTimer = 0.0;
            return true;
        }
        return false;
    }

    public markLoaded(): void {
        this.isLoadedOnRig = true;
        this.isFainted = true;
    }

    public wakeAndEscapeFromRig(): void {
        this.isLoadedOnRig = false;
        this.isFainted = false;
        this.stamina = this.maxStamina * 0.55;
        this.regenTimer = this.regenDelay;
    }

    public markDelivered(): void {
        this.isLoadedOnRig = false;
        this.isDelivered = true;
    }
}
