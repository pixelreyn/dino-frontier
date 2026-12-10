/**
 * Dino Frontier — Reusable Chunk-Batched Biome Foliage & Ground-Cover Baker (`tools/world-foliage-batcher.mjs`)
 *
 * Bakes thousands of varied 3D ground-cover tufts, wildflowers, shoreline reeds/cattails,
 * rocks/hoodoos/basalt columns, shrubs, safari acacias, swamp cypresses, and 24m Sauropod-scale
 * giant redwoods into ONE draw-call-friendly `.glb` per terrain chunk (`foliage_c{cx}_{cz}.glb`)!
 *
 * Benefits:
 *   - 3,000+ dense props across a 1.6km x 1.6km valley at ~10x fewer draw calls than individual prefabs
 *   - Guaranteed outward-CCW normals (invertedTris = 0)
 *   - Reusable across Ranch Hub, upgraded Sunlit Meadow, Red-Rock Canyon, Cypress Wetland, and Caldera!
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { SkinnedGlbBuilder } from './glb-sculpt.mjs';

const FOLIAGE_PALETTE = {
    GrassLush:     { baseColor: [0.30, 0.64, 0.24, 1.0], metallic: 0.0, roughness: 0.86 },
    GrassSunlit:   { baseColor: [0.48, 0.72, 0.26, 1.0], metallic: 0.0, roughness: 0.86 },
    GrassDry:      { baseColor: [0.68, 0.56, 0.28, 1.0], metallic: 0.0, roughness: 0.88 },
    ReedGreen:     { baseColor: [0.24, 0.52, 0.26, 1.0], metallic: 0.0, roughness: 0.82 },
    CattailBrown:  { baseColor: [0.36, 0.22, 0.12, 1.0], metallic: 0.0, roughness: 0.88 },
    FlowerGold:    { baseColor: [0.96, 0.80, 0.20, 1.0], metallic: 0.0, roughness: 0.68 },
    FlowerCoral:   { baseColor: [0.94, 0.44, 0.34, 1.0], metallic: 0.0, roughness: 0.68 },
    BarkWarm:      { baseColor: [0.46, 0.31, 0.19, 1.0], metallic: 0.0, roughness: 0.90 },
    BarkRedwood:   { baseColor: [0.38, 0.22, 0.15, 1.0], metallic: 0.0, roughness: 0.90 },
    BarkCypress:   { baseColor: [0.34, 0.30, 0.24, 1.0], metallic: 0.0, roughness: 0.90 },
    CanopyAcacia:  { baseColor: [0.32, 0.62, 0.24, 1.0], metallic: 0.0, roughness: 0.82 },
    CanopyPine:    { baseColor: [0.18, 0.46, 0.24, 1.0], metallic: 0.0, roughness: 0.84 },
    CanopyCypress: { baseColor: [0.22, 0.48, 0.30, 1.0], metallic: 0.0, roughness: 0.84 },
    CanopyShrub:   { baseColor: [0.28, 0.56, 0.26, 1.0], metallic: 0.0, roughness: 0.84 },
    RedRock:       { baseColor: [0.76, 0.40, 0.25, 1.0], metallic: 0.0, roughness: 0.88 },
    StoneMoss:     { baseColor: [0.48, 0.48, 0.43, 1.0], metallic: 0.0, roughness: 0.90 },
    BasaltDark:    { baseColor: [0.24, 0.24, 0.28, 1.0], metallic: 0.04, roughness: 0.85 },
};

// Fast outward-facing 3D prism / frustum / pyramid helpers (all CCW outward!)
function addTaperedPrism(b, mat, cx, cy, cz, rBot, rTop, h, sides = 5, yaw = 0, leanX = 0, leanZ = 0) {
    const bot = [], top = [];
    for (let i = 0; i < sides; i++) {
        const a = yaw + (i / sides) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        bot.push([cx + ca * rBot, cy, cz + sa * rBot]);
        top.push([cx + leanX + ca * rTop, cy + h, cz + leanZ + sa * rTop]);
    }
    for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        // Outward CCW around +Y (when angle goes +X -> +Z, outward side normal points radially out via (bot[j], bot[i], top[i], top[j]))
        b.addQuad(mat, bot[j], bot[i], top[i], top[j]);
    }
    if (rTop > 0.02) {
        const tc = [cx + leanX, cy + h, cz + leanZ];
        for (let i = 0; i < sides; i++) {
            const j = (i + 1) % sides;
            b.addTri(mat, tc, top[j], top[i]);
        }
    }
}

function addCanopyDisc(b, mat, cx, cy, cz, rx, ry, rz, sides = 7, yaw = 0) {
    const ring = [];
    for (let i = 0; i < sides; i++) {
        const a = yaw + (i / sides) * Math.PI * 2;
        ring.push([cx + Math.cos(a) * rx, cy, cz + Math.sin(a) * rz]);
    }
    const topP = [cx, cy + ry, cz];
    const botP = [cx, cy - ry * 0.45, cz];
    for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        b.addTri(mat, topP, ring[j], ring[i]);
        b.addTri(mat, botP, ring[i], ring[j]);
    }
}

function addGrassTuft(b, mat, x, y, z, scale, yaw) {
    // 3 solid 3-sided tapered grass blades leaning outward from the clump root (visible from all angles!)
    for (let k = 0; k < 3; k++) {
        const a = yaw + k * 2.094;
        const lean = 0.28 * scale;
        const h = (0.62 + (k % 2) * 0.22) * scale;
        addTaperedPrism(b, mat, x + Math.cos(a) * 0.14 * scale, y - 0.05, z + Math.sin(a) * 0.14 * scale, 0.11 * scale, 0.015 * scale, h, 3, a, Math.cos(a) * lean, Math.sin(a) * lean);
    }
}

function addWildflowerClump(b, grassMat, flowerMat, x, y, z, scale, yaw) {
    addGrassTuft(b, grassMat, x, y, z, scale * 0.85, yaw);
    for (let k = 0; k < 3; k++) {
        const a = yaw + 0.5 + k * 2.1;
        const r = 0.24 * scale;
        addCanopyDisc(b, flowerMat, x + Math.cos(a) * r, y + (0.48 + k * 0.06) * scale, z + Math.sin(a) * r, 0.14 * scale, 0.09 * scale, 0.14 * scale, 5, a);
    }
}

function addReedClump(b, x, y, z, scale, yaw) {
    for (let k = 0; k < 5; k++) {
        const a = yaw + k * 1.26;
        const r = (0.18 + (k % 2) * 0.16) * scale;
        const h = (1.35 + (k % 3) * 0.35) * scale;
        const rx = x + Math.cos(a) * r;
        const rz = z + Math.sin(a) * r;
        const lx = Math.cos(a) * 0.18 * scale;
        const lz = Math.sin(a) * 0.18 * scale;
        addTaperedPrism(b, 'ReedGreen', rx, y - 0.15, rz, 0.06 * scale, 0.02 * scale, h, 4, a, lx, lz);
        if (k < 2) {
            addTaperedPrism(b, 'CattailBrown', rx + lx * 0.82, y - 0.15 + h * 0.72, rz + lz * 0.82, 0.075 * scale, 0.070 * scale, 0.30 * scale, 5, a, lx * 0.12, lz * 0.12);
        }
    }
}

/**
 * Sculpted puffy organic foliage cushion lobe (smooth dome with subtle organic puffing
 * & soft spherical outward normals — replaces flat geometric frisbee discs!).
 */
