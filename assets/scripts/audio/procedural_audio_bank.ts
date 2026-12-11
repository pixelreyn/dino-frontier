import type { AudioManager } from '@engine/audio/audio_manager';
import type { SoundAsset } from '@engine/audio/sound_asset';

const SAMPLE_RATE: number = 22050;
const TWO_PI: number = Math.PI * 2.0;

class SeededNoise {
    private s: number;
    constructor(seed: number) {
        this.s = seed | 0;
        if (this.s === 0) this.s = 0x6d2b79f5;
    }
    public next(): number {
        let x: number = this.s;
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        this.s = x;
        return ((x >>> 0) / 4294967296.0) * 2.0 - 1.0;
    }
}

function softClip(x: number): number {
    return Math.tanh(x);
}

/** Make a buffer loop seamlessly by crossfading the tail into the head. */
function makeSeamlessLoop(buf: Float32Array, crossfadeSamples: number): void {
    const n: number = buf.length;
    const cf: number = Math.min(crossfadeSamples, Math.floor(n / 4));
    if (cf <= 0) return;
    for (let i: number = 0; i < cf; i++) {
        const t: number = i / cf;
        const fadeIn: number = Math.sin(t * Math.PI * 0.5);
        const fadeOut: number = Math.cos(t * Math.PI * 0.5);
        const tailIdx: number = n - cf + i;
        buf[i] = buf[i]! * fadeIn + buf[tailIdx]! * fadeOut;
    }
    // Trim tail smoothly to match start
    const out = new Float32Array(n - cf);
    for (let i: number = 0; i < out.length; i++) {
        out[i] = buf[i]!;
    }
    buf.set(out.subarray(0, Math.min(buf.length, out.length)));
}

function createSeamless(buf: Float32Array, crossfadeSamples: number): Float32Array {
    const n: number = buf.length;
    const cf: number = Math.min(crossfadeSamples, Math.floor(n / 4));
    if (cf <= 0) return buf;
    const out = new Float32Array(n - cf);
    for (let i: number = 0; i < out.length; i++) {
        out[i] = buf[i]!;
    }
    for (let i: number = 0; i < cf; i++) {
        const t: number = i / cf;
        const fadeIn: number = Math.sin(t * Math.PI * 0.5);
        const fadeOut: number = Math.cos(t * Math.PI * 0.5);
        out[i] = out[i]! * fadeIn + buf[n - cf + i]! * fadeOut;
    }
    return out;
}

/** Synthesize crisp electric stun-rod light swing (airy whip + sharp high-freq taser crackle, zero metallic wobble). */
function synthStunSwing(): Float32Array {
    const dur: number = 0.20;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const rng = new SeededNoise(101);
    let lp1: number = 0.0;
    let lp2: number = 0.0;
    let prevNoise: number = 0.0;
    let arcEnv: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const u: number = t / dur;
        // Fast airy baton whoosh (bandpass noise sweeping smoothly)
        const whooshEnv: number = Math.sin(Math.min(1.0, u * 2.8) * Math.PI * 0.5) * Math.pow(1.0 - u, 1.8);
        const w: number = rng.next();
        const cutHi: number = 0.28 - 0.16 * u;
        const cutLo: number = 0.06 - 0.03 * u;
        lp1 += (w - lp1) * cutHi;
        lp2 += (w - lp2) * cutLo;
        const whoosh: number = (lp1 - lp2) * 1.45 * whooshEnv;

        // Sharp electrical taser snap/crackle (high-passed micro-impulses at ~95 Hz buzz)
        const hp: number = w - prevNoise * 0.86;
        prevNoise = w;
        const buzzGate: number = (Math.sin(TWO_PI * 95.0 * t) > 0.35 || Math.abs(w) > 0.92) ? 1.0 : 0.15;
        if (Math.abs(w) > 0.94) arcEnv = 1.0;
        arcEnv *= 0.92;
        const zapEnv: number = Math.exp(-u * 3.8) * (u < 0.06 ? u / 0.06 : 1.0);
        const crackle: number = hp * (0.42 * buzzGate + 0.55 * arcEnv) * zapEnv;

        out[i] = softClip((whoosh + crackle) * 1.25) * 0.68;
    }
    return out;
}

