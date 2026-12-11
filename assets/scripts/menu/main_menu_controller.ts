import { BehaviourComponent } from '@engine/component/behaviour_component';
import { Button2D } from '@engine/component/button_2d';
import { Label2D } from '@engine/component/label_2d';
import { Shape2D } from '@engine/component/shape_2d';
import { InputSystem } from '@engine/input/input_system';
import { Quaternion } from '@engine/math/Quaternion';
import { Vector2 } from '@engine/math/Vector2';
import { Vector3 } from '@engine/math/Vector3';
import { Vector4 } from '@engine/math/Vector4';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import { NetworkService } from '@engine/network/network_transport';
import { ApplicationService } from '@engine/runtime/application_service';
import type { ServiceProvider } from '@engine/services/service_provider';
import { StorageService } from '@engine/storage/storage_service';
import { UIBuilder } from '@engine/ui/ui_builder';
import type { AudioVoice } from '@engine/audio/audio_voice';
import { GameAudioManager } from '../audio/game_audio_manager';
import { GameFlowController } from '../managers/game_flow_controller';
import { SCENE_RANCH } from '../managers/scene_paths';
import { COOP_DEFAULT_PORT } from '../net/coop_protocol';
import { CoopSessionState } from '../net/coop_session_state';
import { createDefaultRanchSave, loadRanchSaveFromStorage, saveRanchToStorage } from '../ranch/ranch_save_service';
import { GameSettingsStore } from '../settings/game_settings_store';
import { buildGraphicsSettingsPanel, type GraphicsSettingsPanelHandle } from '../ui/graphics_settings_panel';
import {
    buildInteractiveKeybindsPanel,
    buildSoundSettingsPanel,
    type KeybindsPanelHandle,
    type SoundSettingsPanelHandle,
} from '../ui/settings_sections';
import { WorldVfxManager } from '../vfx/world_vfx_manager';

/**
 * Dino Frontier — Main Menu & Live 3D Vista Camera Controller (`assets/scenes/main.node`).
 *
 * - Gently orbits the golden-hour 3D Frontier Overlook diorama behind the left-aligned
 *   frosted-glass command column so live Graphics Settings presets preview in real time!
 * - Launches Ranch Valley (`ranch.node`), Expedition 1 (`sunlit_meadow.node`), LAN Co-Op,
 *   or full Graphics + Gameplay Settings through the persistent `GameFlowController`.
 */
@serializable()
export class MainMenuController extends BehaviourComponent {
    @property({ group: 'References', tooltip: 'Persistent GameFlowController sibling.' })
    public flowController: GameFlowController | null = null;

    @property({ group: 'Camera', tooltip: 'MainMenuCamera node smoothly orbiting the 3D vista.' })
    public vistaCameraNode: Node | null = null;

    @skipSerialize() private orbitTime: number = 0.0;
    @skipSerialize() private saveSummaryLabel: Label2D | null = null;
    @skipSerialize() private playBtnLabel: Label2D | null = null;
    @skipSerialize() private statusLabel: Label2D | null = null;
    @skipSerialize() private resetBtnLabel: Label2D | null = null;
    @skipSerialize() private resetConfirmTimer: number = 0.0;

    @skipSerialize() private settingsModalNode: Node | null = null;
    @skipSerialize() private coopModalNode: Node | null = null;
    @skipSerialize() private gfxPanel: GraphicsSettingsPanelHandle | null = null;
    @skipSerialize() private soundPanel: SoundSettingsPanelHandle | null = null;
    @skipSerialize() private keybindsPanel: KeybindsPanelHandle | null = null;

    @skipSerialize() private settingsTabKey: string = 'graphics';
    @skipSerialize() private readonly settingsTabKeys: string[] = ['graphics', 'sound', 'controls'];
    @skipSerialize() private readonly settingsTabButtons: (Button2D | null)[] = [];
    @skipSerialize() private readonly settingsTabShapes: (Shape2D | null)[] = [];
    @skipSerialize() private settingsGraphicsPane: Node | null = null;
    @skipSerialize() private settingsSoundPane: Node | null = null;
    @skipSerialize() private settingsControlsPane: Node | null = null;

    @skipSerialize() private sensValLabel: Label2D | null = null;
    @skipSerialize() private invertBtnLabel: Label2D | null = null;
    @skipSerialize() private wheelValLabel: Label2D | null = null;
    @skipSerialize() private haulBtnLabel: Label2D | null = null;

    @skipSerialize() private readonly camPos: Vector3 = new Vector3();
    @skipSerialize() private readonly camRot: Quaternion = new Quaternion();
    @skipSerialize() private readonly campfirePos: Vector3 = new Vector3(-7.8, 0.90, -2.5);
    @skipSerialize() private campfireSmokeTimer: number = 0.0;
    @skipSerialize() private campfireVoice: AudioVoice | null = null;