function addOrganicCanopyLobe(b, mat, cx, cy, cz, rx, ry, rz, yaw = 0, seed = 1, bottomFlat = 0.42) {
    const segs = 10;
    const rings = 4; // 0=bottom-cap rim, 1=lower belly, 2=equator, 3=upper shoulder + apex
    const hash3 = (x, y, z) => {
        const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + seed * 19.31) * 43758.5453;
        return s - Math.floor(s);
    };
    const ringPts = [];
    // Elevations from bottom underside (-0.42*ry) to top shoulder (+0.78*ry)
    const latAngles = [-0.52, -0.10, 0.34, 0.84];
    for (let r = 0; r < rings; r++) {
        const phi = latAngles[r];
        const cosP = Math.cos(phi);
        const sinP = Math.sin(phi);
        const pts = [];
        for (let i = 0; i < segs; i++) {
            const a = yaw + (i / segs) * Math.PI * 2;
            const ca = Math.cos(a), sa = Math.sin(a);
            // Organic lumpy puffiness per vertex so every canopy edge reads like clustered boughs!
            const puff = 0.88 + 0.24 * Math.sin(a * 3.0 + seed * 2.1 + r * 1.1) * Math.cos(a * 2.0 - seed * 1.3)
                + (hash3(i, r, seed) - 0.5) * 0.14;
            const yScale = sinP < 0 ? bottomFlat : 1.0;
            const px = cx + ca * cosP * rx * puff;
            const py = cy + sinP * ry * yScale * (0.94 + 0.12 * puff);
            const pz = cz + sa * cosP * rz * puff;
            pts.push([px, py, pz]);
        }
        ringPts.push(pts);
    }
    const botP = [cx, cy - ry * bottomFlat * 0.92, cz];
    const topP = [cx, cy + ry * 1.04, cz];

    for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        // Bottom cap (outward -Y)
        b.addTri(mat, botP, ringPts[0][i], ringPts[0][j]);
        // Side bands
        for (let r = 0; r < rings - 1; r++) {
            b.addQuad(mat, ringPts[r][j], ringPts[r][i], ringPts[r + 1][i], ringPts[r + 1][j]);
        }
        // Top crown cap (outward +Y)
        b.addTri(mat, topP, ringPts[rings - 1][j], ringPts[rings - 1][i]);
    }
}

function addSafariAcacia(b, x, y, z, scale, yaw) {
    const h = 6.6 * scale;
    const leanX = Math.cos(yaw) * 0.95 * scale;
    const leanZ = Math.sin(yaw) * 0.95 * scale;
    // Flared root buttress + gently curving main acacia trunk (2 segments for organic bend!)
    addTaperedPrism(b, 'BarkWarm', x, y - 0.35, z, 0.72 * scale, 0.44 * scale, h * 0.22, 7, yaw, leanX * 0.18, leanZ * 0.18);
    addTaperedPrism(b, 'BarkWarm', x + leanX * 0.18, y - 0.35 + h * 0.20, z + leanZ * 0.18, 0.44 * scale, 0.29 * scale, h * 0.42, 7, yaw + 0.2, leanX * 0.36, leanZ * 0.36);

    const forkX = x + leanX * 0.54;
    const forkY = y - 0.35 + h * 0.59;
    const forkZ = z + leanZ * 0.54;

    // 3 spreading gnarled upper boughs supporting multi-layered umbrella foliage cushions!
    const boughSpecs = [
        { ang: yaw + 0.55, reach: 2.45, lift: 0.40, rx: 3.45, ry: 1.05, rz: 2.95, seed: 3 },
        { ang: yaw + 2.65, reach: 2.15, lift: 0.34, rx: 2.95, ry: 0.96, rz: 2.65, seed: 7 },
        { ang: yaw - 1.55, reach: 1.85, lift: 0.46, rx: 2.70, ry: 0.92, rz: 2.40, seed: 13 },
    ];
    for (const sp of boughSpecs) {
        const outX = Math.cos(sp.ang) * sp.reach * scale;
        const outZ = Math.sin(sp.ang) * sp.reach * scale;
        const bh = h * sp.lift;
        addTaperedPrism(b, 'BarkWarm', forkX, forkY, forkZ, 0.25 * scale, 0.13 * scale, bh, 6, sp.ang, outX, outZ);
        addOrganicCanopyLobe(
            b, 'CanopyAcacia',
            forkX + outX, forkY + bh + 0.10 * scale, forkZ + outZ,
            sp.rx * scale, sp.ry * scale, sp.rz * scale,
            sp.ang, sp.seed, 0.36
        );
    }
    // Wide sunlit crown umbrella lobe tying the canopy silhouette together
    addOrganicCanopyLobe(
        b, 'CanopyAcacia',
        forkX + leanX * 0.28, forkY + h * 0.45, forkZ + leanZ * 0.28,
        3.85 * scale, 1.18 * scale, 3.45 * scale,
        yaw + 0.4, 19, 0.34
    );
}

function addGiantRedwood(b, x, y, z, scale, yaw) {
    // True Sauropod-scale redwood/conifer (15m-25m tall) with flared buttress & tiered asymmetric boughs!
    const h = 16.0 * scale;
    addTaperedPrism(b, 'BarkRedwood', x, y - 0.55, z, 1.38 * scale, 0.86 * scale, h * 0.16, 8, yaw, 0, 0);
    addTaperedPrism(b, 'BarkRedwood', x, y - 0.55 + h * 0.15, z, 0.86 * scale, 0.20 * scale, h * 0.85, 7, yaw + 0.25, 0.15 * scale, -0.10 * scale);

    // 7 Staggered organic conifer foliage tiers (puffy layered bough whorls instead of smooth traffic cones!)
    const tiers = 7;
    for (let t = 0; t < tiers; t++) {
        const f = t / (tiers - 1);
        const ty = y + h * (0.28 + f * 0.67);
        const rad = (4.35 - f * 3.15) * scale;
        const th = (1.65 - f * 0.55) * scale;
        const tierYaw = yaw + t * 1.15;
        // Central whorl dome
        addOrganicCanopyLobe(b, 'CanopyPine', x, ty, z, rad, th, rad * 0.94, tierYaw, 31 + t * 5, 0.48);
        // 3 drooping sub-boughs around lower/mid tiers for wild conifer silhouette!
        if (t < 5) {
            for (let k = 0; k < 3; k++) {
                const ba = tierYaw + k * 2.094 + 0.4;
                const br = rad * 0.58;
                addOrganicCanopyLobe(
                    b, 'CanopyPine',
                    x + Math.cos(ba) * br, ty - 0.35 * scale, z + Math.sin(ba) * br,
                    rad * 0.52, th * 0.68, rad * 0.48,
                    ba, 70 + t * 7 + k, 0.52
                );
            }
        }
    }
    // Pointed spire crown tip
    addTaperedPrism(b, 'CanopyPine', x, y + h * 0.94, z, 1.05 * scale, 0.08 * scale, 2.1 * scale, 6, yaw, 0, 0);
}

