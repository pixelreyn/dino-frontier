/**
 * Dino Frontier — M2 Props & Skinned Wrangler Baker
 * Bakes:
 *   - Skinned 14-joint `wrangler_avatar.glb` (with Wrangler Prod rigged to `baton` joint!)
 *   - `wrangler_baton.glb`, `tranq_bolas.glb`, `sonic_lure.glb`, `net_trap.glb`
 *   - `ranch_dropoff_pad.glb`, `stun_burst.glb`, `lock_reticle.glb`
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SkinnedGlbBuilder, validateGlbsWithGate } from './glb-sculpt.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');
const outDir = path.join(projectRoot, 'assets', 'models', 'props');
const gateEngineDir = path.resolve(projectRoot, '..', 'gate-engine');

fs.mkdirSync(outDir, { recursive: true });

const PROP_PALETTE = {
    SkinWarm:    { baseColor: [0.92, 0.74, 0.58, 1.0], metallic: 0.0, roughness: 0.60 },
    KhakiVest:   { baseColor: [0.80, 0.68, 0.44, 1.0], metallic: 0.0, roughness: 0.72 },
    ShirtCream:  { baseColor: [0.95, 0.92, 0.84, 1.0], metallic: 0.0, roughness: 0.70 },
    CargoPants:  { baseColor: [0.34, 0.42, 0.36, 1.0], metallic: 0.0, roughness: 0.76 },
    Leather:     { baseColor: [0.42, 0.25, 0.14, 1.0], metallic: 0.05, roughness: 0.54 },
    HatBrim:     { baseColor: [0.64, 0.46, 0.28, 1.0], metallic: 0.0, roughness: 0.74 },
    TealScarf:   { baseColor: [0.14, 0.64, 0.58, 1.0], metallic: 0.0, roughness: 0.52 },
    SteelDark:   { baseColor: [0.22, 0.25, 0.29, 1.0], metallic: 0.65, roughness: 0.36 },
    SteelLight:  { baseColor: [0.76, 0.80, 0.84, 1.0], metallic: 0.70, roughness: 0.28 },
    CyanGlow:    { baseColor: [0.20, 0.94, 0.90, 1.0], metallic: 0.1, roughness: 0.20, emissive: [0.20, 0.94, 0.90], emissiveStrength: 2.2 },
    GoldGlow:    { baseColor: [0.99, 0.78, 0.20, 1.0], metallic: 0.1, roughness: 0.22, emissive: [0.99, 0.74, 0.18], emissiveStrength: 2.2 },
    CoralAccent: { baseColor: [0.95, 0.42, 0.24, 1.0], metallic: 0.05, roughness: 0.42 },
    RopeNet:     { baseColor: [0.86, 0.78, 0.56, 1.0], metallic: 0.0, roughness: 0.82 },
    PadConcrete: { baseColor: [0.68, 0.66, 0.60, 1.0], metallic: 0.0, roughness: 0.84 },
    TimberWarm:  { baseColor: [0.56, 0.37, 0.22, 1.0], metallic: 0.0, roughness: 0.78 },
    EyeDark:     { baseColor: [0.08, 0.09, 0.10, 1.0], metallic: 0.1, roughness: 0.14 },
};

// 1. 14-Joint Skinned Stylized Wrangler Avatar (~1.85m tall, feet at y=0, facing +Z, Prod in right hand!)
function buildWranglerAvatar() {
    const g = new SkinnedGlbBuilder('WranglerAvatar', PROP_PALETTE);

    // 14-joint humanoid skeleton compatible with Gate's AnimatedMesh3D GPU skinning!
    g.addBone('root', null, [0, 0, 0]);
    g.addBone('hips', 'root', [0, 0.88, 0]);
    g.addBone('spine', 'hips', [0, 1.08, 0]);
    g.addBone('head', 'spine', [0, 1.48, 0]);

    for (const [tag, sx] of [['L', -1], ['R', 1]]) {
        g.addBone(`leg.${tag}.upper`, 'hips', [sx * 0.14, 0.86, 0]);
        g.addBone(`leg.${tag}.lower`, `leg.${tag}.upper`, [sx * 0.14, 0.44, 0]);

        g.addBone(`arm.${tag}.upper`, 'spine', [sx * 0.26, 1.34, 0]);
        g.addBone(`arm.${tag}.lower`, `arm.${tag}.upper`, [sx * 0.29, 1.12, 0.04]);
    }
    // Wrangler Prod baton rigged directly into the right hand (`arm.R.lower`)!
    g.addBone('baton', 'arm.R.lower', [0.29, 0.90, 0.14]);

    // Skinned legs & sturdy boots
    for (const [tag, sx] of [['L', -1], ['R', 1]]) {
        const bUp = `leg.${tag}.upper`;
        const bLo = `leg.${tag}.lower`;
        g.addSmoothLoft([
            { pos: [sx * 0.14, 0.0, 0.02], rx: 0.085, ry: 0.11, upHint: [0, 0, 1], bw: [[bLo, 1.0]] },
            { pos: [sx * 0.14, 0.22, 0.0], rx: 0.078, ry: 0.088, upHint: [0, 0, 1], bw: [[bLo, 1.0]] },
            { pos: [sx * 0.14, 0.44, 0.0], rx: 0.082, ry: 0.088, upHint: [0, 0, 1], bw: [[bUp, 0.45], [bLo, 0.55]] },
            { pos: [sx * 0.14, 0.66, 0.0], rx: 0.090, ry: 0.094, upHint: [0, 0, 1], bw: [[bUp, 1.0]] },
            { pos: [sx * 0.13, 0.88, 0.0], rx: 0.098, ry: 0.102, upHint: [0, 0, 1], bw: [['hips', 0.5], [bUp, 0.5]] },
        ], 'CargoPants', {
            segs: 10,
            startCapDepth: 0.0,
            faceMatFn: (ri) => (ri === 0 ? 'Leather' : 'CargoPants'),
        });

        // Skinned arms (shirt sleeves + forearms + hands)
        const aUp = `arm.${tag}.upper`;
        const aLo = `arm.${tag}.lower`;
        g.addSmoothLoft([
            { pos: [sx * 0.26, 1.34, 0.0], rx: 0.068, ry: 0.068, upHint: [0, 0, 1], bw: [[aUp, 0.8], ['spine', 0.2]] },
            { pos: [sx * 0.29, 1.12, 0.04], rx: 0.058, ry: 0.058, upHint: [0, 0, 1], bw: [[aUp, 0.5], [aLo, 0.5]] },
            { pos: [sx * 0.29, 0.90, 0.14], rx: 0.050, ry: 0.050, upHint: [0, 0, 1], bw: [[aLo, 1.0]] },
        ], 'ShirtCream', {
            segs: 8,
            faceMatFn: (ri) => (ri >= 1 ? 'SkinWarm' : 'ShirtCream'),
        });
    }

    // Wrangler Tranquilizer Prod welded onto the right hand `baton` bone (glowing cyan tip!)
    g.addSmoothLoft([
        { pos: [0.29, 0.90, 0.10], rx: 0.032, ry: 0.032, bw: [['baton', 1.0]] },
        { pos: [0.29, 0.90, 0.34], rx: 0.035, ry: 0.035, bw: [['baton', 1.0]] },
        { pos: [0.29, 0.90, 0.44], rx: 0.052, ry: 0.052, bw: [['baton', 1.0]] },
        { pos: [0.29, 0.90, 0.98], rx: 0.030, ry: 0.030, bw: [['baton', 1.0]] },
        { pos: [0.29, 0.90, 1.16], rx: 0.048, ry: 0.048, bw: [['baton', 1.0]] },
    ], 'SteelDark', {
        segs: 10,
        faceMatFn: (ri) => (ri === 0 ? 'Leather' : (ri >= 3 ? 'CyanGlow' : 'SteelDark')),
    });
    g.addSmoothSphere([0.29, 0.90, 1.24], 0.064, 0.064, 0.074, 'CyanGlow', [['baton', 1.0]], 6, 10);

    // Torso (utility belt + khaki safari vest + teal neckerchief)
    g.addSmoothLoft([
        { pos: [0, 0.82, 0.0], rx: 0.21, ry: 0.15, upHint: [0, 0, 1], bw: [['hips', 1.0]] },
        { pos: [0, 0.96, 0.0], rx: 0.22, ry: 0.16, upHint: [0, 0, 1], bw: [['hips', 0.4], ['spine', 0.6]] },
        { pos: [0, 1.24, 0.0], rx: 0.24, ry: 0.17, upHint: [0, 0, 1], bw: [['spine', 1.0]] },
        { pos: [0, 1.40, 0.0], rx: 0.18, ry: 0.14, upHint: [0, 0, 1], bw: [['spine', 0.8], ['head', 0.2]] },
        { pos: [0, 1.46, 0.0], rx: 0.11, ry: 0.11, upHint: [0, 0, 1], bw: [['head', 1.0]] },
    ], 'KhakiVest', {
        segs: 12,
        faceMatFn: (ri) => (ri === 0 ? 'Leather' : (ri >= 3 ? 'TealScarf' : 'KhakiVest')),
    });

    // Explorer backpack on spine
    g.addSmoothLoft([
        { pos: [0, 0.98, -0.20], rx: 0.17, ry: 0.09, upHint: [0, 0, 1], bw: [['spine', 1.0]] },
        { pos: [0, 1.18, -0.21], rx: 0.18, ry: 0.10, upHint: [0, 0, 1], bw: [['spine', 1.0]] },
        { pos: [0, 1.36, -0.19], rx: 0.16, ry: 0.09, upHint: [0, 0, 1], bw: [['spine', 1.0]] },
    ], 'Leather', { segs: 10 });

    // Head + eyes + Wide-brim Safari Explorer Hat!
    g.addSmoothSphere([0, 1.60, 0.02], 0.145, 0.155, 0.145, 'SkinWarm', [['head', 1.0]], 8, 12);
    for (const sx of [-1, 1]) {
        g.addSmoothSphere([sx * 0.055, 1.62, 0.135], 0.022, 0.026, 0.020, 'EyeDark', [['head', 1.0]], 5, 8);
    }
    g.addSmoothLoft([
        { pos: [0, 1.68, 0.0], rx: 0.30, ry: 0.31, upHint: [0, 0, 1], bw: [['head', 1.0]] },
        { pos: [0, 1.71, 0.0], rx: 0.30, ry: 0.31, upHint: [0, 0, 1], bw: [['head', 1.0]] },
        { pos: [0, 1.73, 0.0], rx: 0.17, ry: 0.18, upHint: [0, 0, 1], bw: [['head', 1.0]] },
        { pos: [0, 1.77, 0.0], rx: 0.165, ry: 0.175, upHint: [0, 0, 1], bw: [['head', 1.0]] },
        { pos: [0, 1.88, 0.0], rx: 0.13, ry: 0.14, upHint: [0, 0, 1], bw: [['head', 1.0]] },
    ], 'HatBrim', {
        segs: 14,
        faceMatFn: (ri) => (ri === 2 ? 'TealScarf' : 'HatBrim'),
    });

    return g.toGlbBuffer();
}

function buildWranglerBaton() {
    const g = new SkinnedGlbBuilder('WranglerBaton', PROP_PALETTE);
    g.addSmoothLoft([
        { pos: [0, 0, 0.0], rx: 0.032, ry: 0.032 },
        { pos: [0, 0, 0.24], rx: 0.034, ry: 0.034 },
        { pos: [0, 0, 0.32], rx: 0.048, ry: 0.048 },
        { pos: [0, 0, 0.78], rx: 0.028, ry: 0.028 },
        { pos: [0, 0, 0.94], rx: 0.042, ry: 0.042 },
    ], 'SteelDark', {
        segs: 10,
        faceMatFn: (ri) => (ri === 0 ? 'Leather' : (ri >= 3 ? 'CyanGlow' : 'SteelDark')),
    });
    g.addSmoothSphere([0, 0, 1.00], 0.055, 0.055, 0.065, 'CyanGlow', null, 6, 10);
    return g.toGlbBuffer();
}

function buildTranqBolas() {
    const g = new SkinnedGlbBuilder('TranqBolas', PROP_PALETTE);
    g.addSmoothLoft([
        { pos: [-0.42, 0, 0], rx: 0.018, ry: 0.018 },
        { pos: [0.0, 0, 0], rx: 0.022, ry: 0.022 },
        { pos: [0.42, 0, 0], rx: 0.018, ry: 0.018 },
    ], 'CyanGlow', { segs: 8 });
    g.addSmoothSphere([-0.46, 0, 0], 0.11, 0.11, 0.11, 'CoralAccent', null, 6, 10);
    g.addSmoothSphere([0.46, 0, 0], 0.11, 0.11, 0.11, 'CoralAccent', null, 6, 10);
    return g.toGlbBuffer();
}

function buildSonicLure() {
    const g = new SkinnedGlbBuilder('SonicLure', PROP_PALETTE);
    g.addSmoothLoft([
        { pos: [0, 0.0, 0], rx: 0.34, ry: 0.34, upHint: [0, 0, 1] },
        { pos: [0, 0.18, 0], rx: 0.24, ry: 0.24, upHint: [0, 0, 1] },
        { pos: [0, 0.42, 0], rx: 0.16, ry: 0.16, upHint: [0, 0, 1] },
        { pos: [0, 0.72, 0], rx: 0.22, ry: 0.22, upHint: [0, 0, 1] },
        { pos: [0, 0.88, 0], rx: 0.10, ry: 0.10, upHint: [0, 0, 1] },
    ], 'SteelDark', {
        segs: 10,
        startCapDepth: 0.0,
        faceMatFn: (ri) => (ri >= 2 ? 'GoldGlow' : 'SteelDark'),
    });
    return g.toGlbBuffer();
}

function buildNetTrap() {
    const g = new SkinnedGlbBuilder('NetTrap', PROP_PALETTE);
    g.addSmoothLoft([
        { pos: [0, 0.0, 0], rx: 1.35, ry: 1.35, upHint: [0, 0, 1] },
        { pos: [0, 0.07, 0], rx: 1.32, ry: 1.32, upHint: [0, 0, 1] },
        { pos: [0, 0.11, 0], rx: 0.95, ry: 0.95, upHint: [0, 0, 1] },
    ], 'RopeNet', {
        segs: 14,
        startCapDepth: 0.0,
        endCapDepth: 0.0,
        faceMatFn: (ri) => (ri === 0 ? 'SteelDark' : 'RopeNet'),
    });
    g.addSmoothLoft([
        { pos: [0, 0.10, 0], rx: 0.36, ry: 0.36, upHint: [0, 0, 1] },
        { pos: [0, 0.18, 0], rx: 0.30, ry: 0.30, upHint: [0, 0, 1] },
    ], 'GoldGlow', { segs: 12, startCapDepth: 0.0, endCapDepth: 0.0 });
    return g.toGlbBuffer();
}

function buildRanchDropoffPad() {
    const g = new SkinnedGlbBuilder('RanchDropoffPad', PROP_PALETTE);
    g.addSmoothLoft([
        { pos: [0, 0.0, 0], rx: 6.2, ry: 6.2, upHint: [0, 0, 1] },
        { pos: [0, 0.08, 0], rx: 5.9, ry: 5.9, upHint: [0, 0, 1] },
        { pos: [0, 0.10, 0], rx: 4.8, ry: 4.8, upHint: [0, 0, 1] },
    ], 'PadConcrete', {
        segs: 8,
        startCapDepth: 0.0,
        endCapDepth: 0.0,
        flatShade: true,
        faceMatFn: (ri) => (ri === 0 ? 'TimberWarm' : 'PadConcrete'),
    });
    g.addSmoothLoft([
        { pos: [0, 0.105, 0], rx: 2.3, ry: 2.3, upHint: [0, 0, 1] },
        { pos: [0, 0.125, 0], rx: 2.1, ry: 2.1, upHint: [0, 0, 1] },
    ], 'CyanGlow', { segs: 16, startCapDepth: 0.0, endCapDepth: 0.0 });

    for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
        const bx = Math.cos(a) * 5.2;
        const bz = Math.sin(a) * 5.2;
        g.addSmoothLoft([
            { pos: [bx, 0.0, bz], rx: 0.28, ry: 0.28, upHint: [0, 0, 1] },
            { pos: [bx, 1.55, bz], rx: 0.22, ry: 0.22, upHint: [0, 0, 1] },
            { pos: [bx, 2.05, bz], rx: 0.26, ry: 0.26, upHint: [0, 0, 1] },
            { pos: [bx, 2.28, bz], rx: 0.14, ry: 0.14, upHint: [0, 0, 1] },
        ], 'TimberWarm', {
            segs: 8,
            startCapDepth: 0.0,
            flatShade: true,
            faceMatFn: (ri) => (ri >= 1 ? 'CyanGlow' : 'TimberWarm'),
        });
    }
    return g.toGlbBuffer();
}

function buildStunBurst() {
    const g = new SkinnedGlbBuilder('StunBurst', PROP_PALETTE);
    g.addSmoothLoft([
        { pos: [0, 0.0, 0], rx: 1.0, ry: 1.0, upHint: [0, 0, 1] },
        { pos: [0, 0.22, 0], rx: 1.15, ry: 1.15, upHint: [0, 0, 1] },
        { pos: [0, 0.34, 0], rx: 0.72, ry: 0.72, upHint: [0, 0, 1] },
    ], 'CyanGlow', { segs: 16, startCapDepth: 0.0, endCapDepth: 0.0 });
    return g.toGlbBuffer();
}

// 8. 3D Monster Hunter Target Lock-On Reticle (glowing gold downward pointer diamond + 4 orbiting cyan chevrons!)
function buildLockReticle() {
    const g = new SkinnedGlbBuilder('LockReticle', PROP_PALETTE);
    // Glowing golden downward diamond arrow floating above target dino
    g.addSmoothLoft([
        { pos: [0, 0.0, 0], rx: 0.02, ry: 0.02, upHint: [0, 0, 1] },
        { pos: [0, 0.38, 0], rx: 0.26, ry: 0.26, upHint: [0, 0, 1] },
        { pos: [0, 0.62, 0], rx: 0.02, ry: 0.02, upHint: [0, 0, 1] },
    ], 'GoldGlow', { segs: 4, flatShade: true });

    // 4 crisp glowing cyan corner brackets around the reticle ring
    for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        const cx = Math.cos(a) * 0.58;
        const cz = Math.sin(a) * 0.58;
        const ix = Math.cos(a) * 0.36;
        const iz = Math.sin(a) * 0.36;
        g.addCurvedHorn([
            [cx, 0.34, cz],
            [ix, 0.34, iz],
        ], 0.055, 0.015, 'CyanGlow', null, 5);
    }
    return g.toGlbBuffer();
}

const outputs = [
    ['wrangler_avatar.glb', buildWranglerAvatar()],
    ['wrangler_baton.glb', buildWranglerBaton()],
    ['tranq_bolas.glb', buildTranqBolas()],
    ['sonic_lure.glb', buildSonicLure()],
    ['net_trap.glb', buildNetTrap()],
    ['ranch_dropoff_pad.glb', buildRanchDropoffPad()],
    ['stun_burst.glb', buildStunBurst()],
    ['lock_reticle.glb', buildLockReticle()],
];

const paths = [];
for (const [name, buf] of outputs) {
    const outPath = path.join(outDir, name);
    fs.writeFileSync(outPath, buf);
    paths.push(outPath);
    console.log(`Baked ${name} (${(buf.length / 1024).toFixed(1)} KB)`);
}

await validateGlbsWithGate(gateEngineDir, path.join(projectRoot, '.cache'), paths);
