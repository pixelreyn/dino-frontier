/**
 * Dino Frontier — Smooth-Skinned & Botanical Procedural glTF 2.0 (.glb) Sculpting Library
 *
 * Supports:
 * - Shared-vertex smooth-shaded organic lofts (torsos, necks, tails, snouts, muscular limbs, tree trunks)
 * - Hard-edged accent features (eyes, claws, curved horns, scalloped frills, dorsal plates, teeth)
 * - Botanical frond & drooping canopy cluster primitives (palms, ferns, cycads, prehistoric pines)
 * - Full glTF 2.0 skeleton + JOINTS_0 / WEIGHTS_0 / inverseBindMatrices compatible with Gate's AnimatedMesh3D
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function vSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vAdd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function vScale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function vCross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function vDot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function vNorm(a) {
    const l = Math.hypot(a[0], a[1], a[2]);
    return l > 1e-8 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
}
function vLerp(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * Evaluate a smooth Catmull-Rom / quadratic spline through control points `pts` at `t in [0..1]`.
 */
export function sampleChain(pts, t) {
    const n = pts.length;
    if (n === 1) return pts[0];
    const scaled = Math.max(0, Math.min(1, t)) * (n - 1);
    const i = Math.min(n - 2, Math.floor(scaled));
    const u = scaled - i;
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(n - 1, i + 2)];
    const u2 = u * u;
    const u3 = u2 * u;
    const out = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
        out[k] = 0.5 * (
            (2 * p1[k]) +
            (-p0[k] + p2[k]) * u +
            (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u2 +
            (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * u3
        );
    }
    return out;
}

export class SkinnedGlbBuilder {
    constructor(name, palette) {
        this.name = name;
        this.palette = palette;
        /** @type {Map<string, { pos: number[], norm: number[], uv: number[], joints: number[], weights: number[], idx: number[] }>} */
        this.buckets = new Map();
        /** @type {Array<{ name: string, parentIdx: number, worldPos: [number, number, number], children: number[] }>} */
        this.bones = [];
        this.boneMap = new Map();
    }

    /** Register a bone in rest world-space coordinates (+X right, +Y up, +Z forward). */
    addBone(name, parentName, worldPos) {
        const idx = this.bones.length;
        let parentIdx = -1;
        if (parentName !== null && parentName !== undefined) {
            if (!this.boneMap.has(parentName)) {
                throw new Error(`Unknown parent bone '${parentName}' for '${name}'`);
            }
            parentIdx = this.boneMap.get(parentName);
            this.bones[parentIdx].children.push(idx);
        }
        this.bones.push({ name, parentIdx, worldPos: [worldPos[0], worldPos[1], worldPos[2]], children: [] });
        this.boneMap.set(name, idx);
        return idx;
    }

    boneIndex(name) {
        if (!this.boneMap.has(name)) throw new Error(`Unknown bone '${name}'`);
        return this.boneMap.get(name);
    }

    bucket(mat) {
        if (!this.palette[mat]) throw new Error(`Unknown material '${mat}' in ${this.name}`);
        let b = this.buckets.get(mat);
        if (!b) {
            b = { pos: [], norm: [], uv: [], joints: [], weights: [], idx: [] };
            this.buckets.set(mat, b);
        }
        return b;
    }

    /** Normalize up to 4 [boneNameOrIdx, weight] pairs into [j0,j1,j2,j3, w0,w1,w2,w3]. */
    packWeights(boneWeights) {
        if (!this.bones.length) return [[0, 0, 0, 0], [1, 0, 0, 0]];
        if (!boneWeights || boneWeights.length === 0) return [[0, 0, 0, 0], [1, 0, 0, 0]];
        const entries = [];
        for (const [bRef, w] of boneWeights) {
            if (w <= 1e-5) continue;
            const bi = typeof bRef === 'number' ? bRef : this.boneIndex(bRef);
            entries.push([bi, w]);
        }
        entries.sort((a, b) => b[1] - a[1]);
        const j = [0, 0, 0, 0];
        const w = [0, 0, 0, 0];
        let sum = 0;
        const count = Math.min(4, entries.length);
        for (let i = 0; i < count; i++) {
            j[i] = entries[i][0];
            w[i] = entries[i][1];
            sum += w[i];
        }
        if (sum > 1e-6) {
            for (let i = 0; i < count; i++) w[i] /= sum;
        } else {
            w[0] = 1;
        }
        return [j, w];
    }