    public override start(): void {
        const owner = this.node;
        const scene = owner?.scene ?? null;
        if (owner === null || scene === null) return;

        if (this.flowController === null) {
            this.flowController = owner.getComponent(GameFlowController) ?? GameFlowController.instance;
        }
        if (this.flowController !== null) {
            this.flowController.onReturnToMenuCallback = (): void => {
                this.closeAllModals();
                this.refreshSaveSummary();
                this.gfxPanel?.sync();
                this.soundPanel?.sync();
                this.keybindsPanel?.sync();
                this.syncGameplayLabels();
            };
        }

        const input = scene.services.find(InputSystem);
        if (input !== null && input.isPointerLockedState()) {
            input.unlockPointer();
        }

        void GameSettingsStore.hydrateAll(scene.services).then(() => {
            this.gfxPanel?.sync();
            this.soundPanel?.sync();
            this.keybindsPanel?.sync();
            this.syncGameplayLabels();
            GameAudioManager.ensureWorldSoundscape(scene.services, 'calm');
            if (this.campfireVoice === null || this.campfireVoice.isStopped) {
                this.campfireVoice = GameAudioManager.playCampfire3D(scene.services, this.campfirePos);
            }
        });

        WorldVfxManager.ensureInScene(scene);
        // Locate exact MenuCampfire world position so smoke & embers rise dead-center from the hearth!
        for (let i: number = 0; i < scene.roots.length; i++) {
            const cf = this.findNodeByName(scene.roots[i]!, 'MenuCampfire');
            if (cf !== null) {
                this.campfirePos.set(cf.position.x, cf.position.y + 0.62, cf.position.z);
                break;
            }
        }
        this.buildMenuUi(owner, scene.services);
        this.refreshSaveSummary();
    }

    private findNodeByName(root: Node, target: string): Node | null {
        if (root.name === target) return root;
        for (let i: number = 0; i < root.children.length; i++) {
            const found = this.findNodeByName(root.children[i]!, target);
            if (found !== null) return found;
        }
        return null;
    }

    public override onDestroy(): void {
        if (this.campfireVoice !== null && !this.campfireVoice.isStopped) {
            this.campfireVoice.stop(0.2);
            this.campfireVoice = null;
        }
    }

    public override update(dt: number): void {
        const safeDt: number = Number.isFinite(dt) && dt > 0.0 ? Math.min(dt, 0.1) : 1.0 / 60.0;
        this.orbitTime += safeDt;

        // Keep soundscape & campfire crackle alive once browser/host audio unlocks on first interaction
        const scene = this.node?.scene ?? null;
        if (scene !== null) {
            GameAudioManager.ensureWorldSoundscape(scene.services, 'calm', safeDt);
            if (this.campfireVoice === null || this.campfireVoice.isStopped) {
                this.campfireVoice = GameAudioManager.playCampfire3D(scene.services, this.campfirePos);
            }
        }

        // Rich wood-smoke & warm embers rising dead-center from the diorama campfire
        this.campfireSmokeTimer += safeDt;
        if (this.campfireSmokeTimer >= 0.24) {
            this.campfireSmokeTimer = 0.0;
            WorldVfxManager.emitCampfireSmoke(this.campfirePos, 2);
        }

        if (this.resetConfirmTimer > 0.0) {
            this.resetConfirmTimer = Math.max(0.0, this.resetConfirmTimer - safeDt);
            if (this.resetConfirmTimer <= 0.0 && this.resetBtnLabel !== null) {
                this.resetBtnLabel.text = 'New Sanctuary (Reset Save)';
            }
        }

        const input = this.node?.scene?.services.find(InputSystem) ?? null;
        if (input !== null && !input.isCapturingRebind && input.isKeyPressed('Escape')) {
            this.closeAllModals();
        }

        // Smooth cinematic golden-hour vista camera drift over the miniature frontier diorama!
        if (this.vistaCameraNode !== null && !this.vistaCameraNode.destroyed) {
            const sway: number = Math.sin(this.orbitTime * 0.16);
            const bob: number = Math.sin(this.orbitTime * 0.28) * 0.45;
            const ex: number = -11.5 + sway * 5.2;
            const ey: number = 6.2 + bob;
            const ez: number = -22.5 + Math.cos(this.orbitTime * 0.16) * 2.4;
            // Frame diorama slightly right of center so left command rail sits cleanly over open meadow/sky
            const tx: number = -2.2;
            const ty: number = 2.6;
            const tz: number = 4.0;
            this.vistaCameraNode.position.set(ex, ey, ez);
            this.setLookAtQuat(ex, ey, ez, tx, ty, tz, this.camRot);
            this.vistaCameraNode.rotation.copy(this.camRot);
        }
    }

