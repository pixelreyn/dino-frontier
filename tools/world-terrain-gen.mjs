/**
 * Dino Frontier — Reusable Stylized Chunked World & Terrain Generator (`tools/world-terrain-gen.mjs`)
 *
 * Generates large (1.6km+ x 1.6km+) chunked stylized worlds with:
 *   - Terraced-cliff & rolling-meadow heightfields (Breath of the Wild x Slime Rancher aesthetic)
 *   - Organic scalloped buildable terraces (guaranteed flat inner pasture for modular dinosaur pens!)
 *   - Graded Catmull-Rom dirt road networks (smooth drivable climbs between elevation tiers)
 *   - Carved winding creeks, riverbeds & natural lagoons with translucent water surface meshes
 *   - Embedded 256x256 procedural sRGB PNG albedo textures per chunk (zero external dependencies!)
 *     painting smooth biome blends, horizontal rock-strata cliff bands, soft dirt road tracks,
 *     shoreline wetness, and subtle crevice shading
 *   - Adaptive quadtree-merged + road-aligned static physics slabs (exact BoxCollider3D plates)
 *     and a compact 64x64 runtime height/surface/wing lookup module for Build Mode & Dino AI
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// ============================================================================
// 1. Deterministic Noise & Math Utilities
// ============================================================================

function hash2i(ix, iz, seed) {
    let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041);
    h = (h ^ (h >>> 13)) | 0;
    h = Math.imul(h, 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0 || 1e-6)));
    return t * t * (3 - 2 * t);
}

function lerp(a, b, t) { return a + (b - a) * t; }
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

export function valueNoise2D(x, z, seed = 1337) {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = x - ix, fz = z - iz;
    const ux = fx * fx * (3 - 2 * fx);
    const uz = fz * fz * (3 - 2 * fz);
    const a = hash2i(ix, iz, seed);
    const b = hash2i(ix + 1, iz, seed);
    const c = hash2i(ix, iz + 1, seed);
    const d = hash2i(ix + 1, iz + 1, seed);
    return lerp(lerp(a, b, ux), lerp(c, d, ux), uz) * 2 - 1;
}

export function fbm2D(x, z, octaves = 4, seed = 1337) {
    let sum = 0, amp = 0.5, freq = 1.0, norm = 0;
    for (let i = 0; i < octaves; i++) {
        sum += valueNoise2D(x * freq, z * freq, seed + i * 97) * amp;
        norm += amp;
        amp *= 0.5;
        freq *= 2.04;
    }
    return sum / (norm || 1);
}

// ============================================================================
// 2. Spline Helpers (Catmull-Rom Road & Waterway Polyline Sampling)
// ============================================================================

function evalCatmullRom2D(pts, t) {
    const n = pts.length;
    if (n === 1) return [pts[0][0], pts[0][1]];
    const s = clamp(t, 0, 1) * (n - 1);
    const i = Math.min(n - 2, Math.floor(s));
    const u = s - i;
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(n - 1, i + 2)];
    const u2 = u * u, u3 = u2 * u;
    const x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * u + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * u2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * u3);
    const z = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * u + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * u2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * u3);
    return [x, z];
}

function buildPolylineSamples(ctrlPts, stepMeters = 8) {
    // Estimate arc length first
    let approxLen = 0;
    for (let i = 1; i < ctrlPts.length; i++) {
        approxLen += Math.hypot(ctrlPts[i][0] - ctrlPts[i - 1][0], ctrlPts[i][1] - ctrlPts[i - 1][1]);
    }
    const count = Math.max(8, Math.ceil(approxLen / stepMeters));
    const pts = [];
    for (let i = 0; i <= count; i++) {
        const t = i / count;
        const [x, z] = evalCatmullRom2D(ctrlPts, t);
        pts.push({ x, z, t });
    }
    // Precompute bounding box for super-fast spatial rejection
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
    }
    return { pts, minX, maxX, minZ, maxZ };
}

function closestPointOnPolyline(poly, x, z, pad) {
    if (x < poly.minX - pad || x > poly.maxX + pad || z < poly.minZ - pad || z > poly.maxZ + pad) {
        return null;
    }
    const pts = poly.pts;
    let bestD2 = pad * pad;
    let bestT = 0, bestX = 0, bestZ = 0, bestSeg = -1, bestSegU = 0;
    for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const abx = b.x - a.x, abz = b.z - a.z;
        const ab2 = abx * abx + abz * abz;
        const u = ab2 > 1e-6 ? clamp(((x - a.x) * abx + (z - a.z) * abz) / ab2, 0, 1) : 0;
        const px = a.x + abx * u, pz = a.z + abz * u;
        const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (d2 < bestD2) {
            bestD2 = d2;
            bestX = px; bestZ = pz;
            bestT = lerp(a.t, b.t, u);
            bestSeg = i; bestSegU = u;
        }
    }
    if (bestSeg < 0) return null;
    return { dist: Math.sqrt(bestD2), x: bestX, z: bestZ, t: bestT, seg: bestSeg, u: bestSegU };
}

// ============================================================================
// 3. Minimal Pure-Node PNG Encoder (RGB/RGBA, Deflate via built-in `zlib`)
// ============================================================================

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    CRC_TABLE[n] = c >>> 0;
}
function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
}
function encodeRgbPng(width, height, rgbBytes) {
    const stride = width * 3 + 1;
    const raw = Buffer.alloc(stride * height);
    for (let y = 0; y < height; y++) {
        const rowOff = y * stride;
        raw[rowOff] = 1; // Sub filter compresses smooth terrain textures ~2x smaller!
        const srcRow = y * width * 3;
        for (let x = 0; x < width * 3; x++) {
            const cur = rgbBytes[srcRow + x];
            const prev = x >= 3 ? rgbBytes[srcRow + x - 3] : 0;
            raw[rowOff + 1 + x] = (cur - prev) & 0xff;
        }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 2; // RGB color type
    ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    const idat = zlib.deflateSync(raw, { level: 6 });
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', idat),
        pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

// ============================================================================
// 4. Stylized World Evaluator (Height, Biome, Roads, Waterways, Cliffs)
// ============================================================================

export function createWorldEvaluator(spec) {
    const seed = spec.seed ?? 4207;
    const half = spec.worldSize * 0.5;
    const terraces = spec.terraces ?? [];
    const biomeZones = spec.biomeZones ?? [];
    const rim = spec.rim ?? { startRadius: half * 0.78, maxHeight: 54, terraceStep: 7.5 };

    // Pre-sample roads, waterways, polyline ridgeWalls & treeWalls
    const roads = (spec.roads ?? []).map((r) => {
        const poly = buildPolylineSamples(r.points, r.stepMeters ?? 8);
        return { ...r, poly, width: r.width ?? 10, shoulder: r.shoulder ?? 5 };
    });

    const waterways = (spec.waterways ?? []).map((w) => {
        const poly = w.points ? buildPolylineSamples(w.points, w.stepMeters ?? 8) : null;
        return { ...w, poly };
    });

    const ridgeWalls = (spec.ridgeWalls ?? []).map((rw) => {
        const poly = buildPolylineSamples(rw.points, 8);
        return { ...rw, poly, halfWidth: (rw.width ?? 36) * 0.5, height: rw.height ?? 28, step: rw.step ?? 6.5, passes: rw.passes ?? [] };
    });

    const treeWalls = (spec.treeWalls ?? []).map((tw) => {
        const poly = buildPolylineSamples(tw.points, 10);
        return { ...tw, poly, halfWidth: (tw.width ?? 22) * 0.5, passes: tw.passes ?? [] };
    });

    const aprons = spec.aprons ?? [];

    // Helper: signed organic distance to a terrace (0 inside flat interior, >0 outside)
    function terraceFactor(t, x, z) {
        const dx = x - t.cx, dz = z - t.cz;
        const rot = t.rot ?? 0;
        const c = Math.cos(-rot), s = Math.sin(-rot);
        const lx = dx * c - dz * s;
        const lz = dx * s + dz * c;
        let normDist;
        if (t.shape === 'roundedRect') {
            const qx = Math.max(0, Math.abs(lx) - t.rx * 0.72) / (t.rx * 0.28 || 1);
            const qz = Math.max(0, Math.abs(lz) - t.rz * 0.72) / (t.rz * 0.28 || 1);
            normDist = Math.hypot(qx, qz);
        } else {
            normDist = Math.hypot(lx / t.rx, lz / t.rz);
        }
        // Organic edge scalloping (never sterile geometric ovals!)
        const ang = Math.atan2(lz, lx);
        const org = fbm2D(Math.cos(ang) * 1.8 + t.cx * 0.01, Math.sin(ang) * 1.8 + t.cz * 0.01, 3, seed + 511) * (t.organicAmp ?? 0.14);
        const d = normDist + org;
        const inner = t.flatInnerRatio ?? 0.78;
        const outer = 1.0 + (t.blendMeters ?? 34) / Math.max(20, Math.min(t.rx, t.rz));
        return 1.0 - smoothstep(inner, outer, d);
    }

    // Raw terrain elevation BEFORE road grading & waterway carving (used to grade road endpoints cleanly)
    function sampleBaseHeight(x, z) {
        // Rich rolling sunlit hills & valleys between buildable pasture terraces!
        const hillAmp = spec.hillAmp ?? 14.5;
        let h = fbm2D(x * 0.0024, z * 0.0024, 4, seed + 17) * hillAmp
              + fbm2D(x * 0.0072, z * 0.0072, 3, seed + 83) * 4.2
              + fbm2D(x * 0.0180, z * 0.0180, 2, seed + 199) * 1.1;

        // Blend buildable terraces smoothly over base hills
        let totalW = 0, weightedY = 0, maxW = 0;
        for (const t of terraces) {
            const w = terraceFactor(t, x, z);
            if (w > 1e-4) {
                totalW += w;
                weightedY += t.elevation * w;
                if (w > maxW) maxW = w;
            }
        }
        if (totalW > 1e-4) {
            const tY = weightedY / totalW;
            const blend = clamp(maxW, 0, 1);
            h = lerp(h, tY, blend);
        }

        // 360° Stylized Terraced-Cliff Mountain Rim (seamless amphitheater border with zero drop-off!)
        const rx = Math.abs(x) / half;
        const rz = Math.abs(z) / half;
        const boxR = Math.max(rx, rz);
        const radialR = Math.hypot(rx, rz) * 0.78;
        const rimVar = fbm2D(x * 0.0040, z * 0.0040, 3, seed + 313) * 0.10;
        const edgeMetric = lerp(radialR, boxR, 0.58) + rimVar;
        const rimT = smoothstep(rim.startRatio ?? 0.74, 1.00, edgeMetric);
        if (rimT > 1e-4) {
            const peakMod = 0.78 + 0.42 * (fbm2D(x * 0.0032, z * 0.0032, 3, seed + 619) * 0.5 + 0.5);
            const rawRim = rimT * rimT * (rim.maxHeight ?? 72) * peakMod;
            // Breath-of-the-Wild / Slime-Rancher smooth rock-strata stepping!
            const step = rim.terraceStep ?? 9.0;
            const stepIdx = Math.floor(rawRim / step);
            const frac = (rawRim / step) - stepIdx;
            const terracedRim = (stepIdx + smoothstep(0.16, 0.84, frac)) * step;
            h = Math.max(h, h * (1 - rimT * 0.45) + terracedRim);
        }

        // Optional interior mountain ridges separating expansion wings (with terraced cliffs!)
        for (const ridge of (spec.ridges ?? [])) {
            const dx = x - ridge.cx, dz = z - ridge.cz;
            const rot = ridge.rot ?? 0;
            const c = Math.cos(-rot), s = Math.sin(-rot);
            const lx = dx * c - dz * s;
            const lz = dx * s + dz * c;
            const d = Math.hypot(lx / ridge.rx, lz / ridge.rz)
                + fbm2D(x * 0.012, z * 0.012, 3, seed + 701) * 0.16;
            const w = 1.0 - smoothstep(0.35, 1.05, d);
            if (w > 1e-4) {
                const rawH = w * ridge.height;
                const step = ridge.step ?? 6.5;
                const k = Math.floor(rawH / step);
                const f = (rawH / step) - k;
                const stepped = (k + smoothstep(0.15, 0.85, f)) * step;
                h += stepped;
            }
        }

        // Polyline Terraced Cliff Walls (e.g. East Red-Rock Mesa Frontier & Secret Meadow Cleft!)
        for (const rw of ridgeWalls) {
            const hit = closestPointOnPolyline(rw.poly, x, z, rw.halfWidth + 28);
            if (!hit) continue;
            // Carve clean canyon passes through the cliff wall where roads or pedestrian squeezes cross!
            let passAtten = 1.0;
            for (const ps of rw.passes) {
                const pd = Math.hypot(x - ps.x, z - ps.z);
                const rIn = ps.radius ?? 14;
                const rOut = rIn + (ps.blend ?? 18);
                passAtten = Math.min(passAtten, smoothstep(rIn, rOut, pd));
            }
            if (passAtten <= 1e-4) continue;
            const warp = fbm2D(x * 0.014, z * 0.014, 3, seed + 733) * 8.5;
            const dEff = Math.max(0, hit.dist + warp);
            const w = (1.0 - smoothstep(rw.halfWidth * 0.28, rw.halfWidth + 14.0, dEff)) * passAtten;
            if (w > 1e-4) {
                const rawH = w * rw.height * (0.86 + 0.28 * (fbm2D(x * 0.008, z * 0.008, 2, seed + 757) * 0.5 + 0.5));
                const step = rw.step;
                const k = Math.floor(rawH / step);
                const f = (rawH / step) - k;
                const stepped = (k + smoothstep(0.14, 0.86, f)) * step;
                h += stepped;
            }
        }

        return h;
    }

    // Precompute smooth graded elevation profile along each road spline (guarantees crisp drivable ramps!)
    for (const r of roads) {
        const pts = r.poly.pts;
        const rawYs = pts.map((p) => {
            if (r.elevFn) return r.elevFn(p.t, p.x, p.z);
            return sampleBaseHeight(p.x, p.z);
        });
        // Multi-pass box smoothing along road arc so ramps have zero bumps or sudden grade breaks!
        let cur = rawYs.slice();
        const passes = r.smoothPasses ?? 10;
        for (let pass = 0; pass < passes; pass++) {
            const next = cur.slice();
            for (let i = 1; i < cur.length - 1; i++) {
                next[i] = cur[i - 1] * 0.25 + cur[i] * 0.50 + cur[i + 1] * 0.25;
            }
            cur = next;
        }
        // Pin start/end to exact start/end elevations if requested
        if (r.startY !== undefined) cur[0] = r.startY;
        if (r.endY !== undefined) cur[cur.length - 1] = r.endY;
        for (let i = 0; i < pts.length; i++) pts[i].y = cur[i];
    }

    // Full terrain sample at world (x, z)
    function sample(x, z) {
        let h = sampleBaseHeight(x, z);

        // 1. Road grading (smoothly blends terrain into the graded road deck + subtle wheel ruts)
        let roadBlend = 0;
        let roadSurface = null;
        let roadDistNorm = 1;
        for (const r of roads) {
            const halfW = r.width * 0.5;
            const gradePad = r.gradePad ?? 12.0;
            const totalPad = halfW + r.shoulder + gradePad + 2.0;
            const hit = closestPointOnPolyline(r.poly, x, z, totalPad);
            if (!hit) continue;
            const a = r.poly.pts[hit.seg], b = r.poly.pts[hit.seg + 1];
            const roadY = lerp(a.y, b.y, hit.u);
            const gradeBlend = 1.0 - smoothstep(halfW + Math.min(1.5, gradePad * 0.4), halfW + r.shoulder + gradePad, hit.dist);
            if (gradeBlend > 1e-4) {
                // Slight 0.08m crowned/recessed dirt road feel
                const trackDist = Math.abs(hit.dist - halfW * 0.42);
                const rut = (1.0 - smoothstep(0.0, 1.4, trackDist)) * 0.06;
                h = lerp(h, roadY - rut, gradeBlend);
            }
            if (r.paint !== false) {
                const paintBlend = 1.0 - smoothstep(halfW * 0.88, halfW + r.shoulder * 0.72, hit.dist);
                if (paintBlend > roadBlend) {
                    roadBlend = paintBlend;
                    roadSurface = r.surface ?? 'dirt';
                    roadDistNorm = hit.dist / Math.max(1, halfW);
                }
            }
        }

        // 2. Waterway, Deep River Moat & Pond carving (supports sloping cascading streams & shallow gravel fords!)
        let waterDepth = 0;
        let waterY = -999;
        let bankWetness = 0;
        for (const w of waterways) {
            let d = Infinity;
            let hw = (w.width ?? 14) * 0.5;
            let localWaterY = w.waterY ?? -1.0;
            if (w.poly) {
                const hit = closestPointOnPolyline(w.poly, x, z, hw + 26);
                if (hit) {
                    d = hit.dist;
                    if (w.waterYStart !== undefined && w.waterYEnd !== undefined) {
                        localWaterY = lerp(w.waterYStart, w.waterYEnd, hit.t);
                    }
                }
            } else if (w.cx !== undefined) {
                const nd = Math.hypot((x - w.cx) / w.rx, (z - w.cz) / w.rz);
                const ang = Math.atan2(z - w.cz, x - w.cx);
                const org = fbm2D(Math.cos(ang) * 2.1 + w.cx * 0.01, Math.sin(ang) * 2.1 + w.cz * 0.01, 2, seed + 991) * 0.12;
                d = (nd + org) * Math.min(w.rx, w.rz);
                hw = Math.min(w.rx, w.rz);
            }
            const bankSpan = w.bankSpan ?? 15.0;
            if (d < hw + bankSpan) {
                const bedT = 1.0 - smoothstep(hw * (w.bankSteepness ? 0.68 : 0.50), hw + 2.5, d);
                const bankRimT = smoothstep(hw * 0.70, hw + 3.5, d) * (1.0 - smoothstep(hw + 5.5, hw + bankSpan, d));
                const canFord = w.allowFord !== false;
                const targetBed = (canFord && roadBlend > 0.35)
                    ? (localWaterY - 0.38)
                    : (localWaterY - (w.depth ?? 2.4));
                if (bankRimT > 1e-4) {
                    const minBankY = localWaterY + (w.bankHeight ?? 0.85);
                    if (h < minBankY) h = lerp(h, minBankY, bankRimT);
                }
                if (bedT > 1e-4) {
                    h = lerp(h, Math.min(h, targetBed), bedT);
                }
                if (localWaterY > waterY && d < hw + 5.0) {
                    waterY = localWaterY;
                }
                const wet = 1.0 - smoothstep(hw * 0.82, hw + 6.5, d);
                if (wet > bankWetness) bankWetness = wet;
            }
        }
        if (waterY > -500 && h < waterY) {
            waterDepth = waterY - h;
        }

        // 2b. Optional packed-gravel / cobblestone aprons (e.g. lived-in Homestead Yard plaza!)
        let apronBlend = 0;
        for (const ap of aprons) {
            const dx = x - ap.cx, dz = z - ap.cz;
            const rot = ap.rot ?? 0;
            const ca = Math.cos(-rot), sa = Math.sin(-rot);
            const lx = dx * ca - dz * sa, lz = dx * sa + dz * ca;
            const nd = Math.hypot(lx / ap.rx, lz / ap.rz) + fbm2D(x * 0.045, z * 0.045, 2, seed + 821) * 0.09;
            const ab = 1.0 - smoothstep(0.76, 1.04, nd);
            if (ab > apronBlend) apronBlend = ab;
        }
        if (apronBlend > roadBlend) {
            roadBlend = Math.max(roadBlend, apronBlend * 0.92);
            if (apronBlend > 0.45) roadSurface = 'gravel';
        }

        // 3. Smooth Noise-Warped Multi-Biome Blending (ZERO harsh diagonal seams!)
        const defaultBiome = spec.defaultBiome ?? 'meadow';
        const warpX = fbm2D(x * 0.0042, z * 0.0042, 3, seed + 409) * 34.0;
        const warpZ = fbm2D(x * 0.0042 + 19.3, z * 0.0042 - 11.7, 3, seed + 431) * 34.0;
        const wxB = x + warpX, wzB = z + warpZ;

        const biomeWeights = Object.create(null);
        let totalBW = 0;
        let biome = defaultBiome;
        let wing = spec.defaultWing ?? 'homestead';
        let bestBiomeW = 0;
        for (const bz of biomeZones) {
            const nd = Math.hypot((wxB - bz.cx) / bz.rx, (wzB - bz.cz) / bz.rz);
            const w = 1.0 - smoothstep(bz.innerRatio ?? 0.52, bz.outerRatio ?? 1.24, nd);
            if (w > 1e-4) {
                const pw = w * (bz.priority ?? 1.0);
                biomeWeights[bz.biome] = (biomeWeights[bz.biome] ?? 0) + pw;
                totalBW += pw;
                if (pw > bestBiomeW) {
                    bestBiomeW = pw;
                    biome = bz.biome;
                    wing = bz.wing;
                }
            }
        }
        for (const t of terraces) {
            const w = terraceFactor(t, x, z);
            if (w > 0.35) {
                const tb = t.biome ?? biome;
                const pw = w * 0.95;
                biomeWeights[tb] = (biomeWeights[tb] ?? 0) + pw;
                totalBW += pw;
                if (w > 0.55) {
                    biome = tb;
                    wing = t.wing ?? wing;
                }
            }
        }
        if (totalBW < 1.0) {
            const rem = 1.0 - totalBW;
            biomeWeights[defaultBiome] = (biomeWeights[defaultBiome] ?? 0) + rem;
            totalBW = 1.0;
        }
        for (const k of Object.keys(biomeWeights)) biomeWeights[k] /= totalBW;

        // Check tree-wall belt membership (for dense frontier tree-wall scatter)
        let treeWallId = null;
        for (const tw of treeWalls) {
            const hit = closestPointOnPolyline(tw.poly, x, z, tw.halfWidth);
            if (!hit) continue;
            let inPass = false;
            for (const ps of tw.passes) {
                if (Math.hypot(x - ps.x, z - ps.z) < (ps.radius ?? 14)) { inPass = true; break; }
            }
            if (!inPass) { treeWallId = tw.id; break; }
        }

        const surface = waterDepth > 0.12
            ? 'water'
            : (roadBlend > 0.52
                ? (roadSurface === 'trail' ? 'dirt' : (roadSurface ?? 'dirt'))
                : (bankWetness > 0.55 ? 'mud' : (biome === 'red_rock' ? 'sand' : 'grass')));

        return { h, roadBlend, roadSurface, roadDistNorm, waterDepth, waterY, bankWetness, apronBlend, biome, biomeWeights, wing, surface, treeWallId };
    }

    function sampleHeight(x, z) { return sample(x, z).h; }

    function sampleNormal(x, z, eps = 1.5) {
        const hL = sampleHeight(x - eps, z);
        const hR = sampleHeight(x + eps, z);
        const hD = sampleHeight(x, z - eps);
        const hU = sampleHeight(x, z + eps);
        const nx = hL - hR;
        const ny = 2 * eps;
        const nz = hD - hU;
        const l = Math.hypot(nx, ny, nz) || 1;
        return [nx / l, ny / l, nz / l];
    }

    return { spec, half, terraces, roads, waterways, ridgeWalls, treeWalls, sample, sampleHeight, sampleNormal };
}

// ============================================================================
// 5. Painterly Chunk Albedo Texture Synthesis (sRGB 256x256 PNG per chunk)
// ============================================================================

const BIOME_COLORS = {
    homestead:      { grassA: [108, 174, 84],  grassB: [136, 188, 92],  cliffA: [168, 142, 108], cliffB: [142, 114, 84],  dirt: [184, 148, 106] },
    meadow:         { grassA: [94, 170, 80],   grassB: [126, 188, 90],  cliffA: [162, 138, 104], cliffB: [132, 110, 82],  dirt: [178, 142, 100] },
    red_rock:       { grassA: [176, 138, 82],  grassB: [198, 128, 82],  cliffA: [196, 104, 66],  cliffB: [152, 76, 50],   dirt: [192, 114, 72] },
    cypress:        { grassA: [68, 132, 76],   grassB: [94, 148, 84],   cliffA: [116, 122, 104], cliffB: [90, 96, 84],    dirt: [134, 114, 88] },
    pine_highland:  { grassA: [76, 134, 68],   grassB: [106, 148, 76],  cliffA: [124, 124, 118], cliffB: [88, 90, 88],    dirt: [138, 112, 84] },
    caldera:        { grassA: [78, 134, 68],   grassB: [108, 148, 78],  cliffA: [118, 118, 114], cliffB: [84, 86, 86],    dirt: [136, 112, 86] },
    redwood_forest: { grassA: [72, 126, 62],   grassB: [102, 148, 70],  cliffA: [142, 136, 120], cliffB: [104, 100, 90],  dirt: [146, 106, 74] },
};

function blendBiomePalette(weights) {
    const grassA = [0, 0, 0], grassB = [0, 0, 0], cliffA = [0, 0, 0], cliffB = [0, 0, 0], dirt = [0, 0, 0];
    for (const [key, w] of Object.entries(weights)) {
        if (w <= 1e-4) continue;
        const p = BIOME_COLORS[key] ?? BIOME_COLORS.meadow;
        for (let c = 0; c < 3; c++) {
            grassA[c] += p.grassA[c] * w;
            grassB[c] += p.grassB[c] * w;
            cliffA[c] += p.cliffA[c] * w;
            cliffB[c] += p.cliffB[c] * w;
            dirt[c]   += p.dirt[c]   * w;
        }
    }
    return { grassA, grassB, cliffA, cliffB, dirt };
}

function mixRgb(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function paintChunkAlbedo(world, x0, z0, chunkSize, texSize) {
    const seed = world.spec.seed ?? 4207;
    const rgb = new Uint8Array(texSize * texSize * 3);
    const step = chunkSize / (texSize - 1);

    // Pre-sample height grid for fast finite-difference slopes across the texture
    const hGrid = new Float32Array((texSize + 2) * (texSize + 2));
    for (let j = -1; j <= texSize; j++) {
        const z = z0 + j * step;
        for (let i = -1; i <= texSize; i++) {
            const x = x0 + i * step;
            hGrid[(j + 1) * (texSize + 2) + (i + 1)] = world.sampleHeight(x, z);
        }
    }

    for (let j = 0; j < texSize; j++) {
        const z = z0 + j * step;
        for (let i = 0; i < texSize; i++) {
            const x = x0 + i * step;
            const s = world.sample(x, z);
            const pal = blendBiomePalette(s.biomeWeights);

            // Compute local slope from cached height grid
            const hL = hGrid[(j + 1) * (texSize + 2) + i];
            const hR = hGrid[(j + 1) * (texSize + 2) + (i + 2)];
            const hD = hGrid[j * (texSize + 2) + (i + 1)];
            const hU = hGrid[(j + 2) * (texSize + 2) + (i + 1)];
            const dx = (hR - hL) / (2 * step);
            const dz = (hU - hD) / (2 * step);
            const slope = Math.hypot(dx, dz);

            // Sun-dappled meadow/ground mottle
            const mottle = clamp(fbm2D(x * 0.025, z * 0.025, 3, seed + 101) * 0.5 + 0.5, 0, 1);
            const micro = fbm2D(x * 0.14, z * 0.14, 2, seed + 202) * 8;
            let col = mixRgb(pal.grassA, pal.grassB, mottle);

            // Layered horizontal sedimentary cliff strata on steep slopes (> 23 deg)
            const cliffT = smoothstep(0.36, 0.72, slope);
            if (cliffT > 1e-3) {
                const strata = Math.sin(s.h * 0.95 + fbm2D(x * 0.04, z * 0.04, 2, seed + 303) * 1.2) * 0.5 + 0.5;
                const cliffCol = mixRgb(pal.cliffB, pal.cliffA, strata);
                col = mixRgb(col, cliffCol, cliffT);
            }

            // Softly blended dirt roads, packed gravel yard aprons, or overgrown narrow forest game trails!
            if (s.roadBlend > 1e-3) {
                if (s.roadSurface === 'gravel') {
                    const cobble = [166, 152, 128];
                    col = mixRgb(col, cobble, s.roadBlend * (1.0 - cliffT * 0.6));
                } else if (s.roadSurface === 'trail') {
                    // Narrow overgrown forest game trail: mossy grass median in the middle, rich worn tire tracks on sides!
                    const inTrack = 1.0 - smoothstep(0.18, 0.44, Math.abs(s.roadDistNorm - 0.44));
                    const trailT = s.roadBlend * (0.48 + 0.52 * inTrack) * (1.0 - cliffT * 0.6);
                    const trailCol = [pal.dirt[0] * 0.86, pal.dirt[1] * 0.84, pal.dirt[2] * 0.82];
                    col = mixRgb(col, trailCol, trailT);
                } else {
                    const rutDark = Math.abs(s.roadDistNorm - 0.42) < 0.22 ? 0.90 : 1.0;
                    const roadCol = [pal.dirt[0] * rutDark, pal.dirt[1] * rutDark, pal.dirt[2] * rutDark];
                    col = mixRgb(col, roadCol, s.roadBlend * (1.0 - cliffT * 0.6));
                }
            }

            // Wet shoreline gravel & riverbed mud
            if (s.bankWetness > 1e-3 || s.waterDepth > 0) {
                const wetT = Math.max(s.bankWetness * 0.75, smoothstep(0.0, 0.6, s.waterDepth));
                const pebbleCol = [118, 108, 86];
                const deepBed = [64, 88, 78];
                const bedCol = mixRgb(pebbleCol, deepBed, smoothstep(0.0, 1.1, s.waterDepth));
                col = mixRgb(col, bedCol, clamp(wetT, 0, 0.92));
            }

            // Subtle elevation warmth & crevice AO
            const elevBoost = clamp((s.h + 4) * 0.35, -4, 12);
            const idx = (j * texSize + i) * 3;
            rgb[idx]     = clamp(Math.round(col[0] + micro + elevBoost), 0, 255);
            rgb[idx + 1] = clamp(Math.round(col[1] + micro + elevBoost * 0.9), 0, 255);
            rgb[idx + 2] = clamp(Math.round(col[2] + micro * 0.7 + elevBoost * 0.6), 0, 255);
        }
    }

    return encodeRgbPng(texSize, texSize, rgb);
}

/**
 * Bakes 3 static world & tileable detail PNGs for `ranch_terrain.shader` (POM + detail-normal perturbation):
 * - `ranch_macro_albedo.png` (1536x1536 RGB): seamless full-world painted biome/road/strata albedo
 * - `ranch_surface_splat.png` (1024x1024 RGB): R = road mask, G = cliff/rock mask, B = road tire-rut / wetness
 * - `terrain_detail_height.png` (512x512 seamless tileable RGB):
 *      R = packed dirt road + pebbles + dry micro-fissures heightmap (for 4-tap POM + normal bump)
 *      G = sedimentary cliff rock strata + angular fracture crevices heightmap (for triplanar cliff bump)
 *      B = organic meadow earth loam & root soil micro-heightmap
 */