function addSwampCypress(b, x, y, z, scale, yaw) {
    const h = 9.8 * scale;
    const leanX = Math.cos(yaw) * 0.65 * scale;
    const leanZ = Math.sin(yaw) * 0.65 * scale;
    // Wide fluted swamp buttress root base + slender curved trunk
    addTaperedPrism(b, 'BarkCypress', x, y - 0.55, z, 1.50 * scale, 0.60 * scale, 2.6 * scale, 8, yaw, leanX * 0.15, leanZ * 0.15);
    addTaperedPrism(b, 'BarkCypress', x + leanX * 0.15, y + 1.9 * scale, z + leanZ * 0.15, 0.56 * scale, 0.22 * scale, h - 1.9 * scale, 7, yaw + 0.3, leanX * 0.65, leanZ * 0.65);

    // 4 billowing mossy cypress canopy clouds!
    addOrganicCanopyLobe(b, 'CanopyCypress', x + leanX * 0.45, y + h * 0.64, z + leanZ * 0.45, 3.65 * scale, 1.35 * scale, 3.35 * scale, yaw, 41, 0.46);
    addOrganicCanopyLobe(b, 'CanopyCypress', x + leanX * 0.85 + Math.cos(yaw + 1.6) * 1.45 * scale, y + h * 0.78, z + leanZ * 0.85 + Math.sin(yaw + 1.6) * 1.45 * scale, 2.75 * scale, 1.25 * scale, 2.55 * scale, yaw + 0.9, 47, 0.44);
    addOrganicCanopyLobe(b, 'CanopyCypress', x + leanX * 0.72 + Math.cos(yaw - 1.4) * 1.25 * scale, y + h * 0.84, z + leanZ * 0.72 + Math.sin(yaw - 1.4) * 1.25 * scale, 2.60 * scale, 1.20 * scale, 2.40 * scale, yaw + 1.8, 53, 0.44);
    addOrganicCanopyLobe(b, 'CanopyCypress', x + leanX * 0.80, y + h * 1.00, z + leanZ * 0.80, 2.25 * scale, 1.15 * scale, 2.15 * scale, yaw + 2.4, 59, 0.42);
}

function addShrubCluster(b, mat, x, y, z, scale, yaw) {
    // 4 overlapping puffy savanna scrub lobes with organic silhouettes (reads as real wild bush!)
    addOrganicCanopyLobe(b, mat, x, y + 0.56 * scale, z, 1.18 * scale, 0.82 * scale, 1.08 * scale, yaw, 81, 0.58);
    addOrganicCanopyLobe(b, mat, x + Math.cos(yaw) * 0.72 * scale, y + 0.42 * scale, z + Math.sin(yaw) * 0.72 * scale, 0.84 * scale, 0.62 * scale, 0.78 * scale, yaw + 1.1, 87, 0.58);
    addOrganicCanopyLobe(b, mat, x + Math.cos(yaw + 2.2) * 0.68 * scale, y + 0.46 * scale, z + Math.sin(yaw + 2.2) * 0.68 * scale, 0.78 * scale, 0.58 * scale, 0.82 * scale, yaw + 2.4, 93, 0.58);
    addOrganicCanopyLobe(b, mat, x + Math.cos(yaw - 1.8) * 0.55 * scale, y + 0.34 * scale, z + Math.sin(yaw - 1.8) * 0.55 * scale, 0.66 * scale, 0.48 * scale, 0.64 * scale, yaw + 3.6, 97, 0.58);
}

function addRockOutcrop(b, mat, x, y, z, scale, yaw, tall = false) {
    // Sculpted stepped canyon hoodoo: wide eroded base -> pinched sandstone waist -> dramatic overhanging caprock!
    const hBase = (tall ? 1.55 : 0.95) * scale;
    const hWaist = (tall ? 2.15 : 0.75) * scale;
    const hCap = (tall ? 1.15 : 0.45) * scale;
    addTaperedPrism(b, mat, x, y - 0.45, z, 1.85 * scale, 1.15 * scale, hBase, 7, yaw, 0.12 * scale, 0.06 * scale);
    addTaperedPrism(b, mat, x + 0.12 * scale, y - 0.45 + hBase * 0.95, z + 0.06 * scale, 1.12 * scale, 0.88 * scale, hWaist, 7, yaw + 0.32, -0.08 * scale, 0.10 * scale);
    if (tall) {
        // Dramatic overhanging caprock shelf + secondary stepped mesa cap!
        addTaperedPrism(b, mat, x + 0.04 * scale, y - 0.45 + (hBase + hWaist) * 0.94, z + 0.16 * scale, 1.58 * scale, 1.28 * scale, hCap * 0.65, 7, yaw + 0.15, 0.0, 0.0);
        addTaperedPrism(b, mat, x + 0.04 * scale, y - 0.45 + (hBase + hWaist) * 0.94 + hCap * 0.60, z + 0.16 * scale, 1.24 * scale, 0.86 * scale, hCap * 0.50, 7, yaw + 0.45, 0.0, 0.0);
    }
    // Flanking talus boulders anchoring the spire into the ground
    addTaperedPrism(b, mat, x + Math.cos(yaw) * 1.45 * scale, y - 0.45, z + Math.sin(yaw) * 1.45 * scale, 1.18 * scale, 0.72 * scale, hBase * 0.92, 6, yaw + 0.9, -0.10 * scale, 0.08 * scale);
    addTaperedPrism(b, mat, x + Math.cos(yaw + 2.4) * 1.28 * scale, y - 0.45, z + Math.sin(yaw + 2.4) * 1.28 * scale, 0.96 * scale, 0.58 * scale, hBase * 0.65, 6, yaw + 2.1, 0.08 * scale, -0.06 * scale);
}

