/**
 * Dino Frontier — Handcrafted World Landmarks Baker (`tools/bake-world-landmarks.mjs`)
 *
 * Sculpts 16 hero architectural & natural storytelling landmarks into `assets/models/world/landmarks/`:
 *   Ranch Homestead & Frontiers (8):
 *     homestead_windmill, homestead_windmill_blades, ranch_welcome_arch, stone_campfire,
 *     homestead_supply_kit, trail_signpost, meadow_footbridge, ranger_gatehouse_pine
 *   Expedition 1 — Sunlit Meadow & Riverbend (8):
 *     hollow_redwood_tunnel, limestone_river_arch, timber_safari_bridge, ranger_watchtower,
 *     secret_redwood_squeeze, waterfall_cascade, fossil_ribcage_outcrop, extraction_outpost
 *
 * All meshes are outward-CCW verified via Gate Engine's `validateGlbsWithGate` (invertedTris = 0).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SkinnedGlbBuilder, validateGlbsWithGate } from './glb-sculpt.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const gateEngineDir = path.resolve(projectRoot, '..', 'gate-engine');

const PALETTE = {
    TimberDark:     { baseColor: [0.34, 0.22, 0.14, 1.0], metallic: 0.0, roughness: 0.88 },
    TimberWarm:     { baseColor: [0.54, 0.36, 0.20, 1.0], metallic: 0.0, roughness: 0.84 },
    TimberPale:     { baseColor: [0.68, 0.52, 0.34, 1.0], metallic: 0.0, roughness: 0.82 },
    CedarRoof:      { baseColor: [0.36, 0.24, 0.18, 1.0], metallic: 0.0, roughness: 0.88 },
    BarkRedwood:    { baseColor: [0.44, 0.21, 0.13, 1.0], metallic: 0.0, roughness: 0.90 },
    Heartwood:      { baseColor: [0.56, 0.31, 0.18, 1.0], metallic: 0.0, roughness: 0.88 },
    StoneGrey:      { baseColor: [0.52, 0.52, 0.49, 1.0], metallic: 0.0, roughness: 0.88 },
    StoneLimestone: { baseColor: [0.62, 0.60, 0.54, 1.0], metallic: 0.0, roughness: 0.87 },
    StoneDark:      { baseColor: [0.30, 0.31, 0.34, 1.0], metallic: 0.02, roughness: 0.86 },
    MossLush:       { baseColor: [0.24, 0.48, 0.20, 1.0], metallic: 0.0, roughness: 0.88 },
    FernAccent:     { baseColor: [0.26, 0.58, 0.22, 1.0], metallic: 0.0, roughness: 0.80 },
    IronDark:       { baseColor: [0.22, 0.24, 0.26, 1.0], metallic: 0.72, roughness: 0.42 },
    SteelGalv:      { baseColor: [0.64, 0.67, 0.70, 1.0], metallic: 0.68, roughness: 0.38 },
    BrassWarm:      { baseColor: [0.76, 0.58, 0.26, 1.0], metallic: 0.75, roughness: 0.32 },
    CanvasTan:      { baseColor: [0.80, 0.73, 0.58, 1.0], metallic: 0.0, roughness: 0.86 },
    CanvasTeal:     { baseColor: [0.18, 0.44, 0.46, 1.0], metallic: 0.0, roughness: 0.82 },
    DrumRed:        { baseColor: [0.74, 0.22, 0.18, 1.0], metallic: 0.35, roughness: 0.45 },
    SafetyGold:     { baseColor: [0.92, 0.72, 0.16, 1.0], metallic: 0.12, roughness: 0.48 },
    SignCream:      { baseColor: [0.88, 0.82, 0.68, 1.0], metallic: 0.0, roughness: 0.78 },
    LanternGlow:    { baseColor: [1.0, 0.82, 0.42, 1.0], metallic: 0.0, roughness: 0.25, emissive: [1.4, 0.95, 0.35] },
    EmberGlow:      { baseColor: [0.95, 0.36, 0.10, 1.0], metallic: 0.0, roughness: 0.40, emissive: [1.6, 0.45, 0.08] },
    BeaconCyan:     { baseColor: [0.35, 0.92, 0.96, 1.0], metallic: 0.0, roughness: 0.22, emissive: [0.45, 1.25, 1.35] },
    WaterCascade:   { baseColor: [0.58, 0.84, 0.92, 0.88], metallic: 0.0, roughness: 0.14 },
    WaterFoam:      { baseColor: [0.92, 0.96, 0.98, 0.95], metallic: 0.0, roughness: 0.35 },
    FossilIvory:    { baseColor: [0.84, 0.79, 0.68, 1.0], metallic: 0.0, roughness: 0.78 },
    FungusAmber:    { baseColor: [0.78, 0.54, 0.26, 1.0], metallic: 0.0, roughness: 0.76 },
};

// ============================================================================
// Outward-CCW Primitive Helpers
// ============================================================================

function addBox(b, mat, cx, cy, cz, sx, sy, sz, yaw = 0, pitch = 0, roll = 0) {
    const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
    const cyaw = Math.cos(yaw), syaw = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const xform = (x, y, z) => {
        // Roll (Z), Pitch (X), Yaw (Y)
        const x1 = x * cr - y * sr, y1 = x * sr + y * cr, z1 = z;
        const y2 = y1 * cp - z1 * sp, z2 = y1 * sp + z1 * cp, x2 = x1;
        const x3 = x2 * cyaw + z2 * syaw, z3 = -x2 * syaw + z2 * cyaw, y3 = y2;
        return [cx + x3, cy + y3, cz + z3];
    };
    const p000 = xform(-hx, -hy, -hz);
    const p100 = xform( hx, -hy, -hz);
    const p110 = xform( hx,  hy, -hz);
    const p010 = xform(-hx,  hy, -hz);
    const p001 = xform(-hx, -hy,  hz);
    const p101 = xform( hx, -hy,  hz);
    const p111 = xform( hx,  hy,  hz);
    const p011 = xform(-hx,  hy,  hz);
    // All outward CCW:
    b.addQuad(mat, p001, p101, p111, p011); // +Z
    b.addQuad(mat, p100, p000, p010, p110); // -Z
    b.addQuad(mat, p101, p100, p110, p111); // +X
    b.addQuad(mat, p000, p001, p011, p010); // -X
    b.addQuad(mat, p011, p111, p110, p010); // +Y
    b.addQuad(mat, p000, p100, p101, p001); // -Y
}

function addPrism(b, mat, cx, cy, cz, rBot, rTop, h, sides = 8, yaw = 0, leanX = 0, leanZ = 0) {
    const bot = [], top = [];
    for (let i = 0; i < sides; i++) {
        const a = yaw + (i / sides) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        bot.push([cx + ca * rBot, cy, cz + sa * rBot]);
        top.push([cx + leanX + ca * rTop, cy + h, cz + leanZ + sa * rTop]);
    }
    for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        b.addQuad(mat, bot[j], bot[i], top[i], top[j]);
    }
    if (rTop > 0.01) {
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

function addBeam(b, mat, p0, p1, radius, sides = 6) {
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return;
    const tx = dx / len, ty = dy / len, tz = dz / len;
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

    const r0 = [], r1 = [];
    for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const ox = (ux * ca + vx * sa) * radius;
        const oy = (uy * ca + vy * sa) * radius;
        const oz = (uz * ca + vz * sa) * radius;
        r0.push([p0[0] + ox, p0[1] + oy, p0[2] + oz]);
        r1.push([p1[0] + ox, p1[1] + oy, p1[2] + oz]);
    }
    for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        b.addQuad(mat, r0[i], r0[j], r1[j], r1[i]);
    }
    for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        b.addTri(mat, p0, r0[j], r0[i]);
        b.addTri(mat, p1, r1[i], r1[j]);
    }
}

function addRockEllipsoid(b, mat, cx, cy, cz, rx, ry, rz, seed = 1, segs = 10, rings = 6, flatBottom = false) {
    const verts = [];
    for (let r = 0; r <= rings; r++) {
        const phi = (r / rings) * Math.PI;
        const sp = Math.sin(phi), cp = Math.cos(phi);
        const row = [];
        for (let s = 0; s < segs; s++) {
            const th = (s / segs) * Math.PI * 2;
            const n = 1.0
                + 0.14 * Math.sin(th * 3 + seed * 1.7) * sp
                + 0.10 * Math.cos(phi * 3.1 - seed * 2.1)
                + 0.08 * Math.sin(th * 5 - phi * 2 + seed);
            let py = cy + cp * ry * n;
            if (flatBottom && py < cy - ry * 0.35) py = cy - ry * 0.35;
            row.push([cx + Math.cos(th) * sp * rx * n, py, cz + Math.sin(th) * sp * rz * n]);
        }
        verts.push(row);
    }
    for (let r = 0; r < rings; r++) {
        for (let s = 0; s < segs; s++) {
            const sn = (s + 1) % segs;
            const a = verts[r][s], c = verts[r + 1][s], d = verts[r + 1][sn], bb = verts[r][sn];
            if (r === 0) b.addTri(mat, a, d, c);
            else if (r === rings - 1) b.addTri(mat, a, bb, c);
            else b.addQuad(mat, a, bb, d, c);
        }
    }
}

/** Add a curved hollow arch tunnel (outer + inner shell + end caps, 100% outward-CCW). */
function addHollowArchSegment(b, outerMat, innerMat, ringPtsOuter, ringPtsInner) {
    const numRings = ringPtsOuter.length;
    const sides = ringPtsOuter[0].length;
    // Outer shell: ring k -> k+1 along +X (or +Z), theta goes counter-clockwise when looking from +axis.
    // Let's compute outward normal explicitly per quad and flip if needed so it is ALWAYS 100% outward!
    const pushOrientedQuad = (mat, a, bb, c, d, outRef) => {
        const e1x = bb[0] - a[0], e1y = bb[1] - a[1], e1z = bb[2] - a[2];
        const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
        const nx = e1y * e2z - e1z * e2y;
        const ny = e1z * e2x - e1x * e2z;
        const nz = e1x * e2y - e1y * e2x;
        const dot = nx * outRef[0] + ny * outRef[1] + nz * outRef[2];
        if (dot >= 0) b.addQuad(mat, a, bb, c, d);
        else b.addQuad(mat, a, d, c, bb);
    };

    for (let k = 0; k < numRings - 1; k++) {
        const o0 = ringPtsOuter[k], o1 = ringPtsOuter[k + 1];
        const i0 = ringPtsInner[k], i1 = ringPtsInner[k + 1];
        for (let s = 0; s < sides - 1; s++) {
            // Outer quad outward vector points from inner midpoint -> outer midpoint
            const outO = [
                (o0[s][0] + o0[s + 1][0] + o1[s][0] + o1[s + 1][0]) * 0.25 - (i0[s][0] + i0[s + 1][0] + i1[s][0] + i1[s + 1][0]) * 0.25,
                (o0[s][1] + o0[s + 1][1] + o1[s][1] + o1[s + 1][1]) * 0.25 - (i0[s][1] + i0[s + 1][1] + i1[s][1] + i1[s + 1][1]) * 0.25,
                (o0[s][2] + o0[s + 1][2] + o1[s][2] + o1[s + 1][2]) * 0.25 - (i0[s][2] + i0[s + 1][2] + i1[s][2] + i1[s + 1][2]) * 0.25,
            ];
            pushOrientedQuad(outerMat, o0[s], o0[s + 1], o1[s + 1], o1[s], outO);
            // Inner quad outward vector points OPPOSITE (toward tunnel interior!)
            const outI = [-outO[0], -outO[1], -outO[2]];
            pushOrientedQuad(innerMat, i0[s], i1[s], i1[s + 1], i0[s + 1], outI);
        }
        // Foot base caps (s=0 and s=sides-1) pointing downward (-Y)
        pushOrientedQuad(outerMat, o0[0], i0[0], i1[0], o1[0], [0, -1, 0]);
        pushOrientedQuad(outerMat, o0[sides - 1], o1[sides - 1], i1[sides - 1], i0[sides - 1], [0, -1, 0]);
    }
    // End ring caps (k=0 pointing -Z, k=last pointing +Z)
    for (let s = 0; s < sides - 1; s++) {
        pushOrientedQuad(innerMat, ringPtsOuter[0][s], ringPtsInner[0][s], ringPtsInner[0][s + 1], ringPtsOuter[0][s + 1], [0, 0, -1]);
        const last = numRings - 1;
        pushOrientedQuad(innerMat, ringPtsOuter[last][s], ringPtsOuter[last][s + 1], ringPtsInner[last][s + 1], ringPtsInner[last][s], [0, 0, 1]);
    }
}

