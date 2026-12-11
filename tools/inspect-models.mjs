/**
 * Dino Frontier — Automated Model Studio Visual Inspector (`tools/inspect-models.mjs`)
 *
 * Launches ONE isolated headless Gate Editor (`model_studio.node`) to render high-craft
 * front-3/4 (and optional back-3/4) studio captures of any list of `.glb` assets,
 * auto-framed from each GLB's exact bounding box alongside a 1.8m Wrangler scale reference!
 *
 * Usage:
 *   node dino-frontier/tools/inspect-models.mjs --manifest path/to/manifest.json --out path/to/outDir
 *   node dino-frontier/tools/inspect-models.mjs --models assets/models/ranch/foliage/giant_redwood.glb,... --out path/to/outDir
 *
 * Manifest JSON format:
 *   [
 *     { "name": "giant_redwood", "asset": "assets/models/ranch/foliage/giant_redwood.glb", "material": "assets/materials/stylized_foliage.material", "back": false },
 *     ...
 *   ]
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const gateEngineDir = path.resolve(projectRoot, '..', 'gate-engine');

function parseArgs(argv) {
    const out = { manifest: null, models: [], outDir: null, port: 47296, back: false, scaleRef: true };
    for (let i = 2; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--manifest') out.manifest = argv[++i];
        else if (a === '--models') out.models = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
        else if (a === '--out') out.outDir = argv[++i];
        else if (a === '--port') out.port = Number(argv[++i]) || 47296;
        else if (a === '--back') out.back = true;
        else if (a === '--no-scale-ref') out.scaleRef = false;
    }
    return out;
}

/** Read exact [minX,minY,minZ,maxX,maxY,maxZ] bounding box from a binary GLB's JSON chunk. */
function readGlbBounds(absPath) {
    try {
        const buf = fs.readFileSync(absPath);
        if (buf.readUInt32LE(0) !== 0x46546c67) return null;
        const jsonLen = buf.readUInt32LE(12);
        const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
        let minX = Infinity, minY = Infinity, minZ = Infinity;
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        const accessors = gltf.accessors ?? [];
        for (const mesh of gltf.meshes ?? []) {
            for (const prim of mesh.primitives ?? []) {
                const posIdx = prim.attributes?.POSITION;
                if (posIdx === undefined) continue;
                const acc = accessors[posIdx];
                if (!acc?.min || !acc?.max) continue;
                if (acc.min[0] < minX) minX = acc.min[0];
                if (acc.min[1] < minY) minY = acc.min[1];
                if (acc.min[2] < minZ) minZ = acc.min[2];
                if (acc.max[0] > maxX) maxX = acc.max[0];
                if (acc.max[1] > maxY) maxY = acc.max[1];
                if (acc.max[2] > maxZ) maxZ = acc.max[2];
            }
        }
        if (!Number.isFinite(minX)) return null;
        return {
            minX, minY, minZ, maxX, maxY, maxZ,
            sizeX: maxX - minX, sizeY: maxY - minY, sizeZ: maxZ - minZ,
            cx: (minX + maxX) * 0.5, cy: (minY + maxY) * 0.5, cz: (minZ + maxZ) * 0.5,
        };
    } catch {
        return null;
    }
}