/** Synthesize punchy heavy stun-rod ground slam (deep clean impact thump + crisp Tesla arc discharge). */
function synthStunSlam(): Float32Array {
    const dur: number = 0.44;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const rng = new SeededNoise(202);
    let subPhase: number = 0.0;
    let prevW: number = 0.0;
    let lpDirt: number = 0.0;
    let arcEnv: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const u: number = t / dur;
        // Clean sub-bass ground thud (105 Hz -> 38 Hz over ~90ms)
        const subFreq: number = 105.0 * Math.exp(-t * 16.0) + 38.0;
        subPhase += (TWO_PI * subFreq) / SAMPLE_RATE;
        const subEnv: number = Math.sin(Math.min(1.0, t / 0.006) * Math.PI * 0.5) * Math.exp(-t * 9.5);
        const sub: number = Math.sin(subPhase) * subEnv * 1.05;

        // Earthy crunch + sharp high-voltage electric arc crackle
        const w: number = rng.next();
        lpDirt += (w - lpDirt) * 0.14;
        const dirtImpact: number = lpDirt * Math.exp(-t * 14.0) * 0.65;

        const hp: number = w - prevW * 0.88;
        prevW = w;
        if (Math.abs(w) > 0.90) arcEnv = 1.0;
        arcEnv *= 0.94;
        const buzz: number = Math.sin(TWO_PI * 110.0 * t) > 0.25 ? 0.85 : 0.2;
        const zapEnv: number = Math.exp(-u * 3.4) * (u < 0.03 ? u / 0.03 : 1.0);
        const zap: number = hp * (0.45 * buzz + 0.70 * arcEnv) * zapEnv;

        out[i] = softClip((sub + dirtImpact + zap) * 1.25) * 0.80;
    }
    return out;
}

/** Synthesize crisp non-lethal hit impact (thud + subtle stun spark). */
function synthHitImpact(): Float32Array {
    const dur: number = 0.22;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const rng = new SeededNoise(303);
    let p: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const f: number = 170.0 * Math.exp(-t * 16.0) + 52.0;
        p += (TWO_PI * f) / SAMPLE_RATE;
        const env: number = Math.exp(-t * 15.0);
        const spark: number = rng.next() * Math.exp(-t * 28.0) * 0.35;
        out[i] = softClip((Math.sin(p) * env + spark) * 1.3) * 0.72;
    }
    return out;
}

/** Synthesize spinning bola throw whoosh. */
function synthBolaThrow(): Float32Array {
    const dur: number = 0.32;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const rng = new SeededNoise(404);
    let lp: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const u: number = t / dur;
        const env: number = Math.sin(u * Math.PI) * (0.65 + 0.35 * Math.sin(t * 58.0));
        const noise: number = rng.next();
        lp += (noise - lp) * (0.12 + 0.22 * u);
        const tone: number = Math.sin(TWO_PI * (240.0 + 180.0 * u) * t) * 0.25;
        out[i] = softClip((lp * 1.1 + tone) * env) * 0.62;
    }
    return out;
}

/** Synthesize shock trap snap + electric snare chime. */
function synthTrapSnap(): Float32Array {
    const dur: number = 0.36;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const rng = new SeededNoise(505);
    let p: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const f: number = 520.0 + 380.0 * Math.exp(-t * 14.0);
        p += (TWO_PI * f) / SAMPLE_RATE;
        const snap: number = rng.next() * Math.exp(-t * 42.0) * 0.75;
        const hum: number = (Math.sin(p) * 0.5 + Math.sin(p * 1.5) * 0.3) * Math.exp(-t * 7.0);
        out[i] = softClip((snap + hum) * 1.2) * 0.68;
    }
    return out;
}

/** Synthesize soft organic footstep on dirt/meadow grass (pure filtered noise — zero metallic ping). */
function synthFootstep(): Float32Array {
    const dur: number = 0.11;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const rng = new SeededNoise(606);
    let lowLp: number = 0.0;
    let midLp: number = 0.0;
    let hiLp: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const w: number = rng.next();
        // Muffled soft heel thump on soil (~140 Hz low-pass noise, short)
        lowLp += (w - lowLp) * 0.04;
        const heelEnv: number = Math.sin(Math.min(1.0, t / 0.012) * Math.PI * 0.5) * Math.exp(-t * 42.0);
        // Gentle grassy/sandy scuff (bandpass ~700-2200 Hz, slightly delayed)
        midLp += (w - midLp) * 0.24;
        hiLp += (w - hiLp) * 0.08;
        const scuffT: number = Math.max(0.0, t - 0.012);
        const scuffEnv: number = Math.sin(Math.min(1.0, scuffT / 0.018) * Math.PI * 0.5) * Math.exp(-scuffT * 30.0);
        const sample: number = lowLp * 2.4 * heelEnv + (midLp - hiLp) * 0.95 * scuffEnv;
        out[i] = softClip(sample * 1.15) * 0.44;
    }
    return out;
}

