import { AudioManager } from '@engine/audio/audio_manager';
import type { AudioVoice } from '@engine/audio/audio_voice';
import { Vector3 } from '@engine/math/Vector3';
import type { ServiceProvider } from '@engine/services/service_provider';
import { createProceduralAudioBank, type ProceduralAudioBank } from './procedural_audio_bank';

/**
 * Centralized 100% procedural audio controller for Dino Frontier.
 *
 * Uses Gate's native `AudioManager` (Web Audio / XAudio2 / AVAudioEngine / AAudio),
 * mix snapshots (`paused`, `photo`), 3D spatial voices, and procedural PCM synthesis —
 * zero external audio assets required.
 */
export class GameAudioManager {
    private static boundManager: AudioManager | null = null;
    private static bank: ProceduralAudioBank | null = null;
    private static ambienceVoice: AudioVoice | null = null;
    private static musicCalmVoice: AudioVoice | null = null;
    private static musicWrangleVoice: AudioVoice | null = null;
    private static rigEngineVoice: AudioVoice | null = null;
    private static rigEngineActive: boolean = false;
    private static currentMusicMode: 'none' | 'calm' | 'wrangle' = 'none';
    private static pitchJitterSeed: number = 0x51a7f319;
    private static birdTimerSec: number = 8.0;

    /** Ensure procedural PCM bank & mix snapshots are initialized on the active `AudioManager`. */
    public static ensureInitialized(services: ServiceProvider | null): AudioManager | null {
        if (services === null) return null;
        const audio = services.find(AudioManager);
        if (audio === null) return null;

        if (GameAudioManager.boundManager !== audio) {
            GameAudioManager.bank?.dispose();
            GameAudioManager.boundManager = audio;
            GameAudioManager.ambienceVoice = null;
            GameAudioManager.musicCalmVoice = null;
            GameAudioManager.musicWrangleVoice = null;
            GameAudioManager.rigEngineVoice = null;
            GameAudioManager.rigEngineActive = false;
            GameAudioManager.currentMusicMode = 'none';

            audio.setChannelMaxVoices('SFX', 24);
            audio.setChannelMaxVoices('Ambience', 8);
            audio.setChannelMaxVoices('Music', 4);

            // Register smooth mix snapshots (Pause Menu muffles world + adds gentle room reverb!)
            audio.registerSnapshot('paused', {
                channels: [
                    { channel: 'SFX', volumeMultiplier: 0.35, lowPassHz: 950 },
                    { channel: 'Ambience', volumeMultiplier: 0.45, lowPassHz: 1100 },
                    { channel: 'Music', volumeMultiplier: 0.65, lowPassHz: 1800 },
                ],
                reverbMix: 0.22,
                reverbDecay: 1.8,
            });
            audio.registerSnapshot('photo', {
                channels: [
                    { channel: 'SFX', volumeMultiplier: 0.72, lowPassHz: 4200 },
                    { channel: 'Ambience', volumeMultiplier: 1.05 },
                    { channel: 'Music', volumeMultiplier: 0.75 },
                ],
                reverbMix: 0.12,
                reverbDecay: 1.4,
            });

            GameAudioManager.bank = createProceduralAudioBank(audio);
        }
        return audio;
    }

    /** Resume browser/host audio context on first user gesture. */
    public static unlock(services: ServiceProvider | null): void {
        const audio = GameAudioManager.ensureInitialized(services);
        if (audio !== null && audio.getContextState() !== 'running') {
            audio.resumeContext();
        }
    }

    /** Apply or clear a named mix snapshot (`'paused'`, `'photo'`, or `''` for normal). */
    public static setMixSnapshot(services: ServiceProvider | null, snapshotName: string, fadeSeconds: number = 0.25): void {
        const audio = GameAudioManager.ensureInitialized(services);
        if (audio === null) return;
        if (snapshotName.length === 0) {
            if (audio.activeSnapshotName !== '') {
                audio.clearSnapshot(fadeSeconds);
            }
        } else if (audio.activeSnapshotName !== snapshotName) {
            audio.applySnapshot(snapshotName, fadeSeconds);
        }
    }

