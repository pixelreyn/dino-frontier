/**
 * Dino Frontier — M1 Smooth-Skinned Procedural Dinosaur Baker (Pass 2 Sculpt)
 *
 * Pass 2 visual refinements from model_studio turntable inspection:
 * - Seamless tucked hip/shoulder roots (zero flat top-edge seam on legs)
 * - Continuous neck -> cranium -> snout lofts (zero dark seam behind eyes)
 * - Sleeker athletic Velociraptor with longer predatory snout, dramatic feather crest & tail fan, raised sickle claws
 * - Chunky heroic Triceratops with smooth organic saddle, clean hooked ivory beak, bold frill eye-spots & bosses
 * - Graceful long-necked Gallimimus sprinter with clean curved crane neck, duck-beak & long ostrich legs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { SkinnedGlbBuilder, sampleChain, validateGlbsWithGate } from './glb-sculpt.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');
const outDir = path.join(projectRoot, 'assets', 'models', 'dinos');
const gateEngineDir = path.resolve(projectRoot, '..', 'gate-engine');

fs.mkdirSync(outDir, { recursive: true });

// ============================================================================
// Procedural Seamless 256x256 Stylized Dinosaur Hide, Scales & Horn PBR Maps!
// ============================================================================
function encodeRgbPngDino(width, height, rgb) {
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

function buildDinoPbrMaps() {
    const size = 256;
    const count = size * size;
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
    // Seamless Voronoi pebble-scale heightfield (F2 - F1 gives crisp dermal grooves + rounded scale domes!)
    const voronoiScale = (u, v, cells, seed) => {
        const fx = u * cells, fy = v * cells;
        const ix = Math.floor(fx), iy = Math.floor(fy);
        let d1 = 9.0, d2 = 9.0;
        for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
                const cx = ix + ox, cy = iy + oy;
                const px = cx + 0.18 + 0.64 * tileHash(cx, cy, cells, seed);
                const py = cy + 0.18 + 0.64 * tileHash(cx, cy, cells, seed + 59);
                const dx = px - fx, dy = py - fy;
                const dist = Math.sqrt(dx * dx + dy * dy);
                if (dist < d1) { d2 = d1; d1 = dist; }
                else if (dist < d2) { d2 = dist; }
            }
        }
        const edge = Math.min(1.0, (d2 - d1) * 2.15);
        const dome = Math.max(0.0, 1.0 - d1 * 1.15);
        return Math.min(1.0, edge * 0.62 + dome * 0.45);
    };

    const hideH = new Float32Array(count);
    const hornH = new Float32Array(count);
    const hideAlb = new Uint8Array(count * 3);
    const hideMr = new Uint8Array(count * 3);

    for (let y = 0; y < size; y++) {
        const v = y / size;
        for (let x = 0; x < size; x++) {
            const u = x / size;
            const i = y * size + x;
            const macroScale = voronoiScale(u, v, 14, 17);
            const microScale = voronoiScale(u, v, 28, 73);
            const wrinkle = Math.sin(v * Math.PI * 10.0 + (tileNoise(u, v, 6, 131) - 0.5) * 1.8) * 0.5 + 0.5;
            const mottle = tileNoise(u, v, 6, 191) * 0.55 + tileNoise(u, v, 12, 227) * 0.30 + tileNoise(u, v, 24, 263) * 0.15;

            const h = Math.max(0.0, Math.min(1.0, macroScale * 0.56 + microScale * 0.28 + wrinkle * 0.16));
            hideH[i] = h;

            // Organic mottled hide albedo (multiplied by baseColorFactor: dark dermal grooves, warm sunlit scale crowns, subtle spots!)
            const spot = mottle > 0.64 ? (mottle - 0.64) * 0.42 : 0.0;
            const shade = Math.max(0.68, Math.min(1.0, 0.78 + h * 0.20 + (mottle - 0.5) * 0.18 - spot));
            const warm = Math.max(0.0, (h - 0.55) * 0.08);
            const o = i * 3;
            hideAlb[o]     = Math.max(0, Math.min(255, Math.round((shade + warm) * 255)));
            hideAlb[o + 1] = Math.max(0, Math.min(255, Math.round((shade + warm * 0.5) * 255)));
            hideAlb[o + 2] = Math.max(0, Math.min(255, Math.round((shade - warm * 0.4) * 255)));

            // glTF metallicRoughness: G = roughness (satin scale tops 0.44 -> matte crevices 0.80), B = metallic (0)
            const rough = Math.max(0.38, Math.min(0.86, 0.80 - h * 0.34));
            hideMr[o]     = 255;
            hideMr[o + 1] = Math.round(rough * 255);
            hideMr[o + 2] = 0;

            // Striated keratin horn & beak growth rings
            const ring = Math.sin(v * Math.PI * 22.0 + tileNoise(u, v, 8, 311) * 1.4) * 0.5 + 0.5;
            const fiber = tileNoise(u, v * 0.25, 24, 347);
            hornH[i] = Math.max(0.0, Math.min(1.0, ring * 0.65 + fiber * 0.35));
        }
    }

    const heightToNormalPng = (hBuf, strength) => {
        const nRgb = new Uint8Array(count * 3);
        for (let y = 0; y < size; y++) {
            const ym = (y - 1 + size) % size;
            const yp = (y + 1) % size;
            for (let x = 0; x < size; x++) {
                const xm = (x - 1 + size) % size;
                const xp = (x + 1) % size;
                const dx = (hBuf[y * size + xp] - hBuf[y * size + xm]) * strength;
                const dy = (hBuf[yp * size + x] - hBuf[ym * size + x]) * strength;
                let nx = -dx, ny = -dy, nz = 1.0;
                const len = Math.hypot(nx, ny, nz) || 1.0;
                nx /= len; ny /= len; nz /= len;
                const o = (y * size + x) * 3;
                nRgb[o]     = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
                nRgb[o + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
                nRgb[o + 2] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
            }
        }
        return encodeRgbPngDino(size, size, nRgb);
    };

    return {
        hideAlbedoPng: encodeRgbPngDino(size, size, hideAlb),
        hideNormalPng: heightToNormalPng(hideH, 2.8),
        hideMrPng: encodeRgbPngDino(size, size, hideMr),
        hornNormalPng: heightToNormalPng(hornH, 2.2),
    };
}

const DINO_MAPS = buildDinoPbrMaps();

const DINO_PALETTE = {
    // Velociraptor — vibrant jungle teal, golden cream belly, deep forest stripes, coral-gold feathers
    RaptorBody:   { baseColor: [0.18, 0.62, 0.48, 1.0], metallic: 0.0, roughness: 0.92, baseColorPng: DINO_MAPS.hideAlbedoPng, normalPng: DINO_MAPS.hideNormalPng, normalScale: 0.95, mrPng: DINO_MAPS.hideMrPng, uvScaleU: 2.5, uvScaleV: 4.5 },
    RaptorBelly:  { baseColor: [0.96, 0.91, 0.72, 1.0], metallic: 0.0, roughness: 0.95, baseColorPng: DINO_MAPS.hideAlbedoPng, normalPng: DINO_MAPS.hideNormalPng, normalScale: 0.70, mrPng: DINO_MAPS.hideMrPng, uvScaleU: 2.5, uvScaleV: 4.5 },
    RaptorStripe: { baseColor: [0.09, 0.32, 0.27, 1.0], metallic: 0.0, roughness: 0.90, baseColorPng: DINO_MAPS.hideAlbedoPng, normalPng: DINO_MAPS.hideNormalPng, normalScale: 1.05, mrPng: DINO_MAPS.hideMrPng, uvScaleU: 2.5, uvScaleV: 4.5 },
    RaptorPlume:  { baseColor: [0.96, 0.42, 0.20, 1.0], metallic: 0.0, roughness: 0.48, doubleSided: true },

    // Triceratops — warm sunlit terracotta-amber, sand cream belly, deep rust saddle & frill spots
    TrikeBody:    { baseColor: [0.82, 0.46, 0.25, 1.0], metallic: 0.0, roughness: 0.95, baseColorPng: DINO_MAPS.hideAlbedoPng, normalPng: DINO_MAPS.hideNormalPng, normalScale: 1.15, mrPng: DINO_MAPS.hideMrPng, uvScaleU: 3.0, uvScaleV: 5.0 },
    TrikeBelly:   { baseColor: [0.96, 0.88, 0.72, 1.0], metallic: 0.0, roughness: 0.96, baseColorPng: DINO_MAPS.hideAlbedoPng, normalPng: DINO_MAPS.hideNormalPng, normalScale: 0.85, mrPng: DINO_MAPS.hideMrPng, uvScaleU: 3.0, uvScaleV: 5.0 },
    TrikeAccent:  { baseColor: [0.50, 0.22, 0.14, 1.0], metallic: 0.0, roughness: 0.92, baseColorPng: DINO_MAPS.hideAlbedoPng, normalPng: DINO_MAPS.hideNormalPng, normalScale: 1.20, mrPng: DINO_MAPS.hideMrPng, uvScaleU: 3.0, uvScaleV: 5.0 },
    TrikeFrill:   { baseColor: [0.92, 0.60, 0.27, 1.0], metallic: 0.0, roughness: 0.92, baseColorPng: DINO_MAPS.hideAlbedoPng, normalPng: DINO_MAPS.hideNormalPng, normalScale: 1.10, mrPng: DINO_MAPS.hideMrPng, uvScaleU: 2.5, uvScaleV: 2.5 },

    // Gallimimus — sunlit ochre-gold, bright cream belly, warm russet markings
    GalliBody:    { baseColor: [0.94, 0.73, 0.30, 1.0], metallic: 0.0, roughness: 0.90, baseColorPng: DINO_MAPS.hideAlbedoPng, normalPng: DINO_MAPS.hideNormalPng, normalScale: 0.95, mrPng: DINO_MAPS.hideMrPng, uvScaleU: 2.5, uvScaleV: 4.5 },
    GalliBelly:   { baseColor: [0.98, 0.94, 0.82, 1.0], metallic: 0.0, roughness: 0.94, baseColorPng: DINO_MAPS.hideAlbedoPng, normalPng: DINO_MAPS.hideNormalPng, normalScale: 0.65, mrPng: DINO_MAPS.hideMrPng, uvScaleU: 2.5, uvScaleV: 4.5 },
    GalliStripe:  { baseColor: [0.74, 0.34, 0.17, 1.0], metallic: 0.0, roughness: 0.88, baseColorPng: DINO_MAPS.hideAlbedoPng, normalPng: DINO_MAPS.hideNormalPng, normalScale: 1.05, mrPng: DINO_MAPS.hideMrPng, uvScaleU: 2.5, uvScaleV: 4.5 },
    BeakWarm:     { baseColor: [0.46, 0.28, 0.15, 1.0], metallic: 0.04, roughness: 0.42, normalPng: DINO_MAPS.hornNormalPng, normalScale: 0.65, uvScale: 2.0 },

    // Shared organic accents
    IvoryHorn:    { baseColor: [0.96, 0.92, 0.82, 1.0], metallic: 0.05, roughness: 0.36, normalPng: DINO_MAPS.hornNormalPng, normalScale: 0.85, uvScale: 2.2 },
    ClawDark:     { baseColor: [0.16, 0.14, 0.14, 1.0], metallic: 0.12, roughness: 0.36, normalPng: DINO_MAPS.hornNormalPng, normalScale: 0.60, uvScale: 2.0 },
    MouthPink:    { baseColor: [0.80, 0.34, 0.36, 1.0], metallic: 0.0, roughness: 0.46 },
    EyeAmber:     { baseColor: [0.99, 0.76, 0.14, 1.0], metallic: 0.05, roughness: 0.16 },
    EyeGold:      { baseColor: [0.98, 0.88, 0.30, 1.0], metallic: 0.05, roughness: 0.16 },
    EyePupil:     { baseColor: [0.05, 0.06, 0.07, 1.0], metallic: 0.10, roughness: 0.10 },
    EyeCatch:     { baseColor: [1.0, 1.0, 1.0, 1.0], metallic: 0.0, roughness: 0.05, emissive: [0.95, 0.95, 0.95], emissiveStrength: 1.4 },
};

function chainWeights(chain, t) {
    const n = chain.length;
    if (n === 1) return [[chain[0], 1.0]];
    const scaled = Math.max(0, Math.min(1, t)) * (n - 1);
    const i = Math.min(n - 2, Math.floor(scaled));
    const u = scaled - i;
    if (u < 0.02) return [[chain[i], 1.0]];
    if (u > 0.98) return [[chain[i + 1], 1.0]];
    return [[chain[i], 1 - u], [chain[i + 1], u]];
}

/** Smooth digitigrade theropod leg with tucked hip socket (zero flat seam!) + integrated foot & 3 clawed toes at y=0. */
function addTheropodLeg(g, side, prefix, cfg) {
    const sx = side;
    const hipIn = [sx * (cfg.hipX * 0.68), cfg.hipY + 0.16, cfg.hipZ - 0.08];
    const hip = [sx * cfg.hipX, cfg.hipY, cfg.hipZ];
    const knee = [sx * cfg.kneeX, cfg.kneeY, cfg.kneeZ];
    const ankle = [sx * cfg.ankleX, cfg.ankleY, cfg.ankleZ];
    const foot = [sx * cfg.footX, cfg.footY, cfg.footZ];

    const bUp = `${prefix}.upper`;
    const bLo = `${prefix}.lower`;
    const bFt = `${prefix}.foot`;

    const legPts = [hipIn, hip, knee, ankle, [foot[0], cfg.toeR * 1.05, foot[2] + 0.01]];
    const legRings = [];
    const steps = 16;
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const pos = sampleChain(legPts, t);
        let rx, ry;
        if (t < 0.18) {
            // Smoothly emerge from inside torso with gentle curvature (zero self-folding!)
            const u = t / 0.18;
            rx = cfg.thighRx * (0.36 + 0.64 * u);
            ry = cfg.thighRy * (0.36 + 0.64 * u);
        } else if (t < 0.44) {
            const u = (t - 0.18) / 0.26;
            rx = cfg.thighRx * (1.0 - 0.42 * u);
            ry = cfg.thighRy * (1.0 - 0.45 * u);
        } else if (t < 0.82) {
            const u = (t - 0.44) / 0.38;
            rx = cfg.thighRx * 0.58 * (1.0 - 0.48 * u);
            ry = cfg.thighRy * 0.55 * (1.0 - 0.48 * u);
        } else {
            // Smooth organic bird-like metatarsal taper into rounded heel (NOT a flat cylinder!)
            const u = (t - 0.82) / 0.18;
            rx = cfg.ankleR * (0.96 - 0.10 * u);
            ry = cfg.ankleR * (1.02 - 0.08 * u);
        }
        const bw = t < 0.48
            ? chainWeights([bUp, bLo], t / 0.48)
            : chainWeights([bLo, bFt], (t - 0.48) / 0.52);
        legRings.push({ pos, rx, ry, bw, upHint: [0, 0, 1] });
    }
    g.addSmoothLoft(legRings, cfg.bodyMat, {
        segs: 12,
        capStart: true,
        capEnd: true,
        endCapDepth: cfg.toeR * 0.88,
        faceMatFn: (ri, si, segs) => {
            if (cfg.stripeMat && ri >= 3 && ri <= 6 && (si <= 2 || si >= segs - 2)) return cfg.stripeMat;
            return cfg.bodyMat;
        },
    });

    // Subtle rear dewclaw / hallux spur behind the rounded heel + 3 fanned toes rooted cleanly inside foot
    g.addSmoothLoft([
        { pos: [foot[0], cfg.toeR * 1.35, foot[2] - cfg.ankleR * 0.4], rx: cfg.toeR * 0.55, ry: cfg.toeR * 0.55, bw: [[bFt, 1.0]] },
        { pos: [foot[0] - sx * 0.01, cfg.toeR * 0.95, foot[2] - cfg.ankleR * 1.45], rx: cfg.toeR * 0.34, ry: cfg.toeR * 0.34, bw: [[bFt, 1.0]] },
    ], cfg.bodyMat, { segs: 7, capStart: true, capEnd: true });
    g.addCurvedHorn([
        [foot[0] - sx * 0.01, cfg.toeR * 0.95, foot[2] - cfg.ankleR * 1.45],
        [foot[0] - sx * 0.01, cfg.toeR * 0.45, foot[2] - cfg.ankleR * 2.05],
    ], cfg.toeR * 0.30, 0.006, cfg.clawMat, [[bFt, 1.0]], 5);

    const toeAngles = [-0.32, 0.0, 0.32];
    const toeLens = [cfg.toeLen * 0.82, cfg.toeLen * 1.08, cfg.toeLen * 0.84];
    for (let ti = 0; ti < 3; ti++) {
        const yaw = toeAngles[ti] * sx;
        const len = toeLens[ti];
        const dx = Math.sin(yaw), dz = Math.cos(yaw);
        const r = cfg.toeR;
        const isSickle = cfg.sickleClaw && ti === 0;

        const p0 = [foot[0] + dx * r * 0.15, r * 0.96, foot[2] + dz * r * 0.15];
        const p1 = [foot[0] + dx * len * 0.55, isSickle ? r * 1.65 : r * 0.78, foot[2] + dz * len * 0.55];
        const p2 = [foot[0] + dx * len, isSickle ? r * 2.40 : r * 0.62, foot[2] + dz * len];

        g.addSmoothLoft([
            { pos: p0, rx: r * 0.96, ry: r * 0.88, bw: [[bFt, 1.0]] },
            { pos: p1, rx: r * 0.82, ry: r * 0.74, bw: [[bFt, 1.0]] },
            { pos: p2, rx: r * 0.58, ry: r * 0.54, bw: [[bFt, 1.0]] },
        ], cfg.bodyMat, { segs: 8, capStart: true, capEnd: true });

        const clawPts = isSickle
            ? [
                p2,
                [p2[0] + dx * len * 0.38, p2[1] + r * 0.85, p2[2] + dz * len * 0.38],
                [p2[0] + dx * len * 0.62, p2[1] - r * 0.45, p2[2] + dz * len * 0.62],
                [p2[0] + dx * len * 0.44, r * 0.42, p2[2] + dz * len * 0.44],
            ]
            : [
                p2,
                [p2[0] + dx * len * 0.26, p2[1] + r * 0.08, p2[2] + dz * len * 0.26],
                [p2[0] + dx * len * 0.42, 0.014, p2[2] + dz * len * 0.42],
            ];
        g.addCurvedHorn(clawPts, r * (isSickle ? 0.72 : 0.50), 0.008, cfg.clawMat, [[bFt, 1.0]], 7);
    }
}