    /** Push one flat-shaded CCW triangle with optional skin weights. */
    addTri(mat, a, b, c, bwA = null, bwB = null, bwC = null) {
        const n = vNorm(vCross(vSub(b, a), vSub(c, a)));
        const bk = this.bucket(mat);
        const base = bk.pos.length / 3;
        const pts = [a, b, c];
        const bws = [bwA, bwB ?? bwA, bwC ?? bwA];
        const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
        for (let k = 0; k < 3; k++) {
            const p = pts[k];
            bk.pos.push(p[0], p[1], p[2]);
            bk.norm.push(n[0], n[1], n[2]);
            if (ay >= ax && ay >= az) bk.uv.push(p[0] * 0.5, p[2] * 0.5);
            else if (ax >= ay && ax >= az) bk.uv.push(p[2] * 0.5, p[1] * 0.5);
            else bk.uv.push(p[0] * 0.5, p[1] * 0.5);
            const [j, w] = this.packWeights(bws[k]);
            bk.joints.push(j[0], j[1], j[2], j[3]);
            bk.weights.push(w[0], w[1], w[2], w[3]);
        }
        bk.idx.push(base, base + 1, base + 2);
    }

    addQuad(mat, v0, v1, v2, v3, bw0 = null, bw1 = null, bw2 = null, bw3 = null) {
        this.addTri(mat, v0, v1, v2, bw0, bw1 ?? bw0, bw2 ?? bw0);
        this.addTri(mat, v0, v2, v3, bw0, bw2 ?? bw0, bw3 ?? bw0);
    }

