/**
 * Dino Frontier — M0 Procedural glTF 2.0 (.glb) Asset Baker
 *
 * Bakes Cozy Jurassic Safari x Bright Stylized Adventure models:
 *   - assets/models/safari_rig_chassis.glb
 *   - assets/models/safari_wheel.glb
 *   - assets/models/cargo_crate.glb
 *   - assets/models/test_meadow_course.glb
 *
 * Validates every generated .glb against Gate Engine's own parseGlb().
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');
const modelsDir = path.join(projectRoot, 'assets', 'models');
const gateEngineDir = path.resolve(projectRoot, '..', 'gate-engine');

fs.mkdirSync(modelsDir, { recursive: true });

// ==================== Cozy Safari x Bright Stylized PBR Palette ====================
const MATERIALS = {
    SafariCream: { baseColor: [0.95, 0.91, 0.78, 1.0], metallic: 0.08, roughness: 0.48 },
    SafariCoral: { baseColor: [0.93, 0.42, 0.24, 1.0], metallic: 0.10, roughness: 0.42 },
    SafariTeal: { baseColor: [0.16, 0.62, 0.60, 1.0], metallic: 0.12, roughness: 0.45 },
    ChassisGunmetal: { baseColor: [0.22, 0.25, 0.30, 1.0], metallic: 0.65, roughness: 0.44 },
    TireRubber: { baseColor: [0.13, 0.14, 0.16, 1.0], metallic: 0.04, roughness: 0.88 },
    RimBrass: { baseColor: [0.82, 0.64, 0.28, 1.0], metallic: 0.78, roughness: 0.32 },
    WoodTimber: { baseColor: [0.56, 0.38, 0.22, 1.0], metallic: 0.02, roughness: 0.82 },
    WindshieldTint: { baseColor: [0.28, 0.56, 0.72, 0.72], metallic: 0.20, roughness: 0.12, alphaMode: 'BLEND', doubleSided: true },
    HeadlightWarm: { baseColor: [1.0, 0.94, 0.72, 1.0], metallic: 0.05, roughness: 0.18, emissive: [1.0, 0.92, 0.65], emissiveStrength: 2.2 },
    TaillightRed: { baseColor: [0.98, 0.20, 0.18, 1.0], metallic: 0.05, roughness: 0.20, emissive: [0.98, 0.18, 0.16], emissiveStrength: 2.0 },
    GlowCyan: { baseColor: [0.20, 0.92, 0.96, 1.0], metallic: 0.05, roughness: 0.20, emissive: [0.20, 0.92, 0.96], emissiveStrength: 2.4 },
    MeadowGrass: { baseColor: [0.34, 0.68, 0.30, 1.0], metallic: 0.0, roughness: 0.90 },
    DirtWarm: { baseColor: [0.74, 0.54, 0.34, 1.0], metallic: 0.0, roughness: 0.88 },
    TarmacSlate: { baseColor: [0.25, 0.27, 0.31, 1.0], metallic: 0.04, roughness: 0.76 },
    MudDeep: { baseColor: [0.34, 0.23, 0.15, 1.0], metallic: 0.08, roughness: 0.55 },
    IcePale: { baseColor: [0.72, 0.90, 0.98, 1.0], metallic: 0.12, roughness: 0.18 },
    RockTerracotta: { baseColor: [0.76, 0.44, 0.29, 1.0], metallic: 0.02, roughness: 0.86 },
};

// ==================== Minimal Zero-Dep GlbBuilder ====================
class GlbBuilder {
    constructor(name = 'Asset') {
        this.name = name;
        this.buckets = new Map();
    }

    bucket(mat) {
        if (!MATERIALS[mat]) throw new Error(`Unknown material: ${mat}`);
        let b = this.buckets.get(mat);
        if (!b) {
            b = { pos: [], norm: [], uv: [], idx: [] };
            this.buckets.set(mat, b);
        }
        return b;
    }

    addTri(mat, a, b, c) {
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        if (len < 1e-8) return;
        nx /= len; ny /= len; nz /= len;

        const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
        const uvFor = (p) => {
            if (ay >= ax && ay >= az) return [p[0] * 0.25, p[2] * 0.25];
            if (ax >= ay && ax >= az) return [p[2] * 0.25, p[1] * 0.25];
            return [p[0] * 0.25, p[1] * 0.25];
        };

        const bk = this.bucket(mat);
        const base = bk.pos.length / 3;
        for (const p of [a, b, c]) {
            bk.pos.push(p[0], p[1], p[2]);
            bk.norm.push(nx, ny, nz);
            const [u, v] = uvFor(p);
            bk.uv.push(u, v);
        }
        bk.idx.push(base, base + 1, base + 2);
    }

    addQuad(mat, v0, v1, v2, v3) {
        this.addTri(mat, v0, v1, v2);
        this.addTri(mat, v0, v2, v3);
    }

    xform(lx, ly, lz, cx, cy, cz, rotY = 0, rotX = 0, rotZ = 0) {
        let x = lx, y = ly, z = lz;
        if (rotZ !== 0) {
            const c = Math.cos(rotZ), s = Math.sin(rotZ);
            const nx = x * c - y * s, ny = x * s + y * c;
            x = nx; y = ny;
        }
        if (rotX !== 0) {
            const c = Math.cos(rotX), s = Math.sin(rotX);
            const ny = y * c - z * s, nz = y * s + z * c;
            y = ny; z = nz;
        }
        if (rotY !== 0) {
            const c = Math.cos(rotY), s = Math.sin(rotY);
            const nx = x * c + z * s, nz = -x * s + z * c;
            x = nx; z = nz;
        }
        return [x + cx, y + cy, z + cz];
    }

    addBeveledBox(cx, cy, cz, sx, sy, sz, bevel, mat, rotY = 0, rotX = 0, rotZ = 0) {
        const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
        const b = Math.min(bevel, hx * 0.35, hy * 0.35, hz * 0.35);
        const p = (x, y, z) => this.xform(x, y, z, cx, cy, cz, rotY, rotX, rotZ);

        if (b <= 1e-4) {
            const v = [
                p(-hx, -hy, -hz), p(hx, -hy, -hz), p(hx, hy, -hz), p(-hx, hy, -hz),
                p(-hx, -hy, hz), p(hx, -hy, hz), p(hx, hy, hz), p(-hx, hy, hz),
            ];
            this.addQuad(mat, v[0], v[3], v[2], v[1]); // -Z
            this.addQuad(mat, v[4], v[5], v[6], v[7]); // +Z
            this.addQuad(mat, v[0], v[4], v[7], v[3]); // -X
            this.addQuad(mat, v[1], v[2], v[6], v[5]); // +X
            this.addQuad(mat, v[3], v[7], v[6], v[2]); // +Y
            this.addQuad(mat, v[0], v[1], v[5], v[4]); // -Y
            return;
        }

        const ix = hx - b, iy = hy - b, iz = hz - b;
        // 4 horizontal rings from bottom (-hy) to top (+hy)
        const ring = (y, rx, rz) => [
            p(-rx, y, -rz), p(rx, y, -rz), p(rx, y, rz), p(-rx, y, rz),
        ];
        const r0 = ring(-hy, ix, iz);
        const r1 = ring(-iy, hx, hz);
        const r2 = ring(iy, hx, hz);
        const r3 = ring(hy, ix, iz);

        // Bottom & top faces
        this.addQuad(mat, r0[0], r0[1], r0[2], r0[3]);
        this.addQuad(mat, r3[3], r3[2], r3[1], r3[0]);

        const connectRings = (a, c) => {
            for (let i = 0; i < 4; i++) {
                const j = (i + 1) % 4;
                this.addQuad(mat, a[i], c[i], c[j], a[j]);
            }
        };
        connectRings(r0, r1);
        connectRings(r1, r2);
        connectRings(r2, r3);
    }

    /** Cylinder oriented along local X axis (ideal for wheels!). */
    addCylinderX(cx, cy, cz, rLeft, rRight, width, sides, mat) {
        const hx = width * 0.5;
        const leftPts = [];
        const rightPts = [];
        for (let i = 0; i < sides; i++) {
            const a = (i / sides) * Math.PI * 2;
            const ca = Math.cos(a), sa = Math.sin(a);
            leftPts.push([cx - hx, cy + ca * rLeft, cz + sa * rLeft]);
            rightPts.push([cx + hx, cy + ca * rRight, cz + sa * rRight]);
        }
        const cL = [cx - hx, cy, cz];
        const cR = [cx + hx, cy, cz];
        for (let i = 0; i < sides; i++) {
            const j = (i + 1) % sides;
            // Side wall outward CCW
            this.addQuad(mat, leftPts[i], leftPts[j], rightPts[j], rightPts[i]);
            // Left cap (-X outward)
            this.addTri(mat, cL, leftPts[j], leftPts[i]);
            // Right cap (+X outward)
            this.addTri(mat, cR, rightPts[i], rightPts[j]);
        }
    }

    /** Cylinder oriented along local Y axis (pillars, tree trunks, posts). */
    addCylinderY(cx, cy, cz, rBot, rTop, height, sides, mat) {
        const hy = height * 0.5;
        const bot = [], top = [];
        for (let i = 0; i < sides; i++) {
            const a = (i / sides) * Math.PI * 2;
            const ca = Math.cos(a), sa = Math.sin(a);
            bot.push([cx + ca * rBot, cy - hy, cz + sa * rBot]);
            top.push([cx + ca * rTop, cy + hy, cz + sa * rTop]);
        }
        const cB = [cx, cy - hy, cz];
        const cT = [cx, cy + hy, cz];
        for (let i = 0; i < sides; i++) {
            const j = (i + 1) % sides;
            this.addQuad(mat, bot[i], top[i], top[j], bot[j]);
            this.addTri(mat, cB, bot[i], bot[j]);
            this.addTri(mat, cT, top[j], top[i]);
        }
    }

    /** Slope wedge rising toward +Z (base at cy - h/2, peak at +Z). */
    addSlope(cx, cy, cz, w, h, l, mat, rotY = 0) {
        const hw = w * 0.5, hh = h * 0.5, hl = l * 0.5;
        const p = (x, y, z) => this.xform(x, y, z, cx, cy, cz, rotY, 0, 0);
        const blf = p(-hw, -hh, -hl), brf = p(hw, -hh, -hl);
        const blb = p(-hw, -hh, hl), brb = p(hw, -hh, hl);
        const tlb = p(-hw, hh, hl), trb = p(hw, hh, hl);

        this.addQuad(mat, blf, brf, brb, blb); // bottom
        this.addQuad(mat, blb, brb, trb, tlb); // back (+Z)
        this.addQuad(mat, blf, tlb, trb, brf); // ramp top
        this.addTri(mat, blf, blb, tlb);       // left (-X)
        this.addTri(mat, brf, trb, brb);       // right (+X)
    }

    toGlbBuffer() {
        const matNames = Array.from(this.buckets.keys());
        const materials = matNames.map((name) => {
            const def = MATERIALS[name];
            const m = {
                name,
                pbrMetallicRoughness: {
                    baseColorFactor: def.baseColor,
                    metallicFactor: def.metallic ?? 0.0,
                    roughnessFactor: def.roughness ?? 0.6,
                },
            };
            if (def.emissive) {
                m.emissiveFactor = def.emissive;
                if (def.emissiveStrength && def.emissiveStrength !== 1.0) {
                    m.extensions = { KHR_materials_emissive_strength: { emissiveStrength: def.emissiveStrength } };
                }
            }
            if (def.alphaMode) m.alphaMode = def.alphaMode;
            if (def.doubleSided) m.doubleSided = true;
            return m;
        });

        const chunks = [];
        let byteOffset = 0;
        const bufferViews = [];
        const accessors = [];
        const primitives = [];

        const pushView = (typedArray, target) => {
            const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
            const pad = (4 - (raw.length % 4)) % 4;
            const buf = pad > 0 ? Buffer.concat([raw, Buffer.alloc(pad)]) : raw;
            const viewIndex = bufferViews.length;
            bufferViews.push({ buffer: 0, byteOffset, byteLength: raw.length, target });
            chunks.push(buf);
            byteOffset += buf.length;
            return viewIndex;
        };

        for (let mi = 0; mi < matNames.length; mi++) {
            const bk = this.buckets.get(matNames[mi]);
            const posArr = new Float32Array(bk.pos);
            const normArr = new Float32Array(bk.norm);
            const uvArr = new Float32Array(bk.uv);
            const useU32 = (bk.pos.length / 3) > 65535;
            const idxArr = useU32 ? new Uint32Array(bk.idx) : new Uint16Array(bk.idx);

            // Convert Gate LH mesh into standard Right-Handed glTF 2.0 (-X right, reversed winding)
            for (let i = 0; i < posArr.length; i += 3) {
                posArr[i] = posArr[i] === 0 ? 0 : -posArr[i];
                normArr[i] = normArr[i] === 0 ? 0 : -normArr[i];
            }
            for (let i = 0; i < idxArr.length; i += 3) {
                const tmp = idxArr[i + 1];
                idxArr[i + 1] = idxArr[i + 2];
                idxArr[i + 2] = tmp;
            }

            let minX = Infinity, minY = Infinity, minZ = Infinity;
            let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
            for (let i = 0; i < posArr.length; i += 3) {
                const x = posArr[i], y = posArr[i + 1], z = posArr[i + 2];
                if (x < minX) minX = x; if (x > maxX) maxX = x;
                if (y < minY) minY = y; if (y > maxY) maxY = y;
                if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
            }

            const posView = pushView(posArr, 34962);
            const normView = pushView(normArr, 34962);
            const uvView = pushView(uvArr, 34962);
            const idxView = pushView(idxArr, 34963);

            const posAcc = accessors.length;
            accessors.push({ bufferView: posView, componentType: 5126, count: posArr.length / 3, type: 'VEC3', min: [minX, minY, minZ], max: [maxX, maxY, maxZ] });
            const normAcc = accessors.length;
            accessors.push({ bufferView: normView, componentType: 5126, count: normArr.length / 3, type: 'VEC3' });
            const uvAcc = accessors.length;
            accessors.push({ bufferView: uvView, componentType: 5126, count: uvArr.length / 2, type: 'VEC2' });
            const idxAcc = accessors.length;
            accessors.push({ bufferView: idxView, componentType: useU32 ? 5125 : 5123, count: idxArr.length, type: 'SCALAR' });

            primitives.push({
                attributes: { POSITION: posAcc, NORMAL: normAcc, TEXCOORD_0: uvAcc },
                indices: idxAcc,
                material: mi,
            });
        }

        const binBuf = Buffer.concat(chunks);
        const usesEmissiveExt = materials.some((m) => m.extensions?.KHR_materials_emissive_strength);
        const gltf = {
            asset: { version: '2.0', generator: 'DinoFrontier-GlbBuilder' },
            scene: 0,
            scenes: [{ nodes: [0] }],
            nodes: [{ name: this.name, mesh: 0 }],
            meshes: [{ name: this.name, primitives }],
            materials,
            buffers: [{ byteLength: binBuf.length }],
            bufferViews,
            accessors,
        };
        if (usesEmissiveExt) gltf.extensionsUsed = ['KHR_materials_emissive_strength'];

        let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
        const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
        if (jsonPad > 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

        const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
        const header = Buffer.alloc(12);
        header.writeUInt32LE(0x46546c67, 0); // glTF
        header.writeUInt32LE(2, 4);
        header.writeUInt32LE(totalLen, 8);

        const jsonHdr = Buffer.alloc(8);
        jsonHdr.writeUInt32LE(jsonBuf.length, 0);
        jsonHdr.writeUInt32LE(0x4e4f534a, 4); // JSON

        const binHdr = Buffer.alloc(8);
        binHdr.writeUInt32LE(binBuf.length, 0);
        binHdr.writeUInt32LE(0x004e4942, 4); // BIN

        return Buffer.concat([header, jsonHdr, jsonBuf, binHdr, binBuf]);
    }
}

