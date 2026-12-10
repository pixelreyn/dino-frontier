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

function addSafariAcacia(b, x, y, z, scale, yaw) {
    const h = 6.2 * scale;
    const leanX = Math.cos(yaw) * 0.8 * scale;
    const leanZ = Math.sin(yaw) * 0.8 * scale;
    addTaperedPrism(b, 'BarkWarm', x, y - 0.3, z, 0.55 * scale, 0.28 * scale, h * 0.62, 6, yaw, leanX * 0.5, leanZ * 0.5);
    // Two forked upper branches supporting wide umbrella canopies!
    for (let k = 0; k < 2; k++) {
        const ba = yaw + (k === 0 ? 0.65 : -2.2);
        const bx = x + leanX * 0.5;
        const bz = z + leanZ * 0.5;
        const by = y - 0.3 + h * 0.58;
        const outX = Math.cos(ba) * 2.1 * scale;
        const outZ = Math.sin(ba) * 2.1 * scale;
        addTaperedPrism(b, 'BarkWarm', bx, by, bz, 0.26 * scale, 0.16 * scale, h * 0.42, 5, ba, outX, outZ);
        addCanopyDisc(b, 'CanopyAcacia', bx + outX, by + h * 0.42, bz + outZ, (3.6 - k * 0.6) * scale, 1.05 * scale, (3.1 - k * 0.5) * scale, 7, ba);
    }
    addCanopyDisc(b, 'CanopyAcacia', x + leanX * 0.8, y + h * 1.04, z + leanZ * 0.8, 4.1 * scale, 1.15 * scale, 3.6 * scale, 8, yaw);
}

function addGiantRedwood(b, x, y, z, scale, yaw) {
    // True Sauropod-scale redwood/conifer (14m-24m tall!)
    const h = 15.5 * scale;
    addTaperedPrism(b, 'BarkRedwood', x, y - 0.5, z, 0.95 * scale, 0.22 * scale, h, 6, yaw, 0, 0);
    const tiers = 5;
    for (let t = 0; t < tiers; t++) {
        const f = t / (tiers - 1);
        const ty = y + h * (0.32 + f * 0.64);
        const rad = (4.2 - f * 2.9) * scale;
        const th = (2.6 - f * 0.8) * scale;
        addTaperedPrism(b, 'CanopyPine', x, ty, z, rad, 0.12 * scale, th, 7, yaw + t * 0.5, 0, 0);
    }
}

function addSwampCypress(b, x, y, z, scale, yaw) {
    const h = 9.5 * scale;
    // Flared buttress root base + tall slender trunk + layered mossy canopies
    addTaperedPrism(b, 'BarkCypress', x, y - 0.5, z, 1.25 * scale, 0.46 * scale, 2.4 * scale, 6, yaw);
    addTaperedPrism(b, 'BarkCypress', x, y + 1.8 * scale, z, 0.46 * scale, 0.22 * scale, h - 1.8 * scale, 6, yaw);
    addCanopyDisc(b, 'CanopyCypress', x, y + h * 0.68, z, 3.6 * scale, 1.2 * scale, 3.3 * scale, 7, yaw);
    addCanopyDisc(b, 'CanopyCypress', x + Math.cos(yaw) * 0.8 * scale, y + h * 0.88, z + Math.sin(yaw) * 0.8 * scale, 3.0 * scale, 1.15 * scale, 2.8 * scale, 7, yaw + 0.7);
    addCanopyDisc(b, 'CanopyCypress', x, y + h * 1.03, z, 2.1 * scale, 1.0 * scale, 2.0 * scale, 6, yaw + 1.4);
}

function addShrubCluster(b, mat, x, y, z, scale, yaw) {
    addCanopyDisc(b, mat, x, y + 0.55 * scale, z, 1.15 * scale, 0.78 * scale, 1.05 * scale, 6, yaw);
    addCanopyDisc(b, mat, x + Math.cos(yaw) * 0.65 * scale, y + 0.42 * scale, z + Math.sin(yaw) * 0.65 * scale, 0.82 * scale, 0.58 * scale, 0.78 * scale, 6, yaw + 1.0);
}

function addRockOutcrop(b, mat, x, y, z, scale, yaw, tall = false) {
    const h1 = (tall ? 3.8 : 1.5) * scale;
    addTaperedPrism(b, mat, x, y - 0.4, z, 1.65 * scale, (tall ? 1.05 : 0.95) * scale, h1, 6, yaw);
    addTaperedPrism(b, mat, x + Math.cos(yaw) * 1.2 * scale, y - 0.4, z + Math.sin(yaw) * 1.2 * scale, 1.15 * scale, 0.65 * scale, h1 * 0.62, 5, yaw + 0.9);
    if (tall) {
        // Layered sandstone/basalt cap
        addTaperedPrism(b, mat, x, y - 0.4 + h1, z, 1.25 * scale, 0.85 * scale, 0.85 * scale, 6, yaw + 0.3);
    }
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
    saveModel('shrub_cluster', (b) => addShrubCluster(b, 'CanopyShrub', 0, 0, 0, 1.0, 0));
    saveModel('safari_acacia', (b) => addSafariAcacia(b, 0, 0, 0, 1.0, 0));
    saveModel('swamp_cypress', (b) => addSwampCypress(b, 0, 0, 0, 1.0, 0));
    saveModel('giant_redwood', (b) => addGiantRedwood(b, 0, 0, 0, 1.0, 0));
    saveModel('redrock_hoodoo', (b) => addRockOutcrop(b, 'RedRock', 0, 0, 0, 1.0, 0, true));
    saveModel('basalt_column', (b) => addRockOutcrop(b, 'BasaltDark', 0, 0, 0, 1.0, 0, true));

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