export function bakeWorldTerrainShaderTextures(world, outModelDir) {
    fs.mkdirSync(outModelDir, { recursive: true });
    const half = world.half;
    const worldSize = half * 2;
    const seed = world.spec.seed ?? 4207;

    const prefix = world.spec.assetPrefix ?? 'ranch';

    // 1. Seamless world-wide macro albedo (1536x1536 -> ~1.04m/texel across 1600m world)
    const macroPng = paintChunkAlbedo(world, -half, -half, worldSize, 1536);
    const macroPath = path.join(outModelDir, `${prefix}_macro_albedo.png`);
    fs.writeFileSync(macroPath, macroPng);

    // 2. Seamless world-wide surface splat (1024x1024 RGB: R=road, G=cliff/rock, B=roadRut/wetness)
    const splatSize = 1024;
    const splatRgb = new Uint8Array(splatSize * splatSize * 3);
    const step = worldSize / (splatSize - 1);
    const hGrid = new Float32Array((splatSize + 2) * (splatSize + 2));
    for (let j = -1; j <= splatSize; j++) {
        const z = -half + j * step;
        for (let i = -1; i <= splatSize; i++) {
            const x = -half + i * step;
            hGrid[(j + 1) * (splatSize + 2) + (i + 1)] = world.sampleHeight(x, z);
        }
    }
    for (let j = 0; j < splatSize; j++) {
        const z = -half + j * step;
        for (let i = 0; i < splatSize; i++) {
            const x = -half + i * step;
            const s = world.sample(x, z);
            const hL = hGrid[(j + 1) * (splatSize + 2) + i];
            const hR = hGrid[(j + 1) * (splatSize + 2) + (i + 2)];
            const hD = hGrid[j * (splatSize + 2) + (i + 1)];
            const hU = hGrid[(j + 2) * (splatSize + 2) + (i + 1)];
            const slope = Math.hypot((hR - hL) / (2 * step), (hU - hD) / (2 * step));

            const cliffT = smoothstep(0.32, 0.70, slope);
            const roadW = clamp(s.roadBlend * (1.0 - cliffT * 0.65), 0.0, 1.0);
            // Smooth twin wheel-rut band on roads (peaks around |roadDistNorm - 0.42| < 0.22)
            const rutDist = Math.abs(s.roadDistNorm - 0.42);
            const roadRut = roadW * (1.0 - smoothstep(0.06, 0.24, rutDist));
            const wetT = clamp(Math.max(s.bankWetness * 0.85, smoothstep(0.0, 0.55, s.waterDepth)), 0.0, 1.0);
            const extraB = clamp(Math.max(roadRut * 0.9, wetT * 0.85), 0.0, 1.0);

            const o = (j * splatSize + i) * 3;
            splatRgb[o]     = clamp(Math.round(roadW * 255), 0, 255);
            splatRgb[o + 1] = clamp(Math.round(cliffT * 255), 0, 255);
            splatRgb[o + 2] = clamp(Math.round(extraB * 255), 0, 255);
        }
    }
    const splatPath = path.join(outModelDir, `${prefix}_surface_splat.png`);
    fs.writeFileSync(splatPath, encodeRgbPng(splatSize, splatSize, splatRgb));

    // 3. Seamless tileable 512x512 detail heightmap (R=dirt road + pebbles, G=rock strata, B=meadow soil)
    const dSize = 512;
    const dCount = dSize * dSize;
    const dirtH = new Float32Array(dCount);
    const rockH = new Float32Array(dCount);
    const soilH = new Float32Array(dCount);

    // Deterministic seamless periodic noise helpers (exact tile wrap across 0..dSize!)
    const tileHash = (ix, iy, p, sOff) => {
        const wx = ((ix % p) + p) % p;
        const wy = ((iy % p) + p) % p;
        let h = (Math.imul(wx, 374761393) + Math.imul(wy, 668265263) + Math.imul(sOff, 1442695041)) | 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296.0;
    };
    const tileNoise = (u, v, period, sOff) => {
        const fx = u * period;
        const fy = v * period;
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        const tx = fx - ix;
        const ty = fy - iy;
        const sx = tx * tx * (3.0 - 2.0 * tx);
        const sy = ty * ty * (3.0 - 2.0 * ty);
        const a = tileHash(ix, iy, period, sOff);
        const b = tileHash(ix + 1, iy, period, sOff);
        const c = tileHash(ix, iy + 1, period, sOff);
        const d = tileHash(ix + 1, iy + 1, period, sOff);
        return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
    };
    const tileFbm = (u, v, basePeriod, octaves, sOff) => {
        let sum = 0.0;
        let amp = 0.5;
        let norm = 0.0;
        let p = basePeriod;
        for (let o = 0; o < octaves; o++) {
            sum += tileNoise(u, v, p, sOff + o * 73) * amp;
            norm += amp;
            p *= 2;
            amp *= 0.5;
        }
        return sum / norm;
    };

    for (let y = 0; y < dSize; y++) {
        const v = y / dSize;
        for (let x = 0; x < dSize; x++) {
            const u = x / dSize;
            const idx = y * dSize + x;

            // R: Packed dirt road base undulation + gritty gravel grain + dry micro-cracks
            const baseDirt = tileFbm(u, v, 6, 4, seed + 11);
            const fineGrit = tileFbm(u, v, 32, 3, seed + 41);
            const crackField = Math.abs(tileFbm(u, v, 10, 3, seed + 89) - 0.5);
            const crackCarve = 1.0 - smoothstep(0.0, 0.045, crackField);
            dirtH[idx] = clamp(0.38 + baseDirt * 0.30 + (fineGrit - 0.5) * 0.18 - crackCarve * 0.24, 0.04, 0.82);

            // G: Sedimentary horizontal rock strata ledges + angular fracture crevices
            const warp = (tileFbm(u, v, 4, 3, seed + 131) - 0.5) * 0.16;
            const strataWave = Math.sin((v + warp) * Math.PI * 2.0 * 7.0) * 0.5 + 0.5;
            const strataShelf = smoothstep(0.18, 0.82, strataWave);
            const rockBlocks = tileFbm(u, v, 8, 4, seed + 173);
            const rockCracks = 1.0 - smoothstep(0.0, 0.055, Math.abs(tileFbm(u, v, 12, 3, seed + 211) - 0.5));
            rockH[idx] = clamp(0.24 + strataShelf * 0.34 + rockBlocks * 0.36 - rockCracks * 0.32, 0.02, 0.98);

            // B: Organic meadow soil clumps & fine earthy loam under grass
            const soilMacro = tileFbm(u, v, 8, 4, seed + 257);
            const soilMicro = tileFbm(u, v, 28, 3, seed + 307);
            soilH[idx] = clamp(0.28 + soilMacro * 0.42 + (soilMicro - 0.5) * 0.24, 0.05, 0.95);
        }
    }

    // Stamp 620 smooth embedded savanna pebbles & gravel stones onto Dirt Road heightmap (seamless wrap!)
    let rng = (seed ^ 0x5bd1e995) >>> 0;
    const nextRand = () => {
        rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
        return rng / 4294967296.0;
    };
    for (let p = 0; p < 620; p++) {
        const cx = nextRand() * dSize;
        const cy = nextRand() * dSize;
        const ang = nextRand() * Math.PI * 2.0;
        const rx = 2.0 + Math.pow(nextRand(), 1.65) * 6.5; // Mix of tiny grit & smooth 4-6cm road pebbles
        const ry = rx * (0.58 + nextRand() * 0.38);
        const peak = 0.62 + nextRand() * 0.36;
        const cosA = Math.cos(-ang);
        const sinA = Math.sin(-ang);
        const ir = Math.ceil(rx + 2);
        const ix0 = Math.floor(cx);
        const iy0 = Math.floor(cy);
        for (let dy = -ir; dy <= ir; dy++) {
            const py = ((iy0 + dy) % dSize + dSize) % dSize;
            const fy = (iy0 + dy + 0.5) - cy;
            for (let dx = -ir; dx <= ir; dx++) {
                const px = ((ix0 + dx) % dSize + dSize) % dSize;
                const fx = (ix0 + dx + 0.5) - cx;
                const lx = (fx * cosA - fy * sinA) / rx;
                const ly = (fx * sinA + fy * cosA) / ry;
                const d2 = lx * lx + ly * ly;
                if (d2 < 1.0) {
                    // Rounded smooth river-pebble dome with tiny recessed dirt ring right around base
                    const dome = peak * Math.sqrt(1.0 - d2);
                    const idx = py * dSize + px;
                    if (dome > dirtH[idx]) dirtH[idx] = dome;
                } else if (d2 < 1.38) {
                    const idx = py * dSize + px;
                    dirtH[idx] = Math.max(0.05, dirtH[idx] - 0.07 * (1.0 - (d2 - 1.0) / 0.38));
                }
            }
        }
    }

    const detailRgb = new Uint8Array(dCount * 3);
    for (let i = 0; i < dCount; i++) {
        const o = i * 3;
        detailRgb[o]     = clamp(Math.round(dirtH[i] * 255), 0, 255);
        detailRgb[o + 1] = clamp(Math.round(rockH[i] * 255), 0, 255);
        detailRgb[o + 2] = clamp(Math.round(soilH[i] * 255), 0, 255);
    }
    const detailPath = path.join(outModelDir, 'terrain_detail_height.png');
    fs.writeFileSync(detailPath, encodeRgbPng(dSize, dSize, detailRgb));

    return { macroPath, splatPath, detailPath };
}