/** Synthesize jump / dodge airy whoosh. */
function synthWhoosh(): Float32Array {
    const dur: number = 0.22;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const rng = new SeededNoise(707);
    let lp: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const u: number = t / dur;
        const env: number = Math.sin(u * Math.PI) * Math.exp(-u * 1.6);
        const noise: number = rng.next();
        lp += (noise - lp) * (0.08 + 0.18 * (1.0 - u));
        out[i] = softClip(lp * 1.6 * env) * 0.46;
    }
    return out;
}

/** Synthesize mechanical DSLR field-camera shutter click. */
function synthCameraShutter(): Float32Array {
    const dur: number = 0.15;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const rng = new SeededNoise(808);
    let prev: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const n1: number = rng.next();
        const hp: number = n1 - prev * 0.72;
        prev = n1;
        const clickA: number = Math.exp(-t * 140.0);
        const clickB: number = t > 0.045 ? Math.exp(-(t - 0.045) * 110.0) * 0.85 : 0.0;
        const mech: number = Math.sin(TWO_PI * 1650.0 * t) * 0.28 * (clickA + clickB);
        out[i] = softClip((hp * 0.85 * (clickA + clickB) + mech) * 1.3) * 0.65;
    }
    return out;
}

/** Synthesize crisp solid timber placement lock (woody knock + snug latch pop — self-contained & complete!). */
function synthBuildPlace(): Float32Array {
    const dur: number = 0.24;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const rng = new SeededNoise(850);
    let lp: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const w: number = rng.next();
        lp += (w - lp) * 0.18;
        // 1. Solid timber thump on drop (0..80ms)
        const thud: number = (Math.sin(TWO_PI * (128.0 * Math.exp(-t * 14.0) + 62.0) * t) * 0.85 + lp * 0.55) * Math.exp(-t * 26.0);
        // 2. Crisp mechanical bolt/latch click at 55ms + warm resolved major-triad wood marimba pop (C5 + G5 -> C6)
        const latchT: number = t - 0.055;
        let latch: number = 0.0;
        if (latchT >= 0.0) {
            const snapEnv: number = Math.exp(-latchT * 58.0);
            const popEnv: number = Math.sin(Math.min(1.0, latchT / 0.008) * Math.PI * 0.5) * Math.exp(-latchT * 18.0);
            latch = (w * 0.35 * snapEnv) + (Math.sin(TWO_PI * 523.25 * latchT) * 0.42 + Math.sin(TWO_PI * 1046.5 * latchT) * 0.18) * popEnv;
        }
        out[i] = softClip((thud * 0.95 + latch * 0.78) * 1.2) * 0.64;
    }
    return out;
}

/** Synthesize light wooden stake peg tap when anchoring a fence start post. */
function synthBuildPost(): Float32Array {
    const dur: number = 0.13;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const rng = new SeededNoise(855);
    let lp: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        lp += (rng.next() - lp) * 0.22;
        const env: number = Math.exp(-t * 36.0);
        const knock: number = (Math.sin(TWO_PI * 240.0 * t) * 0.55 + Math.sin(TWO_PI * 415.0 * t) * 0.25 + lp * 0.50) * env;
        out[i] = softClip(knock * 1.15) * 0.52;
    }
    return out;
}

/** Synthesize demolish crunch. */
function synthBuildDemolish(): Float32Array {
    const dur: number = 0.26;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const rng = new SeededNoise(909);
    let lp: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const noise: number = rng.next();
        lp += (noise - lp) * 0.25;
        const env: number = Math.exp(-t * 11.5);
        const low: number = Math.sin(TWO_PI * (110.0 - 50.0 * (t / dur)) * t) * env;
        out[i] = softClip((lp * 0.9 + low * 0.7) * env) * 0.56;
    }
    return out;
}

