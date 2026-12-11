#!/usr/bin/env node
/**
 * Pure-math procedural VFX & Decal texture generator (64x64 RGBA8 PNGs).
 * Emits crisp, soft-edged billboard particle sprites and projected Decal3D stamps
 * into `assets/textures/vfx/` using deterministic trigonometric & SDF math.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const outDir = path.resolve(process.cwd(), 'assets', 'textures', 'vfx');
fs.mkdirSync(outDir, { recursive: true });

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        c ^= buf[i];
        for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & (-(c & 1)));
    }
    return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.concat([t, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(crcBuf), 0);
    return Buffer.concat([len, t, data, crc]);
}

function writeRgbaPng(filePath, w, h, rgba) {
    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    const raw = Buffer.alloc((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) {
        const rowOff = y * (w * 4 + 1);
        raw[rowOff] = 0;
        for (let x = 0; x < w; x++) {
            const s = (y * w + x) * 4;
            const d = rowOff + 1 + x * 4;
            raw[d] = rgba[s];
            raw[d + 1] = rgba[s + 1];
            raw[d + 2] = rgba[s + 2];
            raw[d + 3] = rgba[s + 3];
        }
    }
    const idat = zlib.deflateSync(raw, { level: 9 });
    const png = Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
    fs.writeFileSync(filePath, png);
}

const clamp01 = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const smoothstep = (e0, e1, x) => {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
};

function gen(size, fn) {
    const rgba = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const u = (x + 0.5) / size;
            const v = (y + 0.5) / size;
            const [r, g, b, a] = fn(u, v);
            const i = (y * size + x) * 4;
            rgba[i] = Math.round(clamp01(r) * 255);
            rgba[i + 1] = Math.round(clamp01(g) * 255);
            rgba[i + 2] = Math.round(clamp01(b) * 255);
            rgba[i + 3] = Math.round(clamp01(a) * 255);
        }
    }
    return rgba;
}

// 1. Soft organic dust / smoke puff (subtle lumpy billow)
writeRgbaPng(path.join(outDir, 'vfx_soft_puff.png'), 64, 64, gen(64, (u, v) => {
    const dx = u * 2 - 1;
    const dy = v * 2 - 1;
    const r = Math.hypot(dx, dy);
    const ang = Math.atan2(dy, dx);
    const billow = 0.08 * Math.sin(ang * 3 + 0.6) + 0.05 * Math.cos(ang * 5 - 1.1);
    const a = (1 - smoothstep(0.18, 0.94 + billow, r)) ** 1.45;
    const shade = 0.88 + 0.12 * (1 - r * 0.6) - dy * 0.08;
    return [shade, shade, shade, a];
}));

// 2. Crisp HDR spark / electric arc star
writeRgbaPng(path.join(outDir, 'vfx_spark_star.png'), 64, 64, gen(64, (u, v) => {
    const dx = u * 2 - 1;
    const dy = v * 2 - 1;
    const r = Math.hypot(dx, dy);
    const core = Math.exp(-r * r * 14.0);
    const crossH = Math.exp(-Math.abs(dy) * 18.0) * Math.exp(-Math.abs(dx) * 3.0);
    const crossV = Math.exp(-Math.abs(dx) * 18.0) * Math.exp(-Math.abs(dy) * 3.0);
    const halo = Math.exp(-r * r * 3.8) * 0.45;
    const intensity = clamp01(core + (crossH + crossV) * 0.65 + halo);
    return [1.0, 1.0, 1.0, intensity];
}));

// 3. Projected Decal3D: Safari Rig chevron tire tread strip
writeRgbaPng(path.join(outDir, 'decal_tire_track.png'), 64, 64, gen(64, (u, v) => {
    const edgeX = 1 - smoothstep(0.36, 0.48, Math.abs(u - 0.5));
    const edgeY = (1 - smoothstep(0.38, 0.50, Math.abs(v - 0.5)));
    const chevron = Math.sin((v * 5.0 + Math.abs(u - 0.5) * 2.4) * Math.PI * 2.0);
    const lug = smoothstep(-0.15, 0.25, chevron);
    const centerGroove = smoothstep(0.03, 0.08, Math.abs(u - 0.5));
    const a = edgeX * edgeY * (0.28 + 0.62 * lug * centerGroove);
    return [0.22, 0.17, 0.12, a * 0.82];
}));

// 4. Projected Decal3D: Stylized 3-toed dinosaur footprint
writeRgbaPng(path.join(outDir, 'decal_dino_track.png'), 64, 64, gen(64, (u, v) => {
    const x = u * 2 - 1;
    const y = v * 2 - 1;
    // Heel pad + 3 forward toes (pointing toward -y / +z)
    const heel = Math.hypot(x * 1.15, (y - 0.36) * 1.35) - 0.34;
    const toeM = Math.hypot(x * 2.6, (y + 0.24) * 0.95) - 0.36;
    const rxL = x * Math.cos(0.45) - (y + 0.10) * Math.sin(0.45);
    const ryL = x * Math.sin(0.45) + (y + 0.10) * Math.cos(0.45);
    const toeL = Math.hypot((rxL + 0.34) * 2.5, ryL * 1.1) - 0.34;
    const rxR = x * Math.cos(-0.45) - (y + 0.10) * Math.sin(-0.45);
    const ryR = x * Math.sin(-0.45) + (y + 0.10) * Math.cos(-0.45);
    const toeR = Math.hypot((rxR - 0.34) * 2.5, ryR * 1.1) - 0.34;
    const d = Math.min(heel, toeM, toeL, toeR);
    const a = (1 - smoothstep(-0.08, 0.12, d)) * 0.78;
    const rim = smoothstep(-0.02, 0.08, d) * (1 - smoothstep(0.08, 0.18, d)) * 0.16;
    return [0.19, 0.15, 0.11, clamp01(a + rim)];
}));

// 5. Projected Decal3D: Electric stun-slam / shock-trap scorch ring
writeRgbaPng(path.join(outDir, 'decal_scorch_ring.png'), 64, 64, gen(64, (u, v) => {
    const dx = u * 2 - 1;
    const dy = v * 2 - 1;
    const r = Math.hypot(dx, dy);
    const ang = Math.atan2(dy, dx);
    const zig = 0.06 * Math.sin(ang * 9.0) + 0.04 * Math.cos(ang * 15.0);
    const ring = Math.exp(-((r - (0.64 + zig)) ** 2) * 48.0);
    const core = Math.exp(-r * r * 5.2) * 0.72;
    const a = clamp01((ring * 0.92 + core) * (1 - smoothstep(0.84, 0.99, r)));
    return [0.35, 0.85, 1.0, a];
}));

console.log('Generated 5 procedural VFX/Decal textures in', outDir);