    /** Ensure ambient valley breeze, sparse distant birdsong, & background music loops are smoothly running. */
    public static ensureWorldSoundscape(services: ServiceProvider | null, mode: 'calm' | 'wrangle', dt: number = 1.0 / 60.0): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const bank = GameAudioManager.bank;
        if (audio === null || bank === null) return;
        if (audio.getContextState() !== 'running') {
            audio.resumeContext();
            if (audio.getContextState() !== 'running') return;
        }

        if (GameAudioManager.ambienceVoice === null || GameAudioManager.ambienceVoice.isStopped) {
            if (bank.meadowAmbienceLoop !== null) {
                const v = audio.playAsset(bank.meadowAmbienceLoop, {
                    volume: 0.42,
                    channel: 'Ambience',
                    loop: true,
                    priority: 80,
                    fadeInDuration: 1.0,
                });
                if (v !== null) {
                    GameAudioManager.ambienceVoice = v;
                }
            }
        }

        // Occasional sparse distant songbird (every 11..19 seconds — never repetitive!)
        if (bank.distantBirdChirp !== null && dt > 0.0) {
            GameAudioManager.birdTimerSec -= dt;
            if (GameAudioManager.birdTimerSec <= 0.0) {
                GameAudioManager.birdTimerSec = 11.0 + Math.abs(GameAudioManager.jitterPitch(0.5, 0.5)) * 8.0;
                audio.playAsset(bank.distantBirdChirp, {
                    volume: 0.22,
                    pitch: GameAudioManager.jitterPitch(1.0, 0.14),
                    channel: 'Ambience',
                    priority: 35,
                });
            }
        }

        const needMusicStart: boolean = (mode === 'calm' && (GameAudioManager.musicCalmVoice === null || GameAudioManager.musicCalmVoice.isStopped))
            || (mode === 'wrangle' && (GameAudioManager.musicWrangleVoice === null || GameAudioManager.musicWrangleVoice.isStopped));