/** Synthesize soft warm UI tap. */
function synthUiClick(): Float32Array {
    const dur: number = 0.065;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const env: number = Math.exp(-t * 68.0);
        out[i] = (Math.sin(TWO_PI * 660.0 * t) * 0.55 + Math.sin(TWO_PI * 990.0 * t) * 0.30) * env * 0.38;
    }
    return out;
}

/** Synthesize seamless Safari Rig off-road engine purr loop (warm low-mid diesel/boxer rumble, modulated by RPM). */
function synthRigEngineLoop(): Float32Array {
    // 1.0s exact harmonic loop at 44 Hz fundamental (44 full cycles -> zero seam click!)
    const dur: number = 1.0;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const rng = new SeededNoise(1111);
    let lp: number = 0.0;
    const baseHz: number = 44.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const chug: number = 0.80 + 0.20 * Math.sin(TWO_PI * 11.0 * t);
        const h1: number = Math.sin(TWO_PI * baseHz * t) * 0.58;
        const h2: number = Math.sin(TWO_PI * baseHz * 2.0 * t + 0.4) * 0.44;
        const h3: number = Math.sin(TWO_PI * baseHz * 3.0 * t + 1.1) * 0.26;
        const h4: number = Math.sin(TWO_PI * baseHz * 4.0 * t) * 0.14;
        const noise: number = rng.next();
        lp += (noise - lp) * 0.10;
        out[i] = softClip((h1 + h2 + h3 + h4 + lp * 0.38) * chug * 1.35) * 0.68;
    }
    return out;
}

/** Synthesize turbo boost turbine whoosh. */
function synthBoostBurst(): Float32Array {
    const dur: number = 0.42;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const rng = new SeededNoise(1212);
    let lp: number = 0.0;
    let p: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const u: number = t / dur;
        const env: number = Math.sin(Math.min(1.0, u * 4.0) * Math.PI * 0.5) * Math.exp(-u * 2.4);
        const f: number = 180.0 + 520.0 * Math.pow(u, 0.7);
        p += (TWO_PI * f) / SAMPLE_RATE;
        const noise: number = rng.next();
        lp += (noise - lp) * (0.10 + 0.25 * u);
        out[i] = softClip((lp * 1.1 + Math.sin(p) * 0.35) * env) * 0.55;
    }
    return out;
}

/** Synthesize Gallimimus chirpy avian flock call (FM bird-like warble). */
function synthDinoGalliCall(): Float32Array {
    const dur: number = 0.48;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    let p: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const u: number = t / dur;
        // Two quick rising chirps
        const c1: number = u < 0.42 ? Math.sin((u / 0.42) * Math.PI) : 0.0;
        const c2: number = u > 0.48 ? Math.sin(((u - 0.48) / 0.52) * Math.PI) : 0.0;
        const env: number = c1 * 0.85 + c2;
        const sweep: number = u < 0.45 ? 780.0 + 460.0 * (u / 0.45) : 920.0 + 540.0 * ((u - 0.45) / 0.55);
        const vibrato: number = Math.sin(TWO_PI * 26.0 * t) * 45.0;
        p += (TWO_PI * (sweep + vibrato)) / SAMPLE_RATE;
        const s: number = Math.sin(p) * 0.65 + Math.sin(p * 2.0) * 0.24 + Math.sin(p * 3.0) * 0.08;
        out[i] = softClip(s * env) * 0.58;
    }
    return out;
}

/** Synthesize Triceratops deep resonant brassy bellow. */
function synthDinoTrikeBellow(): Float32Array {
    const dur: number = 0.95;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const rng = new SeededNoise(1414);
    let p: number = 0.0;
    let lp: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const u: number = t / dur;
        const env: number = Math.sin(Math.min(1.0, u * 5.0) * Math.PI * 0.5) * Math.pow(1.0 - u, 0.75);
        const pitch: number = 108.0 + 28.0 * Math.sin(u * Math.PI) - 26.0 * u;
        const growl: number = 1.0 + 0.14 * Math.sin(TWO_PI * 24.0 * t);
        p += (TWO_PI * pitch) / SAMPLE_RATE;
        // Rich brass-like harmonic stack (resonant low-mid formants)
        const raw: number =
            Math.sin(p) * 0.55 +
            Math.sin(p * 2.0) * 0.42 +
            Math.sin(p * 3.0) * 0.26 +
            Math.sin(p * 4.0) * 0.14 +
            rng.next() * 0.14;
        lp += (raw - lp) * 0.22;
        out[i] = softClip(lp * growl * env * 1.6) * 0.75;
    }
    return out;
}

