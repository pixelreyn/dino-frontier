import { Component } from '@engine/component/component';
import { InputSystem } from '@engine/input/input_system';
import { property, serializable, skipSerialize } from '@engine/metadata/fields';
import { getWorldPos } from '../dino_snapshot';
import type { DinoManager } from './dino_manager';
import type { PlayerController } from '../player/player_controller';
import { WranglerMotionController } from '../player/wrangler_motion_controller';

function r2(v: number): number {
    return Math.round(v * 100.0) / 100.0;
}

function r3(v: number): number {
    return Math.round(v * 1000.0) / 1000.0;
}

/**
 * Real-time Game-Action & Animation Telemetry Recorder.
 *
 * Continuously records a lightweight fixed-tick ring buffer of:
 * - 10Hz player movement, input, stamina/composure, animation clip/time/speed, and nearest dinosaur state
 * - 60Hz exact discrete events (clip switches, frame-0 hangs, attacks, dodges, mantles, hits taken, dino KOs)
 *
 * Press F9 in Play Mode to dump a structured JSON block (`[ACTION_LOG_BEGIN]...[ACTION_LOG_END]`)
 * to the Gate Console for `tools/analyze-session.mjs` (or MCP console_get). Press F8 to clear buffer.
 */
@serializable()
export class ActionRecorder extends Component {
    @property({ group: 'Recorder', tooltip: 'Automatically record telemetry whenever Play Mode runs.' })
    public autoRecord: boolean = true;

    @property({ group: 'Recorder', min: 1, max: 30, step: 1, tooltip: 'Telemetry snapshot sample rate (Hz).' })
    public sampleHz: number = 10;

    @property({ group: 'Recorder', min: 100, max: 6000, step: 100, tooltip: 'Maximum rolling frame samples retained.' })
    public maxFrames: number = 2400;

    @property({ group: 'Recorder', min: 50, max: 2000, step: 50, tooltip: 'Maximum rolling discrete events retained.' })
    public maxEvents: number = 600;

    @skipSerialize() public elapsed: number = 0.0;
    @skipSerialize() private sampleAccum: number = 0.0;
    @skipSerialize() private readonly frameJsons: string[] = [];
    @skipSerialize() private readonly eventJsons: string[] = [];

    // Edge-detection state for 60Hz discrete event logging
    @skipSerialize() private prevClip: string = '';
    @skipSerialize() private prevMode: string = '';
    @skipSerialize() private prevAttack: string = 'none';
    @skipSerialize() private prevDodging: boolean = false;
    @skipSerialize() private prevMantling: boolean = false;
    @skipSerialize() private prevComposure: number = 100.0;
    @skipSerialize() private prevBroken: boolean = false;
    @skipSerialize() private zeroAnimSeconds: number = 0.0;
    @skipSerialize() private hangReportedForClip: boolean = false;
    @skipSerialize() private prevAnimTime: number = -1.0;
    @skipSerialize() private staleTimeSeconds: number = 0.0;
    @skipSerialize() private staleReported: boolean = false;
    @skipSerialize() private totalClipSwitches: number = 0;
    @skipSerialize() private totalHangEvents: number = 0;
    @skipSerialize() private totalHitsTaken: number = 0;
    @skipSerialize() private totalDodges: number = 0;
    @skipSerialize() private totalAttacks: number = 0;

    public clear(): void {
        this.elapsed = 0.0;
        this.sampleAccum = 0.0;
        this.frameJsons.length = 0;
        this.eventJsons.length = 0;
        this.totalClipSwitches = 0;
        this.totalHangEvents = 0;
        this.totalHitsTaken = 0;
        this.totalDodges = 0;
        this.totalAttacks = 0;
        this.zeroAnimSeconds = 0.0;
        this.hangReportedForClip = false;
        this.staleTimeSeconds = 0.0;
        this.staleReported = false;
    }

    @skipSerialize() private pendingDump: boolean = false;
    @skipSerialize() private pendingClear: boolean = false;

    /** Called from GameManager.update() so single-frame F9/F8 key presses are NEVER missed! */
    public sampleHotkeys(): void {
        const input = this.node?.scene?.services.find(InputSystem) ?? null;
        if (input === null) return;
        if (input.isKeyPressed('F9')) this.pendingDump = true;
        if (input.isKeyPressed('F8')) this.pendingClear = true;
    }

