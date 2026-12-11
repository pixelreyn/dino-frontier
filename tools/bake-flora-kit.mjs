/**
 * Dino Frontier — 22-Piece Multi-Layer Biome Flora & Geology Baker (`tools/bake-flora-kit.mjs`)
 *
 * Sculpts crisp, high-craft, outward-CCW GLB assets into `assets/models/world/flora/`:
 *   Canopy Trees (12):
 *     giant_redwood, alpine_pine, drooping_spruce, silver_snag_pine,
 *     safari_acacia, baobab_ancient, thorn_tree,
 *     swamp_cypress, weeping_willow, mangrove_root_arch,
 *     desert_juniper, mesa_yucca
 *   Mid-Story & Understory (6):
 *     cycad_palm, sword_fern_bank, shrub_cluster, cattail_reed, water_lily_pad, desert_agave
 *   Geology & Storytelling (6):
 *     mossy_boulder, fallen_mossy_log, river_cobbles, redrock_hoodoo, sandstone_slab, basalt_column
 *
 * Every asset encodes clean `stylized_foliage.shader` / `stylized_rock.shader` UVs and is
 * validated through Gate Engine's `validateGlbsWithGate` (invertedTris = 0).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SkinnedGlbBuilder, validateGlbsWithGate } from './glb-sculpt.mjs';
import { bakeFoliageDetailPackPng } from './world-foliage-batcher.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const gateEngineDir = path.resolve(projectRoot, '..', 'gate-engine');

export const FLORA_KIT_PALETTE = {
    // Bark & Wood
    BarkRedwood:   { baseColor: [0.44, 0.21, 0.13, 1.0], metallic: 0.0, roughness: 0.90 },
    BarkPine:      { baseColor: [0.36, 0.25, 0.16, 1.0], metallic: 0.0, roughness: 0.90 },
    BarkSpruce:    { baseColor: [0.30, 0.22, 0.16, 1.0], metallic: 0.0, roughness: 0.90 },
    BarkSnag:      { baseColor: [0.56, 0.54, 0.50, 1.0], metallic: 0.0, roughness: 0.92 },
    BarkAcacia:    { baseColor: [0.46, 0.33, 0.20, 1.0], metallic: 0.0, roughness: 0.89 },
    BarkBaobab:    { baseColor: [0.50, 0.42, 0.34, 1.0], metallic: 0.0, roughness: 0.88 },
    BarkCypress:   { baseColor: [0.33, 0.30, 0.24, 1.0], metallic: 0.0, roughness: 0.90 },
    BarkJuniper:   { baseColor: [0.54, 0.38, 0.28, 1.0], metallic: 0.0, roughness: 0.90 },
    BarkLogMoss:   { baseColor: [0.32, 0.24, 0.16, 1.0], metallic: 0.0, roughness: 0.92 },
    // Canopies & Fronds
    CanopyRedwood: { baseColor: [0.16, 0.38, 0.19, 1.0], metallic: 0.0, roughness: 0.84 },
    CanopyPine:    { baseColor: [0.18, 0.44, 0.22, 1.0], metallic: 0.0, roughness: 0.84 },
    CanopySpruce:  { baseColor: [0.14, 0.38, 0.26, 1.0], metallic: 0.0, roughness: 0.84 },
    CanopyAcacia:  { baseColor: [0.34, 0.62, 0.24, 1.0], metallic: 0.0, roughness: 0.82 },
    CanopyBaobab:  { baseColor: [0.30, 0.54, 0.22, 1.0], metallic: 0.0, roughness: 0.83 },
    CanopyCypress: { baseColor: [0.22, 0.48, 0.30, 1.0], metallic: 0.0, roughness: 0.84 },
    CanopyWillow:  { baseColor: [0.30, 0.56, 0.28, 1.0], metallic: 0.0, roughness: 0.82 },
    CanopyJuniper: { baseColor: [0.36, 0.48, 0.26, 1.0], metallic: 0.0, roughness: 0.86 },
    CanopyShrub:   { baseColor: [0.28, 0.56, 0.26, 1.0], metallic: 0.0, roughness: 0.84 },
    FernLush:      { baseColor: [0.24, 0.58, 0.22, 1.0], metallic: 0.0, roughness: 0.80 },
    CycadFrond:    { baseColor: [0.20, 0.52, 0.24, 1.0], metallic: 0.0, roughness: 0.78 },
    AgaveTeal:     { baseColor: [0.34, 0.54, 0.40, 1.0], metallic: 0.0, roughness: 0.76 },
    ReedGreen:     { baseColor: [0.24, 0.52, 0.26, 1.0], metallic: 0.0, roughness: 0.82 },
    CattailBrown:  { baseColor: [0.38, 0.22, 0.12, 1.0], metallic: 0.0, roughness: 0.88 },
    LilyPad:       { baseColor: [0.20, 0.52, 0.24, 1.0], metallic: 0.0, roughness: 0.62 },
    LotusBloom:    { baseColor: [0.98, 0.84, 0.88, 1.0], metallic: 0.0, roughness: 0.58 },
    MossGreen:     { baseColor: [0.26, 0.50, 0.22, 1.0], metallic: 0.0, roughness: 0.88 },
    // Rocks
    StoneLimestone:{ baseColor: [0.56, 0.55, 0.50, 1.0], metallic: 0.0, roughness: 0.88 },
    StoneRiver:    { baseColor: [0.46, 0.48, 0.47, 1.0], metallic: 0.0, roughness: 0.80 },
    RedRock:       { baseColor: [0.76, 0.40, 0.25, 1.0], metallic: 0.0, roughness: 0.88 },
    SandstoneWarm: { baseColor: [0.72, 0.52, 0.34, 1.0], metallic: 0.0, roughness: 0.88 },
    BasaltDark:    { baseColor: [0.24, 0.24, 0.28, 1.0], metallic: 0.04, roughness: 0.85 },
};

// ============================================================================
// Geometry Primitives (100% Outward-CCW Guaranteed!)
// ============================================================================

function addPrism(b, mat, cx, cy, cz, rBot, rTop, h, sides = 7, yaw = 0, leanX = 0, leanZ = 0, fluteAmp = 0) {
    const bot = [], top = [];
    for (let i = 0; i < sides; i++) {
        const a = yaw + (i / sides) * Math.PI * 2;
        const flute = fluteAmp > 0 ? (1.0 + fluteAmp * Math.cos(i * 3.0)) : 1.0;
        const ca = Math.cos(a), sa = Math.sin(a);
        bot.push([cx + ca * rBot * flute, cy, cz + sa * rBot * flute]);
        top.push([cx + leanX + ca * rTop * (1.0 + fluteAmp * 0.4 * Math.cos(i * 3.0)), cy + h, cz + leanZ + sa * rTop * (1.0 + fluteAmp * 0.4 * Math.cos(i * 3.0))]);
    }
    for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        b.addQuad(mat, bot[j], bot[i], top[i], top[j]);
    }
    if (rTop > 0.015) {
        const tc = [cx + leanX, cy + h, cz + leanZ];
        for (let i = 0; i < sides; i++) {
            const j = (i + 1) % sides;
            b.addTri(mat, tc, top[j], top[i]);
        }
    }
    const bc = [cx, cy, cz];
    for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        b.addTri(mat, bc, bot[i], bot[j]);
    }
}

/** Add a curved multi-segment limb/trunk tube between 3D waypoints (guaranteed outward normals!). */
function addTubePath(b, mat, points, radii, sides = 7) {
    const rings = [];
    for (let k = 0; k < points.length; k++) {
        const p = points[k];
        const prev = points[Math.max(0, k - 1)];
        const next = points[Math.min(points.length - 1, k + 1)];
        let tx = next[0] - prev[0], ty = next[1] - prev[1], tz = next[2] - prev[2];
        const tLen = Math.hypot(tx, ty, tz) || 1;
        tx /= tLen; ty /= tLen; tz /= tLen;

        // Orthonormal frame (u, v) perpendicular to tangent
        let refX = 0, refY = 1, refZ = 0;
        if (Math.abs(ty) > 0.92) { refX = 1; refY = 0; refZ = 0; }
        let ux = ty * refZ - tz * refY;
        let uy = tz * refX - tx * refZ;
        let uz = tx * refY - ty * refX;
        const uLen = Math.hypot(ux, uy, uz) || 1;
        ux /= uLen; uy /= uLen; uz /= uLen;

        const vx = ty * uz - tz * uy;
        const vy = tz * ux - tx * uz;
        const vz = tx * uy - ty * ux;

        const r = radii[k];
        const ring = [];
        for (let i = 0; i < sides; i++) {
            const a = (i / sides) * Math.PI * 2;
            const ca = Math.cos(a), sa = Math.sin(a);
            ring.push([
                p[0] + (ux * ca + vx * sa) * r,
                p[1] + (uy * ca + vy * sa) * r,
                p[2] + (uz * ca + vz * sa) * r,
            ]);
        }
        rings.push(ring);
    }
    // Note: u × v = +tangent (right-handed), so as index i increases around (u, v),
    // outward normal along the tube is (r0[i], r0[j], r1[j], r1[i]) -> verify cross product!
    // (r0[j]-r0[i]) is +theta, (r1[i]-r0[i]) is +tangent.
    // theta × tangent = radial OUTWARD! Wait: in RH, u × v = +t, at theta=0, +theta = +v, so v × t = +u (OUTWARD!).
    // Therefore quad (r0[i], r0[j], r1[j], r1[i]) has edge1 = +theta, edge2 = +t => edge1 × edge2 = +radial OUTWARD!
    for (let k = 0; k < rings.length - 1; k++) {
        const r0 = rings[k], r1 = rings[k + 1];
        for (let i = 0; i < sides; i++) {
            const j = (i + 1) % sides;
            b.addQuad(mat, r0[i], r0[j], r1[j], r1[i]);
        }
    }
    // End caps
    const pStart = points[0], rStart = rings[0];
    const pEnd = points[points.length - 1], rEnd = rings[rings.length - 1];
    for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        b.addTri(mat, pStart, rStart[j], rStart[i]);
        b.addTri(mat, pEnd, rEnd[i], rEnd[j]);
    }
}

