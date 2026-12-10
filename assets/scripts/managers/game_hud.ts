import { BehaviourComponent } from '@engine/component/behaviour_component';
import { Label2D } from '@engine/component/label_2d';
import { ProgressBar2D } from '@engine/component/progress_bar_2d';
import { Vector4 } from '@engine/math/Vector4';
import { serializable, skipSerialize } from '@engine/metadata/fields';
import type { Node } from '@engine/node/node';
import { UIBuilder } from '@engine/ui/ui_builder';
import type { CoopNetworkManager } from '../net/coop_network_manager';
import { type FieldPhotoCamera, starString } from '../photo/field_photo_camera';
import type { PlayerController } from '../player/player_controller';
import { dinoDisplayNameForSpecies, getItemsInCategory, rigPaintLabel } from '../ranch/ranch_build_types';
import type { RanchBuildSystem } from '../ranch/ranch_build_system';
import {
    type RanchSanctuaryManager,
    containmentUpgradeCost,
    engineUpgradeCost,
    suspensionUpgradeCost,
} from '../ranch/ranch_sanctuary_manager';
import type { VehicleManager } from './vehicle_manager';
import type { WorldManager } from './world_manager';

/**
 * Compact, context-aware Dino Frontier M2 HUD:
 * - Top-left: Mode header (Safari Rig vs On-Foot Wrangler), Credits, Secured Dinos & Haul Mode (H)
 * - Top-center: Target dinosaur stamina/status bar & event toast banners
 * - Bottom-center: Context-sensitive [E] interact prompt + gadget/controls strip
 * - Bottom-right: Vehicle speed/gear/cargo OR On-foot composure & flatbed wake meter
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

    @skipSerialize() private headerLabel: Label2D | null = null;
    @skipSerialize() private controlsLabel: Label2D | null = null;
    @skipSerialize() private targetLabel: Label2D | null = null;
    @skipSerialize() private targetBar: ProgressBar2D | null = null;
    @skipSerialize() private targetPanel: Node | null = null;
    @skipSerialize() private bannerLabel: Label2D | null = null;
    @skipSerialize() private promptLabel: Label2D | null = null;
    @skipSerialize() private bottomCenterPanel: Node | null = null;
    @skipSerialize() private primaryMetricLabel: Label2D | null = null;
    @skipSerialize() private subMetricLabel: Label2D | null = null;
    @skipSerialize() private meterBar: ProgressBar2D | null = null;
    @skipSerialize() private secondaryBarNode: Node | null = null;
    @skipSerialize() private secondaryBar: ProgressBar2D | null = null;
    @skipSerialize() private secondaryLabelNode: Node | null = null;
    @skipSerialize() private secondaryLabel: Label2D | null = null;
    @skipSerialize() private flatbedLabel: Label2D | null = null;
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
    @skipSerialize() private bestiaryPanel: Node | null = null;
    @skipSerialize() private bestiaryHeaderLabel: Label2D | null = null;
    @skipSerialize() private bestiaryRow0Label: Label2D | null = null;
    @skipSerialize() private bestiaryRow1Label: Label2D | null = null;
    @skipSerialize() private bestiaryRow2Label: Label2D | null = null;
    @skipSerialize() private bestiaryFooterLabel: Label2D | null = null;
    @skipSerialize() private coopPanel: Node | null = null;
    @skipSerialize() private coopHeaderLabel: Label2D | null = null;
    @skipSerialize() private coopRow0Label: Label2D | null = null;
    @skipSerialize() private coopRow1Label: Label2D | null = null;
    @skipSerialize() private coopRow2Label: Label2D | null = null;

    public override start(): void {
        const owner = this.node;
        if (owner === null) return;

        const ui = new UIBuilder();
        const cardBg = new Vector4(0.08, 0.11, 0.15, 0.84);
        const cardBorder = new Vector4(0.84, 0.66, 0.28, 0.85);
        const textCream = new Vector4(0.97, 0.94, 0.86, 1.0);
        const textMuted = new Vector4(0.74, 0.82, 0.88, 1.0);
        const textGold = new Vector4(0.99, 0.82, 0.28, 1.0);
        const textTeal = new Vector4(0.24, 0.88, 0.74, 1.0);
        const textCoral = new Vector4(0.98, 0.50, 0.30, 1.0);

        const headerNode = ui.label('DINO FRONTIER | Credits: 0 | Secured: 0 | Haul: LIVELY (H)', { fontSize: 16, color: textCream });
        const controlsNode = ui.label('[E] Dismount | WASD Drive | Space Drift | F Boost | 1-5 Presets', { fontSize: 13, color: textMuted });

        const topLeftCard = ui.panel(
            {
                anchor: 'top-left',
                width: 860,
                inset: new Vector4(16, 16, 0, 0),
                padding: new Vector4(10, 14, 10, 14),
                gap: 4,
                direction: 'column',
                color: cardBg,
                borderColor: cardBorder,
                borderWidth: 2,
                cornerRadius: 10,
                uiLayer: 'hud',
            },
            [headerNode, controlsNode],
        );

        const targetLblNode = ui.label('Velociraptor — Stamina 95 / 95', { fontSize: 15, color: textGold });
        const targetBarNode = ui.progress({
            width: 340,
            height: 12,
            cornerRadius: 5,
            trackColor: new Vector4(0.16, 0.20, 0.25, 1.0),
            fillColor: textTeal,
        });
        const targetCard = ui.panel(
            {
                anchor: 'top-center',
                width: 380,
                inset: new Vector4(16, 0, 0, 0),
                padding: new Vector4(8, 14, 8, 14),
                gap: 4,
                direction: 'column',
                color: cardBg,
                borderColor: textTeal,
                borderWidth: 2,
                cornerRadius: 10,
                uiLayer: 'hud',
            },
            [targetLblNode, targetBarNode],
        );
        targetCard.visible = false;

        const bannerNode = ui.label('', { fontSize: 16, color: textGold });
        const promptNode = ui.label('', { fontSize: 18, color: textCream });
        const bottomCenter = ui.panel(
            {
                anchor: 'bottom-center',
                width: 640,
                inset: new Vector4(0, 0, 18, 0),
                padding: new Vector4(8, 14, 8, 14),
                gap: 4,
                direction: 'column',
                align: 'center',
                color: new Vector4(0.08, 0.11, 0.15, 0.72),
                borderColor: new Vector4(0.84, 0.66, 0.28, 0.55),
                borderWidth: 1,
                cornerRadius: 10,
                uiLayer: 'hud',
            },
            [bannerNode, promptNode],
        );

        const primaryNode = ui.label('0 km/h', { fontSize: 24, color: textCream });
        const meterNode = ui.progress({
            width: 280,
            height: 12,
            cornerRadius: 5,
            trackColor: new Vector4(0.18, 0.14, 0.16, 1.0),
            fillColor: new Vector4(0.92, 0.30, 0.28, 1.0), // Red/Coral for Composure (or RPM when driving)
        });
        const secLabelNode = ui.label('Stamina 100/100', { fontSize: 14, color: new Vector4(0.42, 0.94, 0.56, 1.0) });
        const secBarNode = ui.progress({
            width: 280,
            height: 11,
            cornerRadius: 5,
            trackColor: new Vector4(0.14, 0.20, 0.16, 1.0),
            fillColor: new Vector4(0.24, 0.84, 0.42, 1.0), // Crisp Green for Wrangler Stamina!
        });
        const subNode = ui.label('A 1 | Safari Tier 1 | GRASS', { fontSize: 13, color: textMuted });
        const flatbedNode = ui.label('Flatbed: Empty', { fontSize: 13, color: textCoral });

        const bottomRightCard = ui.panel(
            {
                anchor: 'bottom-right',
                width: 320,
                inset: new Vector4(0, 0, 18, 18),
                padding: new Vector4(10, 14, 10, 14),
                gap: 4,
                direction: 'column',
                color: cardBg,
                borderColor: cardBorder,
                borderWidth: 2,
                cornerRadius: 10,
                uiLayer: 'hud',
            },
            [primaryNode, meterNode, secLabelNode, secBarNode, subNode, flatbedNode],
        );

        const buildTitleNode = ui.label('BUILD TABLET [FENCES] | Grid Snap: ON', { fontSize: 15, color: textGold });
        const buildItemsNode = ui.label('[1] T1 Fence  [2] T1 Gate  [3] T2 Fence', { fontSize: 13, color: textCream });
        const buildHintNode = ui.label('Click / Enter to place | X / RMB Demolish | Z Undo', { fontSize: 13, color: textTeal });
        const buildEncNode = ui.label('Enclosures: 1 Active', { fontSize: 13, color: textMuted });
        const buildCard = ui.panel(
            {
                anchor: 'bottom-center',
                width: 680,
                inset: new Vector4(0, 0, 18, 0),
                padding: new Vector4(10, 14, 10, 14),
                gap: 4,
                direction: 'column',
                align: 'center',
                color: cardBg,
                borderColor: textTeal,
                borderWidth: 2,
                cornerRadius: 10,
                uiLayer: 'hud',
            },
            [buildTitleNode, buildItemsNode, buildHintNode, buildEncNode],
        );
        buildCard.visible = false;

        const demolishTitleNode = ui.label('DEMOLISH MODE [NO PLACEMENT] — Press [X] or [RMB] to Exit', { fontSize: 16, color: textCoral });
        const demolishTargetNode = ui.label('Aim at any fence, post, or prop to highlight & delete', { fontSize: 14, color: textCream });
        const demolishHintNode = ui.label('[LMB / Enter] DELETE Highlighted Piece (100% Refund) | [Z] Undo | [1-7] Back to Build', { fontSize: 13, color: textGold });
        const demolishCard = ui.panel(
            {
                anchor: 'bottom-center',
                width: 680,
                inset: new Vector4(0, 0, 18, 0),
                padding: new Vector4(10, 14, 10, 14),
                gap: 4,
                direction: 'column',
                align: 'center',
                color: new Vector4(0.18, 0.07, 0.08, 0.90),
                borderColor: new Vector4(0.98, 0.28, 0.24, 0.96),
                borderWidth: 2,
                cornerRadius: 10,
                uiLayer: 'hud',
            },
            [demolishTitleNode, demolishTargetNode, demolishHintNode],
        );
        demolishCard.visible = false;

        // Phase 3D Safari Garage Bay Upgrade & Paint Station Card (Gold/Teal)
        const garageTitleNode = ui.label('SAFARI GARAGE BAY — LIVE RIG UPGRADES & PAINT', { fontSize: 15, color: textGold });
        const garageRowANode = ui.label('[1] Paint: Safari Sand (Free)   |   [2] Engine T1 -> T2 (450 Cr)', { fontSize: 14, color: textCream });
        const garageRowBNode = ui.label('[3] Suspension T1 -> T2 (400 Cr)   |   [4] Containment T1 -> T2 (350 Cr)', { fontSize: 14, color: textTeal });
        const garageCard = ui.panel(
            {
                anchor: 'bottom-center',
                width: 680,
                inset: new Vector4(0, 0, 18, 0),
                padding: new Vector4(10, 14, 10, 14),
                gap: 4,
                direction: 'column',
                align: 'center',
                color: new Vector4(0.08, 0.12, 0.16, 0.92),
                borderColor: new Vector4(0.96, 0.78, 0.28, 0.94),
                borderWidth: 2,
                cornerRadius: 10,
                uiLayer: 'hud',
            },
            [garageTitleNode, garageRowANode, garageRowBNode],
        );
        garageCard.visible = false;

        // Phase 3E Field Photo Viewfinder HUD Card (bottom-center while [P] Photo Mode is active)
        const photoTitleNode = ui.label('FIELD CAMERA [1.0x / 2.2x T1]  |  [LMB / Space] Snap  |  [Q/E] Zoom  |  [P] Exit', { fontSize: 15, color: textTeal });
        const photoFocusNode = ui.label('AUTOFOCUS: Aim at any dinosaur to frame a shot...', { fontSize: 16, color: textGold });
        const photoHintNode = ui.label('Closer framing, active behaviors (Drinking/Grazing/Charging) & herds award more RP!', { fontSize: 13, color: textCream });
        const photoCard = ui.panel(
            {
                anchor: 'bottom-center',
                width: 720,
                inset: new Vector4(0, 0, 18, 0),
                padding: new Vector4(10, 14, 10, 14),
                gap: 4,
                direction: 'column',
                align: 'center',
                color: new Vector4(0.05, 0.09, 0.12, 0.88),
                borderColor: textTeal,
                borderWidth: 2,
                cornerRadius: 10,
                uiLayer: 'hud',
            },
            [photoTitleNode, photoFocusNode, photoHintNode],
        );
        photoCard.visible = false;

        // Phase 3E Instant Photo Score & Shutter Toast (top-center)
        const photoResTitleNode = ui.label('PHOTO CAPTURED!', { fontSize: 16, color: textGold });
        const photoResDetailNode = ui.label('+40 RP | Pinned to Safari Lodge West Wall Gallery!', { fontSize: 13, color: textCream });
        const photoResultCard = ui.panel(
            {
                anchor: 'top-center',
                width: 740,
                inset: new Vector4(104, 0, 0, 0),
                padding: new Vector4(10, 16, 10, 16),
                gap: 4,
                direction: 'column',
                align: 'center',
                color: new Vector4(0.10, 0.14, 0.18, 0.94),
                borderColor: textGold,
                borderWidth: 2,
                cornerRadius: 10,
                uiLayer: 'hud',
            },
            [photoResTitleNode, photoResDetailNode],
        );
        photoResultCard.visible = false;

        // Phase 3E Field Bestiary & Research Log Overlay ([J] anytime)
        const bestHdrNode = ui.label('FIELD BESTIARY & PHOTO ALBUM  |  Research: 0 RP  |  Lens: T1 (2.2x)', { fontSize: 17, color: textGold });
        const bestRow0Node = ui.label('Gallimimus   |  UNDISCOVERED', { fontSize: 15, color: textCream });
        const bestRow1Node = ui.label('Triceratops  |  UNDISCOVERED', { fontSize: 15, color: textCream });
        const bestRow2Node = ui.label('Velociraptor |  UNDISCOVERED', { fontSize: 15, color: textCream });
        const bestFtrNode = ui.label('Spend RP at the Safari Lodge Research Desk for Telephoto Zoom & Ranch Wings!  |  [J] Close', { fontSize: 13, color: textTeal });
        const bestiaryCard = ui.panel(
            {
                anchor: 'center',
                width: 740,
                padding: new Vector4(16, 20, 16, 20),
                gap: 8,
                direction: 'column',
                color: new Vector4(0.06, 0.09, 0.13, 0.94),
                borderColor: cardBorder,
                borderWidth: 2,
                cornerRadius: 12,
                uiLayer: 'hud',
            },
            [bestHdrNode, bestRow0Node, bestRow1Node, bestRow2Node, bestFtrNode],
        );
        bestiaryCard.visible = false;

        // Milestone 4 Direct-Host LAN Co-Op Lobby Panel ([N] anytime)
        const coopHdrNode = ui.label('DIRECT-HOST LAN CO-OP  |  Status: Solo', { fontSize: 17, color: textGold });
        const coopR0Node = ui.label('[1] Host LAN Co-Op (0.0.0.0:7777 — Partner joins your Ranch & Expeditions!)', { fontSize: 15, color: textCream });
        const coopR1Node = ui.label('[2] Join LAN Host (ws://127.0.0.1:7777)', { fontSize: 15, color: textTeal });
        const coopR2Node = ui.label('[3] Disconnect & Return to Solo   |   [V] Switch Driver/Passenger Seat   |   [N/Esc] Close', { fontSize: 13, color: textMuted });
        const coopCard = ui.panel(
            {
                anchor: 'center',
                width: 720,
                padding: new Vector4(16, 20, 16, 20),
                gap: 8,
                direction: 'column',
                color: new Vector4(0.06, 0.10, 0.14, 0.94),
                borderColor: textTeal,
                borderWidth: 2,
                cornerRadius: 12,
                uiLayer: 'hud',
            },
            [coopHdrNode, coopR0Node, coopR1Node, coopR2Node],
        );
        coopCard.visible = false;

        // Add each anchored HUD card directly under the screen-space HudController so each corner anchors independently!
        owner.addChild(topLeftCard);
        owner.addChild(targetCard);
        owner.addChild(bottomCenter);
        owner.addChild(bottomRightCard);
        owner.addChild(buildCard);
        owner.addChild(demolishCard);
        owner.addChild(garageCard);
        owner.addChild(photoCard);
        owner.addChild(photoResultCard);
        owner.addChild(bestiaryCard);
        owner.addChild(coopCard);

        this.headerLabel = headerNode.getComponent(Label2D);
        this.controlsLabel = controlsNode.getComponent(Label2D);
        this.targetLabel = targetLblNode.getComponent(Label2D);
        this.targetBar = targetBarNode.getComponent(ProgressBar2D);
        this.targetPanel = targetCard;
        this.bannerLabel = bannerNode.getComponent(Label2D);
        this.promptLabel = promptNode.getComponent(Label2D);
        this.bottomCenterPanel = bottomCenter;
        this.primaryMetricLabel = primaryNode.getComponent(Label2D);
        this.subMetricLabel = subNode.getComponent(Label2D);
        this.meterBar = meterNode.getComponent(ProgressBar2D);
        this.secondaryLabelNode = secLabelNode;
        this.secondaryLabel = secLabelNode.getComponent(Label2D);
        this.secondaryBarNode = secBarNode;
        this.secondaryBar = secBarNode.getComponent(ProgressBar2D);
        this.flatbedLabel = flatbedNode.getComponent(Label2D);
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
        this.bestiaryPanel = bestiaryCard;
        this.bestiaryHeaderLabel = bestHdrNode.getComponent(Label2D);
        this.bestiaryRow0Label = bestRow0Node.getComponent(Label2D);
        this.bestiaryRow1Label = bestRow1Node.getComponent(Label2D);
        this.bestiaryRow2Label = bestRow2Node.getComponent(Label2D);
        this.bestiaryFooterLabel = bestFtrNode.getComponent(Label2D);
        this.coopPanel = coopCard;
        this.coopHeaderLabel = coopHdrNode.getComponent(Label2D);
        this.coopRow0Label = coopR0Node.getComponent(Label2D);
        this.coopRow1Label = coopR1Node.getComponent(Label2D);
        this.coopRow2Label = coopR2Node.getComponent(Label2D);
    }

    public override update(_dt: number): void {
        const player = this.player;
        const vm = this.vehicleManager;
        const wm = this.worldManager;
        if (player === null) return;

        const seated: boolean = player.isSeated;
        const isPassenger: boolean = player.isPassenger;
        const rb = this.ranchBuild;
        const sm = this.sanctuary;
        const pc = this.photoCamera;
        const cn = this.coopNet;
        const inPhoto: boolean = pc !== null && pc.isPhotoMode;
        const inBestiary: boolean = pc !== null && pc.isBestiaryOpen;
        const inCoopMenu: boolean = cn !== null && cn.isLobbyMenuOpen;
        const inBuild: boolean = !inPhoto && !inCoopMenu && rb !== null && rb.isBuildMode;
        const inGarage: boolean = !inBuild && !inPhoto && !inCoopMenu && sm !== null && sm.inGarageStation;
        const credits: number = rb !== null ? Math.round(rb.credits) : (wm !== null ? wm.credits : 0);
        const rp: number = pc !== null ? pc.researchPoints : 0;
        const delivered: number = wm !== null ? wm.deliveredCount : 0;
        const haulTag: string = vm?.flatbed?.haulMode === 'cozy' ? 'COZY' : 'LIVELY';
        const coopTag: string = (cn !== null && cn.role !== 0)
            ? ` | ${cn.statusBadge}${cn.isConnectedCoop ? ` (${Math.round(cn.rttMs)}ms)` : ''}`
            : '';

        if (this.headerLabel !== null) {
            if (rb !== null) {
                const modeLabel: string = inPhoto
                    ? 'FIELD CAMERA'
                    : (inBuild
                        ? (rb.isDemolishMode
                            ? (rb.isDroneMode ? 'DEMOLISH: DRONE' : 'DEMOLISH MODE')
                            : (rb.isDroneMode ? 'BUILD: DRONE CAM' : 'BUILD: WALK'))
                        : (inGarage ? 'GARAGE BAY' : (isPassenger ? 'PASSENGER MOUNT' : (seated ? 'RANCH RIG' : 'RANCH ON FOOT'))));
                const dinoTag: string = sm !== null && sm.liveDinos.length > 0
                    ? ` | Dinos: ${sm.liveDinos.length}`
                    : ' | Dinos: 0';
                this.headerLabel.text = `DINO RANCH [${modeLabel}] | Cr: ${credits} | RP: ${rp}${dinoTag}${coopTag}`;
            } else {
                const modeLabel: string = inPhoto
                    ? 'FIELD CAMERA'
                    : (isPassenger ? 'PASSENGER TURRET' : (seated ? 'SAFARI RIG' : 'ON FOOT'));
                this.headerLabel.text = `DINO FRONTIER [${modeLabel}] | Cr: ${credits} | RP: ${rp} | Secured: ${delivered}${coopTag}`;
            }
        }

        if (this.controlsLabel !== null) {
            if (inPhoto) {
                this.controlsLabel.text = '[LMB / Space / Enter] Snap Photo | [Q/E or Up/Down] Optical Zoom | [J] Bestiary | [P / Esc] Exit Camera';
            } else if (inBuild && rb !== null) {
                if (rb.isDemolishMode) {
                    this.controlsLabel.text = '[LMB/Enter] DELETE Target | [X/RMB] Exit Demolish | [Tab] Drone Cam | [Z] Undo | [1-7] Back to Build';
                } else {
                    this.controlsLabel.text = rb.isDroneMode
                        ? '[Tab] Walk | WASD Pan | Q/E Yaw | Shift/V Alt | [C] Cat | [1-7] Item | [LMB] Place | [X] Demolish Mode | [Z] Undo'
                        : '[Tab] Drone | [C] Cat | [1-7] Item | [G] Snap | [R] Rot | [LMB] Place | [X] Demolish Mode | [Z] Undo | [B] Close';
                }
            } else if (inGarage) {
                this.controlsLabel.text = 'GARAGE BAY: [1] Cycle Paint | [2] Engine Upgrade | [3] Suspension Upgrade | [4] Containment Upgrade';
            } else if (isPassenger) {
                this.controlsLabel.text = 'PASSENGER TURRET: [P] Photo | [Q/LMB] Bolas | [G] Lure | [T] Trap | [V] Driver Seat | [E] Dismount | [N] Co-Op';
            } else if (seated) {
                this.controlsLabel.text = rb !== null
                    ? '[E] Dismount | [V] Passenger | [P] Photo | [J] Bestiary | [N] LAN Co-Op | [U] Interact'
                    : '[E] Dismount | [V] Passenger | [P] Photo | [J] Bestiary | [N] LAN Co-Op | WASD Drive | Space Drift';
            } else if (rb !== null) {
                this.controlsLabel.text = '[B] Build | [P] Photo | [J] Bestiary | [N] LAN Co-Op | [E] Board Rig | [U] Interact (Desk/Bunk/Pad/Gate)';
            } else {
                const g = player.combat?.gadgets ?? null;
                const qTxt: string = g !== null && g.bolaCooldownTimer > 0.05 ? `${g.bolaCooldownTimer.toFixed(1)}s` : 'RDY';
                const gTxt: string = g !== null && g.lureCooldownTimer > 0.05 ? `${g.lureCooldownTimer.toFixed(1)}s` : 'RDY';
                const tTxt: string = g !== null && g.trapCooldownTimer > 0.05 ? `${g.trapCooldownTimer.toFixed(1)}s` : 'RDY';
                const lockTag: string = player.combat?.lockedDino !== null ? 'LOCKED' : 'Tab';
                this.controlsLabel.text = `LMB/RMB | C Dodge | Lock(${lockTag}) | Q(${qTxt}) G(${gTxt}) T(${tTxt}) | [P] Photo | [J] Bestiary | [N] Co-Op`;
            }
        }

        // Phase 3C Ranch Build Tablet / Demolish Mode / Phase 3D Garage Station / Phase 3E Photo Viewfinder — ZERO overlap!
        const inDemolish: boolean = inBuild && rb !== null && rb.isDemolishMode;
        if (this.bottomCenterPanel !== null) {
            this.bottomCenterPanel.visible = !inBuild && !inGarage && !inPhoto;
        }
        if (this.buildPanel !== null) {
            this.buildPanel.visible = inBuild && !inDemolish;
        }
        if (this.demolishPanel !== null) {
            this.demolishPanel.visible = inDemolish;
        }
        if (this.garagePanel !== null) {
            this.garagePanel.visible = inGarage;
        }
        if (this.photoPanel !== null) {
            this.photoPanel.visible = inPhoto;
        }
        if (inPhoto && pc !== null) {
            if (this.photoTitleLabel !== null) {
                this.photoTitleLabel.text = `FIELD CAMERA [${pc.currentZoom.toFixed(1)}x / ${pc.maxZoom.toFixed(1)}x Tier ${pc.zoomTier}]  |  [LMB / Space] Snap  |  [Q/E] Zoom  |  [P] Exit`;
            }
            if (this.photoFocusLabel !== null) {
                if (pc.focusValid) {
                    const herdTag: string = pc.focusHerdCount >= 2 ? ` (+${pc.focusHerdCount - 1} Herd)` : '';
                    this.photoFocusLabel.text = `AUTOFOCUS: ${dinoDisplayNameForSpecies(pc.focusSpecies)} [${pc.focusBehavior}]${herdTag} ${Math.round(pc.focusDistance)}m — Est ${starString(pc.focusEstStars)} (${pc.focusEstScore} pts)`;
                } else {
                    this.photoFocusLabel.text = `AUTOFOCUS: ${pc.focusHint}`;
                }
            }
            if (this.photoHintLabel !== null) {
                this.photoHintLabel.text = pc.focusValid
                    ? 'Subject crisp & unobstructed — Press [LMB], [Space], or [Enter] to snap!'
                    : 'Zoom in with [E] / [Up] and center a dinosaur in view for higher stars & Research Points!';
            }
        }
        if (this.photoResultPanel !== null) {
            const showResult: boolean = pc !== null && pc.resultCardTimer > 0.0 && pc.lastPhotoTitle !== '';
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
        if (this.bestiaryPanel !== null) {
            this.bestiaryPanel.visible = inBestiary && !inCoopMenu;
            if (inBestiary && !inCoopMenu && pc !== null) {
                const sums = pc.getBestiarySummaries();
                const photoCount: number = pc.activeSave.photos.length;
                if (this.bestiaryHeaderLabel !== null) {
                    this.bestiaryHeaderLabel.text = `FIELD BESTIARY & ALBUM  |  Research: ${rp} RP  |  Lens: T${pc.zoomTier} (${pc.maxZoom.toFixed(1)}x)  |  Photos: ${photoCount}`;
                }
                const rowLabels: (Label2D | null)[] = [this.bestiaryRow0Label, this.bestiaryRow1Label, this.bestiaryRow2Label];
                for (let i: number = 0; i < rowLabels.length; i++) {
                    const lbl = rowLabels[i]!;
                    if (lbl === null || i >= sums.length) continue;
                    const s = sums[i]!;
                    if (s.discovered) {
                        const behTxt: string = s.behaviors.length > 0 ? s.behaviors.join(', ') : 'Roaming';
                        lbl.text = `${s.displayName}  |  ${starString(s.bestStars)}  |  Best: ${s.bestScore} pts  |  Photos: ${s.photoCount}  |  Poses: ${behTxt}`;
                    } else {
                        lbl.text = `${s.displayName}  |  UNDISCOVERED — Press [P] to photograph in the Ranch or Wild Reserve!`;
                    }
                }
                if (this.bestiaryFooterLabel !== null) {
                    this.bestiaryFooterLabel.text = 'Spend RP at the Safari Lodge Research Desk for Telephoto Zoom & Expansion Wings!  |  [J] / [Esc] Close';
                }
            }
        }
        if (this.coopPanel !== null) {
            this.coopPanel.visible = inCoopMenu;
            if (inCoopMenu && cn !== null) {
                const rttTxt: string = cn.isConnectedCoop ? ` | Ping: ${Math.round(cn.rttMs)}ms` : '';
                if (this.coopHeaderLabel !== null) {
                    this.coopHeaderLabel.text = `DIRECT-HOST LAN CO-OP  |  ${cn.statusBadge}${rttTxt}`;
                }
                if (this.coopRow0Label !== null) {
                    this.coopRow0Label.text = `[1] Host LAN Co-Op (0.0.0.0:${cn.defaultPort} — $0 Server Cost, Partner Joins Your World!)`;
                }
                if (this.coopRow1Label !== null) {
                    this.coopRow1Label.text = `[2] Join LAN Host (${cn.joinAddress})`;
                }
                if (this.coopRow2Label !== null) {
                    this.coopRow2Label.text = '[3] Disconnect / Solo   |   [V] Driver/Passenger Seat   |   [N] / [Esc] Close';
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
                this.garageTitleLabel.text = `SAFARI GARAGE BAY — Credits: ${credits} | Live Upgrades & Paint`;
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
                this.demolishTitleLabel.text = 'DEMOLISH MODE [PLACEMENT DISABLED] — Press [X] or [RMB] to Exit';
            }
            if (this.demolishTargetLabel !== null) {
                if (rb.demolishTargetIndex >= 0) {
                    const refundTxt: string = rb.demolishTargetRefund > 0 ? ` (+${rb.demolishTargetRefund} Cr)` : '';
                    this.demolishTargetLabel.text = `TARGET LOCKED: ${rb.demolishTargetLabel}${refundTxt} — Click [LMB / Enter] to DELETE!`;
                } else {
                    this.demolishTargetLabel.text = 'No piece in range — move red reticle over any fence, post, or prop';
                }
            }
            if (this.demolishHintLabel !== null) {
                this.demolishHintLabel.text = rb.lastActionTimer > 0.0
                    ? rb.lastActionMessage
                    : '[LMB/Enter] Delete Target | [X/RMB] Exit Demolish | [Z] Undo | [1-7] Back to Build';
            }
        }
        if (inBuild && !inDemolish && rb !== null) {
            const cat: string = rb.activeCategory;
            const sel = rb.selectedItem;
            const snapTag: string = rb.snapEnabled ? 'ON' : 'FREE';
            const camTag: string = rb.isDroneMode ? 'DRONE' : 'WALK';
            if (this.buildTitleLabel !== null) {
                this.buildTitleLabel.text = `BUILD TABLET [${cat.toUpperCase()}] | ${sel.label} (${sel.cost} Cr) | Snap:${snapTag} | Cam:${camTag}`;
            }
            if (this.buildItemsLabel !== null) {
                const items = getItemsInCategory(cat);
                const tokens: string[] = [];
                for (let i: number = 0; i < items.length; i++) {
                    const it = items[i]!;
                    const mark: string = i === rb.activeItemIndex ? '>' : '';
                    tokens.push(`${mark}[${i + 1}]${it.label.split(' ')[0]}`);
                }
                this.buildItemsLabel.text = tokens.join('  ');
            }
            if (this.buildHintLabel !== null) {
                this.buildHintLabel.text = rb.lastActionTimer > 0.0 ? rb.lastActionMessage : rb.placementHint;
            }
            if (this.buildEnclosureLabel !== null) {
                const hov = rb.hoveredEnclosure;
                if (hov !== null) {
                    this.buildEnclosureLabel.text = hov.summaryLine();
                } else if (rb.enclosures.length > 0) {
                    this.buildEnclosureLabel.text = `Active Enclosures: ${rb.enclosures.length} | Nearest: ${rb.enclosures[0]!.summaryLine()}`;
                } else {
                    this.buildEnclosureLabel.text = 'No closed pens yet — snap 4 fence runs into a loop to form an enclosure!';
                }
            }
        }

        // Active target dinosaur stamina bar
        const target = player.combat?.lastTargetDino ?? null;
        const showTarget: boolean = target !== null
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
            const faintTag: string = wakePct >= 35
                ? `FAINTED (STIRRING ${wakePct}%) — PRESS E TO LOAD!`
                : 'FAINTED — PRESS E TO LOAD!';
            const stateTag: string = v.isLoadedOnRig
                ? 'LOADED ON RIG'
                : (v.isFainted ? faintTag : (v.snareTimer > 0.0 ? 'SNARED!' : 'ACTIVE'));
            const lockPrefix: string = player.combat?.lockedDino === target ? '[LOCKED] ' : '';
            if (this.targetLabel !== null) {
                this.targetLabel.text = `${lockPrefix}${v.displayName} [${stateTag}] ${Math.round(v.stamina)}/${Math.round(v.maxStamina)}`;
            }
            if (this.targetBar !== null) {
                const frac: number = v.isFainted
                    ? v.groundWakeProgress
                    : (v.maxStamina > 0.0 ? v.stamina / v.maxStamina : 0.0);
                this.targetBar.progress = frac < 0.0 ? 0.0 : (frac > 1.0 ? 1.0 : frac);
            }
        }

        // Banner & context interact prompt (Sanctuary Pen Status, Zone Prompts, or Expedition Return Pad!)
        if (this.bannerLabel !== null) {
            if (player.statusBannerTimer > 0.0) {
                this.bannerLabel.text = player.statusBanner;
            } else if (sm !== null && sm.inspectedPenTitle !== '') {
                this.bannerLabel.text = sm.inspectedPenTitle;
            } else {
                this.bannerLabel.text = '';
            }
        }
        if (this.promptLabel !== null) {
            if (sm !== null && sm.activeZonePrompt !== '') {
                this.promptLabel.text = sm.activeZonePrompt;
            } else if (wm !== null && wm.returnPrompt !== '') {
                this.promptLabel.text = wm.returnPrompt;
            } else if (player.interaction !== null && player.interaction.promptText !== '') {
                this.promptLabel.text = player.interaction.promptText;
            } else if (sm !== null && sm.inspectedPenDetail !== '') {
                this.promptLabel.text = sm.inspectedPenDetail;
            } else {
                this.promptLabel.text = '';
            }
        }

        // Bottom-right card: Safari Rig telemetry OR Dual Composure (Red) + Stamina (Green) bars on foot!
        if (seated && vm?.vehicle !== null && vm?.vehicle !== undefined) {
            const veh = vm.vehicle;
            if (this.secondaryLabelNode !== null) this.secondaryLabelNode.visible = false;
            if (this.secondaryBarNode !== null) this.secondaryBarNode.visible = false;
            if (this.primaryMetricLabel !== null) {
                this.primaryMetricLabel.text = `${Math.round(veh.speedKph)} km/h   [${veh.gearLabel}]`;
            }
            if (this.meterBar !== null) {
                const redline: number = veh.config.engine.redlineRpm > 1000.0 ? veh.config.engine.redlineRpm : 6600.0;
                const frac: number = veh.rpm / redline;
                this.meterBar.progress = frac < 0.0 ? 0.0 : (frac > 1.0 ? 1.0 : frac);
            }
            if (this.subMetricLabel !== null) {
                const surf: string = veh.wheelStates.length > 0 ? veh.wheelStates[0]!.surfaceTag : 'grass';
                this.subMetricLabel.text = `${veh.preset} | ${surf.toUpperCase()} (${veh.tireTread})`;
            }
        } else {
            const hb = player.combat?.hurtbox ?? null;
            const mv = player.movement;
            const comp: number = hb !== null ? Math.round(hb.composure) : 100;
            const maxComp: number = hb !== null ? Math.round(hb.maxComposure) : 100;
            const eng: number = mv !== null ? Math.round(mv.energy) : 100;
            const maxEng: number = mv !== null ? Math.round(mv.maxEnergy) : 100;
            if (this.secondaryLabelNode !== null) this.secondaryLabelNode.visible = true;
            if (this.secondaryBarNode !== null) this.secondaryBarNode.visible = true;
            if (this.primaryMetricLabel !== null) {
                this.primaryMetricLabel.text = `Composure ${comp}/${maxComp}`;
            }
            if (this.meterBar !== null) {
                this.meterBar.progress = maxComp > 0 ? comp / maxComp : 1.0;
            }
            if (this.secondaryLabel !== null) {
                this.secondaryLabel.text = `Stamina ${eng}/${maxEng}`;
            }
            if (this.secondaryBar !== null) {
                this.secondaryBar.progress = maxEng > 0 ? eng / maxEng : 1.0;
            }
            if (this.subMetricLabel !== null) {
                const step: number = player.combat?.melee?.comboStep ?? 0;
                const prodTxt: string = step > 0 ? `Combo x${step}` : 'Prod Ready (LMB / RMB)';
                this.subMetricLabel.text = prodTxt;
            }
        }

        // Flatbed cargo status
        if (this.flatbedLabel !== null) {
            const fb = vm?.flatbed ?? null;
            if (fb !== null && fb.hasCargo) {
                if (fb.haulMode === 'lively') {
                    const pct: number = Math.round(fb.wakeProgress * 100.0);
                    this.flatbedLabel.text = `Flatbed: ${fb.loadedName} (${Math.round(fb.loadedMassKg)}kg) | Stirring: ${pct}%`;
                } else {
                    this.flatbedLabel.text = `Flatbed: ${fb.loadedName} (${Math.round(fb.loadedMassKg)}kg) | Napping (Cozy)`;
                }
            } else {
                this.flatbedLabel.text = 'Flatbed: Empty — Wrangle & faint a dino to haul!';
            }
        }
    }
}