// ============================================================================
// 6. Textured Chunk GLB Writer (Terrain + Optional Translucent Water Plane)
// ============================================================================

function pad4(buf) {
    const rem = buf.length % 4;
    return rem === 0 ? buf : Buffer.concat([buf, Buffer.alloc(4 - rem)]);
}

function writeChunkGlb(outPath, terrainMesh, pngBuffer, waterMesh = null) {
    const binParts = [];
    const bufferViews = [];
    const accessors = [];

    function pushView(buf, target = undefined) {
        const offset = binParts.reduce((a, b) => a + b.length, 0);
        const padded = pad4(buf);
        binParts.push(padded);
        const bv = { buffer: 0, byteOffset: offset, byteLength: buf.length };
        if (target !== undefined) bv.target = target;
        const idx = bufferViews.length;
        bufferViews.push(bv);
        return idx;
    }

    function pushAccessor(typedArray, type, componentType, target, includeMinMax = false) {
        const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
        const bvIdx = pushView(raw, target);
        const comps = type === 'VEC3' ? 3 : (type === 'VEC2' ? 2 : 1);
        const count = typedArray.length / comps;
        const acc = { bufferView: bvIdx, componentType, count, type };
        if (includeMinMax && comps === 3) {
            const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
            for (let i = 0; i < typedArray.length; i += 3) {
                for (let k = 0; k < 3; k++) {
                    if (typedArray[i + k] < mn[k]) mn[k] = typedArray[i + k];
                    if (typedArray[i + k] > mx[k]) mx[k] = typedArray[i + k];
                }
            }
            acc.min = mn; acc.max = mx;
        }
        const idx = accessors.length;
        accessors.push(acc);
        return idx;
    }

    // Convert Gate LH (+X right, +Y up, +Z forward) mesh buffers into standard Right-Handed glTF 2.0
    // (-X right, +Y up, +Z forward) so Gate's RH->LH glTF loader restores exact alignment with heightfield!
    function toRightHandedGltfMesh(mesh) {
        const pos = new Float32Array(mesh.pos);
        const norm = new Float32Array(mesh.norm);
        const idx = mesh.idx instanceof Uint32Array ? new Uint32Array(mesh.idx) : new Uint16Array(mesh.idx);
        for (let i = 0; i < pos.length; i += 3) {
            pos[i] = pos[i] === 0 ? 0 : -pos[i];
            norm[i] = norm[i] === 0 ? 0 : -norm[i];
        }
        for (let i = 0; i < idx.length; i += 3) {
            const tmp = idx[i + 1];
            idx[i + 1] = idx[i + 2];
            idx[i + 2] = tmp;
        }
        return { pos, norm, uv: mesh.uv, idx };
    }

    // Embedded PNG image bufferView
    const imgBv = pushView(pngBuffer);

    // Terrain primitive
    const rhTerrain = toRightHandedGltfMesh(terrainMesh);
    const tPosAcc = pushAccessor(rhTerrain.pos, 'VEC3', 5126, 34962, true);
    const tNormAcc = pushAccessor(rhTerrain.norm, 'VEC3', 5126, 34962);
    const tUvAcc = pushAccessor(rhTerrain.uv, 'VEC2', 5126, 34962);
    const tIdxAcc = pushAccessor(rhTerrain.idx, 'SCALAR', 5123, 34963);

    const materials = [
        {
            name: 'TerrainMat',
            pbrMetallicRoughness: {
                baseColorFactor: [1, 1, 1, 1],
                baseColorTexture: { index: 0 },
                metallicFactor: 0.0,
                roughnessFactor: 0.90,
            },
        },
    ];
    const primitives = [
        {
            attributes: { POSITION: tPosAcc, NORMAL: tNormAcc, TEXCOORD_0: tUvAcc },
            indices: tIdxAcc,
            material: 0,
        },
    ];

    if (waterMesh && waterMesh.idx.length > 0) {
        const rhWater = toRightHandedGltfMesh(waterMesh);
        const wPosAcc = pushAccessor(rhWater.pos, 'VEC3', 5126, 34962, true);
        const wNormAcc = pushAccessor(rhWater.norm, 'VEC3', 5126, 34962);
        const wUvAcc = pushAccessor(rhWater.uv, 'VEC2', 5126, 34962);
        const wIdxAcc = pushAccessor(rhWater.idx, 'SCALAR', 5123, 34963);
        materials.push({
            name: 'WaterMat',
            alphaMode: 'BLEND',
            doubleSided: false,
            pbrMetallicRoughness: {
                baseColorFactor: [0.16, 0.72, 0.78, 0.76],
                metallicFactor: 0.06,
                roughnessFactor: 0.14,
            },
        });
        primitives.push({
            attributes: { POSITION: wPosAcc, NORMAL: wNormAcc, TEXCOORD_0: wUvAcc },
            indices: wIdxAcc,
            material: 1,
        });
    }

    const binBuf = Buffer.concat(binParts);
    const gltf = {
        asset: { version: '2.0', generator: 'dino-frontier-world-terrain-gen' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ name: path.basename(outPath, '.glb'), mesh: 0 }],
        meshes: [{ name: path.basename(outPath, '.glb'), primitives }],
        materials,
        samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
        images: [{ bufferView: imgBv, mimeType: 'image/png' }],
        textures: [{ sampler: 0, source: 0 }],
        bufferViews,
        accessors,
        buffers: [{ byteLength: binBuf.length }],
    };

    const jsonStr = JSON.stringify(gltf);
    let jsonBuf = Buffer.from(jsonStr, 'utf8');
    const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
    if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

    const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
    const header = Buffer.alloc(12);
    header.write('glTF', 0, 4, 'ascii');
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(totalLen, 8);

    const jsonHdr = Buffer.alloc(8);
    jsonHdr.writeUInt32LE(jsonBuf.length, 0);
    jsonHdr.write('JSON', 4, 4, 'ascii');

    const binHdr = Buffer.alloc(8);
    binHdr.writeUInt32LE(binBuf.length, 0);
    binHdr.write('BIN\0', 4, 4, 'ascii');

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, Buffer.concat([header, jsonHdr, jsonBuf, binHdr, binBuf]));
}