/** Sculpted organic puffy canopy lobe (smooth lumpy cushion with soft dome normals). */
function addOrganicLobe(b, mat, cx, cy, cz, rx, ry, rz, yaw = 0, seed = 1, bottomFlat = 0.44, segs = 10) {
    const rings = 4;
    const hash3 = (x, y, z) => {
        const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + seed * 19.31) * 43758.5453;
        return s - Math.floor(s);
    };
    const ringPts = [];
    const latAngles = [-0.52, -0.10, 0.34, 0.84];
    for (let r = 0; r < rings; r++) {
        const phi = latAngles[r];
        const cosP = Math.cos(phi), sinP = Math.sin(phi);
        const pts = [];
        for (let i = 0; i < segs; i++) {
            const a = yaw + (i / segs) * Math.PI * 2;
            const ca = Math.cos(a), sa = Math.sin(a);
            const puff = 0.88 + 0.22 * Math.sin(a * 3.0 + seed * 2.1 + r * 1.1) * Math.cos(a * 2.0 - seed * 1.3)
                + (hash3(i, r, seed) - 0.5) * 0.14;
            const yScale = sinP < 0 ? bottomFlat : 1.0;
            pts.push([
                cx + ca * cosP * rx * puff,
                cy + sinP * ry * yScale * (0.94 + 0.12 * puff),
                cz + sa * cosP * rz * puff,
            ]);
        }
        ringPts.push(pts);
    }
    const botP = [cx, cy - ry * bottomFlat * 0.92, cz];
    const topP = [cx, cy + ry * 1.04, cz];
    for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        b.addTri(mat, botP, ringPts[0][i], ringPts[0][j]);
        for (let r = 0; r < rings - 1; r++) {
            b.addQuad(mat, ringPts[r][j], ringPts[r][i], ringPts[r + 1][i], ringPts[r + 1][j]);
        }
        b.addTri(mat, topP, ringPts[rings - 1][j], ringPts[rings - 1][i]);
    }
}

