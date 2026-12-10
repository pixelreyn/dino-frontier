import { BehaviourComponent } from '@engine/component/behaviour_component';
import { VehicleController3D } from '@engine/component/vehicle_controller_3d';
import { InputSystem } from '@engine/input/input_system';
import { ByteReader, ByteWriter } from '@engine/network/byte_buffer';
import {
    DELIVERY_RELIABLE,
    DELIVERY_UNRELIABLE,
    NET_EVENT_CONNECTED,
    NET_EVENT_DISCONNECTED,
    NET_EVENT_ERROR,
    NET_EVENT_MESSAGE,
    NetEvent,
    NetworkService,
} from '@engine/network/network_transport';
import { VehicleSnapshot3D } from '@engine/physics/vehicle_types_3d';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import { Node } from '@engine/node/node';
import { SceneManager } from '@engine/scene/scene_manager';
import { CreatureSnapshot, getWorldPos } from '../dino_snapshot';
import type { DinoManager } from '../managers/dino_manager';
import type { FieldPhotoCamera } from '../photo/field_photo_camera';
import type { PlayerController } from '../player/player_controller';
import type { RanchBuildSystem } from '../ranch/ranch_build_system';
import type { RanchSanctuaryManager } from '../ranch/ranch_sanctuary_manager';
import type { RigFlatbedController } from '../vehicle/rig_flatbed_controller';
import {
    COMBAT_ACT_BOLA_THROW,
    COMBAT_ACT_LOAD_DINO,
    COMBAT_ACT_LURE_THROW,
    COMBAT_ACT_MELEE_HIT,
    COMBAT_ACT_TRAP_DEPLOY,
    COOP_DEFAULT_PORT,
    CombatActionMsg,
    MSG_COMBAT_ACTION,
    MSG_DINO_BATCH,
    MSG_HELLO,
    MSG_PING,
    MSG_PLAYER_STATE,
    MSG_PONG,
    MSG_RANCH_DINO_BATCH,
    MSG_RANCH_SYNC,
    MSG_SCENE_TRANSITION,
    MSG_SEAT_REQUEST,
    MSG_SEAT_UPDATE,
    MSG_VEHICLE_STATE,
    MSG_WELCOME,
    PlayerNetSnapshot,
    RanchDinoNetPose,
    SEAT_DRIVER,
    SEAT_NONE,
    SEAT_PASSENGER,
    VehicleExtraNetState,
    readCombatActionPacket,
    readDinoBatchPacket,
    readPlayerStatePacket,
    readRanchDinoBatchPacket,
    readVehicleStatePacket,
    writeCombatActionPacket,
    writeDinoBatchPacket,
    writeHelloPacket,
    writePingPacket,
    writePlayerStatePacket,
    writeRanchDinoBatchPacket,
    writeRanchSyncPacket,
    writeSceneTransitionPacket,
    writeSeatRequestPacket,
    writeSeatUpdatePacket,
    writeVehicleStatePacket,
    writeWelcomePacket,
} from './coop_protocol';
import {
    COOP_ROLE_CLIENT,
    COOP_ROLE_HOST,
    COOP_ROLE_SOLO,
    CoopSessionState,
} from './coop_session_state';
import { RemotePlayerAvatar } from './remote_player_avatar';

/**
 * Dino Frontier — Milestone 4 Direct-Host 2-Player LAN Co-Op Manager.
 *
 * Works seamlessly across BOTH `assets/scenes/ranch.node` AND `assets/scenes/main.node`
 * via Gate Engine's scene-independent `NetworkService`:
 * - Press [N] to toggle the Co-Op Lobby card ([1] Host LAN :7777, [2] Join Host, [3] Disconnect).
 * - Syncs remote Wrangler (`RemotePlayerAvatar`, zero bone sync), transferable Safari Rig Driver /
 *   Passenger Roof-Bar Seat ownership, wild & ranch dinosaurs, Co-Op combat/gadgets, shared Ranch
 *   building & economy, and lockstep Road-Gate scene transitions!
 */
@serializable()
export class CoopNetworkManager extends BehaviourComponent {
    @property({ group: 'LAN Co-Op', tooltip: 'Default TCP/WebSocket port used when hosting a LAN Co-Op session.' })
    public defaultPort: number = COOP_DEFAULT_PORT;

    @property({ group: 'LAN Co-Op', tooltip: 'Target Host WebSocket URL used when clicking [2] Join LAN Host.' })
    public joinAddress: string = `ws://127.0.0.1:${COOP_DEFAULT_PORT}`;

    @skipSerialize() public player: PlayerController | null = null;
    @skipSerialize() public rigNode: Node | null = null;
    @skipSerialize() public vehicle: VehicleController3D | null = null;
    @skipSerialize() public flatbed: RigFlatbedController | null = null;
    @skipSerialize() public dinoManager: DinoManager | null = null;
    @skipSerialize() public ranchBuild: RanchBuildSystem | null = null;
    @skipSerialize() public sanctuary: RanchSanctuaryManager | null = null;
    @skipSerialize() public photoCamera: FieldPhotoCamera | null = null;
    @skipSerialize() public currentScenePath: string = 'assets/scenes/ranch.node';