// ============================================================================
// 7. Adaptive Quadtree Static Physics Slabs (Exact Oriented BoxCollider3D Data)
// ============================================================================

function quatFromUpNormal(nx, ny, nz) {
    // Rotate +Y (0,1,0) to unit normal (nx,ny,nz) via shortest arc
    const dot = clamp(ny, -1, 1);
    if (dot > 0.99999) return [0, 0, 0, 1];
    if (dot < -0.99999) return [1, 0, 0, 0];
    // cross((0,1,0), (nx,ny,nz)) = (nz, 0, -nx)
    const cx = nz, cy = 0, cz = -nx;
    const s = Math.sqrt((1 + dot) * 2);
    const invS = 1 / s;
    const qx = cx * invS, qy = cy * invS, qz = cz * invS, qw = s * 0.5;
    const l = Math.hypot(qx, qy, qz, qw) || 1;
    return [qx / l, qy / l, qz / l, qw / l];
}

function buildAdaptivePhysicsSlabs(world) {
    const half = world.half;
    const slabs = []; // { x, y, z, hx, hy, hz, qx, qy, qz, qw, tag }
    const thickness = 3.5; // 3.5m thick slabs prevent high-speed tunneling
    const maxErr = 0.48;   // Subdivide if drivable terrain deviates > 48cm from fitted plane
    const minCell = 25.0;  // Finest resolution on undulating drivable slopes & roads
    const maxCell = 200.0; // Huge single slabs across flat buildable terraces!

    function subdivide(x0, z0, size) {
        const cx = x0 + size * 0.5, cz = z0 + size * 0.5;
        // Sample a 5x5 grid inside the cell to fit an exact least-squares plane y = a*dx + b*dz + c
        const N = 5;
        let sumX2 = 0, sumZ2 = 0, sumXY = 0, sumZY = 0, sumY = 0;
        const pts = [];
        for (let j = 0; j < N; j++) {
            const dz = ((j / (N - 1)) - 0.5) * size;
            for (let i = 0; i < N; i++) {
                const dx = ((i / (N - 1)) - 0.5) * size;
                const y = world.sampleHeight(cx + dx, cz + dz);
                pts.push([dx, dz, y]);
                sumX2 += dx * dx;
                sumZ2 += dz * dz;
                sumXY += dx * y;
                sumZY += dz * y;
                sumY += y;
            }
        }
        const a = sumX2 > 1e-6 ? sumXY / sumX2 : 0;
        const b = sumZ2 > 1e-6 ? sumZY / sumZ2 : 0;
        const c = sumY / pts.length;

        let err = 0;
        for (const [dx, dz, y] of pts) {
            const e = Math.abs(y - (a * dx + b * dz + c));
            if (e > err) err = e;
        }
        const maxSlope = Math.hypot(a, b);
        const centerS = world.sample(cx, cz);

        // Keep outer steep rim mountains & unplayable cliffs coarse (50m-100m), refine drivable valley & roads!
        const inOuterRim = Math.max(Math.abs(cx), Math.abs(cz)) > half * 0.80;
        const effectiveMin = inOuterRim ? 100.0 : (maxSlope > 0.60 ? 50.0 : minCell);
        const effectiveErr = inOuterRim ? 3.5 : (centerS.roadBlend > 0.15 ? 0.30 : maxErr);

        if (size > effectiveMin && (err > effectiveErr || size > maxCell)) {
            const h = size * 0.5;
            subdivide(x0, z0, h);
            subdivide(x0 + h, z0, h);
            subdivide(x0, z0 + h, h);
            subdivide(x0 + h, z0 + h, h);
            return;
        }

        // Fit plane normal: (-a, 1, -b) normalized
        const nl = Math.hypot(a, 1, b) || 1;
        const nx = -a / nl, ny = 1 / nl, nz = -b / nl;
        const [qx, qy, qz, qw] = quatFromUpNormal(nx, ny, nz);

        // Extend half-extents slightly (+0.45m) along slope so adjacent slabs overlap seamlessly (zero wheel snag!)
        const hx = (size * 0.5) * Math.sqrt(1 + a * a) + 0.45;
        const hz = (size * 0.5) * Math.sqrt(1 + b * b) + 0.45;
        const hy = thickness * 0.5;

        // Shift box center down along normal by hy so the TOP face lies exactly on the terrain plane!
        slabs.push({
            x: cx - nx * hy,
            y: c - ny * hy,
            z: cz - nz * hy,
            hx, hy, hz,
            qx, qy, qz, qw,
            tag: centerS.surface,
        });
    }

    // Subdivide in 8x8 root tiles of 200m (each cleanly divides 200 -> 100 -> 50 -> 25m!)
    const rootTiles = 8;
    const rootSize = world.spec.worldSize / rootTiles;
    for (let rz = 0; rz < rootTiles; rz++) {
        for (let rx = 0; rx < rootTiles; rx++) {
            subdivide(-half + rx * rootSize, -half + rz * rootSize, rootSize);
        }
    }

    return slabs;
}