function addTheropodArm(g, side, prefix, cfg) {
    const sx = side;
    const bUp = `${prefix}.upper`;
    const bLo = `${prefix}.lower`;
    const pIn = [sx * (cfg.shX * 0.55), cfg.shY + 0.02, cfg.shZ];
    const p0 = [sx * cfg.shX, cfg.shY, cfg.shZ];
    const p1 = [sx * (cfg.shX + 0.04), cfg.shY - cfg.upLen * 0.86, cfg.shZ - cfg.upLen * 0.32];
    const p2 = [sx * (cfg.shX + 0.02), cfg.shY - cfg.upLen * 0.92 - cfg.loLen * 0.50, cfg.shZ + cfg.loLen * 0.68];

    const armRings = [];
    for (let i = 0; i <= 8; i++) {
        const t = i / 8;
        const pos = sampleChain([pIn, p0, p1, p2], t);
        const r = cfg.armR * (t < 0.15 ? 0.75 : 1.10 - 0.50 * t);
        const bw = t < 0.5 ? chainWeights([bUp, bLo], t * 2) : [[bLo, 1.0]];
        armRings.push({ pos, rx: r, ry: r * 1.1, bw });
    }
    g.addSmoothLoft(armRings, cfg.bodyMat, { segs: 8, capStart: false, capEnd: true });

    if (cfg.plumeMat) {
        for (let fi = 0; fi < 3; fi++) {
            const t = 0.50 + fi * 0.20;
            const fp = sampleChain([pIn, p0, p1, p2], t);
            g.addCurvedHorn([
                fp,
                [fp[0] + sx * 0.02, fp[1] - 0.07, fp[2] - 0.07],
                [fp[0] + sx * 0.04, fp[1] - 0.12, fp[2] - 0.16],
            ], 0.032, 0.005, cfg.plumeMat, [[bLo, 1.0]], 6);
        }
    }

    for (let ci = -1; ci <= 1; ci++) {
        const ox = ci * 0.022;
        g.addCurvedHorn([
            [p2[0] + ox, p2[1], p2[2]],
            [p2[0] + ox, p2[1] - 0.05, p2[2] + 0.055],
            [p2[0] + ox, p2[1] - 0.10, p2[2] + 0.02],
        ], cfg.armR * 0.34, 0.006, cfg.clawMat, [[bLo, 1.0]], 5);
    }
}