    /**
     * Smooth-shaded organic loft connecting rings along a 3D spine curve!
     * Each ring: { pos: [x,y,z], rx: number, ry: number, mat?: string, bw?: [[bone, w], ...],
     *              topScale?: number, botScale?: number, pinchTop?: number, bellyDrop?: number,
     *              tangent?: [x,y,z], upHint?: [x,y,z] }
     * Supports per-ring material override (e.g., dorsal stripe vs cream belly via optional `faceMatFn(ringIdx, segIdx, segCount)`!).
     */
    addSmoothLoft(rings, defaultMat, opts = {}) {
        const segs = opts.segs ?? 14;
        const capStart = opts.capStart ?? true;
        const capEnd = opts.capEnd ?? true;
        const faceMatFn = opts.faceMatFn ?? null;
        const flatShade = opts.flatShade ?? false;
        const nRings = rings.length;
        if (nRings < 2) return;

        // Build consistent parallel-transport frame along the ring centers
        const ringVerts = [];
        const ringFrames = [];
        let prevUp = opts.upHint ? vNorm(opts.upHint) : [0, 1, 0];

        for (let i = 0; i < nRings; i++) {
            const r = rings[i];
            let tang;
            if (r.tangent) {
                tang = vNorm(r.tangent);
            } else if (i === 0) {
                tang = vNorm(vSub(rings[1].pos, rings[0].pos));
            } else if (i === nRings - 1) {
                tang = vNorm(vSub(rings[nRings - 1].pos, rings[nRings - 2].pos));
            } else {
                tang = vNorm(vSub(rings[i + 1].pos, rings[i - 1].pos));
            }

            let upRef = r.upHint ? vNorm(r.upHint) : prevUp;
            let right = vCross(upRef, tang);
            if (Math.hypot(right[0], right[1], right[2]) < 1e-4) {
                upRef = Math.abs(tang[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0];
                right = vCross(upRef, tang);
            }
            right = vNorm(right);
            const up = vNorm(vCross(tang, right));
            prevUp = up;
            ringFrames.push({ tang, right, up });

            const pts = [];
            const topScale = r.topScale ?? 1.0;
            const botScale = r.botScale ?? 1.0;
            const pinchTop = r.pinchTop ?? 0.0;
            const flatBot = r.flatBot ?? 0.0;
            const squashX = r.rx;
            const squashY = r.ry;

            for (let s = 0; s < segs; s++) {
                // a = 0 is top (+up), a = pi/2 is +right, a = pi is bottom (-up), a = 3pi/2 is -right
                const a = (s / segs) * Math.PI * 2;
                let ca = Math.cos(a); // +1 top, -1 bottom
                let sa = Math.sin(a); // +1 right, -1 left

                let lx = sa * squashX;
                let ly = ca * squashY;

                if (ca > 0) {
                    ly *= topScale;
                    if (pinchTop > 0) lx *= (1 - pinchTop * ca * ca);
                } else {
                    ly *= botScale;
                    if (flatBot > 0) ly *= (1 - flatBot * ca * ca);
                }
                if (r.shapeFn) {
                    const mod = r.shapeFn(a, lx, ly);
                    lx = mod[0];
                    ly = mod[1];
                }

                const p = [
                    r.pos[0] + right[0] * lx + up[0] * ly,
                    r.pos[1] + right[1] * lx + up[1] * ly,
                    r.pos[2] + right[2] * lx + up[2] * ly,
                ];
                pts.push(p);
            }
            ringVerts.push(pts);
        }

        // Compute smooth outward normals for every vertex in the loft grid
        const smoothNorms = Array.from({ length: nRings }, () =>
            Array.from({ length: segs }, () => [0, 0, 0])
        );

        const accumTriNorm = (rA, sA, rB, sB, rC, sC) => {
            const pA = ringVerts[rA][sA];
            const pB = ringVerts[rB][sB];
            const pC = ringVerts[rC][sC];
            const fn = vCross(vSub(pB, pA), vSub(pC, pA));
            for (const [ri, si] of [[rA, sA], [rB, sB], [rC, sC]]) {
                smoothNorms[ri][si][0] += fn[0];
                smoothNorms[ri][si][1] += fn[1];
                smoothNorms[ri][si][2] += fn[2];
            }
        };

        // Frame (right, up, tang) is right-handed by construction:
        // right = upRef x tang, up = tang x right => tang x right = +up (outward at a=0).
        // Therefore quad (i,s) -> (i+1,s) -> (i+1,sn) -> (i,sn) ALWAYS winds CCW outward.
        for (let i = 0; i < nRings - 1; i++) {
            for (let s = 0; s < segs; s++) {
                const sn = (s + 1) % segs;
                accumTriNorm(i, s, i + 1, s, i + 1, sn);
                accumTriNorm(i, s, i + 1, sn, i, sn);
            }
        }
        for (let i = 0; i < nRings; i++) {
            for (let s = 0; s < segs; s++) {
                smoothNorms[i][s] = vNorm(smoothNorms[i][s]);
            }
        }

        // Emit quads with smooth normals (and optional per-face material assignment for markings/bellies!)
        const pushSmoothQuad = (mat, i0, s0, i1, s1, i2, s2, i3, s3) => {
            const bk = this.bucket(mat);
            const coords = [[i0, s0], [i1, s1], [i2, s2], [i3, s3]];
            const base = bk.pos.length / 3;
            let flatN = null;
            if (flatShade) {
                flatN = vNorm(vCross(
                    vSub(ringVerts[i1][s1 % segs], ringVerts[i0][s0 % segs]),
                    vSub(ringVerts[i2][s2 % segs], ringVerts[i0][s0 % segs])
                ));
            }
            for (const [ri, siRaw] of coords) {
                const si = siRaw % segs;
                const p = ringVerts[ri][si];
                const n = flatN ?? smoothNorms[ri][si];
                const [j, w] = this.packWeights(rings[ri].bw);
                bk.pos.push(p[0], p[1], p[2]);
                bk.norm.push(n[0], n[1], n[2]);
                bk.uv.push(siRaw / segs, ri / (nRings - 1));
                bk.joints.push(j[0], j[1], j[2], j[3]);
                bk.weights.push(w[0], w[1], w[2], w[3]);
            }
            bk.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        };

        for (let i = 0; i < nRings - 1; i++) {
            for (let s = 0; s < segs; s++) {
                const sn = s + 1;
                const mat = faceMatFn ? faceMatFn(i, s, segs) : (rings[i].mat ?? defaultMat);
                pushSmoothQuad(mat, i, s, i + 1, s, i + 1, sn, i, sn);
            }
        }

        // Helper for outward-wound dome/flat end-caps with smooth vertex normals when rounded
        const pushCapTri = (mat, p0, n0, p1, n1, p2, n2, bw, useFlat) => {
            const bk = this.bucket(mat);
            const base = bk.pos.length / 3;
            const fn = useFlat ? vNorm(vCross(vSub(p1, p0), vSub(p2, p0))) : null;
            const pts = [p0, p1, p2];
            const norms = fn ? [fn, fn, fn] : [n0, n1, n2];
            const [j, w] = this.packWeights(bw);
            for (let k = 0; k < 3; k++) {
                bk.pos.push(pts[k][0], pts[k][1], pts[k][2]);
                bk.norm.push(norms[k][0], norms[k][1], norms[k][2]);
                bk.uv.push(0.5, 0.5);
                bk.joints.push(j[0], j[1], j[2], j[3]);
                bk.weights.push(w[0], w[1], w[2], w[3]);
            }
            bk.idx.push(base, base + 1, base + 2);
        };

        // Outward-wound dome (or flat when depth=0) caps at start & end
        if (capStart) {
            const r0 = rings[0];
            const tipOffset = opts.startCapDepth ?? Math.min(r0.rx, r0.ry) * 0.45;
            const cPos = vSub(r0.pos, vScale(ringFrames[0].tang, tipOffset));
            const capNorm = vScale(ringFrames[0].tang, -1);
            const useFlat = flatShade || tipOffset < 1e-4;
            const mat = r0.capMat ?? r0.mat ?? defaultMat;
            for (let s = 0; s < segs; s++) {
                const sn = (s + 1) % segs;
                // (cPos, s, sn) winds outward along (-tang + rad)
                pushCapTri(
                    mat,
                    cPos, capNorm,
                    ringVerts[0][s], useFlat ? capNorm : smoothNorms[0][s],
                    ringVerts[0][sn], useFlat ? capNorm : smoothNorms[0][sn],
                    r0.bw, useFlat
                );
            }
        }
        if (capEnd) {
            const rN = rings[nRings - 1];
            const tipOffset = opts.endCapDepth ?? Math.min(rN.rx, rN.ry) * 0.45;
            const cPos = vAdd(rN.pos, vScale(ringFrames[nRings - 1].tang, tipOffset));
            const capNorm = ringFrames[nRings - 1].tang;
            const useFlat = flatShade || tipOffset < 1e-4;
            const mat = rN.capMat ?? rN.mat ?? defaultMat;
            for (let s = 0; s < segs; s++) {
                const sn = (s + 1) % segs;
                // (cPos, sn, s) winds outward along (+tang + rad)
                pushCapTri(
                    mat,
                    cPos, capNorm,
                    ringVerts[nRings - 1][sn], useFlat ? capNorm : smoothNorms[nRings - 1][sn],
                    ringVerts[nRings - 1][s], useFlat ? capNorm : smoothNorms[nRings - 1][s],
                    rN.bw, useFlat
                );
            }
        }
    }

    /** Smooth UV sphere (eyes, knuckles, coconuts, organic joints). */
    addSmoothSphere(center, rx, ry, rz, mat, bw = null, latSegs = 8, lonSegs = 12) {
        const bk = this.bucket(mat);
        const [j, w] = this.packWeights(bw);
        const base = bk.pos.length / 3;

        for (let la = 0; la <= latSegs; la++) {
            const v = la / latSegs;
            const phi = v * Math.PI;
            const sinP = Math.sin(phi), cosP = Math.cos(phi);
            for (let lo = 0; lo <= lonSegs; lo++) {
                const u = lo / lonSegs;
                const theta = u * Math.PI * 2;
                const nx = sinP * Math.cos(theta);
                const ny = cosP;
                const nz = sinP * Math.sin(theta);
                const n = vNorm([nx / Math.max(1e-4, rx), ny / Math.max(1e-4, ry), nz / Math.max(1e-4, rz)]);
                bk.pos.push(center[0] + nx * rx, center[1] + ny * ry, center[2] + nz * rz);
                bk.norm.push(n[0], n[1], n[2]);
                bk.uv.push(u, v);
                bk.joints.push(j[0], j[1], j[2], j[3]);
                bk.weights.push(w[0], w[1], w[2], w[3]);
            }
        }
        const stride = lonSegs + 1;
        for (let la = 0; la < latSegs; la++) {
            for (let lo = 0; lo < lonSegs; lo++) {
                const a = base + la * stride + lo;
                const b = a + stride;
                bk.idx.push(a, a + 1, b);
                bk.idx.push(a + 1, b + 1, b);
            }
        }
    }

    /**
     * Expressive stylized eye (warm amber/gold iris + crisp dark pupil + bright specular catchlight).
     * `side` = +1 (right / +X) or -1 (left / -X).
     */
    addStylizedEye(center, radius, side, irisMat, pupilMat, highlightMat, bw) {
        this.addSmoothSphere(center, radius, radius, radius, irisMat, bw, 6, 10);
        this.addSmoothSphere(
            [center[0] + side * radius * 0.56, center[1], center[2] + radius * 0.28],
            radius * 0.56, radius * 0.62, radius * 0.56,
            pupilMat, bw, 5, 8
        );
        this.addSmoothSphere(
            [center[0] + side * radius * 0.85, center[1] + radius * 0.32, center[2] + radius * 0.45],
            radius * 0.24, radius * 0.24, radius * 0.24,
            highlightMat, bw, 4, 6
        );
    }

    /**
     * Swept tapered curved horn, claw, tooth, or spike along a 3D point chain!
     */
    addCurvedHorn(points, baseRadius, tipRadius, mat, bw, segs = 8) {
        const rings = [];
        for (let i = 0; i < points.length; i++) {
            const t = i / (points.length - 1);
            const r = baseRadius * (1 - t) + tipRadius * t;
            rings.push({ pos: points[i], rx: r, ry: r, bw });
        }
        this.addSmoothLoft(rings, mat, { segs, capStart: true, capEnd: true, endCapDepth: baseRadius * 0.35 });
    }

    /**
     * Graceful V-folded botanical frond (for palms, ferns, cycads!)
     * Sweeps an arched spine from `origin` along yaw `yawRad`, pitching up then drooping gracefully,
     * with crisp V-fold ridge and optional serrated/feathered leaflet notches!
     */
    addBotanicalFrond(origin, yawRad, length, maxWidth, archHeight, droopEnd, matTop, matTip = null, opts = {}) {
        const steps = opts.steps ?? 8;
        const vFoldDepth = opts.vFoldDepth ?? maxWidth * 0.22;
        const notchDepth = opts.notchDepth ?? 0.22;
        const twist = opts.twist ?? 0.0;
        const cosY = Math.cos(yawRad), sinY = Math.sin(yawRad);
        const dir = [sinY, 0, cosY];
        const right = [cosY, 0, -sinY];

        const leftPts = [], midPts = [], rightPts = [];
        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const d = t * length;
            // Arch up smoothly then droop at the tip
            const y = Math.sin(t * Math.PI * 0.82) * archHeight - Math.pow(t, 2.2) * droopEnd;
            // Leaf silhouette width profile (narrow stem -> lush mid -> pointed tip)
            let w = Math.sin(Math.pow(t, 0.72) * Math.PI) * maxWidth * 0.5;
            if (notchDepth > 0 && i > 0 && i < steps && (i % 2 === 1)) {
                w *= (1 - notchDepth);
            }
            const cx = origin[0] + dir[0] * d;
            const cy = origin[1] + y;
            const cz = origin[2] + dir[2] * d;
            const drop = vFoldDepth * Math.sin(t * Math.PI);
            const tw = twist * t;
            const rx = right[0] * Math.cos(tw), rz = right[2] * Math.cos(tw), ry = Math.sin(tw);

            midPts.push([cx, cy + drop * 0.35, cz]);
            leftPts.push([cx - rx * w, cy - drop * 0.65 - ry * w, cz - rz * w]);
            rightPts.push([cx + rx * w, cy - drop * 0.65 + ry * w, cz + rz * w]);
        }

        for (let i = 0; i < steps; i++) {
            const mat = (matTip && i >= Math.floor(steps * 0.55)) ? matTip : matTop;
            // Top & underside (doubleSided material renders crisp light catch on both halves of the V-fold)
            this.addQuad(mat, midPts[i], leftPts[i], leftPts[i + 1], midPts[i + 1]);
            this.addQuad(mat, midPts[i], midPts[i + 1], rightPts[i + 1], rightPts[i]);
        }
    }