    // Live UI & diagnostics state read by GameHud
    @skipSerialize() public isLobbyMenuOpen: boolean = false;
    @skipSerialize() public remoteAvatar: RemotePlayerAvatar | null = null;
    @skipSerialize() public packetsSent: number = 0;
    @skipSerialize() public packetsReceived: number = 0;

    @skipSerialize() private readonly writer: ByteWriter = new ByteWriter(512);
    @skipSerialize() private readonly reader: ByteReader = new ByteReader();
    @skipSerialize() private readonly pollEvents: NetEvent[] = [];
    @skipSerialize() private readonly localPlayerSnap: PlayerNetSnapshot = new PlayerNetSnapshot();
    @skipSerialize() private readonly remotePlayerSnap: PlayerNetSnapshot = new PlayerNetSnapshot();
    @skipSerialize() private readonly vehSnapOut: VehicleSnapshot3D = new VehicleSnapshot3D();
    @skipSerialize() private readonly vehSnapIn: VehicleSnapshot3D = new VehicleSnapshot3D();
    @skipSerialize() private readonly vehExtraOut: VehicleExtraNetState = new VehicleExtraNetState();
    @skipSerialize() private readonly vehExtraIn: VehicleExtraNetState = new VehicleExtraNetState();
    @skipSerialize() private readonly dinoBatchOut: CreatureSnapshot[] = [];
    @skipSerialize() private readonly dinoBatchIn: CreatureSnapshot[] = [];
    @skipSerialize() private readonly ranchDinoOut: RanchDinoNetPose[] = [];
    @skipSerialize() private readonly ranchDinoIn: RanchDinoNetPose[] = [];
    @skipSerialize() private readonly combatOut: CombatActionMsg = new CombatActionMsg();
    @skipSerialize() private readonly combatIn: CombatActionMsg = new CombatActionMsg();

    @skipSerialize() private sessionClockMs: number = 0.0;
    @skipSerialize() private playerSendAccum: number = 0.0;
    @skipSerialize() private vehicleSendAccum: number = 0.0;
    @skipSerialize() private dinoSendAccum: number = 0.0;
    @skipSerialize() private pingAccum: number = 0.0;
    @skipSerialize() private lastSentBuildVer: number = -1;
    @skipSerialize() private lastSentGalleryVer: number = -1;
    @skipSerialize() private sceneTransitioning: boolean = false;

    public get role(): number { return CoopSessionState.role; }
    public get isConnectedCoop(): boolean { return CoopSessionState.remoteConnected; }
    public get rttMs(): number { return CoopSessionState.rttMs; }
    public get statusBadge(): string { return CoopSessionState.statusText; }

    public override start(): void {
        if (this.joinAddress !== '') {
            CoopSessionState.joinAddress = this.joinAddress;
        }
        this.bindPlayerCallbacks();

        // If we arrived via a synchronized Road-Gate scene transition, restore active Co-Op bindings cleanly!
        if (CoopSessionState.isMultiplayer()) {
            this.applyAuthorityRoles();
            if (CoopSessionState.remoteConnected) {
                this.ensureRemoteAvatar();
                if (CoopSessionState.isClient() && this.player !== null && this.player.isDriver && !CoopSessionState.isLocalDriver()) {
                    // Yield Driver seat cleanly to Host on scene entry
                    this.player.vehicle?.exitVehicle(this.player.movement, this.player.avatarRoot);
                    if (this.player.chaseCamera !== null) this.player.chaseCamera.active = false;
                }
            }
        }
    }

    public bindPlayerCallbacks(): void {
        if (this.player === null) return;
        this.player.seatChangedCallback = (seatRole: number) => {
            this.onLocalSeatChanged(seatRole);
        };
        this.player.loadDinoCallback = (dinoNetId: number) => {
            if (!CoopSessionState.remoteConnected || dinoNetId <= 0) return;
            this.sendCombatAction(COMBAT_ACT_LOAD_DINO, dinoNetId, 0, 0, 0, 0, 0, 1, 0, 0);
        };
        if (this.player.combat !== null) {
            this.player.combat.onCombatAction = (
                kind: number,
                targetNetId: number,
                px: number,
                py: number,
                pz: number,
                dx: number,
                dy: number,
                dz: number,
                amount: number,
                flags: number,
            ) => {
                if (!CoopSessionState.remoteConnected) return;
                this.sendCombatAction(kind, targetNetId, px, py, pz, dx, dy, dz, amount, flags);
            };
        }
    }