// ============================================================================
// 1. VELOCIRAPTOR (~3.3m long, ~1.58m tall) — Sleek Athletic Pack Hunter
// ============================================================================
function buildVelociraptor() {
    const g = new SkinnedGlbBuilder('Velociraptor', DINO_PALETTE);

    g.addBone('root', null, [0, 0, 0]);
    g.addBone('hips', 'root', [0, 0.98, -0.05]);
    g.addBone('spine.01', 'hips', [0, 1.03, 0.28]);
    g.addBone('spine.02', 'spine.01', [0, 1.10, 0.60]);
    g.addBone('neck.01', 'spine.02', [0, 1.26, 0.80]);
    g.addBone('neck.02', 'neck.01', [0, 1.44, 0.94]);
    g.addBone('head', 'neck.02', [0, 1.48, 1.12]);
    g.addBone('jaw', 'head', [0, 1.38, 1.18]);
    g.addBone('crest.01', 'head', [0, 1.58, 1.02]);

    g.addBone('tail.01', 'hips', [0, 0.99, -0.46]);
    g.addBone('tail.02', 'tail.01', [0, 1.03, -0.96]);
    g.addBone('tail.03', 'tail.02', [0, 1.07, -1.48]);
    g.addBone('tail.04', 'tail.03', [0, 1.09, -2.02]);

    for (const [tag, sx] of [['L', -1], ['R', 1]]) {
        g.addBone(`hind.${tag}.upper`, 'hips', [sx * 0.20, 0.96, -0.05]);
        g.addBone(`hind.${tag}.lower`, `hind.${tag}.upper`, [sx * 0.22, 0.56, 0.16]);
        g.addBone(`hind.${tag}.foot`, `hind.${tag}.lower`, [sx * 0.20, 0.04, 0.06]);

        g.addBone(`fore.${tag}.upper`, 'spine.02', [sx * 0.19, 0.98, 0.56]);
        g.addBone(`fore.${tag}.lower`, `fore.${tag}.upper`, [sx * 0.21, 0.74, 0.50]);
    }

    // SINGLE seamless loft from tail tip -> sleek athletic torso -> S-curved neck -> predatory snout tip!
    // Eliminates the dark neck/head seam completely!
    const fullSpine = [
        { pos: [0, 1.07, -2.14], rx: 0.026, ry: 0.032, bw: [['tail.04', 1.0]] },
        { pos: [0, 1.08, -1.70], rx: 0.052, ry: 0.064, bw: [['tail.03', 0.4], ['tail.04', 0.6]] },
        { pos: [0, 1.05, -1.22], rx: 0.082, ry: 0.102, bw: [['tail.02', 0.5], ['tail.03', 0.5]] },
        { pos: [0, 1.01, -0.76], rx: 0.125, ry: 0.158, bw: [['tail.01', 0.7], ['tail.02', 0.3]] },
        { pos: [0, 0.98, -0.36], rx: 0.185, ry: 0.225, bw: [['hips', 0.6], ['tail.01', 0.4]] },
        { pos: [0, 0.99, -0.02], rx: 0.225, ry: 0.265, botScale: 1.08, bw: [['hips', 1.0]] },
        { pos: [0, 1.02,  0.30], rx: 0.195, ry: 0.235, botScale: 1.12, bw: [['spine.01', 1.0]] },
        { pos: [0, 1.09,  0.58], rx: 0.210, ry: 0.245, botScale: 1.04, bw: [['spine.02', 1.0]] },
        { pos: [0, 1.22,  0.76], rx: 0.135, ry: 0.165, bw: [['spine.02', 0.4], ['neck.01', 0.6]] },
        { pos: [0, 1.37,  0.86], rx: 0.110, ry: 0.135, bw: [['neck.01', 0.5], ['neck.02', 0.5]] },
        { pos: [0, 1.48,  0.97], rx: 0.125, ry: 0.145, bw: [['neck.02', 0.4], ['head', 0.6]] },
        { pos: [0, 1.52,  1.14], rx: 0.155, ry: 0.150, topScale: 1.05, flatBot: 0.35, bw: [['head', 1.0]] },
        { pos: [0, 1.50,  1.34], rx: 0.125, ry: 0.115, flatBot: 0.48, bw: [['head', 1.0]] },
        { pos: [0, 1.47,  1.56], rx: 0.088, ry: 0.084, flatBot: 0.55, bw: [['head', 1.0]] },
        { pos: [0, 1.45,  1.72], rx: 0.058, ry: 0.058, flatBot: 0.52, bw: [['head', 1.0]] },
    ];
    g.addSmoothLoft(fullSpine, 'RaptorBody', {
        segs: 16,
        capStart: true,
        capEnd: true,
        endCapDepth: 0.05,
        faceMatFn: (ri, si, segs) => {
            const ca = Math.cos((si / segs) * Math.PI * 2);
            if (ri >= 11 && ca < -0.52) return 'MouthPink';
            if (ca < -0.35 && ri >= 2 && ri < 11) return 'RaptorBelly';
            if (ca > 0.38 && (ri === 2 || ri === 4 || ri === 6 || ri === 8 || ri === 11)) return 'RaptorStripe';
            return 'RaptorBody';
        },
    });

    // Sleek lower jaw extending cleanly back into the cheek/skull hinge (solid back of mouth!)
    g.addSmoothLoft([
        { pos: [0, 1.46, 0.99], rx: 0.115, ry: 0.088, bw: [['head', 0.65], ['jaw', 0.35]] },
        { pos: [0, 1.41, 1.15], rx: 0.122, ry: 0.072, bw: [['jaw', 1.0]] },
        { pos: [0, 1.385, 1.40], rx: 0.090, ry: 0.054, bw: [['jaw', 1.0]] },
        { pos: [0, 1.385, 1.66], rx: 0.054, ry: 0.040, bw: [['jaw', 1.0]] },
    ], 'RaptorBelly', {
        segs: 12,
        capStart: true,
        capEnd: true,
        endCapDepth: 0.04,
        faceMatFn: (ri, si, segs) => {
            const ca = Math.cos((si / segs) * Math.PI * 2);
            if (ri === 0) return 'RaptorBody';
            return ca > 0.38 ? 'MouthPink' : 'RaptorBelly';
        },
    });

    // Ivory teeth rooted snugly inside the upper snout gumline along the exact snout taper!
    for (const sx of [-1, 1]) {
        for (let ti = 0; ti < 5; ti++) {
            const u = ti / 4; // 0 (back of snout z=1.34) .. 1 (front of snout z=1.64)
            const z = 1.34 + u * 0.30;
            // Match fullSpine snout rings: z=1.34 (y=1.50, rx=0.125, ry=0.115, flatBot=0.48) -> z=1.64 (y=1.46, rx=0.073, ry=0.071, flatBot=0.53)
            const snoutY = 1.50 - u * 0.04;
            const snoutRx = 0.125 - u * 0.052;
            const snoutRy = 0.115 - u * 0.044;
            const flatBot = 0.48 + u * 0.05;
            const gumY = snoutY - snoutRy * (1 - flatBot); // exact underside of upper snout
            const x = sx * (snoutRx * 0.70);
            const toothLen = 0.042 - u * 0.010;
            g.addCurvedHorn([
                [x, gumY + 0.022, z],                // rooted well inside upper jaw!
                [x, gumY - toothLen, z - 0.006],     // crisp conical tip pointing cleanly into mouth
            ], 0.013 - u * 0.002, 0.0025, 'IvoryHorn', [['head', 1.0]], 5);
        }
        g.addStylizedEye([sx * 0.128, 1.54, 1.24], 0.046, sx, 'EyeAmber', 'EyePupil', 'EyeCatch', [['head', 1.0]]);
        g.addCurvedHorn([
            [sx * 0.11, 1.60, 1.16],
            [sx * 0.125, 1.61, 1.26],
            [sx * 0.095, 1.58, 1.36],
        ], 0.028, 0.010, 'RaptorStripe', [['head', 1.0]], 6);
    }

    // Bold sweeping coral feather crest arching gracefully back off the crown!
    for (let fi = 0; fi < 5; fi++) {
        const ang = (fi - 2) * 0.16;
        const len = 0.46 - Math.abs(fi - 2) * 0.06;
        g.addCurvedHorn([
            [Math.sin(ang) * 0.05, 1.60, 1.12],
            [Math.sin(ang) * 0.11, 1.74 - Math.abs(fi - 2) * 0.02, 1.12 - len * 0.52],
            [Math.sin(ang) * 0.16, 1.70 - Math.abs(fi - 2) * 0.04, 1.12 - len],
        ], 0.040, 0.006, 'RaptorPlume', [['crest.01', 1.0]], 6);
    }

    // Lush feathered tail plume fan!
    for (const sx of [-1, 1]) {
        for (let fi = 0; fi < 4; fi++) {
            const z0 = -1.66 - fi * 0.13;
            g.addCurvedHorn([
                [sx * 0.025, 1.08, z0],
                [sx * (0.16 + fi * 0.02), 1.09, z0 - 0.14],
                [sx * (0.20 + fi * 0.01), 1.08, z0 - 0.28],
            ], 0.038, 0.006, 'RaptorPlume', [['tail.04', 1.0]], 6);
        }
    }

    for (const [tag, sx] of [['L', -1], ['R', 1]]) {
        addTheropodLeg(g, sx, `hind.${tag}`, {
            hipX: 0.21, hipY: 0.96, hipZ: -0.05,
            kneeX: 0.23, kneeY: 0.56, kneeZ: 0.16,
            ankleX: 0.21, ankleY: 0.28, ankleZ: -0.10,
            footX: 0.20, footY: 0.0, footZ: 0.06,
            thighRx: 0.138, thighRy: 0.205, ankleR: 0.048,
            toeLen: 0.30, toeR: 0.036, sickleClaw: true,
            bodyMat: 'RaptorBody', stripeMat: 'RaptorStripe', clawMat: 'ClawDark',
        });
        addTheropodArm(g, sx, `fore.${tag}`, {
            shX: 0.20, shY: 0.96, shZ: 0.56,
            upLen: 0.28, loLen: 0.26, armR: 0.048,
            bodyMat: 'RaptorBody', plumeMat: 'RaptorPlume', clawMat: 'ClawDark',
        });
    }

    return g.toGlbBuffer();
}