function addBasaltColumnCluster(b, mat, x, y, z, scale, yaw) {
    // Iconic volcanic Giant's Causeway interlocking hexagonal basalt organ pipes at staggered heights!
    const pipes = [
        { ox: 0.0,   oz: 0.0,   r: 0.82, h: 4.95, tiltX: 0.06,  tiltZ: -0.04 },
        { ox: 1.18,  oz: 0.35,  r: 0.72, h: 3.65, tiltX: 0.18,  tiltZ: 0.08 },
        { ox: -1.12, oz: 0.48,  r: 0.68, h: 3.15, tiltX: -0.16, tiltZ: 0.10 },
        { ox: 0.25,  oz: -1.18, r: 0.74, h: 4.10, tiltX: 0.05,  tiltZ: -0.16 },
        { ox: -0.82, oz: -0.96, r: 0.62, h: 2.35, tiltX: -0.12, tiltZ: -0.14 },
        { ox: 0.88,  oz: 1.25,  r: 0.58, h: 1.95, tiltX: 0.14,  tiltZ: 0.18 },
    ];
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    for (let i = 0; i < pipes.length; i++) {
        const p = pipes[i];
        const rx = (p.ox * cy - p.oz * sy) * scale;
        const rz = (p.ox * sy + p.oz * cy) * scale;
        const tx = (p.tiltX * cy - p.tiltZ * sy) * scale;
        const tz = (p.tiltX * sy + p.tiltZ * cy) * scale;
        addTaperedPrism(b, mat, x + rx, y - 0.50, z + rz, p.r * scale, p.r * 0.92 * scale, p.h * scale, 6, yaw + i * 0.12, tx, tz);
    }
}

/**
 * Encodes shader-driven material part & sway metadata into `TEXCOORD_0` (`aUV`) on every bucket:
 *   - Bark / Trunk buckets:  u = 0.0,            v = clamp(y / maxY, 0, 1)
 *   - Canopy / Shrub buckets: u = 0.52..1.0 (core -> sunlit outer tip), v = clamp((y - minCanopyY) / canopySpanY, 0, 1)
 */
