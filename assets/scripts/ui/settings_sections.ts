import { Label2D } from '@engine/component/label_2d';
import { Vector4 } from '@engine/math/Vector4';
import type { Node } from '@engine/node/node';
import type { ServiceProvider } from '@engine/services/service_provider';
import { UIBuilder } from '@engine/ui/ui_builder';
import { GameSettingsStore } from '../settings/game_settings_store';

export interface SoundSettingsPanelHandle {
    readonly root: Node;
    sync(): void;
}

/**
 * Reusable Frosted-Glass Sound Settings panel persisted via `GameSettingsStore`
 * (`settings/gameplay.json`) — shared by both Main Menu and Pause Menu.
 */
export function buildSoundSettingsPanel(
    ui: UIBuilder,
    services: ServiceProvider,
    width: number,
    uiLayer: string,
): SoundSettingsPanelHandle {
    const subCardBg = new Vector4(0.08, 0.12, 0.17, 0.88);
    const tealBorder = new Vector4(0.24, 0.86, 0.74, 0.72);
    const subtleBorder = new Vector4(0.50, 0.62, 0.72, 0.42);
    const bevelHighlight = new Vector4(1.0, 1.0, 1.0, 0.14);
    const textCream = new Vector4(0.97, 0.95, 0.88, 1.0);
    const textMuted = new Vector4(0.72, 0.80, 0.88, 1.0);
    const textGold = new Vector4(0.99, 0.82, 0.30, 1.0);

    let syncFn: () => void = (): void => {};

    const mkVolRow = (
        title: string,
        desc: string,
        onDec: () => void,
        onInc: () => void,
    ): { row: Node; lbl: Label2D | null } => {
        const titleCol = ui.panel(
            { padding: 0, borderWidth: 0, gap: 2, direction: 'column', flexGrow: 1, color: new Vector4(0, 0, 0, 0), uiLayer },
            [
                ui.label(title, { fontSize: 13, fontWeight: 700, color: textCream, uiLayer }),
                ui.label(desc, { fontSize: 11, color: textMuted, uiLayer }),
            ],
        );
        const valNode = ui.label('100%', { fontSize: 13, fontWeight: 700, color: textGold, alignment: 'center', uiLayer });
        const dec = ui.button('-', {
            width: 32, height: 28, fontSize: 15, fontWeight: 700,
            color: new Vector4(0.12, 0.18, 0.24, 0.96), hoverColor: new Vector4(0.20, 0.30, 0.38, 1.0),
            borderColor: subtleBorder, hoverBorderColor: textGold, borderWidth: 1, cornerRadius: 6, uiLayer,
            onClick: (): void => { onDec(); GameSettingsStore.saveGameplay(services); syncFn(); },
        });
        const inc = ui.button('+', {
            width: 32, height: 28, fontSize: 15, fontWeight: 700,
            color: new Vector4(0.12, 0.18, 0.24, 0.96), hoverColor: new Vector4(0.20, 0.30, 0.38, 1.0),
            borderColor: subtleBorder, hoverBorderColor: textGold, borderWidth: 1, cornerRadius: 6, uiLayer,
            onClick: (): void => { onInc(); GameSettingsStore.saveGameplay(services); syncFn(); },
        });
        const valBox = ui.panel(
            { width: 66, height: 28, padding: 0, borderWidth: 0, justify: 'center', align: 'center', color: new Vector4(0, 0, 0, 0), uiLayer },
            [valNode],
        );
        const card = ui.panel(
            {
                width, height: 54, padding: new Vector4(8, 14, 8, 14), gap: 10, direction: 'row', align: 'center',
                color: subCardBg, borderColor: subtleBorder, borderWidth: 1, cornerRadius: 8, highlightColor: bevelHighlight, uiLayer,
            },
            [titleCol, ui.row({ gap: 6, align: 'center', uiLayer }, [dec, valBox, inc])],
        );
        return { row: card, lbl: valNode.getComponent(Label2D) };
    };

    const masterRow = mkVolRow(
        'Master Volume',
        'Overall game audio output level',
        (): void => { GameSettingsStore.gameplay.masterVolume = Math.max(0, GameSettingsStore.gameplay.masterVolume - 5); },
        (): void => { GameSettingsStore.gameplay.masterVolume = Math.min(100, GameSettingsStore.gameplay.masterVolume + 5); },
    );
    const musicRow = mkVolRow(
        'Music Volume',
        'Sanctuary & wilderness expedition soundtrack',
        (): void => { GameSettingsStore.gameplay.musicVolume = Math.max(0, GameSettingsStore.gameplay.musicVolume - 5); },
        (): void => { GameSettingsStore.gameplay.musicVolume = Math.min(100, GameSettingsStore.gameplay.musicVolume + 5); },
    );
    const sfxRow = mkVolRow(
        'SFX & Dinosaur Calls',
        'Wrangling gadgets, footsteps, engine & creature vocalizations',
        (): void => { GameSettingsStore.gameplay.sfxVolume = Math.max(0, GameSettingsStore.gameplay.sfxVolume - 5); },
        (): void => { GameSettingsStore.gameplay.sfxVolume = Math.min(100, GameSettingsStore.gameplay.sfxVolume + 5); },
    );
    const ambientRow = mkVolRow(
        'Ambient Nature',
        'Redwood wind, river rapids, waterfalls & birdsong',
        (): void => { GameSettingsStore.gameplay.ambientVolume = Math.max(0, GameSettingsStore.gameplay.ambientVolume - 5); },
        (): void => { GameSettingsStore.gameplay.ambientVolume = Math.min(100, GameSettingsStore.gameplay.ambientVolume + 5); },
    );

    const muteBtn = ui.button('AUDIO: ACTIVE', {
        width: 152, height: 32, fontSize: 12, fontWeight: 700,
        color: new Vector4(0.11, 0.21, 0.28, 0.96), hoverColor: new Vector4(0.17, 0.33, 0.42, 1.0),
        borderColor: tealBorder, hoverBorderColor: textGold, borderWidth: 1, cornerRadius: 6, uiLayer,
        onClick: (): void => {
            GameSettingsStore.gameplay.muted = !GameSettingsStore.gameplay.muted;
            GameSettingsStore.saveGameplay(services);
            syncFn();
        },
    });
    const muteLbl = muteBtn.children.length > 0 ? muteBtn.children[0]!.getComponent(Label2D) : null;
    const muteRow = ui.panel(
        {
            width, height: 54, padding: new Vector4(8, 14, 8, 14), gap: 12, direction: 'row', align: 'center',
            color: subCardBg, borderColor: subtleBorder, borderWidth: 1, cornerRadius: 8, highlightColor: bevelHighlight, uiLayer,
        },
        [
            ui.panel(
                { padding: 0, borderWidth: 0, gap: 2, direction: 'column', flexGrow: 1, color: new Vector4(0, 0, 0, 0), uiLayer },
                [
                    ui.label('Mute All Audio', { fontSize: 13, fontWeight: 700, color: textCream, uiLayer }),
                    ui.label('Silence all audio channels immediately', { fontSize: 11, color: textMuted, uiLayer }),
                ],
            ),
            muteBtn,
        ],
    );

    syncFn = (): void => {
        const gp = GameSettingsStore.gameplay;
        if (masterRow.lbl !== null) masterRow.lbl.text = `${gp.masterVolume}%`;
        if (musicRow.lbl !== null) musicRow.lbl.text = `${gp.musicVolume}%`;
        if (sfxRow.lbl !== null) sfxRow.lbl.text = `${gp.sfxVolume}%`;
        if (ambientRow.lbl !== null) ambientRow.lbl.text = `${gp.ambientVolume}%`;
        if (muteLbl !== null) muteLbl.text = gp.muted ? 'MUTED' : 'ACTIVE';
    };

    const root = ui.panel(
        {
            width, padding: 0, borderWidth: 0, gap: 8, direction: 'column',
            color: new Vector4(0, 0, 0, 0), uiLayer,
        },
        [masterRow.row, musicRow.row, sfxRow.row, ambientRow.row, muteRow],
    );

    syncFn();
    return { root, sync: syncFn };
}