    public hostLanSession(port: number = this.defaultPort): boolean {
        const net = this.getNetService();
        if (net === null) {
            this.player?.pushBanner('NetworkService unavailable in this runtime.', 2.8);
            return false;
        }
        if (CoopSessionState.isMultiplayer()) {
            net.disconnect(0, 'Restarting session');
        }
        const safePort: number = port > 0 ? Math.floor(port) : COOP_DEFAULT_PORT;
        CoopSessionState.listenPort = safePort;
        CoopSessionState.role = COOP_ROLE_HOST;
        CoopSessionState.localPeerId = 0;
        CoopSessionState.remotePeerId = -1;
        CoopSessionState.remoteConnected = false;
        CoopSessionState.driverPeerId = (this.player !== null && this.player.isDriver) ? 0 : -1;
        CoopSessionState.passengerPeerId = (this.player !== null && this.player.isPassenger) ? 0 : -1;
        CoopSessionState.statusText = `HOST :${safePort} (Waiting...)`;

        net.listen(`0.0.0.0:${safePort}`);
        this.applyAuthorityRoles();
        this.isLobbyMenuOpen = false;
        this.player?.pushBanner(`Hosting LAN Co-Op on port ${safePort}! Partner can join via ws://<your-ip>:${safePort}`, 4.5);
        return true;
    }

    public joinLanSession(address: string = this.joinAddress): boolean {
        const net = this.getNetService();
        if (net === null) {
            this.player?.pushBanner('NetworkService unavailable in this runtime.', 2.8);
            return false;
        }
        if (CoopSessionState.isMultiplayer()) {
            net.disconnect(0, 'Reconnecting');
        }
        const targetAddr: string = address.trim() !== '' ? address.trim() : `ws://127.0.0.1:${this.defaultPort}`;
        CoopSessionState.joinAddress = targetAddr;
        CoopSessionState.role = COOP_ROLE_CLIENT;
        CoopSessionState.localPeerId = -1;
        CoopSessionState.remotePeerId = 0;
        CoopSessionState.remoteConnected = false;
        CoopSessionState.statusText = `JOINING ${targetAddr}...`;

        net.connect(targetAddr);
        this.isLobbyMenuOpen = false;
        this.player?.pushBanner(`Connecting to LAN Co-Op Host at ${targetAddr}...`, 3.5);
        return true;
    }

    public disconnectSession(): void {
        const net = this.getNetService();
        if (net !== null && CoopSessionState.isMultiplayer()) {
            net.disconnect(0, 'Left Co-Op session');
        }
        this.destroyRemoteAvatar();
        CoopSessionState.resetToSolo();
        this.applyAuthorityRoles();
        this.isLobbyMenuOpen = false;
        this.player?.pushBanner('Returned to Solo Mode.', 2.6);
    }

    /** Called by Host before Road-Gate / Drop-off Pad scene transition so Co-Op partner transitions in lockstep! */
    public notifySceneTransition(targetScenePath: string): void {
        if (!CoopSessionState.isHost() || !CoopSessionState.remoteConnected) return;
        const payload = writeSceneTransitionPacket(this.writer, targetScenePath);
        this.sendToPartner(payload, DELIVERY_RELIABLE, 0);
    }

    public override update(dt: number): void {
        const safeDt: number = Number.isFinite(dt) && dt > 0.0 ? Math.min(dt, 0.1) : 1.0 / 60.0;
        this.sessionClockMs += safeDt * 1000.0;
        this.handleLobbyHotkeys();

        if (!CoopSessionState.isMultiplayer()) return;

        // Poll NetworkService every frame for crisp low-latency RPC & snapshot processing
        this.pollNetworkEvents();

        if (!CoopSessionState.remoteConnected) return;

        // Keep ranch dinos & wild dinos matched to active authority role (handles late-spawned dinos!)
        this.enforceDinoAuthority();

        // 1. Send local Player state @ 20 Hz (unreliable)
        this.playerSendAccum += safeDt;
        if (this.playerSendAccum >= 0.05) {
            this.playerSendAccum -= 0.05;
            this.sendLocalPlayerState();
        }

        // 2. Send Safari Rig snapshot @ 20 Hz if WE own VehicleController3D authority!
        if (this.vehicle !== null && this.vehicle.authorityMode === 'authoritative') {
            this.vehicleSendAccum += safeDt;
            if (this.vehicleSendAccum >= 0.05) {
                this.vehicleSendAccum -= 0.05;
                this.sendLocalVehicleState();
            }
        }

        // 3. Host broadcasts wild DinoHerdAI snapshots (15 Hz) or cozy RanchDinoAI poses (12 Hz)!
        if (CoopSessionState.isHost()) {
            this.dinoSendAccum += safeDt;
            const interval: number = this.ranchBuild !== null ? 0.083 : 0.066;
            if (this.dinoSendAccum >= interval) {
                this.dinoSendAccum -= interval;
                if (this.ranchBuild !== null) {
                    this.sendRanchDinoBatch();
                } else {
                    this.sendWildDinoBatch();
                }
            }
        }

        // 4. Broadcast shared Ranch build / photo gallery edits reliably whenever local version advances!
        this.checkAndBroadcastRanchSync();

        // 5. Lightweight 1 Hz RTT ping
        this.pingAccum += safeDt;
        if (this.pingAccum >= 1.0) {
            this.pingAccum -= 1.0;
            const payload = writePingPacket(this.writer, false, this.sessionClockMs);
            this.sendToPartner(payload, DELIVERY_UNRELIABLE, 1);
        }
    }