    /** Organic displaced faceted boulder / foliage puff cluster. */
    addFacetedCluster(center, rx, ry, rz, mat, seed = 1, jitter = 0.16, detail = 2, bw = null) {
        // Build an icosahedron-like lat/lon faceted dome with deterministic hash displacement
        const lat = detail === 1 ? 4 : 6;
        const lon = detail === 1 ? 7 : 10;
        const hash = (a, b) => {
            const s = Math.sin(a * 127.1 + b * 311.7 + seed * 74.7) * 43758.5453;
            return (s - Math.floor(s)) * 2 - 1;
        };
        const grid = [];
        for (let la = 0; la <= lat; la++) {
            const phi = (la / lat) * Math.PI;
            const sinP = Math.sin(phi), cosP = Math.cos(phi);
            const row = [];
            for (let lo = 0; lo < lon; lo++) {
                const theta = (lo / lon) * Math.PI * 2;
                const d = (la === 0 || la === lat) ? 1.0 : (1.0 + hash(la, lo) * jitter);
                row.push([
                    center[0] + sinP * Math.cos(theta) * rx * d,
                    center[1] + cosP * ry * d,
                    center[2] + sinP * Math.sin(theta) * rz * d,
                ]);
            }
            grid.push(row);
        }
        for (let la = 0; la < lat; la++) {
            for (let lo = 0; lo < lon; lo++) {
                const ln = (lo + 1) % lon;
                if (la === 0) {
                    this.addTri(mat, grid[0][0], grid[1][ln], grid[1][lo], bw);
                } else if (la === lat - 1) {
                    this.addTri(mat, grid[la][lo], grid[la][ln], grid[lat][0], bw);
                } else {
                    this.addQuad(mat, grid[la][lo], grid[la][ln], grid[la + 1][ln], grid[la + 1][lo], bw);
                }
            }
        }
    }