    public step(dt: number, player: PlayerController | null, dinoManager: DinoManager | null): void {
        if (!this.autoRecord || player === null) return;

        if (this.pendingDump) {
            this.pendingDump = false;
            this.dumpToConsole(player);
        } else if (this.pendingClear) {
            this.pendingClear = false;
            this.clear();
            player.pushBanner('Action Recorder cleared (F9 to dump session log)', 2.4);
        }

        this.elapsed += dt;
        const move = player.movement;
        const combat = player.combat;
        const melee = combat?.melee ?? null;
        const hb = combat?.hurtbox ?? null;
        const motion = player.avatarRoot !== null ? player.avatarRoot.getComponent(WranglerMotionController) : null;

        const clip: string = motion !== null ? motion.currentClip : '';
        const mode: string = motion !== null ? motion.activeMode : (player.isSeated ? 'driving' : 'none');
        const animTime: number = motion !== null ? motion.animationTime : 0.0;
        const animDur: number = motion !== null ? motion.animationDuration : 0.0;
        const animSpd: number = motion !== null ? motion.speed : 1.0;
        const spd: number = move !== null ? move.speedXZ : 0.0;
        const yr: number = move !== null ? move.yawRate : 0.0;
        const eng: number = move !== null ? move.energy : 100.0;
        const comp: number = hb !== null ? hb.composure : 100.0;
        const atk: string = melee !== null ? melee.activeAttack : 'none';
        const dodging: boolean = move !== null && move.isDodging;
        const mantling: boolean = move !== null && move.isMantling;

        // 1. Detect 60Hz exact animation clip transitions & frame-0 / frozen-time hangs!
        if (!player.isSeated && motion !== null) {
            if (clip !== this.prevClip) {
                this.totalClipSwitches++;
                this.pushEvent(
                    `{"t":${r3(this.elapsed)},"ev":"CLIP","from":"${this.prevClip}","to":"${clip}","at":${r3(animTime)},"mode":"${mode}","spd":${r2(spd)},"mx":${r2(player.intent.moveX)},"mz":${r2(player.intent.moveZ)},"yr":${r2(yr)}}`,
                );
                this.prevClip = clip;
                this.zeroAnimSeconds = 0.0;
                this.hangReportedForClip = false;
                this.staleTimeSeconds = 0.0;
                this.staleReported = false;
            }
            const isIdleClip: boolean = clip === '' || clip === 'Idle_Loop' || clip === 'Idle_Tired_Loop';
            if (!isIdleClip && animTime < 0.03) {
                this.zeroAnimSeconds += dt;
                if (this.zeroAnimSeconds >= 0.14 && !this.hangReportedForClip) {
                    this.hangReportedForClip = true;
                    this.totalHangEvents++;
                    this.pushEvent(
                        `{"t":${r3(this.elapsed)},"ev":"HANG_F0","clip":"${clip}","mode":"${mode}","sec":${r2(this.zeroAnimSeconds)},"at":${r3(animTime)},"spd":${r2(spd)}}`,
                    );
                }
            } else {
                this.zeroAnimSeconds = 0.0;
            }
            if (!isIdleClip && this.prevAnimTime >= 0.0 && Math.abs(animTime - this.prevAnimTime) < 1e-4) {
                this.staleTimeSeconds += dt;
                if (this.staleTimeSeconds >= 0.16 && !this.staleReported) {
                    this.staleReported = true;
                    this.totalHangEvents++;
                    this.pushEvent(
                        `{"t":${r3(this.elapsed)},"ev":"HANG_STALE","clip":"${clip}","mode":"${mode}","sec":${r2(this.staleTimeSeconds)},"at":${r3(animTime)}}`,
                    );
                }
            } else {
                this.staleTimeSeconds = 0.0;
            }
            this.prevAnimTime = animTime;
        }
        this.prevMode = mode;

        // 2. Detect discrete combat & movement events
        if (atk !== 'none' && atk !== this.prevAttack) {
            this.totalAttacks++;
            this.pushEvent(`{"t":${r3(this.elapsed)},"ev":"ATK","kind":"${atk}","eng":${r2(eng)}}`);
        }
        this.prevAttack = atk;

        if (dodging && !this.prevDodging) {
            this.totalDodges++;
            this.pushEvent(`{"t":${r3(this.elapsed)},"ev":"DODGE","eng":${r2(eng)}}`);
        }
        this.prevDodging = dodging;

        if (mantling && !this.prevMantling) {
            const hi: boolean = move !== null && move.mantleHigh;
            this.pushEvent(`{"t":${r3(this.elapsed)},"ev":"MANTLE","high":${hi ? 'true' : 'false'}}`);
        }
        this.prevMantling = mantling;

        if (comp < this.prevComposure - 0.5) {
            this.totalHitsTaken++;
            const hw: string = hb !== null ? hb.hitWeight : 'light';
            this.pushEvent(
                `{"t":${r3(this.elapsed)},"ev":"HIT_TAKEN","weight":"${hw}","dmg":${r2(this.prevComposure - comp)},"comp":${r2(comp)}}`,
            );
        }
        this.prevComposure = comp;

        const broken: boolean = hb !== null && hb.knockedDown;
        if (broken && !this.prevBroken) {
            this.pushEvent(`{"t":${r3(this.elapsed)},"ev":"BROKEN"}`);
        }
        this.prevBroken = broken;

        // 3. Periodic telemetry frame snapshot (default 10Hz)
        const period: number = 1.0 / Math.max(1, this.sampleHz);
        this.sampleAccum += dt;
        if (this.sampleAccum >= period) {
            this.sampleAccum -= period;
            let px: number = 0.0;
            let pz: number = 0.0;
            if (player.node !== null) {
                const wp = getWorldPos(player.node);
                px = wp.x;
                pz = wp.z;
            }
            const vx: number = move !== null ? move.velX : 0.0;
            const vz: number = move !== null ? move.velZ : 0.0;
            const yaw: number = move !== null ? move.facingYaw : 0.0;
            const lvx: number = motion !== null ? motion.localVelX : 0.0;
            const lvz: number = motion !== null ? motion.localVelZ : 0.0;
            const lockName: string = combat?.lockedDino !== null && combat?.lockedDino !== undefined
                ? combat.lockedDino.displayName()
                : '';

            // Nearest active dinosaur telemetry
            let nearSp: string = '';
            let nearDist: number = 999.0;
            let nearSt: string = '';
            let nearStam: number = 0.0;
            let nearSpd: number = 0.0;
            if (dinoManager !== null) {
                const dinos = dinoManager.allDinos;
                for (let i: number = 0; i < dinos.length; i++) {
                    const ai = dinos[i]!;
                    const dx: number = ai.snapshot.posX - px;
                    const dz: number = ai.snapshot.posZ - pz;
                    const d: number = Math.sqrt(dx * dx + dz * dz);
                    if (d < nearDist) {
                        nearDist = d;
                        nearSp = ai.species;
                        nearSt = ai.snapshot.behaviorState;
                        nearStam = ai.snapshot.stamina;
                        nearSpd = ai.snapshot.speed;
                    }
                }
            }

            let frameJson: string = `{"t":${r2(this.elapsed)},"x":${r2(px)},"z":${r2(pz)},"vx":${r2(vx)},"vz":${r2(vz)}`;
            frameJson += `,"lvx":${r2(lvx)},"lvz":${r2(lvz)},"spd":${r2(spd)},"yaw":${r2(yaw)},"yr":${r2(yr)}`;
            frameJson += `,"mx":${r2(player.intent.moveX)},"mz":${r2(player.intent.moveZ)},"seat":${player.isSeated ? 1 : 0}`;
            frameJson += `,"eng":${r2(eng)},"comp":${r2(comp)},"lock":"${lockName}","mode":"${mode}","clip":"${clip}"`;
            frameJson += `,"at":${r3(animTime)},"ad":${r2(animDur)},"aspd":${r2(animSpd)},"atk":"${atk}"`;
            frameJson += `,"nd":"${nearSp}","ndist":${r2(nearDist)},"nst":"${nearSt}","nstam":${r2(nearStam)},"nspd":${r2(nearSpd)}}`;

            this.frameJsons.push(frameJson);
            if (this.frameJsons.length > this.maxFrames) {
                this.frameJsons.shift();
            }
        }
    }

    public dumpToConsole(player: PlayerController | null): void {
        let payload: string = `{"version":1,"duration":${r2(this.elapsed)},"summary":{"frames":${this.frameJsons.length},"events":${this.eventJsons.length}`;
        payload += `,"clipSwitches":${this.totalClipSwitches},"hangEvents":${this.totalHangEvents},"attacks":${this.totalAttacks},"dodges":${this.totalDodges},"hitsTaken":${this.totalHitsTaken}}`;
        payload += `,"events":[${this.eventJsons.join(',')}],"frames":[${this.frameJsons.join(',')}]}`;
        console.log('[ACTION_LOG_BEGIN]');
        console.log(payload);
        console.log('[ACTION_LOG_END]');
        player?.pushBanner(`Action Log dumped to Console (${this.frameJsons.length} frames, ${this.eventJsons.length} events | F8 clears)`, 4.0);
    }

    private pushEvent(json: string): void {
        this.eventJsons.push(json);
        if (this.eventJsons.length > this.maxEvents) {
            this.eventJsons.shift();
        }
    }
}
