import { Button2D } from '@engine/component/button_2d';
import { Label2D } from '@engine/component/label_2d';
import { Shape2D } from '@engine/component/shape_2d';
import { Vector4 } from '@engine/math/Vector4';
import type { Node } from '@engine/node/node';
import {
    type GraphicsAntiAliasing,
    type GraphicsAoQuality,
    type GraphicsLightingTier,
    type GraphicsRayTracing,
    type GraphicsSettingsSnapshot,
    type GraphicsShadowTier,
    GraphicsSettingsService,
} from '@engine/render/graphics_settings';
import { ApplicationService, type WindowDisplayMode } from '@engine/runtime/application_service';
import type { ServiceProvider } from '@engine/services/service_provider';
import { UIBuilder } from '@engine/ui/ui_builder';
import { GameSettingsStore } from '../settings/game_settings_store';

export interface GraphicsSettingsPanelHandle {
    readonly root: Node;
    sync(): void;
}

const DISPLAY_MODE_CYCLE: readonly WindowDisplayMode[] = ['windowed', 'borderless', 'fullscreen'];
const FPS_CAP_CYCLE: readonly number[] = [0, 60, 90, 120, 144, 240];

const SHADOW_CYCLE: readonly GraphicsShadowTier[] = ['off', 'low', 'medium', 'high', 'ultra'];
const AA_CYCLE: readonly GraphicsAntiAliasing[] = ['off', 'fxaa', 'taa'];
const LIGHTING_CYCLE: readonly GraphicsLightingTier[] = ['standard', 'high', 'cinematic'];
const AO_CYCLE: readonly GraphicsAoQuality[] = ['off', 'half', 'full'];
const RT_CYCLE: readonly GraphicsRayTracing[] = ['off', 'auto', 'software'];
const RENDER_SCALES: readonly number[] = [0.65, 0.75, 0.85, 0.90, 1.0];
const FOLIAGE_BIASES: readonly number[] = [0.55, 0.75, 0.90, 1.0, 1.15, 1.25];
const DRAW_SCALES: readonly number[] = [0.55, 0.70, 0.80, 0.90, 1.0];

function nextIndex(cur: number, len: number): number {
    return (cur + 1) % len;
}

function stepArrayValue(arr: readonly number[], current: number, delta: number): number {
    let bestIdx: number = 0;
    let bestDiff: number = 999.0;
    for (let i: number = 0; i < arr.length; i++) {
        const d: number = Math.abs(arr[i]! - current);
        if (d < bestDiff) {
            bestDiff = d;
            bestIdx = i;
        }
    }
    const nextIdx: number = Math.max(0, Math.min(arr.length - 1, bestIdx + delta));
    return arr[nextIdx]!;
}

/**
 * Reusable Frosted-Glass Graphics Settings panel wired directly to Gate Engine's
 * `GraphicsSettingsService` + `StorageService` (`settings/graphics.json`).
 * Shared identically by the Main Menu Settings modal and the in-game Pause Menu!
 */