    toGlbBuffer() {
        const hasSkin = this.bones.length > 0;
        const matNames = Array.from(this.buckets.keys());
        const chunks = [];
        let byteOffset = 0;
        const bufferViews = [];
        const accessors = [];
        const primitives = [];
        const images = [];
        const textures = [];
        const pngToTexIndex = new Map();

        const pushView = (typedArray, target) => {
            const raw = Buffer.isBuffer(typedArray)
                ? typedArray
                : Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
            const pad = (4 - (raw.length % 4)) % 4;
            const buf = pad > 0 ? Buffer.concat([raw, Buffer.alloc(pad)]) : raw;
            const viewIndex = bufferViews.length;
            const view = { buffer: 0, byteOffset, byteLength: raw.length };
            if (target !== undefined) view.target = target;
            bufferViews.push(view);
            chunks.push(buf);
            byteOffset += buf.length;
            return viewIndex;
        };

        const addEmbeddedPngTexture = (pngBuf) => {
            if (!pngBuf) return undefined;
            if (pngToTexIndex.has(pngBuf)) return pngToTexIndex.get(pngBuf);
            const bvIdx = pushView(pngBuf, undefined);
            const imgIdx = images.length;
            images.push({ bufferView: bvIdx, mimeType: 'image/png' });
            const texIdx = textures.length;
            textures.push({ sampler: 0, source: imgIdx });
            pngToTexIndex.set(pngBuf, texIdx);
            return texIdx;
        };

        const materials = matNames.map((name) => {
            const def = this.palette[name];
            const m = {
                name,
                pbrMetallicRoughness: {
                    baseColorFactor: def.baseColor,
                    metallicFactor: def.metallic ?? 0.0,
                    roughnessFactor: def.roughness ?? 0.62,
                },
            };
            const baseTex = addEmbeddedPngTexture(def.baseColorPng);
            if (baseTex !== undefined) {
                m.pbrMetallicRoughness.baseColorTexture = { index: baseTex };
            }
            const mrTex = addEmbeddedPngTexture(def.mrPng);
            if (mrTex !== undefined) {
                m.pbrMetallicRoughness.metallicRoughnessTexture = { index: mrTex };
            }
            const normTex = addEmbeddedPngTexture(def.normalPng);
            if (normTex !== undefined) {
                m.normalTexture = { index: normTex, scale: def.normalScale ?? 1.0 };
            }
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

        for (let mi = 0; mi < matNames.length; mi++) {
            const def = this.palette[matNames[mi]];
            const bk = this.buckets.get(matNames[mi]);
            const posArr = new Float32Array(bk.pos);
            const normArr = new Float32Array(bk.norm);
            const uvArr = new Float32Array(bk.uv);
            const uvScaleU = def.uvScaleU ?? def.uvScale ?? 1.0;
            const uvScaleV = def.uvScaleV ?? def.uvScale ?? 1.0;
            if (uvScaleU !== 1.0 || uvScaleV !== 1.0) {
                for (let i = 0; i < uvArr.length; i += 2) {
                    uvArr[i] *= uvScaleU;
                    uvArr[i + 1] *= uvScaleV;
                }
            }
            const vertCount = posArr.length / 3;
            const useU32 = vertCount > 65535;
            const idxArr = useU32 ? new Uint32Array(bk.idx) : new Uint16Array(bk.idx);

            // Export in standard Right-Handed glTF 2.0 (-X right, +Y up, +Z forward) so Gate Engine's
            // LH (+X right) glTF importer (and UE5/Blender) load exact un-mirrored geometry & outward winding!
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
            accessors.push({ bufferView: posView, componentType: 5126, count: vertCount, type: 'VEC3', min: [minX, minY, minZ], max: [maxX, maxY, maxZ] });
            const normAcc = accessors.length;
            accessors.push({ bufferView: normView, componentType: 5126, count: vertCount, type: 'VEC3' });
            const uvAcc = accessors.length;
            accessors.push({ bufferView: uvView, componentType: 5126, count: vertCount, type: 'VEC2' });

            const attributes = { POSITION: posAcc, NORMAL: normAcc, TEXCOORD_0: uvAcc };
            if (hasSkin) {
                const jArr = new Uint16Array(bk.joints);
                const wArr = new Float32Array(bk.weights);
                const jView = pushView(jArr, 34962);
                const wView = pushView(wArr, 34962);
                const jAcc = accessors.length;
                accessors.push({ bufferView: jView, componentType: 5123, count: vertCount, type: 'VEC4' });
                const wAcc = accessors.length;
                accessors.push({ bufferView: wView, componentType: 5126, count: vertCount, type: 'VEC4' });
                attributes.JOINTS_0 = jAcc;
                attributes.WEIGHTS_0 = wAcc;
            }

            const idxAcc = accessors.length;
            accessors.push({ bufferView: idxView, componentType: useU32 ? 5125 : 5123, count: idxArr.length, type: 'SCALAR' });
            primitives.push({ attributes, indices: idxAcc, material: mi });
        }

        const nodes = [];
        const sceneNodes = [0];
        let skins;

        if (!hasSkin) {
            nodes.push({ name: this.name, mesh: 0 });
        } else {
            // Node 0 = skinned mesh root; Nodes 1..N = skeleton hierarchy
            nodes.push({ name: `${this.name}_Mesh`, mesh: 0, skin: 0 });
            const jointNodeIndices = [];
            const ibm = new Float32Array(this.bones.length * 16);

            for (let bi = 0; bi < this.bones.length; bi++) {
                const bone = this.bones[bi];
                const nodeIdx = bi + 1;
                jointNodeIndices.push(nodeIdx);

                let lx = bone.worldPos[0], ly = bone.worldPos[1], lz = bone.worldPos[2];
                if (bone.parentIdx >= 0) {
                    const p = this.bones[bone.parentIdx].worldPos;
                    lx -= p[0]; ly -= p[1]; lz -= p[2];
                }
                // Mirror bone X into right-handed glTF 2.0 space to match mirrored vertex positions!
                const rhLx = lx === 0 ? 0 : -lx;
                const gNode = { name: bone.name, translation: [rhLx, ly, lz] };
                if (bone.children.length > 0) {
                    gNode.children = bone.children.map((ci) => ci + 1);
                }
                nodes.push(gNode);
                if (bone.parentIdx < 0) sceneNodes.push(nodeIdx);

                // Column-major inverse bind matrix in right-handed glTF space (translation(+worldPos.x, -y, -z))
                const o = bi * 16;
                ibm[o + 0] = 1; ibm[o + 5] = 1; ibm[o + 10] = 1; ibm[o + 15] = 1;
                ibm[o + 12] = bone.worldPos[0] === 0 ? 0 : bone.worldPos[0];
                ibm[o + 13] = -bone.worldPos[1];
                ibm[o + 14] = -bone.worldPos[2];
            }

            const ibmView = pushView(ibm, undefined);
            const ibmAcc = accessors.length;
            accessors.push({ bufferView: ibmView, componentType: 5126, count: this.bones.length, type: 'MAT4' });
            skins = [{ name: `${this.name}_Skin`, joints: jointNodeIndices, inverseBindMatrices: ibmAcc, skeleton: 1 }];
        }

        const binBuf = Buffer.concat(chunks);
        const usesEmissiveExt = materials.some((m) => m.extensions?.KHR_materials_emissive_strength);
        const gltf = {
            asset: { version: '2.0', generator: 'DinoFrontier-SkinnedGlbBuilder' },
            scene: 0,
            scenes: [{ nodes: sceneNodes }],
            nodes,
            meshes: [{ name: this.name, primitives }],
            materials,
            buffers: [{ byteLength: binBuf.length }],
            bufferViews,
            accessors,
        };
        if (images.length > 0) {
            gltf.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
            gltf.images = images;
            gltf.textures = textures;
        }
        if (skins) gltf.skins = skins;
        if (usesEmissiveExt) gltf.extensionsUsed = ['KHR_materials_emissive_strength'];

        let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
        const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
        if (jsonPad > 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

        const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
        const header = Buffer.alloc(12);
        header.writeUInt32LE(0x46546c67, 0);
        header.writeUInt32LE(2, 4);
        header.writeUInt32LE(totalLen, 8);

        const jsonHdr = Buffer.alloc(8);
        jsonHdr.writeUInt32LE(jsonBuf.length, 0);
        jsonHdr.writeUInt32LE(0x4e4f534a, 4);

        const binHdr = Buffer.alloc(8);
        binHdr.writeUInt32LE(binBuf.length, 0);
        binHdr.writeUInt32LE(0x004e4942, 4);

        return Buffer.concat([header, jsonHdr, jsonBuf, binHdr, binBuf]);
    }
}

/** Validate an array of .glb paths against Gate Engine's parseGlb() AND readGlbAnimation(). */
export async function validateGlbsWithGate(gateEngineDir, cacheDir, filePaths) {
    fs.mkdirSync(cacheDir, { recursive: true });
    const esbuildUrl = pathToFileURL(path.join(gateEngineDir, 'node_modules', 'esbuild', 'lib', 'main.js')).href;
    const { build } = await import(esbuildUrl);
    const bundlePath = path.join(cacheDir, 'validate_skinned_glb.mjs');
    await build({
        stdin: {
            contents: [
                `export { parseGlb } from './src/shared/assets/glb_model_asset';`,
                `export { readGlbAnimation } from './src/shared/assets/glb_animation_data';`,
            ].join('\n'),
            resolveDir: gateEngineDir,
            loader: 'ts',
        },
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'es2022',
        outfile: bundlePath,
    });
    const { parseGlb, readGlbAnimation } = await import(pathToFileURL(bundlePath).href);
    const dec = new TextDecoder('utf-8');
    const decodeUtf8 = (b) => dec.decode(b);

    for (const filePath of filePaths) {
        const bytes = new Uint8Array(fs.readFileSync(filePath));
        const parsed = parseGlb(bytes, decodeUtf8);
        const anim = readGlbAnimation(parsed);
        let badTris = 0;
        for (const part of parsed.parts) {
            const pos = part.positions;
            const norm = part.primitive.normals;
            const idx = part.primitive.indices;
            if (!pos || !norm || !idx) continue;
            for (let t = 0; t < idx.length; t += 3) {
                const i0 = idx[t] * 3, i1 = idx[t + 1] * 3, i2 = idx[t + 2] * 3;
                const ax = pos[i1] - pos[i0], ay = pos[i1 + 1] - pos[i0 + 1], az = pos[i1 + 2] - pos[i0 + 2];
                const bx = pos[i2] - pos[i0], by = pos[i2 + 1] - pos[i0 + 1], bz = pos[i2 + 2] - pos[i0 + 2];
                const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
                if (Math.hypot(nx, ny, nz) < 1e-8) continue;
                const vnx = norm[i0] + norm[i1] + norm[i2];
                const vny = norm[i0 + 1] + norm[i1 + 1] + norm[i2 + 1];
                const vnz = norm[i0 + 2] + norm[i1 + 2] + norm[i2 + 2];
                if (nx * vnx + ny * vny + nz * vnz < 0) badTris++;
            }
        }
        const skinInfo = anim.skins.length > 0 ? `, skin=${anim.skins[0].joints.length} joints` : '';
        console.log(`Validated ${path.basename(filePath)}: ${parsed.parts.length} parts${skinInfo}, invertedTris=${badTris} OK`);
        if (badTris > 0) {
            throw new Error(`${path.basename(filePath)} has ${badTris} triangles whose winding disagrees with vertex normals!`);
        }
    }
}