    private handleLobbyHotkeys(): void {
        const input = this.node?.scene?.services.find(InputSystem) ?? null;
        if (input === null) return;

        if (input.isKeyPressed('KeyN')) {
            this.isLobbyMenuOpen = !this.isLobbyMenuOpen;
            if (this.player !== null) {
                this.player.suppressVehiclePresets = this.isLobbyMenuOpen;
            }
        }
        if (!this.isLobbyMenuOpen) return;

        if (input.isKeyPressed('Escape')) {
            this.isLobbyMenuOpen = false;
            if (this.player !== null) this.player.suppressVehiclePresets = false;
            return;
        }
        if (input.isKeyPressed('Digit1')) {
            this.hostLanSession(this.defaultPort);
        } else if (input.isKeyPressed('Digit2')) {
            this.joinLanSession(this.joinAddress);
        } else if (input.isKeyPressed('Digit3')) {
            this.disconnectSession();
        }
    }

    private pollNetworkEvents(): void {
        const net = this.getNetService();
        if (net === null) return;
        this.pollEvents.length = 0;
        const count: number = net.poll(this.pollEvents);
        for (let i: number = 0; i < count; i++) {
            const ev = this.pollEvents[i]!;
            if (ev.kind === NET_EVENT_CONNECTED) {
                this.onPeerConnected(ev.peerId);
            } else if (ev.kind === NET_EVENT_DISCONNECTED) {
                this.onPeerDisconnected(ev.peerId, ev.reason);
            } else if (ev.kind === NET_EVENT_ERROR) {
                CoopSessionState.statusText = `NET ERR: ${ev.reason}`;
                this.player?.pushBanner(`Co-Op Network Error: ${ev.reason}`, 3.5);
            } else if (ev.kind === NET_EVENT_MESSAGE) {
                this.packetsReceived++;
                this.handlePacket(ev.peerId, ev.payload);
            }
        }
    }

    private onPeerConnected(peerId: number): void {
        if (CoopSessionState.isHost()) {
            CoopSessionState.remotePeerId = peerId;
            CoopSessionState.remoteConnected = true;
            CoopSessionState.statusText = `HOST :${CoopSessionState.listenPort} (P2 Joined)`;
            this.ensureRemoteAvatar();

            // Send Welcome + current seat state + current Ranch save JSON immediately!
            const welcome = writeWelcomePacket(
                this.writer,
                peerId,
                this.currentScenePath,
                CoopSessionState.driverPeerId,
                CoopSessionState.passengerPeerId,
                CoopSessionState.localPlayerName,
                CoopSessionState.localAvatarVariant,
            );
            this.sendToPartner(welcome, DELIVERY_RELIABLE, 0);
            this.broadcastCurrentRanchSave();
            this.player?.pushBanner('Co-Op Partner connected! Press [E] beside Safari Rig for Driver/Passenger seats.', 4.2);
        } else if (CoopSessionState.isClient()) {
            CoopSessionState.remotePeerId = 0;
            CoopSessionState.statusText = 'HANDSHAKING...';
            const hello = writeHelloPacket(this.writer, CoopSessionState.localPlayerName, CoopSessionState.localAvatarVariant);
            this.sendToPartner(hello, DELIVERY_RELIABLE, 0);
        }
    }

    private onPeerDisconnected(peerId: number, reason: string): void {
        if (CoopSessionState.isHost()) {
            if (peerId === CoopSessionState.remotePeerId) {
                if (CoopSessionState.driverPeerId === peerId) CoopSessionState.driverPeerId = -1;
                if (CoopSessionState.passengerPeerId === peerId) CoopSessionState.passengerPeerId = -1;
                CoopSessionState.remotePeerId = -1;
                CoopSessionState.remoteConnected = false;
                CoopSessionState.statusText = `HOST :${CoopSessionState.listenPort} (Waiting...)`;
                this.destroyRemoteAvatar();
                this.applyAuthorityRoles();
                this.player?.pushBanner(`Co-Op Partner disconnected (${reason || 'left'}). Still listening.`, 3.5);
            }
        } else if (CoopSessionState.isClient()) {
            this.destroyRemoteAvatar();
            CoopSessionState.resetToSolo();
            this.applyAuthorityRoles();
            this.player?.pushBanner(`Disconnected from LAN Host (${reason || 'closed'}). Returned to Solo.`, 3.8);
        }
    }

