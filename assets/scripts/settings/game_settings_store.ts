import { GraphicsSettingsService } from '@engine/render/graphics_settings';
import { ApplicationService } from '@engine/runtime/application_service';
import { readBoolean, readField, readNumber, readString } from '@engine/serialization/values';
import type { ServiceProvider } from '@engine/services/service_provider';
import { StorageService } from '@engine/storage/storage_service';

export const GRAPHICS_SETTINGS_KEY: string = 'settings/graphics.json';
export const DISPLAY_SETTINGS_KEY: string = 'settings/display.json';
export const GAMEPLAY_SETTINGS_KEY: string = 'settings/gameplay.json';

export class GameplayPreferences {
    public mouseOrbitSensitivity: number = 0.0032;
    public invertY: boolean = false;
    public wheelSensitivity: number = 0.55;
    public defaultHaulMode: string = 'lively';
    // Audio mixer preferences (0..100, persisted cleanly across sessions & worlds)
    public masterVolume: number = 85;
    public musicVolume: number = 70;
    public sfxVolume: number = 90;
    public ambientVolume: number = 80;
    public muted: boolean = false;
}

/**
 * Scene-independent settings persistence shared by Main Menu (`main.node`),
 * standalone Ranch Valley (`ranch.node`), and standalone Expeditions (`sunlit_meadow.node`).
 */
export class GameSettingsStore {
    public static readonly gameplay: GameplayPreferences = new GameplayPreferences();
    private static graphicsHydrated: boolean = false;
    private static displayHydrated: boolean = false;
    private static gameplayHydrated: boolean = false;

    public static async hydrateAll(services: ServiceProvider): Promise<void> {
        const storage = services.find(StorageService);
        const app = services.find(ApplicationService);
        if (app !== null && !app.isEditor) {
            app.setWindowTitle('Dino Frontier');
        }
        if (storage === null) return;

        if (!GameSettingsStore.displayHydrated) {
            GameSettingsStore.displayHydrated = true;
            if (app !== null) {
                try {
                    const savedDisp = await storage.readText(DISPLAY_SETTINGS_KEY);
                    if (savedDisp !== null && savedDisp.length > 0) {
                        app.deserialize(savedDisp);
                    }
                } catch {
                    // Keep host default display settings
                }
            }
        }

        if (!GameSettingsStore.graphicsHydrated) {
            GameSettingsStore.graphicsHydrated = true;
            const gfx = services.find(GraphicsSettingsService);
            if (gfx !== null) {
                try {
                    const savedGfx = await storage.readText(GRAPHICS_SETTINGS_KEY);
                    if (savedGfx !== null && savedGfx.length > 0) {
                        gfx.deserialize(savedGfx);
                    }
                } catch {
                    // Keep project_config.json defaults if storage read fails
                }
            }
        }

        if (!GameSettingsStore.gameplayHydrated) {
            GameSettingsStore.gameplayHydrated = true;
            try {
                const savedGp = await storage.readText(GAMEPLAY_SETTINGS_KEY);
                if (savedGp !== null && savedGp.length > 0) {
                    const raw: unknown = JSON.parse(savedGp);
                    const sens: number = readNumber(readField(raw, 'mouseOrbitSensitivity')) ?? 0.0032;
                    const invY: boolean = readBoolean(readField(raw, 'invertY')) ?? false;
                    const wheel: number = readNumber(readField(raw, 'wheelSensitivity')) ?? 0.55;
                    const haul: string = readString(readField(raw, 'defaultHaulMode')) ?? 'lively';
                    const mVol: number = readNumber(readField(raw, 'masterVolume')) ?? 85;
                    const musVol: number = readNumber(readField(raw, 'musicVolume')) ?? 70;
                    const sfxVol: number = readNumber(readField(raw, 'sfxVolume')) ?? 90;
                    const ambVol: number = readNumber(readField(raw, 'ambientVolume')) ?? 80;
                    const muted: boolean = readBoolean(readField(raw, 'muted')) ?? false;
                    GameSettingsStore.gameplay.mouseOrbitSensitivity = Math.max(0.0010, Math.min(0.0080, sens));
                    GameSettingsStore.gameplay.invertY = invY;
                    GameSettingsStore.gameplay.wheelSensitivity = Math.max(0.20, Math.min(1.20, wheel));
                    GameSettingsStore.gameplay.defaultHaulMode = haul === 'cozy' ? 'cozy' : 'lively';
                    GameSettingsStore.gameplay.masterVolume = Math.max(0, Math.min(100, Math.round(mVol)));
                    GameSettingsStore.gameplay.musicVolume = Math.max(0, Math.min(100, Math.round(musVol)));
                    GameSettingsStore.gameplay.sfxVolume = Math.max(0, Math.min(100, Math.round(sfxVol)));
                    GameSettingsStore.gameplay.ambientVolume = Math.max(0, Math.min(100, Math.round(ambVol)));
                    GameSettingsStore.gameplay.muted = muted;
                }
            } catch {
                // Keep default gameplay settings
            }
        }
    }

    public static saveGraphics(services: ServiceProvider): void {
        const storage = services.find(StorageService);
        const gfx = services.find(GraphicsSettingsService);
        if (storage === null || gfx === null) return;
        void storage.writeText(GRAPHICS_SETTINGS_KEY, gfx.serialize());
    }

    public static saveDisplay(services: ServiceProvider): void {
        const storage = services.find(StorageService);
        const app = services.find(ApplicationService);
        if (storage === null || app === null) return;
        void storage.writeText(DISPLAY_SETTINGS_KEY, app.serialize());
    }

    public static saveGameplay(services: ServiceProvider): void {
        const storage = services.find(StorageService);
        if (storage === null) return;
        const gp = GameSettingsStore.gameplay;
        const json: string = JSON.stringify({
            mouseOrbitSensitivity: gp.mouseOrbitSensitivity,
            invertY: gp.invertY,
            wheelSensitivity: gp.wheelSensitivity,
            defaultHaulMode: gp.defaultHaulMode,
            masterVolume: gp.masterVolume,
            musicVolume: gp.musicVolume,
            sfxVolume: gp.sfxVolume,
            ambientVolume: gp.ambientVolume,
            muted: gp.muted,
        });
        void storage.writeText(GAMEPLAY_SETTINGS_KEY, json);
    }
}