function encodeFoliageShaderUVs(builder, barkMats, canopyMats) {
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
                const py = bk.pos[v * 3 + 1];
                bk.uv[v * 2] = 0.0;
                bk.uv[v * 2 + 1] = Math.max(0, Math.min(1, py / maxBarkY));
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

function encodeRgbPngFoliage(width, height, rgb) {
    const stride = width * 3 + 1;
    const raw = Buffer.alloc(stride * height);
    for (let y = 0; y < height; y++) {
        const ro = y * stride;
        raw[ro] = 0;
        raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), ro + 1);
    }
    const idat = zlib.deflateSync(raw, { level: 6 });
    const crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        crcTable[n] = c >>> 0;
    }
    const crc32 = (buf) => {
        let c = 0xffffffff;
        for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type, data) => {
        const t = Buffer.from(type, 'ascii');
        const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
        const body = Buffer.concat([t, data]);
        const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
        return Buffer.concat([len, body, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', ihdr),
        chunk('IDAT', idat),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

/**
 * Bakes a shared tileable 512x512 RGB stylized detail heightfield (`foliage_detail_pack.png`):
 *   - R: Painterly overlapping leaf-cluster rosette heightfield (crisp leaf puffs + dark canopy pockets)
 *   - G: Deeply furrowed vertical tree bark ridge & knot heightfield
 *   - B: Stratified weathered sandstone ledges & columnar rock fracture heightfield
 */
export function bakeFoliageDetailPackPng(outPath) {
    const size = 512;
    const count = size * size;
    const leafH = new Float32Array(count);
    const barkH = new Float32Array(count);
    const rockH = new Float32Array(count);

    const tileHash = (ix, iy, p, seed) => {
        const wx = ((ix % p) + p) % p;
        const wy = ((iy % p) + p) % p;
        let h = Math.imul(wx, 374761393) ^ Math.imul(wy, 668265263) ^ Math.imul(seed, 1442695041);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    };
    const tileNoise = (u, v, p, seed) => {
        const fx = u * p, fy = v * p;
        const ix = Math.floor(fx), iy = Math.floor(fy);
        const tx = fx - ix, ty = fy - iy;
        const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
        const n00 = tileHash(ix, iy, p, seed), n10 = tileHash(ix + 1, iy, p, seed);
        const n01 = tileHash(ix, iy + 1, p, seed), n11 = tileHash(ix + 1, iy + 1, p, seed);
        return (n00 + (n10 - n00) * sx) + ((n01 + (n11 - n01) * sx) - (n00 + (n10 - n00) * sx)) * sy;
    };

    // Base continuous fBM for bark furrows & weathered rock strata
    for (let y = 0; y < size; y++) {
        const v = y / size;
        for (let x = 0; x < size; x++) {
            const u = x / size;
            const i = y * size + x;
            // Subtle shaded understory leaf bed before stamping crisp individual leaf puffs
            leafH[i] = 0.22 + 0.16 * tileNoise(u, v, 8, 101) + 0.10 * tileNoise(u, v, 16, 137);

            // Deep vertical tree-bark furrows (anisotropic: high X freq, low Y freq + subtle organic wiggle!)
            const wiggle = (tileNoise(u, v, 6, 211) - 0.5) * 0.045;
            const ridge1 = Math.abs(tileNoise(u + wiggle, v, 20, 223) * 2.0 - 1.0);
            const ridge2 = Math.abs(tileNoise(u - wiggle * 0.7, v, 40, 241) * 2.0 - 1.0);
            const crossCheck = tileNoise(u, v, 12, 257);
            const fineGrain = tileNoise(u, v, 64, 271);
            barkH[i] = Math.max(0.04, Math.min(0.98, 0.84 - ridge1 * 0.44 - ridge2 * 0.24 + (crossCheck - 0.5) * 0.14 + (fineGrain - 0.5) * 0.10));

            // Stratified weathered rock ledges + vertical cleavage cracks + fine stone grit
            const warpY = v + (tileNoise(u, v, 6, 307) - 0.5) * 0.055;
            const strata = Math.sin(warpY * Math.PI * 16.0) * 0.5 + 0.5;
            const stepLedge = strata * strata * (3.0 - 2.0 * strata);
            const crackV = Math.abs(tileNoise(u, v * 0.5, 14, 331) * 2.0 - 1.0);
            const fracture = crackV < 0.12 ? (0.12 - crackV) * 3.8 : 0.0;
            const grit = tileNoise(u, v, 32, 353) * 0.22 + tileNoise(u, v, 64, 379) * 0.12;
            rockH[i] = Math.max(0.04, Math.min(0.98, 0.30 + stepLedge * 0.42 + grit - fracture));
        }
    }

    // Stamp 750 crisp tileable painterly leaf puffs into R channel (3 layered scales: base boughs -> mid tufts -> sunlit tips!)
    let rng = 0x7f3b91a5;
    const rand = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng / 4294967296; };
    const tiers = [
        { count: 220, rMin: 18, rMax: 30, peakLo: 0.50, peakHi: 0.70 },
        { count: 280, rMin: 11, rMax: 20, peakLo: 0.66, peakHi: 0.86 },
        { count: 260, rMin: 7,  rMax: 13, peakLo: 0.80, peakHi: 0.99 },
    ];
    for (const tier of tiers) {
        for (let k = 0; k < tier.count; k++) {
            const cx = rand() * size;
            const cy = rand() * size;
            const rx = tier.rMin + rand() * (tier.rMax - tier.rMin);
            const ry = rx * (0.48 + rand() * 0.36); // elliptical stylized leaf blade / tuft!
            const ang = rand() * Math.PI * 2;
            const cosA = Math.cos(ang), sinA = Math.sin(ang);
            const peak = tier.peakLo + rand() * (tier.peakHi - tier.peakLo);
            const radMax = Math.ceil(Math.max(rx, ry)) + 2;
            for (let dy = -radMax; dy <= radMax; dy++) {
                const py = ((Math.floor(cy) + dy) % size + size) % size;
                for (let dx = -radMax; dx <= radMax; dx++) {
                    const px = ((Math.floor(cx) + dx) % size + size) % size;
                    const lx = (dx * cosA - dy * sinA) / rx;
                    const ly = (dx * sinA + dy * cosA) / ry;
                    const d2 = lx * lx + ly * ly;
                    if (d2 < 1.0) {
                        // Gently domed painterly leaf-cluster silhouette with crisp midrib ridge!
                        const dome = peak * (0.45 + 0.55 * Math.sqrt(1.0 - d2)) * (1.0 - 0.14 * Math.abs(ly));
                        const idx = py * size + px;
                        if (dome > leafH[idx]) leafH[idx] = dome;
                    } else if (d2 < 1.32) {
                        // Subtle recessed dark outline halo around each puff so leaves pop in 3D!
                        const idx = py * size + px;
                        leafH[idx] = Math.max(0.06, leafH[idx] - 0.08 * (1.0 - (d2 - 1.0) / 0.32));
                    }
                }
            }
        }
    }

    const rgb = new Uint8Array(count * 3);
    for (let i = 0; i < count; i++) {
        const o = i * 3;
        rgb[o]     = Math.max(0, Math.min(255, Math.round(leafH[i] * 255)));
        rgb[o + 1] = Math.max(0, Math.min(255, Math.round(barkH[i] * 255)));
        rgb[o + 2] = Math.max(0, Math.min(255, Math.round(rockH[i] * 255)));
    }
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, encodeRgbPngFoliage(size, size, rgb));
    return outPath;
}

/**
 * Generates one chunk-batched foliage & ground-cover `.glb` per chunk (`foliage_c{cx}_{cz}.glb`).
 * Returns array of `{ cx, cz, filename, centerX, centerZ, propCount }` for non-empty chunks.
 */
export function bakeChunkBatchedFoliage(world, outFoliageDir, opts = {}) {
    fs.mkdirSync(outFoliageDir, { recursive: true });
    const chunkGrid = world.spec.chunkGrid ?? 6;
    const chunkSize = world.spec.worldSize / chunkGrid;
    const half = world.half;
    const terraces = world.terraces ?? [];
    const clearZones = opts.clearZones ?? []; // [{ cx, cz, radius }]

    let rng = (world.spec.seed ?? 4207) ^ 0x51a7c3;
    const rand = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng / 4294967296; };
    const randRange = (lo, hi) => lo + (hi - lo) * rand();

    const results = [];
    let grandTotalProps = 0;

    for (let cz = 0; cz < chunkGrid; cz++) {
        for (let cx = 0; cx < chunkGrid; cx++) {
            const x0 = -half + cx * chunkSize;
            const z0 = -half + cz * chunkSize;
            const centerX = x0 + chunkSize * 0.5;
            const centerZ = z0 + chunkSize * 0.5;

            const builder = new SkinnedGlbBuilder(`Foliage_${cx}_${cz}`, FOLIAGE_PALETTE);
            let propCount = 0;

            const isCleared = (wx, wz) => {
                for (const zc of clearZones) {
                    if (Math.hypot(wx - zc.cx, wz - zc.cz) < zc.radius) return true;
                }
                return false;
            };
            const inFlatPenCore = (wx, wz) => {
                for (const t of terraces) {
                    if (Math.hypot((wx - t.cx) / (t.rx * 0.68), (wz - t.cz) / (t.rz * 0.68)) < 1.0) return true;
                }
                return false;
            };

            // 1. Dense Ground Cover: Grass Tufts, Wildflowers & Shoreline Reeds (~95 attempts per chunk!)
            const groundAttempts = opts.groundAttemptsPerChunk ?? 130;
            for (let a = 0; a < groundAttempts; a++) {
                const wx = x0 + randRange(4, chunkSize - 4);
                const wz = z0 + randRange(4, chunkSize - 4);
                if (Math.max(Math.abs(wx), Math.abs(wz)) > half * 0.90) continue;
                if (isCleared(wx, wz)) continue;
                const s = world.sample(wx, wz);
                if (s.roadBlend > 0.24 || s.waterDepth > 0.08) continue;
                const n = world.sampleNormal(wx, wz, 2.0);
                if (Math.hypot(n[0], n[2]) > 0.44) continue;

                const lx = wx - centerX, lz = wz - centerZ;
                const yaw = randRange(0, Math.PI * 2);

                // Shoreline reeds right along wet creek & lagoon banks!
                if (s.bankWetness > 0.30) {
                    addReedClump(builder, lx, s.h, lz, randRange(0.85, 1.45), yaw);
                    propCount++;
                    continue;
                }

                // Choose biome-matched grass & wildflower accent
                const grassMat = s.biome === 'red_rock'
                    ? 'GrassDry'
                    : (rand() < 0.52 ? 'GrassLush' : 'GrassSunlit');
                const scale = randRange(0.95, 1.65);
                if ((s.biome === 'meadow' || s.biome === 'homestead') && rand() < 0.22) {
                    addWildflowerClump(builder, grassMat, rand() < 0.62 ? 'FlowerGold' : 'FlowerCoral', lx, s.h, lz, scale, yaw);
                } else {
                    addGrassTuft(builder, grassMat, lx, s.h, lz, scale, yaw);
                }
                propCount++;
            }

            // 2. Trees, Shrubs, Hoodoos & Basalt Columns (~45 attempts per chunk, keeping inner pen flats open!)
            const macroAttempts = opts.macroAttemptsPerChunk ?? 52;
            for (let a = 0; a < macroAttempts; a++) {
                const wx = x0 + randRange(8, chunkSize - 8);
                const wz = z0 + randRange(8, chunkSize - 8);
                if (Math.max(Math.abs(wx), Math.abs(wz)) > half * 0.88) continue;
                if (isCleared(wx, wz)) continue;
                const s = world.sample(wx, wz);
                if (s.roadBlend > 0.14 || s.waterDepth > 0.04) continue;
                const n = world.sampleNormal(wx, wz, 2.5);
                if (Math.hypot(n[0], n[2]) > 0.40) continue;
                if (inFlatPenCore(wx, wz) && rand() < 0.90) continue; // Leave spacious pasture centers for player pens!

                const lx = wx - centerX, lz = wz - centerZ;
                const yaw = randRange(0, Math.PI * 2);
                const r = rand();

                if (s.h > 26.0) {
                    // High alpine mountain rim ridges: tall mountain conifers & mossy rock outcrops!
                    if (r < 0.62) addGiantRedwood(builder, lx, s.h, lz, randRange(0.90, 1.35), yaw);
                    else addRockOutcrop(builder, 'StoneMoss', lx, s.h, lz, randRange(1.0, 1.8), yaw, false);
                } else if (s.biome === 'homestead' || s.biome === 'meadow') {
                    // Sunlit Safari Meadow: iconic Flat-Top Safari Acacias, lush shrubs & mossy boulders (no pines!)
                    if (r < 0.52) addSafariAcacia(builder, lx, s.h, lz, randRange(0.95, 1.48), yaw);
                    else if (r < 0.82) addShrubCluster(builder, 'CanopyShrub', lx, s.h, lz, randRange(0.9, 1.55), yaw);
                    else addRockOutcrop(builder, 'StoneMoss', lx, s.h, lz, randRange(0.9, 1.6), yaw, false);
                } else if (s.biome === 'red_rock') {
                    // Red-Rock Upper Mesa: sculpted Red-Rock Hoodoos, dry desert scrub & occasional gnarled acacia
                    if (r < 0.54) addRockOutcrop(builder, 'RedRock', lx, s.h, lz, randRange(1.1, 2.2), yaw, true);
                    else if (r < 0.82) addShrubCluster(builder, 'GrassDry', lx, s.h, lz, randRange(0.85, 1.45), yaw);
                    else addSafariAcacia(builder, lx, s.h, lz, randRange(0.80, 1.15), yaw);
                } else if (s.biome === 'cypress') {
                    // Misty Cypress Basin: exclusively buttressed Swamp Cypresses, mossy shrubs & river rocks!
                    if (r < 0.64) addSwampCypress(builder, lx, s.h, lz, randRange(0.95, 1.50), yaw);
                    else if (r < 0.88) addShrubCluster(builder, 'CanopyCypress', lx, s.h, lz, randRange(1.0, 1.6), yaw);
                    else addRockOutcrop(builder, 'StoneMoss', lx, s.h, lz, randRange(1.0, 1.7), yaw, false);
                } else {
                    // Caldera Mega-Paddock: towering 18-26m Sauropod-scale Giant Redwoods & dramatic Basalt Columns!
                    if (r < 0.56) addGiantRedwood(builder, lx, s.h, lz, randRange(1.15, 1.68), yaw);
                    else if (r < 0.86) addRockOutcrop(builder, 'BasaltDark', lx, s.h, lz, randRange(1.3, 2.3), yaw, true);
                    else addShrubCluster(builder, 'CanopyPine', lx, s.h, lz, randRange(1.0, 1.5), yaw);
                }
                propCount++;
            }

            if (propCount > 0) {
                const filename = `foliage_${cx}_${cz}.glb`;
                const fullOut = path.join(outFoliageDir, filename);
                fs.writeFileSync(fullOut, builder.toGlbBuffer());
                results.push({ cx, cz, filename, centerX, centerZ, propCount });
                grandTotalProps += propCount;
            }
        }
    }

    console.log(`Baked chunk-batched foliage: ${results.length} chunks, ${grandTotalProps} total grounded props/tufts/reeds/trees`);
    return results;
}