    private handlePacket(fromPeerId: number, payload: Uint8Array): void {
        if (payload.byteLength < 1) return;
        this.reader.reset(payload);
        const msgType: number = this.reader.readU8();

        if (msgType === MSG_HELLO && CoopSessionState.isHost()) {
            this.reader.readU16(); // protocol version
            CoopSessionState.remotePlayerName = this.reader.readString();
            CoopSessionState.remoteAvatarVariant = this.reader.readString();
            if (this.remoteAvatar !== null) {
                this.remoteAvatar.partnerName = CoopSessionState.remotePlayerName;
            }
            return;
        }

        if (msgType === MSG_WELCOME && CoopSessionState.isClient()) {
            this.reader.readU16(); // protocol version
            CoopSessionState.localPeerId = this.reader.readI32();
            const hostScene: string = this.reader.readString();
            CoopSessionState.driverPeerId = this.reader.readI32();
            CoopSessionState.passengerPeerId = this.reader.readI32();
            CoopSessionState.remotePlayerName = this.reader.readString();
            CoopSessionState.remoteAvatarVariant = this.reader.readString();
            CoopSessionState.remoteConnected = true;
            CoopSessionState.statusText = 'CO-OP CLIENT';

            this.ensureRemoteAvatar();
            this.applyAuthorityRoles();

            // If Host already holds Driver seat, hop Client cleanly out beside the Safari Rig ready to mount Passenger or build!
            if (this.player !== null && this.player.isDriver && !CoopSessionState.isLocalDriver()) {
                this.player.vehicle?.exitVehicle(this.player.movement, this.player.avatarRoot);
                if (this.player.chaseCamera !== null) this.player.chaseCamera.active = false;
                this.player.snapOnFootCamera(this.player.movement !== null ? this.player.movement.facingYaw : 0.0);
            }
            this.player?.pushBanner(`Connected to ${CoopSessionState.remotePlayerName}'s LAN Session!`, 4.0);

            if (hostScene !== '' && hostScene !== this.currentScenePath) {
                this.executeSceneTransition(hostScene);
            }
            return;
        }

        if (msgType === MSG_PLAYER_STATE) {
            readPlayerStatePacket(this.reader, this.remotePlayerSnap);
            this.ensureRemoteAvatar();
            this.remoteAvatar?.applySnapshot(this.remotePlayerSnap);
            return;
        }

        if (msgType === MSG_VEHICLE_STATE) {
            readVehicleStatePacket(this.reader, this.vehSnapIn, this.vehExtraIn);
            if (this.vehicle !== null && this.vehicle.authorityMode === 'replicated') {
                this.vehicle.applySnapshot(this.vehSnapIn);
            }
            if (this.flatbed !== null) {
                this.flatbed.haulMode = this.vehExtraIn.haulMode;
                if (this.vehExtraIn.loadedSpecies !== '' && !this.flatbed.hasCargo) {
                    this.flatbed.loadPendingSpecies(this.vehExtraIn.loadedSpecies);
                } else if (this.vehExtraIn.loadedSpecies === '' && this.flatbed.hasCargo) {
                    this.flatbed.deliverAtSanctuary();
                }
            }
            return;
        }

        if (msgType === MSG_SEAT_REQUEST && CoopSessionState.isHost()) {
            const reqSeat: number = this.reader.readU8();
            this.arbitrateSeatChange(fromPeerId, reqSeat);
            return;
        }

        if (msgType === MSG_SEAT_UPDATE) {
            CoopSessionState.driverPeerId = this.reader.readI32();
            CoopSessionState.passengerPeerId = this.reader.readI32();
            this.applyAuthorityRoles();
            return;
        }

        if (msgType === MSG_DINO_BATCH && CoopSessionState.isClient()) {
            const count: number = readDinoBatchPacket(this.reader, this.dinoBatchIn);
            this.applyWildDinoBatch(count);
            return;
        }

        if (msgType === MSG_RANCH_DINO_BATCH && CoopSessionState.isClient()) {
            const count: number = readRanchDinoBatchPacket(this.reader, this.ranchDinoIn);
            this.applyRanchDinoBatch(count);
            return;
        }

        if (msgType === MSG_COMBAT_ACTION) {
            readCombatActionPacket(this.reader, this.combatIn);
            this.applyRemoteCombatAction(this.combatIn);
            return;
        }

        if (msgType === MSG_RANCH_SYNC) {
            const rev: number = this.reader.readU32();
            const json: string = this.reader.readString();
            CoopSessionState.ranchSyncRevision = Math.max(CoopSessionState.ranchSyncRevision, rev);
            if (this.ranchBuild !== null) {
                this.ranchBuild.applyExternalSaveJson(json, CoopSessionState.isHost());
                this.lastSentBuildVer = this.ranchBuild.rebuildVersion;
                if (this.photoCamera !== null) {
                    this.photoCamera.galleryVersion++;
                    this.lastSentGalleryVer = this.photoCamera.galleryVersion;
                }
            }
            return;
        }

        if (msgType === MSG_SCENE_TRANSITION && CoopSessionState.isClient()) {
            const nextScene: string = this.reader.readString();
            if (nextScene !== '' && nextScene !== this.currentScenePath) {
                this.player?.pushBanner('Host launched expedition transition — traveling together!', 3.2);
                this.executeSceneTransition(nextScene);
            }
            return;
        }

        if (msgType === MSG_PING) {
            const stamp: number = this.reader.readF64();
            const pong = writePingPacket(this.writer, true, stamp);
            this.sendToPartner(pong, DELIVERY_UNRELIABLE, 1);
            return;
        }

        if (msgType === MSG_PONG) {
            const stamp: number = this.reader.readF64();
            const rtt: number = this.sessionClockMs - stamp;
            if (rtt >= 0.0 && rtt < 5000.0) {
                CoopSessionState.rttMs = CoopSessionState.rttMs <= 0.0
                    ? rtt
                    : (CoopSessionState.rttMs * 0.75 + rtt * 0.25);
            }
        }
    }