    private setLookAtQuat(ex: number, ey: number, ez: number, tx: number, ty: number, tz: number, out: Quaternion): void {
        let fx: number = tx - ex;
        let fy: number = ty - ey;
        let fz: number = tz - ez;
        const fl: number = Math.sqrt(fx * fx + fy * fy + fz * fz) || 1.0;
        fx /= fl; fy /= fl; fz /= fl;
        let rx: number = fz;
        let rz: number = -fx;
        const rl: number = Math.sqrt(rx * rx + rz * rz) || 1.0;
        rx /= rl; rz /= rl;
        const ux: number = fy * rz;
        const uy: number = fz * rx - fx * rz;
        const uz: number = -fy * rx;
        const m00: number = rx, m01: number = ux, m02: number = fx;
        const m10: number = 0.0, m11: number = uy, m12: number = fy;
        const m20: number = rz, m21: number = uz, m22: number = fz;
        const tr: number = m00 + m11 + m22;
        let qx: number = 0.0;
        let qy: number = 0.0;
        let qz: number = 0.0;
        let qw: number = 1.0;
        if (tr > 0.0) {
            const s: number = Math.sqrt(tr + 1.0) * 2.0;
            qw = 0.25 * s; qx = (m21 - m12) / s; qy = (m02 - m20) / s; qz = (m10 - m01) / s;
        } else if (m00 > m11 && m00 > m22) {
            const s: number = Math.sqrt(1.0 + m00 - m11 - m22) * 2.0;
            qw = (m21 - m12) / s; qx = 0.25 * s; qy = (m01 + m10) / s; qz = (m02 + m20) / s;
        } else if (m11 > m22) {
            const s: number = Math.sqrt(1.0 + m11 - m00 - m22) * 2.0;
            qw = (m02 - m20) / s; qx = (m01 + m10) / s; qy = 0.25 * s; qz = (m12 + m21) / s;
        } else {
            const s: number = Math.sqrt(1.0 + m22 - m00 - m11) * 2.0;
            qw = (m10 - m01) / s; qx = (m02 + m20) / s; qy = (m12 + m21) / s; qz = 0.25 * s;
        }
        const ql: number = Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw) || 1.0;
        out.set(qx / ql, qy / ql, qz / ql, qw / ql);
    }

    private closeAllModals(): void {
        if (this.settingsModalNode !== null) {
            this.settingsModalNode.visible = false;
            this.settingsModalNode.active = false;
        }
        if (this.coopModalNode !== null) {
            this.coopModalNode.visible = false;
            this.coopModalNode.active = false;
        }
    }

    private setSettingsTab(key: string): void {
        this.settingsTabKey = key;
        const s = this.node?.scene?.services ?? null;
        if (s !== null) {
            GameAudioManager.unlock(s);
            GameAudioManager.playUiClick(s);
        }
        this.syncSettingsTabs();
    }

    private syncSettingsTabs(): void {
        if (this.settingsGraphicsPane !== null) this.settingsGraphicsPane.visible = this.settingsTabKey === 'graphics';
        if (this.settingsSoundPane !== null) this.settingsSoundPane.visible = this.settingsTabKey === 'sound';
        if (this.settingsControlsPane !== null) this.settingsControlsPane.visible = this.settingsTabKey === 'controls';
        for (let i: number = 0; i < this.settingsTabKeys.length; i++) {
            const isSel: boolean = this.settingsTabKeys[i] === this.settingsTabKey;
            const btn = this.settingsTabButtons[i] ?? null;
            const shp = this.settingsTabShapes[i] ?? null;
            if (btn !== null) btn.selected = isSel;
            if (shp !== null) {
                if (isSel) {
                    shp.color.set(0.16, 0.30, 0.34, 0.96);
                    shp.lineColor.set(0.95, 0.78, 0.30, 0.96);
                } else {
                    shp.color.set(0.08, 0.12, 0.17, 0.88);
                    shp.lineColor.set(0.40, 0.50, 0.60, 0.55);
                }
            }
        }
    }

    private refreshSaveSummary(): void {
        const storage = this.node?.scene?.services.find(StorageService) ?? null;
        if (storage === null) return;
        void loadRanchSaveFromStorage(storage, null).then((save) => {
            if (this.node === null || this.node.destroyed) return;
            const hasProgress: boolean = save.dinos.length > 2 || save.photos.length > 0 || save.credits !== 2500;
            if (this.playBtnLabel !== null) {
                this.playBtnLabel.text = hasProgress ? 'Continue Sanctuary  (Ranch Valley)' : 'Enter Ranch Valley';
            }
            if (this.saveSummaryLabel !== null) {
                this.saveSummaryLabel.text = `Sanctuary: ${Math.round(save.credits)} Cr  •  ${save.dinos.length} Dinos  •  ${save.photos.length} Photos`;
            }
        });
    }

    private syncGameplayLabels(): void {
        const gp = GameSettingsStore.gameplay;
        if (this.sensValLabel !== null) {
            this.sensValLabel.text = `${Math.round((gp.mouseOrbitSensitivity / 0.0032) * 100)}%`;
        }
        if (this.invertBtnLabel !== null) {
            this.invertBtnLabel.text = gp.invertY ? 'ON' : 'OFF';
        }
        if (this.wheelValLabel !== null) {
            this.wheelValLabel.text = `${Math.round(gp.wheelSensitivity * 100)}%`;
        }
        if (this.haulBtnLabel !== null) {
            this.haulBtnLabel.text = gp.defaultHaulMode === 'cozy' ? 'COZY' : 'LIVELY';
        }
    }

    private launch(path: string): void {
        this.closeAllModals();
        const scene = this.node?.scene ?? null;
        if (scene !== null) {
            GameAudioManager.unlock(scene.services);
            GameAudioManager.playUiClick(scene.services);
        }
        if (this.campfireVoice !== null && !this.campfireVoice.isStopped) {
            this.campfireVoice.stop(0.35);
            this.campfireVoice = null;
        }
        if (this.statusLabel !== null) {
            this.statusLabel.text = path === SCENE_RANCH ? 'Loading Ranch Valley...' : 'Launching Expedition...';
        }
        GameFlowController.setTransitionContext('menu', '');
        if (this.flowController !== null) {
            void this.flowController.launchWorld(path, 0.40);
        } else {
            GameFlowController.requestWorldTransition(this.node?.scene ?? null, path, 0.40);
        }
    }

    private buildMenuUi(owner: Node, services: ServiceProvider): void {
        const ui = new UIBuilder();
        const glassBg = new Vector4(0.05, 0.08, 0.12, 0.84);
        const glassModalBg = new Vector4(0.05, 0.08, 0.13, 0.93);
        const subCardBg = new Vector4(0.08, 0.12, 0.17, 0.90);
        const goldBorder = new Vector4(0.92, 0.74, 0.30, 0.82);
        const tealBorder = new Vector4(0.24, 0.86, 0.74, 0.78);
        const subtleBorder = new Vector4(0.50, 0.62, 0.72, 0.44);
        const bevelHighlight = new Vector4(1.0, 1.0, 1.0, 0.14);
        const softShadow = new Vector4(0.0, 0.0, 0.0, 0.52);
        const shadowDown = new Vector2(0, -6);

        const textCream = new Vector4(0.97, 0.95, 0.88, 1.0);
        const textMuted = new Vector4(0.74, 0.82, 0.88, 1.0);
        const textGold = new Vector4(0.99, 0.82, 0.30, 1.0);
        const textTeal = new Vector4(0.28, 0.90, 0.76, 1.0);
        const textCoral = new Vector4(0.98, 0.48, 0.34, 1.0);

        const saveSummaryNode = ui.label('Loading sanctuary save...', {
            fontSize: 12,
            fontWeight: 600,
            color: textTeal,
            uiLayer: 'hud',
        });
        this.saveSummaryLabel = saveSummaryNode.getComponent(Label2D);

        const statusNode = ui.label('Live 3D Vista  •  Change Graphics Presets in Real Time', {
            fontSize: 11,
            color: textMuted,
            uiLayer: 'hud',
        });
        this.statusLabel = statusNode.getComponent(Label2D);

        const playBtn = ui.button('Enter Ranch Valley', {
            width: 344,
            height: 52,
            fontSize: 16,
            fontWeight: 700,
            color: new Vector4(0.14, 0.44, 0.36, 0.96),
            hoverColor: new Vector4(0.18, 0.56, 0.45, 1.0),
            pressedColor: new Vector4(0.10, 0.34, 0.28, 1.0),
            borderColor: textTeal,
            hoverBorderColor: textGold,
            borderWidth: 2,
            cornerRadius: 10,
            hoverScale: 1.02,
            transitionDuration: 0.08,
            highlightColor: bevelHighlight,
            uiLayer: 'hud',
            onClick: (): void => {
                CoopSessionState.resetToSolo();
                this.launch(SCENE_RANCH);
            },
        });
        this.playBtnLabel = playBtn.children.length > 0 ? playBtn.children[0]!.getComponent(Label2D) : null;

        const coopBtn = ui.button('LAN Co-Op Multiplayer', {
            width: 344,
            height: 46,
            fontSize: 15,
            fontWeight: 600,
            color: new Vector4(0.10, 0.17, 0.24, 0.94),
            hoverColor: new Vector4(0.16, 0.27, 0.36, 1.0),
            borderColor: tealBorder,
            hoverBorderColor: textCream,
            borderWidth: 1.5,
            cornerRadius: 9,
            hoverScale: 1.02,
            transitionDuration: 0.08,
            uiLayer: 'hud',
            onClick: (): void => {
                GameAudioManager.unlock(services);
                GameAudioManager.playUiClick(services);
                const wasOpen: boolean = this.coopModalNode !== null && this.coopModalNode.visible;
                this.closeAllModals();
                if (this.coopModalNode !== null && !wasOpen) {
                    this.coopModalNode.active = true;
                    this.coopModalNode.visible = true;
                }
            },
        });

        const settingsBtn = ui.button('Settings', {
            width: 344,
            height: 46,
            fontSize: 15,
            fontWeight: 600,
            color: new Vector4(0.10, 0.16, 0.23, 0.94),
            hoverColor: new Vector4(0.17, 0.25, 0.35, 1.0),
            borderColor: subtleBorder,
            hoverBorderColor: textGold,
            borderWidth: 1.5,
            cornerRadius: 9,
            hoverScale: 1.02,
            transitionDuration: 0.08,
            uiLayer: 'hud',
            onClick: (): void => {
                GameAudioManager.unlock(services);
                GameAudioManager.playUiClick(services);
                const wasOpen: boolean = this.settingsModalNode !== null && this.settingsModalNode.visible;
                this.closeAllModals();
                if (this.settingsModalNode !== null && !wasOpen) {
                    this.settingsModalNode.active = true;
                    this.settingsModalNode.visible = true;
                    this.syncSettingsTabs();
                    this.gfxPanel?.sync();
                    this.soundPanel?.sync();
                    this.keybindsPanel?.sync();
                    this.syncGameplayLabels();
                }
            },
        });

        const resetSaveBtn = ui.button('New Sanctuary (Reset Save)', {
            width: 344,
            height: 38,
            fontSize: 13,
            fontWeight: 600,
            color: new Vector4(0.22, 0.11, 0.12, 0.90),
            hoverColor: new Vector4(0.36, 0.15, 0.16, 0.98),
            borderColor: new Vector4(0.92, 0.44, 0.34, 0.65),
            hoverBorderColor: textCream,
            borderWidth: 1,
            cornerRadius: 8,
            hoverScale: 1.01,
            transitionDuration: 0.08,
            uiLayer: 'hud',
            onClick: (): void => {
                if (this.resetConfirmTimer <= 0.0) {
                    this.resetConfirmTimer = 4.0;
                    if (this.resetBtnLabel !== null) this.resetBtnLabel.text = 'Click Again to Confirm Reset';
                    return;
                }
                this.resetConfirmTimer = 0.0;
                if (this.resetBtnLabel !== null) this.resetBtnLabel.text = 'Sanctuary Reset!';
                const storage = services.find(StorageService);
                if (storage !== null) {
                    const fresh = createDefaultRanchSave(null);
                    void saveRanchToStorage(storage, fresh).then(() => {
                        this.refreshSaveSummary();
                    });
                }
            },
        });
        this.resetBtnLabel = resetSaveBtn.children.length > 0 ? resetSaveBtn.children[0]!.getComponent(Label2D) : null;

        const appSvc = services.find(ApplicationService);
        const quitLabel: string = appSvc !== null && appSvc.isEditor ? 'Exit Play Mode' : 'Quit to Desktop';
        const quitBtn = ui.button(quitLabel, {
            width: 344,
            height: 38,
            fontSize: 13,
            fontWeight: 700,
            color: new Vector4(0.14, 0.14, 0.18, 0.92),
            hoverColor: new Vector4(0.32, 0.14, 0.15, 0.98),
            borderColor: subtleBorder,
            hoverBorderColor: textCoral,
            borderWidth: 1,
            cornerRadius: 8,
            hoverScale: 1.01,
            transitionDuration: 0.08,
            uiLayer: 'hud',
            onClick: (): void => {
                services.find(ApplicationService)?.quit();
            },
        });

        // Left-aligned sleek Safari Title & Command Rail centered vertically with breathing room!
        const leftRail = ui.panel(
            {
                width: 400,
                padding: new Vector4(26, 28, 22, 28),
                gap: 12,
                direction: 'column',
                color: glassBg,
                borderColor: goldBorder,
                borderWidth: 2,
                cornerRadius: 14,
                cornerStyle: 'chamfered',
                highlightColor: bevelHighlight,
                shadowColor: softShadow,
                shadowOffset: shadowDown,
                anchor: 'center-left',
                margin: new Vector4(0, 0, 0, 64),
                uiLayer: 'hud',
            },
            [
                ui.label('DINO FRONTIER', {
                    fontSize: 34,
                    fontWeight: 700,
                    color: textGold,
                    outlineWidth: 2,
                    outlineColor: new Vector4(0.02, 0.04, 0.06, 0.96),
                    uiLayer: 'hud',
                }),
                ui.label('Wilderness Capture  •  Sanctuary Builder', {
                    fontSize: 13,
                    fontWeight: 600,
                    color: textCream,
                    uiLayer: 'hud',
                }),
                ui.panel(
                    {
                        width: 344,
                        padding: new Vector4(8, 12, 8, 12),
                        gap: 4,
                        direction: 'column',
                        color: subCardBg,
                        borderColor: tealBorder,
                        borderWidth: 1,
                        cornerRadius: 8,
                        uiLayer: 'hud',
                    },
                    [saveSummaryNode],
                ),
                playBtn,
                coopBtn,
                settingsBtn,
                resetSaveBtn,
                quitBtn,
                statusNode,
            ],
        );

        // --- Modal 1: Tabbed Settings (Graphics | Sound | Input & Controls) ---
        this.settingsTabButtons.length = 0;
        this.settingsTabShapes.length = 0;
        const settingsTabTitles: string[] = ['Graphics', 'Sound', 'Input & Controls'];
        const settingsTabNodes: Node[] = [];
        for (let i: number = 0; i < this.settingsTabKeys.length; i++) {
            const tabKey: string = this.settingsTabKeys[i]!;
            const btnNode = ui.button(settingsTabTitles[i]!, {
                width: 212,
                height: 36,
                fontSize: 13,
                fontWeight: 700,
                color: new Vector4(0.08, 0.12, 0.17, 0.88),
                hoverColor: new Vector4(0.14, 0.24, 0.30, 0.96),
                selectedColor: new Vector4(0.16, 0.30, 0.34, 0.98),
                borderColor: subtleBorder,
                hoverBorderColor: goldBorder,
                selectedBorderColor: goldBorder,
                borderWidth: 1,
                cornerRadius: 8,
                hoverScale: 1.02,
                transitionDuration: 0.08,
                highlightColor: bevelHighlight,
                uiLayer: 'modal',
                onClick: (): void => {
                    this.setSettingsTab(tabKey);
                },
            });
            this.settingsTabButtons.push(btnNode.getComponent(Button2D));
            this.settingsTabShapes.push(btnNode.getComponent(Shape2D));
            settingsTabNodes.push(btnNode);
        }
        const settingsTabRow = ui.row({ gap: 10, justify: 'center', uiLayer: 'modal' }, settingsTabNodes);

        const gfxPanel = buildGraphicsSettingsPanel(ui, services, 636, 'modal');
        this.gfxPanel = gfxPanel;
        this.settingsGraphicsPane = gfxPanel.root;

        const soundPanel = buildSoundSettingsPanel(ui, services, 636, 'modal');
        this.soundPanel = soundPanel;
        this.settingsSoundPane = soundPanel.root;
        soundPanel.root.visible = false;

        const mkGpStepper = (title: string, desc: string, onDec: () => void, onInc: () => void): { row: Node; lbl: Label2D | null } => {
            const valNode = ui.label('100%', { fontSize: 13, fontWeight: 700, color: textGold, alignment: 'center', uiLayer: 'modal' });
            const titleCol = ui.panel(
                { padding: 0, borderWidth: 0, gap: 2, direction: 'column', flexGrow: 1, color: new Vector4(0, 0, 0, 0), uiLayer: 'modal' },
                [
                    ui.label(title, { fontSize: 13, fontWeight: 700, color: textCream, uiLayer: 'modal' }),
                    ui.label(desc, { fontSize: 11, color: textMuted, uiLayer: 'modal' }),
                ],
            );
            const dec = ui.button('-', {
                width: 32, height: 28, fontSize: 15, fontWeight: 700,
                color: new Vector4(0.12, 0.18, 0.24, 0.96), hoverColor: new Vector4(0.20, 0.30, 0.38, 1.0),
                borderColor: subtleBorder, hoverBorderColor: textGold, borderWidth: 1, cornerRadius: 6, uiLayer: 'modal',
                onClick: (): void => { onDec(); GameSettingsStore.saveGameplay(services); this.syncGameplayLabels(); },
            });
            const inc = ui.button('+', {
                width: 32, height: 28, fontSize: 15, fontWeight: 700,
                color: new Vector4(0.12, 0.18, 0.24, 0.96), hoverColor: new Vector4(0.20, 0.30, 0.38, 1.0),
                borderColor: subtleBorder, hoverBorderColor: textGold, borderWidth: 1, cornerRadius: 6, uiLayer: 'modal',
                onClick: (): void => { onInc(); GameSettingsStore.saveGameplay(services); this.syncGameplayLabels(); },
            });
            const valBox = ui.panel(
                { width: 66, height: 28, padding: 0, borderWidth: 0, justify: 'center', align: 'center', color: new Vector4(0, 0, 0, 0), uiLayer: 'modal' },
                [valNode],
            );
            const card = ui.panel(
                {
                    width: 636, height: 52, padding: new Vector4(8, 14, 8, 14), gap: 10, direction: 'row', align: 'center',
                    color: subCardBg, borderColor: subtleBorder, borderWidth: 1, cornerRadius: 8, uiLayer: 'modal',
                },
                [titleCol, ui.row({ gap: 6, align: 'center', uiLayer: 'modal' }, [dec, valBox, inc])],
            );
            return { row: card, lbl: valNode.getComponent(Label2D) };
        };

        const mkGpToggle = (title: string, desc: string, onClick: () => void): { row: Node; lbl: Label2D | null } => {
            const titleCol = ui.panel(
                { padding: 0, borderWidth: 0, gap: 2, direction: 'column', flexGrow: 1, color: new Vector4(0, 0, 0, 0), uiLayer: 'modal' },
                [
                    ui.label(title, { fontSize: 13, fontWeight: 700, color: textCream, uiLayer: 'modal' }),
                    ui.label(desc, { fontSize: 11, color: textMuted, uiLayer: 'modal' }),
                ],
            );
            const btn = ui.button('OFF', {
                width: 146, height: 30, fontSize: 12, fontWeight: 700,
                color: new Vector4(0.11, 0.21, 0.28, 0.96), hoverColor: new Vector4(0.17, 0.33, 0.42, 1.0),
                borderColor: tealBorder, hoverBorderColor: textGold, borderWidth: 1, cornerRadius: 6, uiLayer: 'modal',
                onClick: (): void => { onClick(); GameSettingsStore.saveGameplay(services); this.syncGameplayLabels(); },
            });
            const card = ui.panel(
                {
                    width: 636, height: 52, padding: new Vector4(8, 14, 8, 14), gap: 12, direction: 'row', align: 'center',
                    color: subCardBg, borderColor: subtleBorder, borderWidth: 1, cornerRadius: 8, uiLayer: 'modal',
                },
                [titleCol, btn],
            );
            const lbl = btn.children.length > 0 ? btn.children[0]!.getComponent(Label2D) : null;
            return { row: card, lbl };
        };

        const gpSens = mkGpStepper(
            'Mouse Look Sensitivity',
            'Third-person & first-person camera orbit speed',
            (): void => { GameSettingsStore.gameplay.mouseOrbitSensitivity = Math.max(0.0010, GameSettingsStore.gameplay.mouseOrbitSensitivity - 0.0004); },
            (): void => { GameSettingsStore.gameplay.mouseOrbitSensitivity = Math.min(0.0080, GameSettingsStore.gameplay.mouseOrbitSensitivity + 0.0004); },
        );
        this.sensValLabel = gpSens.lbl;
        const gpInv = mkGpToggle('Invert Vertical Look (Y-Axis)', 'Flip vertical pitch on foot, turret & photo mode', (): void => {
            GameSettingsStore.gameplay.invertY = !GameSettingsStore.gameplay.invertY;
        });
        this.invertBtnLabel = gpInv.lbl;
        const gpWheel = mkGpStepper(
            'Build Rotary Wheel Sensitivity',
            'Mouse sweep radius for tools & variants wheel',
            (): void => { GameSettingsStore.gameplay.wheelSensitivity = Math.max(0.20, GameSettingsStore.gameplay.wheelSensitivity - 0.10); },
            (): void => { GameSettingsStore.gameplay.wheelSensitivity = Math.min(1.20, GameSettingsStore.gameplay.wheelSensitivity + 0.10); },
        );
        this.wheelValLabel = gpWheel.lbl;
        const gpHaul = mkGpToggle('Default Flatbed Haul Mode', 'Lively: captured dinos stir | Cozy: peaceful nap', (): void => {
            GameSettingsStore.gameplay.defaultHaulMode = GameSettingsStore.gameplay.defaultHaulMode === 'lively' ? 'cozy' : 'lively';
        });
        this.haulBtnLabel = gpHaul.lbl;

        const keybindsPanel = buildInteractiveKeybindsPanel(ui, services, 636, 'modal');
        this.keybindsPanel = keybindsPanel;

        const settingsControlsPane = ui.panel(
            {
                width: 636,
                padding: 0,
                borderWidth: 0,
                gap: 8,
                direction: 'column',
                color: new Vector4(0, 0, 0, 0),
                uiLayer: 'modal',
            },
            [
                ui.label('CAMERA & INPUT PREFERENCES', { fontSize: 12, fontWeight: 700, color: textTeal, uiLayer: 'modal' }),
                gpSens.row,
                gpInv.row,
                gpWheel.row,
                gpHaul.row,
                keybindsPanel.root,
            ],
        );
        settingsControlsPane.visible = false;
        this.settingsControlsPane = settingsControlsPane;

        const settingsScroll = ui.scroll(
            {
                width: 660,
                height: 416,
                scrollDirection: 'vertical',
                padding: new Vector4(4, 10, 4, 10),
                gap: 10,
                uiLayer: 'modal',
            },
            [gfxPanel.root, soundPanel.root, settingsControlsPane],
        );

        const settingsModal = ui.modal(
            {
                title: 'SETTINGS',
                subtitle: 'Applies live to the 3D scene & auto-saves across sessions',
                titleColor: textGold,
                closeLabel: 'Done',
                width: 708,
                height: 590,
                padding: new Vector4(16, 22, 16, 22),
                gap: 10,
                color: glassModalBg,
                borderColor: goldBorder,
                borderWidth: 2,
                cornerRadius: 12,
                cornerStyle: 'chamfered',
                highlightColor: bevelHighlight,
                shadowColor: softShadow,
                shadowOffset: shadowDown,
                anchor: 'center-right',
                margin: new Vector4(0, 56, 0, 0),
                uiLayer: 'modal',
                onClose: (): void => { this.closeAllModals(); },
            },
            [settingsTabRow, settingsScroll],
        );
        settingsModal.visible = false;
        settingsModal.active = false;
        this.settingsModalNode = settingsModal;

        // --- Modal 2: Direct-Host LAN Co-Op Launcher ---
        const hostStartBtn = ui.button(`Host LAN Ranch  (Port ${COOP_DEFAULT_PORT})`, {
            width: 484,
            height: 46,
            fontSize: 14,
            fontWeight: 700,
            color: new Vector4(0.12, 0.36, 0.38, 0.96),
            hoverColor: new Vector4(0.17, 0.48, 0.50, 1.0),
            borderColor: textTeal,
            hoverBorderColor: textGold,
            borderWidth: 1.5,
            cornerRadius: 8,
            uiLayer: 'modal',
            onClick: (): void => {
                const net = services.find(NetworkService);
                if (net !== null) {
                    CoopSessionState.listenPort = COOP_DEFAULT_PORT;
                    CoopSessionState.role = 1;
                    CoopSessionState.localPeerId = 0;
                    CoopSessionState.remotePeerId = -1;
                    CoopSessionState.remoteConnected = false;
                    CoopSessionState.statusText = `HOST :${COOP_DEFAULT_PORT} (Waiting...)`;
                    net.listen(`0.0.0.0:${COOP_DEFAULT_PORT}`);
                }
                this.launch(SCENE_RANCH);
            },
        });
        const joinStartBtn = ui.button(`Join LAN Host  (ws://127.0.0.1:${COOP_DEFAULT_PORT})`, {
            width: 484,
            height: 46,
            fontSize: 14,
            fontWeight: 700,
            color: new Vector4(0.14, 0.24, 0.36, 0.96),
            hoverColor: new Vector4(0.20, 0.34, 0.48, 1.0),
            borderColor: goldBorder,
            hoverBorderColor: textGold,
            borderWidth: 1.5,
            cornerRadius: 8,
            uiLayer: 'modal',
            onClick: (): void => {
                const net = services.find(NetworkService);
                const addr: string = `ws://127.0.0.1:${COOP_DEFAULT_PORT}`;
                if (net !== null) {
                    net.connect(addr);
                    CoopSessionState.role = 2;
                    CoopSessionState.joinAddress = addr;
                    CoopSessionState.statusText = `Joining ${addr}...`;
                }
                this.launch(SCENE_RANCH);
            },
        });
        const coopModal = ui.modal(
            {
                title: 'LAN CO-OP MULTIPLAYER',
                subtitle: 'Direct-Host 2-Player Sanctuary & Expedition Co-Op',
                titleColor: textGold,
                closeLabel: 'Close',
                width: 564,
                height: 290,
                padding: new Vector4(16, 22, 16, 22),
                gap: 12,
                color: glassModalBg,
                borderColor: tealBorder,
                borderWidth: 2,
                cornerRadius: 12,
                cornerStyle: 'chamfered',
                highlightColor: bevelHighlight,
                shadowColor: softShadow,
                shadowOffset: shadowDown,
                anchor: 'center-right',
                margin: new Vector4(0, 56, 0, 0),
                uiLayer: 'modal',
                onClose: (): void => { this.closeAllModals(); },
            },
            [
                ui.label('Host opens your Ranch Valley on port 7777; Partner joins directly and rides along in your Safari Rig across Ranch & Expeditions!', {
                    fontSize: 12,
                    color: textMuted,
                    wrapWidth: 500,
                    uiLayer: 'modal',
                }),
                hostStartBtn,
                joinStartBtn,
            ],
        );
        coopModal.visible = false;
        coopModal.active = false;
        this.coopModalNode = coopModal;

        owner.addChild(leftRail);
        owner.addChild(settingsModal);
        owner.addChild(coopModal);

        this.syncSettingsTabs();
        this.syncGameplayLabels();
    }
}