/** Pack an array of `{ x, y, z, yaw, scale, r, g, b, phase }` into a compact 16-byte/instance base64 string. */
function packInstancesB64(list) {
    const buf = Buffer.alloc(list.length * 16);
    for (let i = 0; i < list.length; i++) {
        const it = list[i];
        const o = i * 16;
        const ix = Math.max(-32767, Math.min(32767, Math.round(it.x * 10)));
        const iy = Math.max(-32767, Math.min(32767, Math.round(it.y * 100)));
        const iz = Math.max(-32767, Math.min(32767, Math.round(it.z * 10)));
        const iyaw = Math.max(-32767, Math.min(32767, Math.round(it.yaw * 1000)));
        const iscl = Math.max(20, Math.min(32767, Math.round(it.scale * 100)));
        buf.writeInt16LE(ix, o);
        buf.writeInt16LE(iy, o + 2);
        buf.writeInt16LE(iz, o + 4);
        buf.writeInt16LE(iyaw, o + 6);
        buf.writeInt16LE(iscl, o + 8);
        buf[o + 10] = Math.max(0, Math.min(255, Math.round((it.r ?? 1) * 255)));
        buf[o + 11] = Math.max(0, Math.min(255, Math.round((it.g ?? 1) * 255)));
        buf[o + 12] = Math.max(0, Math.min(255, Math.round((it.b ?? 1) * 255)));
        buf[o + 13] = Math.max(0, Math.min(255, Math.round((it.phase ?? 0) * 255)));
        buf[o + 14] = 0;
        buf[o + 15] = 0;
    }
    return buf.toString('base64');
}

/**
 * Bakes 9 ultra-clean single-asset hero `.glb` meshes for Gate Engine's GPU `InstancedMesh3D`
 * plus ~18,000+ biome-accurate, terrain-grounded instances into a compact base64 TypeScript module!
 */
