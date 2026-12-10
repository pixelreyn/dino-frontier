/**
 * Dino Frontier — Safari Wrangler Character Baker
 *
 * Uses the reusable Skinned GLB Character Editor (`tools/glb-character-editor.mjs`)
 * to transform the CC0 Quaternius humanoid base rigs (`.cache/wrangler_base_m.glb` and
 * `.cache/wrangler_base_f.glb`) into stylized, multi-material Safari Wranglers with:
 *   - Exact seam-plane triangle cuts (zero sawtooth edges at armholes, sleeves, wrists, boots, hairline!)
 *   - Surface-conforming GPU-skinned sculpted garments (zero clipping on shoulders, ascot, or cuffs!)
 *   - Crisp Stylized Eyes/Eyebrows/Nose + Skull-Hugging Hair Cap (zero protruding tubes!)
 *   - All 65 skeleton joints and all 47 animations preserved intact!
 *
 * Usage:
 *   node dino-frontier/tools/bake-wrangler-character.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    loadSkinnedGlb,
    resegmentAndInflateBody,
    buildSkinnedGarments,
    saveEditedCharacterGlb,
} from './glb-character-editor.mjs';
import { validateGlbsWithGate } from './glb-sculpt.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const gateEngineDir = path.resolve(projectRoot, '..', 'gate-engine');

/** Stylized Nintendo / Pixar-inspired Park Ranger material palette (cohesive with Safari Rig & Dinos!). */
const WRANGLER_PALETTE = {
    SkinWarm:       { baseColor: [0.92, 0.76, 0.64, 1.0], metallic: 0.0,  roughness: 0.68 },
    HairBrown:      { baseColor: [0.30, 0.20, 0.13, 1.0], metallic: 0.0,  roughness: 0.72 },
    EyeDark:        { baseColor: [0.10, 0.12, 0.15, 1.0], metallic: 0.05, roughness: 0.18 },
    EyeCatch:       { baseColor: [0.98, 0.98, 0.99, 1.0], metallic: 0.0,  roughness: 0.12 },
    TealScarf:      { baseColor: [0.16, 0.64, 0.64, 1.0], metallic: 0.0,  roughness: 0.62 },
    SafariVest:     { baseColor: [0.76, 0.68, 0.50, 1.0], metallic: 0.0,  roughness: 0.78 },
    ShirtCream:     { baseColor: [0.91, 0.89, 0.82, 1.0], metallic: 0.0,  roughness: 0.74 },
    CargoPants:     { baseColor: [0.36, 0.45, 0.38, 1.0], metallic: 0.0,  roughness: 0.80 },
    LeatherDark:    { baseColor: [0.36, 0.22, 0.12, 1.0], metallic: 0.04, roughness: 0.58 },
    LeatherGlove:   { baseColor: [0.46, 0.30, 0.18, 1.0], metallic: 0.02, roughness: 0.64 },
    BootSole:       { baseColor: [0.16, 0.14, 0.13, 1.0], metallic: 0.0,  roughness: 0.88 },
    BrassAccent:    { baseColor: [0.92, 0.75, 0.30, 1.0], metallic: 0.75, roughness: 0.28 },
};

function isFingerOrHand(bone) {
    return bone.startsWith('hand_') || /^(index|middle|pinky|ring|thumb)_/.test(bone);
}

/**
 * Exact seam-plane cuts split straddling mannequin triangles cleanly BEFORE classification/inflation,
 * producing razor-straight clothing edges with zero sawtooth triangles!
 */
const WRANGLER_SEAM_CUTS = [
    // 1. Clean Armhole Seam at |x| = 0.196 (strictly outside ribcage maxX=0.177 -> zero armpit white triangles!)
    {
        filter: ({ x, y, bone }) => y > 1.30 && Math.abs(x) > 0.11 && Math.abs(x) < 0.30 &&
            (bone.startsWith('upperarm_') || bone.startsWith('clavicle_') || bone === 'spine_03'),
        sdf: ({ x }) => Math.abs(x) - 0.196,
    },
    // 2. Clean Rolled-Sleeve Elbow Seam at |x| = 0.475
    {
        filter: ({ x, bone }) => Math.abs(x) > 0.38 && Math.abs(x) < 0.58 &&
            (bone.startsWith('upperarm_') || bone.startsWith('lowerarm_')),
        sdf: ({ x }) => Math.abs(x) - 0.475,
    },
    // 3. Clean Leather Glove Wrist Seam at |x| = 0.712 (zero forearm skin poking into glove!)
    {
        filter: ({ x, bone }) => Math.abs(x) > 0.62 && Math.abs(x) < 0.82 &&
            (bone.startsWith('lowerarm_') || bone.startsWith('hand_')),
        sdf: ({ x }) => Math.abs(x) - 0.712,
    },
    // 4. Clean Boot Cuff Seam at y = 0.285 on calves
    {
        filter: ({ y, bone }) => y > 0.18 && y < 0.40 && bone.startsWith('calf_'),
        sdf: ({ y }) => y - 0.285,
    },
    // 5. Clean Curved Hairline on Head (sweeps cleanly across brow, drops smoothly behind ears to nape)
    {
        filter: ({ bone }) => bone === 'Head',
        sdf: ({ y, z }) => y - (1.675 + 0.48 * z),
    },
];