// ==================== 1. Safari Rig Chassis ====================
function buildSafariRigChassis() {
    const g = new GlbBuilder('SafariRigChassis');

    // Heavy ladder chassis frame
    g.addBeveledBox(0, 0.14, 0.0, 1.50, 0.24, 4.10, 0.04, 'ChassisGunmetal');
    // Side rock-slider steps
    g.addBeveledBox(-0.96, 0.14, 0.12, 0.26, 0.10, 1.85, 0.02, 'ChassisGunmetal');
    g.addBeveledBox(0.96, 0.14, 0.12, 0.26, 0.10, 1.85, 0.02, 'ChassisGunmetal');

    // Front hood + sculpted safari nose (+Z forward)
    g.addBeveledBox(0, 0.56, 1.18, 1.72, 0.56, 1.62, 0.08, 'SafariCream');
    // Coral racing / expedition stripe across hood & flanks
    g.addBeveledBox(0, 0.855, 1.18, 0.48, 0.04, 1.52, 0.015, 'SafariCoral');
    g.addBeveledBox(-0.88, 0.56, 0.18, 0.06, 0.18, 3.30, 0.02, 'SafariCoral');
    g.addBeveledBox(0.88, 0.56, 0.18, 0.06, 0.18, 3.30, 0.02, 'SafariCoral');

    // Front grille + chunky bull bar + warm headlights
    g.addBeveledBox(0, 0.54, 2.00, 1.24, 0.34, 0.10, 0.02, 'ChassisGunmetal');
    g.addBeveledBox(0, 0.26, 2.12, 1.86, 0.22, 0.24, 0.04, 'ChassisGunmetal');
    g.addBeveledBox(0, 0.58, 2.22, 1.06, 0.08, 0.08, 0.02, 'ChassisGunmetal');
    g.addBeveledBox(-0.48, 0.42, 2.20, 0.08, 0.38, 0.08, 0.02, 'ChassisGunmetal');
    g.addBeveledBox(0.48, 0.42, 2.20, 0.08, 0.38, 0.08, 0.02, 'ChassisGunmetal');
    g.addBeveledBox(-0.62, 0.60, 2.02, 0.28, 0.18, 0.08, 0.02, 'HeadlightWarm');
    g.addBeveledBox(0.62, 0.60, 2.02, 0.28, 0.18, 0.08, 0.02, 'HeadlightWarm');

    // Chunky flared wheel arches (high clearance for long-travel suspension)
    for (const sx of [-1, 1]) {
        g.addBeveledBox(sx * 0.94, 0.54, 1.48, 0.30, 0.14, 0.94, 0.03, 'SafariTeal');
        g.addBeveledBox(sx * 0.94, 0.54, -1.42, 0.30, 0.14, 0.98, 0.03, 'SafariTeal');
    }

    // Cab body + angled windshield + safari roll cage & roof rack
    g.addBeveledBox(0, 0.54, 0.06, 1.74, 0.52, 1.15, 0.06, 'SafariCream');
    g.addBeveledBox(0, 1.10, 0.58, 1.56, 0.62, 0.08, 0.02, 'WindshieldTint', 0, -0.30, 0);
    // A & B pillars + roof bar
    for (const sx of [-1, 1]) {
        g.addBeveledBox(sx * 0.80, 1.10, 0.56, 0.10, 0.66, 0.10, 0.02, 'ChassisGunmetal', 0, -0.30, 0);
        g.addBeveledBox(sx * 0.80, 1.14, -0.44, 0.12, 0.72, 0.12, 0.02, 'ChassisGunmetal');
        g.addBeveledBox(sx * 0.80, 1.48, 0.04, 0.10, 0.10, 1.12, 0.02, 'ChassisGunmetal');
    }
    // Roof canopy + expedition spotlight bar
    g.addBeveledBox(0, 1.52, 0.04, 1.66, 0.10, 1.10, 0.03, 'SafariTeal');
    g.addBeveledBox(0, 1.64, 0.44, 1.24, 0.08, 0.10, 0.02, 'ChassisGunmetal');
    for (const lx of [-0.42, -0.14, 0.14, 0.42]) {
        g.addBeveledBox(lx, 1.66, 0.52, 0.18, 0.12, 0.08, 0.02, 'HeadlightWarm');
    }

    // Rear open cargo flatbed (for dino containment pods!) + wooden deck slats + brass rails
    g.addBeveledBox(0, 0.42, -1.32, 1.78, 0.24, 1.74, 0.04, 'SafariCream');
    g.addBeveledBox(0, 0.555, -1.32, 1.58, 0.04, 1.56, 0.01, 'WoodTimber');
    for (const sx of [-1, 1]) {
        g.addBeveledBox(sx * 0.84, 0.72, -1.32, 0.08, 0.28, 1.66, 0.02, 'RimBrass');
    }
    // Rear bumper + taillights + tow hitch
    g.addBeveledBox(0, 0.24, -2.18, 1.84, 0.22, 0.20, 0.04, 'ChassisGunmetal');
    g.addBeveledBox(0, 0.14, -2.32, 0.26, 0.16, 0.18, 0.02, 'RimBrass');
    g.addBeveledBox(-0.68, 0.46, -2.20, 0.26, 0.16, 0.06, 0.02, 'TaillightRed');
    g.addBeveledBox(0.68, 0.46, -2.20, 0.26, 0.16, 0.06, 0.02, 'TaillightRed');

    return g.toGlbBuffer();
}