    private onLocalSeatChanged(seatRole: number): void {
        if (!CoopSessionState.isMultiplayer()) return;
        if (CoopSessionState.isHost()) {
            this.arbitrateSeatChange(0, seatRole);
        } else if (CoopSessionState.remoteConnected) {
            const req = writeSeatRequestPacket(this.writer, seatRole);
            this.sendToPartner(req, DELIVERY_RELIABLE, 0);
        }
    }

    private arbitrateSeatChange(peerId: number, requestedSeat: number): void {
        // Clear previous seat held by this peer
        if (CoopSessionState.driverPeerId === peerId) CoopSessionState.driverPeerId = -1;
        if (CoopSessionState.passengerPeerId === peerId) CoopSessionState.passengerPeerId = -1;

        if (requestedSeat === SEAT_DRIVER) {
            if (CoopSessionState.driverPeerId < 0) {
                CoopSessionState.driverPeerId = peerId;
            } else if (CoopSessionState.passengerPeerId < 0) {
                CoopSessionState.passengerPeerId = peerId;
            }
        } else if (requestedSeat === SEAT_PASSENGER) {
            if (CoopSessionState.passengerPeerId < 0) {
                CoopSessionState.passengerPeerId = peerId;
            }
        }

        this.applyAuthorityRoles();
        if (CoopSessionState.remoteConnected) {
            const upd = writeSeatUpdatePacket(this.writer, CoopSessionState.driverPeerId, CoopSessionState.passengerPeerId);
            this.sendToPartner(upd, DELIVERY_RELIABLE, 0);
        }
    }

    private applyAuthorityRoles(): void {
        const isClient: boolean = CoopSessionState.isClient();

        // 1. Safari Rig authority: whoever holds Driver Seat owns physics; if empty, Host owns parked Rig!
        if (this.vehicle !== null) {
            const localOwnsRig: boolean = !CoopSessionState.isMultiplayer()
                || CoopSessionState.driverPeerId === CoopSessionState.localPeerId
                || (CoopSessionState.driverPeerId < 0 && CoopSessionState.isHost());
            this.vehicle.setAuthorityMode(localOwnsRig ? 'authoritative' : 'replicated', CoopSessionState.driverPeerId);
        }

        // 2. Tell PlayerVehicle whether Driver seat is occupied by the Co-Op partner
        if (this.player !== null && this.player.vehicle !== null) {
            const remoteIsDriver: boolean = CoopSessionState.isMultiplayer()
                && CoopSessionState.driverPeerId >= 0
                && CoopSessionState.driverPeerId !== CoopSessionState.localPeerId;
            this.player.vehicle.driverOccupiedByRemote = remoteIsDriver;
        }

        // 3. Dinosaurs: Host runs AI simulation; Client interpolates cleanly from snapshots!
        if (this.dinoManager !== null) {
            for (let i: number = 0; i < this.dinoManager.allDinos.length; i++) {
                this.dinoManager.allDinos[i]!.authorityMode = isClient ? 'replicated' : 'authoritative';
            }
        }
        this.enforceDinoAuthority();
    }

    private enforceDinoAuthority(): void {
        const isClient: boolean = CoopSessionState.isClient();
        if (this.sanctuary !== null) {
            for (let i: number = 0; i < this.sanctuary.liveDinos.length; i++) {
                this.sanctuary.liveDinos[i]!.replicatedMode = isClient;
            }
        }
    }

    private sendLocalPlayerState(): void {
        const p = this.player;
        if (p === null || p.node === null) return;
        const wp = getWorldPos(p.node);
        const s = this.localPlayerSnap;
        s.peerId = CoopSessionState.localPeerId;
        s.posX = wp.x;
        s.posY = wp.y;
        s.posZ = wp.z;
        s.velX = p.movement !== null ? p.movement.velX : 0.0;
        s.velY = p.movement !== null ? p.movement.velY : 0.0;
        s.velZ = p.movement !== null ? p.movement.velZ : 0.0;
        s.yaw = p.movement !== null ? p.movement.facingYaw : p.cameraYaw;
        s.aimYaw = p.cameraYaw;
        s.aimPitch = p.cameraPitch;
        s.seatRole = p.isDriver ? SEAT_DRIVER : (p.isPassenger ? SEAT_PASSENGER : SEAT_NONE);
        s.grounded = true;
        s.dodging = p.movement !== null && p.movement.isDodging;
        s.photoMode = p.photoModeActive;
        s.attackKind = p.combat?.melee?.activeAttack ?? 'none';
        s.throwKind = p.isPassenger ? p.passengerThrowKind : (p.combat?.throwAnimKind ?? 'none');
        s.hitWeight = p.combat?.hurtbox?.hitWeight ?? 'none';
        s.avatarVariant = CoopSessionState.localAvatarVariant;

        const payload = writePlayerStatePacket(this.writer, s);
        this.sendToPartner(payload, DELIVERY_UNRELIABLE, 1);
    }