/** Add a solid thick sculpted curved blade/frond (for cycads, sword ferns, agave — 0 thin backface issues!). */
function addCurvedFrond(b, mat, ox, oy, oz, yaw, length, width, archHeight, tipDrop, thickness = 0.04) {
    const segs = 5;
    const ca = Math.cos(yaw), sa = Math.sin(yaw);
    const px = -sa, pz = ca; // side perpendicular
    const topL = [], topR = [], botC = [];
    for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const reach = length * t;
        const elev = Math.sin(t * Math.PI * 0.78) * archHeight - t * t * tipDrop;
        const w = width * Math.sin(Math.pow(t, 0.7) * Math.PI * 0.96 + 0.08);
        const cx = ox + ca * reach;
        const cy = oy + elev;
        const cz = oz + sa * reach;
        const th = thickness * (1.0 - t * 0.75);
        topL.push([cx - px * w * 0.5, cy + th * 0.5, cz - pz * w * 0.5]);
        topR.push([cx + px * w * 0.5, cy + th * 0.5, cz + pz * w * 0.5]);
        botC.push([cx, cy - th, cz]);
    }
    // 3-face solid triangular cross-section frond (top flat blade + 2 bottom keel faces -> always closed & outward!)
    for (let s = 0; s < segs; s++) {
        // Top face (+Y): (topL[s], topR[s], topR[s+1], topL[s+1]) -> check cross: (+side) x (+forward) = +Y?
        // side = (-sa, 0, ca), fwd = (ca, 0, sa) -> side x fwd = (0, ca^2 + sa^2, 0) = +Y! Wait: topR - topL = +side!
        // So (topL[s], topR[s], topR[s+1], topL[s+1]) has normal +Y!
        b.addQuad(mat, topL[s], topR[s], topR[s + 1], topL[s + 1]);
        b.addQuad(mat, topR[s], botC[s], botC[s + 1], topR[s + 1]);
        b.addQuad(mat, botC[s], topL[s], topL[s + 1], botC[s + 1]);
    }
    // Root & tip caps
    b.addTri(mat, topL[0], botC[0], topR[0]);
    b.addTri(mat, topL[segs], topR[segs], botC[segs]);
}

/** Sculpted faceted organic rock boulder (faceted crystal/granite dome, never a smooth marble!). */
function addSculptedBoulder(b, mat, cx, cy, cz, rx, ry, rz, yaw = 0, seed = 1) {
    const segs = 9;
    const lats = [-0.62, -0.18, 0.28, 0.76];
    const hash = (i, r) => {
        const s = Math.sin(i * 17.3 + r * 43.7 + seed * 91.1) * 43758.5453;
        return s - Math.floor(s);
    };
    const ringPts = [];
    for (let r = 0; r < lats.length; r++) {
        const phi = lats[r];
        const cp = Math.cos(phi), sp = Math.sin(phi);
        const pts = [];
        for (let i = 0; i < segs; i++) {
            const a = yaw + (i / segs) * Math.PI * 2;
            const jg = 0.78 + hash(i, r) * 0.42;
            const flatTop = r >= 2 ? 0.92 : 1.0;
            pts.push([
                cx + Math.cos(a) * cp * rx * jg,
                cy + sp * ry * flatTop * (0.90 + hash(i + 3, r) * 0.18),
                cz + Math.sin(a) * cp * rz * jg,
            ]);
        }
        ringPts.push(pts);
    }
    const bot = [cx, cy - ry * 0.75, cz];
    const top = [cx, cy + ry * 0.94, cz];
    for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        b.addTri(mat, bot, ringPts[0][i], ringPts[0][j]);
        for (let r = 0; r < lats.length - 1; r++) {
            b.addQuad(mat, ringPts[r][j], ringPts[r][i], ringPts[r + 1][i], ringPts[r + 1][j]);
        }
        b.addTri(mat, top, ringPts[lats.length - 1][j], ringPts[lats.length - 1][i]);
    }
}

/** Encode stylized_foliage.shader / stylized_rock.shader UVs cleanly on all buckets. */
function encodeShaderUVs(builder, barkMats, canopyMats) {
    const barkSet = new Set(barkMats);
    const canopySet = new Set(canopyMats);
    let maxBarkY = 1.0;
    let minCanopyY = Infinity, maxCanopyY = -Infinity;
    let maxCanopyR = 0.5;
    for (const [mat, bk] of builder.buckets.entries()) {
        if (barkSet.has(mat)) {
            for (let i = 1; i < bk.pos.length; i += 3) {
                if (bk.pos[i] > maxBarkY) maxBarkY = bk.pos[i];
            }
        } else if (canopySet.has(mat)) {
            for (let i = 0; i < bk.pos.length; i += 3) {
                const px = bk.pos[i], py = bk.pos[i + 1], pz = bk.pos[i + 2];
                if (py < minCanopyY) minCanopyY = py;
                if (py > maxCanopyY) maxCanopyY = py;
                const r = Math.hypot(px, pz);
                if (r > maxCanopyR) maxCanopyR = r;
            }
        }
    }
    if (!Number.isFinite(minCanopyY)) { minCanopyY = 0; maxCanopyY = 1; }
    const spanCanopyY = Math.max(maxCanopyY - minCanopyY, 0.5);
    for (const [mat, bk] of builder.buckets.entries()) {
        const vCount = bk.pos.length / 3;
        if (barkSet.has(mat)) {
            for (let v = 0; v < vCount; v++) {
                bk.uv[v * 2] = 0.0;
                bk.uv[v * 2 + 1] = Math.max(0, Math.min(1, bk.pos[v * 3 + 1] / maxBarkY));
            }
        } else if (canopySet.has(mat)) {
            for (let v = 0; v < vCount; v++) {
                const px = bk.pos[v * 3], py = bk.pos[v * 3 + 1], pz = bk.pos[v * 3 + 2];
                const radial = Math.max(0, Math.min(1, Math.hypot(px, pz) / maxCanopyR));
                const hFrac = Math.max(0, Math.min(1, (py - minCanopyY) / spanCanopyY));
                bk.uv[v * 2] = 0.52 + 0.48 * Math.min(1, radial * 0.72 + hFrac * 0.38);
                bk.uv[v * 2 + 1] = hFrac;
            }
        }
    }
}

// ============================================================================
// 24 Sculpted Flora & Geology Builders
// ============================================================================