export function buildGraphicsSettingsPanel(
    ui: UIBuilder,
    services: ServiceProvider,
    width: number,
    uiLayer: string,
): GraphicsSettingsPanelHandle {
    const subCardBg = new Vector4(0.08, 0.12, 0.17, 0.88);
    const goldBorder = new Vector4(0.90, 0.72, 0.30, 0.78);
    const tealBorder = new Vector4(0.24, 0.86, 0.74, 0.72);
    const subtleBorder = new Vector4(0.50, 0.62, 0.72, 0.42);
    const bevelHighlight = new Vector4(1.0, 1.0, 1.0, 0.14);
    const textCream = new Vector4(0.97, 0.95, 0.88, 1.0);
    const textMuted = new Vector4(0.72, 0.80, 0.88, 1.0);
    const textGold = new Vector4(0.99, 0.82, 0.30, 1.0);
    const textTeal = new Vector4(0.28, 0.90, 0.76, 1.0);

    const getGfx = (): GraphicsSettingsService | null => services.find(GraphicsSettingsService);
    const getApp = (): ApplicationService | null => services.find(ApplicationService);

    const presetBadgeNode = ui.label('PRESET: HIGH', {
        fontSize: 12,
        fontWeight: 700,
        color: textGold,
        uiLayer,
    });
    const presetBadgeLbl = presetBadgeNode.getComponent(Label2D);

    const presetKeys: readonly ('low' | 'medium' | 'high' | 'ultra')[] = ['low', 'medium', 'high', 'ultra'];
    const presetLabels: readonly string[] = ['LOW', 'MEDIUM', 'HIGH', 'ULTRA'];
    const presetBtns: (Button2D | null)[] = [];
    const presetShapes: (Shape2D | null)[] = [];
    const presetNodes: Node[] = [];
    const presetBtnW: number = Math.floor((width - 28 - 24) / 4);

    let syncFn: () => void = (): void => {};

    for (let i: number = 0; i < presetKeys.length; i++) {
        const pKey = presetKeys[i]!;
        const pNode = ui.button(presetLabels[i]!, {
            width: presetBtnW,
            height: 36,
            fontSize: 13,
            fontWeight: 700,
            color: new Vector4(0.10, 0.16, 0.22, 0.94),
            hoverColor: new Vector4(0.16, 0.28, 0.34, 0.98),
            borderColor: subtleBorder,
            hoverBorderColor: textGold,
            borderWidth: 1.5,
            cornerRadius: 7,
            hoverScale: 1.03,
            transitionDuration: 0.08,
            uiLayer,
            onClick: (): void => {
                const gfx = getGfx();
                if (gfx === null) return;
                gfx.applyPreset(pKey);
                GameSettingsStore.saveGraphics(services);
                syncFn();
            },
        });
        presetNodes.push(pNode);
        presetBtns.push(pNode.getComponent(Button2D));
        presetShapes.push(pNode.getComponent(Shape2D));
    }

    const presetCard = ui.panel(
        {
            width,
            padding: new Vector4(10, 14, 10, 14),
            gap: 8,
            direction: 'column',
            color: subCardBg,
            borderColor: goldBorder,
            borderWidth: 1,
            cornerRadius: 8,
            highlightColor: bevelHighlight,
            uiLayer,
        },
        [
            ui.row({ justify: 'space-between', align: 'center', width: width - 28, uiLayer }, [
                ui.label('GRAPHICS QUALITY PRESET', { fontSize: 13, fontWeight: 700, color: textCream, uiLayer }),
                presetBadgeNode,
            ]),
            ui.row({ gap: 8, justify: 'space-between', uiLayer }, presetNodes),
        ],
    );

    const mkCycleRow = (
        title: string,
        desc: string,
        onCycle: () => void,
    ): { row: Node; valueLabel: Label2D | null } => {
        const titleCol = ui.panel(
            { padding: 0, borderWidth: 0, gap: 2, direction: 'column', flexGrow: 1, color: new Vector4(0, 0, 0, 0), uiLayer },
            [
                ui.label(title, { fontSize: 13, fontWeight: 700, color: textCream, uiLayer }),
                ui.label(desc, { fontSize: 11, color: textMuted, uiLayer }),
            ],
        );
        const btn = ui.button('---', {
            width: 146,
            height: 30,
            fontSize: 12,
            fontWeight: 700,
            color: new Vector4(0.11, 0.21, 0.28, 0.96),
            hoverColor: new Vector4(0.17, 0.33, 0.42, 1.0),
            borderColor: tealBorder,
            hoverBorderColor: textGold,
            borderWidth: 1,
            cornerRadius: 6,
            hoverScale: 1.03,
            transitionDuration: 0.08,
            uiLayer,
            onClick: (): void => {
                onCycle();
                GameSettingsStore.saveGraphics(services);
                syncFn();
            },
        });
        const card = ui.panel(
            {
                width,
                height: 52,
                padding: new Vector4(8, 14, 8, 14),
                gap: 12,
                direction: 'row',
                align: 'center',
                color: subCardBg,
                borderColor: subtleBorder,
                borderWidth: 1,
                cornerRadius: 8,
                highlightColor: bevelHighlight,
                uiLayer,
            },
            [titleCol, btn],
        );
        const lbl = btn.children.length > 0 ? btn.children[0]!.getComponent(Label2D) : null;
        return { row: card, valueLabel: lbl };
    };

    const mkStepperRow = (
        title: string,
        desc: string,
        onDec: () => void,
        onInc: () => void,
    ): { row: Node; valueLabel: Label2D | null } => {
        const titleCol = ui.panel(
            { padding: 0, borderWidth: 0, gap: 2, direction: 'column', flexGrow: 1, color: new Vector4(0, 0, 0, 0), uiLayer },
            [
                ui.label(title, { fontSize: 13, fontWeight: 700, color: textCream, uiLayer }),
                ui.label(desc, { fontSize: 11, color: textMuted, uiLayer }),
            ],
        );
        const valNode = ui.label('100%', {
            fontSize: 13,
            fontWeight: 700,
            color: textGold,
            alignment: 'center',
            uiLayer,
        });
        const decBtn = ui.button('-', {
            width: 32,
            height: 28,
            fontSize: 15,
            fontWeight: 700,
            color: new Vector4(0.12, 0.18, 0.24, 0.96),
            hoverColor: new Vector4(0.20, 0.30, 0.38, 1.0),
            borderColor: subtleBorder,
            hoverBorderColor: textGold,
            borderWidth: 1,
            cornerRadius: 6,
            uiLayer,
            onClick: (): void => {
                onDec();
                GameSettingsStore.saveGraphics(services);
                syncFn();
            },
        });
        const incBtn = ui.button('+', {
            width: 32,
            height: 28,
            fontSize: 15,
            fontWeight: 700,
            color: new Vector4(0.12, 0.18, 0.24, 0.96),
            hoverColor: new Vector4(0.20, 0.30, 0.38, 1.0),
            borderColor: subtleBorder,
            hoverBorderColor: textGold,
            borderWidth: 1,
            cornerRadius: 6,
            uiLayer,
            onClick: (): void => {
                onInc();
                GameSettingsStore.saveGraphics(services);
                syncFn();
            },
        });
        const valBox = ui.panel(
            { width: 66, height: 28, padding: 0, borderWidth: 0, justify: 'center', align: 'center', color: new Vector4(0, 0, 0, 0), uiLayer },
            [valNode],
        );
        const card = ui.panel(
            {
                width,
                height: 52,
                padding: new Vector4(8, 14, 8, 14),
                gap: 10,
                direction: 'row',
                align: 'center',
                color: subCardBg,
                borderColor: subtleBorder,
                borderWidth: 1,
                cornerRadius: 8,
                highlightColor: bevelHighlight,
                uiLayer,
            },
            [titleCol, ui.row({ gap: 6, align: 'center', uiLayer }, [decBtn, valBox, incBtn])],
        );
        return { row: card, valueLabel: valNode.getComponent(Label2D) };
    };

    const renderScaleRow = mkStepperRow(
        'Render Resolution Scale',
        'Internal 3D render resolution multiplier (lower boosts GPU FPS)',
        (): void => {
            const gfx = getGfx();
            if (gfx !== null) gfx.update({ renderScale: stepArrayValue(RENDER_SCALES, gfx.renderScale, -1) });
        },
        (): void => {
            const gfx = getGfx();
            if (gfx !== null) gfx.update({ renderScale: stepArrayValue(RENDER_SCALES, gfx.renderScale, 1) });
        },
    );

    const shadowRow = mkCycleRow('Shadow Quality', 'Cascade resolution, softness & shadow distance', (): void => {
        const gfx = getGfx();
        if (gfx === null) return;
        const idx = Math.max(0, SHADOW_CYCLE.indexOf(gfx.shadowQuality));
        gfx.update({ shadowQuality: SHADOW_CYCLE[nextIndex(idx, SHADOW_CYCLE.length)]! });
    });

    const aaRow = mkCycleRow('Anti-Aliasing', 'TAA (crisp motion reprojection)  •  FXAA  •  Off', (): void => {
        const gfx = getGfx();
        if (gfx === null) return;
        const idx = Math.max(0, AA_CYCLE.indexOf(gfx.antiAliasing));
        gfx.update({ antiAliasing: AA_CYCLE[nextIndex(idx, AA_CYCLE.length)]! });
    });

    const lightingRow = mkCycleRow('Lighting & Atmosphere', 'Standard, High, or Cinematic HDR + volumetric sky', (): void => {
        const gfx = getGfx();
        if (gfx === null) return;
        const idx = Math.max(0, LIGHTING_CYCLE.indexOf(gfx.lightingQuality));
        gfx.update({ lightingQuality: LIGHTING_CYCLE[nextIndex(idx, LIGHTING_CYCLE.length)]! });
    });

    const aoRow = mkCycleRow('Ambient Occlusion (AO)', 'Contact shading depth under foliage & rocks', (): void => {
        const gfx = getGfx();
        if (gfx === null) return;
        const idx = Math.max(0, AO_CYCLE.indexOf(gfx.aoQuality));
        gfx.update({ aoQuality: AO_CYCLE[nextIndex(idx, AO_CYCLE.length)]! });
    });

    const foliageLodRow = mkStepperRow(
        'Foliage LOD Bias',
        'Scales tree & forest billboard/LOD switch distances live',
        (): void => {
            const gfx = getGfx();
            if (gfx !== null) gfx.update({ foliageLodBias: stepArrayValue(FOLIAGE_BIASES, gfx.foliageLodBias, -1) });
        },
        (): void => {
            const gfx = getGfx();
            if (gfx !== null) gfx.update({ foliageLodBias: stepArrayValue(FOLIAGE_BIASES, gfx.foliageLodBias, 1) });
        },
    );

    const drawDistRow = mkStepperRow(
        'Draw Distance Scale',
        'Scales world flora & prop culling distance across scenes',
        (): void => {
            const gfx = getGfx();
            if (gfx !== null) gfx.update({ drawDistanceScale: stepArrayValue(DRAW_SCALES, gfx.drawDistanceScale, -1) });
        },
        (): void => {
            const gfx = getGfx();
            if (gfx !== null) gfx.update({ drawDistanceScale: stepArrayValue(DRAW_SCALES, gfx.drawDistanceScale, 1) });
        },
    );

    const rtRow = mkCycleRow('Ray Tracing', 'Hardware RT reflections/shadows when supported by GPU', (): void => {
        const gfx = getGfx();
        if (gfx === null) return;
        const idx = Math.max(0, RT_CYCLE.indexOf(gfx.rayTracing));
        gfx.update({ rayTracing: RT_CYCLE[nextIndex(idx, RT_CYCLE.length)]! });
    });

    const displayModeRow = mkCycleRow('Display Mode', 'Windowed, Borderless Fullscreen, or Exclusive Fullscreen', (): void => {
        const app = getApp();
        if (app === null) return;
        const idx = Math.max(0, DISPLAY_MODE_CYCLE.indexOf(app.displayMode));
        app.setDisplayMode(DISPLAY_MODE_CYCLE[nextIndex(idx, DISPLAY_MODE_CYCLE.length)]!);
        GameSettingsStore.saveDisplay(services);
    });

    const fpsCapRow = mkCycleRow('Frame Rate Limit', 'Cap FPS or leave Uncapped (native & web)', (): void => {
        const app = getApp();
        if (app === null) return;
        const idx = Math.max(0, FPS_CAP_CYCLE.indexOf(app.targetFps));
        app.setTargetFps(FPS_CAP_CYCLE[nextIndex(idx, FPS_CAP_CYCLE.length)]!);
        GameSettingsStore.saveDisplay(services);
    });

    const vsyncRow = mkCycleRow('Vertical Sync (VSync)', 'Synchronize frame presentation with display refresh', (): void => {
        const app = getApp();
        if (app === null) return;
        app.setVsync(!app.vsync);
        GameSettingsStore.saveDisplay(services);
    });

    // Compact 2-column toggle grid for Bloom, Contact Shadows, SSR, SSGI, MSAA & Reset Defaults
    const halfBtnW: number = Math.floor((width - 10) / 2);
    const mkMiniToggle = (onClick: () => void): { node: Node; lbl: Label2D | null } => {
        const btn = ui.button('---', {
            width: halfBtnW,
            height: 36,
            fontSize: 12,
            fontWeight: 700,
            color: new Vector4(0.10, 0.16, 0.22, 0.94),
            hoverColor: new Vector4(0.16, 0.28, 0.36, 0.98),
            borderColor: subtleBorder,
            hoverBorderColor: textTeal,
            borderWidth: 1,
            cornerRadius: 7,
            uiLayer,
            onClick: (): void => {
                onClick();
                GameSettingsStore.saveGraphics(services);
                syncFn();
            },
        });
        const lbl = btn.children.length > 0 ? btn.children[0]!.getComponent(Label2D) : null;
        return { node: btn, lbl };
    };

    const bloomBtn = mkMiniToggle((): void => { const g = getGfx(); if (g !== null) g.update({ bloom: !g.bloom }); });
    const contactBtn = mkMiniToggle((): void => { const g = getGfx(); if (g !== null) g.update({ contactShadows: !g.contactShadows }); });
    const ssrBtn = mkMiniToggle((): void => { const g = getGfx(); if (g !== null) g.update({ ssr: !g.ssr }); });
    const ssgiBtn = mkMiniToggle((): void => { const g = getGfx(); if (g !== null) g.update({ ssgi: !g.ssgi }); });
    const msaaBtn = mkMiniToggle((): void => { const g = getGfx(); if (g !== null) g.update({ msaaSamples: g.msaaSamples === 4 ? 1 : 4 }); });
    const resetBtn = ui.button('Reset Graphics Defaults', {
        width: halfBtnW,
        height: 36,
        fontSize: 12,
        fontWeight: 700,
        color: new Vector4(0.24, 0.14, 0.14, 0.94),
        hoverColor: new Vector4(0.36, 0.18, 0.18, 1.0),
        borderColor: new Vector4(0.95, 0.48, 0.36, 0.72),
        hoverBorderColor: textCream,
        borderWidth: 1,
        cornerRadius: 7,
        uiLayer,
        onClick: (): void => {
            const g = getGfx();
            if (g !== null) {
                g.resetToProjectDefaults();
                GameSettingsStore.saveGraphics(services);
                syncFn();
            }
        },
    });

    const toggleGrid = ui.grid({ columns: 2, gap: 10, width, uiLayer }, [
        bloomBtn.node,
        contactBtn.node,
        ssrBtn.node,
        ssgiBtn.node,
        msaaBtn.node,
        resetBtn,
    ]);

    const applySnapshotToUi = (snap: GraphicsSettingsSnapshot, hwRt: boolean): void => {
        if (presetBadgeLbl !== null) {
            presetBadgeLbl.text = `ACTIVE: ${snap.preset.toUpperCase()}`;
        }
        for (let i: number = 0; i < presetKeys.length; i++) {
            const isSel: boolean = snap.preset === presetKeys[i];
            const btn = presetBtns[i] ?? null;
            const shp = presetShapes[i] ?? null;
            if (btn !== null) btn.selected = isSel;
            if (shp !== null) {
                if (isSel) {
                    shp.color.set(0.16, 0.34, 0.36, 0.98);
                    shp.lineColor.set(0.98, 0.80, 0.30, 0.98);
                } else {
                    shp.color.set(0.09, 0.14, 0.20, 0.90);
                    shp.lineColor.set(0.45, 0.56, 0.66, 0.48);
                }
            }
        }
        if (renderScaleRow.valueLabel !== null) renderScaleRow.valueLabel.text = `${Math.round(snap.renderScale * 100)}%`;
        if (shadowRow.valueLabel !== null) shadowRow.valueLabel.text = snap.shadowQuality.toUpperCase();
        if (aaRow.valueLabel !== null) aaRow.valueLabel.text = snap.antiAliasing.toUpperCase();
        if (lightingRow.valueLabel !== null) lightingRow.valueLabel.text = snap.lightingQuality.toUpperCase();
        if (aoRow.valueLabel !== null) aoRow.valueLabel.text = snap.aoQuality.toUpperCase();
        if (foliageLodRow.valueLabel !== null) foliageLodRow.valueLabel.text = `${snap.foliageLodBias.toFixed(2)}x`;
        if (drawDistRow.valueLabel !== null) drawDistRow.valueLabel.text = `${Math.round(snap.drawDistanceScale * 100)}%`;
        if (rtRow.valueLabel !== null) {
            const rtLabel: string = snap.rayTracing.toUpperCase();
            rtRow.valueLabel.text = hwRt ? `${rtLabel} (HW)` : rtLabel;
        }
        if (bloomBtn.lbl !== null) bloomBtn.lbl.text = `Bloom: ${snap.bloom ? 'ON' : 'OFF'}`;
        if (contactBtn.lbl !== null) contactBtn.lbl.text = `Contact Shadows: ${snap.contactShadows ? 'ON' : 'OFF'}`;
        if (ssrBtn.lbl !== null) ssrBtn.lbl.text = `Reflections (SSR): ${snap.ssr ? 'ON' : 'OFF'}`;
        if (ssgiBtn.lbl !== null) ssgiBtn.lbl.text = `Global Illum (SSGI): ${snap.ssgi ? 'ON' : 'OFF'}`;
        if (msaaBtn.lbl !== null) msaaBtn.lbl.text = `MSAA: ${snap.msaaSamples}x`;
    };

    syncFn = (): void => {
        const gfx = getGfx();
        if (gfx !== null) {
            applySnapshotToUi(gfx.snapshot(), gfx.supportsHardwareRayTracing);
        }
        const app = getApp();
        if (app !== null) {
            if (displayModeRow.valueLabel !== null) displayModeRow.valueLabel.text = app.displayMode.toUpperCase();
            if (fpsCapRow.valueLabel !== null) fpsCapRow.valueLabel.text = app.targetFps <= 0 ? 'UNCAPPED' : `${app.targetFps} FPS`;
            if (vsyncRow.valueLabel !== null) vsyncRow.valueLabel.text = app.vsync ? 'ON' : 'OFF';
        }
    };

    const root = ui.panel(
        {
            width,
            padding: 0,
            borderWidth: 0,
            gap: 8,
            direction: 'column',
            color: new Vector4(0, 0, 0, 0),
            uiLayer,
        },
        [
            presetCard,
            displayModeRow.row,
            vsyncRow.row,
            fpsCapRow.row,
            renderScaleRow.row,
            shadowRow.row,
            aaRow.row,
            lightingRow.row,
            aoRow.row,
            foliageLodRow.row,
            drawDistRow.row,
            rtRow.row,
            toggleGrid,
        ],
    );

    syncFn();
    return { root, sync: syncFn };
}