// ==================== 2. Stylized Off-Road Wheel (Radius 0.42m, Width 0.30m) ====================
function buildSafariWheel() {
    const g = new GlbBuilder('SafariWheel');
    const r = 0.42;
    const w = 0.30;

    // Main chunky tire barrel + beveled shoulder rings
    g.addCylinderX(0, 0, 0, r, r, w * 0.76, 16, 'TireRubber');
    g.addCylinderX(-w * 0.43, 0, 0, r * 0.86, r, w * 0.12, 16, 'TireRubber');
    g.addCylinderX(w * 0.43, 0, 0, r, r * 0.86, w * 0.12, 16, 'TireRubber');

    // Tread lugs around circumference so wheel spin is super visually crisp!
    for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const cy = Math.cos(a) * (r - 0.01);
        const cz = Math.sin(a) * (r - 0.01);
        g.addBeveledBox(0, cy, cz, w * 0.84, 0.05, 0.08, 0.01, 'TireRubber', 0, a, 0);
    }

    // Brass rim & dark center hub + 5 spokes
    g.addCylinderX(0, 0, 0, r * 0.56, r * 0.56, w * 0.94, 14, 'RimBrass');
    g.addCylinderX(0, 0, 0, r * 0.24, r * 0.24, w * 1.04, 10, 'ChassisGunmetal');
    for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const cy = Math.cos(a) * (r * 0.36);
        const cz = Math.sin(a) * (r * 0.36);
        g.addBeveledBox(0, cy, cz, w * 0.98, r * 0.34, 0.06, 0.01, 'ChassisGunmetal', 0, a, 0);
    }

    return g.toGlbBuffer();
}

