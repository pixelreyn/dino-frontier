import { BehaviourComponent } from '@engine/component/behaviour_component';
import { Label2D } from '@engine/component/label_2d';
import { ProgressBar2D } from '@engine/component/progress_bar_2d';
import { VehicleController3D } from '@engine/component/vehicle_controller_3d';
import { Vector4 } from '@engine/math/Vector4';
import { property, serializable } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import { UIBuilder } from '@engine/ui/ui_builder';
import { VehicleInputAdapter } from './vehicle_input_adapter';

/**
 * Crisp M0 Driving Telemetry HUD (Speed, Gear, RPM bar, Preset, Clutch, Cargo, Surface, Drift).
 */
@serializable()
export class DrivingHud extends BehaviourComponent {
    @property({ group: 'Target' }) public vehicleNode: Node | null = null;

    private uiRoot: Node | null = null;
    private speedLabel: Label2D | null = null;
    private gearLabel: Label2D | null = null;
    private rpmBar: ProgressBar2D | null = null;
    private statusLabel: Label2D | null = null;
    private driftLabel: Label2D | null = null;

    public override start(): void {
        const owner = this.node;
        if (owner === null) return;

        const ui = new UIBuilder();
        const cardBg = new Vector4(0.09, 0.12, 0.16, 0.84);
        const cardBorder = new Vector4(0.82, 0.64, 0.28, 0.85);
        const textCream = new Vector4(0.97, 0.94, 0.86, 1.0);
        const textMuted = new Vector4(0.74, 0.82, 0.88, 1.0);
        const textCoral = new Vector4(0.98, 0.48, 0.28, 1.0);

        const speedNode = ui.label('0 km/h', { fontSize: 38, color: textCream });
        const gearNode = ui.label('GEAR 1', { fontSize: 28, color: textCoral });
        const rpmNode = ui.progress({
            width: 310,
            height: 16,
            cornerRadius: 6,
            trackColor: new Vector4(0.18, 0.22, 0.28, 1.0),
            fillColor: new Vector4(0.20, 0.86, 0.72, 1.0),
        });
        const statusNode = ui.label('Safari Tier 1 | Surface: dirt | Cargo: 0 kg', { fontSize: 16, color: textMuted });
        const driftNode = ui.label('', { fontSize: 20, color: new Vector4(1.0, 0.84, 0.24, 1.0) });

        const controlsCard = ui.panel(
            {
                anchor: 'top-left',
                inset: new Vector4(18, 18, 0, 0),
                padding: new Vector4(12, 16, 12, 16),
                gap: 4,
                direction: 'column',
                color: cardBg,
                borderColor: cardBorder,
                borderWidth: 2,
                cornerRadius: 10,
                uiLayer: 'hud',
            },
            [
                ui.label('DINO FRONTIER — M0 VEHICLE TESTBED', { fontSize: 18, color: textCream }),
                ui.label('WASD / Stick: Drive   Space: Drift   F: Boost   R: Reset', { fontSize: 14, color: textMuted }),
                ui.label('1-3: Safari Auto Tiers   4: Sport Manual+Clutch   5: Rally AWD', { fontSize: 14, color: textMuted }),
                ui.label('Q / E: Shift Down/Up   LShift: Clutch   L: Toggle 600kg Cargo', { fontSize: 14, color: textMuted }),
            ],
        );

        const telemetryCard = ui.panel(
            {
                anchor: 'bottom-right',
                inset: new Vector4(0, 0, 22, 22),
                padding: new Vector4(14, 18, 14, 18),
                gap: 6,
                direction: 'column',
                color: cardBg,
                borderColor: cardBorder,
                borderWidth: 2,
                cornerRadius: 12,
                uiLayer: 'hud',
            },
            [
                ui.row({ gap: 20, align: 'center', justify: 'space-between' }, [speedNode, gearNode]),
                rpmNode,
                statusNode,
                driftNode,
            ],
        );

        const screen = ui.screen({ name: 'DrivingHudScreen', uiLayer: 'hud' }, [controlsCard, telemetryCard]);
        owner.addChild(screen);

        this.uiRoot = screen;
        this.speedLabel = speedNode.getComponent(Label2D);
        this.gearLabel = gearNode.getComponent(Label2D);
        this.rpmBar = rpmNode.getComponent(ProgressBar2D);
        this.statusLabel = statusNode.getComponent(Label2D);
        this.driftLabel = driftNode.getComponent(Label2D);
    }

    public override update(_dt: number): void {
        const vNode = this.vehicleNode;
        if (vNode === null || vNode.destroyed) return;
        const veh = vNode.getComponent(VehicleController3D);
        if (veh === null) return;
        const adapter = vNode.getComponent(VehicleInputAdapter);

        const kph: number = Math.round(veh.speedKph);
        if (this.speedLabel !== null) {
            this.speedLabel.text = `${kph} km/h`;
        }
        if (this.gearLabel !== null) {
            const txTag: string = veh.config.transmission.mode === 'manual' ? 'M' : 'A';
            this.gearLabel.text = `${txTag}  ${veh.gearLabel}`;
        }
        if (this.rpmBar !== null) {
            const redline: number = veh.config.engine.redlineRpm > 1000.0 ? veh.config.engine.redlineRpm : 6600.0;
            const frac: number = veh.rpm / redline;
            this.rpmBar.progress = frac < 0.0 ? 0.0 : (frac > 1.0 ? 1.0 : frac);
        }
        if (this.statusLabel !== null) {
            let surf: string = 'air';
            const ws = veh.wheelStates;
            for (let i: number = 0; i < ws.length; i++) {
                if (ws[i]!.grounded) {
                    surf = ws[i]!.surfaceTag;
                    break;
                }
            }
            const label: string = adapter !== null ? adapter.activePresetLabel : veh.preset;
            const clutchPct: number = Math.round(veh.clutchEngagement * 100.0);
            const cargoKg: number = Math.round(veh.cargoMass);
            let rearSagPct: number = 0;
            if (ws.length >= 4) {
                rearSagPct = Math.round(((ws[2]!.compression + ws[3]!.compression) * 0.5) * 100.0);
            }
            const tread: string = veh.config.wheels.length > 0 ? veh.config.wheels[0]!.tread : 'all-terrain';
            this.statusLabel.text = `${label} | ${surf.toUpperCase()} (${tread}) | Clutch ${clutchPct}% | Cargo ${cargoKg}kg | RearSag ${rearSagPct}%`;
        }
        if (this.driftLabel !== null) {
            let inMud: boolean = false;
            const wsAll = veh.wheelStates;
            for (let i: number = 0; i < wsAll.length; i++) {
                if (wsAll[i]!.grounded && wsAll[i]!.surfaceTag === 'mud') {
                    inMud = true;
                    break;
                }
            }
            if (veh.isDrifting) {
                this.driftLabel.text = 'DRIFTING!';
            } else if (inMud && veh.cargoMass >= 300.0 && veh.speedKph < 18.0) {
                this.driftLabel.text = 'BOGGED IN MUD! (Heavy Cargo)';
            } else {
                this.driftLabel.text = '';
            }
        }
    }

    public override onDestroy(): void {
        if (this.uiRoot !== null && !this.uiRoot.destroyed) {
            this.uiRoot.destroy();
        }
        this.uiRoot = null;
    }
}
