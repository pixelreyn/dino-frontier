import { COOP_DEFAULT_PORT } from './coop_protocol';

export const COOP_ROLE_SOLO: number = 0;
export const COOP_ROLE_HOST: number = 1;
export const COOP_ROLE_CLIENT: number = 2;

/**
 * Scene-persistent LAN Co-Op session state shared across `ranch.node` <-> `main.node` transitions.
 * `NetworkService` itself is scene-independent in Gate Engine, so holding role, connected peerId,
 * and seat assignments here allows seamless 2-player transitions through the South Road-Gate!
 */
export class CoopSessionState {
    public static role: number = COOP_ROLE_SOLO;
    public static localPeerId: number = 0; // Host = 0, Client >= 1
    public static remotePeerId: number = -1; // -1 when no partner connected
    public static remoteConnected: boolean = false;
    public static remotePlayerName: string = 'Ranger P2';
    public static remoteAvatarVariant: string = 'f';
    public static localPlayerName: string = 'Ranger P1';
    public static localAvatarVariant: string = 'm';
    public static listenPort: number = COOP_DEFAULT_PORT;
    public static joinAddress: string = `ws://127.0.0.1:${COOP_DEFAULT_PORT}`;

    // Safari Rig authoritative seat ownership (-1 = empty, 0 = host, >=1 = client peerId)
    public static driverPeerId: number = 0;
    public static passengerPeerId: number = -1;

    // Live telemetry
    public static rttMs: number = 0.0;
    public static statusText: string = 'Solo';
    public static ranchSyncRevision: number = 0;

    public static resetToSolo(): void {
        CoopSessionState.role = COOP_ROLE_SOLO;
        CoopSessionState.localPeerId = 0;
        CoopSessionState.remotePeerId = -1;
        CoopSessionState.remoteConnected = false;
        CoopSessionState.driverPeerId = 0;
        CoopSessionState.passengerPeerId = -1;
        CoopSessionState.rttMs = 0.0;
        CoopSessionState.statusText = 'Solo';
    }

    public static isHost(): boolean {
        return CoopSessionState.role === COOP_ROLE_HOST;
    }

    public static isClient(): boolean {
        return CoopSessionState.role === COOP_ROLE_CLIENT;
    }

    public static isMultiplayer(): boolean {
        return CoopSessionState.role !== COOP_ROLE_SOLO;
    }

    public static isLocalDriver(): boolean {
        if (!CoopSessionState.isMultiplayer()) return true;
        return CoopSessionState.driverPeerId === CoopSessionState.localPeerId;
    }

    public static isLocalPassenger(): boolean {
        if (!CoopSessionState.isMultiplayer()) return false;
        return CoopSessionState.passengerPeerId === CoopSessionState.localPeerId;
    }
}