/** Semantic clothing & skin classifier matching WRANGLER_SEAM_CUTS exactly! */
function classifyWranglerTri({ x, y, z, bone }) {
    // 1. Head & Hair (clean curved hairline cut; skull-hugging hair cap sits cleanly under Safari Hat)
    if (bone === 'Head') {
        return y >= (1.675 + 0.48 * z) ? 'HairBrown' : 'SkinWarm';
    }
    if (bone === 'neck_01') {
        return 'SkinWarm';
    }

    // 2. Arms & Hands (exact plane cuts: vest <= 0.196 < shirt <= 0.475 < skin <= 0.712 < leather glove!)
    if (isFingerOrHand(bone)) {
        return 'LeatherGlove';
    }
    if (bone.startsWith('lowerarm_')) {
        return Math.abs(x) > 0.712 ? 'LeatherGlove' : 'SkinWarm';
    }
    if (bone.startsWith('upperarm_')) {
        if (Math.abs(x) > 0.475) return 'SkinWarm';
        return Math.abs(x) > 0.196 ? 'ShirtCream' : 'SafariVest';
    }
    if (bone.startsWith('clavicle_')) {
        return Math.abs(x) > 0.196 ? 'ShirtCream' : 'SafariVest';
    }

    // 3. Torso (clean Safari Vest body — sculpted cream shirt placket & snug teal ascot sit crisply on top!)
    if (bone === 'spine_03' || bone === 'spine_02' || bone === 'spine_01') {
        return 'SafariVest';
    }

    // 4. Pelvis & Legs (Cargo Pants from pelvis through calf, Cuffed Boots below y=0.285!)
    if (bone === 'pelvis' || bone.startsWith('thigh_')) {
        return 'CargoPants';
    }
    if (bone.startsWith('calf_')) {
        return y < 0.285 ? 'LeatherDark' : 'CargoPants';
    }
    if (bone.startsWith('foot_') || bone.startsWith('ball_')) {
        return y < 0.036 ? 'BootSole' : 'LeatherDark';
    }

    return 'SafariVest';
}

/** Smooth per-vertex normal inflation gives garments realistic volume over the mannequin shell! */
function inflateWranglerVert({ x, y, z, bone }) {
    if (bone === 'Head') {
        // Gentle skull-hugging hair volume (smoothly tapers to 0 at hairline, zero protruding tubes!)
        const hairDist = y - (1.675 + 0.48 * z);
        if (hairDist > 0) return Math.min(0.007, hairDist * 0.25);
        return 0.0;
    }
    if (bone === 'neck_01') return 0.0;
    if (bone === 'spine_01' || bone === 'spine_02' || bone === 'spine_03' || bone.startsWith('clavicle_')) {
        return 0.010; // Tailored Safari Vest volume
    }
    if (bone === 'pelvis') return 0.010;
    if (bone.startsWith('upperarm_')) {
        return Math.abs(x) > 0.475 ? 0.0 : (Math.abs(x) <= 0.196 ? 0.010 : 0.006);
    }
    if (bone.startsWith('lowerarm_')) {
        return Math.abs(x) > 0.712 ? 0.003 : 0.0;
    }
    if (isFingerOrHand(bone)) return 0.002;
    if (bone.startsWith('thigh_')) return 0.011;
    if (bone.startsWith('calf_')) return y < 0.285 ? 0.012 : 0.009;
    if (bone.startsWith('foot_') || bone.startsWith('ball_')) return 0.009;
    return 0.0;
}