/** Synthesize Velociraptor organic avian-theropod double-bark (clean warm formant chirps, zero harsh static). */
function synthDinoRaptorBark(): Float32Array {
    const dur: number = 0.56;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const rng = new SeededNoise(1515);
    let p: number = 0.0;
    let breathLp: number = 0.0;
    let toneLp: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const u: number = t / dur;
        // Two crisp melodic avian barks ("kyip-kyah!") with gentle airy tail
        const b1: number = u < 0.30 ? Math.sin((u / 0.30) * Math.PI) : 0.0;
        const b2: number = (u > 0.38 && u < 0.80) ? Math.sin(((u - 0.38) / 0.42) * Math.PI) : 0.0;
        const env: number = b1 * 0.85 + b2;
        const localU: number = u < 0.34 ? (u / 0.30) : ((u - 0.38) / 0.42);
        const pitch: number = u < 0.34
            ? (540.0 + 260.0 * Math.sin(localU * Math.PI) - 110.0 * localU)
            : (480.0 + 210.0 * Math.sin(localU * Math.PI) - 160.0 * localU);
        const vibrato: number = Math.sin(TWO_PI * 34.0 * t) * 18.0;
        p += (TWO_PI * Math.max(180.0, pitch + vibrato)) / SAMPLE_RATE;
        const vocal: number = Math.sin(p) * 0.62 + Math.sin(p * 2.0) * 0.24 + Math.sin(p * 3.0) * 0.09;
        toneLp += (vocal - toneLp) * 0.38;
        const w: number = rng.next();
        breathLp += (w - breathLp) * 0.14;
        const breath: number = breathLp * 0.18 * env;
        out[i] = softClip((toneLp * env + breath) * 1.1) * 0.58;
    }
    return out;
}

/** Synthesize gentle celebratory chime when a dinosaur faints or is captured / healed. */
function synthCaptureChime(): Float32Array {
    const dur: number = 0.72;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const notes: readonly number[] = [523.25, 659.25, 783.99, 1046.5];
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        let acc: number = 0.0;
        for (let k: number = 0; k < notes.length; k++) {
            const onset: number = k * 0.085;
            if (t >= onset) {
                const dt: number = t - onset;
                const env: number = Math.sin(Math.min(1.0, dt / 0.008) * Math.PI * 0.5) * Math.exp(-dt * 5.2);
                const f: number = notes[k]!;
                acc += (Math.sin(TWO_PI * f * dt) * 0.7 + Math.sin(TWO_PI * f * 2.0 * dt) * 0.2) * env;
            }
        }
        out[i] = softClip(acc * 0.55) * 0.55;
    }
    return out;
}

/** Synthesize seamless 8-second silky meadow breeze loop (band-passed leaf rustle, zero sub-bass crackle!). */
function synthMeadowAmbienceLoop(): Float32Array {
    const dur: number = 8.8;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const raw = new Float32Array(n);
    const rng = new SeededNoise(2026);
    let lp: number = 0.0;
    let dcBlock: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const w: number = rng.next();
        // Smooth bandpass (~260 Hz - 1400 Hz) leaf breeze with gentle swell — zero DC/sub-bass rumble!
        lp += (w - lp) * 0.14;
        dcBlock += (lp - dcBlock) * 0.035;
        const breeze: number = lp - dcBlock;
        const gust: number = 0.55 + 0.45 * Math.sin(TWO_PI * (t / 8.0) + 0.35 * Math.sin(TWO_PI * (t / 4.0)));
        raw[i] = softClip(breeze * gust * 1.25) * 0.34;
    }
    return createSeamless(raw, Math.floor(SAMPLE_RATE * 0.8));
}

/** Synthesize one delicate distant songbird phrase (played sparingly every 10-18s, never spammed!). */
function synthDistantBirdChirp(): Float32Array {
    const dur: number = 0.42;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    let p: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const u: number = t / dur;
        const n1: number = u < 0.38 ? Math.sin((u / 0.38) * Math.PI) : 0.0;
        const n2: number = u > 0.48 ? Math.sin(((u - 0.48) / 0.52) * Math.PI) : 0.0;
        const env: number = n1 * 0.75 + n2;
        const f: number = u < 0.42
            ? (2150.0 + 340.0 * Math.sin((u / 0.42) * Math.PI))
            : (2420.0 + 460.0 * Math.sin(((u - 0.48) / 0.52) * Math.PI));
        p += (TWO_PI * f) / SAMPLE_RATE;
        out[i] = Math.sin(p) * env * 0.24;
    }
    return out;
}