// ==================== 3. Containment Cargo Crate ====================
function buildCargoCrate() {
    const g = new GlbBuilder('CargoCrate');
    // Sturdy base pallet + corner posts + glowing cyan containment bars
    g.addBeveledBox(0, 0.08, 0, 1.38, 0.16, 1.38, 0.03, 'ChassisGunmetal');
    g.addBeveledBox(0, 0.94, 0, 1.38, 0.12, 1.38, 0.03, 'SafariTeal');
    for (const sx of [-0.62, 0.62]) {
        for (const sz of [-0.62, 0.62]) {
            g.addBeveledBox(sx, 0.52, sz, 0.12, 0.78, 0.12, 0.02, 'RimBrass');
        }
    }
    for (const barY of [0.34, 0.54, 0.74]) {
        g.addBeveledBox(0, barY, 0.64, 1.14, 0.04, 0.04, 0.01, 'GlowCyan');
        g.addBeveledBox(0, barY, -0.64, 1.14, 0.04, 0.04, 0.01, 'GlowCyan');
        g.addBeveledBox(0.64, barY, 0, 0.04, 0.04, 1.14, 0.01, 'GlowCyan');
        g.addBeveledBox(-0.64, barY, 0, 0.04, 0.04, 1.14, 0.01, 'GlowCyan');
    }
    return g.toGlbBuffer();
}

