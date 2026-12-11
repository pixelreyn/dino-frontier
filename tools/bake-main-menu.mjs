/**
 * Dino Frontier — Main Menu & Overarching GameFlowController Scene Baker (`tools/bake-main-menu.mjs`)
 *
 * Emits:
 *   - `assets/models/world/landmarks/menu_vista_ground.glb` (sculpted 180m x 180m golden-hour meadow overlook + pond basin)
 *   - `assets/models/world/landmarks/menu_vista_water.glb`  (crystal reflective pond surface for live SSR/water preview)
 *   - `assets/scenes/main.node` (persistent `GameFlowController` + `MainMenuController` + live 3D Frontier Vista Diorama!)
 *
 * Usage:
 *   node dino-frontier/tools/bake-main-menu.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { validateGlbsWithGate } from './glb-sculpt.mjs';

function makePngBuffer(width, height, rgba) {
    const raw = Buffer.alloc(height * (1 + width * 4));
    for (let y = 0; y < height; y++) {
        const rowOff = y * (1 + width * 4);
        raw[rowOff] = 0;
        rgba.copy(raw, rowOff + 1, y * width * 4, (y + 1) * width * 4);
    }
    const idat = zlib.deflateSync(raw, { level: 6 });
    const crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        crcTable[i] = c >>> 0;
    }
    const crc32 = (buf) => {
        let c = 0xffffffff;
        for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type, data) => {
        const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
        const tb = Buffer.from(type, 'ascii');
        const cb = Buffer.alloc(4); cb.writeUInt32BE(crc32(Buffer.concat([tb, data])), 0);
        return Buffer.concat([len, tb, data, cb]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', ihdr),
        chunk('IDAT', idat),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const gateEngineDir = path.resolve(projectRoot, '..', 'gate-engine');

function pad4(buf) {
    const rem = buf.length % 4;
    return rem === 0 ? buf : Buffer.concat([buf, Buffer.alloc(4 - rem)]);
}

function writeGlb(outPath, primList) {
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
        const comps = type === 'VEC3' ? 3 : (type === 'VEC4' ? 4 : (type === 'VEC2' ? 2 : 1));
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

    const images = [];
    const textures = [];
    const samplers = [];

    for (const pr of primList) {
        // Convert Gate LH (+X right, +Y up, +Z forward) to standard glTF RH (-X, reversed winding)
        const rhPos = new Float32Array(pr.pos);
        const rhNorm = new Float32Array(pr.norm);
        const rhIdx = new Uint16Array(pr.idx);
        for (let i = 0; i < rhPos.length; i += 3) {
            rhPos[i] = rhPos[i] === 0 ? 0 : -rhPos[i];
            rhNorm[i] = rhNorm[i] === 0 ? 0 : -rhNorm[i];
        }
        for (let i = 0; i < rhIdx.length; i += 3) {
            const t = rhIdx[i + 1]; rhIdx[i + 1] = rhIdx[i + 2]; rhIdx[i + 2] = t;
        }
        const attrs = {
            POSITION: pushAcc(rhPos, 'VEC3', 5126, 34962, true),
            NORMAL: pushAcc(rhNorm, 'VEC3', 5126, 34962),
            TEXCOORD_0: pushAcc(pr.uv, 'VEC2', 5126, 34962),
        };
        const idxAcc = pushAcc(rhIdx, 'SCALAR', 5123, 34963);
        const mat = JSON.parse(JSON.stringify(pr.material));
        if (pr.pngBuf) {
            const bv = pushView(pr.pngBuf);
            const imgIdx = images.length;
            images.push({ bufferView: bv, mimeType: 'image/png' });
            if (samplers.length === 0) samplers.push({ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 });
            const texIdx = textures.length;
            textures.push({ sampler: 0, source: imgIdx });
            mat.pbrMetallicRoughness.baseColorTexture = { index: texIdx };
        }
        const matIdx = materials.length;
        materials.push(mat);
        primitives.push({ attributes: attrs, indices: idxAcc, material: matIdx });
    }

    const binBuf = Buffer.concat(binParts);
    const gltf = {
        asset: { version: '2.0', generator: 'dino-frontier-bake-main-menu' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0, name: path.basename(outPath, '.glb') }],
        meshes: [{ primitives }],
        materials,
        buffers: [{ byteLength: binBuf.length }],
        bufferViews,
        accessors,
    };
    if (images.length > 0) { gltf.images = images; gltf.textures = textures; gltf.samplers = samplers; }
    let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
    const pad = (4 - (jsonBuf.length % 4)) % 4;
    if (pad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(pad, 0x20)]);
    const total = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
    const hdr = Buffer.alloc(12);
    hdr.write('glTF', 0, 4, 'ascii'); hdr.writeUInt32LE(2, 4); hdr.writeUInt32LE(total, 8);
    const jHdr = Buffer.alloc(8); jHdr.writeUInt32LE(jsonBuf.length, 0); jHdr.write('JSON', 4, 4, 'ascii');
    const bHdr = Buffer.alloc(8); bHdr.writeUInt32LE(binBuf.length, 0); bHdr.write('BIN\0', 4, 4, 'ascii');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, Buffer.concat([hdr, jHdr, jsonBuf, bHdr, binBuf]));
}

function sampleVistaHeight(x, z) {
    // Gentle rolling foreground meadow sloping into a crystal reflective pond at (6, 9) and rising into forested hills behind (z > 28)
    let h = Math.sin(x * 0.045) * 0.55 + Math.cos(z * 0.04) * 0.45 + Math.sin((x + z) * 0.08) * 0.22;
    // Flat cozy overlook camp pad around (-5, -5)
    const campD = Math.hypot((x + 5) / 13, (z + 5) / 12);
    if (campD < 1.3) {
        const w = Math.max(0, Math.min(1, 1 - (campD - 0.55) / 0.75));
        const s = w * w * (3 - 2 * w);
        h = h * (1 - s) + 0.35 * s;
    }
    // Shimmering foreground watering hole at (6.5, 9.5)
    const pondD = Math.hypot((x - 6.5) / 12.5, (z - 9.5) / 9.5);
    if (pondD < 1.35) {
        const w = Math.max(0, Math.min(1, 1 - pondD / 1.35));
        const s = w * w * (3 - 2 * w);
        h -= s * 2.45;
    }
    // Scenic rising backdrop hills behind the clearing (z > 26) & distant sides
    const backT = Math.max(0, Math.min(1, (z - 24) / 72));
    h += backT * backT * (22 + Math.sin(x * 0.045) * 6.5);
    const edgeR = Math.hypot(x, z - 12);
    if (edgeR > 64) {
        const et = Math.min(1, (edgeR - 64) / 48);
        h += et * et * 18;
    }
    return h;
}

// 1. Bake 48x48 textured grassy meadow overlook GLB (with embedded 256x256 painterly meadow/dirt/shore PNG!)
const outModelsDir = path.join(projectRoot, 'assets', 'models', 'world', 'landmarks');
const groundGlbPath = path.join(outModelsDir, 'menu_vista_ground.glb');
const waterGlbPath = path.join(outModelsDir, 'menu_vista_water.glb');

{
    const N = 48;
    const span = 210;
    const half = span * 0.5;
    const pos = new Float32Array((N + 1) * (N + 1) * 3);
    const norm = new Float32Array((N + 1) * (N + 1) * 3);
    const uv = new Float32Array((N + 1) * (N + 1) * 2);
    const idx = [];

    for (let iz = 0; iz <= N; iz++) {
        for (let ix = 0; ix <= N; ix++) {
            const x = -half + (ix / N) * span;
            const z = -half + (iz / N) * span + 18;
            const y = sampleVistaHeight(x, z);
            const vi = iz * (N + 1) + ix;
            pos[vi * 3] = x; pos[vi * 3 + 1] = y; pos[vi * 3 + 2] = z;
            uv[vi * 2] = ix / N; uv[vi * 2 + 1] = iz / N;

            const eps = 1.2;
            const nx = sampleVistaHeight(x - eps, z) - sampleVistaHeight(x + eps, z);
            const ny = 2 * eps;
            const nz = sampleVistaHeight(x, z - eps) - sampleVistaHeight(x, z + eps);
            const nl = Math.hypot(nx, ny, nz) || 1;
            norm[vi * 3] = nx / nl; norm[vi * 3 + 1] = ny / nl; norm[vi * 3 + 2] = nz / nl;
        }
    }
    for (let iz = 0; iz < N; iz++) {
        for (let ix = 0; ix < N; ix++) {
            const a = iz * (N + 1) + ix;
            const b = a + 1;
            const c = a + (N + 1);
            const d = c + 1;
            idx.push(a, c, d, a, d, b);
        }
    }

    // Paint rich 256x256 emerald meadow + campfire dirt clearing + sandy pond bank + wildflower flecks!
    const T = 256;
    const rgba = Buffer.alloc(T * T * 4);
    for (let py = 0; py < T; py++) {
        for (let px = 0; px < T; px++) {
            const u = px / (T - 1);
            const v = py / (T - 1);
            const x = -half + u * span;
            const z = -half + v * span + 18;
            const eps = 1.2;
            const nx = sampleVistaHeight(x - eps, z) - sampleVistaHeight(x + eps, z);
            const nz = sampleVistaHeight(x, z - eps) - sampleVistaHeight(x, z + eps);
            const nl = Math.hypot(nx, 2 * eps, nz) || 1;
            const slope = Math.hypot(nx / nl, nz / nl);

            const n1 = Math.sin(x * 0.14) * Math.cos(z * 0.13) * 0.5 + 0.5;
            const n2 = Math.sin(x * 0.65 + z * 0.48) * Math.cos(x * 0.52 - z * 0.71) * 0.5 + 0.5;
            const grit = Math.sin(px * 1.9 + py * 2.3) * Math.cos(px * 2.7 - py * 1.6);

            let r = 74 + n1 * 34 + n2 * 14 + grit * 6;
            let g = 136 + n1 * 40 + n2 * 18 + grit * 7;
            let b = 46 + n1 * 18 + n2 * 8 + grit * 4;

            // Cozy worn dirt around campsite & parked Safari Rig
            const campD = Math.hypot((x + 5.2) / 10.5, (z + 4.8) / 8.8);
            if (campD < 1.0) {
                const t = Math.pow(1 - campD, 1.35) * 0.78;
                r = r * (1 - t) + (152 + grit * 10) * t;
                g = g * (1 - t) + (116 + grit * 8) * t;
                b = b * (1 - t) + (74 + grit * 6) * t;
            }
            // Sandy-loam shoreline around the watering hole
            const pondD = Math.hypot((x - 6.5) / 14.8, (z - 9.5) / 11.4);
            if (pondD < 1.14) {
                const t = Math.min(1, (1.14 - pondD) * 2.1);
                r = r * (1 - t) + (144 + grit * 9) * t;
                g = g * (1 - t) + (122 + grit * 8) * t;
                b = b * (1 - t) + (82 + grit * 6) * t;
            }
            // Warm rocky hillside accents on steeper backdrop hills
            if (slope > 0.30) {
                const t = Math.min(1, (slope - 0.30) * 2.8);
                r = r * (1 - t) + (134 + grit * 8) * t;
                g = g * (1 - t) + (114 + grit * 7) * t;
                b = b * (1 - t) + (88 + grit * 6) * t;
            }
            const o = (py * T + px) * 4;
            rgba[o] = Math.max(0, Math.min(255, Math.round(r)));
            rgba[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
            rgba[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
            rgba[o + 3] = 255;
        }
    }
    const pngBuf = makePngBuffer(T, T, rgba);

    writeGlb(groundGlbPath, [{
        pos, norm, uv, idx, pngBuf,
        material: {
            name: 'MenuVistaMeadowMat',
            pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0.0, roughnessFactor: 0.90 },
        },
    }]);
}

// 2. Bake crystal reflective pond disk at (6.5, -0.58, 9.5)
{
    const segs = 32;
    const rx = 13.5, rz = 10.5, wy = -0.52;
    const pos = [0, wy, 0], norm = [0, 1, 0], uv = [0.5, 0.5], idx = [];
    for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        pos.push(ca * rx, wy, sa * rz);
        norm.push(0, 1, 0);
        uv.push(0.5 + ca * 0.5, 0.5 + sa * 0.5);
    }
    for (let i = 1; i <= segs; i++) idx.push(0, i + 1, i);
    writeGlb(waterGlbPath, [{
        pos: new Float32Array(pos),
        norm: new Float32Array(norm),
        uv: new Float32Array(uv),
        idx,
        material: {
            name: 'MenuPondWaterMat',
            alphaMode: 'BLEND',
            pbrMetallicRoughness: { baseColorFactor: [0.14, 0.68, 0.78, 0.84], metallicFactor: 0.14, roughnessFactor: 0.08 },
        },
    }]);
}

await validateGlbsWithGate(gateEngineDir, path.join(projectRoot, '.cache', 'glb-validate'), [groundGlbPath, waterGlbPath]);

// 3. Build Live 3D Vista Main Menu Scene (`assets/scenes/main.node`)
function quatY(yaw) {
    const h = yaw * 0.5;
    return { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) };
}
function makeNode(id, name, opts = {}) {
    return {
        id, name,
        active: opts.active ?? true,
        visible: opts.visible ?? true,
        renderSpace: opts.renderSpace ?? 'world',
        position: opts.position ?? { x: 0, y: 0, z: 0 },
        rotation: opts.rotation ?? { x: 0, y: 0, z: 0, w: 1 },
        scale: opts.scale ?? { x: 1, y: 1, z: 1 },
        components: opts.components ?? [],
        children: opts.children ?? [],
    };
}
function comp(id, type, fields = {}) {
    return { id, type, active: true, visible: true, fields };
}
function propNode(id, name, asset, x, z, yaw = 0, s = 1, yOff = 0, castShadows = true) {
    const y = sampleVistaHeight(x, z) + yOff;
    return makeNode(id, name, {
        position: { x, y, z },
        rotation: quatY(yaw),
        scale: { x: s, y: s, z: s },
        components: [comp(`c_${id}`, 'Mesh3D', { asset, castShadows, receiveShadows: true })],
    });
}

// Hand-composed Golden-Hour Frontier Overlook Diorama (zero overlap with left menu rail; lush silhouettes right of center!)
const dioramaProps = [
    // Parked Hero Safari Rig by the glowing campfire & supply crates
    makeNode('n_menu_rig', 'MenuHeroSafariRig', {
        position: { x: -3.2, y: sampleVistaHeight(-3.2, -5.5) + 0.68, z: -5.5 },
        rotation: quatY(0.58),
        components: [comp('c_menu_rig_m', 'Mesh3D', { asset: 'assets/models/safari_rig_chassis.glb', castShadows: true, receiveShadows: true })],
        children: [
            makeNode('n_mw_fl', 'WheelFL', { position: { x: -0.92, y: -0.26, z:  1.34 }, components: [comp('c_mw_fl', 'Mesh3D', { asset: 'assets/models/safari_wheel.glb', castShadows: true, receiveShadows: true })] }),
            makeNode('n_mw_fr', 'WheelFR', { position: { x:  0.92, y: -0.26, z:  1.34 }, components: [comp('c_mw_fr', 'Mesh3D', { asset: 'assets/models/safari_wheel.glb', castShadows: true, receiveShadows: true })] }),
            makeNode('n_mw_rl', 'WheelRL', { position: { x: -0.92, y: -0.26, z: -1.34 }, components: [comp('c_mw_rl', 'Mesh3D', { asset: 'assets/models/safari_wheel.glb', castShadows: true, receiveShadows: true })] }),
            makeNode('n_mw_rr', 'WheelRR', { position: { x:  0.92, y: -0.26, z: -1.34 }, components: [comp('c_mw_rr', 'Mesh3D', { asset: 'assets/models/safari_wheel.glb', castShadows: true, receiveShadows: true })] }),
        ],
    }),
    // Cozy glowing campsite & ranch arch
    makeNode('n_menu_campfire', 'MenuCampfire', {
        position: { x: -7.8, y: sampleVistaHeight(-7.8, -2.5), z: -2.5 },
        components: [comp('c_mcf_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/stone_campfire.glb', castShadows: true, receiveShadows: true })],
        children: [
            makeNode('n_menu_fire_light', 'CampfireWarmLight', {
                position: { x: 0, y: 1.15, z: 0 },
                components: [comp('c_mcf_l', 'Light3D', { lightType: 'point', color: { x: 1.0, y: 0.62, z: 0.24, w: 1 }, intensity: 4.5, range: 16, castShadows: false })],
            }),
        ],
    }),
    propNode('n_menu_crates', 'MenuSupplyKit', 'assets/models/world/landmarks/homestead_supply_kit.glb', -9.4, -5.8, 0.85, 1.05),
    propNode('n_menu_arch', 'MenuWelcomeArch', 'assets/models/world/landmarks/ranch_welcome_arch.glb', -14.5, 16.5, 0.35, 1.05),
    // Spinning Homestead Windmill on the distant golden ridge!
    makeNode('n_menu_windmill', 'MenuHorizonWindmill', {
        position: { x: -24.0, y: sampleVistaHeight(-24.0, 34.0), z: 34.0 },
        rotation: quatY(0.45),
        scale: { x: 1.15, y: 1.15, z: 1.15 },
        components: [comp('c_mwm_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/homestead_windmill.glb', castShadows: true, receiveShadows: true })],
        children: [
            makeNode('n_menu_wm_blades', 'MenuWindmillBlades', {
                position: { x: 0, y: 11.4, z: 1.05 },
                components: [
                    comp('c_mwm_bm', 'Mesh3D', { asset: 'assets/models/world/landmarks/homestead_windmill_blades.glb', castShadows: true, receiveShadows: true }),
                    comp('c_mwm_sp', 'WindmillSpinner', { spinSpeed: 1.05 }),
                ],
            }),
        ],
    }),
    // Hero Dinosaurs peacefully overlooking the watering hole!
    propNode('n_menu_trike', 'MenuHeroTriceratops', 'assets/models/dinos/triceratops.glb', 11.5, 0.5, -1.85, 1.12),
    propNode('n_menu_galli1', 'MenuHeroGallimimus_1', 'assets/models/dinos/gallimimus.glb', 1.8, 2.2, 0.72, 1.05),
    propNode('n_menu_galli2', 'MenuHeroGallimimus_2', 'assets/models/dinos/gallimimus.glb', 4.6, 0.4, -0.45, 0.96),
    propNode('n_menu_raptor', 'MenuHeroRaptor', 'assets/models/dinos/velociraptor.glb', 19.5, 15.5, -2.35, 1.08),
    // Lush Cathedral Giant Redwoods, Alpine Pines, Acacias & Ancient Baobab framing the backdrop!
    propNode('n_mt_rw1', 'VistaRedwood_1', 'assets/models/world/flora/giant_redwood.glb',  14.0, 29.0, 0.4, 1.18, -0.4),
    propNode('n_mt_rw2', 'VistaRedwood_2', 'assets/models/world/flora/giant_redwood.glb',  24.0, 24.0, 1.9, 1.24, -0.4),
    propNode('n_mt_rw3', 'VistaRedwood_3', 'assets/models/world/flora/giant_redwood.glb',   2.5, 34.0, 3.1, 1.15, -0.4),
    propNode('n_mt_rw4', 'VistaRedwood_4', 'assets/models/world/flora/giant_redwood.glb', -10.0, 36.0, 4.4, 1.20, -0.4),
    propNode('n_mt_rw5', 'VistaRedwood_5', 'assets/models/world/flora/giant_redwood.glb',  34.0, 34.0, 2.6, 1.28, -0.5),
    propNode('n_mt_rw6', 'VistaRedwood_6', 'assets/models/world/flora/giant_redwood.glb', -28.0, 26.0, 0.9, 1.16, -0.4),
    propNode('n_mt_ap1', 'VistaPine_1',    'assets/models/world/flora/alpine_pine.glb',     8.5, 25.0, 1.1, 1.18, -0.25),
    propNode('n_mt_ap2', 'VistaPine_2',    'assets/models/world/flora/alpine_pine.glb',    20.0, 18.0, 2.7, 1.12, -0.25),
    propNode('n_mt_ap3', 'VistaPine_3',    'assets/models/world/flora/alpine_pine.glb',    -4.5, 28.0, 0.2, 1.15, -0.25),
    propNode('n_mt_ap4', 'VistaPine_4',    'assets/models/world/flora/alpine_pine.glb',   -19.0, 22.0, 3.8, 1.10, -0.25),
    propNode('n_mt_sp1', 'VistaSpruce_1',  'assets/models/world/flora/drooping_spruce.glb',17.5, 31.0, 0.6, 1.18, -0.25),
    propNode('n_mt_sp2', 'VistaSpruce_2',  'assets/models/world/flora/drooping_spruce.glb',-6.0, 31.0, 2.1, 1.22, -0.25),
    propNode('n_mt_ac1', 'VistaAcacia_1',  'assets/models/world/flora/safari_acacia.glb',  21.0,  2.5, 0.9, 1.28, -0.15),
    propNode('n_mt_bb1', 'VistaBaobab_1',  'assets/models/world/flora/baobab_ancient.glb', 28.0, 12.0, 1.6, 1.15, -0.25),
    // Shoreline ferns, mossy boulders, nurse log, cattails & floating water lilies
    propNode('n_mp_b1', 'VistaBoulder_1', 'assets/models/world/flora/mossy_boulder.glb',  14.5,  8.2, 0.5, 1.45, -0.18),
    propNode('n_mp_b2', 'VistaBoulder_2', 'assets/models/world/flora/mossy_boulder.glb',  -2.5, 14.2, 2.2, 1.35, -0.18),
    propNode('n_mp_b3', 'VistaBoulder_3', 'assets/models/world/flora/mossy_boulder.glb',  16.8, -4.2, 1.3, 1.30, -0.15),
    propNode('n_mp_lg', 'VistaMossLog',   'assets/models/world/flora/fallen_mossy_log.glb',-1.2, 18.0, 0.62, 1.25, -0.10),
    propNode('n_mp_f1', 'VistaFern_1',    'assets/models/world/flora/sword_fern_bank.glb', 12.2,  5.5, 0.4, 1.45, -0.05, false),
    propNode('n_mp_f2', 'VistaFern_2',    'assets/models/world/flora/sword_fern_bank.glb', -1.8,  9.5, 1.9, 1.50, -0.05, false),
    propNode('n_mp_f3', 'VistaFern_3',    'assets/models/world/flora/sword_fern_bank.glb',  9.5, 17.5, 3.1, 1.55, -0.05, false),
    propNode('n_mp_f4', 'VistaFern_4',    'assets/models/world/flora/sword_fern_bank.glb', -8.8,  2.4, 0.8, 1.40, -0.05, false),
    propNode('n_mp_r1', 'VistaReeds_1',   'assets/models/world/flora/cattail_reed.glb',    -1.0,  6.5, 0.3, 1.25, -0.08, false),
    propNode('n_mp_r2', 'VistaReeds_2',   'assets/models/world/flora/cattail_reed.glb',    13.2, 13.5, 2.1, 1.30, -0.08, false),
    propNode('n_mp_r3', 'VistaReeds_3',   'assets/models/world/flora/cattail_reed.glb',     2.0, 16.5, 4.2, 1.20, -0.08, false),
    makeNode('n_mp_l1', 'VistaLily_1', { position: { x: 5.5, y: -0.47, z: 8.8 }, rotation: quatY(0.5), scale: { x: 1.3, y: 1.3, z: 1.3 }, components: [comp('c_mp_l1', 'Mesh3D', { asset: 'assets/models/world/flora/water_lily_pad.glb', castShadows: false, receiveShadows: true })] }),
    makeNode('n_mp_l2', 'VistaLily_2', { position: { x: 8.8, y: -0.47, z: 11.4 }, rotation: quatY(2.3), scale: { x: 1.45, y: 1.45, z: 1.45 }, components: [comp('c_mp_l2', 'Mesh3D', { asset: 'assets/models/world/flora/water_lily_pad.glb', castShadows: false, receiveShadows: true })] }),
    makeNode('n_mp_l3', 'VistaLily_3', { position: { x: 3.4, y: -0.47, z: 11.8 }, rotation: quatY(4.1), scale: { x: 1.15, y: 1.15, z: 1.15 }, components: [comp('c_mp_l3', 'Mesh3D', { asset: 'assets/models/world/flora/water_lily_pad.glb', castShadows: false, receiveShadows: true })] }),
];

const mainMenuScene = {
    version: 1,
    roots: [
        // Persistent Overarching GameFlowController + Screen-Space Main Menu UI Root
        makeNode('n_flow_root', 'GameFlowController', {
            renderSpace: 'screen',
            components: [
                comp('c_flow', 'GameFlowController', {}),
                comp('c_menu_ctrl', 'MainMenuController', {
                    flowController: 'c_flow',
                    vistaCameraNode: 'n_menu_cam',
                }),
            ],
        }),
        makeNode('n_menu_settings', 'SceneSettings', {
            components: [
                comp('c_menu_ss', 'SceneSettings3D', {
                    lightingQuality: 'inherit', ambientColor: { x: 1, y: 0.96, z: 0.90, w: 1 }, ambientIntensity: 0.16,
                    skyLightMode: 'inherit', skyLightIntensity: 1.0, specularIblIntensity: 1.0, skyLightSource: 'skybox',
                    skyZenithColor: { x: 0.22, y: 0.46, z: 0.86, w: 1 }, skyHorizonColor: { x: 0.86, y: 0.82, z: 0.72, w: 1 }, skyGroundColor: { x: 0.22, y: 0.24, z: 0.16, w: 1 },
                    multiBounceAo: 1, backgroundMode: 'default', backgroundColor: { x: 0, y: 0, z: 0, w: 1 },
                    fogMode: 'height', fogColor: { x: 0.82, y: 0.84, z: 0.78, w: 1 }, fogNear: 1, fogFar: 600, fogDensity: 0.0042,
                    fogHeight: 4.5, fogHeightFalloff: 0.08, fogMaxOpacity: 0.48, fogStartDistance: 24,
                    fogInscatteringColor: { x: 1.0, y: 0.80, z: 0.48, w: 1 }, fogInscatteringExponent: 6, fogInscatteringIntensity: 0.78,
                    toneMapping: 'aces', toneMappingExposure: 1.04, postProcessMode: 'inherit', antiAliasing: 'inherit',
                    autoExposure: 'inherit', autoExposureMinEv: -1.5, autoExposureMaxEv: 2, autoExposureSpeed: 2.5,
                    saturation: 1.05, contrast: 1.03, vignetteIntensity: 0.12, ssrQuality: 'inherit', ssrIntensity: 0.8, ssrMaxDistance: 40,
                    ssgiQuality: 'inherit', ssgiIntensity: 0.7, ssgiRadius: 8, bloomEnabled: 'inherit', bloomThreshold: 0.82,
                    bloomSoftKnee: 0.5, bloomIntensity: 0.30, bloomRadius: 1, aoQuality: 'inherit', aoRadius: 1.6, aoIntensity: 1, aoBias: 0.03,
                    shadowMapSize: null, shadowBias: null, shadowNormalBias: null, shadowIntensity: 1, shadowRadius: 1, shadowDistance: null,
                    shadowFit: 'inherit', shadowQuality: 'inherit', shadowCascades: null, contactShadows: 'inherit', contactShadowLength: 0.45, contactShadowIntensity: 0.65,
                }),
            ],
        }),
        makeNode('n_menu_sky', 'MenuSkybox', {
            components: [
                comp('c_menu_sky', 'Skybox3D', {
                    drawOrder: 0, mode: 'procedural', exposure: 1.06, rotation: 0,
                    positiveX: '', negativeX: '', positiveY: '', negativeY: '', positiveZ: '', negativeZ: '',
                    sunSync: 'auto', cloudCoverage: 0.85, sunDirection: { x: 0.56, y: 0.48, z: -0.67 },
                    sunColor: { x: 1.0, y: 0.86, z: 0.62, w: 1.0 }, sunIntensity: 1.45,
                    skyTint: { x: 0.42, y: 0.70, z: 0.96, w: 1.0 }, groundColor: { x: 0.30, y: 0.42, z: 0.24, w: 1.0 },
                    horizonSharpness: 1.4, atmosphereThickness: 1.35, mieCoefficient: 0.007, mieDirectionalG: 0.84, rayleighCoefficient: 2.0,
                    topColor: { x: 0.42, y: 0.66, z: 0.96, w: 1.0 }, bottomColor: { x: 1.0, y: 0.92, z: 0.80, w: 1.0 },
                    gradientExponent: 1, backgroundColor: { x: 0.5, y: 0.5, z: 0.5, w: 1.0 },
                }),
            ],
        }),
        makeNode('n_menu_cam', 'MainMenuCamera', {
            position: { x: -11.5, y: 6.2, z: -20.1 },
            rotation: { x: 0.05, y: 0.16, z: -0.01, w: 0.985 },
            components: [
                comp('c_menu_cam', 'Camera', { isMain: true, orthographic: false, verticalFov: 0.84, near: 0.2, far: 1200, resizeMode: 'hor-plus' }),
            ],
        }),
        makeNode('n_menu_ground', 'MenuVistaGround', {
            components: [comp('c_menu_ground', 'Mesh3D', { asset: 'assets/models/world/landmarks/menu_vista_ground.glb', castShadows: false, receiveShadows: true })],
        }),
        makeNode('n_menu_water', 'MenuVistaWater', {
            position: { x: 6.5, y: 0, z: 9.5 },
            components: [comp('c_menu_water', 'Mesh3D', {
                asset: 'assets/models/world/landmarks/menu_vista_water.glb',
                material: { path: 'assets/materials/stylized_water.material' },
                castShadows: false,
                receiveShadows: true,
            })],
        }),
        makeNode('n_menu_diorama', 'MenuFrontierDiorama', { children: dioramaProps }),
        makeNode('n_menu_atmo', 'Atmo_MenuValleyMist', {
            position: { x: 8, y: 7.5, z: 34 },
            components: [
                comp('c_menu_atmo', 'AtmosphereVolume3D', {
                    shape: 'ellipsoid',
                    extents: { x: 48, y: 12, z: 24 },
                    edgeFalloff: 0.45,
                    heightFalloff: 0.72,
                    blendWeight: 1.0,
                    priority: 1,
                    startDistance: 12.0,
                    fogColor: { x: 0.96, y: 0.88, z: 0.70, w: 1.0 },
                    fogDensity: 0.0085,
                    fogMaxOpacity: 0.44,
                    sunScatter: 0.85,
                    noiseScale: 0.055,
                    noiseStrength: 0.50,
                    driftVelocity: { x: 0.35, y: 0.04, z: -0.18 },
                }),
            ],
        }),
        makeNode('n_menu_sun', 'SunKeyLight', {
            position: { x: -35, y: 55, z: -45 },
            rotation: { x: 0.30, y: -0.38, z: 0.12, w: 0.866 },
            components: [
                comp('c_menu_sun', 'Light3D', {
                    lightType: 'directional', color: { x: 1.0, y: 0.89, z: 0.72, w: 1.0 }, intensity: 3.15,
                    range: 10, angle: 45, affectsAllLayers: true, castShadows: true,
                    shadowMapSize: null, shadowBias: -0.0005, shadowNormalBias: 0.025, shadowIntensity: 1,
                    shadowRadius: null, shadowDistance: null, shadowFit: 'camera', shadowQuality: 'pcf-soft', shadowCascades: null,
                }),
            ],
        }),
    ],
};

const outScenePath = path.join(projectRoot, 'assets', 'scenes', 'main.node');
fs.writeFileSync(outScenePath, JSON.stringify(mainMenuScene, null, 2) + '\n', 'utf8');
console.log(`Wrote Main Menu & GameFlowController scene: assets/scenes/main.node (${dioramaProps.length} diorama props, live 3D golden-hour vista)`);