/** Synthesize seamless 4-second cozy crackling campfire loop (3D spatialized). */
function synthCampfireLoop(): Float32Array {
    const dur: number = 4.4;
    const n: number = Math.floor(SAMPLE_RATE * dur);
    const raw = new Float32Array(n);
    const rng = new SeededNoise(3030);
    let lp: number = 0.0;
    let crackleEnv: number = 0.0;
    for (let i: number = 0; i < n; i++) {
        const w: number = rng.next();
        lp += (w - lp) * 0.045;
        if (Math.abs(w) > 0.9965) crackleEnv = 0.85;
        crackleEnv *= 0.965;
        const pop: number = rng.next() * crackleEnv * 0.55;
        raw[i] = softClip(lp * 1.45 + pop) * 0.55;
    }
    return createSeamless(raw, Math.floor(SAMPLE_RATE * 0.4));
}

/**
 * Synthesize seamless warm stylized frontier music loop (16 seconds, smooth crossfaded chords + marimba — zero seam cuts!).
 * 100% deterministic math — cozy Jurassic safari major-9th progression (Fmaj9 -> Cmaj9 -> Dm9 -> Gsus4).
 */
function synthFrontierMusicLoop(energetic: boolean): Float32Array {
    const loopSec: number = 16.0;
    const cfSec: number = 1.0;
    const n: number = Math.floor(SAMPLE_RATE * (loopSec + cfSec));
    const raw = new Float32Array(n);
    const chords: readonly (readonly number[])[] = [
        [174.61, 220.00, 261.63, 329.63, 392.00], // Fmaj9
        [130.81, 196.00, 246.94, 293.66, 329.63], // Cmaj9
        [146.83, 220.00, 261.63, 329.63, 349.23], // Dm9
        [196.00, 261.63, 293.66, 329.63, 392.00], // Gsus4/9
    ];
    const arpOrder: readonly number[] = energetic ? [0, 2, 4, 3, 1, 4, 2, 3] : [0, 2, 3, 4, 2, 3, 1, 4];
    const chordDur: number = 4.0;
    const stepDur: number = energetic ? 0.25 : 0.50;

    for (let i: number = 0; i < n; i++) {
        const t: number = i / SAMPLE_RATE;
        const wrappedT: number = t % loopSec;
        const chordIdx: number = Math.floor(wrappedT / chordDur);
        const chord = chords[chordIdx]!;
        const localChordT: number = (wrappedT % chordDur) / chordDur;
        // Smooth bell-curve envelope hits exact 0 at chord boundaries -> zero step-click or cut!
        const padEnv: number = Math.sin(localChordT * Math.PI);

        let pad: number = 0.0;
        for (let k: number = 0; k < 4; k++) {
            const f: number = chord[k]!;
            pad += Math.sin(TWO_PI * f * t) * 0.13;
        }
        pad *= padEnv * (energetic ? 0.68 : 0.88);

        const stepIdx: number = Math.floor(wrappedT / stepDur);
        const dt: number = wrappedT - stepIdx * stepDur;
        const noteIdx: number = arpOrder[stepIdx % arpOrder.length]!;
        const mf: number = chord[noteIdx]! * (energetic ? 2.0 : 1.0);
        const pluckEnv: number = Math.sin(Math.min(1.0, dt / 0.012) * Math.PI * 0.5) * Math.exp(-dt * (energetic ? 7.5 : 4.2));
        const marimba: number = (Math.sin(TWO_PI * mf * dt) * 0.78 + Math.sin(TWO_PI * mf * 3.0 * dt) * 0.12 * Math.exp(-dt * 18.0)) * pluckEnv * 0.30;

        let pulse: number = 0.0;
        if (energetic) {
            const beatDt: number = wrappedT % 0.5;
            const tomEnv: number = Math.exp(-beatDt * 18.0);
            const tomF: number = 95.0 * Math.exp(-beatDt * 14.0) + 52.0;
            pulse = Math.sin(TWO_PI * tomF * beatDt) * tomEnv * 0.22;
        }

        raw[i] = softClip(pad + marimba + pulse) * 0.42;
    }
    return createSeamless(raw, Math.floor(SAMPLE_RATE * cfSec));
}