// ==================== 4. Sunlit Meadow M0 Driving Test Course ====================
function buildTestMeadowCourse() {
    const g = new GlbBuilder('TestMeadowCourse');

    // Main sunlit emerald meadow slab (280m x 280m, top at y = 0)
    g.addBeveledBox(0, -0.5, 0, 280, 1.0, 280, 0.0, 'MeadowGrass');

    // Tarmac drag & handling strip (central +Z runway, proud by 0.02m -> zero z-fight)
    g.addBeveledBox(0, 0.01, 25, 16, 0.04, 130, 0.01, 'TarmacSlate');

    // Warm dirt rally loop encircling the meadow
    g.addBeveledBox(-46, 0.012, 20, 18, 0.04, 140, 0.01, 'DirtWarm');
    g.addBeveledBox(46, 0.012, 20, 18, 0.04, 140, 0.01, 'DirtWarm');
    g.addBeveledBox(0, 0.012, 92, 110, 0.04, 18, 0.01, 'DirtWarm');
    g.addBeveledBox(0, 0.012, -48, 110, 0.04, 18, 0.01, 'DirtWarm');

    // Mud Bog test zone on West side (x = -46, z = 30, 48m long so momentum can't just coast across)
    g.addBeveledBox(-46, 0.022, 30, 16, 0.04, 48, 0.01, 'MudDeep');

    // Pale Ice Slip Pad on East side (x = +46, z = 30)
    g.addBeveledBox(46, 0.022, 30, 16, 0.04, 34, 0.01, 'IcePale');

    // Cyan Boost Pad leading into the main jump ramp (x = 0, z = 34)
    g.addBeveledBox(0, 0.024, 34, 10, 0.04, 16, 0.01, 'GlowCyan');

    // Main Stunt Jump Ramp (x = 0, z = 52, width 10, height 1.9, length 12)
    g.addSlope(0, 0.95, 52, 10, 1.9, 12, 'WoodTimber', 0);

    // Suspension Washboard / Speed Bumps on East-Central lane (x = 22, z = 10..42)
    for (let i = 0; i < 6; i++) {
        g.addBeveledBox(22, 0.14, 10 + i * 5.2, 9.0, 0.28, 1.1, 0.08, 'DirtWarm');
    }

    // Timber Safari Gate Arch right ahead of spawn (x = 0, z = 14)
    g.addCylinderY(-7.2, 3.0, 14, 0.42, 0.34, 6.0, 10, 'WoodTimber');
    g.addCylinderY(7.2, 3.0, 14, 0.42, 0.34, 6.0, 10, 'WoodTimber');
    g.addBeveledBox(0, 5.7, 14, 16.0, 0.72, 0.82, 0.08, 'WoodTimber');
    g.addBeveledBox(0, 5.7, 13.52, 8.0, 0.24, 0.14, 0.03, 'SafariCoral');

    // Perimeter Safari Boundary Walls (keeps rigs safely inside the 248m x 238m meadow!)
    g.addBeveledBox(0, 2.2, 134, 250, 4.4, 2.6, 0.18, 'RockTerracotta');
    g.addBeveledBox(0, 2.2, -104, 250, 4.4, 2.6, 0.18, 'RockTerracotta');
    g.addBeveledBox(-124, 2.2, 15, 2.6, 4.4, 240, 0.18, 'RockTerracotta');
    g.addBeveledBox(124, 2.2, 15, 2.6, 4.4, 240, 0.18, 'RockTerracotta');
    // Coral top warning rail on north landing wall
    g.addBeveledBox(0, 4.5, 134, 64, 0.35, 2.8, 0.06, 'SafariCoral');

    // Stylized Terracotta Rim Boulders framing the meadow vista
    const boulders = [
        [-75, 4.5, 95, 16, 9, 14, 0.3],
        [78, 5.0, 100, 18, 10, 16, -0.4],
        [-84, 3.8, -10, 14, 7.6, 18, 0.6],
        [86, 4.2, 15, 15, 8.4, 16, -0.2],
        [0, 6.0, 126, 26, 12, 14, 0.1],
        [-22, 2.2, 35, 5.5, 4.4, 5.0, 0.5],
        [24, 1.8, -22, 4.8, 3.6, 4.6, -0.5],
    ];
    for (const [x, y, z, sx, sy, sz, ry] of boulders) {
        g.addBeveledBox(x, y, z, sx, sy, sz, 0.65, 'RockTerracotta', ry, 0, 0);
    }

    return g.toGlbBuffer();
}