        if (GameAudioManager.currentMusicMode !== mode || needMusicStart) {
            GameAudioManager.currentMusicMode = mode;
            if (mode === 'calm') {
                if (GameAudioManager.musicWrangleVoice !== null && !GameAudioManager.musicWrangleVoice.isStopped) {
                    GameAudioManager.musicWrangleVoice.stop(1.0);
                    GameAudioManager.musicWrangleVoice = null;
                }
                if (GameAudioManager.musicCalmVoice === null || GameAudioManager.musicCalmVoice.isStopped) {
                    if (bank.musicCalmLoop !== null) {
                        const v = audio.playAsset(bank.musicCalmLoop, {
                            volume: 0.01,
                            channel: 'Music',
                            loop: true,
                            priority: 95,
                        });
                        if (v !== null) {
                            v.fade(0.32, 1.2, false);
                            GameAudioManager.musicCalmVoice = v;
                        }
                    }
                }
            } else {
                if (GameAudioManager.musicCalmVoice !== null && !GameAudioManager.musicCalmVoice.isStopped) {
                    GameAudioManager.musicCalmVoice.stop(0.8);
                    GameAudioManager.musicCalmVoice = null;
                }
                if (GameAudioManager.musicWrangleVoice === null || GameAudioManager.musicWrangleVoice.isStopped) {
                    if (bank.musicWrangleLoop !== null) {
                        const v = audio.playAsset(bank.musicWrangleLoop, {
                            volume: 0.01,
                            channel: 'Music',
                            loop: true,
                            priority: 95,
                        });
                        if (v !== null) {
                            v.fade(0.38, 0.8, false);
                            GameAudioManager.musicWrangleVoice = v;
                        }
                    }
                }
            }
        }
    }

    /** Spawn a spatial 3D crackling campfire loop at a world location (returns handle to stop on scene exit). */
    public static playCampfire3D(services: ServiceProvider | null, worldPos: Vector3): AudioVoice | null {
        const audio = GameAudioManager.ensureInitialized(services);
        const clip = GameAudioManager.bank?.campfireLoop ?? null;
        if (audio === null || clip === null) return null;
        if (audio.getContextState() !== 'running') return null;
        const v = audio.playAsset3D(clip, worldPos, {
            volume: 0.02,
            channel: 'Ambience',
            loop: true,
            priority: 65,
            spatial: { x: worldPos.x, y: worldPos.y, z: worldPos.z, refDistance: 8, maxDistance: 42, rolloffFactor: 1.2 },
        });
        if (v !== null) v.fade(0.62, 0.6, false);
        return v;
    }

    /** Smoothly update the looping Safari Rig engine voice based on vehicle speed, throttle, and seating. */
    public static updateRigEngine(
        services: ServiceProvider | null,
        worldPos: Vector3,
        speedMps: number,
        throttleAbs: number,
        boosting: boolean,
        active: boolean,
    ): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const clip = GameAudioManager.bank?.rigEngineLoop ?? null;
        if (audio === null || clip === null) return;

        if (!active) {
            if (GameAudioManager.rigEngineVoice !== null && !GameAudioManager.rigEngineVoice.isStopped) {
                GameAudioManager.rigEngineVoice.stop(0.30);
                GameAudioManager.rigEngineVoice = null;
            }
            GameAudioManager.rigEngineActive = false;
            return;
        }
        if (audio.getContextState() !== 'running') return;

        if (GameAudioManager.rigEngineVoice === null || GameAudioManager.rigEngineVoice.isStopped) {
            GameAudioManager.rigEngineVoice = audio.playAsset3D(clip, worldPos, {
                volume: 0.12,
                pitch: 0.85,
                channel: 'SFX',
                loop: true,
                priority: 75,
                spatial: { x: worldPos.x, y: worldPos.y, z: worldPos.z, refDistance: 14, maxDistance: 85, rolloffFactor: 1.1 },
            });
            GameAudioManager.rigEngineActive = GameAudioManager.rigEngineVoice !== null;
        }

        const voice = GameAudioManager.rigEngineVoice;
        if (voice !== null && !voice.isStopped) {
            voice.setPositionVector(worldPos);
            const speedNorm: number = Math.min(1.0, Math.abs(speedMps) / 24.0);
            const targetPitch: number = 0.82 + speedNorm * 0.94 + throttleAbs * 0.22 + (boosting ? 0.24 : 0.0);
            const targetVol: number = 0.10 + speedNorm * 0.12 + throttleAbs * 0.07 + (boosting ? 0.06 : 0.0);
            voice.pitch = voice.pitch + (targetPitch - voice.pitch) * 0.18;
            voice.volume = voice.volume + (targetVol - voice.volume) * 0.18;
        }
    }

    public static stopRigEngine(): void {
        if (GameAudioManager.rigEngineVoice !== null && !GameAudioManager.rigEngineVoice.isStopped) {
            GameAudioManager.rigEngineVoice.stop(0.2);
        }
        GameAudioManager.rigEngineVoice = null;
        GameAudioManager.rigEngineActive = false;
    }

    private static jitterPitch(base: number, spread: number): number {
        let x: number = GameAudioManager.pitchJitterSeed;
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        GameAudioManager.pitchJitterSeed = x;
        const u: number = ((x >>> 0) / 4294967296.0) * 2.0 - 1.0;
        return Math.max(0.5, Math.min(2.0, base + u * spread));
    }

    public static playStunSwing(services: ServiceProvider | null, worldPos?: Vector3): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const clip = GameAudioManager.bank?.stunSwing ?? null;
        if (audio === null || clip === null) return;
        const pitch: number = GameAudioManager.jitterPitch(1.0, 0.10);
        if (worldPos !== undefined) {
            audio.playAsset3D(clip, worldPos, { volume: 0.72, pitch, channel: 'SFX', priority: 60 });
        } else {
            audio.playAsset(clip, { volume: 0.65, pitch, channel: 'SFX', priority: 60 });
        }
    }

    public static playStunSlam(services: ServiceProvider | null, worldPos?: Vector3): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const clip = GameAudioManager.bank?.stunSlam ?? null;
        if (audio === null || clip === null) return;
        const pitch: number = GameAudioManager.jitterPitch(0.98, 0.06);
        if (worldPos !== undefined) {
            audio.playAsset3D(clip, worldPos, { volume: 0.88, pitch, channel: 'SFX', priority: 70 });
        } else {
            audio.playAsset(clip, { volume: 0.80, pitch, channel: 'SFX', priority: 70 });
        }
    }

    public static playHitImpact(services: ServiceProvider | null, worldPos: Vector3, heavy: boolean = false): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const clip = GameAudioManager.bank?.hitImpact ?? null;
        if (audio === null || clip === null) return;
        audio.playAsset3D(clip, worldPos, {
            volume: heavy ? 0.90 : 0.72,
            pitch: GameAudioManager.jitterPitch(heavy ? 0.84 : 1.06, 0.08),
            channel: 'SFX',
            priority: 65,
        });
    }

    public static playBolaThrow(services: ServiceProvider | null, worldPos?: Vector3): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const clip = GameAudioManager.bank?.bolaThrow ?? null;
        if (audio === null || clip === null) return;
        const pitch: number = GameAudioManager.jitterPitch(1.0, 0.08);
        if (worldPos !== undefined) {
            audio.playAsset3D(clip, worldPos, { volume: 0.70, pitch, channel: 'SFX', priority: 58 });
        } else {
            audio.playAsset(clip, { volume: 0.64, pitch, channel: 'SFX', priority: 58 });
        }
    }

    public static playTrapSnap(services: ServiceProvider | null, worldPos: Vector3): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const clip = GameAudioManager.bank?.trapSnap ?? null;
        if (audio === null || clip === null) return;
        audio.playAsset3D(clip, worldPos, {
            volume: 0.82,
            pitch: GameAudioManager.jitterPitch(1.0, 0.07),
            channel: 'SFX',
            priority: 65,
        });
    }

    public static playFootstep(services: ServiceProvider | null, worldPos: Vector3, sprinting: boolean = false): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const clip = GameAudioManager.bank?.footstep ?? null;
        if (audio === null || clip === null) return;
        audio.playAsset3D(clip, worldPos, {
            volume: sprinting ? 0.42 : 0.28,
            pitch: GameAudioManager.jitterPitch(sprinting ? 1.12 : 0.96, 0.14),
            channel: 'SFX',
            priority: 30,
            spatial: { x: worldPos.x, y: worldPos.y, z: worldPos.z, refDistance: 4, maxDistance: 28, rolloffFactor: 1.5 },
        });
    }

    public static playWhoosh(services: ServiceProvider | null, pitch: number = 1.0): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const clip = GameAudioManager.bank?.whoosh ?? null;
        if (audio === null || clip === null) return;
        audio.playAsset(clip, { volume: 0.50, pitch: GameAudioManager.jitterPitch(pitch, 0.08), channel: 'SFX', priority: 45 });
    }

    public static playBoostBurst(services: ServiceProvider | null, worldPos: Vector3): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const clip = GameAudioManager.bank?.boostBurst ?? null;
        if (audio === null || clip === null) return;
        audio.playAsset3D(clip, worldPos, { volume: 0.65, pitch: GameAudioManager.jitterPitch(1.0, 0.06), channel: 'SFX', priority: 60 });
    }

    public static playCameraShutter(services: ServiceProvider | null): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const clip = GameAudioManager.bank?.cameraShutter ?? null;
        if (audio === null || clip === null) return;
        audio.playAsset(clip, { volume: 0.72, pitch: GameAudioManager.jitterPitch(1.0, 0.04), channel: 'UI', priority: 80 });
    }

    public static playBuildPlace(services: ServiceProvider | null, worldPos?: Vector3): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const clip = GameAudioManager.bank?.buildPlace ?? null;
        if (audio === null || clip === null) return;
        const pitch: number = GameAudioManager.jitterPitch(1.0, 0.06);
        if (worldPos !== undefined) {
            audio.playAsset3D(clip, worldPos, { volume: 0.72, pitch, channel: 'SFX', priority: 55 });
        } else {
            audio.playAsset(clip, { volume: 0.66, pitch, channel: 'SFX', priority: 55 });
        }
    }

    public static playBuildPost(services: ServiceProvider | null, worldPos?: Vector3): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const clip = GameAudioManager.bank?.buildPost ?? null;
        if (audio === null || clip === null) return;
        const pitch: number = GameAudioManager.jitterPitch(1.0, 0.08);
        if (worldPos !== undefined) {
            audio.playAsset3D(clip, worldPos, { volume: 0.64, pitch, channel: 'SFX', priority: 52 });
        } else {
            audio.playAsset(clip, { volume: 0.58, pitch, channel: 'SFX', priority: 52 });
        }
    }

    public static playBuildDemolish(services: ServiceProvider | null, worldPos?: Vector3): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const clip = GameAudioManager.bank?.buildDemolish ?? null;
        if (audio === null || clip === null) return;
        const pitch: number = GameAudioManager.jitterPitch(0.95, 0.08);
        if (worldPos !== undefined) {
            audio.playAsset3D(clip, worldPos, { volume: 0.68, pitch, channel: 'SFX', priority: 55 });
        } else {
            audio.playAsset(clip, { volume: 0.62, pitch, channel: 'SFX', priority: 55 });
        }
    }

    public static playUiClick(services: ServiceProvider | null): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const clip = GameAudioManager.bank?.uiClick ?? null;
        if (audio === null || clip === null) return;
        audio.playAsset(clip, { volume: 0.55, pitch: GameAudioManager.jitterPitch(1.0, 0.04), channel: 'UI', priority: 75 });
    }

    public static playCaptureChime(services: ServiceProvider | null): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const clip = GameAudioManager.bank?.captureChime ?? null;
        if (audio === null || clip === null) return;
        audio.playAsset(clip, { volume: 0.62, pitch: 1.0, channel: 'UI', priority: 85 });
    }

    /** Play a 3D spatialized dinosaur vocalization tailored by species and mood (`'alert' | 'attack' | 'calm' | 'faint'`). */
    public static playDinoCall(
        services: ServiceProvider | null,
        species: string,
        mood: 'alert' | 'attack' | 'calm' | 'faint',
        worldPos: Vector3,
    ): void {
        const audio = GameAudioManager.ensureInitialized(services);
        const bank = GameAudioManager.bank;
        if (audio === null || bank === null) return;
        const s: string = species.toLowerCase();
        const clip = s === 'triceratops'
            ? bank.dinoTrikeBellow
            : (s === 'velociraptor' ? bank.dinoRaptorBark : bank.dinoGalliCall);
        if (clip === null) return;

        let basePitch: number = 1.0;
        let vol: number = 0.68;
        if (mood === 'alert') { basePitch = 1.12; vol = 0.74; }
        else if (mood === 'attack') { basePitch = 0.92; vol = 0.88; }
        else if (mood === 'faint') { basePitch = 0.74; vol = 0.56; }
        else { basePitch = 1.04; vol = 0.42; }

        audio.playAsset3D(clip, worldPos, {
            volume: vol,
            pitch: GameAudioManager.jitterPitch(basePitch, 0.09),
            channel: 'SFX',
            priority: mood === 'attack' ? 72 : 52,
            spatial: { x: worldPos.x, y: worldPos.y, z: worldPos.z, refDistance: 12, maxDistance: 110, rolloffFactor: 1.1 },
        });
    }

    public static get isRigEnginePlaying(): boolean {
        return GameAudioManager.rigEngineActive;
    }
}