/** Left-handed look-at quaternion (+Z forward, +Y up) matching Gate Engine's Camera convention. */
function lookAtQuat(ex, ey, ez, tx, ty, tz) {
    let fx = tx - ex, fy = ty - ey, fz = tz - ez;
    const fLen = Math.hypot(fx, fy, fz) || 1;
    fx /= fLen; fy /= fLen; fz /= fLen;

    // LH right = up × forward = (0,1,0) × (fx,fy,fz) = (fz, 0, -fx)
    let rx = fz, ry = 0, rz = -fx;
    const rLen = Math.hypot(rx, ry, rz);
    if (rLen < 1e-5) { rx = 1; ry = 0; rz = 0; }
    else { rx /= rLen; rz /= rLen; }

    // LH up = forward × right
    const ux = fy * rz - fz * ry;
    const uy = fz * rx - fx * rz;
    const uz = fx * ry - fy * rx;

    // Matrix columns: right=(rx,ry,rz), up=(ux,uy,uz), forward=(fx,fy,fz)
    const m00 = rx, m01 = ux, m02 = fx;
    const m10 = ry, m11 = uy, m12 = fy;
    const m20 = rz, m21 = uz, m22 = fz;
    const tr = m00 + m11 + m22;
    let qw, qx, qy, qz;
    if (tr > 0) {
        const s = Math.sqrt(tr + 1.0) * 2;
        qw = 0.25 * s;
        qx = (m21 - m12) / s;
        qy = (m02 - m20) / s;
        qz = (m10 - m01) / s;
    } else if (m00 > m11 && m00 > m22) {
        const s = Math.sqrt(1.0 + m00 - m11 - m22) * 2;
        qw = (m21 - m12) / s;
        qx = 0.25 * s;
        qy = (m01 + m10) / s;
        qz = (m02 + m20) / s;
    } else if (m11 > m22) {
        const s = Math.sqrt(1.0 + m11 - m00 - m22) * 2;
        qw = (m02 - m20) / s;
        qx = (m01 + m10) / s;
        qy = 0.25 * s;
        qz = (m12 + m21) / s;
    } else {
        const s = Math.sqrt(1.0 + m22 - m00 - m11) * 2;
        qw = (m10 - m01) / s;
        qx = (m02 + m20) / s;
        qy = (m12 + m21) / s;
        qz = 0.25 * s;
    }
    const len = Math.hypot(qx, qy, qz, qw) || 1;
    return { x: qx / len, y: qy / len, z: qz / len, w: qw / len };
}

function yawQuat(rad) {
    return { x: 0, y: Math.sin(rad * 0.5), z: 0, w: Math.cos(rad * 0.5) };
}