/**
 * Reusable 2-column tactile Keycap Controls reference grid shared by Main Menu & Pause Menu.
 */
export function buildControlsReferenceGrid(ui: UIBuilder, width: number, uiLayer: string): Node {
    const subCardBg = new Vector4(0.08, 0.12, 0.17, 0.88);
    const subtleBorder = new Vector4(0.50, 0.62, 0.72, 0.42);
    const bevelHighlight = new Vector4(1.0, 1.0, 1.0, 0.14);
    const textCream = new Vector4(0.97, 0.95, 0.88, 1.0);
    const textGold = new Vector4(0.99, 0.82, 0.30, 1.0);
    const textTeal = new Vector4(0.28, 0.90, 0.76, 1.0);

    const mkControlCard = (heading: string, accent: Vector4, pairs: readonly (readonly [string, string])[]): Node => {
        const rows: Node[] = [
            ui.label(heading, { fontSize: 12, fontWeight: 700, color: accent, uiLayer }),
        ];
        for (let i: number = 0; i < pairs.length; i++) {
            const pair = pairs[i]!;
            rows.push(ui.keycap(pair[0], pair[1], {
                fontSize: 11,
                labelFontSize: 12,
                color: new Vector4(0.12, 0.16, 0.22, 0.96),
                borderColor: subtleBorder,
                textColor: textGold,
                labelColor: textCream,
                uiLayer,
            }));
        }
        return ui.panel(
            {
                padding: new Vector4(10, 12, 10, 12),
                gap: 6,
                direction: 'column',
                color: subCardBg,
                borderColor: subtleBorder,
                borderWidth: 1,
                cornerRadius: 8,
                highlightColor: bevelHighlight,
                uiLayer,
            },
            rows,
        );
    };

    return ui.grid(
        { columns: 2, gap: 10, width, uiLayer },
        [
            mkControlCard('ON FOOT WRANGLER', textGold, [
                ['WASD', 'Move  •  [Shift] Sprint  •  [Space] Jump'],
                ['LMB / RMB', 'Stun Rod Combo  •  Heavy Slam'],
                ['Q / G / T', 'Bola Snare  •  Bait Lure  •  Shock Trap'],
                ['C / R', 'Dodge Roll  •  Lock-On Target'],
                ['E / Tab', 'Interact / Board Rig  •  Hold Stats'],
            ]),
            mkControlCard('SAFARI RIG', textTeal, [
                ['WASD', 'Drive  •  [Space] Handbrake Drift'],
                ['Shift / F', 'Turbo Boost'],
                ['H', 'Toggle Flatbed Haul Mode (Cozy / Lively)'],
                ['V', 'Switch Seat (Driver / Roof Turret)'],
                ['U / E', 'Unload Captured Dino  •  Dismount'],
            ]),
            mkControlCard('RANCH BUILD MODE  [B]', textGold, [
                ['Hold Q / R', 'Tools Rotary Wheel  •  Variants Wheel'],
                ['LMB / Scroll', 'Place Piece  •  Rotate ([F] also rotates)'],
                ['G', 'Toggle Snap Mode (45°/90° & Post) / Free'],
                ['X / Z', 'Demolish Tool  •  Undo Last Edit'],
                ['V', 'Toggle Elevated Drone Overview Cam'],
            ]),
            mkControlCard('FIELD PHOTOGRAPHY & MENUS', textTeal, [
                ['P', 'Enter / Exit First-Person Photo Mode'],
                ['LMB / Space', 'Snap Photo (Auto-Saves & Frames!)'],
                ['Scroll / Q E', 'Telephoto Optical Zoom'],
                ['J', 'Open Field Bestiary & Photo Album'],
                ['Esc', 'Close Mode or Open Pause Menu'],
            ]),
        ],
    );
}