// ==================== Bake & Validate ====================
const outputs = [
    ['safari_rig_chassis.glb', buildSafariRigChassis()],
    ['safari_wheel.glb', buildSafariWheel()],
    ['cargo_crate.glb', buildCargoCrate()],
    ['test_meadow_course.glb', buildTestMeadowCourse()],
];

for (const [name, buf] of outputs) {
    const outPath = path.join(modelsDir, name);
    fs.writeFileSync(outPath, buf);
    console.log(`Baked ${name} (${(buf.length / 1024).toFixed(1)} KB)`);
}

// Validate every .glb against Gate Engine's own parseGlb()
const esbuildUrl = pathToFileURL(path.join(gateEngineDir, 'node_modules', 'esbuild', 'lib', 'main.js')).href;
const { build } = await import(esbuildUrl);
const cacheDir = path.join(projectRoot, '.cache');
fs.mkdirSync(cacheDir, { recursive: true });
const validatorBundle = path.join(cacheDir, 'validate_glb.mjs');
await build({
    entryPoints: [path.join(gateEngineDir, 'src', 'shared', 'assets', 'glb_model_asset.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'es2022',
    outfile: validatorBundle,
});
const { parseGlb } = await import(pathToFileURL(validatorBundle).href);

const utf8Decoder = new TextDecoder('utf-8');
const decodeUtf8 = (bytes) => utf8Decoder.decode(bytes);
for (const [name] of outputs) {
    const outPath = path.join(modelsDir, name);
    const bytes = new Uint8Array(fs.readFileSync(outPath));
    const parsed = parseGlb(bytes, decodeUtf8);
    const partCount = parsed.parts?.length ?? 0;
    console.log(`Validated ${name} via Gate parseGlb(): ${partCount} material primitives OK`);
}