    private sendLocalVehicleState(): void {
        if (this.vehicle === null) return;
        this.vehicle.getSnapshot(this.vehSnapOut);
        this.vehExtraOut.loadedSpecies = this.flatbed !== null && this.flatbed.hasCargo ? this.flatbed.loadedSpecies : '';
        this.vehExtraOut.wakeProgress = this.flatbed !== null ? this.flatbed.wakeProgress : 0.0;
        this.vehExtraOut.haulMode = this.flatbed !== null ? this.flatbed.haulMode : 'lively';
        const payload = writeVehicleStatePacket(this.writer, this.vehSnapOut, this.vehExtraOut);
        this.sendToPartner(payload, DELIVERY_UNRELIABLE, 1);
    }

    private sendWildDinoBatch(): void {
        if (this.dinoManager === null || this.dinoManager.allDinos.length === 0) return;
        this.dinoBatchOut.length = 0;
        for (let i: number = 0; i < this.dinoManager.allDinos.length; i++) {
            const d = this.dinoManager.allDinos[i]!;
            this.dinoBatchOut.push(d.snapshot);
        }
        const payload = writeDinoBatchPacket(this.writer, this.dinoBatchOut);
        this.sendToPartner(payload, DELIVERY_UNRELIABLE, 1);
    }

    private applyWildDinoBatch(count: number): void {
        if (this.dinoManager === null) return;
        const dinos = this.dinoManager.allDinos;
        for (let i: number = 0; i < count; i++) {
            const snap = this.dinoBatchIn[i]!;
            for (let j: number = 0; j < dinos.length; j++) {
                const d = dinos[j]!;
                if (d.netId === snap.netId) {
                    d.authorityMode = 'replicated';
                    d.applySnapshot(snap);
                    break;
                }
            }
        }
    }

    private sendRanchDinoBatch(): void {
        if (this.sanctuary === null || this.sanctuary.liveDinos.length === 0) return;
        this.ranchDinoOut.length = 0;
        for (let i: number = 0; i < this.sanctuary.liveDinos.length; i++) {
            const d = this.sanctuary.liveDinos[i]!;
            if (d.record === null) continue;
            this.ranchDinoOut.push(new RanchDinoNetPose(
                d.record.netId,
                d.posX,
                d.posY,
                d.posZ,
                d.yaw,
                d.speed,
                d.activity,
                d.happiness,
            ));
        }
        if (this.ranchDinoOut.length === 0) return;
        const payload = writeRanchDinoBatchPacket(this.writer, this.ranchDinoOut);
        this.sendToPartner(payload, DELIVERY_UNRELIABLE, 1);
    }

    private applyRanchDinoBatch(count: number): void {
        if (this.sanctuary === null) return;
        const dinos = this.sanctuary.liveDinos;
        for (let i: number = 0; i < count; i++) {
            const p = this.ranchDinoIn[i]!;
            for (let j: number = 0; j < dinos.length; j++) {
                const d = dinos[j]!;
                if (d.record !== null && d.record.netId === p.netId) {
                    d.replicatedMode = true;
                    d.applyReplicatedPose(p.posX, p.posY, p.posZ, p.yaw, p.speed, p.activity, p.happiness);
                    break;
                }
            }
        }
    }

    private sendCombatAction(
        kind: number,
        targetNetId: number,
        px: number,
        py: number,
        pz: number,
        dx: number,
        dy: number,
        dz: number,
        amount: number,
        flags: number,
    ): void {
        this.combatOut.kind = kind;
        this.combatOut.actorPeerId = CoopSessionState.localPeerId;
        this.combatOut.targetNetId = targetNetId;
        this.combatOut.posX = px;
        this.combatOut.posY = py;
        this.combatOut.posZ = pz;
        this.combatOut.dirX = dx;
        this.combatOut.dirY = dy;
        this.combatOut.dirZ = dz;
        this.combatOut.amount = amount;
        this.combatOut.flags = flags;
        const payload = writeCombatActionPacket(this.writer, this.combatOut);
        this.sendToPartner(payload, DELIVERY_RELIABLE, 0);
    }