export function buildAllFloraModels(outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const files = [];

    function emit(name, barkMats, canopyMats, fn) {
        const b = new SkinnedGlbBuilder(name, FLORA_KIT_PALETTE);
        fn(b);
        encodeShaderUVs(b, barkMats, canopyMats);
        const f = path.join(outDir, `${name}.glb`);
        fs.writeFileSync(f, b.toGlbBuffer());
        files.push(f);
        return f;
    }

    // 1. GIANT REDWOOD (Cathedral 33m Sequoia — huge fluted cinnamon column clear for 9.5m underneath + lush dense sweeping cathedral boughs!)
    emit('giant_redwood', ['BarkRedwood'], ['CanopyRedwood'], (b) => {
        // Massive fluted root buttress flares
        addPrism(b, 'BarkRedwood', 0, -0.7, 0, 2.55, 1.55, 4.8, 9, 0.2, 0, 0, 0.14);
        for (let k = 0; k < 5; k++) {
            const a = k * 1.256 + 0.3;
            addTubePath(b, 'BarkRedwood',
                [[Math.cos(a) * 1.1, 3.6, Math.sin(a) * 1.1], [Math.cos(a) * 2.1, 1.4, Math.sin(a) * 2.1], [Math.cos(a) * 3.1, -0.4, Math.sin(a) * 3.1]],
                [0.45, 0.55, 0.28], 6);
        }
        // Towering straight fluted column trunk up to 31.5m
        addPrism(b, 'BarkRedwood', 0, 3.8, 0, 1.52, 0.98, 12.5, 9, 0.1, 0.25, -0.15, 0.08);
        addPrism(b, 'BarkRedwood', 0.25, 16.0, -0.15, 0.98, 0.36, 15.5, 8, 0.3, 0.35, -0.25, 0.05);

        // 8 Dense overlapping cathedral redwood bough tiers from y=10.5m to y=31.0m!
        const tiers = 8;
        for (let t = 0; t < tiers; t++) {
            const f = t / (tiers - 1);
            const ty = 10.6 + f * 20.2;
            const cx = 0.25 + f * 0.32;
            const cz = -0.15 - f * 0.22;
            const rad = 6.2 - f * 3.55;
            const th = 2.05 - f * 0.55;
            const a0 = t * 1.32;
            // Full central needle crown linking boughs around the trunk
            addOrganicLobe(b, 'CanopyRedwood', cx, ty + 0.3, cz, rad * 0.78, th, rad * 0.74, a0, 17 + t * 7, 0.48);
            // 5 sweeping outer redwood bough clusters per tier (4 on upper tiers)
            const branches = t < 5 ? 5 : 4;
            for (let k = 0; k < branches; k++) {
                const a = a0 + (k / branches) * Math.PI * 2 + (t % 2) * 0.35;
                const reach = rad * (0.64 + (k % 2) * 0.16);
                const ox = cx + Math.cos(a) * reach;
                const oz = cz + Math.sin(a) * reach;
                if (t < 4 && k % 2 === 0) {
                    addTubePath(b, 'BarkRedwood', [[cx, ty - 0.55, cz], [cx + Math.cos(a) * reach * 0.7, ty - 0.1, cz + Math.sin(a) * reach * 0.7]], [0.28, 0.14], 5);
                }
                addOrganicLobe(b, 'CanopyRedwood', ox, ty - 0.25 + (k % 2) * 0.45, oz, rad * 0.48, th * 0.74, rad * 0.44, a, 51 + t * 11 + k, 0.46);
            }
        }
        // Majestic ancient rounded redwood cathedral crown dome
        addOrganicLobe(b, 'CanopyRedwood', 0.55, 31.8, -0.38, 3.3, 2.2, 3.1, 0.7, 161, 0.48);
        addOrganicLobe(b, 'CanopyRedwood', 0.58, 33.6, -0.40, 2.0, 1.6, 1.9, 1.9, 167, 0.46);
    });

    // 2. ALPINE PINE (True Mountain Pine — 16.5m sturdy bark trunk + 7 lush overlapping alpine conifer tiers — Ranch Pine Wing!)
    emit('alpine_pine', ['BarkPine'], ['CanopyPine'], (b) => {
        addTubePath(b, 'BarkPine',
            [[0, -0.4, 0], [0.08, 4.2, 0.05], [-0.10, 9.5, 0.12], [0.06, 14.2, -0.04], [0.03, 16.4, 0.0]],
            [0.58, 0.42, 0.30, 0.18, 0.07], 7);
        const tiers = 7;
        for (let t = 0; t < tiers; t++) {
            const f = t / (tiers - 1);
            const ty = 4.2 + f * 10.6;
            const rad = 4.15 - f * 2.65;
            const th = 1.35 - f * 0.38;
            const a0 = t * 1.45;
            addOrganicLobe(b, 'CanopyPine', 0, ty + 0.15, 0, rad * 0.76, th, rad * 0.74, a0, 21 + t * 7, 0.44);
            const boughs = t < 5 ? 4 : 3;
            for (let k = 0; k < boughs; k++) {
                const a = a0 + (k / boughs) * Math.PI * 2 + 0.25;
                const reach = rad * (0.58 + (k % 2) * 0.14);
                addOrganicLobe(b, 'CanopyPine', Math.cos(a) * reach, ty - 0.18 + (k % 2) * 0.26, Math.sin(a) * reach, rad * 0.50, th * 0.72, rad * 0.46, a, 71 + t * 9 + k, 0.42);
            }
        }
        addOrganicLobe(b, 'CanopyPine', 0.03, 15.8, 0.0, 1.55, 1.35, 1.45, 0.4, 143, 0.44);
        addPrism(b, 'CanopyPine', 0.03, 16.4, 0.0, 0.85, 0.08, 1.8, 6, 0.2);
    });

    // 3. DROOPING WOODLAND SPRUCE (13m full layered blue-green conifer — lower skirts sweep close to ground!)
    emit('drooping_spruce', ['BarkSpruce'], ['CanopySpruce'], (b) => {
        addPrism(b, 'BarkSpruce', 0, -0.4, 0, 0.48, 0.10, 13.0, 7, 0, 0.08, -0.05);
        for (let t = 0; t < 6; t++) {
            const f = t / 5;
            const ty = 2.4 + f * 9.2;
            const rad = 3.25 - f * 2.25;
            const th = 1.20 - f * 0.36;
            const a0 = t * 1.18;
            addOrganicLobe(b, 'CanopySpruce', 0, ty, 0, rad * 0.85, th, rad * 0.82, a0, 71 + t * 5, 0.56);
            for (let k = 0; k < 4; k++) {
                const a = a0 + k * 1.57 + 0.25;
                addOrganicLobe(b, 'CanopySpruce',
                    Math.cos(a) * rad * 0.56, ty - 0.42, Math.sin(a) * rad * 0.56,
                    rad * 0.52, th * 0.72, rad * 0.46, a, 100 + t * 9 + k, 0.60);
            }
        }
        addPrism(b, 'CanopySpruce', 0.06, 11.8, -0.04, 0.85, 0.05, 2.2, 6, 0.3);
    });

    // 4. SILVER SNAG PINE (10.5m weathered deadwood tree — adds wild authenticity to Pine & Redwood forests!)
    emit('silver_snag_pine', ['BarkSnag'], [], (b) => {
        addTubePath(b, 'BarkSnag',
            [[0, -0.4, 0], [0.22, 3.2, 0.10], [-0.18, 6.8, -0.14], [0.16, 10.2, 0.08]],
            [0.52, 0.38, 0.25, 0.09], 7);
        const limbs = [
            [[0.05, 4.4, 0.0], [1.4, 5.2, 0.7], [2.4, 5.9, 1.1]],
            [[-0.08, 6.1, -0.08], [-1.5, 6.9, 0.6], [-2.2, 7.6, 0.9]],
            [[0.02, 7.8, 0.0], [0.6, 8.6, -1.3], [1.1, 9.3, -1.9]],
            [[-0.04, 8.6, 0.02], [-0.9, 9.6, -0.8]],
        ];
        for (const pts of limbs) {
            addTubePath(b, 'BarkSnag', pts, pts.map((_, i) => 0.18 - i * 0.06), 5);
        }
    });

    // 5. SAFARI ACACIA (Upgraded 7.5m spreading umbrella acacia with 4 gnarled limbs!)
    emit('safari_acacia', ['BarkAcacia'], ['CanopyAcacia'], (b) => {
        addTubePath(b, 'BarkAcacia',
            [[0, -0.4, 0], [0.22, 2.0, 0.14], [0.52, 4.3, 0.30]],
            [0.68, 0.42, 0.32], 7);
        const limbs = [
            { a: 0.4,  r: 2.7, lift: 2.4, rx: 3.4, ry: 0.95, rz: 2.9, s: 5 },
            { a: 2.1,  r: 2.4, lift: 2.2, rx: 3.0, ry: 0.90, rz: 2.6, s: 11 },
            { a: 3.8,  r: 2.5, lift: 2.6, rx: 3.1, ry: 0.92, rz: 2.7, s: 17 },
            { a: 5.3,  r: 2.1, lift: 2.1, rx: 2.6, ry: 0.85, rz: 2.4, s: 23 },
        ];
        for (const l of limbs) {
            const ex = 0.52 + Math.cos(l.a) * l.r, ez = 0.30 + Math.sin(l.a) * l.r;
            addTubePath(b, 'BarkAcacia',
                [[0.52, 4.1, 0.30], [0.52 + Math.cos(l.a) * l.r * 0.55, 4.1 + l.lift * 0.65, 0.30 + Math.sin(l.a) * l.r * 0.55], [ex, 4.1 + l.lift, ez]],
                [0.24, 0.16, 0.10], 6);
            addOrganicLobe(b, 'CanopyAcacia', ex, 4.1 + l.lift + 0.15, ez, l.rx, l.ry, l.rz, l.a, l.s, 0.34);
        }
        addOrganicLobe(b, 'CanopyAcacia', 0.65, 7.1, 0.35, 3.8, 1.12, 3.4, 0.8, 31, 0.32);
    });

    // 6. ANCIENT BAOBAB (Iconic thick swollen bottle trunk + stout radiating crown limbs!)
    emit('baobab_ancient', ['BarkBaobab'], ['CanopyBaobab'], (b) => {
        // Swollen barrel trunk (wide base -> bulging mid -> pinched upper shoulder)
        addTubePath(b, 'BarkBaobab',
            [[0, -0.5, 0], [0.05, 1.8, 0.04], [0.10, 4.5, 0.06], [0.06, 6.8, 0.02]],
            [2.05, 1.72, 1.56, 1.28], 10);
        for (let k = 0; k < 5; k++) {
            const a = k * 1.256 + 0.25;
            const reach = 3.2 + (k % 2) * 0.7;
            const lift = 2.6 + (k % 3) * 0.45;
            const mx = Math.cos(a) * reach * 0.55, mz = Math.sin(a) * reach * 0.55;
            const ex = Math.cos(a) * reach, ez = Math.sin(a) * reach;
            addTubePath(b, 'BarkBaobab',
                [[Math.cos(a) * 0.7, 6.4, Math.sin(a) * 0.7], [mx, 6.4 + lift * 0.6, mz], [ex, 6.4 + lift, ez]],
                [0.52, 0.34, 0.16], 6);
            addOrganicLobe(b, 'CanopyBaobab', ex, 6.4 + lift + 0.35, ez, 2.6, 1.25, 2.3, a, 51 + k * 7, 0.44);
        }
        addOrganicLobe(b, 'CanopyBaobab', 0.1, 10.0, 0.05, 3.4, 1.55, 3.1, 1.1, 89, 0.42);
    });

    // 7. CROOKED SAVANNAH THORN TREE (Multi-trunk leaning hedgerow tree for Gallimimus funnels!)
    emit('thorn_tree', ['BarkAcacia'], ['CanopyAcacia'], (b) => {
        addTubePath(b, 'BarkAcacia',
            [[0, -0.35, 0], [0.45, 1.9, 0.22], [1.15, 3.8, 0.55], [1.65, 5.1, 0.85]],
            [0.42, 0.30, 0.20, 0.10], 6);
        addTubePath(b, 'BarkAcacia',
            [[-0.1, -0.35, 0.05], [-0.75, 1.7, -0.40], [-1.45, 3.6, -0.70]],
            [0.34, 0.22, 0.11], 6);
        addOrganicLobe(b, 'CanopyAcacia', 1.75, 5.3, 0.90, 2.45, 0.95, 2.15, 0.4, 13, 0.38);
        addOrganicLobe(b, 'CanopyAcacia', -1.55, 3.9, -0.75, 2.15, 0.88, 1.95, 2.2, 19, 0.40);
        addOrganicLobe(b, 'CanopyAcacia', 0.25, 4.7, 0.10, 2.05, 0.90, 1.90, 3.8, 29, 0.40);
    });

    // 8. SWAMP CYPRESS (Buttressed fluted swamp base + billowing moss clouds)
    emit('swamp_cypress', ['BarkCypress'], ['CanopyCypress'], (b) => {
        addPrism(b, 'BarkCypress', 0, -0.6, 0, 1.65, 0.62, 2.9, 8, 0, 0.12, 0.08, 0.16);
        addTubePath(b, 'BarkCypress',
            [[0.12, 2.1, 0.08], [0.35, 5.8, 0.22], [0.55, 9.6, 0.35]],
            [0.58, 0.38, 0.20], 7);
        addOrganicLobe(b, 'CanopyCypress', 0.40, 6.8, 0.25, 3.7, 1.40, 3.4, 0.3, 41, 0.46);
        addOrganicLobe(b, 'CanopyCypress', 1.85, 8.2, -0.70, 2.8, 1.25, 2.5, 1.2, 47, 0.44);
        addOrganicLobe(b, 'CanopyCypress', -0.95, 8.6, 1.25, 2.6, 1.20, 2.4, 2.1, 53, 0.44);
        addOrganicLobe(b, 'CanopyCypress', 0.55, 10.2, 0.35, 2.3, 1.15, 2.2, 3.0, 59, 0.42);
    });

    // 9. MOSSY WEEPING WILLOW (Graceful arching limbs + draped curtain fronds dipping toward water!)
    emit('weeping_willow', ['BarkCypress'], ['CanopyWillow'], (b) => {
        addTubePath(b, 'BarkCypress',
            [[0, -0.45, 0], [0.32, 2.4, 0.15], [0.55, 4.8, 0.28]],
            [0.82, 0.58, 0.42], 8);
        for (let k = 0; k < 5; k++) {
            const a = k * 1.256 + 0.2;
            const r = 3.2 + (k % 2) * 0.5;
            const ex = 0.55 + Math.cos(a) * r, ez = 0.28 + Math.sin(a) * r;
            addTubePath(b, 'BarkCypress',
                [[0.55, 4.5, 0.28], [0.55 + Math.cos(a) * r * 0.55, 6.4, 0.28 + Math.sin(a) * r * 0.55], [ex, 5.4, ez]],
                [0.28, 0.18, 0.10], 5);
            // Upper crown dome + hanging draped curtain lobe!
            addOrganicLobe(b, 'CanopyWillow', 0.55 + Math.cos(a) * r * 0.65, 6.8, 0.28 + Math.sin(a) * r * 0.65, 2.4, 1.35, 2.2, a, 17 + k * 7, 0.50);
            addOrganicLobe(b, 'CanopyWillow', ex, 4.1, ez, 1.35, 2.45, 1.30, a + 0.5, 43 + k * 5, 0.85);
        }
        addOrganicLobe(b, 'CanopyWillow', 0.55, 8.0, 0.28, 3.1, 1.55, 2.9, 0.9, 77, 0.45);
    });

    // 10. MANGROVE ROOT ARCH THICKET (Sturdy buttressed wetland mangrove with mossy low prop roots & wide canopy!)
    emit('mangrove_root_arch', ['BarkCypress', 'MossGreen'], ['CanopyCypress'], (b) => {
        // Solid gnarled central cypress-mangrove trunk grounded firmly into the bank
        addPrism(b, 'BarkCypress', 0, -0.5, 0, 1.05, 0.56, 3.8, 8, 0.2, 0.25, 0.12, 0.12);
        // 6 thick curved low-arching buttress prop roots gripping the wet bank (starting low at y=1.6m — never spidery!)
        for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2 + 0.25;
            const span = 2.0 + (k % 2) * 0.55;
            addTubePath(b, 'BarkCypress',
                [[Math.cos(a) * 0.42, 1.65, Math.sin(a) * 0.42], [Math.cos(a) * span * 0.62, 1.05, Math.sin(a) * span * 0.62], [Math.cos(a) * span, -0.55, Math.sin(a) * span]],
                [0.40, 0.34, 0.24], 6);
        }
        // Moss cushion at root crown + spreading upper branches
        addOrganicLobe(b, 'MossGreen', 0.1, 0.65, 0.05, 1.55, 0.45, 1.45, 0.5, 19, 0.65);
        addTubePath(b, 'BarkCypress', [[0.22, 3.1, 0.10], [0.45, 5.2, 0.22]], [0.50, 0.32], 7);
        addOrganicLobe(b, 'CanopyCypress', 0.35, 5.6, 0.20, 3.6, 1.65, 3.3, 0.4, 63, 0.50);
        addOrganicLobe(b, 'CanopyCypress', -1.8, 4.7, 0.95, 2.5, 1.35, 2.3, 1.8, 71, 0.52);
        addOrganicLobe(b, 'CanopyCypress',  1.9, 4.5, -0.85, 2.6, 1.30, 2.4, 2.9, 79, 0.52);
        addOrganicLobe(b, 'CanopyCypress',  0.2, 6.7, 0.15, 2.3, 1.25, 2.1, 3.7, 83, 0.48);
    });

    // 11. TWISTED DESERT JUNIPER (Sculpted Red-Rock Mesa tree)
    emit('desert_juniper', ['BarkJuniper'], ['CanopyJuniper'], (b) => {
        addTubePath(b, 'BarkJuniper',
            [[0, -0.35, 0], [0.45, 1.3, 0.25], [-0.20, 2.8, 0.45], [0.35, 4.1, 0.15]],
            [0.44, 0.32, 0.22, 0.12], 6);
        addTubePath(b, 'BarkJuniper',
            [[0.25, 1.8, 0.30], [1.45, 2.6, -0.45], [2.15, 3.1, -0.85]],
            [0.24, 0.16, 0.09], 5);
        addTubePath(b, 'BarkJuniper',
            [[-0.15, 2.4, 0.40], [-1.35, 3.2, 0.95]],
            [0.20, 0.10], 5);
        addOrganicLobe(b, 'CanopyJuniper', 0.45, 4.4, 0.15, 1.85, 0.78, 1.65, 0.3, 19, 0.44);
        addOrganicLobe(b, 'CanopyJuniper', 2.20, 3.3, -0.90, 1.55, 0.68, 1.40, 1.7, 29, 0.46);
        addOrganicLobe(b, 'CanopyJuniper', -1.40, 3.4, 1.00, 1.45, 0.65, 1.35, 3.1, 37, 0.46);
    });

    // 12. TALL MESA YUCCA / CANDELABRA (Desert silhouette)
    emit('mesa_yucca', ['BarkJuniper'], ['AgaveTeal'], (b) => {
        addPrism(b, 'BarkJuniper', 0, -0.3, 0, 0.36, 0.26, 3.6, 7, 0, 0.12, 0.05);
        addTubePath(b, 'BarkJuniper', [[0.06, 1.8, 0.02], [0.85, 2.3, 0.25], [1.05, 3.5, 0.35]], [0.22, 0.18, 0.15], 6);
        addTubePath(b, 'BarkJuniper', [[0.04, 2.2, 0.04], [-0.78, 2.7, -0.32], [-0.95, 3.8, -0.42]], [0.20, 0.16, 0.14], 6);
        const crowns = [[0.12, 3.55, 0.05], [1.05, 3.5, 0.35], [-0.95, 3.8, -0.42]];
        for (const c of crowns) {
            for (let k = 0; k < 8; k++) {
                const a = k * 0.785 + 0.2;
                addCurvedFrond(b, 'AgaveTeal', c[0], c[1], c[2], a, 0.85, 0.18, 0.48, 0.18, 0.05);
            }
        }
    });

    // 13. PREHISTORIC CYCAD PALM (Iconic Jurassic mid-story rosette!)
    emit('cycad_palm', ['BarkAcacia'], ['CycadFrond'], (b) => {
        addPrism(b, 'BarkAcacia', 0, -0.2, 0, 0.42, 0.34, 1.05, 8, 0, 0, 0, 0.10);
        // 2 lush tiers of 12 radiating arching feather-fronds!
        for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2;
            addCurvedFrond(b, 'CycadFrond', Math.cos(a) * 0.18, 0.85, Math.sin(a) * 0.18, a, 2.05, 0.46, 0.85, 0.55, 0.06);
        }
        for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2 + 0.4;
            addCurvedFrond(b, 'CycadFrond', Math.cos(a) * 0.12, 1.02, Math.sin(a) * 0.12, a, 1.55, 0.38, 1.15, 0.32, 0.05);
        }
    });

    // 14. PREHISTORIC SWORD-FERN BANK (Lush layered woodland floor cover!)
    emit('sword_fern_bank', [], ['FernLush'], (b) => {
        const crowns = [[0, 0, 0], [0.85, -0.04, 0.45], [-0.75, -0.04, 0.55]];
        for (let c = 0; c < crowns.length; c++) {
            const cr = crowns[c];
            const cnt = c === 0 ? 8 : 5;
            for (let k = 0; k < cnt; k++) {
                const a = (k / cnt) * Math.PI * 2 + c * 0.7;
                const len = (c === 0 ? 1.55 : 1.20) + (k % 2) * 0.25;
                addCurvedFrond(b, 'FernLush', cr[0], cr[1] + 0.04, cr[2], a, len, 0.34, 0.72, 0.48, 0.04);
            }
        }
    });

    // 15. SHRUB CLUSTER (Upgraded multi-lobe organic bush!)
    emit('shrub_cluster', [], ['CanopyShrub'], (b) => {
        addOrganicLobe(b, 'CanopyShrub', 0, 0.62, 0, 1.22, 0.84, 1.12, 0.2, 81, 0.58);
        addOrganicLobe(b, 'CanopyShrub', 0.78, 0.45, 0.28, 0.88, 0.65, 0.82, 1.3, 87, 0.58);
        addOrganicLobe(b, 'CanopyShrub', -0.68, 0.48, 0.42, 0.82, 0.60, 0.86, 2.5, 93, 0.58);
        addOrganicLobe(b, 'CanopyShrub', -0.15, 0.38, -0.68, 0.72, 0.52, 0.68, 3.8, 97, 0.58);
    });

    // 16. CATTAIL & REED CLUSTER (Shoreline reeds & cattails)
    emit('cattail_reed', ['CattailBrown'], ['ReedGreen'], (b) => {
        for (let k = 0; k < 7; k++) {
            const a = (k / 7) * Math.PI * 2 + 0.2;
            const r = 0.16 + (k % 3) * 0.14;
            const h = 1.45 + (k % 3) * 0.38;
            const rx = Math.cos(a) * r, rz = Math.sin(a) * r;
            const lx = Math.cos(a) * 0.24, lz = Math.sin(a) * 0.24;
            addPrism(b, 'ReedGreen', rx, -0.18, rz, 0.055, 0.016, h, 4, a, lx, lz);
            if (k < 3) {
                addPrism(b, 'CattailBrown', rx + lx * 0.78, -0.18 + h * 0.72, rz + lz * 0.78, 0.075, 0.070, 0.34, 5, a, lx * 0.14, lz * 0.14);
            }
        }
    });

    // 17. WATER LILY PAD CLUSTER (Floating pond surface dressing!)
    emit('water_lily_pad', [], ['LilyPad', 'LotusBloom'], (b) => {
        const pads = [
            [0.0, 0.0, 0.55, 0.3],
            [0.85, 0.35, 0.44, 1.6],
            [-0.72, 0.48, 0.48, 2.9],
            [0.30, -0.82, 0.40, 4.1],
            [-0.65, -0.58, 0.36, 5.2],
        ];
        for (const p of pads) {
            addPrism(b, 'LilyPad', p[0], 0.02, p[1], p[2], p[2] * 0.98, 0.04, 8, p[3]);
        }
        // Two sculpted sunlit lotus blossoms!
        for (const fl of [[0.08, 0.06], [-0.68, 0.44]]) {
            for (let k = 0; k < 6; k++) {
                const a = (k / 6) * Math.PI * 2;
                addCurvedFrond(b, 'LotusBloom', fl[0], 0.07, fl[1], a, 0.24, 0.14, 0.16, 0.04, 0.03);
            }
        }
    });

    // 18. DESERT AGAVE ROSETTE (Red-Rock Mesa succulent)
    emit('desert_agave', [], ['AgaveTeal'], (b) => {
        for (let k = 0; k < 9; k++) {
            const a = (k / 9) * Math.PI * 2;
            addCurvedFrond(b, 'AgaveTeal', 0, 0.02, 0, a, 1.35, 0.30, 0.55, 0.24, 0.07);
        }
        for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2 + 0.35;
            addCurvedFrond(b, 'AgaveTeal', 0, 0.10, 0, a, 0.95, 0.24, 0.85, 0.08, 0.06);
        }
    });

    // 19. MOSSY LIMESTONE BOULDER CLUSTER (Triceratops charge-stagger hero boulder!)
    emit('mossy_boulder', ['StoneLimestone', 'MossGreen'], [], (b) => {
        addSculptedBoulder(b, 'StoneLimestone', 0, 0.95, 0, 2.25, 1.55, 1.95, 0.3, 17);
        addSculptedBoulder(b, 'StoneLimestone', 1.75, 0.55, 0.85, 1.25, 0.92, 1.15, 1.4, 29);
        addSculptedBoulder(b, 'StoneLimestone', -1.55, 0.48, -0.75, 1.10, 0.80, 1.05, 2.7, 41);
        // Sculpted mossy cap hugging the boulder crown
        addOrganicLobe(b, 'MossGreen', 0.05, 2.18, -0.05, 1.45, 0.32, 1.28, 0.5, 53, 0.35, 8);
    });

    // 20. FALLEN MOSSY NURSE LOG (6.8m downed woodland trunk with torn roots & sprouting ferns!)
    emit('fallen_mossy_log', ['BarkLogMoss', 'BarkRedwood'], ['MossGreen', 'FernLush'], (b) => {
        addTubePath(b, 'BarkLogMoss',
            [[-3.3, 0.42, -0.25], [-1.2, 0.52, 0.12], [1.1, 0.46, 0.08], [3.2, 0.34, -0.18]],
            [0.72, 0.58, 0.50, 0.36], 8);
        // Torn flared root plate on the left end
        for (let k = 0; k < 4; k++) {
            const a = (k / 4) * Math.PI * 2 + 0.4;
            addTubePath(b, 'BarkRedwood',
                [[-3.1, 0.48, -0.22], [-3.65, 0.48 + Math.sin(a) * 0.95, -0.22 + Math.cos(a) * 0.95]],
                [0.24, 0.11], 5);
        }
        // Mossy cushions + sprouting sword ferns along the spine!
        addOrganicLobe(b, 'MossGreen', -0.9, 0.98, 0.10, 1.25, 0.24, 0.55, 0.1, 13, 0.30, 8);
        addOrganicLobe(b, 'MossGreen', 1.3, 0.86, 0.05, 1.05, 0.22, 0.48, 0.4, 21, 0.30, 8);
        for (let k = 0; k < 5; k++) {
            const a = k * 1.25 + 0.2;
            addCurvedFrond(b, 'FernLush', -0.8, 1.02, 0.10, a, 0.95, 0.24, 0.52, 0.28, 0.04);
        }
    });

    // 21. RIVER COBBLES & DRIFTWOOD (Smooth creek bank stones!)
    emit('river_cobbles', ['StoneRiver', 'BarkSnag'], [], (b) => {
        addSculptedBoulder(b, 'StoneRiver', 0, 0.36, 0, 1.15, 0.62, 0.92, 0.2, 11);
        addSculptedBoulder(b, 'StoneRiver', 0.95, 0.24, 0.48, 0.72, 0.42, 0.66, 1.5, 23);
        addSculptedBoulder(b, 'StoneRiver', -0.82, 0.28, 0.35, 0.68, 0.46, 0.62, 2.8, 37);
        addSculptedBoulder(b, 'StoneRiver', 0.22, 0.20, -0.78, 0.62, 0.36, 0.54, 4.1, 47);
        addTubePath(b, 'BarkSnag', [[-1.1, 0.22, -0.45], [0.2, 0.32, -0.18], [1.45, 0.18, 0.12]], [0.16, 0.12, 0.07], 6);
    });

    // 22. RED-ROCK HOODOO (Stepped canyon spire)
    emit('redrock_hoodoo', ['RedRock'], [], (b) => {
        addPrism(b, 'RedRock', 0, -0.45, 0, 1.85, 1.15, 1.55, 7, 0, 0.12, 0.06);
        addPrism(b, 'RedRock', 0.12, 1.02, 0.06, 1.12, 0.88, 2.15, 7, 0.32, -0.08, 0.10);
        addPrism(b, 'RedRock', 0.04, 3.05, 0.16, 1.58, 1.28, 0.75, 7, 0.15);
        addPrism(b, 'RedRock', 0.04, 3.74, 0.16, 1.24, 0.86, 0.58, 7, 0.45);
        addSculptedBoulder(b, 'RedRock', 1.45, 0.50, 0.35, 1.15, 0.85, 0.95, 0.9, 61);
        addSculptedBoulder(b, 'RedRock', -1.25, 0.40, 0.75, 0.95, 0.65, 0.85, 2.1, 67);
    });

    // 23. STRATIFIED SANDSTONE SLAB OUTCROP (Angled mesa ledge)
    emit('sandstone_slab', ['SandstoneWarm', 'RedRock'], [], (b) => {
        addPrism(b, 'RedRock', 0, -0.4, 0, 2.6, 2.2, 1.15, 6, 0.2, 0.35, 0.15);
        addPrism(b, 'SandstoneWarm', 0.32, 0.68, 0.14, 2.1, 1.65, 0.85, 6, 0.5, 0.25, 0.10);
        addSculptedBoulder(b, 'SandstoneWarm', -1.75, 0.35, 0.80, 1.1, 0.65, 0.95, 1.2, 73);
    });

    // 24. BASALT ORGAN-PIPE COLUMNS
    emit('basalt_column', ['BasaltDark'], [], (b) => {
        const pipes = [
            { ox: 0.0,   oz: 0.0,   r: 0.82, h: 4.95, tx: 0.06,  tz: -0.04 },
            { ox: 1.18,  oz: 0.35,  r: 0.72, h: 3.65, tx: 0.18,  tz: 0.08 },
            { ox: -1.12, oz: 0.48,  r: 0.68, h: 3.15, tx: -0.16, tz: 0.10 },
            { ox: 0.25,  oz: -1.18, r: 0.74, h: 4.10, tx: 0.05,  tz: -0.16 },
            { ox: -0.82, oz: -0.96, r: 0.62, h: 2.35, tx: -0.12, tz: -0.14 },
            { ox: 0.88,  oz: 1.25,  r: 0.58, h: 1.95, tx: 0.14,  tz: 0.18 },
        ];
        for (let i = 0; i < pipes.length; i++) {
            const p = pipes[i];
            addPrism(b, 'BasaltDark', p.ox, -0.5, p.oz, p.r, p.r * 0.92, p.h, 6, i * 0.14, p.tx, p.tz);
        }
    });

    // Shared 512x512 detail heightfield pack
    bakeFoliageDetailPackPng(path.join(outDir, 'foliage_detail_pack.png'));
    return files;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    const outDir = path.join(projectRoot, 'assets', 'models', 'world', 'flora');
    const files = buildAllFloraModels(outDir);
    console.log(`Baked ${files.length} multi-layer flora & geology GLBs into ${outDir}`);
    const cacheDir = path.join(projectRoot, '.cache', 'glb-validate');
    await validateGlbsWithGate(gateEngineDir, cacheDir, files);
}
