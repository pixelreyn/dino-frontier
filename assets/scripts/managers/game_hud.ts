import { BehaviourComponent } from '@engine/component/behaviour_component';
import { Button2D } from '@engine/component/button_2d';
import { FlexLayout2D } from '@engine/component/flex_layout_2d';
import { Label2D } from '@engine/component/label_2d';
import { ProgressBar2D } from '@engine/component/progress_bar_2d';
import { Shape2D } from '@engine/component/shape_2d';
import { Sprite2D } from '@engine/component/sprite_2d';
import { InputSystem } from '@engine/input/input_system';
import { Vector2 } from '@engine/math/Vector2';
import { Vector4 } from '@engine/math/Vector4';
import { serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import { UIBuilder } from '@engine/ui/ui_builder';
import { UIStyleSheet } from '@engine/ui/ui_style';
import { GameAudioManager } from '../audio/game_audio_manager';
import type { CoopNetworkManager } from '../net/coop_network_manager';
import { type BestiarySpeciesSummary, type FieldPhotoCamera, starString } from '../photo/field_photo_camera';
import type { PlayerController } from '../player/player_controller';
import {
    RANCH_BUILD_TOOLS,
    dinoCreditsPerMin,
    dinoDisplayNameForSpecies,
    dinoMinFenceTier,
    getToolVariantItems,
    rigPaintLabel,
} from '../ranch/ranch_build_types';
import type { RanchBuildSystem } from '../ranch/ranch_build_system';
import {
    type RanchSanctuaryManager,
    containmentUpgradeCost,
    engineUpgradeCost,
    suspensionUpgradeCost,
} from '../ranch/ranch_sanctuary_manager';
import { GameSettingsStore } from '../settings/game_settings_store';
import { buildGraphicsSettingsPanel, type GraphicsSettingsPanelHandle } from '../ui/graphics_settings_panel';
import {
    buildInteractiveKeybindsPanel,
    buildSoundSettingsPanel,
    type KeybindsPanelHandle,
    type SoundSettingsPanelHandle,
} from '../ui/settings_sections';
import { GameFlowController } from './game_flow_controller';
import type { VehicleManager } from './vehicle_manager';
import type { WorldManager } from './world_manager';

/**
 * Dino Frontier — Frosted-Glass Immersive HUD & Menu Suite:
 * - Top-Left: Minimal Vitality / Rig Telemetry bars ONLY (values centered inside gradient bars)
 * - Bottom-Center: Floating Context-Only prompt pill (hidden unless near an interactable/dino or brief toast)
 * - Top-Center: Context-Only Target Dinosaur bar during active wrangling
 * - Hold [Tab]: Frosted-glass Field & Sanctuary Stats Popover (zero permanent clutter!)
 * - [Esc]: Elevated Pause Menu modal with Overview, tactile Keycap Controls, and LAN Co-Op Multiplayer
 * - [J]: Elevated Field Bestiary & Real Visual Photo Album modal (mouse-unlocked, clickable species + Clear Slot)
 * - Mode-Contextual Strips & Dual Rotary Wheels for Build [B], Photo [P], and Garage Bay
 */
@serializable()
export class GameHud extends BehaviourComponent {
    @skipSerialize() public player: PlayerController | null = null;
    @skipSerialize() public vehicleManager: VehicleManager | null = null;
    @skipSerialize() public worldManager: WorldManager | null = null;
    @skipSerialize() public ranchBuild: RanchBuildSystem | null = null;
    @skipSerialize() public sanctuary: RanchSanctuaryManager | null = null;
    @skipSerialize() public photoCamera: FieldPhotoCamera | null = null;
    @skipSerialize() public coopNet: CoopNetworkManager | null = null;

    // Pause menu state
    @skipSerialize() public isPauseMenuOpen: boolean = false;
    @skipSerialize() private pauseTabKey: string = 'graphics';
    @skipSerialize() private pauseGfxPanel: GraphicsSettingsPanelHandle | null = null;
    @skipSerialize() private pauseSoundPanel: SoundSettingsPanelHandle | null = null;
    @skipSerialize() private pauseKeybindsPanel: KeybindsPanelHandle | null = null;
    @skipSerialize() private prevSubOverlayOpen: boolean = false;
    @skipSerialize() private wasPointerLocked: boolean = false;

    // Top-left minimal bars ONLY (value text centered inside each bar)
    @skipSerialize() private vitalsCard: Node | null = null;
    @skipSerialize() private vitalsFlex: FlexLayout2D | null = null;
    @skipSerialize() private primaryBar: ProgressBar2D | null = null;
    @skipSerialize() private primaryBarLabel: Label2D | null = null;
    @skipSerialize() private secondaryBarNode: Node | null = null;
    @skipSerialize() private secondaryBar: ProgressBar2D | null = null;
    @skipSerialize() private secondaryBarLabel: Label2D | null = null;

    // Top-center target dinosaur wrangling bar (context-only)
    @skipSerialize() private targetPanel: Node | null = null;
    @skipSerialize() private targetNameLabel: Label2D | null = null;
    @skipSerialize() private targetBar: ProgressBar2D | null = null;
    @skipSerialize() private targetBarValueLabel: Label2D | null = null;

    // Bottom-center floating context-only prompt / toast pill (hidden when empty!)
    @skipSerialize() private contextPillPanel: Node | null = null;
    @skipSerialize() private contextBannerNode: Node | null = null;
    @skipSerialize() private contextBannerLabel: Label2D | null = null;
    @skipSerialize() private contextPromptNode: Node | null = null;
    @skipSerialize() private contextPromptLabel: Label2D | null = null;

    // Hold [Tab] Field & Sanctuary Stats Popover
    @skipSerialize() private tabPopoverPanel: Node | null = null;
    @skipSerialize() private tabModeLabel: Label2D | null = null;
    @skipSerialize() private tabEconomyValueLabel: Label2D | null = null;
    @skipSerialize() private tabResearchValueLabel: Label2D | null = null;
    @skipSerialize() private tabSanctuaryValueLabel: Label2D | null = null;
    @skipSerialize() private tabCargoValueLabel: Label2D | null = null;
    @skipSerialize() private tabCoopPillLabel: Label2D | null = null;
    @skipSerialize() private tabCoopPillDot: Shape2D | null = null;

    // [Esc] Fixed-Size Scrollable Pause Menu Modal (Graphics / Sound / Input & Controls / LAN Co-Op)
    @skipSerialize() private pauseModal: Node | null = null;
    @skipSerialize() private pauseGraphicsPane: Node | null = null;
    @skipSerialize() private pauseSoundPane: Node | null = null;
    @skipSerialize() private pauseControlsPane: Node | null = null;
    @skipSerialize() private pauseCoopPane: Node | null = null;
    @skipSerialize() private settingMouseSensLabel: Label2D | null = null;
    @skipSerialize() private settingInvertYLabel: Label2D | null = null;
    @skipSerialize() private settingWheelSensLabel: Label2D | null = null;
    @skipSerialize() private settingHaulModeLabel: Label2D | null = null;
    @skipSerialize() private pauseCoopStatusLabel: Label2D | null = null;
    @skipSerialize() private pauseCoopDetailLabel: Label2D | null = null;
    @skipSerialize() private pauseCoopDot: Shape2D | null = null;
    @skipSerialize() private readonly pauseTabButtons: (Button2D | null)[] = [];
    @skipSerialize() private readonly pauseTabShapes: (Shape2D | null)[] = [];
    @skipSerialize() private readonly pauseTabKeys: string[] = ['graphics', 'sound', 'controls', 'coop'];

    // Mode strips (Build, Demolish, Garage, Photo Viewfinder, Photo Shutter Toast)
    @skipSerialize() private buildPanel: Node | null = null;
    @skipSerialize() private buildTitleLabel: Label2D | null = null;
    @skipSerialize() private buildItemsLabel: Label2D | null = null;
    @skipSerialize() private buildHintLabel: Label2D | null = null;
    @skipSerialize() private buildEnclosureLabel: Label2D | null = null;
    @skipSerialize() private demolishPanel: Node | null = null;
    @skipSerialize() private demolishTitleLabel: Label2D | null = null;
    @skipSerialize() private demolishTargetLabel: Label2D | null = null;
    @skipSerialize() private demolishHintLabel: Label2D | null = null;
    @skipSerialize() private garagePanel: Node | null = null;
    @skipSerialize() private garageTitleLabel: Label2D | null = null;
    @skipSerialize() private garageRowALabel: Label2D | null = null;
    @skipSerialize() private garageRowBLabel: Label2D | null = null;
    @skipSerialize() private photoPanel: Node | null = null;
    @skipSerialize() private photoTitleLabel: Label2D | null = null;
    @skipSerialize() private photoFocusLabel: Label2D | null = null;
    @skipSerialize() private photoHintLabel: Label2D | null = null;
    @skipSerialize() private photoResultPanel: Node | null = null;
    @skipSerialize() private photoResultTitleLabel: Label2D | null = null;
    @skipSerialize() private photoResultDetailLabel: Label2D | null = null;

    // [J] Field Bestiary & Visual Photo Album Modal
    @skipSerialize() private bestiaryPanel: Node | null = null;
    @skipSerialize() private bestiaryHeaderLabel: Label2D | null = null;
    @skipSerialize() private bestiaryDossierTitleLabel: Label2D | null = null;
    @skipSerialize() private bestiaryDossierStatsLabel: Label2D | null = null;
    @skipSerialize() private bestiaryDossierNotesLabel: Label2D | null = null;
    @skipSerialize() private bestiaryGalleryHdrLabel: Label2D | null = null;
    @skipSerialize() private selectedBestiarySpecies: string = 'all';
    @skipSerialize() private readonly bestiaryTabKeys: string[] = ['all', 'gallimimus', 'triceratops', 'velociraptor'];
    @skipSerialize() private readonly bestiaryTabButtons: (Button2D | null)[] = [];
    @skipSerialize() private readonly bestiaryTabLabels: (Label2D | null)[] = [];
    @skipSerialize() private readonly gallerySpriteNodes: Node[] = [];
    @skipSerialize() private readonly gallerySprites: (Sprite2D | null)[] = [];
    @skipSerialize() private readonly galleryEmptyNodes: Node[] = [];
    @skipSerialize() private readonly galleryEmptyLabels: (Label2D | null)[] = [];
    @skipSerialize() private readonly galleryTitleLabels: (Label2D | null)[] = [];
    @skipSerialize() private readonly gallerySubLabels: (Label2D | null)[] = [];
    @skipSerialize() private readonly galleryCardShapes: (Shape2D | null)[] = [];
    @skipSerialize() private readonly galleryClearBtnNodes: Node[] = [];
    @skipSerialize() private readonly gallerySlotPhotoIds: number[] = [];
    @skipSerialize() private readonly galleryBoundPhotoIds: number[] = [];
    @skipSerialize() private lastSyncedGalleryUiVersion: number = -1;
    @skipSerialize() private lastSyncedBestiaryFilter: string = '';

    // Build Mode Dual Rotary Wheel (Tools [Q] & Variants [R])
    @skipSerialize() private wheelHubPanel: Node | null = null;
    @skipSerialize() private wheelHubShape: Shape2D | null = null;
    @skipSerialize() private wheelHubTitleLabel: Label2D | null = null;
    @skipSerialize() private wheelHubSubLabel: Label2D | null = null;
    @skipSerialize() private readonly wheelSlotPanels: Node[] = [];
    @skipSerialize() private readonly wheelSlotLabels: (Label2D | null)[] = [];
    @skipSerialize() private readonly wheelSlotShapes: (Shape2D | null)[] = [];
    @skipSerialize() private readonly wheelSlotFlex: (FlexLayout2D | null)[] = [];

    // Cached fill gradients for swapping primary bar between On-Foot Composure & Rig Speed
    @skipSerialize() private composureGrad = UIStyleSheet.verticalGradient(
        new Vector4(0.88, 0.28, 0.22, 1.0),
        new Vector4(0.60, 0.12, 0.14, 1.0),
    );
    @skipSerialize() private staminaGrad = UIStyleSheet.verticalGradient(
        new Vector4(0.18, 0.74, 0.48, 1.0),
        new Vector4(0.08, 0.48, 0.34, 1.0),
    );
    @skipSerialize() private speedGrad = UIStyleSheet.verticalGradient(
        new Vector4(0.99, 0.80, 0.28, 1.0),
        new Vector4(0.84, 0.46, 0.14, 1.0),
    );
    @skipSerialize() private cargoGrad = UIStyleSheet.verticalGradient(
        new Vector4(0.26, 0.82, 0.94, 1.0),
        new Vector4(0.14, 0.52, 0.72, 1.0),
    );
    @skipSerialize() private wasSeatedVisual: boolean = false;

    public setPauseMenuOpen(open: boolean): void {
        if (this.isPauseMenuOpen === open) return;
        this.isPauseMenuOpen = open;
        const services = this.node?.scene?.services ?? null;
        GameAudioManager.setMixSnapshot(services, open ? 'paused' : '', 0.25);
        if (open) {
            this.syncPauseTabs();
            this.pauseGfxPanel?.sync();
            this.pauseSoundPanel?.sync();
            this.pauseKeybindsPanel?.sync();
            if (this.photoCamera !== null) {
                if (this.photoCamera.isPhotoMode) this.photoCamera.setPhotoMode(false);
                if (this.photoCamera.isBestiaryOpen) this.photoCamera.setBestiaryOpen(false);
            }
            const input = this.node?.scene?.services.find(InputSystem) ?? null;
            if (input !== null && input.isPointerLockedState()) {
                input.unlockPointer();
            }
        }
        if (this.player !== null) {
            const bestOpen: boolean = this.photoCamera !== null && this.photoCamera.isBestiaryOpen;
            this.player.uiOverlayOpen = open || bestOpen;
        }
    }

    private setPauseTab(key: string): void {
        this.pauseTabKey = key;
        const s = this.node?.scene?.services ?? null;
        if (s !== null) {
            GameAudioManager.unlock(s);
            GameAudioManager.playUiClick(s);
        }
        this.syncPauseTabs();
    }

    private syncPauseTabs(): void {
        if (this.pauseGraphicsPane !== null) this.pauseGraphicsPane.visible = this.pauseTabKey === 'graphics';
        if (this.pauseSoundPane !== null) this.pauseSoundPane.visible = this.pauseTabKey === 'sound';
        if (this.pauseControlsPane !== null) this.pauseControlsPane.visible = this.pauseTabKey === 'controls';
        if (this.pauseCoopPane !== null) this.pauseCoopPane.visible = this.pauseTabKey === 'coop';
        for (let i: number = 0; i < this.pauseTabKeys.length; i++) {
            const isSel: boolean = this.pauseTabKeys[i] === this.pauseTabKey;
            const btn = this.pauseTabButtons[i] ?? null;
            const shp = this.pauseTabShapes[i] ?? null;
            if (btn !== null) btn.selected = isSel;
            if (shp !== null) {
                if (isSel) {
                    shp.color.set(0.16, 0.30, 0.34, 0.96);
                    shp.lineColor.set(0.95, 0.78, 0.30, 0.96);
                } else {
                    shp.color.set(0.08, 0.12, 0.17, 0.86);
                    shp.lineColor.set(0.40, 0.50, 0.60, 0.55);
                }
            }
        }
    }

    /** Build a sleek gradient bar with crisp centered drop-shadowed value text right inside it. */
    private createLabeledBar(
        ui: UIBuilder,
        width: number,
        height: number,
        fillGrad: ReturnType<typeof UIStyleSheet.verticalGradient>,
        initialText: string,
        fontSize: number,
    ): { node: Node; bar: ProgressBar2D | null; label: Label2D | null } {
        const barNode = ui.progress({
            width,
            height,
            progress: 1.0,
            cornerRadius: Math.round(height * 0.32),
            trackColor: new Vector4(0.05, 0.08, 0.12, 0.90),
            fillColor: new Vector4(0.95, 0.36, 0.28, 1.0),
            fillGradient: fillGrad,
            borderColor: new Vector4(1.0, 1.0, 1.0, 0.18),
            borderWidth: 1,
            animateChanges: true,
            animationDuration: 0.14,
            uiLayer: 'hud',
        });
        const barFlex = barNode.getComponent(FlexLayout2D);
        if (barFlex !== null) {
            barFlex.layoutEnabled = true;
            barFlex.direction = 'row';
            barFlex.justifyContent = 'center';
            barFlex.alignItems = 'center';
        }
        const lblNode = ui.label(initialText, {
            fontSize,
            fontWeight: 700,
            color: new Vector4(0.99, 0.98, 0.95, 1.0),
            alignment: 'center',
            alignSelf: 'center',
            outlineWidth: 1.5,
            outlineColor: new Vector4(0.02, 0.04, 0.06, 0.96),
            dropShadow: true,
            shadowOffset: new Vector2(0, -1),
            shadowColor: new Vector4(0.0, 0.0, 0.0, 0.92),
            uiLayer: 'hud',
        });
        barNode.addChild(lblNode);
        return {
            node: barNode,
            bar: barNode.getComponent(ProgressBar2D),
            label: lblNode.getComponent(Label2D),
        };
    }

    public override start(): void {
        const owner = this.node;
        if (owner === null) return;

        const ui = new UIBuilder();

        // Cohesive Safari Frosted-Glass Palette
        const glassBg = new Vector4(0.05, 0.08, 0.12, 0.78);
        const glassModalBg = new Vector4(0.05, 0.08, 0.13, 0.90);
        const subCardBg = new Vector4(0.08, 0.12, 0.17, 0.88);
        const goldBorder = new Vector4(0.90, 0.72, 0.30, 0.72);
        const tealBorder = new Vector4(0.24, 0.86, 0.74, 0.72);
        const subtleBorder = new Vector4(0.50, 0.62, 0.72, 0.42);
        const bevelHighlight = new Vector4(1.0, 1.0, 1.0, 0.14);
        const softShadow = new Vector4(0.0, 0.0, 0.0, 0.48);
        const shadowDown = new Vector2(0, -5);

        const textCream = new Vector4(0.97, 0.95, 0.88, 1.0);
        const textMuted = new Vector4(0.72, 0.80, 0.88, 1.0);
        const textGold = new Vector4(0.99, 0.82, 0.30, 1.0);
        const textTeal = new Vector4(0.28, 0.90, 0.76, 1.0);
        const textCoral = new Vector4(0.98, 0.48, 0.34, 1.0);

        // =====================================================================
        // 1. TOP-LEFT: Minimal Vitality / Rig Bars ONLY (values inside bars!)
        // =====================================================================
        const bar1 = this.createLabeledBar(ui, 226, 22, this.composureGrad, 'COMPOSURE  100 / 100', 12);
        const bar2 = this.createLabeledBar(ui, 226, 18, this.staminaGrad, 'STAMINA  100 / 100', 11);

        const vitalsCard = ui.panel(
            {
                anchor: 'top-left',
                inset: new Vector4(18, 18, 0, 0),
                width: 246,
                height: 64,
                padding: new Vector4(9, 10, 9, 10),
                gap: 6,
                direction: 'column',
                justify: 'center',
                color: glassBg,
                borderColor: goldBorder,
                borderWidth: 1.5,
                cornerRadius: 8,
                cornerStyle: 'chamfered',
                highlightColor: bevelHighlight,
                shadowColor: softShadow,
                shadowOffset: shadowDown,
                shadowBlur: 14,
                backdropBlur: 12,
                uiLayer: 'hud',
            },
            [bar1.node, bar2.node],
        );

        // =====================================================================
        // 2. TOP-CENTER: Context-Only Target Dinosaur Bar (Wrangling / Lock-On)
        // =====================================================================
        const targetNameNode = ui.label('VELOCIRAPTOR  •  ACTIVE', {
            fontSize: 13,
            fontWeight: 700,
            color: textGold,
            dropShadow: true,
            uiLayer: 'hud',
        });
        const targetBarObj = this.createLabeledBar(ui, 316, 18, this.speedGrad, '95 / 95', 11);
        const targetCard = ui.panel(
            {
                anchor: 'top-center',
                inset: new Vector4(0, 18, 0, 0),
                width: 344,
                height: 58,
                padding: new Vector4(8, 14, 8, 14),
                gap: 5,
                direction: 'column',
                align: 'center',
                justify: 'center',
                color: glassBg,
                borderColor: goldBorder,
                borderWidth: 1.5,
                cornerRadius: 8,
                cornerStyle: 'chamfered',
                highlightColor: bevelHighlight,
                shadowColor: softShadow,
                shadowOffset: shadowDown,
                shadowBlur: 16,
                backdropBlur: 12,
                transition: 'slide-down',
                transitionDuration: 0.14,
                uiLayer: 'hud',
            },
            [targetNameNode, targetBarObj.node],
        );
        targetCard.visible = false;

        // =====================================================================
        // 3. BOTTOM-CENTER: Floating Context-Only Prompt Pill (hidden when idle!)
        // =====================================================================
        const ctxBannerNode = ui.label('', {
            fontSize: 14,
            fontWeight: 700,
            color: textGold,
            alignment: 'center',
            alignSelf: 'center',
            dropShadow: true,
            uiLayer: 'hud',
        });
        const ctxPromptNode = ui.label('', {
            fontSize: 13,
            fontWeight: 600,
            color: textCream,
            alignment: 'center',
            alignSelf: 'center',
            dropShadow: true,
            uiLayer: 'hud',
        });
        const contextPillCard = ui.panel(
            {
                anchor: 'bottom-center',
                inset: new Vector4(0, 0, 0, 26),
                padding: new Vector4(10, 22, 10, 22),
                gap: 6,
                direction: 'column',
                align: 'center',
                justify: 'center',
                color: glassBg,
                borderColor: goldBorder,
                borderWidth: 1.5,
                cornerRadius: 12,
                highlightColor: bevelHighlight,
                shadowColor: softShadow,
                shadowOffset: shadowDown,
                shadowBlur: 18,
                backdropBlur: 12,
                transition: 'slide-up',
                transitionDuration: 0.14,
                uiLayer: 'hud',
            },
            [ctxBannerNode, ctxPromptNode],
        );
        contextPillCard.visible = false;

        // =====================================================================
        // 4. HOLD [TAB]: Frosted-Glass Field & Sanctuary Stats Popover (stats only!)
        // =====================================================================
        const tabModeLblNode = ui.label('DINO RANCH  •  ON FOOT', {
            fontSize: 15,
            fontWeight: 700,
            color: textGold,
            dropShadow: true,
            flexGrow: 1,
            uiLayer: 'hud',
        });
        const tabCoopPill = ui.pill('SOLO', {
            dotColor: new Vector4(0.56, 0.66, 0.74, 1.0),
            color: new Vector4(0.08, 0.12, 0.18, 0.88),
            borderColor: subtleBorder,
            textColor: textCream,
            fontSize: 11,
            uiLayer: 'hud',
        });
        const tabHeaderRow = ui.row({ align: 'center', gap: 10, uiLayer: 'hud' }, [tabModeLblNode, tabCoopPill]);

        const mkStatTile = (title: string, defaultVal: string, accent: Vector4): { card: Node; valLabel: Label2D | null } => {
            const tLbl = ui.label(title, { fontSize: 11, fontWeight: 700, color: accent, uiLayer: 'hud' });
            const vLbl = ui.label(defaultVal, { fontSize: 13, fontWeight: 600, color: textCream, wrapWidth: 274, uiLayer: 'hud' });
            const card = ui.panel(
                {
                    height: 58,
                    padding: new Vector4(8, 12, 8, 12),
                    gap: 3,
                    direction: 'column',
                    justify: 'center',
                    color: subCardBg,
                    borderColor: subtleBorder,
                    borderWidth: 1,
                    cornerRadius: 8,
                    highlightColor: bevelHighlight,
                    uiLayer: 'hud',
                },
                [tLbl, vLbl],
            );
            return { card, valLabel: vLbl.getComponent(Label2D) };
        };

        const econTile = mkStatTile('ECONOMY & INCOME', '2,500 Cr  •  +0 Cr/min', textGold);
        const researchTile = mkStatTile('RESEARCH & OPTICS', '0 RP  •  Lens T1 (2.2x)', textTeal);
        const sanctTile = mkStatTile('SANCTUARY HERD', '0 Dinos  •  0 Pens', textCream);
        const cargoTile = mkStatTile('SAFARI RIG & CARGO', 'Flatbed: Empty  •  Lively Haul', textCoral);

        const tabStatsGrid = ui.grid(
            { columns: 2, gap: 10, width: 604, uiLayer: 'hud' },
            [econTile.card, researchTile.card, sanctTile.card, cargoTile.card],
        );

        const tabPopoverCard = ui.panel(
            {
                anchor: 'top-center',
                inset: new Vector4(0, 20, 0, 0),
                width: 636,
                padding: new Vector4(14, 16, 14, 16),
                gap: 10,
                direction: 'column',
                color: glassModalBg,
                borderColor: goldBorder,
                borderWidth: 1.5,
                cornerRadius: 10,
                cornerStyle: 'chamfered',
                highlightColor: bevelHighlight,
                shadowColor: softShadow,
                shadowOffset: new Vector2(0, -8),
                shadowBlur: 22,
                backdropBlur: 16,
                transition: 'slide-down',
                transitionDuration: 0.14,
                uiLayer: 'hud',
            },
            [tabHeaderRow, ui.divider({ color: new Vector4(0.90, 0.72, 0.30, 0.30) }), tabStatsGrid],
        );
        tabPopoverCard.visible = false;

        // Locate pill dot + label inside tabCoopPill
        this.tabCoopPillDot = tabCoopPill.children.length >= 2 ? tabCoopPill.children[0]!.getComponent(Shape2D) : null;
        this.tabCoopPillLabel = tabCoopPill.children.length >= 2
            ? tabCoopPill.children[1]!.getComponent(Label2D)
            : (tabCoopPill.children.length === 1 ? tabCoopPill.children[0]!.getComponent(Label2D) : null);

        // =====================================================================
        // 5. [ESC] FIXED-SIZE SCROLLABLE PAUSE MENU (Graphics, Sound, Input & Controls, LAN Co-Op)
        // =====================================================================
        this.pauseTabButtons.length = 0;
        this.pauseTabShapes.length = 0;
        const pauseTabNodes: Node[] = [];
        const pauseTabTitles: string[] = ['Graphics', 'Sound', 'Input & Controls', 'LAN Co-Op'];
        for (let i: number = 0; i < this.pauseTabKeys.length; i++) {
            const key: string = this.pauseTabKeys[i]!;
            const btnNode = ui.button(pauseTabTitles[i]!, {
                width: 158,
                height: 36,
                fontSize: 13,
                fontWeight: 600,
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
                uiLayer: 'hud',
                onClick: (): void => {
                    this.setPauseTab(key);
                },
            });
            this.pauseTabButtons.push(btnNode.getComponent(Button2D));
            this.pauseTabShapes.push(btnNode.getComponent(Shape2D));
            pauseTabNodes.push(btnNode);
        }
        const pauseTabRow = ui.row({ gap: 8, justify: 'center', uiLayer: 'hud' }, pauseTabNodes);

        // --- Pause Tab 1: Settings (Live Mouse Sensitivity, Invert Y, Wheel Sensitivity, Haul Mode!) ---
        const mkStepBtn = (caption: string, onStep: () => void): Node => ui.button(caption, {
            width: 34,
            height: 30,
            fontSize: 15,
            fontWeight: 700,
            color: new Vector4(0.12, 0.18, 0.25, 0.96),
            hoverColor: new Vector4(0.18, 0.30, 0.38, 1.0),
            borderColor: subtleBorder,
            hoverBorderColor: goldBorder,
            borderWidth: 1,
            cornerRadius: 6,
            hoverScale: 1.04,
            transitionDuration: 0.08,
            uiLayer: 'hud',
            onClick: onStep,
        });

        const mkStepperSettingRow = (
            title: string,
            desc: string,
            initialVal: string,
            onMinus: () => void,
            onPlus: () => void,
        ): { row: Node; valLabel: Label2D | null } => {
            const titleCol = ui.panel(
                {
                    padding: 0,
                    borderWidth: 0,
                    gap: 2,
                    direction: 'column',
                    flexGrow: 1,
                    color: new Vector4(0, 0, 0, 0),
                    uiLayer: 'hud',
                },
                [
                    ui.label(title, { fontSize: 14, fontWeight: 700, color: textCream, uiLayer: 'hud' }),
                    ui.label(desc, { fontSize: 11, color: textMuted, uiLayer: 'hud' }),
                ],
            );
            const valNode = ui.label(initialVal, {
                width: 72,
                fontSize: 14,
                fontWeight: 700,
                color: textGold,
                alignment: 'center',
                alignSelf: 'center',
                uiLayer: 'hud',
            });
            const ctrlRow = ui.row({ gap: 8, align: 'center', uiLayer: 'hud' }, [
                mkStepBtn('-', onMinus),
                valNode,
                mkStepBtn('+', onPlus),
            ]);
            const card = ui.panel(
                {
                    width: 644,
                    height: 58,
                    padding: new Vector4(10, 14, 10, 14),
                    gap: 12,
                    direction: 'row',
                    align: 'center',
                    color: subCardBg,
                    borderColor: subtleBorder,
                    borderWidth: 1,
                    cornerRadius: 8,
                    highlightColor: bevelHighlight,
                    uiLayer: 'hud',
                },
                [titleCol, ctrlRow],
            );
            return { row: card, valLabel: valNode.getComponent(Label2D) };
        };

        const mkToggleSettingRow = (
            title: string,
            desc: string,
            initialBtnText: string,
            onToggle: () => void,
        ): { row: Node; btnLabel: Label2D | null } => {
            const titleCol = ui.panel(
                {
                    padding: 0,
                    borderWidth: 0,
                    gap: 2,
                    direction: 'column',
                    flexGrow: 1,
                    color: new Vector4(0, 0, 0, 0),
                    uiLayer: 'hud',
                },
                [
                    ui.label(title, { fontSize: 14, fontWeight: 700, color: textCream, uiLayer: 'hud' }),
                    ui.label(desc, { fontSize: 11, color: textMuted, uiLayer: 'hud' }),
                ],
            );
            const toggleBtn = ui.button(initialBtnText, {
                width: 152,
                height: 32,
                fontSize: 12,
                fontWeight: 700,
                color: new Vector4(0.12, 0.22, 0.30, 0.96),
                hoverColor: new Vector4(0.18, 0.34, 0.42, 1.0),
                borderColor: tealBorder,
                hoverBorderColor: textGold,
                borderWidth: 1,
                cornerRadius: 6,
                hoverScale: 1.03,
                transitionDuration: 0.08,
                uiLayer: 'hud',
                onClick: onToggle,
            });
            const card = ui.panel(
                {
                    width: 644,
                    height: 58,
                    padding: new Vector4(10, 14, 10, 14),
                    gap: 12,
                    direction: 'row',
                    align: 'center',
                    color: subCardBg,
                    borderColor: subtleBorder,
                    borderWidth: 1,
                    cornerRadius: 8,
                    highlightColor: bevelHighlight,
                    uiLayer: 'hud',
                },
                [titleCol, toggleBtn],
            );
            const lbl = toggleBtn.children.length > 0 ? toggleBtn.children[0]!.getComponent(Label2D) : null;
            return { row: card, btnLabel: lbl };
        };

        const mouseSensRow = mkStepperSettingRow(
            'Mouse Look Sensitivity',
            'Adjust third-person & first-person camera orbit speed',
            '100%',
            (): void => {
                if (this.player !== null) {
                    this.player.mouseOrbitSensitivity = Math.max(0.0010, this.player.mouseOrbitSensitivity - 0.0004);
                    GameSettingsStore.gameplay.mouseOrbitSensitivity = this.player.mouseOrbitSensitivity;
                    const s = this.node?.scene?.services ?? null;
                    if (s !== null) GameSettingsStore.saveGameplay(s);
                }
            },
            (): void => {
                if (this.player !== null) {
                    this.player.mouseOrbitSensitivity = Math.min(0.0080, this.player.mouseOrbitSensitivity + 0.0004);
                    GameSettingsStore.gameplay.mouseOrbitSensitivity = this.player.mouseOrbitSensitivity;
                    const s = this.node?.scene?.services ?? null;
                    if (s !== null) GameSettingsStore.saveGameplay(s);
                }
            },
        );
        const invertYRow = mkToggleSettingRow(
            'Invert Vertical Look (Y-Axis)',
            'Flip vertical camera pitch for on-foot, turret & photo mode',
            'OFF',
            (): void => {
                if (this.player !== null) {
                    this.player.invertY = !this.player.invertY;
                    GameSettingsStore.gameplay.invertY = this.player.invertY;
                    const s = this.node?.scene?.services ?? null;
                    if (s !== null) GameSettingsStore.saveGameplay(s);
                }
            },
        );
        const wheelSensRow = mkStepperSettingRow(
            'Build Rotary Wheel Sensitivity',
            'Control how far you sweep the mouse to pick tools & variants',
            '55%',
            (): void => {
                if (this.ranchBuild !== null) {
                    this.ranchBuild.wheelSensitivity = Math.max(0.20, this.ranchBuild.wheelSensitivity - 0.10);
                    GameSettingsStore.gameplay.wheelSensitivity = this.ranchBuild.wheelSensitivity;
                    const s = this.node?.scene?.services ?? null;
                    if (s !== null) GameSettingsStore.saveGameplay(s);
                }
            },
            (): void => {
                if (this.ranchBuild !== null) {
                    this.ranchBuild.wheelSensitivity = Math.min(1.20, this.ranchBuild.wheelSensitivity + 0.10);
                    GameSettingsStore.gameplay.wheelSensitivity = this.ranchBuild.wheelSensitivity;
                    const s = this.node?.scene?.services ?? null;
                    if (s !== null) GameSettingsStore.saveGameplay(s);
                }
            },
        );
        const haulModeRow = mkToggleSettingRow(
            'Flatbed Haul Mode',
            'Lively: captured dinos stir & wake | Cozy: peaceful napping haul',
            'Lively',
            (): void => {
                const fb = this.vehicleManager?.flatbed ?? null;
                if (fb !== null) {
                    fb.haulMode = fb.haulMode === 'lively' ? 'cozy' : 'lively';
                    GameSettingsStore.gameplay.defaultHaulMode = fb.haulMode;
                    const s = this.node?.scene?.services ?? null;
                    if (s !== null) GameSettingsStore.saveGameplay(s);
                }
            },
        );

        // --- Pause Tab 1: Graphics & Display ---
        const pauseSceneServices = owner.scene?.services ?? null;
        const pauseGraphicsChildren: Node[] = [];
        if (pauseSceneServices !== null) {
            this.pauseGfxPanel = buildGraphicsSettingsPanel(ui, pauseSceneServices, 644, 'hud');
            pauseGraphicsChildren.push(this.pauseGfxPanel.root);
        }
        const pauseGraphicsPane = ui.panel(
            {
                width: 644,
                padding: 0,
                borderWidth: 0,
                gap: 10,
                direction: 'column',
                color: new Vector4(0, 0, 0, 0),
                uiLayer: 'hud',
            },
            pauseGraphicsChildren,
        );

        // --- Pause Tab 2: Sound ---
        const pauseSoundChildren: Node[] = [];
        if (pauseSceneServices !== null) {
            this.pauseSoundPanel = buildSoundSettingsPanel(ui, pauseSceneServices, 644, 'hud');
            pauseSoundChildren.push(this.pauseSoundPanel.root);
        }
        const pauseSoundPane = ui.panel(
            {
                width: 644,
                padding: 0,
                borderWidth: 0,
                gap: 10,
                direction: 'column',
                color: new Vector4(0, 0, 0, 0),
                uiLayer: 'hud',
            },
            pauseSoundChildren,
        );
        pauseSoundPane.visible = false;

        // --- Pause Tab 3: Input & Controls (Sensitivity + Live Rebindable Keyboard/Mouse/Gamepad!) ---
        const pauseControlsChildren: Node[] = [
            ui.label('CAMERA & INPUT PREFERENCES', { fontSize: 12, fontWeight: 700, color: textTeal, uiLayer: 'hud' }),
            mouseSensRow.row,
            invertYRow.row,
            wheelSensRow.row,
            haulModeRow.row,
        ];
        if (pauseSceneServices !== null) {
            this.pauseKeybindsPanel = buildInteractiveKeybindsPanel(ui, pauseSceneServices, 644, 'hud');
            pauseControlsChildren.push(this.pauseKeybindsPanel.root);
        }
        const pauseControlsPane = ui.panel(
            {
                width: 644,
                padding: 0,
                borderWidth: 0,
                gap: 10,
                direction: 'column',
                color: new Vector4(0, 0, 0, 0),
                uiLayer: 'hud',
            },
            pauseControlsChildren,
        );
        pauseControlsPane.visible = false;

        // --- Pause Tab 3: LAN Co-Op Multiplayer ---
        const pauseCoopPill = ui.pill('SOLO SESSION', {
            dotColor: new Vector4(0.56, 0.66, 0.74, 1.0),
            color: new Vector4(0.08, 0.13, 0.19, 0.92),
            borderColor: tealBorder,
            textColor: textCream,
            fontSize: 12,
            uiLayer: 'hud',
        });
        this.pauseCoopDot = pauseCoopPill.children.length >= 2 ? pauseCoopPill.children[0]!.getComponent(Shape2D) : null;
        this.pauseCoopStatusLabel = pauseCoopPill.children.length >= 2
            ? pauseCoopPill.children[1]!.getComponent(Label2D)
            : (pauseCoopPill.children.length === 1 ? pauseCoopPill.children[0]!.getComponent(Label2D) : null);

        const pauseCoopDetailNode = ui.label('Direct-Host LAN Co-Op ($0 server cost) — Partner joins your Ranch & Expeditions!', {
            fontSize: 13,
            color: textMuted,
            wrapWidth: 616,
            uiLayer: 'hud',
        });
        const hostLanBtn = ui.button('Host LAN Co-Op  (Port 7777)', {
            width: 316,
            height: 44,
            fontSize: 14,
            fontWeight: 700,
            color: new Vector4(0.12, 0.34, 0.36, 0.96),
            hoverColor: new Vector4(0.16, 0.46, 0.48, 1.0),
            borderColor: textTeal,
            hoverBorderColor: textCream,
            borderWidth: 1.5,
            cornerRadius: 8,
            hoverScale: 1.02,
            transitionDuration: 0.08,
            uiLayer: 'hud',
            onClick: (): void => {
                if (this.coopNet !== null) {
                    this.coopNet.hostLanSession(this.coopNet.defaultPort);
                }
            },
        });
        const joinLanBtn = ui.button('Join LAN Host  (ws://127.0.0.1:7777)', {
            width: 316,
            height: 44,
            fontSize: 14,
            fontWeight: 600,
            color: new Vector4(0.14, 0.22, 0.34, 0.96),
            hoverColor: new Vector4(0.20, 0.32, 0.48, 1.0),
            borderColor: goldBorder,
            hoverBorderColor: textGold,
            borderWidth: 1.5,
            cornerRadius: 8,
            hoverScale: 1.02,
            transitionDuration: 0.08,
            uiLayer: 'hud',
            onClick: (): void => {
                if (this.coopNet !== null) {
                    this.coopNet.joinLanSession(this.coopNet.joinAddress);
                }
            },
        });
        const switchSeatBtn = ui.button('Switch Rig Seat  (Driver / Turret)', {
            width: 316,
            height: 40,
            fontSize: 13,
            color: new Vector4(0.10, 0.15, 0.21, 0.92),
            hoverColor: new Vector4(0.16, 0.24, 0.32, 0.98),
            borderColor: subtleBorder,
            hoverBorderColor: textTeal,
            borderWidth: 1,
            cornerRadius: 8,
            hoverScale: 1.02,
            transitionDuration: 0.08,
            uiLayer: 'hud',
            onClick: (): void => {
                if (this.player !== null && this.player.isSeated) {
                    this.player.seatSwitchRequested = true;
                    this.setPauseMenuOpen(false);
                } else {
                    this.player?.pushBanner('Board the Safari Rig [E] to switch seats!', 2.5);
                }
            },
        });
        const disconnectLanBtn = ui.button('Disconnect & Return to Solo', {
            width: 316,
            height: 40,
            fontSize: 13,
            color: new Vector4(0.26, 0.12, 0.13, 0.94),
            hoverColor: new Vector4(0.42, 0.16, 0.18, 1.0),
            borderColor: textCoral,
            hoverBorderColor: textCream,
            borderWidth: 1,
            cornerRadius: 8,
            hoverScale: 1.02,
            transitionDuration: 0.08,
            uiLayer: 'hud',
            onClick: (): void => {
                this.coopNet?.disconnectSession();
            },
        });
        const pauseCoopStatusCard = ui.panel(
            {
                width: 644,
                padding: new Vector4(12, 14, 12, 14),
                gap: 8,
                direction: 'column',
                color: subCardBg,
                borderColor: tealBorder,
                borderWidth: 1,
                cornerRadius: 8,
                highlightColor: bevelHighlight,
                uiLayer: 'hud',
            },
            [pauseCoopPill, pauseCoopDetailNode],
        );
        const pauseCoopPane = ui.panel(
            {
                width: 644,
                padding: 0,
                borderWidth: 0,
                gap: 12,
                direction: 'column',
                color: new Vector4(0, 0, 0, 0),
                uiLayer: 'hud',
            },
            [
                pauseCoopStatusCard,
                ui.grid({ columns: 2, gap: 12, width: 644, uiLayer: 'hud' }, [hostLanBtn, joinLanBtn, switchSeatBtn, disconnectLanBtn]),
            ],
        );
        pauseCoopPane.visible = false;

        // Fixed-height scrollable body so switching tabs NEVER resizes the Pause Menu!
        const pauseScrollBody = ui.scroll(
            {
                width: 668,
                height: 318,
                scrollDirection: 'vertical',
                padding: new Vector4(4, 10, 4, 10),
                gap: 10,
                uiLayer: 'hud',
            },
            [pauseGraphicsPane, pauseSoundPane, pauseControlsPane, pauseCoopPane],
        );

        const resumeFooterBtn = ui.button('Resume  [Esc]', {
            width: 214,
            height: 40,
            fontSize: 14,
            fontWeight: 700,
            color: new Vector4(0.14, 0.44, 0.36, 0.96),
            hoverColor: new Vector4(0.18, 0.56, 0.44, 1.0),
            pressedColor: new Vector4(0.10, 0.34, 0.28, 1.0),
            borderColor: textTeal,
            hoverBorderColor: textCream,
            borderWidth: 1.5,
            cornerRadius: 8,
            hoverScale: 1.02,
            transitionDuration: 0.08,
            highlightColor: bevelHighlight,
            uiLayer: 'hud',
            onClick: (): void => {
                this.setPauseMenuOpen(false);
            },
        });
        const bestiaryFooterBtn = ui.button('Bestiary & Photos  [J]', {
            width: 224,
            height: 40,
            fontSize: 13,
            fontWeight: 600,
            color: new Vector4(0.14, 0.19, 0.27, 0.94),
            hoverColor: new Vector4(0.22, 0.29, 0.40, 1.0),
            borderColor: goldBorder,
            hoverBorderColor: textGold,
            borderWidth: 1.5,
            cornerRadius: 8,
            hoverScale: 1.02,
            transitionDuration: 0.08,
            highlightColor: bevelHighlight,
            uiLayer: 'hud',
            onClick: (): void => {
                this.setPauseMenuOpen(false);
                this.photoCamera?.setBestiaryOpen(true);
            },
        });
        const mainMenuFooterBtn = ui.button('Main Menu', {
            width: 204,
            height: 40,
            fontSize: 13,
            fontWeight: 700,
            color: new Vector4(0.24, 0.13, 0.14, 0.94),
            hoverColor: new Vector4(0.38, 0.18, 0.18, 1.0),
            borderColor: textCoral,
            hoverBorderColor: textCream,
            borderWidth: 1.5,
            cornerRadius: 8,
            hoverScale: 1.02,
            transitionDuration: 0.08,
            highlightColor: bevelHighlight,
            uiLayer: 'hud',
            onClick: (): void => {
                this.setPauseMenuOpen(false);
                GameFlowController.requestMainMenu(this.node?.scene ?? null);
            },
        });
        const pauseFooterRow = ui.row({ gap: 12, justify: 'center', uiLayer: 'hud' }, [resumeFooterBtn, bestiaryFooterBtn, mainMenuFooterBtn]);

        const pauseModal = ui.modal(
            {
                title: 'DINO FRONTIER',
                subtitle: 'Pause Menu  •  Settings, Controls & LAN Co-Op',
                titleColor: textGold,
                closeLabel: 'Resume',
                width: 716,
                height: 516,
                padding: new Vector4(16, 22, 16, 22),
                gap: 10,
                color: glassModalBg,
                borderColor: goldBorder,
                borderWidth: 2,
                cornerRadius: 12,
                cornerStyle: 'chamfered',
                highlightColor: bevelHighlight,
                shadowColor: new Vector4(0, 0, 0, 0.58),
                shadowOffset: new Vector2(0, -10),
                shadowBlur: 28,
                backdropBlur: 16,
                transition: 'scale',
                transitionDuration: 0.16,
                uiLayer: 'hud',
                onClose: (): void => {
                    this.setPauseMenuOpen(false);
                },
            },
            [pauseTabRow, pauseScrollBody, ui.divider({ color: new Vector4(0.90, 0.72, 0.30, 0.24) }), pauseFooterRow],
        );
        pauseModal.visible = false;

        // =====================================================================
        // 6. MODE-CONTEXTUAL STRIPS (Build, Demolish, Garage, Photo Viewfinder)
        // =====================================================================
        const buildTitleNode = ui.label('BUILD [FENCE]  T1 Timber Fence (40 Cr)', { fontSize: 14, fontWeight: 700, color: textGold, dropShadow: true, uiLayer: 'hud' });
        const buildItemsNode = ui.label('Hold [Q] Tools  |  Hold [R] Variants', { fontSize: 13, color: textCream, uiLayer: 'hud' });
        const buildHintNode = ui.label('[LMB] Place | [Scroll/F] Rotate | [G] Snap | [X] Demolish | [V] Drone Cam', { fontSize: 12, color: textTeal, uiLayer: 'hud' });
        const buildEncNode = ui.label('Enclosures: 0', { fontSize: 12, color: textMuted, uiLayer: 'hud' });
        const buildCard = ui.panel(
            {
                anchor: 'bottom-center',
                width: 720,
                inset: new Vector4(0, 0, 0, 20),
                padding: new Vector4(10, 16, 10, 16),
                gap: 4,
                direction: 'column',
                color: glassBg,
                borderColor: tealBorder,
                borderWidth: 1.5,
                cornerRadius: 10,
                cornerStyle: 'chamfered',
                highlightColor: bevelHighlight,
                shadowColor: softShadow,
                shadowOffset: shadowDown,
                shadowBlur: 16,
                backdropBlur: 12,
                transition: 'slide-up',
                transitionDuration: 0.14,
                uiLayer: 'hud',
            },
            [buildTitleNode, buildItemsNode, buildHintNode, buildEncNode],
        );
        buildCard.visible = false;

        const demolishTitleNode = ui.label('DEMOLISH MODE [PLACEMENT DISABLED]', { fontSize: 14, fontWeight: 700, color: textCoral, dropShadow: true, uiLayer: 'hud' });
        const demolishTargetNode = ui.label('Move red reticle over any fence, post, or prop to delete it', { fontSize: 13, color: textCream, uiLayer: 'hud' });
        const demolishHintNode = ui.label('[LMB] Delete Target | [X / RMB] Return to Build | [Z] Undo', { fontSize: 12, color: textGold, uiLayer: 'hud' });
        const demolishCard = ui.panel(
            {
                anchor: 'bottom-center',
                width: 680,
                inset: new Vector4(0, 0, 0, 20),
                padding: new Vector4(10, 16, 10, 16),
                gap: 4,
                direction: 'column',
                color: new Vector4(0.18, 0.06, 0.07, 0.86),
                borderColor: textCoral,
                borderWidth: 2,
                cornerRadius: 10,
                cornerStyle: 'chamfered',
                highlightColor: bevelHighlight,
                shadowColor: softShadow,
                shadowOffset: shadowDown,
                shadowBlur: 16,
                backdropBlur: 12,
                transition: 'slide-up',
                transitionDuration: 0.14,
                uiLayer: 'hud',
            },
            [demolishTitleNode, demolishTargetNode, demolishHintNode],
        );
        demolishCard.visible = false;

        const garageTitleNode = ui.label('SAFARI GARAGE BAY — Live Rig Upgrades & Paint', { fontSize: 14, fontWeight: 700, color: textGold, dropShadow: true, uiLayer: 'hud' });
        const garageRowANode = ui.label('[1] Paint: Safari Sand (Free)  |  [2] Engine: T1->T2 (450 Cr)', { fontSize: 13, color: textCream, uiLayer: 'hud' });
        const garageRowBNode = ui.label('[3] Suspension: T1->T2 (400 Cr)  |  [4] Containment: T1->T2 (350 Cr)', { fontSize: 13, color: textTeal, uiLayer: 'hud' });
        const garageCard = ui.panel(
            {
                anchor: 'bottom-center',
                width: 680,
                inset: new Vector4(0, 0, 0, 20),
                padding: new Vector4(10, 16, 10, 16),
                gap: 4,
                direction: 'column',
                color: glassBg,
                borderColor: goldBorder,
                borderWidth: 1.5,
                cornerRadius: 10,
                cornerStyle: 'chamfered',
                highlightColor: bevelHighlight,
                shadowColor: softShadow,
                shadowOffset: shadowDown,
                shadowBlur: 16,
                backdropBlur: 12,
                transition: 'slide-up',
                transitionDuration: 0.14,
                uiLayer: 'hud',
            },
            [garageTitleNode, garageRowANode, garageRowBNode],
        );
        garageCard.visible = false;

        const photoTitleNode = ui.label('FIELD PHOTO CAMERA  •  Zoom 1.2x', { fontSize: 14, fontWeight: 700, color: textTeal, dropShadow: true, uiLayer: 'hud' });
        const photoFocusNode = ui.label('Aim at any dinosaur to autofocus', { fontSize: 13, color: textGold, uiLayer: 'hud' });
        const photoHintNode = ui.label('[LMB / Space] Snap  |  [Scroll / Q E] Zoom  |  [RMB / P] Exit', { fontSize: 12, color: textCream, uiLayer: 'hud' });
        const photoCard = ui.panel(
            {
                anchor: 'bottom-center',
                width: 620,
                inset: new Vector4(0, 0, 0, 20),
                padding: new Vector4(10, 16, 10, 16),
                gap: 3,
                direction: 'column',
                align: 'center',
                color: glassBg,
                borderColor: tealBorder,
                borderWidth: 1.5,
                cornerRadius: 10,
                cornerStyle: 'chamfered',
                highlightColor: bevelHighlight,
                shadowColor: softShadow,
                shadowOffset: shadowDown,
                shadowBlur: 16,
                backdropBlur: 12,
                transition: 'slide-up',
                transitionDuration: 0.14,
                uiLayer: 'hud',
            },
            [photoTitleNode, photoFocusNode, photoHintNode],
        );
        photoCard.visible = false;

        const photoResTitleNode = ui.label('', { fontSize: 15, fontWeight: 700, color: textGold, dropShadow: true, uiLayer: 'hud' });
        const photoResDetailNode = ui.label('', { fontSize: 13, color: textCream, uiLayer: 'hud' });
        const photoResultCard = ui.panel(
            {
                anchor: 'top-center',
                width: 680,
                inset: new Vector4(0, 22, 0, 0),
                padding: new Vector4(10, 16, 10, 16),
                gap: 3,
                direction: 'column',
                align: 'center',
                color: glassModalBg,
                borderColor: goldBorder,
                borderWidth: 1.5,
                cornerRadius: 10,
                highlightColor: bevelHighlight,
                shadowColor: softShadow,
                shadowOffset: shadowDown,
                shadowBlur: 18,
                backdropBlur: 14,
                transition: 'slide-down',
                transitionDuration: 0.16,
                uiLayer: 'hud',
            },
            [photoResTitleNode, photoResDetailNode],
        );
        photoResultCard.visible = false;

        // =====================================================================
        // 7. [J] INTERACTIVE FIELD BESTIARY & REAL PHOTO ALBUM MODAL (ui.modal + ui.grid)
        // =====================================================================
        const bestStatsBar = ui.label('Research: 0 RP  |  Lens: T1 (2.2x)  |  Photos: 0', {
            fontSize: 13,
            fontWeight: 600,
            color: textTeal,
            uiLayer: 'hud',
        });

        this.bestiaryTabButtons.length = 0;
        this.bestiaryTabLabels.length = 0;
        const speciesBtnNodes: Node[] = [];
        const speciesDefaultLabels: string[] = ['All Photos (0)', 'Gallimimus [?]', 'Triceratops [?]', 'Velociraptor [?]'];
        for (let t: number = 0; t < this.bestiaryTabKeys.length; t++) {
            const tabKey: string = this.bestiaryTabKeys[t]!;
            const btnNode = ui.button(speciesDefaultLabels[t]!, {
                width: 204,
                height: 44,
                fontSize: 13,
                fontWeight: 600,
                color: new Vector4(0.10, 0.15, 0.21, 0.92),
                hoverColor: new Vector4(0.16, 0.25, 0.34, 0.98),
                pressedColor: new Vector4(0.08, 0.18, 0.24, 1.0),
                selectedColor: new Vector4(0.16, 0.34, 0.36, 0.98),
                borderColor: subtleBorder,
                hoverBorderColor: goldBorder,
                selectedBorderColor: textGold,
                borderWidth: 1,
                cornerRadius: 8,
                hoverScale: 1.02,
                transitionDuration: 0.08,
                highlightColor: bevelHighlight,
                uiLayer: 'hud',
                onClick: (): void => {
                    this.selectedBestiarySpecies = tabKey;
                },
            });
            const lblComp = btnNode.children.length > 0 ? btnNode.children[0]!.getComponent(Label2D) : null;
            this.bestiaryTabButtons.push(btnNode.getComponent(Button2D));
            this.bestiaryTabLabels.push(lblComp);
            speciesBtnNodes.push(btnNode);
        }
        const speciesListTitle = ui.label('SPECIES DIRECTORY', { fontSize: 12, fontWeight: 700, color: textTeal, uiLayer: 'hud' });
        const speciesScroll = ui.scroll(
            {
                width: 214,
                height: 392,
                scrollDirection: 'vertical',
                gap: 8,
                padding: new Vector4(4, 4, 4, 4),
                uiLayer: 'hud',
            },
            speciesBtnNodes,
        );
        const leftSpeciesCol = ui.panel(
            {
                width: 226,
                padding: new Vector4(10, 6, 10, 6),
                gap: 8,
                direction: 'column',
                color: new Vector4(0.04, 0.07, 0.11, 0.88),
                borderColor: subtleBorder,
                borderWidth: 1,
                cornerRadius: 10,
                uiLayer: 'hud',
            },
            [speciesListTitle, speciesScroll],
        );

        const dossierTitleNode = ui.label('ALL CAPTURED PHOTOS — Field Sanctuary Overview', { fontSize: 15, fontWeight: 700, color: textGold, wrapWidth: 604, uiLayer: 'hud' });
        const dossierStatsNode = ui.label('Click any dinosaur on the left to expand habitat requirements, yield & captured poses.', { fontSize: 13, color: textCream, wrapWidth: 604, uiLayer: 'hud' });
        const dossierNotesNode = ui.label('Top distinct shots automatically frame on the Safari Lodge West Wall!', { fontSize: 12, color: textMuted, wrapWidth: 604, uiLayer: 'hud' });
        const dossierCard = ui.panel(
            {
                width: 632,
                padding: new Vector4(10, 14, 10, 14),
                gap: 4,
                direction: 'column',
                color: subCardBg,
                borderColor: goldBorder,
                borderWidth: 1,
                cornerRadius: 8,
                highlightColor: bevelHighlight,
                uiLayer: 'hud',
            },
            [dossierTitleNode, dossierStatsNode, dossierNotesNode],
        );

        const gallerySubHdr = ui.label('CAPTURED PHOTOS (Top 6)', { fontSize: 12, fontWeight: 700, color: textTeal, uiLayer: 'hud' });

        this.gallerySpriteNodes.length = 0;
        this.gallerySprites.length = 0;
        this.galleryEmptyNodes.length = 0;
        this.galleryEmptyLabels.length = 0;
        this.galleryTitleLabels.length = 0;
        this.gallerySubLabels.length = 0;
        this.galleryCardShapes.length = 0;
        this.galleryClearBtnNodes.length = 0;
        this.gallerySlotPhotoIds.length = 0;
        this.galleryBoundPhotoIds.length = 0;

        const photoCardNodes: Node[] = [];
        for (let idx: number = 0; idx < 6; idx++) {
            const thumbSpriteNode = ui.sprite('', {
                width: 184,
                height: 124,
                useSourceSize: false,
                uiLayer: 'hud',
            });
            thumbSpriteNode.visible = false;
            const emptyLblNode = ui.label(`Slot ${idx + 1} — [P] Snap`, { fontSize: 11, color: textMuted, uiLayer: 'hud' });
            const thumbBox = ui.panel(
                {
                    width: 184,
                    height: 124,
                    direction: 'column',
                    align: 'center',
                    justify: 'center',
                    color: new Vector4(0.03, 0.05, 0.08, 0.96),
                    borderColor: new Vector4(0.32, 0.42, 0.50, 0.50),
                    borderWidth: 1,
                    cornerRadius: 6,
                    uiLayer: 'hud',
                },
                [thumbSpriteNode, emptyLblNode],
            );
            const capTitleNode = ui.label('Empty Frame', { fontSize: 12, fontWeight: 600, color: textCream, uiLayer: 'hud' });
            const capSubNode = ui.label('Press [P] to photograph', { fontSize: 11, color: textMuted, uiLayer: 'hud' });
            const slotIdx: number = idx;
            const clearBtnNode = ui.button('Clear Slot', {
                width: 84,
                height: 22,
                fontSize: 11,
                color: new Vector4(0.28, 0.12, 0.13, 0.94),
                hoverColor: new Vector4(0.48, 0.16, 0.18, 1.0),
                pressedColor: new Vector4(0.20, 0.09, 0.10, 1.0),
                borderColor: new Vector4(0.86, 0.36, 0.30, 0.80),
                hoverBorderColor: textCream,
                borderWidth: 1,
                cornerRadius: 5,
                hoverScale: 1.03,
                transitionDuration: 0.08,
                uiLayer: 'hud',
                onClick: (): void => {
                    const pid: number = this.gallerySlotPhotoIds[slotIdx] ?? -1;
                    if (pid > 0 && this.photoCamera !== null) {
                        this.photoCamera.deletePhotoById(pid);
                    }
                },
            });
            clearBtnNode.visible = false;
            const photoCardSlot = ui.panel(
                {
                    padding: new Vector4(6, 8, 6, 8),
                    gap: 3,
                    direction: 'column',
                    align: 'center',
                    color: subCardBg,
                    borderColor: subtleBorder,
                    borderWidth: 1,
                    cornerRadius: 8,
                    highlightColor: bevelHighlight,
                    uiLayer: 'hud',
                },
                [thumbBox, capTitleNode, capSubNode, clearBtnNode],
            );
            photoCardNodes.push(photoCardSlot);
            this.gallerySpriteNodes.push(thumbSpriteNode);
            this.gallerySprites.push(thumbSpriteNode.getComponent(Sprite2D));
            this.galleryEmptyNodes.push(emptyLblNode);
            this.galleryEmptyLabels.push(emptyLblNode.getComponent(Label2D));
            this.galleryTitleLabels.push(capTitleNode.getComponent(Label2D));
            this.gallerySubLabels.push(capSubNode.getComponent(Label2D));
            this.galleryCardShapes.push(photoCardSlot.getComponent(Shape2D));
            this.galleryClearBtnNodes.push(clearBtnNode);
            this.gallerySlotPhotoIds.push(-1);
            this.galleryBoundPhotoIds.push(-1);
        }

        const galleryGrid = ui.grid({ columns: 3, gap: 10, width: 632, uiLayer: 'hud' }, photoCardNodes);
        const rightDetailCol = ui.panel(
            {
                width: 632,
                padding: 0,
                borderWidth: 0,
                gap: 8,
                direction: 'column',
                color: new Vector4(0, 0, 0, 0),
                uiLayer: 'hud',
            },
            [dossierCard, gallerySubHdr, galleryGrid],
        );
        const bestiaryBodyRow = ui.row({ gap: 14, align: 'start', uiLayer: 'hud' }, [leftSpeciesCol, rightDetailCol]);
        const bestiaryModal = ui.modal(
            {
                title: 'FIELD BESTIARY & PHOTO ALBUM',
                subtitle: 'Spend RP at the Safari Lodge Research Desk for Telephoto Zoom & Ranch Wings',
                titleColor: textGold,
                closeLabel: 'Close [J]',
                width: 924,
                padding: new Vector4(16, 22, 16, 22),
                gap: 10,
                color: glassModalBg,
                borderColor: goldBorder,
                borderWidth: 2,
                cornerRadius: 12,
                cornerStyle: 'chamfered',
                highlightColor: bevelHighlight,
                shadowColor: new Vector4(0, 0, 0, 0.58),
                shadowOffset: new Vector2(0, -10),
                shadowBlur: 28,
                backdropBlur: 16,
                transition: 'scale',
                transitionDuration: 0.16,
                uiLayer: 'hud',
                onClose: (): void => {
                    this.photoCamera?.setBestiaryOpen(false);
                },
            },
            [bestStatsBar, bestiaryBodyRow],
        );
        bestiaryModal.visible = false;

        // =====================================================================
        // 8. BUILD MODE DUAL ROTARY WHEEL (Tools [Q] & Variants [R])
        // =====================================================================
        const wheelHubTitle = ui.label('TOOLS [Q]', { fontSize: 14, fontWeight: 700, color: textGold, dropShadow: true, uiLayer: 'hud' });
        const wheelHubSub = ui.label('Center = Keep Current', { fontSize: 11, color: textCream, uiLayer: 'hud' });
        const wheelHubCard = ui.panel(
            {
                anchor: 'center',
                width: 218,
                height: 54,
                padding: new Vector4(6, 12, 6, 12),
                gap: 2,
                direction: 'column',
                align: 'center',
                justify: 'center',
                color: glassModalBg,
                borderColor: textGold,
                borderWidth: 2,
                cornerRadius: 12,
                cornerStyle: 'chamfered',
                highlightColor: bevelHighlight,
                shadowColor: softShadow,
                shadowOffset: shadowDown,
                shadowBlur: 16,
                backdropBlur: 12,
                uiLayer: 'hud',
            },
            [wheelHubTitle, wheelHubSub],
        );
        wheelHubCard.visible = false;

        this.wheelSlotPanels.length = 0;
        this.wheelSlotLabels.length = 0;
        this.wheelSlotShapes.length = 0;
        this.wheelSlotFlex.length = 0;
        for (let i: number = 0; i < 7; i++) {
            const slotLbl = ui.label(`Slot ${i + 1}`, { fontSize: 13, fontWeight: 600, color: textCream, dropShadow: true, uiLayer: 'hud' });
            const slotCard = ui.panel(
                {
                    anchor: 'center',
                    width: 190,
                    height: 38,
                    padding: new Vector4(4, 10, 4, 10),
                    direction: 'column',
                    align: 'center',
                    justify: 'center',
                    color: glassBg,
                    borderColor: subtleBorder,
                    borderWidth: 1.5,
                    cornerRadius: 10,
                    cornerStyle: 'chamfered',
                    highlightColor: bevelHighlight,
                    shadowColor: softShadow,
                    shadowOffset: shadowDown,
                    shadowBlur: 12,
                    backdropBlur: 10,
                    uiLayer: 'hud',
                },
                [slotLbl],
            );
            slotCard.visible = false;
            owner.addChild(slotCard);
            this.wheelSlotPanels.push(slotCard);
            this.wheelSlotLabels.push(slotLbl.getComponent(Label2D));
            this.wheelSlotShapes.push(slotCard.getComponent(Shape2D));
            this.wheelSlotFlex.push(slotCard.getComponent(FlexLayout2D));
        }

        // Attach anchored HUD elements & modals (z-order: HUD -> Popover -> Wheels -> Modals!)
        owner.addChild(vitalsCard);
        owner.addChild(targetCard);
        owner.addChild(contextPillCard);
        owner.addChild(buildCard);
        owner.addChild(demolishCard);
        owner.addChild(garageCard);
        owner.addChild(photoCard);
        owner.addChild(photoResultCard);
        owner.addChild(tabPopoverCard);
        owner.addChild(wheelHubCard);
        owner.addChild(bestiaryModal);
        owner.addChild(pauseModal);

        // Cache component references
        this.vitalsCard = vitalsCard;
        this.vitalsFlex = vitalsCard.getComponent(FlexLayout2D);
        this.primaryBar = bar1.bar;
        this.primaryBarLabel = bar1.label;
        this.secondaryBarNode = bar2.node;
        this.secondaryBar = bar2.bar;
        this.secondaryBarLabel = bar2.label;

        this.targetPanel = targetCard;
        this.targetNameLabel = targetNameNode.getComponent(Label2D);
        this.targetBar = targetBarObj.bar;
        this.targetBarValueLabel = targetBarObj.label;

        this.contextPillPanel = contextPillCard;
        this.contextBannerNode = ctxBannerNode;
        this.contextBannerLabel = ctxBannerNode.getComponent(Label2D);
        this.contextPromptNode = ctxPromptNode;
        this.contextPromptLabel = ctxPromptNode.getComponent(Label2D);

        this.tabPopoverPanel = tabPopoverCard;
        this.tabModeLabel = tabModeLblNode.getComponent(Label2D);
        this.tabEconomyValueLabel = econTile.valLabel;
        this.tabResearchValueLabel = researchTile.valLabel;
        this.tabSanctuaryValueLabel = sanctTile.valLabel;
        this.tabCargoValueLabel = cargoTile.valLabel;

        this.pauseModal = pauseModal;
        this.pauseGraphicsPane = pauseGraphicsPane;
        this.pauseSoundPane = pauseSoundPane;
        this.pauseControlsPane = pauseControlsPane;
        this.pauseCoopPane = pauseCoopPane;
        this.settingMouseSensLabel = mouseSensRow.valLabel;
        this.settingInvertYLabel = invertYRow.btnLabel;
        this.settingWheelSensLabel = wheelSensRow.valLabel;
        this.settingHaulModeLabel = haulModeRow.btnLabel;
        this.pauseCoopDetailLabel = pauseCoopDetailNode.getComponent(Label2D);

        this.buildPanel = buildCard;
        this.buildTitleLabel = buildTitleNode.getComponent(Label2D);
        this.buildItemsLabel = buildItemsNode.getComponent(Label2D);
        this.buildHintLabel = buildHintNode.getComponent(Label2D);
        this.buildEnclosureLabel = buildEncNode.getComponent(Label2D);
        this.demolishPanel = demolishCard;
        this.demolishTitleLabel = demolishTitleNode.getComponent(Label2D);
        this.demolishTargetLabel = demolishTargetNode.getComponent(Label2D);
        this.demolishHintLabel = demolishHintNode.getComponent(Label2D);
        this.garagePanel = garageCard;
        this.garageTitleLabel = garageTitleNode.getComponent(Label2D);
        this.garageRowALabel = garageRowANode.getComponent(Label2D);
        this.garageRowBLabel = garageRowBNode.getComponent(Label2D);
        this.photoPanel = photoCard;
        this.photoTitleLabel = photoTitleNode.getComponent(Label2D);
        this.photoFocusLabel = photoFocusNode.getComponent(Label2D);
        this.photoHintLabel = photoHintNode.getComponent(Label2D);
        this.photoResultPanel = photoResultCard;
        this.photoResultTitleLabel = photoResTitleNode.getComponent(Label2D);
        this.photoResultDetailLabel = photoResDetailNode.getComponent(Label2D);

        this.bestiaryPanel = bestiaryModal;
        this.bestiaryHeaderLabel = bestStatsBar.getComponent(Label2D);
        this.bestiaryDossierTitleLabel = dossierTitleNode.getComponent(Label2D);
        this.bestiaryDossierStatsLabel = dossierStatsNode.getComponent(Label2D);
        this.bestiaryDossierNotesLabel = dossierNotesNode.getComponent(Label2D);
        this.bestiaryGalleryHdrLabel = gallerySubHdr.getComponent(Label2D);

        this.wheelHubPanel = wheelHubCard;
        this.wheelHubShape = wheelHubCard.getComponent(Shape2D);
        this.wheelHubTitleLabel = wheelHubTitle.getComponent(Label2D);
        this.wheelHubSubLabel = wheelHubSub.getComponent(Label2D);

        this.syncPauseTabs();
    }

    public override update(_dt: number): void {
        const player = this.player;
        if (player === null) return;

        const input = this.node?.scene?.services.find(InputSystem) ?? null;
        const vm = this.vehicleManager;
        const wm = this.worldManager;
        const rb = this.ranchBuild;
        const sm = this.sanctuary;
        const pc = this.photoCamera;
        const cn = this.coopNet;

        const seated: boolean = player.isSeated;
        const inBuild: boolean = rb !== null && rb.isBuildMode;
        const inDemolish: boolean = inBuild && rb !== null && rb.isDemolishMode;
        const inPhoto: boolean = pc !== null && pc.isPhotoMode;
        const inBestiary: boolean = pc !== null && pc.isBestiaryOpen;
        const inGarage: boolean = !inBuild && !inPhoto && !inBestiary && !this.isPauseMenuOpen && sm !== null && sm.inGarageStation;

        // Handle single-press [Esc] cleanly — including when Chromium/Electron Pointer Lock consumes the first Escape!
        const capturingRebind: boolean = input !== null && input.isCapturingRebind;
        const nowLocked: boolean = input !== null && input.isPointerLockedState();
        const pressedEsc: boolean = input !== null && !capturingRebind && input.isKeyPressed('Escape');
        const openingOtherUi: boolean = input !== null
            && (input.isActionPressed('bestiary') || input.isActionPressed('buildMode') || input.isActionPressed('photoMode'));
        const pointerUnlockedByEsc: boolean = this.wasPointerLocked && !nowLocked
            && !inBestiary && !this.isPauseMenuOpen && !openingOtherUi;
        this.wasPointerLocked = nowLocked;

        if (pressedEsc) {
            if (this.isPauseMenuOpen) {
                this.setPauseMenuOpen(false);
            } else if (!this.prevSubOverlayOpen && !inBuild && !inPhoto && !inBestiary) {
                this.setPauseMenuOpen(true);
            }
        } else if (pointerUnlockedByEsc) {
            // Browser ate Escape to exit Pointer Lock: immediately close active sub-mode OR open Pause Menu on 1 press!
            if (inBuild && rb !== null) {
                if (rb.activeWheel !== 'none') {
                    rb.activeWheel = 'none';
                    player.buildWheelOpen = false;
                } else {
                    rb.setBuildMode(false);
                }
            } else if (inPhoto && pc !== null) {
                pc.setPhotoMode(false);
            } else {
                this.setPauseMenuOpen(true);
            }
        }
        this.prevSubOverlayOpen = inBuild || inPhoto || inBestiary;

        // Keep PlayerController uiOverlayOpen synced to Pause Menu OR Bestiary
        player.uiOverlayOpen = this.isPauseMenuOpen || inBestiary;

        const credits: number = rb !== null ? Math.round(rb.saveData.credits) : (wm !== null ? wm.credits : 0);
        const rp: number = pc !== null ? pc.researchPoints : (rb !== null ? Math.round(rb.saveData.researchPoints) : 0);
        const isRanchScene: boolean = rb !== null;

        // =====================================================================
        // 1. TOP-LEFT MINIMAL BARS ONLY (hidden during full-screen Pause/Bestiary)
        // =====================================================================
        if (this.vitalsCard !== null) {
            this.vitalsCard.visible = !this.isPauseMenuOpen && !inBestiary && !inPhoto;
        }
        if (seated && vm?.vehicle !== null && vm?.vehicle !== undefined) {
            const veh = vm.vehicle;
            const fb = vm.flatbed ?? null;
            if (!this.wasSeatedVisual) {
                this.wasSeatedVisual = true;
                if (this.primaryBar !== null) this.primaryBar.fillGradient = this.speedGrad;
                if (this.secondaryBar !== null) this.secondaryBar.fillGradient = this.cargoGrad;
            }
            const redline: number = veh.config.engine.redlineRpm > 1000.0 ? veh.config.engine.redlineRpm : 6600.0;
            const rpmFrac: number = Math.max(0.0, Math.min(1.0, veh.rpm / redline));
            if (this.primaryBar !== null) this.primaryBar.progress = rpmFrac;
            if (this.primaryBarLabel !== null) {
                const surf: string = veh.wheelStates.length > 0 ? veh.wheelStates[0]!.surfaceTag.toUpperCase() : 'DIRT';
                this.primaryBarLabel.text = `${Math.round(veh.speedKph)} km/h  [${veh.gearLabel}]  •  ${surf}`;
            }
            const hasCargo: boolean = fb !== null && fb.hasCargo;
            if (this.secondaryBarNode !== null) this.secondaryBarNode.visible = hasCargo;
            if (this.vitalsFlex !== null) this.vitalsFlex.heightValue = hasCargo ? 64 : 40;
            if (hasCargo && fb !== null) {
                if (this.secondaryBar !== null) {
                    this.secondaryBar.progress = fb.haulMode === 'lively' ? Math.max(0.0, Math.min(1.0, fb.wakeProgress)) : 1.0;
                }
                if (this.secondaryBarLabel !== null) {
                    this.secondaryBarLabel.text = fb.haulMode === 'lively'
                        ? `${fb.loadedName}  •  Stirring ${Math.round(fb.wakeProgress * 100.0)}%`
                        : `${fb.loadedName}  •  Napping`;
                }
            }
        } else {
            if (this.wasSeatedVisual) {
                this.wasSeatedVisual = false;
                if (this.primaryBar !== null) this.primaryBar.fillGradient = this.composureGrad;
                if (this.secondaryBar !== null) this.secondaryBar.fillGradient = this.staminaGrad;
            }
            const hb = player.combat?.hurtbox ?? null;
            const mv = player.movement;
            const comp: number = hb !== null ? Math.round(hb.composure) : 100;
            const maxComp: number = hb !== null ? Math.round(hb.maxComposure) : 100;
            const eng: number = mv !== null ? Math.round(mv.energy) : 100;
            const maxEng: number = mv !== null ? Math.round(mv.maxEnergy) : 100;
            if (this.primaryBar !== null) this.primaryBar.progress = maxComp > 0 ? comp / maxComp : 1.0;
            if (this.primaryBarLabel !== null) this.primaryBarLabel.text = `COMPOSURE  ${comp} / ${maxComp}`;
            if (this.secondaryBarNode !== null) this.secondaryBarNode.visible = true;
            if (this.vitalsFlex !== null) this.vitalsFlex.heightValue = 64;
            if (this.secondaryBar !== null) this.secondaryBar.progress = maxEng > 0 ? eng / maxEng : 1.0;
            if (this.secondaryBarLabel !== null) this.secondaryBarLabel.text = `STAMINA  ${eng} / ${maxEng}`;
        }

        // =====================================================================
        // 2. HOLD [TAB] FIELD & SANCTUARY STATS POPOVER
        // =====================================================================
        const tabHeld: boolean = input !== null && input.isKeyDown('Tab')
            && !this.isPauseMenuOpen && !inBestiary && !inPhoto;
        if (this.tabPopoverPanel !== null) {
            this.tabPopoverPanel.visible = tabHeld;
        }
        if (tabHeld) {
            const seatLabel: string = player.isPassenger
                ? 'PASSENGER TURRET'
                : (seated ? 'DRIVING SAFARI RIG' : 'ON FOOT WRANGLER');
            if (this.tabModeLabel !== null) {
                this.tabModeLabel.text = `${isRanchScene ? 'DINO RANCH VALLEY' : 'WILD MEADOW RESERVE'}  •  ${seatLabel}`;
            }
            if (this.tabEconomyValueLabel !== null) {
                const ypm: number = sm !== null ? Math.round(sm.totalYieldPerMin) : 0;
                this.tabEconomyValueLabel.text = isRanchScene
                    ? `${credits} Cr  •  +${ypm} Cr/min`
                    : `${credits} Cr  •  Secured: ${wm !== null ? wm.deliveredCount : 0}`;
            }
            if (this.tabResearchValueLabel !== null) {
                const zTier: number = pc !== null ? pc.zoomTier : 1;
                const zMax: string = pc !== null ? pc.maxZoom.toFixed(1) : '2.2';
                const pCount: number = pc !== null ? pc.activeSave.photos.length : 0;
                this.tabResearchValueLabel.text = `${rp} RP  •  Lens T${zTier} (${zMax}x)  •  ${pCount} Photos`;
            }
            if (this.tabSanctuaryValueLabel !== null) {
                if (sm !== null && rb !== null) {
                    this.tabSanctuaryValueLabel.text = `${sm.liveDinos.length} Dinos  •  ${Math.round(sm.averageHappiness)}% Happy  •  ${rb.enclosures.length} Pens`;
                } else {
                    const step: number = player.combat?.melee?.comboStep ?? 0;
                    this.tabSanctuaryValueLabel.text = step > 0 ? `Wrangler Combo x${step}` : 'Expedition Active  •  Prod Ready';
                }
            }
            if (this.tabCargoValueLabel !== null) {
                const fb = vm?.flatbed ?? null;
                if (fb !== null && fb.hasCargo) {
                    const modeStr: string = fb.haulMode === 'lively' ? `Stirring ${Math.round(fb.wakeProgress * 100)}%` : 'Napping (Cozy)';
                    this.tabCargoValueLabel.text = `${fb.loadedName} (${Math.round(fb.loadedMassKg)}kg)  •  ${modeStr}`;
                } else {
                    const hMode: string = fb !== null && fb.haulMode === 'cozy' ? 'Cozy' : 'Lively';
                    this.tabCargoValueLabel.text = `Flatbed: Empty  •  Haul: ${hMode}`;
                }
            }
            this.syncCoopPill(this.tabCoopPillLabel, this.tabCoopPillDot, cn);
        }

        // =====================================================================
        // 3. TOP-CENTER TARGET DINOSAUR WRANGLING BAR (context-only)
        // =====================================================================
        const target = player.combat?.lastTargetDino ?? null;
        const showTarget: boolean = !this.isPauseMenuOpen && !inBestiary && !tabHeld
            && target !== null
            && player.combat !== null
            && player.combat.targetDisplayTimer > 0.0
            && target.vitals !== null
            && !target.vitals.isDelivered;
        if (this.targetPanel !== null) {
            this.targetPanel.visible = showTarget;
        }
        if (showTarget && target !== null && target.vitals !== null) {
            const v = target.vitals;
            const wakePct: number = Math.round(v.groundWakeProgress * 100.0);
            const stateTag: string = v.isLoadedOnRig
                ? 'LOADED ON RIG'
                : (v.isFainted ? (wakePct >= 35 ? `STIRRING ${wakePct}%` : 'FAINTED') : (v.snareTimer > 0.0 ? 'SNARED' : 'ACTIVE'));
            const lockPrefix: string = player.combat?.lockedDino === target ? '[LOCKED] ' : '';
            if (this.targetNameLabel !== null) {
                this.targetNameLabel.text = `${lockPrefix}${v.displayName.toUpperCase()}  •  ${stateTag}`;
            }
            if (this.targetBar !== null) {
                const frac: number = v.isFainted
                    ? v.groundWakeProgress
                    : (v.maxStamina > 0.0 ? v.stamina / v.maxStamina : 0.0);
                this.targetBar.progress = Math.max(0.0, Math.min(1.0, frac));
            }
            if (this.targetBarValueLabel !== null) {
                this.targetBarValueLabel.text = v.isFainted
                    ? 'PRESS [E] TO LOAD ONTO RIG'
                    : `${Math.round(v.stamina)} / ${Math.round(v.maxStamina)}`;
            }
        }

        // =====================================================================
        // 4. BOTTOM-CENTER FLOATING CONTEXT-ONLY PILL (invisible when nothing active!)
        // =====================================================================
        let bannerText: string = '';
        if (player.statusBannerTimer > 0.0) {
            bannerText = player.statusBanner;
        } else if (sm !== null && sm.inspectedPenTitle !== '') {
            bannerText = sm.inspectedPenTitle;
        }
        let promptText: string = '';
        if (sm !== null && sm.activeZonePrompt !== '') {
            promptText = sm.activeZonePrompt;
        } else if (wm !== null && wm.returnPrompt !== '') {
            promptText = wm.returnPrompt;
        } else if (player.interaction !== null && player.interaction.promptText !== '') {
            promptText = player.interaction.promptText;
        } else if (sm !== null && sm.inspectedPenDetail !== '') {
            promptText = sm.inspectedPenDetail;
        }

        const hasContext: boolean = bannerText !== '' || promptText !== '';
        const showContextPill: boolean = hasContext && !inBuild && !inPhoto && !inGarage && !inBestiary && !this.isPauseMenuOpen;
        if (this.contextPillPanel !== null) {
            this.contextPillPanel.visible = showContextPill;
        }
        if (showContextPill) {
            const hasBanner: boolean = bannerText !== '';
            const hasPrompt: boolean = promptText !== '';
            if (this.contextBannerNode !== null) this.contextBannerNode.visible = hasBanner;
            if (this.contextBannerLabel !== null) this.contextBannerLabel.text = bannerText;
            if (this.contextPromptNode !== null) this.contextPromptNode.visible = hasPrompt;
            if (this.contextPromptLabel !== null) this.contextPromptLabel.text = promptText;
        }

        // =====================================================================
        // 5. [ESC] PAUSE MENU MODAL UPDATE
        // =====================================================================
        if (this.pauseModal !== null) {
            this.pauseModal.visible = this.isPauseMenuOpen;
            if (this.isPauseMenuOpen) {
                if (input !== null) {
                    if (input.isKeyPressed('Digit1')) this.setPauseTab('settings');
                    else if (input.isKeyPressed('Digit2')) this.setPauseTab('controls');
                    else if (input.isKeyPressed('Digit3')) this.setPauseTab('coop');
                }
                if (this.settingMouseSensLabel !== null) {
                    const pct: number = Math.round((player.mouseOrbitSensitivity / 0.0032) * 100.0);
                    this.settingMouseSensLabel.text = `${pct}%`;
                }
                if (this.settingInvertYLabel !== null) {
                    this.settingInvertYLabel.text = player.invertY ? 'ON (Inverted)' : 'OFF (Standard)';
                }
                if (this.settingWheelSensLabel !== null) {
                    const wPct: number = Math.round((rb !== null ? rb.wheelSensitivity : 0.55) * 100.0);
                    this.settingWheelSensLabel.text = `${wPct}%`;
                }
                if (this.settingHaulModeLabel !== null) {
                    const fb = vm?.flatbed ?? null;
                    this.settingHaulModeLabel.text = fb !== null && fb.haulMode === 'cozy' ? 'Cozy (Relaxed)' : 'Lively (Challenge)';
                }
                this.syncCoopPill(this.pauseCoopStatusLabel, this.pauseCoopDot, cn);
                if (this.pauseCoopDetailLabel !== null && cn !== null) {
                    const rttStr: string = cn.isConnectedCoop ? `  •  Ping: ${Math.round(cn.rttMs)} ms` : '';
                    this.pauseCoopDetailLabel.text = `Direct-Host LAN Co-Op (Host 0.0.0.0:${cn.defaultPort}  |  Join ${cn.joinAddress})${rttStr}`;
                }
            }
        }

        // =====================================================================
        // 6. MODE-CONTEXTUAL STRIPS (Photo, Garage, Build, Demolish)
        // =====================================================================
        if (this.buildPanel !== null) this.buildPanel.visible = inBuild && !inDemolish && !this.isPauseMenuOpen;
        if (this.demolishPanel !== null) this.demolishPanel.visible = inDemolish && !this.isPauseMenuOpen;
        if (this.garagePanel !== null) this.garagePanel.visible = inGarage;
        if (this.photoPanel !== null) {
            this.photoPanel.visible = inPhoto && !this.isPauseMenuOpen;
            if (inPhoto && pc !== null) {
                if (this.photoTitleLabel !== null) {
                    const lensStr: string = `Lens T${pc.zoomTier} (${pc.currentZoom.toFixed(1)}x / ${pc.maxZoom.toFixed(1)}x)`;
                    this.photoTitleLabel.text = `FIRST-PERSON FIELD CAMERA  •  ${lensStr}  •  ${rp} RP`;
                }
                if (this.photoFocusLabel !== null) {
                    if (pc.focusValid) {
                        const spLabel: string = dinoDisplayNameForSpecies(pc.focusSpecies);
                        const herdTag: string = pc.focusHerdCount >= 2 ? `  •  Herd x${pc.focusHerdCount}` : '';
                        this.photoFocusLabel.text = `LOCKED: ${spLabel}  •  ${Math.round(pc.focusDistance)}m${herdTag}  •  Est: [${starString(pc.focusEstStars)}] ${pc.focusEstScore} pts`;
                    } else {
                        this.photoFocusLabel.text = pc.focusHint;
                    }
                }
                if (this.photoHintLabel !== null) {
                    this.photoHintLabel.text = pc.focusValid
                        ? pc.focusHint
                        : '[LMB / Space] Snap  |  [Scroll / Q E] Zoom  |  [RMB / P] Exit';
                }
            }
        }
        if (this.photoResultPanel !== null) {
            const showResult: boolean = !this.isPauseMenuOpen && !inBestiary && !tabHeld
                && pc !== null && pc.resultCardTimer > 0.0 && pc.lastPhotoTitle !== '';
            this.photoResultPanel.visible = showResult;
            if (showResult && pc !== null) {
                if (this.photoResultTitleLabel !== null) {
                    const flashPrefix: string = pc.shutterFlashTimer > 0.0 ? '[SHUTTER SNAP!] ' : '';
                    this.photoResultTitleLabel.text = `${flashPrefix}${pc.lastPhotoTitle}`;
                }
                if (this.photoResultDetailLabel !== null) {
                    this.photoResultDetailLabel.text = pc.lastPhotoDetail;
                }
            }
        }
        if (inGarage && sm !== null) {
            const cfg = sm.getGarageRigConfig();
            const eCost: number = engineUpgradeCost(cfg.engineTier);
            const sCost: number = suspensionUpgradeCost(cfg.suspensionTier);
            const cCost: number = containmentUpgradeCost(cfg.containmentTier);
            const eTxt: string = eCost > 0 ? `T${cfg.engineTier}->T${cfg.engineTier + 1} (${eCost} Cr)` : 'MAX T3';
            const sTxt: string = sCost > 0 ? `T${cfg.suspensionTier}->T${cfg.suspensionTier + 1} (${sCost} Cr)` : 'MAX T3';
            const cTxt: string = cCost > 0 ? `T${cfg.containmentTier}->T${cfg.containmentTier + 1} (${cCost} Cr)` : 'MAX T3';
            if (this.garageTitleLabel !== null) {
                this.garageTitleLabel.text = `SAFARI GARAGE BAY  •  Credits: ${credits} Cr`;
            }
            if (this.garageRowALabel !== null) {
                this.garageRowALabel.text = `[1] Paint: ${rigPaintLabel(cfg.paintIndex)} (Free)   |   [2] Engine: ${eTxt}`;
            }
            if (this.garageRowBLabel !== null) {
                this.garageRowBLabel.text = `[3] Suspension: ${sTxt}   |   [4] Containment: ${cTxt}`;
            }
        }
        if (inDemolish && rb !== null) {
            if (this.demolishTitleLabel !== null) {
                this.demolishTitleLabel.text = 'DEMOLISH MODE [PLACEMENT DISABLED]  •  [X / RMB] Exit';
            }
            if (this.demolishTargetLabel !== null) {
                if (rb.demolishTargetIndex >= 0) {
                    const refundTxt: string = rb.demolishTargetRefund > 0 ? ` (+${rb.demolishTargetRefund} Cr)` : '';
                    this.demolishTargetLabel.text = `TARGET LOCKED: ${rb.demolishTargetLabel}${refundTxt} — Click [LMB] to DELETE`;
                } else {
                    this.demolishTargetLabel.text = 'Move red reticle over any fence, post, or prop';
                }
            }
            if (this.demolishHintLabel !== null) {
                this.demolishHintLabel.text = rb.lastActionTimer > 0.0
                    ? rb.lastActionMessage
                    : '[LMB] Delete Target  |  [X / RMB] Exit Demolish  |  [Z] Undo';
            }
        }
        if (inBuild && !inDemolish && rb !== null) {
            const tool = rb.activeTool;
            const sel = rb.selectedItem;
            const snapTag: string = rb.snapEnabled ? 'SNAP' : 'FREE';
            const camTag: string = rb.isDroneMode ? 'DRONE' : 'WALK';
            if (this.buildTitleLabel !== null) {
                this.buildTitleLabel.text = `BUILD [${tool.shortLabel}]  ${sel.label} (${sel.cost} Cr)  •  ${snapTag} [G]  •  ${camTag} [V]`;
            }
            if (this.buildItemsLabel !== null) {
                const variants = getToolVariantItems(tool);
                const curV: number = rb.toolVariantIndices[rb.activeToolIndex] ?? 0;
                const tokens: string[] = [];
                for (let i: number = 0; i < variants.length; i++) {
                    const it = variants[i]!;
                    const mark: string = i === curV ? '>' : '';
                    tokens.push(`${mark}[${i + 1}] ${it.label}`);
                }
                this.buildItemsLabel.text = `Hold [Q] Tools  |  Hold [R] Variants: ${tokens.join('  ')}`;
            }
            if (this.buildHintLabel !== null) {
                this.buildHintLabel.text = rb.lastActionTimer > 0.0 ? rb.lastActionMessage : rb.placementHint;
            }
            if (this.buildEnclosureLabel !== null) {
                const hov = rb.hoveredEnclosure;
                if (hov !== null) {
                    this.buildEnclosureLabel.text = hov.summaryLine();
                } else if (rb.enclosures.length > 0) {
                    this.buildEnclosureLabel.text = `Active Enclosures: ${rb.enclosures.length}  |  Nearest: ${rb.enclosures[0]!.summaryLine()}`;
                } else {
                    this.buildEnclosureLabel.text = 'Snap 4 fence runs into a loop to form a Dinosaur Enclosure!';
                }
            }
        }

        // =====================================================================
        // 7. [J] INTERACTIVE FIELD BESTIARY & REAL VISUAL PHOTO ALBUM MODAL
        // =====================================================================
        if (this.bestiaryPanel !== null) {
            this.bestiaryPanel.visible = inBestiary && !this.isPauseMenuOpen;
            if (inBestiary && !this.isPauseMenuOpen && pc !== null) {
                const sums = pc.getBestiarySummaries();
                const photoCount: number = pc.activeSave.photos.length;
                if (this.bestiaryHeaderLabel !== null) {
                    this.bestiaryHeaderLabel.text = `Research: ${rp} RP   •   Lens: T${pc.zoomTier} (${pc.maxZoom.toFixed(1)}x)   •   Saved Photos: ${photoCount}`;
                }
                let discoveredCount: number = 0;
                for (let s: number = 0; s < sums.length; s++) {
                    if (sums[s]!.discovered) discoveredCount++;
                }
                for (let t: number = 0; t < this.bestiaryTabKeys.length; t++) {
                    const key: string = this.bestiaryTabKeys[t]!;
                    const btn = this.bestiaryTabButtons[t] ?? null;
                    const lbl = this.bestiaryTabLabels[t] ?? null;
                    if (btn !== null) btn.selected = this.selectedBestiarySpecies === key;
                    if (lbl !== null) {
                        if (key === 'all') {
                            lbl.text = `All Photos (${photoCount})`;
                        } else {
                            let match: BestiarySpeciesSummary | null = null;
                            for (let s: number = 0; s < sums.length; s++) {
                                if (sums[s]!.species === key) { match = sums[s]!; break; }
                            }
                            if (match !== null && match.discovered) {
                                lbl.text = `${match.displayName} [${starString(match.bestStars)}] (${match.photoCount})`;
                            } else {
                                lbl.text = `${dinoDisplayNameForSpecies(key)} [?]`;
                            }
                        }
                    }
                }

                const selKey: string = this.selectedBestiarySpecies;
                if (selKey === 'all') {
                    if (this.bestiaryDossierTitleLabel !== null) {
                        this.bestiaryDossierTitleLabel.text = `SANCTUARY FIELD ALBUM  •  Species Discovered: ${discoveredCount}/${sums.length}`;
                    }
                    if (this.bestiaryDossierStatsLabel !== null) {
                        this.bestiaryDossierStatsLabel.text = `Total Captured Shots: ${photoCount}  •  Research: ${rp} RP  •  Optical Zoom: ${pc.maxZoom.toFixed(1)}x`;
                    }
                    if (this.bestiaryDossierNotesLabel !== null) {
                        this.bestiaryDossierNotesLabel.text = 'Select any dinosaur on the left to inspect its habitat requirements, behavior record & species photos.';
                    }
                    if (this.bestiaryGalleryHdrLabel !== null) {
                        this.bestiaryGalleryHdrLabel.text = 'ALL CAPTURED PHOTOS  (Best Distinct Shots Auto-Framed on Safari Lodge West Wall)';
                    }
                } else {
                    let sum: BestiarySpeciesSummary | null = null;
                    for (let s: number = 0; s < sums.length; s++) {
                        if (sums[s]!.species === selKey) { sum = sums[s]!; break; }
                    }
                    const spName: string = dinoDisplayNameForSpecies(selKey);
                    const minTier: number = dinoMinFenceTier(selKey);
                    const yieldRate: number = dinoCreditsPerMin(selKey);
                    const biomeTxt: string = selKey === 'triceratops'
                        ? 'Red-Rock Mesa (Heavy Herbivore)'
                        : (selKey === 'velociraptor' ? 'Misty Cypress Basin (Pack Carnivore)' : 'Savannah Meadow (Flock Omnivore)');
                    const fieldTip: string = selKey === 'triceratops'
                        ? 'Field Note: Terrific 3-star subjects during dust-kicking charges — reinforce pens to Tier 2 Steel!'
                        : (selKey === 'velociraptor'
                            ? 'Field Note: Fast pack hunters! Snap action poses from the Safari Rig turret or with Bola snares.'
                            : 'Field Note: Curious herd sprinters — photograph them drinking at ponds or grazing together for herd bonuses!');

                    if (this.bestiaryDossierTitleLabel !== null) {
                        this.bestiaryDossierTitleLabel.text = sum !== null && sum.discovered
                            ? `${spName.toUpperCase()}  •  Best: [${starString(sum.bestStars)}] ${sum.bestScore} pts  •  ${sum.photoCount} Photos`
                            : `${spName.toUpperCase()}  •  UNDISCOVERED — Snap a photo with [P] to record!`;
                    }
                    if (this.bestiaryDossierStatsLabel !== null) {
                        const posesTxt: string = sum !== null && sum.behaviors.length > 0 ? sum.behaviors.join(', ') : 'None yet';
                        this.bestiaryDossierStatsLabel.text = `${biomeTxt}  •  Min Fence: T${minTier}  •  Yield: ${yieldRate} Cr/min  •  Poses: ${posesTxt}`;
                    }
                    if (this.bestiaryDossierNotesLabel !== null) {
                        this.bestiaryDossierNotesLabel.text = fieldTip;
                    }
                    if (this.bestiaryGalleryHdrLabel !== null) {
                        this.bestiaryGalleryHdrLabel.text = `${spName.toUpperCase()} CAPTURED PHOTOS`;
                    }
                }

                const galleryPhotos = pc.getGalleryPhotosForSpecies(selKey, this.gallerySprites.length);
                const gVer: number = pc.galleryVersion;
                const needsRebind: boolean = gVer !== this.lastSyncedGalleryUiVersion || selKey !== this.lastSyncedBestiaryFilter;
                if (needsRebind) {
                    this.lastSyncedGalleryUiVersion = gVer;
                    this.lastSyncedBestiaryFilter = selKey;
                }
                for (let i: number = 0; i < this.gallerySprites.length; i++) {
                    const sprNode = this.gallerySpriteNodes[i]!;
                    const spr = this.gallerySprites[i]!;
                    const emptyNode = this.galleryEmptyNodes[i]!;
                    const emptyLbl = this.galleryEmptyLabels[i] ?? null;
                    const titleLbl = this.galleryTitleLabels[i]!;
                    const subLbl = this.gallerySubLabels[i]!;
                    const cardShape = this.galleryCardShapes[i]!;
                    const clearBtn = this.galleryClearBtnNodes[i]!;

                    if (i >= galleryPhotos.length) {
                        this.gallerySlotPhotoIds[i] = -1;
                        clearBtn.visible = false;
                        if (this.galleryBoundPhotoIds[i] !== -1) {
                            spr?.setRuntimeTexture(null);
                            this.galleryBoundPhotoIds[i] = -1;
                        }
                        sprNode.visible = false;
                        emptyNode.visible = true;
                        if (emptyLbl !== null) emptyLbl.text = `Slot ${i + 1} — [P] Snap`;
                        if (titleLbl !== null) titleLbl.text = `Album Slot ${i + 1}`;
                        if (subLbl !== null) subLbl.text = selKey === 'all' ? 'Press [P] to snap' : `No ${dinoDisplayNameForSpecies(selKey)} shot yet`;
                        if (cardShape !== null) cardShape.lineColor.set(0.40, 0.50, 0.58, 0.42);
                        continue;
                    }

                    const entry = galleryPhotos[i]!;
                    this.gallerySlotPhotoIds[i] = entry.id;
                    clearBtn.visible = true;
                    const cap = pc.getPhotoTexture(entry.id);
                    if (cap === null) {
                        pc.ensurePhotoTextureLoaded(entry.id);
                    }
                    if (cap !== null) {
                        if (needsRebind || this.galleryBoundPhotoIds[i] !== entry.id) {
                            spr?.setRuntimeTexture(cap.texture, cap.width, cap.height);
                            this.galleryBoundPhotoIds[i] = entry.id;
                        }
                        sprNode.visible = true;
                        emptyNode.visible = false;
                    } else {
                        if (this.galleryBoundPhotoIds[i] !== -1) {
                            spr?.setRuntimeTexture(null);
                            this.galleryBoundPhotoIds[i] = -1;
                        }
                        sprNode.visible = false;
                        emptyNode.visible = true;
                        if (emptyLbl !== null) {
                            emptyLbl.text = pc.isPhotoMissingFile(entry.id) ? 'No Image (Legacy)' : 'Loading Photo...';
                        }
                    }
                    if (titleLbl !== null) {
                        titleLbl.text = `${dinoDisplayNameForSpecies(entry.species)} [${starString(entry.stars)}] ${Math.round(entry.score)} pts`;
                    }
                    if (subLbl !== null) {
                        subLbl.text = `${entry.behavior} • ${entry.location}`;
                    }
                    if (cardShape !== null) {
                        if (entry.stars >= 3) cardShape.lineColor.set(0.98, 0.80, 0.24, 0.95);
                        else if (entry.stars === 2) cardShape.lineColor.set(0.28, 0.86, 0.72, 0.85);
                        else cardShape.lineColor.set(0.55, 0.66, 0.74, 0.72);
                    }
                }
            }
        }

        // =====================================================================
        // 8. BUILD MODE DUAL ROTARY WHEEL (Tools [Q] / Variants [R])
        // =====================================================================
        const showWheel: boolean = inBuild && !this.isPauseMenuOpen && rb !== null && rb.activeWheel !== 'none';
        if (this.wheelHubPanel !== null) {
            this.wheelHubPanel.visible = showWheel;
        }
        if (showWheel && rb !== null) {
            const labels = rb.getWheelLabels();
            const count: number = Math.min(labels.length, this.wheelSlotPanels.length);
            const hlIdx: number = rb.wheelHighlightIndex;
            const curIdx: number = rb.wheelInitialIndex;
            const inDeadzone: boolean = rb.wheelInDeadzone;
            if (this.wheelHubTitleLabel !== null) {
                this.wheelHubTitleLabel.text = rb.activeWheel === 'tools'
                    ? 'BUILD TOOLS [Q]'
                    : `${rb.activeTool.shortLabel} VARIANTS [R]`;
            }
            if (this.wheelHubSubLabel !== null) {
                const curLabel: string = labels[hlIdx] ?? '';
                this.wheelHubSubLabel.text = inDeadzone
                    ? `Keep: ${curLabel} (Center)`
                    : `Select: ${curLabel}`;
            }
            if (this.wheelHubShape !== null) {
                if (inDeadzone) {
                    this.wheelHubShape.color.set(0.08, 0.13, 0.19, 0.94);
                    this.wheelHubShape.lineColor.set(0.99, 0.82, 0.28, 1.0);
                } else {
                    this.wheelHubShape.color.set(0.05, 0.08, 0.12, 0.90);
                    this.wheelHubShape.lineColor.set(0.28, 0.88, 0.74, 0.90);
                }
            }
            const radiusX: number = count <= 3 ? 215.0 : 240.0;
            const radiusY: number = count <= 3 ? 135.0 : 165.0;
            for (let i: number = 0; i < this.wheelSlotPanels.length; i++) {
                const panel = this.wheelSlotPanels[i]!;
                if (i >= count) {
                    panel.visible = false;
                    continue;
                }
                panel.visible = true;
                const ang: number = (i / count) * Math.PI * 2.0;
                const dx: number = Math.sin(ang) * radiusX;
                const dy: number = Math.cos(ang) * radiusY;
                const flex = this.wheelSlotFlex[i]!;
                if (flex !== null) {
                    flex.inset.set(
                        dx > 0.0 ? dx * 2.0 : 0.0,
                        dy < 0.0 ? -dy * 2.0 : 0.0,
                        dx < 0.0 ? -dx * 2.0 : 0.0,
                        dy > 0.0 ? dy * 2.0 : 0.0,
                    );
                }
                const lbl = this.wheelSlotLabels[i]!;
                if (lbl !== null) {
                    const mark: string = i === curIdx ? '* ' : '';
                    lbl.text = `${mark}[${i + 1}] ${labels[i]!}`;
                }
                const shp = this.wheelSlotShapes[i]!;
                if (shp !== null) {
                    const isAimed: boolean = !inDeadzone && i === hlIdx;
                    const isCurrent: boolean = i === curIdx;
                    const isDel: boolean = rb.activeWheel === 'tools' && i < RANCH_BUILD_TOOLS.length && RANCH_BUILD_TOOLS[i]!.isDemolish;
                    if (isAimed) {
                        shp.color.set(isDel ? 0.36 : 0.12, isDel ? 0.09 : 0.28, isDel ? 0.10 : 0.26, 0.96);
                        shp.lineColor.set(isDel ? 0.98 : 0.28, isDel ? 0.32 : 0.96, isDel ? 0.26 : 0.80, 1.0);
                    } else if (isCurrent) {
                        shp.color.set(0.14, 0.15, 0.10, 0.92);
                        shp.lineColor.set(0.99, 0.82, 0.28, 0.95);
                    } else {
                        shp.color.set(0.06, 0.10, 0.14, 0.84);
                        shp.lineColor.set(isDel ? 0.72 : 0.45, isDel ? 0.28 : 0.56, isDel ? 0.26 : 0.66, 0.68);
                    }
                }
            }
        } else {
            for (let i: number = 0; i < this.wheelSlotPanels.length; i++) {
                this.wheelSlotPanels[i]!.visible = false;
            }
        }
    }

    private syncCoopPill(label: Label2D | null, dot: Shape2D | null, cn: CoopNetworkManager | null): void {
        if (cn === null) {
            if (label !== null) label.text = 'SOLO';
            if (dot !== null) dot.color.set(0.54, 0.64, 0.72, 1.0);
            return;
        }
        if (cn.isConnectedCoop) {
            if (label !== null) label.text = `CO-OP LIVE  •  ${Math.round(cn.rttMs)}ms`;
            if (dot !== null) dot.color.set(0.24, 0.90, 0.56, 1.0);
        } else if (cn.statusBadge !== 'Solo') {
            if (label !== null) label.text = cn.statusBadge.toUpperCase();
            if (dot !== null) dot.color.set(0.98, 0.78, 0.26, 1.0);
        } else {
            if (label !== null) label.text = 'SOLO SESSION';
            if (dot !== null) dot.color.set(0.54, 0.64, 0.72, 1.0);
        }
    }
}