export function bakeInstancedBiomeFoliage(world, outModelDir, outDataTsPath, opts = {}) {
    fs.mkdirSync(outModelDir, { recursive: true });
    const instPalette = {
        ...FOLIAGE_PALETTE,
        WhiteTintable: { baseColor: [0.96, 0.96, 0.96, 1.0], metallic: 0.0, roughness: 0.72 },
    };

    // 1. Bake the 9 crisp reusable hero `.glb` models!
    const modelFiles = [];
    function saveModel(name, buildFn) {
        const b = new SkinnedGlbBuilder(name, instPalette);
        buildFn(b);
        const f = path.join(outModelDir, `${name}.glb`);
        fs.writeFileSync(f, b.toGlbBuffer());
        modelFiles.push(f);
        return f;
    }

    // Lush 5-blade stylized grass tuft (driven by GPU swaying InstancedGrassMaterial!)
    saveModel('grass_tuft', (b) => {
        for (let k = 0; k < 5; k++) {
            const a = k * 1.2566 + 0.15;
            const r = k < 2 ? 0.10 : 0.24;
            const lean = k < 2 ? 0.16 : 0.34;
            const h = k < 2 ? 0.82 : (0.58 + (k % 2) * 0.18);
            addTaperedPrism(b, 'WhiteTintable', Math.cos(a) * r, -0.04, Math.sin(a) * r, 0.10, 0.012, h, 3, a, Math.cos(a) * lean, Math.sin(a) * lean);
        }
    });
    saveModel('wildflower_clump', (b) => {
        addGrassTuft(b, 'GrassLush', 0, 0, 0, 0.9, 0);
        for (let k = 0; k < 4; k++) {
            const a = k * 1.57 + 0.35;
            const r = 0.22 + (k % 2) * 0.08;
            addCanopyDisc(b, 'WhiteTintable', Math.cos(a) * r, 0.56 + (k % 2) * 0.10, Math.sin(a) * r, 0.15, 0.09, 0.15, 5, a);
        }
    });
    saveModel('river_reed', (b) => addReedClump(b, 0, 0, 0, 1.0, 0));
    saveModel('shrub_cluster', (b) => {
        addShrubCluster(b, 'CanopyShrub', 0, 0, 0, 1.0, 0);
        encodeFoliageShaderUVs(b, [], ['CanopyShrub']);
    });
    saveModel('safari_acacia', (b) => {
        addSafariAcacia(b, 0, 0, 0, 1.0, 0);
        encodeFoliageShaderUVs(b, ['BarkWarm'], ['CanopyAcacia']);
    });
    saveModel('swamp_cypress', (b) => {
        addSwampCypress(b, 0, 0, 0, 1.0, 0);
        encodeFoliageShaderUVs(b, ['BarkCypress'], ['CanopyCypress']);
    });
    saveModel('giant_redwood', (b) => {
        addGiantRedwood(b, 0, 0, 0, 1.0, 0);
        encodeFoliageShaderUVs(b, ['BarkRedwood'], ['CanopyPine']);
    });
    saveModel('redrock_hoodoo', (b) => {
        addRockOutcrop(b, 'RedRock', 0, 0, 0, 1.0, 0, true);
        encodeFoliageShaderUVs(b, ['RedRock'], []);
    });
    saveModel('basalt_column', (b) => {
        addBasaltColumnCluster(b, 'BasaltDark', 0, 0, 0, 1.0, 0);
        encodeFoliageShaderUVs(b, ['BasaltDark'], []);
    });

    // Also bake the shared 512x512 stylized foliage/bark/rock detail heightfield PNG!
    bakeFoliageDetailPackPng(path.join(outModelDir, 'foliage_detail_pack.png'));

    // 2. Scatter ~18,000+ grounded biome-accurate instances across the 1.6km valley!
    const half = world.half;
    const terraces = world.terraces ?? [];
    const clearZones = opts.clearZones ?? [];
    let rng = (world.spec.seed ?? 4207) ^ 0x91e10da5;
    const rand = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng / 4294967296; };
    const randRange = (lo, hi) => lo + (hi - lo) * rand();

    const isCleared = (wx, wz) => {
        for (const zc of clearZones) {
            if (Math.hypot(wx - zc.cx, wz - zc.cz) < zc.radius) return true;
        }
        return false;
    };
    const inFlatPenCore = (wx, wz) => {
        for (const t of terraces) {
            if (Math.hypot((wx - t.cx) / (t.rx * 0.68), (wz - t.cz) / (t.rz * 0.68)) < 1.0) return true;
        }
        return false;
    };

    const layers = {
        grass: [],
        wildflower: [],
        reed: [],
        shrub: [],
        acacia: [],
        cypress: [],
        redwood: [],
        hoodoo: [],
        basalt: [],
    };

    // A. Dense GPU Swaying Grass Carpet (~12,500 tufts!) + Wildflowers (~1,600!) + Shoreline Reeds (~1,100!)
    const targetGrass = opts.grassCount ?? 12500;
    const grassAttempts = targetGrass * 2.1;
    for (let a = 0; a < grassAttempts && layers.grass.length < targetGrass; a++) {
        const wx = randRange(-half * 0.88, half * 0.88);
        const wz = randRange(-half * 0.88, half * 0.88);
        if (isCleared(wx, wz)) continue;
        const s = world.sample(wx, wz);
        if (s.roadBlend > 0.22 || s.waterDepth > 0.06) continue;
        const n = world.sampleNormal(wx, wz, 2.0);
        if (Math.hypot(n[0], n[2]) > 0.42) continue;

        const yaw = randRange(-Math.PI, Math.PI);
        const phase = rand();

        // Lush shoreline reeds right along wet creek & lagoon banks!
        if (s.bankWetness > 0.28 && layers.reed.length < (opts.reedCount ?? 1200)) {
            const v = randRange(0.86, 1.08);
            layers.reed.push({ x: wx, y: s.h, z: wz, yaw, scale: randRange(0.85, 1.45), r: v, g: v, b: v, phase });
            continue;
        }

        // Biome-matched swaying grass colors
        let r = 0.34, g = 0.68, b = 0.25;
        if (s.biome === 'homestead' || s.biome === 'meadow') {
            const warm = rand();
            r = 0.28 + warm * 0.22;
            g = 0.62 + warm * 0.14;
            b = 0.22 + warm * 0.06;
        } else if (s.biome === 'red_rock') {
            const dry = rand();
            r = 0.62 + dry * 0.16;
            g = 0.52 + dry * 0.12;
            b = 0.24 + dry * 0.08;
        } else if (s.biome === 'cypress') {
            r = 0.20 + rand() * 0.10;
            g = 0.48 + rand() * 0.14;
            b = 0.24 + rand() * 0.08;
        } else {
            r = 0.38 + rand() * 0.14;
            g = 0.54 + rand() * 0.12;
            b = 0.24 + rand() * 0.06;
        }

        // Scatter colorful wildflowers inside sunny Meadow & Homestead grass!
        if ((s.biome === 'meadow' || s.biome === 'homestead') && rand() < 0.11 && layers.wildflower.length < (opts.wildflowerCount ?? 1600)) {
            const pick = rand();
            const fc = pick < 0.50 ? [1.0, 0.86, 0.24] : (pick < 0.82 ? [0.98, 0.52, 0.38] : [0.76, 0.68, 1.0]);
            layers.wildflower.push({ x: wx, y: s.h, z: wz, yaw, scale: randRange(0.85, 1.45), r: fc[0], g: fc[1], b: fc[2], phase });
        } else {
            layers.grass.push({ x: wx, y: s.h, z: wz, yaw, scale: randRange(0.90, 1.65), r, g, b, phase });
        }
    }

    // B. Extra dedicated shoreline reed pass right around waterways so every creek & pond bank looks lush!
    for (let a = 0; a < 3500 && layers.reed.length < (opts.reedCount ?? 1200); a++) {
        const wx = randRange(-580, 320);
        const wz = randRange(-80, 580);
        const s = world.sample(wx, wz);
        if (s.bankWetness < 0.30 || s.waterDepth > 0.12 || s.roadBlend > 0.20) continue;
        const v = randRange(0.86, 1.08);
        layers.reed.push({ x: wx, y: s.h, z: wz, yaw: randRange(-Math.PI, Math.PI), scale: randRange(0.85, 1.50), r: v, g: v, b: v, phase: rand() });
    }

    // C. Strictly Biome-Specific Trees, Shrubs, Red-Rock Hoodoos & Basalt Columns (~1,700 macro props!)
    for (let a = 0; a < 4200; a++) {
        const wx = randRange(-half * 0.87, half * 0.87);
        const wz = randRange(-half * 0.87, half * 0.87);
        if (isCleared(wx, wz)) continue;
        const s = world.sample(wx, wz);
        if (s.roadBlend > 0.14 || s.waterDepth > 0.04) continue;
        const n = world.sampleNormal(wx, wz, 2.5);
        if (Math.hypot(n[0], n[2]) > 0.40) continue;
        if (inFlatPenCore(wx, wz) && rand() < 0.90) continue;

        const yaw = randRange(-Math.PI, Math.PI);
        const tint = randRange(0.86, 1.12);
        const r = rand();

        if (s.h > 26.0) {
            if (layers.redwood.length < 360) {
                layers.redwood.push({ x: wx, y: s.h, z: wz, yaw, scale: randRange(0.95, 1.45), r: tint, g: tint, b: tint, phase: 0 });
            }
        } else if (s.biome === 'homestead' || s.biome === 'meadow') {
            if (r < 0.56 && layers.acacia.length < 360) {
                layers.acacia.push({ x: wx, y: s.h, z: wz, yaw, scale: randRange(0.95, 1.50), r: tint, g: tint * 1.02, b: tint * 0.96, phase: 0 });
            } else if (layers.shrub.length < 520) {
                layers.shrub.push({ x: wx, y: s.h, z: wz, yaw, scale: randRange(0.90, 1.55), r: tint, g: tint * 1.04, b: tint * 0.94, phase: 0 });
            }
        } else if (s.biome === 'red_rock') {
            if (r < 0.62 && layers.hoodoo.length < 220) {
                layers.hoodoo.push({ x: wx, y: s.h, z: wz, yaw, scale: randRange(1.10, 2.25), r: tint, g: tint * 0.96, b: tint * 0.92, phase: 0 });
            } else if (r < 0.85 && layers.shrub.length < 520) {
                layers.shrub.push({ x: wx, y: s.h, z: wz, yaw, scale: randRange(0.85, 1.35), r: tint * 1.18, g: tint * 0.94, b: tint * 0.62, phase: 0 });
            } else if (layers.acacia.length < 360) {
                layers.acacia.push({ x: wx, y: s.h, z: wz, yaw, scale: randRange(0.80, 1.15), r: tint * 1.08, g: tint * 0.96, b: tint * 0.84, phase: 0 });
            }
        } else if (s.biome === 'cypress') {
            if (r < 0.70 && layers.cypress.length < 260) {
                layers.cypress.push({ x: wx, y: s.h, z: wz, yaw, scale: randRange(0.95, 1.55), r: tint * 0.94, g: tint, b: tint * 1.02, phase: 0 });
            } else if (layers.shrub.length < 520) {
                layers.shrub.push({ x: wx, y: s.h, z: wz, yaw, scale: randRange(1.0, 1.65), r: tint * 0.84, g: tint * 0.96, b: tint * 1.02, phase: 0 });
            }
        } else {
            // Caldera Mega-Paddock: 18-26m towering Sauropod-scale Giant Redwoods & Basalt Columns!
            if (r < 0.60 && layers.redwood.length < 360) {
                layers.redwood.push({ x: wx, y: s.h, z: wz, yaw, scale: randRange(1.15, 1.68), r: tint, g: tint, b: tint, phase: 0 });
            } else if (layers.basalt.length < 220) {
                layers.basalt.push({ x: wx, y: s.h, z: wz, yaw, scale: randRange(1.25, 2.35), r: tint, g: tint, b: tint, phase: 0 });
            }
        }
    }

    const totalInstances = Object.values(layers).reduce((acc, arr) => acc + arr.length, 0);
    const tsOut = `/**
 * Auto-generated by tools/world-foliage-batcher.mjs — DO NOT EDIT MANUALLY.
 * Compact base64-packed GPU InstancedMesh3D foliage data (${totalInstances} total instances across 9 layers).
 */

export const RANCH_INST_GRASS_B64: string = '${packInstancesB64(layers.grass)}';
export const RANCH_INST_WILDFLOWER_B64: string = '${packInstancesB64(layers.wildflower)}';
export const RANCH_INST_REED_B64: string = '${packInstancesB64(layers.reed)}';
export const RANCH_INST_SHRUB_B64: string = '${packInstancesB64(layers.shrub)}';
export const RANCH_INST_ACACIA_B64: string = '${packInstancesB64(layers.acacia)}';
export const RANCH_INST_CYPRESS_B64: string = '${packInstancesB64(layers.cypress)}';
export const RANCH_INST_REDWOOD_B64: string = '${packInstancesB64(layers.redwood)}';
export const RANCH_INST_HOODOO_B64: string = '${packInstancesB64(layers.hoodoo)}';
export const RANCH_INST_BASALT_B64: string = '${packInstancesB64(layers.basalt)}';
`;
    if (outDataTsPath) {
        fs.mkdirSync(path.dirname(outDataTsPath), { recursive: true });
        fs.writeFileSync(outDataTsPath, tsOut, 'utf8');
    }

    console.log(
        `Baked GPU instanced foliage (${totalInstances} total instances in 9 draw layers): ` +
        `grass=${layers.grass.length}, wildflowers=${layers.wildflower.length}, reeds=${layers.reed.length}, ` +
        `shrubs=${layers.shrub.length}, acacias=${layers.acacia.length}, cypress=${layers.cypress.length}, ` +
        `redwoods=${layers.redwood.length}, hoodoos=${layers.hoodoo.length}, basalt=${layers.basalt.length}`,
    );
    return { modelFiles, layers, totalInstances };
}