// ============================================================================
// 7b. Standalone Multi-Material GLB Writer (Dedicated Water Planes & Horizon Skirt)
// ============================================================================

function writeSimpleGlb(outPath, primList) {
    const binParts = [];
    const bufferViews = [];
    const accessors = [];
    const materials = [];
    const primitives = [];

    function pushView(buf, target) {
        const offset = binParts.reduce((a, b) => a + b.length, 0);
        binParts.push(pad4(buf));
        const bv = { buffer: 0, byteOffset: offset, byteLength: buf.length };
        if (target !== undefined) bv.target = target;
        const idx = bufferViews.length;
        bufferViews.push(bv);
        return idx;
    }

    function pushAcc(typedArray, type, componentType, target, minMax = false) {
        const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
        const bvIdx = pushView(raw, target);
        const comps = type === 'VEC3' ? 3 : (type === 'VEC2' ? 2 : 1);
        const acc = { bufferView: bvIdx, componentType, count: typedArray.length / comps, type };
        if (minMax && comps === 3) {
            const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
            for (let i = 0; i < typedArray.length; i += 3) {
                for (let k = 0; k < 3; k++) {
                    if (typedArray[i + k] < mn[k]) mn[k] = typedArray[i + k];
                    if (typedArray[i + k] > mx[k]) mx[k] = typedArray[i + k];
                }
            }
            acc.min = mn; acc.max = mx;
        }
        const idx = accessors.length;
        accessors.push(acc);
        return idx;
    }

    for (let m = 0; m < primList.length; m++) {
        const pr = primList[m];
        if (!pr.idx || pr.idx.length === 0) continue;
        // Convert Gate LH mesh into standard Right-Handed glTF 2.0 (-X right, reversed winding)
        const rhPos = new Float32Array(pr.pos);
        const rhNorm = new Float32Array(pr.norm);
        const rhIdx = pr.idx instanceof Uint32Array ? new Uint32Array(pr.idx) : new Uint16Array(pr.idx);
        for (let i = 0; i < rhPos.length; i += 3) {
            rhPos[i] = rhPos[i] === 0 ? 0 : -rhPos[i];
            rhNorm[i] = rhNorm[i] === 0 ? 0 : -rhNorm[i];
        }
        for (let i = 0; i < rhIdx.length; i += 3) {
            const tmp = rhIdx[i + 1];
            rhIdx[i + 1] = rhIdx[i + 2];
            rhIdx[i + 2] = tmp;
        }
        const posAcc = pushAcc(rhPos, 'VEC3', 5126, 34962, true);
        const normAcc = pushAcc(rhNorm, 'VEC3', 5126, 34962);
        const uvAcc = pushAcc(pr.uv, 'VEC2', 5126, 34962);
        const idxCompType = rhIdx instanceof Uint32Array ? 5125 : 5123;
        const idxAcc = pushAcc(rhIdx, 'SCALAR', idxCompType, 34963);
        const matIdx = materials.length;
        materials.push(pr.material);
        primitives.push({
            attributes: { POSITION: posAcc, NORMAL: normAcc, TEXCOORD_0: uvAcc },
            indices: idxAcc,
            material: matIdx,
        });
    }

    const binBuf = Buffer.concat(binParts);
    const gltf = {
        asset: { version: '2.0', generator: 'dino-frontier-world-terrain-gen' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ name: path.basename(outPath, '.glb'), mesh: 0 }],
        meshes: [{ name: path.basename(outPath, '.glb'), primitives }],
        materials,
        bufferViews,
        accessors,
        buffers: [{ byteLength: binBuf.length }],
    };

    let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
    const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
    if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
    const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
    const header = Buffer.alloc(12);
    header.write('glTF', 0, 4, 'ascii');
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(totalLen, 8);
    const jsonHdr = Buffer.alloc(8);
    jsonHdr.writeUInt32LE(jsonBuf.length, 0);
    jsonHdr.write('JSON', 4, 4, 'ascii');
    const binHdr = Buffer.alloc(8);
    binHdr.writeUInt32LE(binBuf.length, 0);
    binHdr.write('BIN\0', 4, 4, 'ascii');

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, Buffer.concat([header, jsonHdr, jsonBuf, binHdr, binBuf]));
}