// ============================================================================
// 2. TRICERATOPS (~5.1m long, ~2.4m tall) — Heroic Armored Charger
// ============================================================================
function buildTriceratops() {
    const g = new SkinnedGlbBuilder('Triceratops', DINO_PALETTE);

    g.addBone('root', null, [0, 0, 0]);
    g.addBone('hips', 'root', [0, 1.24, -0.58]);
    g.addBone('spine.01', 'hips', [0, 1.38, 0.08]);
    g.addBone('spine.02', 'spine.01', [0, 1.34, 0.78]);
    g.addBone('neck.01', 'spine.02', [0, 1.30, 1.18]);
    g.addBone('head', 'neck.01', [0, 1.30, 1.56]);
    g.addBone('jaw', 'head', [0, 1.04, 1.72]);
    g.addBone('crest.01', 'head', [0, 1.72, 1.34]);

    g.addBone('tail.01', 'hips', [0, 1.14, -1.24]);
    g.addBone('tail.02', 'tail.01', [0, 0.96, -1.88]);
    g.addBone('tail.03', 'tail.02', [0, 0.80, -2.44]);

    for (const [tag, sx] of [['L', -1], ['R', 1]]) {
        g.addBone(`hind.${tag}.upper`, 'hips', [sx * 0.56, 1.12, -0.64]);
        g.addBone(`hind.${tag}.lower`, `hind.${tag}.upper`, [sx * 0.60, 0.58, -0.68]);
        g.addBone(`hind.${tag}.foot`, `hind.${tag}.lower`, [sx * 0.58, 0.08, -0.62]);

        g.addBone(`fore.${tag}.upper`, 'spine.02', [sx * 0.54, 1.04, 0.72]);
        g.addBone(`fore.${tag}.lower`, `fore.${tag}.upper`, [sx * 0.60, 0.52, 0.68]);
        g.addBone(`fore.${tag}.foot`, `fore.${tag}.lower`, [sx * 0.58, 0.08, 0.74]);
    }

    // SINGLE seamless barrel-chested loft from tail tip -> heavy torso -> neck -> skull -> hooked ivory beak!
    const fullTrike = [
        { pos: [0, 0.74, -2.62], rx: 0.055, ry: 0.055, bw: [['tail.03', 1.0]] },
        { pos: [0, 0.86, -2.18], rx: 0.14, ry: 0.15, bw: [['tail.02', 0.4], ['tail.03', 0.6]] },
        { pos: [0, 1.02, -1.66], rx: 0.25, ry: 0.28, bw: [['tail.01', 0.5], ['tail.02', 0.5]] },
        { pos: [0, 1.18, -1.12], rx: 0.42, ry: 0.45, bw: [['hips', 0.5], ['tail.01', 0.5]] },
        { pos: [0, 1.32, -0.58], rx: 0.66, ry: 0.68, topScale: 1.08, botScale: 1.05, bw: [['hips', 1.0]] },
        { pos: [0, 1.44,  0.05], rx: 0.78, ry: 0.78, topScale: 1.12, botScale: 1.10, bw: [['spine.01', 1.0]] },
        { pos: [0, 1.38,  0.68], rx: 0.70, ry: 0.70, topScale: 1.06, botScale: 1.06, bw: [['spine.02', 1.0]] },
        { pos: [0, 1.32,  1.16], rx: 0.48, ry: 0.50, bw: [['neck.01', 1.0]] },
        { pos: [0, 1.32,  1.52], rx: 0.46, ry: 0.44, topScale: 1.04, flatBot: 0.25, bw: [['head', 1.0]] },
        { pos: [0, 1.24,  1.90], rx: 0.35, ry: 0.35, flatBot: 0.35, bw: [['head', 1.0]] },
        { pos: [0, 1.15,  2.22], rx: 0.22, ry: 0.25, pinchTop: 0.30, flatBot: 0.45, bw: [['head', 1.0]] },
        { pos: [0, 1.02,  2.46], rx: 0.11, ry: 0.14, pinchTop: 0.40, capMat: 'IvoryHorn', bw: [['head', 1.0]] },
    ];
    g.addSmoothLoft(fullTrike, 'TrikeBody', {
        segs: 18,
        capStart: true,
        capEnd: true,
        endCapDepth: 0.14,
        faceMatFn: (ri, si, segs) => {
            if (ri >= 10) return 'IvoryHorn'; // clean hooked ivory parrot-beak all the way to the tip!
            const ca = Math.cos((si / segs) * Math.PI * 2);
            if (ca < -0.35 && ri >= 2 && ri < 10) return 'TrikeBelly';
            if (ca > 0.56 && (ri === 4 || ri === 5)) return 'TrikeAccent';
            return 'TrikeBody';
        },
    });

    // Lower jaw seated cleanly into the cheek hinge (watertight start & end caps!)
    g.addSmoothLoft([
        { pos: [0, 1.14, 1.42], rx: 0.30, ry: 0.18, bw: [['head', 0.6], ['jaw', 0.4]] },
        { pos: [0, 1.05, 1.64], rx: 0.26, ry: 0.14, bw: [['jaw', 1.0]] },
        { pos: [0, 1.01, 1.98], rx: 0.20, ry: 0.11, bw: [['jaw', 1.0]] },
        { pos: [0, 0.99, 2.28], rx: 0.11, ry: 0.08, capMat: 'IvoryHorn', bw: [['jaw', 1.0]] },
    ], 'TrikeBelly', {
        segs: 12,
        capStart: true,
        capEnd: true,
        faceMatFn: (ri) => (ri === 0 ? 'TrikeBody' : (ri >= 2 ? 'IvoryHorn' : 'TrikeBelly')),
    });

    // Iconic scalloped sweeping frill + ivory bosses seated cleanly on rim midpoints + bold eye-spot medallions
    const frillSegs = 12;
    const frillBw = [['head', 0.78], ['crest.01', 0.22]];
    const innerRing = [], midRing = [], outerRing = [];
    for (let i = 0; i <= frillSegs; i++) {
        const u = i / frillSegs;
        const ang = (u - 0.5) * Math.PI * 1.18;
        const sa = Math.sin(ang), ca = Math.cos(ang);
        const rad = 1.08 + 0.12 * ca;
        const xIn = sa * 0.38, yIn = 1.32 + ca * 0.34, zIn = 1.48 - ca * 0.10;
        const xMid = sa * (rad * 0.72), yMid = 1.40 + ca * (rad * 0.76), zMid = 1.36 - ca * 0.36;
        const xOut = sa * rad, yOut = 1.42 + ca * (rad * 1.02), zOut = 1.26 - ca * 0.58;
        innerRing.push([xIn, yIn, zIn]);
        midRing.push([xMid, yMid, zMid]);
        outerRing.push([xOut, yOut, zOut]);
    }
    // Place ivory bosses at the center of each outer rim segment (recessed slightly into the rim so ZERO spikes hang off corners!)
    for (let i = 0; i < frillSegs; i++) {
        const c0 = outerRing[i], c1 = outerRing[i + 1];
        const m0 = midRing[i], m1 = midRing[i + 1];
        const mx = (c0[0] + c1[0]) * 0.5;
        const my = (c0[1] + c1[1]) * 0.5;
        const mz = (c0[2] + c1[2]) * 0.5;
        const bx = (m0[0] + m1[0]) * 0.5;
        const by = (m0[1] + m1[1]) * 0.5;
        const bz = (m0[2] + m1[2]) * 0.5;
        const dx = mx - bx, dy = my - by, dz = mz - bz;
        const dl = Math.hypot(dx, dy, dz) || 1;
        const ux = dx / dl, uy = dy / dl, uz = dz / dl;
        // Root 0.04m inside the outer rim and project 0.17m outward along exact rim normal
        g.addCurvedHorn([
            [mx - ux * 0.04, my - uy * 0.04, mz - uz * 0.04],
            [mx + ux * 0.17, my + uy * 0.17, mz + uz * 0.17],
        ], 0.072, 0.018, 'IvoryHorn', frillBw, 6);
    }
    const thick = 0.12;
    const offF = [0, 0, thick * 0.5], offB = [0, 0, -thick * 0.5];
    const addV = (p, o) => [p[0] + o[0], p[1] + o[1], p[2] + o[2]];
    for (let i = 0; i < frillSegs; i++) {
        const a0 = innerRing[i], a1 = innerRing[i + 1];
        const b0 = midRing[i], b1 = midRing[i + 1];
        const c0 = outerRing[i], c1 = outerRing[i + 1];
        const matFace = (i === 2 || i === 3 || i === frillSegs - 3 || i === frillSegs - 4) ? 'TrikeAccent' : 'TrikeFrill';

        // Front faces (+Z outward: (a0->a1)=+X cross (a0->b0)=+Y => +Z)
        g.addQuad('TrikeFrill', addV(a0, offF), addV(a1, offF), addV(b1, offF), addV(b0, offF), frillBw);
        g.addQuad(matFace, addV(b0, offF), addV(b1, offF), addV(c1, offF), addV(c0, offF), frillBw);
        // Back faces (-Z outward)
        g.addQuad('TrikeBody', addV(a0, offB), addV(b0, offB), addV(b1, offB), addV(a1, offB), frillBw);
        g.addQuad('TrikeBody', addV(b0, offB), addV(c0, offB), addV(c1, offB), addV(b1, offB), frillBw);
        // Outer rim (+radial outward: (c0->c1)=+X cross (c0F->c0B)=-Z => +Y)
        g.addQuad('TrikeAccent', addV(c0, offF), addV(c1, offF), addV(c1, offB), addV(c0, offB), frillBw);
    }
    // Close left & right bottom cheek edges of the frill so it's 100% solid
    g.addQuad('TrikeAccent', addV(innerRing[0], offF), addV(midRing[0], offF), addV(midRing[0], offB), addV(innerRing[0], offB), frillBw);
    g.addQuad('TrikeAccent', addV(midRing[0], offF), addV(outerRing[0], offF), addV(outerRing[0], offB), addV(midRing[0], offB), frillBw);
    g.addQuad('TrikeAccent', addV(innerRing[frillSegs], offF), addV(innerRing[frillSegs], offB), addV(midRing[frillSegs], offB), addV(midRing[frillSegs], offF), frillBw);
    g.addQuad('TrikeAccent', addV(midRing[frillSegs], offF), addV(midRing[frillSegs], offB), addV(outerRing[frillSegs], offB), addV(outerRing[frillSegs], offF), frillBw);

    // Three curved ivory horns + warm friendly eyes
    for (const sx of [-1, 1]) {
        g.addCurvedHorn([
            [sx * 0.28, 1.56, 1.62],
            [sx * 0.38, 1.72, 2.04],
            [sx * 0.42, 1.80, 2.48],
            [sx * 0.40, 1.94, 2.88],
        ], 0.135, 0.022, 'IvoryHorn', [['head', 1.0]], 10);
        g.addStylizedEye([sx * 0.37, 1.38, 1.80], 0.070, sx, 'EyeGold', 'EyePupil', 'EyeCatch', [['head', 1.0]]);
    }
    g.addCurvedHorn([
        [0, 1.32, 2.18],
        [0, 1.54, 2.32],
        [0, 1.68, 2.44],
    ], 0.105, 0.020, 'IvoryHorn', [['head', 1.0]], 9);

    // Seamless quadruped pillar legs flaring directly into flat-soled elephantine feet at y = 0 (zero folded faces!)
    const buildQuadLeg = (sx, prefix, inPos, topPos, kneePos, anklePos, footPos, topR, botR) => {
        const bUp = `${prefix}.upper`, bLo = `${prefix}.lower`, bFt = `${prefix}.foot`;
        const pts = [inPos, topPos, kneePos, anklePos, [footPos[0], 0.14, footPos[2]], [footPos[0], 0.0, footPos[2]]];
        const rings = [];
        const steps = 14;
        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const pos = sampleChain(pts, t);
            let r;
            if (t < 0.16) {
                r = topR * (0.58 + 0.42 * (t / 0.16));
            } else if (t < 0.78) {
                const u = (t - 0.16) / 0.62;
                r = topR * (1.0 - u) + botR * 0.92 * u;
            } else {
                // Smooth flare directly into a wide, sturdy elephantine foot resting flush at y = 0
                const u = (t - 0.78) / 0.22;
                r = botR * (0.92 + 0.30 * Math.sin(u * Math.PI * 0.75));
            }
            const bw = t < 0.50 ? chainWeights([bUp, bLo], t / 0.50) : chainWeights([bLo, bFt], (t - 0.50) / 0.50);
            rings.push({ pos, rx: r, ry: r * 1.10, bw, upHint: [0, 0, 1] });
        }
        g.addSmoothLoft(rings, 'TrikeBody', { segs: 12, capStart: true, capEnd: true, endCapDepth: 0.0 });
        for (const ox of [-botR * 0.62, 0, botR * 0.62]) {
            g.addSmoothSphere([footPos[0] + ox, 0.068, footPos[2] + botR * 0.96], 0.072, 0.068, 0.082, 'IvoryHorn', [[bFt, 1.0]], 5, 8);
        }
    };

    for (const [tag, sx] of [['L', -1], ['R', 1]]) {
        buildQuadLeg(sx, `hind.${tag}`,
            [sx * 0.36, 1.36, -0.60], [sx * 0.55, 1.12, -0.60], [sx * 0.60, 0.72, -0.56],
            [sx * 0.59, 0.36, -0.64], [sx * 0.58, 0.0, -0.60], 0.29, 0.21);
        buildQuadLeg(sx, `fore.${tag}`,
            [sx * 0.36, 1.24, 0.70], [sx * 0.53, 1.02, 0.71], [sx * 0.60, 0.62, 0.65],
            [sx * 0.59, 0.32, 0.71], [sx * 0.58, 0.0, 0.74], 0.26, 0.19);
    }

    return g.toGlbBuffer();
}