function addTubePath(b, mat, points, radii, sides = 7) {
    const rings = [];
    for (let k = 0; k < points.length; k++) {
        const p = points[k];
        const prev = points[Math.max(0, k - 1)];
        const next = points[Math.min(points.length - 1, k + 1)];
        let tx = next[0] - prev[0], ty = next[1] - prev[1], tz = next[2] - prev[2];
        const tLen = Math.hypot(tx, ty, tz) || 1;
        tx /= tLen; ty /= tLen; tz /= tLen;
        let refX = 0, refY = 1, refZ = 0;
        if (Math.abs(ty) > 0.92) { refX = 1; refY = 0; refZ = 0; }
        let ux = ty * refZ - tz * refY, uy = tz * refX - tx * refZ, uz = tx * refY - ty * refX;
        const uLen = Math.hypot(ux, uy, uz) || 1;
        ux /= uLen; uy /= uLen; uz /= uLen;
        const vx = ty * uz - tz * uy, vy = tz * ux - tx * uz, vz = tx * uy - ty * ux;
        const r = radii[k];
        const ring = [];
        for (let i = 0; i < sides; i++) {
            const a = (i / sides) * Math.PI * 2;
            const ca = Math.cos(a), sa = Math.sin(a);
            ring.push([p[0] + (ux * ca + vx * sa) * r, p[1] + (uy * ca + vy * sa) * r, p[2] + (uz * ca + vz * sa) * r]);
        }
        rings.push(ring);
    }
    for (let k = 0; k < rings.length - 1; k++) {
        const r0 = rings[k], r1 = rings[k + 1];
        for (let i = 0; i < sides; i++) {
            const j = (i + 1) % sides;
            b.addQuad(mat, r0[i], r0[j], r1[j], r1[i]);
        }
    }
    const p0 = points[0], pN = points[points.length - 1];
    for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        b.addTri(mat, p0, rings[0][j], rings[0][i]);
        b.addTri(mat, pN, rings[rings.length - 1][i], rings[rings.length - 1][j]);
    }
}

// ============================================================================
// Build All 16 Hero Landmarks
// ============================================================================