/**
 * Exports each waterway (spline creek or pond/lagoon) as its own dedicated, smooth water plane `.glb`!
 * Each plane extends safely beneath the sloped banks so the terrain itself clips razor-smooth organic shorelines,
 * and every water body is a standalone Mesh3D node ready for custom animated water shaders.
 */
function bakeDedicatedWaterPlanes(world, outWaterDir) {
    fs.mkdirSync(outWaterDir, { recursive: true });
    const waterFiles = [];
    const waterMat = {
        name: 'StylizedWaterMat',
        alphaMode: 'BLEND',
        doubleSided: false,
        pbrMetallicRoughness: {
            baseColorFactor: [0.12, 0.68, 0.78, 0.80],
            metallicFactor: 0.14,
            roughnessFactor: 0.10,
        },
    };

    for (const w of world.waterways) {
        const pos = [], norm = [], uv = [], idx = [];
        let centerX = 0, centerZ = 0;

        if (w.poly) {
            const pts = w.poly.pts;
            for (const p of pts) { centerX += p.x; centerZ += p.z; }
            centerX /= pts.length;
            centerZ /= pts.length;
            // Extend ribbon width +3.0m past carved channel width so edge tucks cleanly INSIDE the guaranteed +0.85m bank berm!
            const halfW = (w.width ?? 14) * 0.5 + 3.0;
            let arc = 0;
            for (let i = 0; i < pts.length; i++) {
                const p = pts[i];
                const prev = pts[Math.max(0, i - 1)];
                const next = pts[Math.min(pts.length - 1, i + 1)];
                if (i > 0) arc += Math.hypot(p.x - prev.x, p.z - prev.z);
                let tx = next.x - prev.x, tz = next.z - prev.z;
                const tl = Math.hypot(tx, tz) || 1;
                tx /= tl; tz /= tl;
                // Perpendicular right vector in XZ plane: (tz, -tx)
                const rx = tz, rz = -tx;
                const segWaterY = (w.waterYStart !== undefined && w.waterYEnd !== undefined)
                    ? lerp(w.waterYStart, w.waterYEnd, p.t)
                    : w.waterY;
                // Left edge, center, right edge (smooth UV.x = 0..1 across stream, UV.y = flow distance!)
                for (let k = -1; k <= 1; k++) {
                    const wx = p.x + rx * halfW * k;
                    const wz = p.z + rz * halfW * k;
                    pos.push(wx - centerX, segWaterY, wz - centerZ);
                    norm.push(0, 1, 0);
                    uv.push((k + 1) * 0.5, arc * 0.04);
                }
            }
            for (let i = 0; i < pts.length - 1; i++) {
                const r0 = i * 3, r1 = (i + 1) * 3;
                // CCW upward (+Y normal)
                idx.push(r0, r1, r1 + 1, r0, r1 + 1, r0 + 1);
                idx.push(r0 + 1, r1 + 1, r1 + 2, r0 + 1, r1 + 2, r0 + 2);
            }
        } else if (w.cx !== undefined) {
            centerX = w.cx;
            centerZ = w.cz;
            const segs = 40;
            const rx = w.rx + 3.5, rz = w.rz + 3.5;
            pos.push(0, w.waterY, 0);
            norm.push(0, 1, 0);
            uv.push(0.5, 0.5);
            for (let i = 0; i <= segs; i++) {
                const a = (i / segs) * Math.PI * 2;
                const ca = Math.cos(a), sa = Math.sin(a);
                pos.push(ca * rx, w.waterY, sa * rz);
                norm.push(0, 1, 0);
                uv.push(0.5 + ca * 0.5, 0.5 + sa * 0.5);
            }
            for (let i = 1; i <= segs; i++) {
                // CCW upward (+Y normal: center -> next -> cur since +Z is forward, +X is right!)
                idx.push(0, i + 1, i);
            }
        }

        const filename = `water_${w.id}.glb`;
        const fullOut = path.join(outWaterDir, filename);
        writeSimpleGlb(fullOut, [{
            pos: new Float32Array(pos),
            norm: new Float32Array(norm),
            uv: new Float32Array(uv),
            idx: new Uint16Array(idx),
            material: waterMat,
        }]);
        waterFiles.push({ id: w.id, filename, centerX, centerZ });
    }
    return waterFiles;
}