// ============================================================================
// 3. GALLIMIMUS (~4.1m long, ~2.25m tall) — Graceful Herd Sprinter
// ============================================================================
function buildGallimimus() {
    const g = new SkinnedGlbBuilder('Gallimimus', DINO_PALETTE);

    g.addBone('root', null, [0, 0, 0]);
    g.addBone('hips', 'root', [0, 1.24, -0.08]);
    g.addBone('spine.01', 'hips', [0, 1.28, 0.28]);
    g.addBone('spine.02', 'spine.01', [0, 1.35, 0.58]);
    g.addBone('neck.01', 'spine.02', [0, 1.60, 0.72]);
    g.addBone('neck.02', 'neck.01', [0, 1.92, 0.76]);
    g.addBone('neck.03', 'neck.02', [0, 2.18, 0.90]);
    g.addBone('head', 'neck.03', [0, 2.22, 1.08]);
    g.addBone('jaw', 'head', [0, 2.14, 1.14]);

    g.addBone('tail.01', 'hips', [0, 1.26, -0.52]);
    g.addBone('tail.02', 'tail.01', [0, 1.30, -1.08]);
    g.addBone('tail.03', 'tail.02', [0, 1.33, -1.66]);
    g.addBone('tail.04', 'tail.03', [0, 1.35, -2.26]);

    for (const [tag, sx] of [['L', -1], ['R', 1]]) {
        g.addBone(`hind.${tag}.upper`, 'hips', [sx * 0.22, 1.20, -0.08]);
        g.addBone(`hind.${tag}.lower`, `hind.${tag}.upper`, [sx * 0.24, 0.72, 0.15]);
        g.addBone(`hind.${tag}.foot`, `hind.${tag}.lower`, [sx * 0.21, 0.04, 0.06]);

        g.addBone(`fore.${tag}.upper`, 'spine.02', [sx * 0.20, 1.24, 0.54]);
        g.addBone(`fore.${tag}.lower`, `fore.${tag}.upper`, [sx * 0.21, 0.94, 0.50]);
    }

    // SINGLE seamless loft from whip tail -> compact sleek body -> graceful S-curved crane neck -> duck beak!
    const fullGalli = [
        { pos: [0, 1.35, -2.38], rx: 0.025, ry: 0.030, bw: [['tail.04', 1.0]] },
        { pos: [0, 1.33, -1.86], rx: 0.052, ry: 0.062, bw: [['tail.03', 0.4], ['tail.04', 0.6]] },
        { pos: [0, 1.30, -1.32], rx: 0.088, ry: 0.102, bw: [['tail.02', 0.5], ['tail.03', 0.5]] },
        { pos: [0, 1.26, -0.78], rx: 0.138, ry: 0.162, bw: [['tail.01', 0.7], ['tail.02', 0.3]] },
        { pos: [0, 1.24, -0.36], rx: 0.215, ry: 0.245, bw: [['hips', 0.65], ['tail.01', 0.35]] },
        { pos: [0, 1.26,  0.00], rx: 0.265, ry: 0.295, botScale: 1.10, bw: [['hips', 1.0]] },
        { pos: [0, 1.29,  0.34], rx: 0.245, ry: 0.275, botScale: 1.12, bw: [['spine.01', 1.0]] },
        { pos: [0, 1.36,  0.60], rx: 0.205, ry: 0.225, bw: [['spine.02', 1.0]] },
        { pos: [0, 1.58,  0.72], rx: 0.112, ry: 0.128, bw: [['neck.01', 1.0]] },
        { pos: [0, 1.88,  0.74], rx: 0.086, ry: 0.098, bw: [['neck.02', 1.0]] },
        { pos: [0, 2.12,  0.86], rx: 0.080, ry: 0.092, bw: [['neck.02', 0.3], ['neck.03', 0.7]] },
        { pos: [0, 2.23,  1.04], rx: 0.112, ry: 0.108, bw: [['head', 1.0]] },
        { pos: [0, 2.20,  1.22], rx: 0.086, ry: 0.072, flatBot: 0.45, bw: [['head', 1.0]] },
        { pos: [0, 2.17,  1.39], rx: 0.062, ry: 0.042, flatBot: 0.55, capMat: 'BeakWarm', bw: [['head', 1.0]] },
        { pos: [0, 2.16,  1.50], rx: 0.044, ry: 0.026, flatBot: 0.55, capMat: 'BeakWarm', bw: [['head', 1.0]] },
    ];
    g.addSmoothLoft(fullGalli, 'GalliBody', {
        segs: 14,
        capStart: true,
        capEnd: true,
        endCapDepth: 0.04,
        faceMatFn: (ri, si, segs) => {
            if (ri >= 12) return 'BeakWarm';
            const ca = Math.cos((si / segs) * Math.PI * 2);
            if (ca < -0.30 && ri >= 2 && ri < 12) return 'GalliBelly';
            if (ca > 0.55 && (ri === 4 || ri === 5 || ri === 6 || ri === 9)) return 'GalliStripe';
            return 'GalliBody';
        },
    });

    g.addSmoothLoft([
        { pos: [0, 2.18, 1.00], rx: 0.076, ry: 0.048, bw: [['head', 0.6], ['jaw', 0.4]] },
        { pos: [0, 2.13, 1.14], rx: 0.072, ry: 0.036, bw: [['jaw', 1.0]] },
        { pos: [0, 2.12, 1.34], rx: 0.052, ry: 0.026, bw: [['jaw', 1.0]] },
        { pos: [0, 2.12, 1.46], rx: 0.038, ry: 0.019, bw: [['jaw', 1.0]] },
    ], 'BeakWarm', {
        segs: 10,
        capStart: true,
        capEnd: true,
        faceMatFn: (ri) => (ri === 0 ? 'GalliBody' : 'BeakWarm'),
    });

    for (const sx of [-1, 1]) {
        g.addStylizedEye([sx * 0.094, 2.25, 1.12], 0.046, sx, 'EyeAmber', 'EyePupil', 'EyeCatch', [['head', 1.0]]);
    }

    for (const [tag, sx] of [['L', -1], ['R', 1]]) {
        addTheropodLeg(g, sx, `hind.${tag}`, {
            hipX: 0.23, hipY: 1.20, hipZ: -0.08,
            kneeX: 0.24, kneeY: 0.74, kneeZ: 0.15,
            ankleX: 0.22, ankleY: 0.38, ankleZ: -0.14,
            footX: 0.21, footY: 0.0, footZ: 0.06,
            thighRx: 0.142, thighRy: 0.215, ankleR: 0.044,
            toeLen: 0.28, toeR: 0.033, sickleClaw: false,
            bodyMat: 'GalliBody', stripeMat: 'GalliStripe', clawMat: 'BeakWarm',
        });
        addTheropodArm(g, sx, `fore.${tag}`, {
            shX: 0.20, shY: 1.22, shZ: 0.54,
            upLen: 0.30, loLen: 0.30, armR: 0.040,
            bodyMat: 'GalliBody', plumeMat: null, clawMat: 'BeakWarm',
        });
    }

    return g.toGlbBuffer();
}

const outputs = [
    ['velociraptor.glb', buildVelociraptor()],
    ['triceratops.glb', buildTriceratops()],
    ['gallimimus.glb', buildGallimimus()],
];

const paths = [];
for (const [name, buf] of outputs) {
    const outPath = path.join(outDir, name);
    fs.writeFileSync(outPath, buf);
    paths.push(outPath);
    console.log(`Baked ${name} (${(buf.length / 1024).toFixed(1)} KB)`);
}

await validateGlbsWithGate(gateEngineDir, path.join(projectRoot, '.cache'), paths);