export function buildAllWorldLandmarks(outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const files = [];

    const emit = (name, _matNames, fn) => {
        const b = new SkinnedGlbBuilder(name, PALETTE);
        fn(b);
        const filePath = path.join(outDir, `${name}.glb`);
        fs.writeFileSync(filePath, b.toGlbBuffer());
        files.push(filePath);
        return filePath;
    };

    // 1. HOMESTEAD WINDMILL TOWER (12m tall timber lattice + gear head + tail fin)
    emit('homestead_windmill', ['TimberDark', 'TimberWarm', 'StoneGrey', 'IronDark', 'SteelGalv', 'DrumRed'], (b) => {
        const baseW = 1.85, topW = 0.56, towerH = 10.6;
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
        // Stone pier footings + 4 tapered timber legs
        for (const [sx, sz] of corners) {
            addBox(b, 'StoneGrey', sx * baseW, 0.30, sz * baseW, 0.72, 0.85, 0.72);
            addBeam(b, 'TimberDark', [sx * baseW, 0.55, sz * baseW], [sx * topW, towerH, sz * topW], 0.13, 6);
        }
        // Horizontal girts + X-bracing at 4 tiers
        const tiers = [0.18, 0.42, 0.66, 0.88, 1.0];
        for (let t = 0; t < tiers.length; t++) {
            const f = tiers[t];
            const y = 0.55 + f * (towerH - 0.55);
            const w = baseW + (topW - baseW) * f;
            for (let i = 0; i < 4; i++) {
                const c0 = corners[i], c1 = corners[(i + 1) % 4];
                addBeam(b, 'TimberWarm', [c0[0] * w, y, c0[1] * w], [c1[0] * w, y, c1[1] * w], 0.08, 5);
                if (t < tiers.length - 1) {
                    const fNext = tiers[t + 1];
                    const yN = 0.55 + fNext * (towerH - 0.55);
                    const wN = baseW + (topW - baseW) * fNext;
                    addBeam(b, 'TimberWarm', [c0[0] * w, y, c0[1] * w], [c1[0] * wN, yN, c1[1] * wN], 0.055, 5);
                    addBeam(b, 'TimberWarm', [c1[0] * w, y, c1[1] * w], [c0[0] * wN, yN, c0[1] * wN], 0.055, 5);
                }
            }
        }
        // Center pump pipe + wooden water tank at base
        addPrism(b, 'IronDark', 0, 0.0, 0, 0.11, 0.10, towerH + 0.3, 8);
        addPrism(b, 'TimberWarm', 0, 0.0, 0, 1.12, 1.08, 1.25, 12);
        addPrism(b, 'IronDark', 0, 0.35, 0, 1.15, 1.15, 0.09, 12);
        addPrism(b, 'IronDark', 0, 0.92, 0, 1.13, 1.13, 0.09, 12);
        // Service platform near top
        addBox(b, 'TimberWarm', 0, towerH - 0.85, 0, 1.75, 0.14, 1.75);
        // Gearbox nacelle & shaft at y = 11.15
        addBox(b, 'IronDark', 0, towerH + 0.52, 0.0, 0.68, 0.64, 1.15);
        addBeam(b, 'SteelGalv', [0, towerH + 0.55, 0.45], [0, towerH + 0.55, 1.15], 0.12, 8);
        // Directional tail boom & painted red-tipped vane (-Z)
        addBeam(b, 'IronDark', [0, towerH + 0.55, -0.50], [0, towerH + 0.65, -3.15], 0.08, 6);
        addBox(b, 'SteelGalv', 0, towerH + 0.72, -2.75, 0.08, 1.15, 1.65);
        addBox(b, 'DrumRed', 0, towerH + 0.72, -3.42, 0.10, 1.18, 0.42);
    });

    // 2. HOMESTEAD WINDMILL BLADES (centered at [0,0,0] for clean local Z rotation)
    emit('homestead_windmill_blades', ['IronDark', 'SteelGalv', 'DrumRed'], (b) => {
        // Central hub + outer steel rim rings
        addBeam(b, 'IronDark', [0, 0, -0.18], [0, 0, 0.22], 0.26, 10);
        const bladeCount = 12;
        const rInner = 0.55, rOuter = 2.35;
        for (let i = 0; i < bladeCount; i++) {
            const a = (i / bladeCount) * Math.PI * 2;
            const aNext = ((i + 1) / bladeCount) * Math.PI * 2;
            // Spoke
            addBeam(b, 'IronDark', [Math.cos(a) * 0.22, Math.sin(a) * 0.22, 0], [Math.cos(a) * rOuter, Math.sin(a) * rOuter, 0], 0.04, 5);
            // Outer rim segments
            addBeam(b, 'IronDark', [Math.cos(a) * (rOuter - 0.12), Math.sin(a) * (rOuter - 0.12), 0.02], [Math.cos(aNext) * (rOuter - 0.12), Math.sin(aNext) * (rOuter - 0.12), 0.02], 0.035, 5);
            addBeam(b, 'IronDark', [Math.cos(a) * 1.15, Math.sin(a) * 1.15, 0.02], [Math.cos(aNext) * 1.15, Math.sin(aNext) * 1.15, 0.02], 0.03, 5);
            // Angled galvanized blade sail
            const rMid = (rInner + rOuter) * 0.5;
            const bladeLen = rOuter - rInner;
            const cx = Math.cos(a) * rMid;
            const cy = Math.sin(a) * rMid;
            addBox(b, 'SteelGalv', cx, cy, 0.04, bladeLen * 0.94, 0.38, 0.04, 0, 0.28, a);
            // Red blade tip accent
            const rTip = rOuter - 0.14;
            addBox(b, 'DrumRed', Math.cos(a) * rTip, Math.sin(a) * rTip, 0.04, 0.26, 0.42, 0.05, 0, 0.28, a);
        }
    });

    // 3. RANCH WELCOME ARCHWAY (10.5m wide × 6.8m tall rustic log archway + signboard + warm lanterns)
    emit('ranch_welcome_arch', ['TimberDark', 'TimberWarm', 'StoneGrey', 'IronDark', 'SignCream', 'LanternGlow'], (b) => {
        const span = 4.9;
        for (const sx of [-1, 1]) {
            // Stacked river-stone plinth
            addBox(b, 'StoneGrey', sx * span, 0.65, 0, 1.55, 1.55, 1.55);
            addBox(b, 'StoneGrey', sx * span, 1.48, 0, 1.32, 0.26, 1.32);
            // Twin heavy timber posts
            addPrism(b, 'TimberDark', sx * (span - 0.24), 1.45, -0.26, 0.24, 0.21, 5.15, 8);
            addPrism(b, 'TimberDark', sx * (span + 0.24), 1.45,  0.26, 0.24, 0.21, 5.15, 8);
            // Diagonal knee braces
            addBeam(b, 'TimberWarm', [sx * (span - 0.2), 4.45, 0], [sx * (span - 1.85), 6.05, 0], 0.15, 6);
            // Iron lantern bracket + warm glowing lantern
            addBeam(b, 'IronDark', [sx * (span - 0.25), 4.65, 0.25], [sx * (span - 0.95), 4.65, 0.25], 0.05, 6);
            addBeam(b, 'IronDark', [sx * (span - 0.92), 4.65, 0.25], [sx * (span - 0.92), 4.28, 0.25], 0.03, 5);
            addBox(b, 'IronDark', sx * (span - 0.92), 4.24, 0.25, 0.34, 0.08, 0.34);
            addBox(b, 'LanternGlow', sx * (span - 0.92), 3.96, 0.25, 0.24, 0.44, 0.24);
            addBox(b, 'IronDark', sx * (span - 0.92), 3.70, 0.25, 0.32, 0.08, 0.32);
        }
        // Main overhead cross-logs + pitched cedar gable cap
        addBeam(b, 'TimberDark', [-span - 0.95, 6.22, -0.22], [span + 0.95, 6.22, -0.22], 0.26, 8);
        addBeam(b, 'TimberDark', [-span - 0.95, 6.22,  0.22], [span + 0.95, 6.22,  0.22], 0.26, 8);
        addBeam(b, 'TimberWarm', [-span - 0.65, 6.82,  0.0],  [span + 0.65, 6.82,  0.0],  0.20, 8);
        // Hanging ranch signboard centered under lintel
        addBox(b, 'TimberDark', 0, 5.42, 0, 4.95, 1.05, 0.16);
        addBox(b, 'SignCream', 0, 5.42, 0, 4.55, 0.72, 0.20);
        // Iron chain hangers
        addBeam(b, 'IronDark', [-1.85, 6.18, 0], [-1.85, 5.92, 0], 0.045, 6);
        addBeam(b, 'IronDark', [ 1.85, 6.18, 0], [ 1.85, 5.92, 0], 0.045, 6);
    });

    // 4. STONE CAMPFIRE + LOG BENCHES (Homestead evening hearth)
    emit('stone_campfire', ['StoneGrey', 'StoneDark', 'TimberDark', 'TimberWarm', 'EmberGlow'], (b) => {
        // Ring of 11 river stones
        for (let i = 0; i < 11; i++) {
            const a = (i / 11) * Math.PI * 2;
            const r = 1.08 + (i % 2) * 0.08;
            addRockEllipsoid(b, i % 3 === 0 ? 'StoneDark' : 'StoneGrey', Math.cos(a) * r, 0.18, Math.sin(a) * r, 0.34, 0.22, 0.28, i * 1.9 + 1, 7, 4, true);
        }
        // Glowing ember mound + teepee firewood logs
        addRockEllipsoid(b, 'EmberGlow', 0, 0.16, 0, 0.74, 0.24, 0.74, 3.1, 8, 4, true);
        for (let i = 0; i < 5; i++) {
            const a = (i / 5) * Math.PI * 2 + 0.2;
            addBeam(b, 'TimberDark', [Math.cos(a) * 0.72, 0.14, Math.sin(a) * 0.72], [Math.cos(a + 2.4) * 0.14, 0.72, Math.sin(a + 2.4) * 0.14], 0.09, 6);
        }
        // 3 rustic split-log benches arranged in a cozy arc
        for (let k = 0; k < 3; k++) {
            const a = k * 2.05 + 0.55;
            const dist = 2.75;
            const bx = Math.cos(a) * dist, bz = Math.sin(a) * dist;
            const yaw = -a + Math.PI * 0.5;
            addBox(b, 'TimberWarm', bx, 0.48, bz, 2.05, 0.16, 0.52, yaw);
            const tx = Math.cos(yaw) * 0.72, tz = -Math.sin(yaw) * 0.72;
            addPrism(b, 'TimberDark', bx - tx, 0, bz - tz, 0.20, 0.18, 0.44, 7);
            addPrism(b, 'TimberDark', bx + tx, 0, bz + tz, 0.20, 0.18, 0.44, 7);
        }
    });

    // 5. HOMESTEAD SUPPLY KIT (Crates, barrels, fuel drums, rolled canvas tarp)
    emit('homestead_supply_kit', ['TimberWarm', 'TimberDark', 'IronDark', 'DrumRed', 'CanvasTan', 'CanvasTeal'], (b) => {
        // Large wooden expedition crate + framing slats
        addBox(b, 'TimberWarm', -0.85, 0.55, -0.35, 1.35, 1.10, 1.15, 0.14);
        addBox(b, 'TimberDark', -0.85, 1.12, -0.35, 1.40, 0.08, 1.20, 0.14);
        // Stacked smaller crate on top
        addBox(b, 'TimberWarm', -0.78, 1.48, -0.32, 0.82, 0.66, 0.78, -0.25);
        // Red expedition fuel drum + teal water barrel
        addPrism(b, 'DrumRed', 0.58, 0, -0.45, 0.36, 0.36, 1.05, 10);
        addPrism(b, 'IronDark', 0.58, 0.34, -0.45, 0.38, 0.38, 0.05, 10);
        addPrism(b, 'IronDark', 0.58, 0.72, -0.45, 0.38, 0.38, 0.05, 10);
        addPrism(b, 'CanvasTeal', 1.28, 0, 0.22, 0.34, 0.34, 0.98, 10);
        // Wooden barrel
        addPrism(b, 'TimberDark', 0.25, 0, 0.58, 0.38, 0.36, 0.96, 10);
        addPrism(b, 'IronDark', 0.25, 0.22, 0.58, 0.39, 0.39, 0.06, 10);
        addPrism(b, 'IronDark', 0.25, 0.74, 0.58, 0.38, 0.38, 0.06, 10);
        // Rolled expedition canvas tarp resting diagonally
        addBeam(b, 'CanvasTan', [-1.25, 0.22, 0.65], [-0.12, 0.22, 0.95], 0.22, 8);
    });

    // 6. TRAILHEAD SIGNPOST (4 angled directional wooden arrow boards)
    emit('trail_signpost', ['TimberDark', 'TimberWarm', 'StoneGrey', 'SignCream'], (b) => {
        addRockEllipsoid(b, 'StoneGrey', 0, 0.22, 0, 0.55, 0.32, 0.52, 2.2, 7, 4, true);
        addPrism(b, 'TimberDark', 0, 0.0, 0, 0.14, 0.12, 3.35, 7);
        const boards = [
            { y: 2.95, yaw: 0.18,  len: 1.35 },
            { y: 2.60, yaw: 1.65,  len: 1.28 },
            { y: 2.24, yaw: -1.42, len: 1.32 },
            { y: 1.88, yaw: 3.05,  len: 1.20 },
        ];
        for (const bd of boards) {
            const ox = Math.cos(bd.yaw) * (bd.len * 0.35);
            const oz = -Math.sin(bd.yaw) * (bd.len * 0.35);
            addBox(b, 'TimberWarm', ox, bd.y, oz, bd.len, 0.26, 0.07, bd.yaw);
            addBox(b, 'SignCream', ox, bd.y, oz, bd.len * 0.82, 0.15, 0.09, bd.yaw);
        }
    });

    // 7. MEADOW CREEK FOOTBRIDGE (14m span along Z, 4.6m wide, arched timber deck + rails)
    emit('meadow_footbridge', ['TimberDark', 'TimberWarm', 'StoneGrey', 'MossLush'], (b) => {
        const halfL = 7.0, halfW = 2.15;
        // Stone abutments at both ends
        for (const sz of [-1, 1]) {
            addBox(b, 'StoneGrey', 0, -0.35, sz * (halfL - 0.55), halfW * 2.35, 1.55, 1.85);
            addRockEllipsoid(b, 'MossLush', -halfW * 0.85, 0.42, sz * (halfL - 0.3), 0.72, 0.26, 0.55, sz * 2.5, 7, 4, true);
            addRockEllipsoid(b, 'MossLush',  halfW * 0.85, 0.42, sz * (halfL - 0.3), 0.65, 0.24, 0.52, sz * 4.1, 7, 4, true);
        }
        const archY = (z) => 0.18 + Math.cos((z / halfL) * Math.PI * 0.5) * 0.82;
        // Curved longitudinal stringer beams
        const segs = 12;
        for (const bx of [-halfW + 0.25, 0, halfW - 0.25]) {
            for (let i = 0; i < segs; i++) {
                const z0 = -halfL + (i / segs) * (halfL * 2);
                const z1 = -halfL + ((i + 1) / segs) * (halfL * 2);
                addBeam(b, 'TimberDark', [bx, archY(z0) - 0.18, z0], [bx, archY(z1) - 0.18, z1], 0.16, 6);
            }
        }
        // Transverse deck planks (24 planks)
        for (let i = 0; i <= 24; i++) {
            const z = -halfL + 0.35 + (i / 24) * (halfL * 2 - 0.7);
            const y = archY(z);
            const slope = -(Math.sin((z / halfL) * Math.PI * 0.5) * 0.82 * (Math.PI * 0.5 / halfL));
            addBox(b, 'TimberWarm', 0, y, z, halfW * 2.0, 0.12, 0.44, 0, -Math.atan(slope), 0);
        }
        // Side railing posts + curved handrails
        const postCount = 6;
        for (const sx of [-1, 1]) {
            const rx = sx * (halfW - 0.12);
            for (let i = 0; i <= postCount; i++) {
                const z = -halfL + 0.55 + (i / postCount) * (halfL * 2 - 1.1);
                const y = archY(z);
                addPrism(b, 'TimberDark', rx, y, z, 0.11, 0.10, 1.15, 6);
                if (i < postCount) {
                    const zN = -halfL + 0.55 + ((i + 1) / postCount) * (halfL * 2 - 1.1);
                    const yN = archY(zN);
                    addBeam(b, 'TimberWarm', [rx, y + 1.08, z], [rx, yN + 1.08, zN], 0.085, 6);
                    addBeam(b, 'TimberWarm', [rx, y + 0.55, z], [rx, yN + 0.55, zN], 0.06, 5);
                }
            }
        }
    });

    // 8. PINE HIGHLAND RANGER GATEHOUSE (14m wide timber & stone checkpoint archway for Ranch Wing 4)
    emit('ranger_gatehouse_pine', ['StoneGrey', 'StoneDark', 'TimberDark', 'TimberWarm', 'CedarRoof', 'SignCream', 'LanternGlow', 'IronDark'], (b) => {
        const halfClear = 4.6; // 9.2m wide clear vehicle road pass
        // Left & Right stone guard piers (Left has a ranger booth!)
        for (const sx of [-1, 1]) {
            addBox(b, 'StoneGrey', sx * (halfClear + 1.15), 1.35, 0, 2.35, 2.95, 3.25);
            addBox(b, 'StoneDark', sx * (halfClear + 1.15), 2.88, 0, 2.52, 0.24, 3.42);
            // Upper timber columns supporting the pitched gatehouse roof
            for (const sz of [-1.25, 1.25]) {
                addPrism(b, 'TimberDark', sx * (halfClear + 0.35), 2.95, sz, 0.22, 0.20, 3.25, 8);
                addPrism(b, 'TimberDark', sx * (halfClear + 1.95), 2.95, sz, 0.22, 0.20, 3.25, 8);
            }
            // Diagonal braces into road arch
            addBeam(b, 'TimberWarm', [sx * (halfClear + 0.35), 4.65, 0], [sx * (halfClear - 1.45), 6.05, 0], 0.16, 6);
            // Warm checkpoint lanterns facing roadway
            addBox(b, 'IronDark', sx * (halfClear - 0.12), 3.65, 1.55, 0.36, 0.12, 0.36);
            addBox(b, 'LanternGlow', sx * (halfClear - 0.12), 3.35, 1.55, 0.26, 0.44, 0.26);
        }
        // Ranger Watch Booth perched on the West (-X) stone pier
        addBox(b, 'TimberWarm', -(halfClear + 1.15), 4.15, 0, 2.05, 2.25, 2.75);
        addBox(b, 'IronDark', -(halfClear + 0.10), 4.35, 0, 0.10, 0.95, 1.45);
        // Heavy lintel beams & overhanging pitched cedar roof across the full 15m span
        addBox(b, 'TimberDark', 0, 6.22, -1.22, (halfClear + 2.35) * 2, 0.42, 0.36);
        addBox(b, 'TimberDark', 0, 6.22,  1.22, (halfClear + 2.35) * 2, 0.42, 0.36);
        addBox(b, 'CedarRoof', 0, 7.12, -1.18, (halfClear + 2.75) * 2, 0.28, 2.75, 0,  0.42, 0);
        addBox(b, 'CedarRoof', 0, 7.12,  1.18, (halfClear + 2.75) * 2, 0.28, 2.75, 0, -0.42, 0);
        addBox(b, 'TimberDark', 0, 7.72, 0, (halfClear + 2.85) * 2, 0.26, 0.36);
        // "PINE HIGHLAND" timber header sign
        addBox(b, 'TimberDark', 0, 5.55, 1.32, 4.85, 0.92, 0.16);
        addBox(b, 'SignCream', 0, 5.55, 1.35, 4.45, 0.62, 0.14);
    });

    // 9. DRIVE-THROUGH HOLLOW FALLEN GIANT REDWOOD TUNNEL (Expedition 1 Showstopper!)
    // Road travels along Z axis (-7.2m to +7.2m), clear interior arch: 5.0m wide × 4.3m tall!
    emit('hollow_redwood_tunnel', ['BarkRedwood', 'Heartwood', 'MossLush', 'FernAccent', 'FungusAmber'], (b) => {
        const ringCount = 11;
        const arcSides = 13;
        const ringOuter = [], ringInner = [];
        for (let k = 0; k < ringCount; k++) {
            const t = k / (ringCount - 1);
            const z = -7.2 + t * 14.4;
            // Slight organic S-bend + buttress flare on the -Z end
            const cx = Math.sin(t * Math.PI) * 0.28;
            const flare = Math.pow(Math.max(0, 1.0 - t * 2.2), 2.0) * 1.15;
            const rOutX = 3.75 + flare + Math.sin(t * 7.5) * 0.14;
            const rOutY = 5.45 + flare * 0.65 + Math.cos(t * 6.0) * 0.15;
            const rInX = 2.65; // 5.3m clear interior width for 2.8m Safari Rig!
            const rInY = 4.35; // 4.35m clear interior height!

            const oPts = [], iPts = [];
            for (let s = 0; s < arcSides; s++) {
                // Angle from -0.18 rad (sunk into earth) to PI + 0.18 rad
                const a = -0.18 + (s / (arcSides - 1)) * (Math.PI + 0.36);
                const ca = Math.cos(a), sa = Math.sin(a);
                const barkRib = 1.0 + 0.055 * Math.cos(a * 11.0 + t * 3.0);
                // Tapered rough splinter edge on the far (+Z) end
                const splinter = t > 0.92 ? Math.sin(s * 2.7) * 0.65 : 0;
                oPts.push([cx + ca * rOutX * barkRib, Math.max(-0.85, sa * rOutY * barkRib), z + splinter]);
                iPts.push([cx + ca * rInX, Math.max(-0.85, sa * rInY), z + splinter * 0.45]);
            }
            ringOuter.push(oPts);
            ringInner.push(iPts);
        }
        addHollowArchSegment(b, 'BarkRedwood', 'Heartwood', ringOuter, ringInner);

        // Massive flared buttress roots gripping the ground on both sides
        const rootSpurs = [
            [[-3.6, 1.2, -6.5], [-5.2, 0.2, -7.8], [-6.2, -0.7, -8.5]],
            [[ 3.6, 1.2, -6.5], [ 5.3, 0.1, -7.6], [ 6.1, -0.7, -8.4]],
            [[-3.5, 0.8, -1.8], [-5.1, -0.1, -2.2], [-5.8, -0.8, -2.5]],
            [[ 3.5, 0.8,  2.4], [ 4.9, -0.1,  2.8], [ 5.6, -0.8,  3.2]],
        ];
        for (const pts of rootSpurs) addTubePath(b, 'BarkRedwood', pts, [0.95, 0.68, 0.38], 7);

        // Thick mossy cushions & sprouting ferns along the top spine
        for (let i = 0; i < 8; i++) {
            const z = -5.8 + i * 1.65;
            const ox = Math.sin(i * 1.3) * 0.95;
            addRockEllipsoid(b, 'MossLush', ox, 5.25 - Math.abs(ox) * 0.22, z, 1.45, 0.42, 1.25, i * 2.1 + 1, 8, 4, true);
        }
        // Shelf fungi clusters along lower exterior bark
        for (let i = 0; i < 6; i++) {
            const sx = i % 2 === 0 ? -3.72 : 3.72;
            addRockEllipsoid(b, 'FungusAmber', sx, 1.35 + (i % 3) * 0.65, -4.5 + i * 1.75, 0.48, 0.14, 0.38, i + 4, 7, 4, false);
        }
        // Sprouting crest ferns on the top ridge
        for (let i = 0; i < 5; i++) {
            const z = -4.2 + i * 2.1;
            addRockEllipsoid(b, 'FernAccent', (i % 2 === 0 ? -0.6 : 0.7), 5.62, z, 0.95, 0.55, 0.85, i * 3.1, 7, 4, true);
        }
    });

    // 10. MOSSY LIMESTONE RIVER ARCH (26m wide × 13m tall natural rock span over Riverbend)
    emit('limestone_river_arch', ['StoneLimestone', 'StoneGrey', 'MossLush', 'FernAccent'], (b) => {
        const spanPts = [
            [-13.0, -1.2,  0.4],
            [-11.2,  3.4,  0.2],
            [ -8.2,  7.6, -0.3],
            [ -4.0, 10.2, -0.5],
            [  0.0, 11.0, -0.2],
            [  4.2, 10.1,  0.3],
            [  8.4,  7.4,  0.5],
            [ 11.4,  3.2,  0.2],
            [ 13.0, -1.2, -0.2],
        ];
        const radii = [3.6, 3.1, 2.55, 2.05, 1.85, 2.1, 2.6, 3.15, 3.7];
        addTubePath(b, 'StoneLimestone', spanPts, radii, 9);
        // Sculpted stratified rock boulders reinforcing both riverbank abutments & keystone crown
        for (let i = 0; i < spanPts.length; i++) {
            const p = spanPts[i];
            const r = radii[i];
            addRockEllipsoid(b, i % 2 === 0 ? 'StoneLimestone' : 'StoneGrey', p[0], p[1] - 0.3, p[2] + (i % 2 ? 0.5 : -0.5), r * 1.05, r * 0.82, r * 1.12, i * 2.7 + 1, 8, 5, false);
            if (i >= 2 && i <= 6) {
                // Lush moss cap along the arch crest
                addRockEllipsoid(b, 'MossLush', p[0], p[1] + r * 0.78, p[2], r * 0.95, 0.55, r * 0.92, i * 1.9, 8, 4, true);
            }
        }
        // Crest fern bushes perched on top of the stone arch
        addRockEllipsoid(b, 'FernAccent', -3.2, 12.1, -0.3, 1.35, 0.85, 1.25, 7.1, 7, 4, true);
        addRockEllipsoid(b, 'FernAccent',  2.8, 12.2,  0.2, 1.45, 0.90, 1.30, 8.4, 7, 4, true);
    });

    // 11. TIMBER SAFARI BRIDGE (20m long along Z, 7.6m wide heavy drivable vehicle truss bridge)
    emit('timber_safari_bridge', ['StoneGrey', 'TimberDark', 'TimberWarm', 'IronDark'], (b) => {
        const halfL = 10.0, halfW = 3.55;
        // Heavy stone bank piers + mid-river support piers
        for (const z of [-halfL + 1.1, -3.5, 3.5, halfL - 1.1]) {
            const pierH = Math.abs(z) > 6 ? 2.4 : 4.2;
            const pierY = Math.abs(z) > 6 ? -1.1 : -2.1;
            addBox(b, 'StoneGrey', -halfW + 0.65, pierY, z, 1.65, pierH, 1.85);
            addBox(b, 'StoneGrey',  halfW - 0.65, pierY, z, 1.65, pierH, 1.85);
        }
        // Main longitudinal deck girders
        for (const gx of [-halfW + 0.35, -1.25, 1.25, halfW - 0.35]) {
            addBox(b, 'TimberDark', gx, -0.18, 0, 0.36, 0.42, halfL * 2.04);
        }
        // Heavy timber road deck + dual vehicle wheel-track runners
        addBox(b, 'TimberWarm', 0, 0.10, 0, halfW * 2.0, 0.22, halfL * 2.0);
        addBox(b, 'TimberDark', -1.25, 0.23, 0, 0.92, 0.06, halfL * 1.96);
        addBox(b, 'TimberDark',  1.25, 0.23, 0, 0.92, 0.06, halfL * 1.96);
        // Approach dirt-ramp bevels at both ends so wheels climb seamlessly!
        addBox(b, 'TimberWarm', 0, -0.12, -halfL - 0.95, halfW * 2.0, 0.24, 2.25, 0, -0.22, 0);
        addBox(b, 'TimberWarm', 0, -0.12,  halfL + 0.95, halfW * 2.0, 0.24, 2.25, 0,  0.22, 0);
        // Side timber Howe trusses (both sides)
        const bays = 6;
        const trussH = 2.05;
        for (const sx of [-1, 1]) {
            const rx = sx * (halfW - 0.16);
            addBeam(b, 'TimberDark', [rx, trussH, -halfL + 2.2], [rx, trussH, halfL - 2.2], 0.18, 6);
            addBeam(b, 'TimberDark', [rx, 0.22, -halfL + 0.4], [rx, trussH, -halfL + 2.2], 0.18, 6);
            addBeam(b, 'TimberDark', [rx, 0.22,  halfL - 0.4], [rx, trussH,  halfL - 2.2], 0.18, 6);
            for (let i = 0; i <= bays; i++) {
                const z = (-halfL + 2.2) + (i / bays) * (halfL * 2 - 4.4);
                addPrism(b, 'TimberDark', rx, 0.20, z, 0.15, 0.15, trussH - 0.18, 6);
                if (i < bays) {
                    const zN = (-halfL + 2.2) + ((i + 1) / bays) * (halfL * 2 - 4.4);
                    addBeam(b, 'TimberWarm', [rx, 0.25, z], [rx, trussH - 0.08, zN], 0.11, 5);
                    addBeam(b, 'TimberWarm', [rx, trussH - 0.08, z], [rx, 0.25, zN], 0.11, 5);
                }
            }
            // Guard curb beam along deck edge
            addBox(b, 'TimberDark', sx * (halfW - 0.42), 0.36, 0, 0.24, 0.28, halfL * 1.98);
        }
    });

    // 12. RANGER FIRE-LOOKOUT WATCHTOWER (12.8m tall scenic landmark overlooking the Riverbend)
    emit('ranger_watchtower', ['StoneGrey', 'TimberDark', 'TimberWarm', 'CedarRoof', 'IronDark', 'LanternGlow'], (b) => {
        const baseW = 2.55, deckW = 2.15, deckY = 7.4;
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
        for (const [sx, sz] of corners) {
            addBox(b, 'StoneGrey', sx * baseW, 0.35, sz * baseW, 0.85, 1.10, 0.85);
            addBeam(b, 'TimberDark', [sx * baseW, 0.70, sz * baseW], [sx * deckW, deckY, sz * deckW], 0.18, 6);
        }
        // Cross-braced legs (2 tiers)
        for (const t of [0.35, 0.70]) {
            const y0 = 0.7 + (t - 0.35) * (deckY - 0.7);
            const y1 = 0.7 + t * (deckY - 0.7);
            const w0 = baseW + (deckW - baseW) * (t - 0.35);
            const w1 = baseW + (deckW - baseW) * t;
            for (let i = 0; i < 4; i++) {
                const c0 = corners[i], c1 = corners[(i + 1) % 4];
                addBeam(b, 'TimberWarm', [c0[0] * w1, y1, c0[1] * w1], [c1[0] * w1, y1, c1[1] * w1], 0.11, 5);
                addBeam(b, 'TimberWarm', [c0[0] * w0, y0, c0[1] * w0], [c1[0] * w1, y1, c1[1] * w1], 0.08, 5);
                addBeam(b, 'TimberWarm', [c1[0] * w0, y0, c1[1] * w0], [c0[0] * w1, y1, c0[1] * w1], 0.08, 5);
            }
        }
        // Exterior zigzag ladder/stair stringers up the +Z face
        addBeam(b, 'TimberWarm', [-0.65, 0.0, baseW + 0.95], [-0.65, deckY, deckW + 0.25], 0.09, 5);
        addBeam(b, 'TimberWarm', [ 0.65, 0.0, baseW + 0.95], [ 0.65, deckY, deckW + 0.25], 0.09, 5);
        for (let s = 1; s <= 14; s++) {
            const f = s / 15;
            addBox(b, 'TimberDark', 0, f * deckY, (baseW + 0.95) * (1 - f) + (deckW + 0.25) * f, 1.32, 0.09, 0.28);
        }
        // Wrap-around observation deck + railing
        addBox(b, 'TimberWarm', 0, deckY, 0, 5.85, 0.26, 5.85);
        const railW = 2.82;
        for (const sx of [-1, 1]) {
            for (const sz of [-1, 0, 1]) {
                addPrism(b, 'TimberDark', sx * railW, deckY + 0.12, sz * railW, 0.09, 0.09, 1.15, 6);
                addPrism(b, 'TimberDark', sz * railW, deckY + 0.12, sx * railW, 0.09, 0.09, 1.15, 6);
            }
            addBox(b, 'TimberWarm', sx * railW, deckY + 1.24, 0, 0.14, 0.12, railW * 2.04);
            addBox(b, 'TimberWarm', 0, deckY + 1.24, sx * railW, railW * 2.04, 0.12, 0.14);
        }
        // Lookout cabin + dark glazed observation window band + glowing interior lantern
        addBox(b, 'TimberWarm', 0, deckY + 0.72, 0, 3.65, 1.20, 3.65);
        addBox(b, 'IronDark', 0, deckY + 1.85, 0, 3.45, 1.05, 3.45);
        addBox(b, 'LanternGlow', 0, deckY + 1.95, 0, 0.55, 0.55, 0.55);
        for (const [sx, sz] of corners) {
            addPrism(b, 'TimberDark', sx * 1.78, deckY + 1.25, sz * 1.78, 0.14, 0.14, 1.65, 6);
        }
        // Overhanging 4-sided pyramid hipped roof
        addPrism(b, 'CedarRoof', 0, deckY + 2.82, 0, 4.15, 0.22, 2.25, 4, Math.PI * 0.25);
        // Lightning rod & ranger radio mast on apex
        addPrism(b, 'IronDark', 0, deckY + 5.0, 0, 0.07, 0.03, 1.65, 6);
    });

    // 13. SECRET ON-FOOT-ONLY REDWOOD & BOULDER SQUEEZE (2.1m clear gap — blocks 2.8m Rig!)
    emit('secret_redwood_squeeze', ['StoneLimestone', 'StoneGrey', 'BarkRedwood', 'MossLush', 'FernAccent'], (b) => {
        // Left (-X) & Right (+X) massive mossy cliff boulders framing a narrow 2.1m pedestrian gap
        addRockEllipsoid(b, 'StoneLimestone', -3.35, 1.85,  0.0, 2.45, 2.75, 2.85, 1.3, 10, 6, true);
        addRockEllipsoid(b, 'StoneGrey',      -5.45, 1.25,  0.6, 2.25, 2.05, 2.45, 2.9, 9, 5, true);
        addRockEllipsoid(b, 'StoneLimestone',  3.35, 1.95, -0.1, 2.45, 2.85, 2.85, 4.2, 10, 6, true);
        addRockEllipsoid(b, 'StoneGrey',       5.45, 1.30, -0.5, 2.30, 2.15, 2.55, 5.7, 9, 5, true);
        // Moss caps on boulders
        addRockEllipsoid(b, 'MossLush', -3.35, 4.15, 0.0, 2.15, 0.62, 2.35, 2.1, 8, 4, true);
        addRockEllipsoid(b, 'MossLush',  3.35, 4.30, -0.1, 2.15, 0.65, 2.35, 3.8, 8, 4, true);
        // Colossal fallen mossy giant redwood wedged diagonally ACROSS the cleft at y = 3.9m (blocks tall rig roof + creates dramatic portal!)
        addTubePath(b, 'BarkRedwood', [
            [-7.8, 2.65, -1.15],
            [-3.8, 3.85, -0.55],
            [ 0.0, 4.25,  0.0],
            [ 3.9, 4.05,  0.52],
            [ 7.8, 2.95,  1.10],
        ], [1.35, 1.22, 1.15, 1.18, 1.32], 10);
        // Moss blanket + ferns crowning the fallen log
        for (let i = -2; i <= 2; i++) {
            addRockEllipsoid(b, 'MossLush', i * 2.2, 5.15 - Math.abs(i) * 0.28, i * 0.26, 1.45, 0.42, 1.05, i + 7.2, 8, 4, true);
        }
        addRockEllipsoid(b, 'FernAccent', -1.8, 5.45, -0.2, 1.05, 0.68, 0.95, 9.1, 7, 4, true);
        addRockEllipsoid(b, 'FernAccent',  1.9, 5.42,  0.2, 1.08, 0.72, 0.95, 10.4, 7, 4, true);
    });

    // 14. WATERFALL CASCADE (11m tall × 8.5m wide basalt cliff face + frothy multi-ribbon water sheet)
    emit('waterfall_cascade', ['StoneDark', 'StoneGrey', 'MossLush', 'WaterCascade', 'WaterFoam'], (b) => {
        // Dark wet basalt back cliff wall + flanking rock ledges
        addRockEllipsoid(b, 'StoneDark', 0, 5.2, -1.65, 5.4, 5.8, 2.45, 1.7, 10, 6, true);
        addRockEllipsoid(b, 'StoneGrey', -4.2, 3.8, -0.65, 2.6, 4.4, 2.2, 3.4, 9, 5, true);
        addRockEllipsoid(b, 'StoneGrey',  4.1, 4.0, -0.75, 2.7, 4.6, 2.2, 5.1, 9, 5, true);
        // Upper crest moss
        addRockEllipsoid(b, 'MossLush', -3.6, 7.6, -0.7, 2.1, 0.75, 1.8, 6.2, 8, 4, true);
        addRockEllipsoid(b, 'MossLush',  3.5, 7.9, -0.8, 2.2, 0.75, 1.8, 7.3, 8, 4, true);
        // 3 sculpted plunging water ribbons arching out from upper lip to splash pool
        const ribbons = [
            { x: -1.45, w: 1.55, topY: 9.8, outZ: 1.25 },
            { x:  0.15, w: 2.15, topY: 10.1, outZ: 1.55 },
            { x:  1.75, w: 1.35, topY: 9.6, outZ: 1.15 },
        ];
        for (const rb of ribbons) {
            const pts = [
                [rb.x, rb.topY, -1.1],
                [rb.x, rb.topY - 0.5, 0.15],
                [rb.x, rb.topY * 0.65, rb.outZ * 0.82],
                [rb.x, rb.topY * 0.30, rb.outZ * 0.96],
                [rb.x, -0.35, rb.outZ],
            ];
            addTubePath(b, 'WaterCascade', pts, [rb.w * 0.42, rb.w * 0.48, rb.w * 0.52, rb.w * 0.56, rb.w * 0.64], 8);
        }
        // Billowing white foam mounds at the plunge pool base + upper plunge lip
        for (let i = 0; i < 7; i++) {
            const fx = -2.8 + i * 0.95;
            addRockEllipsoid(b, 'WaterFoam', fx, 0.25 + (i % 2) * 0.15, 1.35 + Math.sin(i * 1.4) * 0.45, 1.05, 0.52, 0.95, i * 2.2 + 1, 8, 4, true);
        }
        addRockEllipsoid(b, 'WaterFoam', 0.1, 9.75, 0.1, 2.45, 0.42, 0.85, 9.5, 8, 4, false);
    });

    // 15. HALF-BURIED FOSSIL RIBCAGE OUTCROP (9.5m pale ivory ancient skeleton emerging from moss & rock)
    emit('fossil_ribcage_outcrop', ['FossilIvory', 'StoneLimestone', 'MossLush'], (b) => {
        // Bedrock sandstone mound + moss patches
        addRockEllipsoid(b, 'StoneLimestone', 0, 0.35, 0, 4.95, 0.95, 3.15, 1.8, 10, 5, true);
        addRockEllipsoid(b, 'MossLush', -1.8, 1.05, 0.6, 1.85, 0.42, 1.45, 2.7, 8, 4, true);
        addRockEllipsoid(b, 'MossLush',  2.2, 0.95, -0.5, 1.75, 0.38, 1.35, 4.1, 8, 4, true);
        // Winding vertebral spine along X axis
        const spinePts = [];
        for (let i = 0; i < 8; i++) {
            const x = -3.8 + i * 1.1;
            const y = 0.85 + Math.sin(i * 0.55) * 0.35;
            const z = Math.sin(i * 0.6) * 0.55;
            spinePts.push([x, y, z]);
            addRockEllipsoid(b, 'FossilIvory', x, y + 0.18, z, 0.36, 0.44, 0.42, i * 1.7, 7, 4, false);
        }
        addTubePath(b, 'FossilIvory', spinePts, [0.22, 0.28, 0.32, 0.34, 0.32, 0.28, 0.24, 0.18], 7);
        // 7 pairs of monumental sweeping fossil ribs arching into the sky
        for (let i = 0; i < 7; i++) {
            const sp = spinePts[i];
            const archH = 2.65 + Math.sin((i / 6) * Math.PI) * 1.75;
            const spread = 1.65 + Math.sin((i / 6) * Math.PI) * 0.95;
            for (const sz of [-1, 1]) {
                // Make a couple ribs dramatically broken shorter for ancient authenticity
                const broken = (i === 2 && sz === 1) || (i === 5 && sz === -1);
                const pts = broken
                    ? [
                        [sp[0], sp[1], sp[2]],
                        [sp[0] + 0.15, sp[1] + archH * 0.45, sp[2] + sz * spread * 0.72],
                        [sp[0] + 0.25, sp[1] + archH * 0.72, sp[2] + sz * spread * 0.82],
                    ]
                    : [
                        [sp[0], sp[1], sp[2]],
                        [sp[0] + 0.12, sp[1] + archH * 0.48, sp[2] + sz * spread * 0.85],
                        [sp[0] + 0.22, sp[1] + archH * 0.88, sp[2] + sz * spread * 0.62],
                        [sp[0] + 0.18, sp[1] + archH * 1.02, sp[2] + sz * spread * 0.18],
                    ];
                addTubePath(b, 'FossilIvory', pts, broken ? [0.22, 0.18, 0.12] : [0.22, 0.18, 0.14, 0.08], 6);
            }
        }
    });

    // 16. SOUTH RIDGE EXTRACTION OUTPOST (Expedition Field Base + Radio Dish + Field Canopy)
    emit('extraction_outpost', ['StoneDark', 'SteelGalv', 'IronDark', 'SafetyGold', 'TimberWarm', 'CanvasTeal', 'CanvasTan', 'BeaconCyan', 'LanternGlow'], (b) => {
        // Reinforced field extraction pad deck (10m × 8m low platform with ramp lips)
        addBox(b, 'StoneDark', 0, 0.14, 0, 10.2, 0.32, 8.2);
        addBox(b, 'SteelGalv', 0, 0.32, 0, 9.6, 0.08, 7.6);
        // Yellow-gold safety corner chevrons
        for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
                addBox(b, 'SafetyGold', sx * 4.35, 0.37, sz * 3.35, 0.95, 0.06, 0.24);
                addBox(b, 'SafetyGold', sx * 4.72, 0.37, sz * 3.00, 0.24, 0.06, 0.95);
            }
        }
        // Ranger Field Canopy shelter on West (-X) edge of the pad
        const ax = -4.2;
        for (const sx of [-1.4, 1.4]) {
            for (const sz of [-2.4, 2.4]) {
                addPrism(b, 'IronDark', ax + sx, 0.30, sz, 0.09, 0.08, 3.15, 6);
            }
        }
        addBox(b, 'CanvasTeal', ax, 3.55, 0, 3.45, 0.16, 5.45, 0, 0, 0.12);
        // Expedition field table + supply crates under the canopy
        addBox(b, 'TimberWarm', ax - 0.35, 1.15, -0.6, 1.25, 0.12, 2.45);
        addBox(b, 'TimberWarm', ax + 0.35, 0.72,  1.4, 0.95, 0.85, 0.95);
        addBox(b, 'CanvasTan',  ax - 0.45, 0.65,  1.5, 0.75, 0.68, 0.82);
        // Tall Communications & Extraction Beacon Tower on North-East corner
        const tx = 4.25, tz = -3.05;
        addBox(b, 'StoneDark', tx, 0.55, tz, 1.35, 1.10, 1.35);
        addPrism(b, 'SteelGalv', tx, 1.05, tz, 0.20, 0.11, 8.6, 6);
        // Dish antenna + cyan glowing extraction beacon on mast top
        addPrism(b, 'CanvasTan', tx - 0.45, 7.65, tz + 0.45, 0.92, 0.18, 0.35, 10, 0.4, -0.35, 0.35);
        addBox(b, 'BeaconCyan', tx, 9.85, tz, 0.42, 0.58, 0.42);
        // Twin warm floodlight poles flanking the rear edge
        for (const sx of [-3.6, 3.6]) {
            addPrism(b, 'IronDark', sx, 0.30, 3.65, 0.09, 0.07, 4.4, 6);
            addBox(b, 'IronDark', sx, 4.72, 3.45, 0.72, 0.26, 0.34, 0, 0.35, 0);
            addBox(b, 'LanternGlow', sx, 4.65, 3.30, 0.62, 0.18, 0.12, 0, 0.35, 0);
        }
    });

    return files;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    const outDir = path.join(projectRoot, 'assets', 'models', 'world', 'landmarks');
    const files = buildAllWorldLandmarks(outDir);
    console.log(`Baked ${files.length} handcrafted world landmarks into ${outDir}`);
    const cacheDir = path.join(projectRoot, '.cache', 'glb-validate');
    await validateGlbsWithGate(gateEngineDir, cacheDir, files);
}