    private applyRemoteCombatAction(msg: CombatActionMsg): void {
        const worldRoot = this.player?.worldRoot ?? this.node;
        const gadgets = this.player?.combat?.gadgets ?? null;

        if (msg.kind === COMBAT_ACT_MELEE_HIT && CoopSessionState.isHost() && this.dinoManager !== null) {
            const hbs = this.dinoManager.allHurtboxes;
            for (let i: number = 0; i < hbs.length; i++) {
                const hb = hbs[i]!;
                if (hb.ai !== null && hb.ai.netId === msg.targetNetId) {
                    const isHeavy: boolean = (msg.flags & 1) !== 0;
                    hb.applyStaminaDrain(msg.amount, isHeavy ? 0.55 : 0.25, msg.posX, msg.posZ, isHeavy);
                    break;
                }
            }
            return;
        }

        if (msg.kind === COMBAT_ACT_BOLA_THROW && worldRoot !== null && gadgets !== null) {
            gadgets.bolaCooldownTimer = 0.0;
            gadgets.tryThrowBola(worldRoot, msg.posX, msg.posY, msg.posZ, msg.dirX, msg.dirZ);
            return;
        }
        if (msg.kind === COMBAT_ACT_LURE_THROW && worldRoot !== null && gadgets !== null) {
            gadgets.lureCooldownTimer = 0.0;
            gadgets.tryDeployLure(worldRoot, msg.posX, msg.posZ, msg.dirX, msg.dirZ);
            return;
        }
        if (msg.kind === COMBAT_ACT_TRAP_DEPLOY && worldRoot !== null && gadgets !== null) {
            gadgets.trapCooldownTimer = 0.0;
            gadgets.tryDeployTrap(worldRoot, msg.posX, msg.posZ, msg.dirX, msg.dirZ);
            return;
        }
        if (msg.kind === COMBAT_ACT_LOAD_DINO && CoopSessionState.isHost() && this.flatbed !== null && this.dinoManager !== null) {
            const hbs = this.dinoManager.allHurtboxes;
            for (let i: number = 0; i < hbs.length; i++) {
                const hb = hbs[i]!;
                if (hb.ai !== null && hb.ai.netId === msg.targetNetId) {
                    this.flatbed.tryLoadDino(hb);
                    break;
                }
            }
        }
    }

    private checkAndBroadcastRanchSync(): void {
        if (this.ranchBuild === null || !this.ranchBuild.isStorageLoaded) return;
        const bVer: number = this.ranchBuild.rebuildVersion;
        const gVer: number = this.photoCamera !== null ? this.photoCamera.galleryVersion : 0;
        if (this.lastSentBuildVer < 0) {
            this.lastSentBuildVer = bVer;
            this.lastSentGalleryVer = gVer;
            return;
        }
        if (bVer !== this.lastSentBuildVer || gVer !== this.lastSentGalleryVer) {
            this.lastSentBuildVer = bVer;
            this.lastSentGalleryVer = gVer;
            this.broadcastCurrentRanchSave();
        }
    }

    private broadcastCurrentRanchSave(): void {
        if (this.ranchBuild === null || !CoopSessionState.remoteConnected) return;
        CoopSessionState.ranchSyncRevision++;
        const json: string = this.ranchBuild.exportSaveJson();
        const payload = writeRanchSyncPacket(this.writer, json, CoopSessionState.ranchSyncRevision);
        this.sendToPartner(payload, DELIVERY_RELIABLE, 0);
    }

    private executeSceneTransition(scenePath: string): void {
        if (this.sceneTransitioning) return;
        const scene = this.node?.scene ?? null;
        if (scene === null) return;
        const sceneMgr = scene.services.find(SceneManager);
        if (sceneMgr === null) return;
        this.sceneTransitioning = true;
        void sceneMgr.transitionTo(scenePath, {
            from: scene,
            type: 'fade',
            duration: 0.45,
            unloadFrom: true,
        });
    }

    private ensureRemoteAvatar(): void {
        if (this.remoteAvatar !== null && !this.remoteAvatar.destroyed) return;
        const owner = this.node;
        if (owner === null) return;
        const n = new Node('CoopPartnerWrangler');
        n.transform.renderSpace = 'world';
        const avatar = n.addComponent(new RemotePlayerAvatar());
        avatar.rigNode = this.rigNode;
        avatar.peerId = CoopSessionState.remotePeerId;
        avatar.partnerName = CoopSessionState.remotePlayerName;
        avatar.buildVisual(CoopSessionState.remoteAvatarVariant);
        owner.addChild(n);
        this.remoteAvatar = avatar;
    }

    private destroyRemoteAvatar(): void {
        if (this.remoteAvatar !== null && this.remoteAvatar.node !== null) {
            const n = this.remoteAvatar.node;
            n.parent?.removeChild(n);
            n.destroy();
        }
        this.remoteAvatar = null;
    }

    private sendToPartner(payload: Uint8Array, delivery: number, channel: number): boolean {
        const net = this.getNetService();
        if (net === null) return false;
        const targetPeer: number = CoopSessionState.isHost() ? CoopSessionState.remotePeerId : 0;
        if (CoopSessionState.isHost() && targetPeer < 0) return false;
        const ok: boolean = net.send(targetPeer, payload, delivery, channel);
        if (ok) this.packetsSent++;
        return ok;
    }

    private getNetService(): NetworkService | null {
        return this.node?.scene?.services.find(NetworkService) ?? null;
    }
}