/**
 * Generates a lightweight 360° distant mountain skirt + turquoise island ocean horizon extending from
 * the outer edge of the playable terrain (half) out to 2.8x half (~2,240m) — zero world drop-off!
 */
function bakeHorizonSkirt(world, outPath) {
    const half = world.half;
    const seed = world.spec.seed ?? 4207;
    const segsPerSide = 24;
    const perimeter = [];
    // Walk perimeter CCW around the square boundary [-half, +half]
    for (let i = 0; i < segsPerSide; i++) perimeter.push([-half + (i / segsPerSide) * 2 * half, -half]);
    for (let i = 0; i < segsPerSide; i++) perimeter.push([half, -half + (i / segsPerSide) * 2 * half]);
    for (let i = 0; i < segsPerSide; i++) perimeter.push([half - (i / segsPerSide) * 2 * half, half]);
    for (let i = 0; i < segsPerSide; i++) perimeter.push([-half, half - (i / segsPerSide) * 2 * half]);
    const N = perimeter.length;

    // 4 concentric rings: 0=exact boundary match, 1=outer peak ridge, 2=foothills, 3=coastline plunge into ocean
    const ringScales = [1.0, 1.24, 1.56, 1.92];
    const mPos = [], mNorm = [], mUv = [], mIdx = [];
    for (let r = 0; r < ringScales.length; r++) {
        const sc = ringScales[r];
        for (let i = 0; i < N; i++) {
            const [bx, bz] = perimeter[i];
            const x = bx * sc, z = bz * sc;
            let y;
            if (r === 0) {
                y = world.sampleHeight(bx, bz) - 0.35; // Tuck 35cm cleanly under seam so zero cracks!
            } else if (r === 1) {
                const baseY = world.sampleHeight(bx, bz);
                const ridgeBoost = 24 + 34 * (fbm2D(x * 0.0022, z * 0.0022, 3, seed + 881) * 0.5 + 0.5);
                y = Math.max(baseY + 8, ridgeBoost);
            } else if (r === 2) {
                y = 14 + 26 * (fbm2D(x * 0.0028, z * 0.0028, 3, seed + 919) * 0.5 + 0.5);
            } else {
                y = -32;
            }
            mPos.push(x, y, z);
            mNorm.push(0, 1, 0);
            mUv.push(i / N * 8, r / (ringScales.length - 1));
        }
    }
    for (let r = 0; r < ringScales.length - 1; r++) {
        for (let i = 0; i < N; i++) {
            const iNext = (i + 1) % N;
            const a = r * N + i, b = r * N + iNext;
            const c = (r + 1) * N + i, d = (r + 1) * N + iNext;
            // Ensure outward-upward CCW winding
            mIdx.push(a, b, d, a, d, c);
        }
    }
    // Recompute smooth area-weighted normals for the distant mountain skirt
    const mPosArr = new Float32Array(mPos);
    const mNormArr = new Float32Array(mNorm.length);
    for (let t = 0; t < mIdx.length; t += 3) {
        const i0 = mIdx[t], i1 = mIdx[t + 1], i2 = mIdx[t + 2];
        const ax = mPosArr[i0 * 3], ay = mPosArr[i0 * 3 + 1], az = mPosArr[i0 * 3 + 2];
        const ex1 = mPosArr[i1 * 3] - ax, ey1 = mPosArr[i1 * 3 + 1] - ay, ez1 = mPosArr[i1 * 3 + 2] - az;
        const ex2 = mPosArr[i2 * 3] - ax, ey2 = mPosArr[i2 * 3 + 1] - ay, ez2 = mPosArr[i2 * 3 + 2] - az;
        let nx = ey1 * ez2 - ez1 * ey2, ny = ez1 * ex2 - ex1 * ez2, nz = ex1 * ey2 - ey1 * ex2;
        if (ny < 0) {
            // Flip winding if inverted
            mIdx[t + 1] = i2; mIdx[t + 2] = i1;
            nx = -nx; ny = -ny; nz = -nz;
        }
        mNormArr[i0 * 3] += nx; mNormArr[i0 * 3 + 1] += ny; mNormArr[i0 * 3 + 2] += nz;
        mNormArr[i1 * 3] += nx; mNormArr[i1 * 3 + 1] += ny; mNormArr[i1 * 3 + 2] += nz;
        mNormArr[i2 * 3] += nx; mNormArr[i2 * 3 + 1] += ny; mNormArr[i2 * 3 + 2] += nz;
    }
    for (let i = 0; i < mNormArr.length; i += 3) {
        const l = Math.hypot(mNormArr[i], mNormArr[i + 1], mNormArr[i + 2]) || 1;
        mNormArr[i] /= l; mNormArr[i + 1] /= l; mNormArr[i + 2] /= l;
    }

    // Surrounding island ocean plane (sunk well below any inland valley dip at y=-28m!)
    const oceanR = half * 3.2;
    const oY = -28.0;
    const oPos = new Float32Array([-oceanR, oY, -oceanR, oceanR, oY, -oceanR, -oceanR, oY, oceanR, oceanR, oY, oceanR]);
    const oNorm = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
    const oUv = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
    const oIdx = new Uint16Array([0, 2, 3, 0, 3, 1]);

    writeSimpleGlb(outPath, [
        {
            pos: mPosArr,
            norm: mNormArr,
            uv: new Float32Array(mUv),
            idx: new Uint16Array(mIdx),
            material: {
                name: 'DistantMountainMat',
                pbrMetallicRoughness: {
                    baseColorFactor: [0.46, 0.56, 0.44, 1.0],
                    metallicFactor: 0.0,
                    roughnessFactor: 0.94,
                },
            },
        },
        {
            pos: oPos,
            norm: oNorm,
            uv: oUv,
            idx: oIdx,
            material: {
                name: 'IslandOceanMat',
                pbrMetallicRoughness: {
                    baseColorFactor: [0.12, 0.52, 0.72, 1.0],
                    metallicFactor: 0.08,
                    roughnessFactor: 0.24,
                },
            },
        },
    ]);
}

// ============================================================================
// 8. Main Chunked World Baker Entry Point
// ============================================================================