/** Samples exact max surface coordinate from inflated body primitives so sculpted straps/trim hug with 0 clipping! */
function sampleBodySurface(bodyPrims, predicate, axisIdx, fallback) {
    let best = -Infinity;
    for (const pr of bodyPrims) {
        const p = pr.positions;
        for (let i = 0; i < p.length; i += 3) {
            const x = p[i], y = p[i + 1], z = p[i + 2];
            if (predicate(x, y, z)) {
                const v = axisIdx === 0 ? x : (axisIdx === 1 ? y : z);
                if (v > best) best = v;
            }
        }
    }
    return best > -Infinity ? best : fallback;
}

/** Tailored GPU-skinned sculpted details (surface-hugging face, snug neckerchief, vest pockets/epaulettes, belt, cuffs!). */
function createWranglerGarmentsBuilder(bodyPrims) {
    return function buildWranglerGarments(g) {
        // 1. Stylized Face Features (flush in eye sockets — clean both front-on AND in side profile!)
        const headBw = [['Head', 1.0]];
        for (const sx of [-1, 1]) {
            const eyeZ = sampleBodySurface(
                bodyPrims,
                (x, y, z) => z > 0.04 && Math.abs(x - sx * 0.032) < 0.018 && Math.abs(y - 1.690) < 0.018,
                2,
                0.106,
            );
            // Flattened stylized eyes tucked snugly against face surface (zero profile bulge!)
            g.addSmoothSphere([sx * 0.032, 1.690, eyeZ - 0.001], 0.012, 0.0145, 0.0065, 'EyeDark', headBw, 6, 10);
            g.addSmoothSphere([sx * 0.035, 1.694, eyeZ + 0.0045], 0.004, 0.0045, 0.0025, 'EyeCatch', headBw, 4, 6);
            // Expressive eyebrows hugging the brow ridge
            g.addSmoothLoft([
                { pos: [sx * 0.018, 1.714, eyeZ + 0.001], rx: 0.0045, ry: 0.0045, upHint: [0, 1, 0], bw: headBw },
                { pos: [sx * 0.046, 1.711, eyeZ - 0.004], rx: 0.0040, ry: 0.0040, upHint: [0, 1, 0], bw: headBw },
            ], 'HairBrown', { segs: 6 });
        }
        // Stylized sculpted nose bridge
        const noseBaseZ = sampleBodySurface(
            bodyPrims,
            (x, y, z) => z > 0.06 && Math.abs(x) < 0.018 && Math.abs(y - 1.662) < 0.022,
            2,
            0.114,
        );
        g.addSmoothLoft([
            { pos: [0, 1.682, noseBaseZ - 0.002], rx: 0.008, ry: 0.008, upHint: [0, 0, 1], bw: headBw },
            { pos: [0, 1.653, noseBaseZ + 0.011], rx: 0.010, ry: 0.009, upHint: [0, 0, 1], bw: headBw },
            { pos: [0, 1.644, noseBaseZ - 0.001], rx: 0.007, ry: 0.007, upHint: [0, 0, 1], bw: headBw },
        ], 'SkinWarm', { segs: 8 });

        // 2. Snug Teal Safari Ascot / Neckerchief (hugs neck cleanly AND bridges continuously into chest V-tip!)
        const throatFrontZ = sampleBodySurface(
            bodyPrims,
            (x, y, z) => Math.abs(x) < 0.045 && Math.abs(y - 1.525) < 0.02,
            2,
            0.048,
        );
        const collarFrontZ = sampleBodySurface(
            bodyPrims,
            (x, y, z) => Math.abs(x) < 0.09 && Math.abs(y - 1.455) < 0.025,
            2,
            0.120,
        );
        const upperChestZ = sampleBodySurface(
            bodyPrims,
            (x, y, z) => Math.abs(x) < 0.09 && Math.abs(y - 1.420) < 0.025,
            2,
            0.132,
        );
        const chestMidZ = sampleBodySurface(
            bodyPrims,
            (x, y, z) => Math.abs(x) < 0.08 && Math.abs(y - 1.385) < 0.022,
            2,
            0.138,
        );
        const collarLoBw = [['spine_03', 0.90], ['neck_01', 0.10]];
        const collarHiBw = [['neck_01', 0.62], ['spine_03', 0.38]];
        // Snug collar band centered on real neck cylinder, sloping smoothly onto collarbone (no shelf, no khaki gap!)
        const topBackZ = -0.105;
        const topFrontZ = throatFrontZ + 0.012;
        const topCz = (topBackZ + topFrontZ) * 0.5;
        const topRy = (topFrontZ - topBackZ) * 0.5;
        const midBackZ = -0.114;
        const midFrontZ = (throatFrontZ + collarFrontZ) * 0.5 + 0.012;
        const midCz = (midBackZ + midFrontZ) * 0.5;
        const midRy = (midFrontZ - midBackZ) * 0.5;
        const botBackZ = -0.120;
        const botFrontZ = collarFrontZ + 0.010;
        const botCz = (botBackZ + botFrontZ) * 0.5;
        const botRy = (botFrontZ - botBackZ) * 0.5;
        g.addSmoothLoft([
            { pos: [0, 1.452, botCz], rx: 0.112, ry: botRy, upHint: [0, 0, 1], bw: collarLoBw },
            { pos: [0, 1.494, midCz], rx: 0.092, ry: midRy, upHint: [0, 0, 1], bw: collarLoBw },
            { pos: [0, 1.534, topCz], rx: 0.072, ry: topRy, upHint: [0, 0, 1], bw: collarHiBw },
        ], 'TealScarf', { segs: 16, startCapDepth: 0.0, endCapDepth: 0.0 });
        // Continuous knot + draped front V-triangle hugging the real chest contour seamlessly from collar down!
        g.addSmoothSphere([0, 1.464, botFrontZ + 0.002], 0.025, 0.022, 0.015, 'TealScarf', [['spine_03', 1.0]], 6, 10);
        g.addSmoothLoft([
            { pos: [0, 1.474, botFrontZ + 0.000], rx: 0.050, ry: 0.016, upHint: [0, 0, 1], bw: [['spine_03', 1.0]] },
            { pos: [0, 1.425, upperChestZ + 0.011], rx: 0.036, ry: 0.014, upHint: [0, 0, 1], bw: [['spine_03', 1.0]] },
            { pos: [0, 1.376, chestMidZ + 0.009], rx: 0.011, ry: 0.009, upHint: [0, 0, 1], bw: [['spine_03', 0.75], ['spine_02', 0.25]] },
        ], 'TealScarf', { segs: 10 });

        // 3. Crisp Open-Front Cream Shirt Placket + Upper-Chest Safari Vest Pockets + Contoured Shoulder Epaulettes!
        const bellyZ = sampleBodySurface(bodyPrims, (x, y) => Math.abs(x) < 0.05 && Math.abs(y - 1.12) < 0.03, 2, 0.130);
        const midTorsoZ = sampleBodySurface(bodyPrims, (x, y) => Math.abs(x) < 0.05 && Math.abs(y - 1.26) < 0.04, 2, 0.136);
        g.addSmoothLoft([
            { pos: [0, 1.076, bellyZ + 0.004], rx: 0.038, ry: 0.013, upHint: [0, 0, 1], bw: [['spine_01', 1.0]] },
            { pos: [0, 1.225, midTorsoZ + 0.006], rx: 0.041, ry: 0.014, upHint: [0, 0, 1], bw: [['spine_02', 1.0]] },
            { pos: [0, 1.385, chestMidZ + 0.004], rx: 0.044, ry: 0.014, upHint: [0, 0, 1], bw: [['spine_03', 1.0]] },
        ], 'ShirtCream', { segs: 8 });
        g.addSmoothSphere([0, 1.300, midTorsoZ + 0.020], 0.0065, 0.0065, 0.004, 'BrassAccent', [['spine_02', 1.0]], 4, 6);
        g.addSmoothSphere([0, 1.195, midTorsoZ + 0.018], 0.0065, 0.0065, 0.004, 'BrassAccent', [['spine_02', 0.6], ['spine_01', 0.4]], 4, 6);

        const chestBw = [['spine_03', 0.75], ['spine_02', 0.25]];
        for (const [sx, clavBone, upBone] of [[1, 'clavicle_l', 'upperarm_l'], [-1, 'clavicle_r', 'upperarm_r']]) {
            // Vest chest pockets positioned cleanly on the upper chest (Y = 1.332..1.406)
            g.addSmoothLoft([
                { pos: [sx * 0.088, 1.332, chestMidZ - 0.012], rx: 0.036, ry: 0.015, upHint: [0, 0, 1], bw: chestBw },
                { pos: [sx * 0.088, 1.398, chestMidZ - 0.010], rx: 0.038, ry: 0.016, upHint: [0, 0, 1], bw: chestBw },
            ], 'SafariVest', { segs: 8 });
            g.addSmoothLoft([
                { pos: [sx * 0.088, 1.386, chestMidZ - 0.003], rx: 0.039, ry: 0.011, upHint: [0, 0, 1], bw: chestBw },
                { pos: [sx * 0.088, 1.406, chestMidZ - 0.004], rx: 0.039, ry: 0.011, upHint: [0, 0, 1], bw: chestBw },
            ], 'LeatherDark', { segs: 8 });
            g.addSmoothSphere([sx * 0.088, 1.393, chestMidZ + 0.007], 0.007, 0.007, 0.0045, 'BrassAccent', chestBw, 5, 8);

            // Surface-contoured Leather Ranger Shoulder Epaulettes (sampled directly off the inflated shoulder ridge!)
            const shZ = -0.056;
            const shXs = [0.105, 0.132, 0.160, 0.186];
            const strapPts = shXs.map((ax, idx) => {
                const topY = sampleBodySurface(
                    bodyPrims,
                    (x, y, z) => Math.abs(x - sx * ax) < 0.018 && Math.abs(z - shZ) < 0.036 && y > 1.44 && y < 1.62,
                    1,
                    1.545 - idx * 0.008,
                );
                const wUp = idx / (shXs.length - 1);
                return {
                    pos: [sx * ax, topY + 0.0055, shZ],
                    rx: 0.018,
                    ry: 0.0055,
                    upHint: [0, 1, 0],
                    bw: wUp < 0.5 ? [[clavBone, 1.0]] : [[clavBone, 0.72], [upBone, 0.28]],
                };
            });
            g.addSmoothLoft(strapPts, 'LeatherDark', { segs: 8 });
            g.addSmoothSphere([sx * 0.112, strapPts[0].pos[1] + 0.005, shZ], 0.0065, 0.0045, 0.0065, 'BrassAccent', [[clavBone, 1.0]], 4, 6);
        }

        // 4. Rugged Leather Utility Belt + Brass Ranger Buckle + 2 Side Hip Pouches
        const beltBw = [['pelvis', 0.72], ['spine_01', 0.28]];
        g.addSmoothLoft([
            { pos: [0, 1.004, 0.002], rx: 0.156, ry: 0.130, upHint: [0, 0, 1], bw: beltBw },
            { pos: [0, 1.042, 0.002], rx: 0.158, ry: 0.132, upHint: [0, 0, 1], bw: beltBw },
            { pos: [0, 1.076, 0.002], rx: 0.154, ry: 0.128, upHint: [0, 0, 1], bw: beltBw },
        ], 'LeatherDark', { segs: 16, startCapDepth: 0.0, endCapDepth: 0.0 });
        g.addSmoothLoft([
            { pos: [0, 1.015, 0.132], rx: 0.036, ry: 0.014, upHint: [0, 0, 1], bw: beltBw },
            { pos: [0, 1.065, 0.132], rx: 0.036, ry: 0.014, upHint: [0, 0, 1], bw: beltBw },
        ], 'BrassAccent', { segs: 8 });
        for (const sx of [-1, 1]) {
            g.addSmoothLoft([
                { pos: [sx * 0.162, 0.965, 0.015], rx: 0.026, ry: 0.044, upHint: [0, 0, 1], bw: [['pelvis', 1.0]] },
                { pos: [sx * 0.165, 1.045, 0.015], rx: 0.028, ry: 0.046, upHint: [0, 0, 1], bw: [['pelvis', 1.0]] },
            ], 'SafariVest', { segs: 8 });
            g.addSmoothSphere([sx * 0.186, 1.015, 0.015], 0.008, 0.008, 0.008, 'BrassAccent', [['pelvis', 1.0]], 4, 6);
        }

        // 5. Rolled-Up Expedition Shirt Cuffs + Exact-Center Folded Leather Glove Wrist Cuffs (zero clipping!)
        for (const [sx, upBone, loBone, handBone] of [[1, 'upperarm_l', 'lowerarm_l', 'hand_l'], [-1, 'upperarm_r', 'lowerarm_r', 'hand_r']]) {
            const elbowBw = [[upBone, 0.65], [loBone, 0.35]];
            g.addSmoothLoft([
                { pos: [sx * 0.448, 1.434, -0.068], rx: 0.060, ry: 0.060, upHint: [0, 1, 0], bw: elbowBw },
                { pos: [sx * 0.473, 1.434, -0.068], rx: 0.066, ry: 0.066, upHint: [0, 1, 0], bw: elbowBw },
                { pos: [sx * 0.496, 1.434, -0.068], rx: 0.059, ry: 0.059, upHint: [0, 1, 0], bw: elbowBw },
            ], 'ShirtCream', { segs: 12, startCapDepth: 0.0, endCapDepth: 0.0 });

            // Centered on ACTUAL wrist axis (Y=1.431, Z=-0.058!) covering the exact |x|=0.712 seam cut cleanly!
            g.addSmoothLoft([
                { pos: [sx * 0.688, 1.431, -0.058], rx: 0.046, ry: 0.044, upHint: [0, 1, 0], bw: [[loBone, 0.90], [handBone, 0.10]] },
                { pos: [sx * 0.714, 1.431, -0.058], rx: 0.050, ry: 0.048, upHint: [0, 1, 0], bw: [[loBone, 0.65], [handBone, 0.35]] },
                { pos: [sx * 0.744, 1.431, -0.058], rx: 0.046, ry: 0.043, upHint: [0, 1, 0], bw: [[loBone, 0.25], [handBone, 0.75]] },
            ], 'LeatherGlove', { segs: 12, startCapDepth: 0.0, endCapDepth: 0.0 });
        }

        // 6. Cargo Pants Side Thigh Pockets
        for (const [sx, bone] of [[1, 'thigh_l'], [-1, 'thigh_r']]) {
            const thighBw = [[bone, 1.0]];
            g.addSmoothLoft([
                { pos: [sx * 0.166, 0.675, 0.012], rx: 0.024, ry: 0.056, upHint: [0, 0, 1], bw: thighBw },
                { pos: [sx * 0.172, 0.785, 0.012], rx: 0.026, ry: 0.058, upHint: [0, 0, 1], bw: thighBw },
            ], 'CargoPants', { segs: 8 });
        }

        // 7. Folded Leather Ranger Boot Cuffs (seals exact y=0.285 calf->boot seam cleanly!)
        for (const [sx, bone] of [[1, 'calf_l'], [-1, 'calf_r']]) {
            const bootBw = [[bone, 1.0]];
            g.addSmoothLoft([
                { pos: [sx * 0.094, 0.252, -0.022], rx: 0.068, ry: 0.072, upHint: [0, 0, 1], bw: bootBw },
                { pos: [sx * 0.094, 0.284, -0.022], rx: 0.074, ry: 0.078, upHint: [0, 0, 1], bw: bootBw },
                { pos: [sx * 0.094, 0.310, -0.022], rx: 0.068, ry: 0.072, upHint: [0, 0, 1], bw: bootBw },
            ], 'LeatherDark', { segs: 12, startCapDepth: 0.0, endCapDepth: 0.0 });
        }
    };
}

