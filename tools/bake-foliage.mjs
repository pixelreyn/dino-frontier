/**
 * Dino Frontier — Stylized Prehistoric Foliage & Environment Kit Baker
 *
 * Proves lush, sunlit, layered botanical silhouettes (NOT spheres-on-sticks!) via
 * curved organic lofts, V-folded notched fronds, and drooping umbrella boughs:
 *   - assets/models/foliage/palm_tree.glb
 *   - assets/models/foliage/fern_cluster.glb
 *   - assets/models/foliage/cycad_bush.glb
 *   - assets/models/foliage/redwood_pine.glb
 *   - assets/models/foliage/boulder_mossy.glb
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SkinnedGlbBuilder, sampleChain, validateGlbsWithGate } from './glb-sculpt.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');
const outDir = path.join(projectRoot, 'assets', 'models', 'foliage');
const gateEngineDir = path.resolve(projectRoot, '..', 'gate-engine');

fs.mkdirSync(outDir, { recursive: true });

const FOLIAGE_PALETTE = {
    PalmBark:     { baseColor: [0.54, 0.39, 0.24, 1.0], metallic: 0.0, roughness: 0.88 },
    PalmBarkRing: { baseColor: [0.42, 0.29, 0.17, 1.0], metallic: 0.0, roughness: 0.90 },
    RedwoodBark:  { baseColor: [0.44, 0.24, 0.15, 1.0], metallic: 0.0, roughness: 0.86 },
    CoconutWarm:  { baseColor: [0.40, 0.24, 0.12, 1.0], metallic: 0.0, roughness: 0.68 },
    CycadCone:    { baseColor: [0.92, 0.68, 0.22, 1.0], metallic: 0.0, roughness: 0.56 },

    FrondDeep:    { baseColor: [0.14, 0.52, 0.24, 1.0], metallic: 0.0, roughness: 0.66, doubleSided: true },
    FrondLush:    { baseColor: [0.24, 0.68, 0.26, 1.0], metallic: 0.0, roughness: 0.62, doubleSided: true },
    FrondLime:    { baseColor: [0.46, 0.80, 0.28, 1.0], metallic: 0.0, roughness: 0.58, doubleSided: true },
    CycadTeal:    { baseColor: [0.12, 0.54, 0.42, 1.0], metallic: 0.0, roughness: 0.60, doubleSided: true },
    CycadTip:     { baseColor: [0.28, 0.72, 0.46, 1.0], metallic: 0.0, roughness: 0.56, doubleSided: true },
    PineDark:     { baseColor: [0.12, 0.38, 0.22, 1.0], metallic: 0.0, roughness: 0.72, doubleSided: true },
    PineTip:      { baseColor: [0.26, 0.58, 0.28, 1.0], metallic: 0.0, roughness: 0.66, doubleSided: true },

    RockWarm:     { baseColor: [0.68, 0.46, 0.32, 1.0], metallic: 0.0, roughness: 0.88 },
    RockDark:     { baseColor: [0.48, 0.34, 0.26, 1.0], metallic: 0.0, roughness: 0.90 },
    MossCap:      { baseColor: [0.30, 0.68, 0.26, 1.0], metallic: 0.0, roughness: 0.80 },
};

// ============================================================================
// 1. PREHISTORIC PALM TREE (~7.4m tall)
// ============================================================================
function buildPalmTree() {
    const g = new SkinnedGlbBuilder('PrehistoricPalm', FOLIAGE_PALETTE);

    // Gracefully S-curved ringed trunk with flared root base
    const curvePts = [
        [0.0, 0.0, 0.0],
        [0.24, 1.9, 0.14],
        [0.62, 4.1, 0.28],
        [0.86, 6.2, 0.36],
        [0.78, 7.1, 0.32],
    ];
    const trunkRings = [];
    const segCount = 14;
    for (let i = 0; i <= segCount; i++) {
        const t = i / segCount;
        const pos = sampleChain(curvePts, t);
        const flare = i === 0 ? 1.42 : (i === 1 ? 1.15 : 1.0);
        const ringPulse = (i % 2 === 0) ? 1.05 : 0.96; // natural palm bark ring ribs!
        const r = (0.36 * (1 - 0.56 * t)) * flare * ringPulse;
        trunkRings.push({ pos, rx: r, ry: r, upHint: [0, 0, 1] });
    }
    g.addSmoothLoft(trunkRings, 'PalmBark', {
        segs: 10,
        capStart: true,
        capEnd: true,
        startCapDepth: 0.0,
        flatShade: true,
        faceMatFn: (ri) => (ri % 2 === 0 ? 'PalmBark' : 'PalmBarkRing'),
    });

    const crown = [0.78, 7.05, 0.32];
    // Cluster of 4 coconuts tucked right under the crown
    for (let ci = 0; ci < 4; ci++) {
        const a = (ci / 4) * Math.PI * 2 + 0.4;
        g.addSmoothSphere(
            [crown[0] + Math.cos(a) * 0.26, crown[1] - 0.32, crown[2] + Math.sin(a) * 0.26],
            0.16, 0.19, 0.16, 'CoconutWarm', null, 6, 8
        );
    }

    // Lower tier: 6 long arching fronds drooping outward
    for (let i = 0; i < 6; i++) {
        const yaw = (i / 6) * Math.PI * 2 + 0.15;
        g.addBotanicalFrond(crown, yaw, 3.65, 1.08, 0.95, 1.55, 'FrondDeep', 'FrondLush', {
            steps: 9, vFoldDepth: 0.26, notchDepth: 0.26,
        });
    }
    // Upper sunlit tier: 5 perkier fronds catching the sky light
    for (let i = 0; i < 5; i++) {
        const yaw = (i / 5) * Math.PI * 2 + 0.52;
        g.addBotanicalFrond([crown[0], crown[1] + 0.12, crown[2]], yaw, 2.75, 0.92, 1.35, 0.72, 'FrondLush', 'FrondLime', {
            steps: 8, vFoldDepth: 0.22, notchDepth: 0.24,
        });
    }

    return g.toGlbBuffer();
}

// ============================================================================
// 2. GIANT PREHISTORIC FERN CLUSTER (~2.4m wide, ~1.25m tall)
// ============================================================================
function buildFernCluster() {
    const g = new SkinnedGlbBuilder('FernCluster', FOLIAGE_PALETTE);
    // Low mossy root heart
    g.addFacetedCluster([0, 0.10, 0], 0.34, 0.16, 0.34, 'PalmBarkRing', 3, 0.18, 1);

    // Outer lush ring of 6 broad serrated arching fronds
    for (let i = 0; i < 6; i++) {
        const yaw = (i / 6) * Math.PI * 2 + (i % 2) * 0.12;
        g.addBotanicalFrond([0, 0.12, 0], yaw, 1.35 + (i % 2) * 0.16, 0.52, 0.62, 0.42, 'FrondDeep', 'FrondLush', {
            steps: 8, vFoldDepth: 0.14, notchDepth: 0.30,
        });
    }
    // Inner upright lime-tipped shoots
    for (let i = 0; i < 4; i++) {
        const yaw = (i / 4) * Math.PI * 2 + 0.42;
        g.addBotanicalFrond([0, 0.16, 0], yaw, 0.88, 0.38, 0.82, 0.22, 'FrondLush', 'FrondLime', {
            steps: 7, vFoldDepth: 0.11, notchDepth: 0.28,
        });
    }

    return g.toGlbBuffer();
}

// ============================================================================
// 3. CYCAD / PREHISTORIC PALM-BUSH (~2.6m wide, ~1.8m tall)
// ============================================================================
function buildCycadBush() {
    const g = new SkinnedGlbBuilder('CycadBush', FOLIAGE_PALETTE);

    // Squat chunky ringed pineapple-like cycad trunk
    g.addSmoothLoft([
        { pos: [0, 0.0, 0], rx: 0.40, ry: 0.40, upHint: [0, 0, 1] },
        { pos: [0, 0.24, 0], rx: 0.46, ry: 0.46, upHint: [0, 0, 1] },
        { pos: [0, 0.52, 0], rx: 0.42, ry: 0.42, upHint: [0, 0, 1] },
        { pos: [0, 0.78, 0], rx: 0.32, ry: 0.32, upHint: [0, 0, 1] },
    ], 'PalmBark', {
        segs: 9,
        startCapDepth: 0.0,
        flatShade: true,
        faceMatFn: (ri) => (ri % 2 === 0 ? 'PalmBarkRing' : 'PalmBark'),
    });

    // Warm golden central cycad seed cone!
    g.addSmoothLoft([
        { pos: [0, 0.74, 0], rx: 0.12, ry: 0.12, upHint: [0, 0, 1] },
        { pos: [0, 0.96, 0], rx: 0.18, ry: 0.18, upHint: [0, 0, 1] },
        { pos: [0, 1.24, 0], rx: 0.12, ry: 0.12, upHint: [0, 0, 1] },
        { pos: [0, 1.38, 0], rx: 0.03, ry: 0.03, upHint: [0, 0, 1] },
    ], 'CycadCone', { segs: 8, startCapDepth: 0.0, flatShade: true });

    // Double starburst rosette of spiky teal-emerald cycad fronds
    for (let i = 0; i < 8; i++) {
        const yaw = (i / 8) * Math.PI * 2;
        g.addBotanicalFrond([0, 0.74, 0], yaw, 1.48, 0.44, 0.64, 0.45, 'CycadTeal', 'CycadTip', {
            steps: 7, vFoldDepth: 0.13, notchDepth: 0.22,
        });
    }
    for (let i = 0; i < 6; i++) {
        const yaw = (i / 6) * Math.PI * 2 + 0.30;
        g.addBotanicalFrond([0, 0.80, 0], yaw, 1.05, 0.36, 0.86, 0.20, 'CycadTeal', 'FrondLime', {
            steps: 6, vFoldDepth: 0.10, notchDepth: 0.20,
        });
    }

    return g.toGlbBuffer();
}

// ============================================================================
// 4. PREHISTORIC REDWOOD / ARAUCARIA PINE (~10.5m tall, layered drooping boughs!)
// ============================================================================
function buildRedwoodPine() {
    const g = new SkinnedGlbBuilder('RedwoodPine', FOLIAGE_PALETTE);

    // Tall, subtly leaning flared redwood trunk
    const trunkPts = [
        [0.0, 0.0, 0.0],
        [0.08, 3.2, 0.04],
        [0.14, 6.8, -0.05],
        [0.06, 9.8, 0.0],
    ];
    const trunkRings = [];
    for (let i = 0; i <= 10; i++) {
        const t = i / 10;
        const pos = sampleChain(trunkPts, t);
        const flare = i === 0 ? 1.55 : (i === 1 ? 1.18 : 1.0);
        const r = (0.58 * (1 - 0.72 * t)) * flare;
        trunkRings.push({ pos, rx: r, ry: r, upHint: [0, 0, 1] });
    }
    g.addSmoothLoft(trunkRings, 'RedwoodBark', { segs: 10, startCapDepth: 0.0, flatShade: true });

    // 7 Staggered lush umbrella tiers (fuller prehistoric redwood/conifer canopy!)
    const tiers = [
        { y: 2.8, boughs: 8, len: 3.4, width: 1.75, arch: 0.32, droop: 0.92, rot: 0.0 },
        { y: 3.9, boughs: 8, len: 3.05, width: 1.62, arch: 0.34, droop: 0.82, rot: 0.40 },
        { y: 5.0, boughs: 7, len: 2.68, width: 1.48, arch: 0.36, droop: 0.70, rot: 0.22 },
        { y: 6.1, boughs: 7, len: 2.28, width: 1.32, arch: 0.38, droop: 0.56, rot: 0.65 },
        { y: 7.2, boughs: 6, len: 1.88, width: 1.15, arch: 0.40, droop: 0.44, rot: 0.15 },
        { y: 8.2, boughs: 5, len: 1.45, width: 0.96, arch: 0.42, droop: 0.30, rot: 0.52 },
        { y: 9.1, boughs: 5, len: 1.05, width: 0.78, arch: 0.44, droop: 0.18, rot: 0.30 },
    ];
    for (const tier of tiers) {
        const cx = sampleChain(trunkPts, tier.y / 9.8);
        for (let i = 0; i < tier.boughs; i++) {
            const yaw = (i / tier.boughs) * Math.PI * 2 + tier.rot;
            // Two overlapping leafy bough fronds per branch for rich volume!
            g.addBotanicalFrond(cx, yaw, tier.len, tier.width, tier.arch, tier.droop, 'PineDark', 'PineTip', {
                steps: 6, vFoldDepth: 0.34, notchDepth: 0.16,
            });
            g.addBotanicalFrond([cx[0], cx[1] + 0.18, cx[2]], yaw + 0.12, tier.len * 0.82, tier.width * 0.76, tier.arch + 0.15, tier.droop * 0.65, 'PineTip', 'FrondLush', {
                steps: 5, vFoldDepth: 0.26, notchDepth: 0.14,
            });
        }
    }
    // Crisp pointed crown spire of 4 upright sunlit boughs (no blobby top cap!)
    for (let i = 0; i < 4; i++) {
        const yaw = (i / 4) * Math.PI * 2 + 0.15;
        g.addBotanicalFrond([0.06, 9.6, 0.0], yaw, 0.72, 0.56, 0.85, 0.05, 'PineTip', 'FrondLime', {
            steps: 5, vFoldDepth: 0.16, notchDepth: 0.12,
        });
    }
    g.addSmoothLoft([
        { pos: [0.06, 9.6, 0.0], rx: 0.24, ry: 0.24, upHint: [0, 0, 1] },
        { pos: [0.06, 10.35, 0.0], rx: 0.12, ry: 0.12, upHint: [0, 0, 1] },
        { pos: [0.06, 10.95, 0.0], rx: 0.02, ry: 0.02, upHint: [0, 0, 1] },
    ], 'PineTip', { segs: 6, flatShade: true });

    return g.toGlbBuffer();
}

// ============================================================================
// 5. MOSSY TERRACOTTA BOULDER (~3.4m wide, ~2.2m tall)
// ============================================================================
function buildBoulderMossy() {
    const g = new SkinnedGlbBuilder('BoulderMossy', FOLIAGE_PALETTE);
    // Main sculpted rock body + side outcrop
    g.addFacetedCluster([0.0, 0.82, 0.0], 1.55, 1.05, 1.38, 'RockWarm', 11, 0.18, 2);
    g.addFacetedCluster([1.05, 0.48, 0.55], 0.88, 0.64, 0.82, 'RockDark', 23, 0.20, 1);
    g.addFacetedCluster([-0.92, 0.40, -0.45], 0.78, 0.54, 0.74, 'RockDark', 37, 0.18, 1);
    // Lush overhanging moss cap on top
    g.addFacetedCluster([0.05, 1.48, 0.05], 1.24, 0.44, 1.08, 'MossCap', 19, 0.15, 2);
    // 3 tiny fern sprigs sprouting from the boulder crack!
    for (let i = 0; i < 3; i++) {
        g.addBotanicalFrond([0.45, 0.86, 0.82], -0.4 + i * 0.55, 0.68, 0.26, 0.36, 0.18, 'FrondLush', 'FrondLime', {
            steps: 5, vFoldDepth: 0.07, notchDepth: 0.25,
        });
    }
    return g.toGlbBuffer();
}

// ==================== Bake & Validate ====================
const outputs = [
    ['palm_tree.glb', buildPalmTree()],
    ['fern_cluster.glb', buildFernCluster()],
    ['cycad_bush.glb', buildCycadBush()],
    ['redwood_pine.glb', buildRedwoodPine()],
    ['boulder_mossy.glb', buildBoulderMossy()],
];

const paths = [];
for (const [name, buf] of outputs) {
    const outPath = path.join(outDir, name);
    fs.writeFileSync(outPath, buf);
    paths.push(outPath);
    console.log(`Baked ${name} (${(buf.length / 1024).toFixed(1)} KB)`);
}

await validateGlbsWithGate(gateEngineDir, path.join(projectRoot, '.cache'), paths);