export function bakeChunkedWorld(spec, outModelDir, outDataTsPath) {
    const world = createWorldEvaluator(spec);
    const chunkGrid = spec.chunkGrid ?? 6;
    const vertsPerChunk = spec.vertsPerChunk ?? 49;
    const texSize = spec.texSize ?? 256;
    const chunkSize = spec.worldSize / chunkGrid;
    const half = world.half;

    fs.mkdirSync(outModelDir, { recursive: true });
    const chunkFiles = [];
    let totalTris = 0;

    for (let cz = 0; cz < chunkGrid; cz++) {
        for (let cx = 0; cx < chunkGrid; cx++) {
            const x0 = -half + cx * chunkSize;
            const z0 = -half + cz * chunkSize;
            const step = chunkSize / (vertsPerChunk - 1);

            const vCount = vertsPerChunk * vertsPerChunk;
            const pos = new Float32Array(vCount * 3);
            const norm = new Float32Array(vCount * 3);
            const uv = new Float32Array(vCount * 2);

            for (let j = 0; j < vertsPerChunk; j++) {
                const lz = j * step;
                const wz = z0 + lz;
                for (let i = 0; i < vertsPerChunk; i++) {
                    const lx = i * step;
                    const wx = x0 + lx;
                    const s = world.sample(wx, wz);
                    const n = world.sampleNormal(wx, wz, step * 0.5);
                    const vi = j * vertsPerChunk + i;
                    pos[vi * 3]     = lx - chunkSize * 0.5;
                    pos[vi * 3 + 1] = s.h;
                    pos[vi * 3 + 2] = lz - chunkSize * 0.5;
                    norm[vi * 3]     = n[0];
                    norm[vi * 3 + 1] = n[1];
                    norm[vi * 3 + 2] = n[2];
                    uv[vi * 2]     = i / (vertsPerChunk - 1);
                    uv[vi * 2 + 1] = j / (vertsPerChunk - 1);
                }
            }

            // CCW upward-facing triangles (+Y normal)
            const qCount = (vertsPerChunk - 1) * (vertsPerChunk - 1);
            const idx = new Uint16Array(qCount * 6);
            let p = 0;
            for (let j = 0; j < vertsPerChunk - 1; j++) {
                for (let i = 0; i < vertsPerChunk - 1; i++) {
                    const v00 = j * vertsPerChunk + i;
                    const v10 = v00 + 1;
                    const v01 = v00 + vertsPerChunk;
                    const v11 = v01 + 1;
                    idx[p++] = v00; idx[p++] = v01; idx[p++] = v11;
                    idx[p++] = v00; idx[p++] = v11; idx[p++] = v10;
                }
            }
            totalTris += qCount * 2;

            const pngBuf = paintChunkAlbedo(world, x0, z0, chunkSize, texSize);
            const filename = `chunk_${cx}_${cz}.glb`;
            const fullOut = path.join(outModelDir, filename);
            writeChunkGlb(fullOut, { pos, norm, uv, idx }, pngBuf, null);
            chunkFiles.push({
                cx, cz,
                filename,
                centerX: x0 + chunkSize * 0.5,
                centerZ: z0 + chunkSize * 0.5,
            });
        }
    }

    // Bake dedicated smooth water planes, 360° horizon mountain skirt & POM/detail terrain shader textures!
    const waterFiles = bakeDedicatedWaterPlanes(world, path.join(outModelDir, 'water'));
    const horizonPath = path.join(outModelDir, 'horizon_skirt.glb');
    bakeHorizonSkirt(world, horizonPath);
    const shaderTextures = bakeWorldTerrainShaderTextures(world, outModelDir);

    // 1. Export EXACT 1:1 visual-mesh resolution binary heightfield (`GTHF` .bin) for native HeightfieldCollider3D.dataAsset!
    //    6 chunks * 48 cells + 1 = 289x289 vertices @ 5.5556m — bit-for-bit identical to every chunk vertex & quad diagonal!
    const binGrid = chunkGrid * (vertsPerChunk - 1) + 1;
    const binCellSize = spec.worldSize / (binGrid - 1);
    const binHeaderBytes = 20;
    const binBuf = Buffer.alloc(binHeaderBytes + binGrid * binGrid * 4);
    binBuf.writeUInt32LE(0x46485447, 0); // 'GTHF' magic
    binBuf.writeUInt32LE(binGrid, 4);
    binBuf.writeUInt32LE(binGrid, 8);
    binBuf.writeFloatLE(binCellSize, 12);
    binBuf.writeFloatLE(binCellSize, 16);
    for (let row = 0; row < binGrid; row++) {
        const z = -half + row * binCellSize;
        for (let col = 0; col < binGrid; col++) {
            const x = -half + col * binCellSize;
            const h = world.sampleHeight(x, z);
            binBuf.writeFloatLE(h, binHeaderBytes + (row * binGrid + col) * 4);
        }
    }
    const prefix = spec.assetPrefix ?? 'ranch';
    const tsPrefix = spec.tsPrefix ?? 'RANCH';
    const heightfieldBinPath = path.join(outModelDir, `${prefix}_heightfield.bin`);
    fs.writeFileSync(heightfieldBinPath, binBuf);

    // 2. Also export lightweight 129x129 wing/surface lookup & fallback heights in TS
    const hfGrid = spec.heightfieldGrid ?? 129;
    const hfCellSize = spec.worldSize / (hfGrid - 1);
    const heights = [];
    const wingCodes = [];
    const surfCodes = [];
    const wingNames = spec.wingNames ?? ['homestead', 'creek_meadow', 'red_rock_mesa', 'cypress_basin', 'caldera_paddock'];
    const surfNames = ['grass', 'dirt', 'mud', 'water', 'sand', 'gravel'];

    for (let row = 0; row < hfGrid; row++) {
        const z = -half + row * hfCellSize;
        for (let col = 0; col < hfGrid; col++) {
            const x = -half + col * hfCellSize;
            const s = world.sample(x, z);
            heights.push(Number(s.h.toFixed(2)));
            wingCodes.push(Math.max(0, wingNames.indexOf(s.wing)));
            surfCodes.push(Math.max(0, surfNames.indexOf(s.surface)));
        }
    }

    // 3. Build oriented collider segments along any impassable treeWalls (broken cleanly at passes!)
    const treeWallColliders = [];
    for (const tw of world.treeWalls) {
        const pts = tw.poly.pts;
        for (let i = 0; i < pts.length - 1; i++) {
            const a = pts[i], b = pts[i + 1];
            const mx = (a.x + b.x) * 0.5, mz = (a.z + b.z) * 0.5;
            let inPass = false;
            for (const ps of tw.passes) {
                if (Math.hypot(mx - ps.x, mz - ps.z) < (ps.radius ?? 14)) { inPass = true; break; }
            }
            if (inPass) continue;
            const segLen = Math.hypot(b.x - a.x, b.z - a.z);
            if (segLen < 1.0) continue;
            const yaw = Math.atan2(b.x - a.x, b.z - a.z);
            const my = world.sampleHeight(mx, mz);
            treeWallColliders.push({
                id: `${tw.id}_seg_${i}`,
                x: mx, y: my + 4.5, z: mz,
                yaw,
                sx: tw.colliderThickness ?? 9.5,
                sy: 11.0,
                sz: segLen + 2.5,
            });
        }
    }

    if (outDataTsPath) {
        const tsOut = `/**
 * Auto-generated by tools/world-terrain-gen.mjs — DO NOT EDIT MANUALLY.
 * Lightweight ${hfGrid}x${hfGrid} wing/surface/fallback tables paired with exact ${binGrid}x${binGrid}
 * native binary heightfield (${binCellSize.toFixed(4)}m spacing) in ${prefix}_heightfield.bin.
 */

export const ${tsPrefix}_WORLD_SIZE: number = ${spec.worldSize.toFixed(1)};
export const ${tsPrefix}_WORLD_HALF: number = ${half.toFixed(1)};
export const ${tsPrefix}_HF_GRID: number = ${hfGrid};
export const ${tsPrefix}_HF_CELL_SIZE: number = ${hfCellSize.toFixed(4)};
export const ${tsPrefix}_WING_NAMES: readonly string[] = [${wingNames.map((n) => `'${n}'`).join(', ')}];
export const ${tsPrefix}_SURFACE_NAMES: readonly string[] = [${surfNames.map((n) => `'${n}'`).join(', ')}];

// Row-major [row * cols + col] heights in meters (+X cols, +Z rows)
export const ${tsPrefix}_HEIGHTS: readonly number[] = [
    ${heights.join(',')}
];
export const ${tsPrefix}_WINGS: readonly number[] = [
    ${wingCodes.join(',')}
];
export const ${tsPrefix}_SURFACES: readonly number[] = [
    ${surfCodes.join(',')}
];
`;
        fs.mkdirSync(path.dirname(outDataTsPath), { recursive: true });
        for (let attempt = 0; attempt < 6; attempt++) {
            try {
                const tmpPath = `${outDataTsPath}.tmp`;
                fs.writeFileSync(tmpPath, tsOut, 'utf8');
                fs.renameSync(tmpPath, outDataTsPath);
                break;
            } catch (err) {
                if (attempt === 5) throw err;
                Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150 * (attempt + 1));
            }
        }
    }

    console.log(
        `Baked ${spec.name}: ${chunkFiles.length} chunks (${spec.worldSize}m x ${spec.worldSize}m, ${totalTris} terrain tris, ${waterFiles.length} dedicated water planes, ${treeWallColliders.length} tree-wall colliders, horizon skirt, ${binGrid}x${binGrid} GTHF binary heightfield @ ${binCellSize.toFixed(2)}m)`,
    );
    return { world, chunkFiles, waterFiles, horizonPath, heightfieldBinPath, binGrid, binCellSize, treeWallColliders, shaderTextures };
}