export function bakeWranglerCharacter(basePath, outPath) {
    if (!fs.existsSync(basePath)) {
        throw new Error(`Base rig not found at ${basePath} — run node tools/bake-wrangler-rig.mjs first!`);
    }
    const doc = loadSkinnedGlb(basePath);
    const bodyPrims = resegmentAndInflateBody(
        doc,
        WRANGLER_PALETTE,
        classifyWranglerTri,
        inflateWranglerVert,
        WRANGLER_SEAM_CUTS,
    );
    const garmentPrims = buildSkinnedGarments(doc, WRANGLER_PALETTE, createWranglerGarmentsBuilder(bodyPrims));
    saveEditedCharacterGlb(doc, WRANGLER_PALETTE, [...bodyPrims, ...garmentPrims], outPath);
}

const outMale = path.join(projectRoot, 'assets', 'models', 'character', 'wrangler_rig.glb');
const outFemale = path.join(projectRoot, 'assets', 'models', 'character', 'wrangler_rig_f.glb');

bakeWranglerCharacter(path.join(projectRoot, '.cache', 'wrangler_base_m.glb'), outMale);
if (fs.existsSync(path.join(projectRoot, '.cache', 'wrangler_base_f.glb'))) {
    bakeWranglerCharacter(path.join(projectRoot, '.cache', 'wrangler_base_f.glb'), outFemale);
}

await validateGlbsWithGate(gateEngineDir, path.join(projectRoot, '.cache'), [outMale]);
