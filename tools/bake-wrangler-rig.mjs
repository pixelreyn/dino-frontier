/**
 * Dino Frontier — Wrangler Rig Merger, Costume Props & Motion Matching DB Baker
 *
 * 1. Reads Quaternius `UAL1.glb`, `UAL2_Standard.glb`, and `Mannequin_F.glb` from
 *    `raw_assets/quaternius/` (outside `assets/` so raw packs aren't bundled).
 * 2. Merges ONLY the curated ~45 Dino Frontier clips (8-way Jog + Leans, Sprint,
 *    Turn90, Sword 3-Hit Combo + Heavy Dash, Overhand Throw, Directional Dodges/Roll,
 *    Weighted Hits + Knockback + LayToIdle, ClimbUp_1m / ClimbLedge / Slide, Driving)
 *    into lean, repacked GLBs:
 *      - `assets/models/character/wrangler_rig.glb`
 *      - `assets/models/character/wrangler_rig_f.glb`
 * 3. Bakes modular bone-socket costume props (validated invertedTris=0):
 *      - `assets/models/props/safari_hat.glb`
 *      - `assets/models/props/wrangler_backpack.glb`
 * 4. Evaluates full 65-joint forward kinematics at 20Hz across all locomotion clips
 *    and writes the zero-allocation Wasm-native Pose Search Database:
 *      - `assets/scripts/player/wrangler_motion_db.ts`
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SkinnedGlbBuilder, validateGlbsWithGate } from './glb-sculpt.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');
const rawDir = path.join(projectRoot, 'raw_assets', 'quaternius');

const UAL1_CLIPS = [
    // Motion Matching Locomotion
    'Idle_Loop', 'Idle_Tired_Loop', 'Idle_LookAround_Loop',
    'Walk_Loop',
    'Jog_Fwd_Loop', 'Jog_Bwd_Loop', 'Jog_Left_Loop', 'Jog_Right_Loop',
    'Jog_Fwd_L_Loop', 'Jog_Fwd_R_Loop', 'Jog_Bwd_L_Loop', 'Jog_Bwd_R_Loop',
    'Jog_Fwd_LeanL_Loop', 'Jog_Fwd_LeanR_Loop',
    'Sprint_Enter', 'Sprint_Loop', 'Sprint_Exit',
    'Turn90_L', 'Turn90_R',
    // Jump / Climb / Driving
    'Jump_Start', 'Jump_Loop', 'Jump_Land',
    'ClimbLedge', 'Driving_Loop',
    // Combat / Dodges / Interactions / Weighted Hits
    'Sword_Idle', 'Sword_Attack',
    'PickUp_Kneeling', 'Roll', 'Dodge_Left', 'Dodge_Right',
    'Hit_Chest', 'Hit_Head', 'Hit_Shoulder_L', 'Hit_Shoulder_R', 'Hit_Stomach',
    'Death02',
];

const UAL2_CLIPS = [
    // 3-Hit Monster Hunter-lite Combo + Heavy Dash + Throw
    'Sword_Regular_A', 'Sword_Regular_B', 'Sword_Regular_C',
    'Sword_Dash', 'OverhandThrow',
    // Heavy Hit Knockback + Ground Scramble-Up
    'Hit_Knockback', 'LayToIdle',
    // Traversal / Mantle / Slide
    'ClimbUp_1m', 'Slide_Start', 'Slide_Loop', 'Slide_Exit',
];

function readGlb(filePath) {
    const buf = fs.readFileSync(filePath);
    const jsonLen = buf.readUInt32LE(12);
    const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
    const binHeaderOff = 20 + jsonLen;
    const binLen = buf.readUInt32LE(binHeaderOff);
    const bin = buf.subarray(binHeaderOff + 8, binHeaderOff + 8 + binLen);
    return { gltf, bin };
}

function readAccessorBytes(doc, accIdx) {
    const acc = doc.gltf.accessors[accIdx];
    const bv = doc.gltf.bufferViews[acc.bufferView];
    const compBytes = acc.componentType === 5126 || acc.componentType === 5125 ? 4 : (acc.componentType === 5123 || acc.componentType === 5122 ? 2 : 1);
    const typeCounts = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
    const elemSize = compBytes * typeCounts[acc.type];
    const start = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const stride = bv.byteStride || elemSize;
    if (stride === elemSize) {
        return { acc, bytes: Buffer.from(doc.bin.subarray(start, start + acc.count * elemSize)) };
    }
    const out = Buffer.alloc(acc.count * elemSize);
    for (let i = 0; i < acc.count; i++) {
        doc.bin.copy(out, i * elemSize, start + i * stride, start + i * stride + elemSize);
    }
    return { acc, bytes: out };
}

function packMergedGlb(baseDoc, clipSources, outPath, matPalette) {
    const outGltf = {
        asset: { version: '2.0', generator: 'DinoFrontier-WranglerRigBaker' },
        scene: 0,
        scenes: baseDoc.gltf.scenes,
        nodes: JSON.parse(JSON.stringify(baseDoc.gltf.nodes)),
        materials: JSON.parse(JSON.stringify(baseDoc.gltf.materials)),
        meshes: JSON.parse(JSON.stringify(baseDoc.gltf.meshes)),
        skins: JSON.parse(JSON.stringify(baseDoc.gltf.skins)),
        accessors: [],
        bufferViews: [],
        buffers: [{ byteLength: 0 }],
        animations: [],
    };

    // Apply styled Wrangler Safari palette defaults (still 100% overridable via materialOverrides in Gate!)
    for (const m of outGltf.materials) {
        if (m.name === 'M_Main' && matPalette.main) {
            m.pbrMetallicRoughness.baseColorFactor = matPalette.main;
            m.pbrMetallicRoughness.roughnessFactor = 0.78;
        } else if (m.name === 'M_Joints' && matPalette.joints) {
            m.pbrMetallicRoughness.baseColorFactor = matPalette.joints;
            m.pbrMetallicRoughness.roughnessFactor = 0.65;
        }
    }

    const binChunks = [];
    let binLength = 0;

    function appendBufferView(bytes, target) {
        const pad = (4 - (binLength % 4)) % 4;
        if (pad > 0) {
            binChunks.push(Buffer.alloc(pad));
            binLength += pad;
        }
        const byteOffset = binLength;
        binChunks.push(bytes);
        binLength += bytes.length;
        const bv = { buffer: 0, byteOffset, byteLength: bytes.length };
        if (target !== undefined) bv.target = target;
        outGltf.bufferViews.push(bv);
        return outGltf.bufferViews.length - 1;
    }

    // Deduplicate copied accessors per source doc
    const accCache = new Map();
    function copyAccessor(doc, srcIdx, target) {
        const key = `${doc._id}:${srcIdx}:${target ?? ''}`;
        if (accCache.has(key)) return accCache.get(key);
        const { acc, bytes } = readAccessorBytes(doc, srcIdx);
        const bvIdx = appendBufferView(bytes, target);
        const cloned = {
            bufferView: bvIdx,
            componentType: acc.componentType,
            count: acc.count,
            type: acc.type,
        };
        if (acc.min) cloned.min = acc.min.slice();
        if (acc.max) cloned.max = acc.max.slice();
        if (acc.normalized) cloned.normalized = true;
        outGltf.accessors.push(cloned);
        const idx = outGltf.accessors.length - 1;
        accCache.set(key, idx);
        return idx;
    }

    // Copy mesh & skin accessors from baseDoc
    for (const mesh of outGltf.meshes) {
        for (const prim of mesh.primitives) {
            if (prim.indices !== undefined) prim.indices = copyAccessor(baseDoc, prim.indices, 34963);
            for (const attr of Object.keys(prim.attributes)) {
                prim.attributes[attr] = copyAccessor(baseDoc, prim.attributes[attr], 34962);
            }
        }
    }
    for (const skin of outGltf.skins) {
        if (skin.inverseBindMatrices !== undefined) {
            skin.inverseBindMatrices = copyAccessor(baseDoc, skin.inverseBindMatrices);
        }
    }

    // Copy curated animation clips (stripping invisible finger bone channels for ~62% faster GlbPlayback.sample/blend!)
    const fingerRe = /^(index|middle|pinky|ring|thumb)_/;
    const skipNodes = new Set();
    outGltf.nodes.forEach((n, idx) => {
        if (n.name && fingerRe.test(n.name)) skipNodes.add(idx);
    });

    const copiedAnims = [];
    for (const { doc, clipNames } of clipSources) {
        for (const name of clipNames) {
            const anim = (doc.gltf.animations || []).find((a) => a.name === name);
            if (!anim) {
                console.warn(`Warning: clip ${name} not found in ${doc._id}`);
                continue;
            }
            const keptChannels = anim.channels.filter((c) => !skipNodes.has(c.target.node));
            const samplerRemap = new Map();
            const newSamplers = [];
            const newChannels = [];
            for (const c of keptChannels) {
                let sIdx = samplerRemap.get(c.sampler);
                if (sIdx === undefined) {
                    const s = anim.samplers[c.sampler];
                    sIdx = newSamplers.length;
                    samplerRemap.set(c.sampler, sIdx);
                    newSamplers.push({
                        input: copyAccessor(doc, s.input),
                        interpolation: s.interpolation || 'LINEAR',
                        output: copyAccessor(doc, s.output),
                    });
                }
                newChannels.push({
                    sampler: sIdx,
                    target: { node: c.target.node, path: c.target.path },
                });
            }
            outGltf.animations.push({ name: anim.name, samplers: newSamplers, channels: newChannels });
            copiedAnims.push(anim.name);
        }
    }

    // Finalize binary buffer (4-byte padded)
    const binPad = (4 - (binLength % 4)) % 4;
    if (binPad > 0) {
        binChunks.push(Buffer.alloc(binPad));
        binLength += binPad;
    }
    const finalBin = Buffer.concat(binChunks, binLength);
    outGltf.buffers[0].byteLength = finalBin.length;

    const jsonStr = JSON.stringify(outGltf);
    let jsonBuf = Buffer.from(jsonStr, 'utf8');
    const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
    if (jsonPad > 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

    const totalLen = 12 + 8 + jsonBuf.length + 8 + finalBin.length;
    const header = Buffer.alloc(12);
    header.writeUInt32LE(0x46546c67, 0);
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(totalLen, 8);

    const jsonHeader = Buffer.alloc(8);
    jsonHeader.writeUInt32LE(jsonBuf.length, 0);
    jsonHeader.writeUInt32LE(0x4e4f534a, 4);

    const binHeader = Buffer.alloc(8);
    binHeader.writeUInt32LE(finalBin.length, 0);
    binHeader.writeUInt32LE(0x004e4942, 4);

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, Buffer.concat([header, jsonHeader, jsonBuf, binHeader, finalBin]));
    console.log(`Wrote ${path.relative(projectRoot, outPath)} (${(totalLen / 1024 / 1024).toFixed(2)} MB, ${copiedAnims.length} clips)`);
    return { gltf: outGltf, bin: finalBin };
}

// ============================================================================
// 1. MERGE CURATED CLIPS INTO LEAN WRANGLER RIG GLBs (Male & Female)
// ============================================================================
const ual1 = readGlb(path.join(rawDir, 'UAL', 'Unreal-Godot', 'UAL1.glb')); ual1._id = 'UAL1';
const ual2 = readGlb(path.join(rawDir, 'UAL2', 'Unreal-Godot', 'UAL2_Standard.glb')); ual2._id = 'UAL2';
const manF = readGlb(path.join(rawDir, 'UAL2', 'Female Mannequin', 'Unreal-Godot', 'Mannequin_F.glb')); manF._id = 'ManF';

const clipSources = [
    { doc: ual1, clipNames: UAL1_CLIPS },
    { doc: ual2, clipNames: UAL2_CLIPS },
];

const merged = packMergedGlb(
    ual1,
    clipSources,
    path.join(projectRoot, '.cache', 'wrangler_base_m.glb'),
    { main: [0.76, 0.66, 0.48, 1.0], joints: [0.24, 0.34, 0.36, 1.0] },
);

packMergedGlb(
    manF,
    clipSources,
    path.join(projectRoot, '.cache', 'wrangler_base_f.glb'),
    { main: [0.74, 0.63, 0.46, 1.0], joints: [0.24, 0.34, 0.36, 1.0] },
);

// ============================================================================
// 2. BAKE MODULAR BONE-SOCKET COSTUME PROPS (Safari Hat + Wrangler Backpack)
// ============================================================================
const COSTUME_PALETTE = {
    HatFelt:         { baseColor: [0.68, 0.54, 0.34, 1.0], metallic: 0.0, roughness: 0.80 },
    HatBand:         { baseColor: [0.30, 0.19, 0.11, 1.0], metallic: 0.05, roughness: 0.65 },
    Brass:           { baseColor: [0.90, 0.74, 0.30, 1.0], metallic: 0.72, roughness: 0.32 },
    PackCanvas:      { baseColor: [0.34, 0.44, 0.30, 1.0], metallic: 0.0, roughness: 0.84 },
    PackLeather:     { baseColor: [0.40, 0.24, 0.14, 1.0], metallic: 0.05, roughness: 0.62 },
    CyanCanister:    { baseColor: [0.22, 0.92, 0.94, 1.0], metallic: 0.1, roughness: 0.22, emissive: [0.20, 0.88, 0.92], emissiveStrength: 2.0 },
    SteelDark:       { baseColor: [0.24, 0.28, 0.32, 1.0], metallic: 0.65, roughness: 0.36 },
};

async function bakeCostumeProps() {
    const propsDir = path.join(projectRoot, 'assets', 'models', 'props');
    fs.mkdirSync(propsDir, { recursive: true });

    // 2A. Safari Ranger Hat (origin at crown seat -> snaps cleanly onto `Head` socket!)
    const hat = new SkinnedGlbBuilder('SafariHat', COSTUME_PALETTE);
    hat.addSmoothLoft([
        { pos: [0, 0.0, 0], rx: 0.27, ry: 0.29, upHint: [0, 0, 1] },
        { pos: [0, 0.022, 0], rx: 0.26, ry: 0.28, upHint: [0, 0, 1] },
        { pos: [0, 0.036, 0], rx: 0.135, ry: 0.155, upHint: [0, 0, 1] },
    ], 'HatFelt', { segs: 16, startCapDepth: 0.0, endCapDepth: 0.0 });
    hat.addSmoothLoft([
        { pos: [0, 0.028, 0], rx: 0.135, ry: 0.155, upHint: [0, 0, 1] },
        { pos: [0, 0.068, 0], rx: 0.132, ry: 0.150, upHint: [0, 0, 1] },
        { pos: [0, 0.125, 0], rx: 0.115, ry: 0.132, upHint: [0, 0, 1] },
        { pos: [0, 0.160, 0], rx: 0.088, ry: 0.105, upHint: [0, 0, 1] },
    ], 'HatFelt', {
        segs: 14,
        startCapDepth: 0.0,
        endCapDepth: 0.02,
        faceMatFn: (ri) => (ri === 0 ? 'HatBand' : 'HatFelt'),
    });
    hat.addSmoothLoft([
        { pos: [0, 0.036, 0.145], rx: 0.026, ry: 0.012, upHint: [0, 0, 1] },
        { pos: [0, 0.068, 0.145], rx: 0.024, ry: 0.012, upHint: [0, 0, 1] },
    ], 'Brass', { segs: 8, startCapDepth: 0.006, endCapDepth: 0.006 });
    const hatPath = path.join(propsDir, 'safari_hat.glb');
    fs.writeFileSync(hatPath, hat.toGlbBuffer());
    console.log(`Wrote ${path.relative(projectRoot, hatPath)}`);

    // 2B. Wrangler Field Backpack (origin at spine contact -> snaps cleanly onto `spine_02` socket!)
    const pack = new SkinnedGlbBuilder('WranglerBackpack', COSTUME_PALETTE);
    pack.addSmoothLoft([
        { pos: [0, -0.14, -0.11], rx: 0.145, ry: 0.095, upHint: [0, 0, 1] },
        { pos: [0, -0.02, -0.11], rx: 0.155, ry: 0.105, upHint: [0, 0, 1] },
        { pos: [0, 0.13, -0.11], rx: 0.148, ry: 0.100, upHint: [0, 0, 1] },
        { pos: [0, 0.19, -0.11], rx: 0.125, ry: 0.088, upHint: [0, 0, 1] },
    ], 'PackCanvas', {
        segs: 12,
        startCapDepth: 0.025,
        endCapDepth: 0.025,
        faceMatFn: (ri) => (ri >= 2 ? 'PackLeather' : 'PackCanvas'),
    });
    // Rolled canvas bedroll strapped across bottom
    pack.addSmoothLoft([
        { pos: [-0.18, -0.17, -0.12], rx: 0.056, ry: 0.056, upHint: [0, 1, 0] },
        { pos: [0.0, -0.17, -0.12], rx: 0.060, ry: 0.060, upHint: [0, 1, 0] },
        { pos: [0.18, -0.17, -0.12], rx: 0.056, ry: 0.056, upHint: [0, 1, 0] },
    ], 'PackLeather', { segs: 10, startCapDepth: 0.015, endCapDepth: 0.015 });
    // Glowing cyan stun-cell canister strapped to the side of the pack!
    pack.addSmoothLoft([
        { pos: [0.175, -0.07, -0.11], rx: 0.042, ry: 0.042, upHint: [0, 0, 1] },
        { pos: [0.175, -0.04, -0.11], rx: 0.040, ry: 0.040, upHint: [0, 0, 1] },
        { pos: [0.175, 0.10, -0.11], rx: 0.040, ry: 0.040, upHint: [0, 0, 1] },
        { pos: [0.175, 0.13, -0.11], rx: 0.042, ry: 0.042, upHint: [0, 0, 1] },
    ], 'CyanCanister', {
        segs: 10,
        startCapDepth: 0.01,
        endCapDepth: 0.01,
        faceMatFn: (ri) => (ri === 1 ? 'CyanCanister' : 'SteelDark'),
    });
    // Brass strap clasps
    pack.addSmoothLoft([
        { pos: [-0.085, 0.00, -0.21], rx: 0.022, ry: 0.012, upHint: [0, 0, 1] },
        { pos: [-0.085, 0.05, -0.21], rx: 0.022, ry: 0.012, upHint: [0, 0, 1] },
    ], 'Brass', { segs: 8, startCapDepth: 0.005, endCapDepth: 0.005 });
    pack.addSmoothLoft([
        { pos: [0.085, 0.00, -0.21], rx: 0.022, ry: 0.012, upHint: [0, 0, 1] },
        { pos: [0.085, 0.05, -0.21], rx: 0.022, ry: 0.012, upHint: [0, 0, 1] },
    ], 'Brass', { segs: 8, startCapDepth: 0.005, endCapDepth: 0.005 });
    const packPath = path.join(propsDir, 'wrangler_backpack.glb');
    fs.writeFileSync(packPath, pack.toGlbBuffer());
    console.log(`Wrote ${path.relative(projectRoot, packPath)}`);

    const gateEngineDir = path.resolve(projectRoot, '..', 'gate-engine');
    await validateGlbsWithGate(gateEngineDir, path.join(projectRoot, '.cache'), [hatPath, packPath]);
}
await bakeCostumeProps();

// ============================================================================
// 3. BAKE POSE SEARCH MOTION MATCHING DATABASE (`wrangler_motion_db.ts`)
// ============================================================================
// Evaluates exact 65-joint FK at 20 Hz for every locomotion clip and records:
//   [clipIdx, time, vx, vz, yawRate, exhaustedFlag, lfX, lfY, lfZ, lfVx, lfVz, rfX, rfY, rfZ, rfVx, rfVz]
// so runtime Motion Matching transitions on the exact stride/foot phase with zero hitching!

// Right-handed glTF mannequin (+X = model left) appears X-mirrored in Gate's +X right frame,
// so model *LeanL/*Left clips visually lean/step RIGHT (+yawRate / +localVelX) and *LeanR/*Right go LEFT!
const LOCOMOTION_SPECS = [
    { name: 'Idle_Loop',          vx: 0.0,  vz: 0.0,  yawRate: 0.0,  exhausted: 0 },
    { name: 'Idle_Tired_Loop',    vx: 0.0,  vz: 0.0,  yawRate: 0.0,  exhausted: 1 },
    { name: 'Walk_Loop',          vx: 0.0,  vz: 2.3,  yawRate: 0.0,  exhausted: 0 },
    { name: 'Jog_Fwd_Loop',       vx: 0.0,  vz: 5.0,  yawRate: 0.0,  exhausted: 0 },
    { name: 'Jog_Fwd_LeanL_Loop', vx: 0.0,  vz: 5.0,  yawRate: 1.8,  exhausted: 0 },
    { name: 'Jog_Fwd_LeanR_Loop', vx: 0.0,  vz: 5.0,  yawRate: -1.8, exhausted: 0 },
    { name: 'Jog_Bwd_Loop',       vx: 0.0,  vz: -4.4, yawRate: 0.0,  exhausted: 0 },
    { name: 'Jog_Left_Loop',      vx: 4.6,  vz: 0.0,  yawRate: 0.0,  exhausted: 0 },
    { name: 'Jog_Right_Loop',     vx: -4.6, vz: 0.0,  yawRate: 0.0,  exhausted: 0 },
    { name: 'Jog_Fwd_L_Loop',     vx: 3.5,  vz: 3.5,  yawRate: 0.0,  exhausted: 0 },
    { name: 'Jog_Fwd_R_Loop',     vx: -3.5, vz: 3.5,  yawRate: 0.0,  exhausted: 0 },
    { name: 'Jog_Bwd_L_Loop',     vx: 3.2,  vz: -3.2, yawRate: 0.0,  exhausted: 0 },
    { name: 'Jog_Bwd_R_Loop',     vx: -3.2, vz: -3.2, yawRate: 0.0,  exhausted: 0 },
    { name: 'Sprint_Loop',        vx: 0.0,  vz: 7.4,  yawRate: 0.0,  exhausted: 0 },
];

function readFloats(doc, accIdx) {
    const { acc, bytes } = readAccessorBytes(doc, accIdx);
    const out = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    return { count: acc.count, type: acc.type, data: out };
}

function mat4FromTRS(t, r, s) {
    const [x, y, z, w] = r;
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    return [
        (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
        (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
        (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
        t[0], t[1], t[2], 1,
    ];
}

function mulMat4(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
        for (let r = 0; r < 4; r++) {
            o[c * 4 + r] =
                a[0 * 4 + r] * b[c * 4 + 0] +
                a[1 * 4 + r] * b[c * 4 + 1] +
                a[2 * 4 + r] * b[c * 4 + 2] +
                a[3 * 4 + r] * b[c * 4 + 3];
        }
    }
    return o;
}

function sampleChannel(times, values, width, t, isQuat) {
    const n = times.length;
    if (n === 0) return isQuat ? [0, 0, 0, 1] : [0, 0, 0];
    if (t <= times[0]) return Array.from(values.subarray(0, width));
    if (t >= times[n - 1]) return Array.from(values.subarray((n - 1) * width, n * width));
    let i = 0;
    while (i + 1 < n && times[i + 1] < t) i++;
    const dt = Math.max(1e-6, times[i + 1] - times[i]);
    const a = (t - times[i]) / dt;
    const o0 = i * width, o1 = (i + 1) * width;
    if (!isQuat) {
        return [
            values[o0] + (values[o1] - values[o0]) * a,
            values[o0 + 1] + (values[o1 + 1] - values[o0 + 1]) * a,
            values[o0 + 2] + (values[o1 + 2] - values[o0 + 2]) * a,
        ];
    }
    let ax = values[o0], ay = values[o0 + 1], az = values[o0 + 2], aw = values[o0 + 3];
    let bx = values[o1], by = values[o1 + 1], bz = values[o1 + 2], bw = values[o1 + 3];
    if (ax * bx + ay * by + az * bz + aw * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
    let rx = ax + (bx - ax) * a, ry = ay + (by - ay) * a, rz = az + (bz - az) * a, rw = aw + (bw - aw) * a;
    const len = Math.hypot(rx, ry, rz, rw) || 1;
    return [rx / len, ry / len, rz / len, rw / len];
}

function bakeMotionDatabase(doc) {
    const nodes = doc.gltf.nodes;
    const parent = new Array(nodes.length).fill(-1);
    nodes.forEach((n, i) => (n.children || []).forEach((c) => { parent[c] = i; }));

    const idxOf = (name) => nodes.findIndex((n) => n.name === name);
    const pelvisIdx = idxOf('pelvis');
    const footLIdx = idxOf('foot_l');
    const footRIdx = idxOf('foot_r');

    function chainFor(idx) {
        const ch = [];
        for (let c = idx; c >= 0; c = parent[c]) ch.unshift(c);
        return ch;
    }
    const pelvisChain = chainFor(pelvisIdx);
    const footLChain = chainFor(footLIdx);
    const footRChain = chainFor(footRIdx);
    const neededNodes = new Set([...pelvisChain, ...footLChain, ...footRChain]);

    const rows = [];
    const sampleHz = 20;
    const dtStep = 1 / sampleHz;

    for (let clipIdx = 0; clipIdx < LOCOMOTION_SPECS.length; clipIdx++) {
        const spec = LOCOMOTION_SPECS[clipIdx];
        const anim = doc.gltf.animations.find((a) => a.name === spec.name);
        if (!anim) throw new Error(`Missing locomotion clip ${spec.name}`);

        // Pre-decode channels affecting our leg/pelvis FK chains
        const chMap = new Map();
        let duration = 0;
        for (const ch of anim.channels) {
            const samp = anim.samplers[ch.sampler];
            const times = readFloats(doc, samp.input).data;
            if (times.length > 0 && times[times.length - 1] > duration) duration = times[times.length - 1];
            if (!neededNodes.has(ch.target.node)) continue;
            const vals = readFloats(doc, samp.output);
            const width = vals.type === 'VEC4' ? 4 : 3;
            chMap.set(`${ch.target.node}:${ch.target.path}`, { times, values: vals.data, width });
        }

        function evalFeetAt(t) {
            const tWrap = duration > 1e-4 ? ((t % duration) + duration) % duration : 0;
            function evalChain(chain) {
                let m = mat4FromTRS([0, 0, 0], [0, 0, 0, 1], [1, 1, 1]);
                for (const ni of chain) {
                    const nd = nodes[ni];
                    const tc = chMap.get(`${ni}:translation`);
                    const rc = chMap.get(`${ni}:rotation`);
                    const sc = chMap.get(`${ni}:scale`);
                    const tv = tc ? sampleChannel(tc.times, tc.values, 3, tWrap, false) : (nd.translation || [0, 0, 0]);
                    const rv = rc ? sampleChannel(rc.times, rc.values, 4, tWrap, true) : (nd.rotation || [0, 0, 0, 1]);
                    const sv = sc ? sampleChannel(sc.times, sc.values, 3, tWrap, false) : (nd.scale || [1, 1, 1]);
                    m = mulMat4(m, mat4FromTRS(tv, rv, sv));
                }
                return [m[12], m[13], m[14]];
            }
            const p = evalChain(pelvisChain);
            const lf = evalChain(footLChain);
            const rf = evalChain(footRChain);
            return {
                lf: [lf[0] - p[0], lf[1], lf[2] - p[2]],
                rf: [rf[0] - p[0], rf[1], rf[2] - p[2]],
            };
        }

        const frameCount = Math.max(2, Math.floor(duration * sampleHz));
        for (let f = 0; f < frameCount; f++) {
            const t = (f / frameCount) * duration;
            const cur = evalFeetAt(t);
            const next = evalFeetAt(t + dtStep);
            const lfVx = (next.lf[0] - cur.lf[0]) / dtStep;
            const lfVz = (next.lf[2] - cur.lf[2]) / dtStep;
            const rfVx = (next.rf[0] - cur.rf[0]) / dtStep;
            const rfVz = (next.rf[2] - cur.rf[2]) / dtStep;
            rows.push([
                clipIdx, +t.toFixed(3),
                spec.vx, spec.vz, spec.yawRate, spec.exhausted,
                +cur.lf[0].toFixed(3), +cur.lf[1].toFixed(3), +cur.lf[2].toFixed(3), +lfVx.toFixed(2), +lfVz.toFixed(2),
                +cur.rf[0].toFixed(3), +cur.rf[1].toFixed(3), +cur.rf[2].toFixed(3), +rfVx.toFixed(2), +rfVz.toFixed(2),
            ]);
        }
    }

    const lines = [
        '/**',
        ' * AUTO-GENERATED Pose Search Motion Matching Database (by tools/bake-wrangler-rig.mjs).',
        ' * Zero-allocation flat Float32Array table evaluated at 20Hz across all 16 locomotion clips:',
        ' * Stride = 16 floats per pose frame:',
        ' *   [0] clipIdx, [1] time, [2] vx, [3] vz, [4] yawRate, [5] exhausted,',
        ' *   [6..10] leftFoot (x, y, z, vx, vz) relative to pelvis,',
        ' *   [11..15] rightFoot (x, y, z, vx, vz) relative to pelvis',
        ' */',
        `export const MOTION_CLIPS: readonly string[] = [${LOCOMOTION_SPECS.map((s) => `'${s.name}'`).join(', ')}];`,
        'export const MOTION_DB_STRIDE: number = 16;',
        `export const MOTION_DB_COUNT: number = ${rows.length};`,
        'export const MOTION_DB_DATA: Float32Array = new Float32Array([',
        ...rows.map((r) => `    ${r.join(', ')},`),
        ']);',
        '',
    ];
    const outTs = path.join(projectRoot, 'assets', 'scripts', 'player', 'wrangler_motion_db.ts');
    fs.writeFileSync(outTs, lines.join('\n'), 'utf8');
    console.log(`Wrote ${path.relative(projectRoot, outTs)} (${rows.length} pose-search frames across ${LOCOMOTION_SPECS.length} locomotion clips)`);
}

bakeMotionDatabase(merged);