async function main() {
    const args = parseArgs(process.argv);
    let items = [];
    if (args.manifest) {
        items = JSON.parse(fs.readFileSync(args.manifest, 'utf8'));
    } else if (args.models.length > 0) {
        items = args.models.map((m) => ({
            name: path.basename(m, path.extname(m)),
            asset: m.replace(/\\/g, '/'),
            back: args.back,
        }));
    }
    if (items.length === 0) {
        console.error('Usage: node inspect-models.mjs --manifest <file.json> --out <dir>');
        process.exit(1);
    }

    const outDir = path.resolve(args.outDir || path.join(projectRoot, '.cache', 'studio_review'));
    const dataDir = path.join(gateEngineDir, '.cache', 'editor', `studio-inspect-${args.port}`);
    fs.mkdirSync(outDir, { recursive: true });
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}

    let reqId = 1;
    let sessionId = null;
    const url = `http://127.0.0.1:${args.port}/mcp`;

    async function mcp(method, params = {}) {
        const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
        if (sessionId) headers['mcp-session-id'] = sessionId;
        const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: reqId++, method, params }) });
        const sid = res.headers.get('mcp-session-id');
        if (sid) sessionId = sid;
        const text = await res.text();
        if (!res.ok) throw new Error(`MCP HTTP ${res.status}: ${text}`);
        if (text.startsWith('event:') || text.includes('\ndata:')) {
            const lines = text.split('\n').filter((l) => l.startsWith('data:'));
            return JSON.parse(lines[lines.length - 1]?.slice(5).trim());
        }
        return JSON.parse(text);
    }
    async function tool(name, params = {}) {
        const r = await mcp('tools/call', { name, arguments: params });
        if (r.error) throw new Error(`${name} error: ${JSON.stringify(r.error)}`);
        if (r.result?.isError) throw new Error(`${name} failed: ${JSON.stringify(r.result.content)}`);
        return r.result;
    }

    const proc = spawn(process.execPath, [
        'tools/editor.mjs', '--hidden', '--no-auto-rebuild',
        '--data', dataDir,
        '--object-cache', path.join(gateEngineDir, '.cache', 'editor', 'desktop', 'object-cache'),
        '--mcp-port', String(args.port),
        '--project', '../dino-frontier',
    ], { cwd: gateEngineDir, stdio: ['ignore', 'pipe', 'pipe'] });
    proc.stderr.on('data', (d) => {
        const s = d.toString();
        if (s.includes('Error') && !s.includes('Deprecation')) process.stderr.write('[STUDIO] ' + s);
    });

    try {
        const deadline = Date.now() + 90000;
        while (Date.now() < deadline) {
            try {
                const init = await mcp('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'studio', version: '1.0' } });
                if (init?.result) break;
            } catch {}
            await new Promise((r) => setTimeout(r, 500));
        }
        while (Date.now() < deadline + 90000) {
            try {
                const st = JSON.parse((await tool('editor_get_state', {})).content?.[0]?.text ?? '{}');
                if (!st.building && st.views?.scene?.mounted) {
                    if (st.buildId === null) {
                        console.log('[STUDIO] Triggering build_rebuild...');
                        for (let attempt = 1; attempt <= 3; attempt++) {
                            try {
                                await tool('build_rebuild', {});
                                break;
                            } catch (err) {
                                console.error(`[STUDIO] build_rebuild attempt ${attempt} failed: ${err.message}`);
                                if (attempt === 3) throw err;
                                await new Promise((r) => setTimeout(r, 2000));
                            }
                        }
                    }
                    break;
                }
            } catch (err) {
                console.error(`[STUDIO] Wait loop error: ${err.message}`);
            }
            await new Promise((r) => setTimeout(r, 600));
        }

        console.log('[STUDIO] Opening model_studio.node...');
        await tool('scene_open', { path: 'assets/scenes/model_studio.node' });
        await new Promise((r) => setTimeout(r, 700));

        const camInfo = JSON.parse((await tool('scene_get_node', { name: 'StudioCamera' })).content?.[0]?.text ?? '{}');
        const floorInfo = JSON.parse((await tool('scene_get_node', { name: 'StudioFloor' })).content?.[0]?.text ?? '{}');
        const turnInfo = JSON.parse((await tool('scene_get_node', { name: 'PreviewTurntable' })).content?.[0]?.text ?? '{}');
        const modelInfo = JSON.parse((await tool('scene_get_node', { name: 'PreviewModel' })).content?.[0]?.text ?? '{}');
        const studioInfo = JSON.parse((await tool('scene_get_node', { name: 'Studio' })).content?.[0]?.text ?? '{}');

        const camNode = camInfo.index;
        const camComp = camInfo.node?.components?.[0]?.index ?? 0;
        const floorNode = floorInfo.index;
        const turnNode = turnInfo.index;
        const modelNode = modelInfo.index;
        const modelComp = modelInfo.node?.components?.[0]?.index ?? 0;

        // Bright daylight sky + far clip 400m so 40m Giant Redwoods & Landmarks frame cleanly!
        await tool('component_set_fields', { node: camNode, component: camComp, fields: { far: 400, verticalFov: 0.68 } });
        await tool('node_set_transform', { node: floorNode, position: { x: 0, y: -0.05, z: 0 }, scale: { x: 140, y: 0.1, z: 140 } });

        // Add optional 1.8m warm-gold Wrangler scale-reference capsule on the left of the stage!
        let refNode = null;
        if (args.scaleRef) {
            const added = JSON.parse((await tool('node_add', { parent: studioInfo.index, name: 'ScaleRef_1_8m' })).content?.[0]?.text ?? '{}');
            refNode = added.node ?? added.index;
            if (typeof refNode === 'number') {
                const compRes = JSON.parse((await tool('component_add', { node: refNode, type: 'Primitive3D' })).content?.[0]?.text ?? '{}');
                const compIdx = compRes.component ?? compRes.index ?? 0;
                await tool('component_set_fields', {
                    node: refNode,
                    component: compIdx,
                    fields: {
                        primitiveType: 'capsule',
                        primitiveSize: { x: 0.55, y: 1.8, z: 0.55 },
                        tint: { x: 0.96, y: 0.72, z: 0.24, w: 1.0 },
                        castShadows: true,
                        receiveShadows: true,
                    },
                });
            }
        }

        // Start Play once? Wait: in authoring mode, Game View renders StudioCamera cleanly! Let's start Play once per capture OR use play_start after setting?
        // Actually in Gate Editor, `capture_view({ target: 'game' })` requires Play Mode OR Scene View renders authoring.
        // Using `play_start` -> capture -> `play_stop` is super clean, OR even faster: add ALL models? No, swapping in authoring + `play_start` takes only ~0.6s per model!
        // EVEN BETTER: Let's lay them out in clean studio shots using `play_start` / `play_stop`, OR batch 1 model per capture:
        for (const item of items) {
            const absGlb = path.resolve(projectRoot, item.asset);
            const bounds = readGlbBounds(absGlb) ?? {
                minX: -2, minY: 0, minZ: -2, maxX: 2, maxY: 4, maxZ: 2,
                sizeX: 4, sizeY: 4, sizeZ: 4, cx: 0, cy: 2, cz: 0,
            };
            const maxSpan = Math.max(bounds.sizeX, bounds.sizeY, bounds.sizeZ, 1.2);
            const horizR = Math.max(bounds.sizeX, bounds.sizeZ) * 0.5;
            const groundOffsetY = bounds.minY < -0.02 ? 0.0 : -bounds.minY;
            const lookY = bounds.cy + groundOffsetY;
            const dist = Math.max(3.6, maxSpan * 1.48);

            await tool('node_set_transform', { node: modelNode, position: { x: -bounds.cx, y: groundOffsetY, z: -bounds.cz }, rotation: yawQuat(0) });
            await tool('node_set_transform', { node: turnNode, position: { x: 0, y: 0, z: 0 }, rotation: yawQuat(item.yaw ?? 0.42) });

            const meshFields = { asset: item.asset, castShadows: true, receiveShadows: true };
            if (item.material) meshFields.materialAsset = item.material;
            await tool('component_set_fields', { node: modelNode, component: modelComp, fields: meshFields });

            if (refNode !== null) {
                const refX = -(horizR + Math.max(1.2, horizR * 0.28));
                await tool('node_set_transform', { node: refNode, position: { x: refX, y: 0.9, z: 0 } });
            }

            // Frame StudioCamera cleanly from front-3/4 angle
            const camX = dist * 0.22;
            const camY = Math.max(1.4, lookY + dist * 0.22);
            const camZ = -dist * 0.96;
            await tool('node_set_transform', {
                node: camNode,
                position: { x: camX, y: camY, z: camZ },
                rotation: lookAtQuat(camX, camY, camZ, 0, lookY, 0),
            });

            await tool('play_start', {});
            await new Promise((r) => setTimeout(r, 450));
            await tool('play_step', { frames: 6 });
            const outPng = path.join(outDir, `${item.name}.png`);
            await tool('capture_view', { target: 'game', savePath: outPng });
            await tool('play_stop', {});

            if (item.back || args.back) {
                await tool('node_set_transform', { node: turnNode, position: { x: 0, y: 0, z: 0 }, rotation: yawQuat((item.yaw ?? 0.42) + Math.PI) });
                await tool('play_start', {});
                await new Promise((r) => setTimeout(r, 380));
                await tool('play_step', { frames: 5 });
                await tool('capture_view', { target: 'game', savePath: path.join(outDir, `${item.name}_back.png`) });
                await tool('play_stop', {});
            }

            console.log(
                `[STUDIO] ${item.name.padEnd(26)} | ${bounds.sizeX.toFixed(1)}m x ${bounds.sizeY.toFixed(1)}m x ${bounds.sizeZ.toFixed(1)}m -> ${path.basename(outPng)}`,
            );
        }
    } finally {
        try { proc.kill('SIGTERM'); } catch {}
        await new Promise((r) => setTimeout(r, 500));
        try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