export class ProceduralAudioBank {
    public readonly stunSwing: SoundAsset | null;
    public readonly stunSlam: SoundAsset | null;
    public readonly hitImpact: SoundAsset | null;
    public readonly bolaThrow: SoundAsset | null;
    public readonly trapSnap: SoundAsset | null;
    public readonly footstep: SoundAsset | null;
    public readonly whoosh: SoundAsset | null;
    public readonly cameraShutter: SoundAsset | null;
    public readonly buildPlace: SoundAsset | null;
    public readonly buildPost: SoundAsset | null;
    public readonly buildDemolish: SoundAsset | null;
    public readonly uiClick: SoundAsset | null;
    public readonly rigEngineLoop: SoundAsset | null;
    public readonly boostBurst: SoundAsset | null;
    public readonly dinoGalliCall: SoundAsset | null;
    public readonly dinoTrikeBellow: SoundAsset | null;
    public readonly dinoRaptorBark: SoundAsset | null;
    public readonly captureChime: SoundAsset | null;
    public readonly meadowAmbienceLoop: SoundAsset | null;
    public readonly distantBirdChirp: SoundAsset | null;
    public readonly campfireLoop: SoundAsset | null;
    public readonly musicCalmLoop: SoundAsset | null;
    public readonly musicWrangleLoop: SoundAsset | null;

    constructor(audio: AudioManager) {
        const mk = (samples: Float32Array): SoundAsset | null => audio.createSoundFromPcm(samples, SAMPLE_RATE, 1);
        this.stunSwing = mk(synthStunSwing());
        this.stunSlam = mk(synthStunSlam());
        this.hitImpact = mk(synthHitImpact());
        this.bolaThrow = mk(synthBolaThrow());
        this.trapSnap = mk(synthTrapSnap());
        this.footstep = mk(synthFootstep());
        this.whoosh = mk(synthWhoosh());
        this.cameraShutter = mk(synthCameraShutter());
        this.buildPlace = mk(synthBuildPlace());
        this.buildPost = mk(synthBuildPost());
        this.buildDemolish = mk(synthBuildDemolish());
        this.uiClick = mk(synthUiClick());
        this.rigEngineLoop = mk(synthRigEngineLoop());
        this.boostBurst = mk(synthBoostBurst());
        this.dinoGalliCall = mk(synthDinoGalliCall());
        this.dinoTrikeBellow = mk(synthDinoTrikeBellow());
        this.dinoRaptorBark = mk(synthDinoRaptorBark());
        this.captureChime = mk(synthCaptureChime());
        this.meadowAmbienceLoop = mk(synthMeadowAmbienceLoop());
        this.distantBirdChirp = mk(synthDistantBirdChirp());
        this.campfireLoop = mk(synthCampfireLoop());
        this.musicCalmLoop = mk(synthFrontierMusicLoop(false));
        this.musicWrangleLoop = mk(synthFrontierMusicLoop(true));
    }

    public dispose(): void {
        this.stunSwing?.dispose();
        this.stunSlam?.dispose();
        this.hitImpact?.dispose();
        this.bolaThrow?.dispose();
        this.trapSnap?.dispose();
        this.footstep?.dispose();
        this.whoosh?.dispose();
        this.cameraShutter?.dispose();
        this.buildPlace?.dispose();
        this.buildPost?.dispose();
        this.buildDemolish?.dispose();
        this.uiClick?.dispose();
        this.rigEngineLoop?.dispose();
        this.boostBurst?.dispose();
        this.dinoGalliCall?.dispose();
        this.dinoTrikeBellow?.dispose();
        this.dinoRaptorBark?.dispose();
        this.captureChime?.dispose();
        this.meadowAmbienceLoop?.dispose();
        this.distantBirdChirp?.dispose();
        this.campfireLoop?.dispose();
        this.musicCalmLoop?.dispose();
        this.musicWrangleLoop?.dispose();
    }
}

export function createProceduralAudioBank(audio: AudioManager): ProceduralAudioBank {
    void makeSeamlessLoop;
    return new ProceduralAudioBank(audio);
}
