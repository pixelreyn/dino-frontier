/**
 * Dino Frontier — Reusable Skinned GLB Character Editor Suite (`tools/glb-character-editor.mjs`)
 *
 * Non-destructive programmatic editor for GPU-skinned humanoid `.glb` rigs (e.g. 65-joint Quaternius/UE5 rigs).
 * Preserves the exact skeleton hierarchy, `inverseBindMatrices`, and every animation clip while allowing:
 *   1. `resegmentAndInflateBody(...)`: splits mannequin body/joint meshes by dominant bone + anatomical bounds
 *      into distinct semantic clothing/skin materials, with per-vertex normal inflation for tailored garment volume.
 *   2. `attachSkinnedGarments(...)`: appends newly sculpted 3D garments & facial features (built via SkinnedGlbBuilder
 *      smooth lofts with guaranteed invertedTris=0) weighted directly onto the target rig's 65-joint skin!
 *   3. `saveSkinnedGlb(...)`: repacks all meshes, materials, skins, and animations into a lean GLB 2.0.
 */
import fs from 'node:fs';
import path from 'node:path';
import { SkinnedGlbBuilder } from './glb-sculpt.mjs';

export function loadSkinnedGlb(filePath) {
    const buf = fs.readFileSync(filePath);
    const jsonLen = buf.readUInt32LE(12);
    const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
    const binHeaderOff = 20 + jsonLen;
    const binLen = buf.readUInt32LE(binHeaderOff);
    const bin = buf.subarray(binHeaderOff + 8, binHeaderOff + 8 + binLen);
    const skin = (gltf.skins || [])[0];
    const jointNames = skin ? skin.joints.map((ni) => gltf.nodes[ni].name) : [];
    const jointMap = new Map();
    jointNames.forEach((nm, idx) => jointMap.set(nm, idx));
    return { gltf, bin, jointNames, jointMap };
}

function readAccessorRaw(doc, accIdx) {
    const acc = doc.gltf.accessors[accIdx];
    const bv = doc.gltf.bufferViews[acc.bufferView];
    const compBytes = acc.componentType === 5126 || acc.componentType === 5125 ? 4 : (acc.componentType === 5123 || acc.componentType === 5122 ? 2 : 1);
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[acc.type];
    const elemSize = compBytes * width;
    const start = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const stride = bv.byteStride || elemSize;
    let bytes;
    if (stride === elemSize) {
        bytes = Buffer.from(doc.bin.subarray(start, start + acc.count * elemSize));
    } else {
        bytes = Buffer.alloc(acc.count * elemSize);
        for (let i = 0; i < acc.count; i++) {
            doc.bin.copy(bytes, i * elemSize, start + i * stride, start + i * stride + elemSize);
        }
    }
    const Ctor =
        acc.componentType === 5126 ? Float32Array
        : acc.componentType === 5125 ? Uint32Array
        : acc.componentType === 5123 ? Uint16Array
        : Uint8Array;
    return { acc, width, bytes, array: new Ctor(bytes.buffer, bytes.byteOffset, bytes.byteLength / compBytes) };
}

function makeGltfMaterial(name, spec) {
    const m = {
        name,
        doubleSided: spec.doubleSided ?? false,
        pbrMetallicRoughness: {
            baseColorFactor: spec.baseColor,
            metallicFactor: spec.metallic ?? 0.0,
            roughnessFactor: spec.roughness ?? 0.72,
        },
    };
    if (spec.emissive) {
        m.emissiveFactor = spec.emissive;
        if (spec.emissiveStrength && spec.emissiveStrength !== 1.0) {
            m.extensions = { KHR_materials_emissive_strength: { emissiveStrength: spec.emissiveStrength } };
        }
    }
    return m;
}

/**
 * Unpacks all existing primitives of mesh[0], merges vertices cleanly, classifies every triangle
 * into semantic material buckets via `classifyTri(info)`, optionally inflates vertices along normals
 * via `inflateVert(info)` (smoothly averaged across shared positions so clothing never splits seams!),
 * and returns a list of editable primitive payloads ready for `saveEditedCharacterGlb`.
 */
export function resegmentAndInflateBody(doc, palette, classifyTri, inflateVert = null, seamCuts = []) {
    const mesh = doc.gltf.meshes[0];
    const jointNames = doc.jointNames;

    // 1. Gather all vertices & triangles across existing primitives into unified arrays
    const allPos = [];
    const allNorm = [];
    const allUv = [];
    const allJoints = [];
    const allWeights = [];
    const allTris = []; // { i0, i1, i2, srcMat }

    let baseVert = 0;
    for (const prim of mesh.primitives) {
        const srcMat = doc.gltf.materials[prim.material]?.name ?? 'M_Main';
        const pos = readAccessorRaw(doc, prim.attributes.POSITION).array;
        const norm = readAccessorRaw(doc, prim.attributes.NORMAL).array;
        const uv = prim.attributes.TEXCOORD_0 !== undefined ? readAccessorRaw(doc, prim.attributes.TEXCOORD_0).array : null;
        const jnt = readAccessorRaw(doc, prim.attributes.JOINTS_0).array;
        const wgt = readAccessorRaw(doc, prim.attributes.WEIGHTS_0).array;
        const idx = readAccessorRaw(doc, prim.indices).array;
        const vCount = pos.length / 3;

        for (let v = 0; v < vCount; v++) {
            allPos.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
            allNorm.push(norm[v * 3], norm[v * 3 + 1], norm[v * 3 + 2]);
            allUv.push(uv ? uv[v * 2] : 0, uv ? uv[v * 2 + 1] : 0);
            allJoints.push(jnt[v * 4], jnt[v * 4 + 1], jnt[v * 4 + 2], jnt[v * 4 + 3]);
            allWeights.push(wgt[v * 4], wgt[v * 4 + 1], wgt[v * 4 + 2], wgt[v * 4 + 3]);
        }
        for (let t = 0; t < idx.length; t += 3) {
            allTris.push({
                i0: baseVert + idx[t],
                i1: baseVert + idx[t + 1],
                i2: baseVert + idx[t + 2],
                srcMat,
            });
        }
        baseVert += vCount;
    }

    function dominantBoneOf(v) {
        let bj = allJoints[v * 4];
        let bw = allWeights[v * 4];
        for (let k = 1; k < 4; k++) {
            if (allWeights[v * 4 + k] > bw) {
                bw = allWeights[v * 4 + k];
                bj = allJoints[v * 4 + k];
            }
        }
        return jointNames[bj] || 'pelvis';
    }

    const domBone = new Array(allPos.length / 3);
    for (let v = 0; v < domBone.length; v++) domBone[v] = dominantBoneOf(v);

    // 1b. Exact Seam-Plane Triangle Splitting (eliminates sawtooth/zig-zag clothing edges cleanly!)
    if (Array.isArray(seamCuts) && seamCuts.length > 0) {
        function lerpSkinnedVert(a, b, t) {
            const u = 1 - t;
            const nv = allPos.length / 3;
            allPos.push(
                allPos[a * 3] * u + allPos[b * 3] * t,
                allPos[a * 3 + 1] * u + allPos[b * 3 + 1] * t,
                allPos[a * 3 + 2] * u + allPos[b * 3 + 2] * t,
            );
            let nx = allNorm[a * 3] * u + allNorm[b * 3] * t;
            let ny = allNorm[a * 3 + 1] * u + allNorm[b * 3 + 1] * t;
            let nz = allNorm[a * 3 + 2] * u + allNorm[b * 3 + 2] * t;
            const nl = Math.hypot(nx, ny, nz) || 1;
            allNorm.push(nx / nl, ny / nl, nz / nl);
            allUv.push(
                allUv[a * 2] * u + allUv[b * 2] * t,
                allUv[a * 2 + 1] * u + allUv[b * 2 + 1] * t,
            );
            // Blend bone weights cleanly & take top 4 normalized to 1.0
            const wMap = new Map();
            for (let k = 0; k < 4; k++) {
                const ja = allJoints[a * 4 + k], wa = allWeights[a * 4 + k] * u;
                if (wa > 1e-6) wMap.set(ja, (wMap.get(ja) || 0) + wa);
                const jb = allJoints[b * 4 + k], wb = allWeights[b * 4 + k] * t;
                if (wb > 1e-6) wMap.set(jb, (wMap.get(jb) || 0) + wb);
            }
            const top = [...wMap.entries()].sort((p, q) => q[1] - p[1]).slice(0, 4);
            let sum = top.reduce((acc, e) => acc + e[1], 0) || 1;
            while (top.length < 4) top.push([top[0] ? top[0][0] : 0, 0]);
            for (let k = 0; k < 4; k++) {
                allJoints.push(top[k][0]);
                allWeights.push(top[k][1] / sum);
            }
            domBone.push(dominantBoneOf(nv));
            return nv;
        }

        const EPS = 1e-5;
        for (const cut of seamCuts) {
            const edgeCache = new Map();
            const nextTris = [];
            const getEdgeVert = (a, b, dA, dB) => {
                const key = a < b ? `${a}:${b}` : `${b}:${a}`;
                let nv = edgeCache.get(key);
                if (nv !== undefined) return nv;
                const t = dA / (dA - dB);
                nv = lerpSkinnedVert(a, b, t);
                edgeCache.set(key, nv);
                return nv;
            };

            for (const tri of allTris) {
                if (cut.filter) {
                    const cx = (allPos[tri.i0 * 3] + allPos[tri.i1 * 3] + allPos[tri.i2 * 3]) / 3;
                    const cy = (allPos[tri.i0 * 3 + 1] + allPos[tri.i1 * 3 + 1] + allPos[tri.i2 * 3 + 1]) / 3;
                    const cz = (allPos[tri.i0 * 3 + 2] + allPos[tri.i1 * 3 + 2] + allPos[tri.i2 * 3 + 2]) / 3;
                    const b0 = domBone[tri.i0], b1 = domBone[tri.i1], b2 = domBone[tri.i2];
                    const bone = b0 === b1 || b0 === b2 ? b0 : b1;
                    if (!cut.filter({ x: cx, y: cy, z: cz, bone })) {
                        nextTris.push(tri);
                        continue;
                    }
                }
                const d0 = cut.sdf({ x: allPos[tri.i0 * 3], y: allPos[tri.i0 * 3 + 1], z: allPos[tri.i0 * 3 + 2], bone: domBone[tri.i0] });
                const d1 = cut.sdf({ x: allPos[tri.i1 * 3], y: allPos[tri.i1 * 3 + 1], z: allPos[tri.i1 * 3 + 2], bone: domBone[tri.i1] });
                const d2 = cut.sdf({ x: allPos[tri.i2 * 3], y: allPos[tri.i2 * 3 + 1], z: allPos[tri.i2 * 3 + 2], bone: domBone[tri.i2] });
                const p0 = d0 > EPS, p1 = d1 > EPS, p2 = d2 > EPS;
                const n0 = d0 < -EPS, n1 = d1 < -EPS, n2 = d2 < -EPS;
                if (!(p0 || p1 || p2) || !(n0 || n1 || n2)) {
                    nextTris.push(tri);
                    continue;
                }
                // Rotate (v0, v1, v2) so lone vertex is `a` and pair on opposite side is `(b, c)` preserving CCW winding!
                let a, b, c, da, db, dc;
                const posCount = (p0 ? 1 : 0) + (p1 ? 1 : 0) + (p2 ? 1 : 0);
                const loneIsPos = posCount === 1;
                const isLone0 = loneIsPos ? p0 : n0;
                const isLone1 = loneIsPos ? p1 : n1;
                if (isLone0) {
                    a = tri.i0; b = tri.i1; c = tri.i2; da = d0; db = d1; dc = d2;
                } else if (isLone1) {
                    a = tri.i1; b = tri.i2; c = tri.i0; da = d1; db = d2; dc = d0;
                } else {
                    a = tri.i2; b = tri.i0; c = tri.i1; da = d2; db = d0; dc = d1;
                }
                const pAB = Math.abs(db) <= EPS ? b : getEdgeVert(a, b, da, db);
                const pAC = Math.abs(dc) <= EPS ? c : getEdgeVert(a, c, da, dc);
                if (pAB === b && pAC === c) {
                    nextTris.push(tri);
                } else if (pAB === b) {
                    nextTris.push({ i0: a, i1: b, i2: pAC, srcMat: tri.srcMat });
                    nextTris.push({ i0: b, i1: c, i2: pAC, srcMat: tri.srcMat });
                } else if (pAC === c) {
                    nextTris.push({ i0: a, i1: pAB, i2: c, srcMat: tri.srcMat });
                    nextTris.push({ i0: pAB, i1: b, i2: c, srcMat: tri.srcMat });
                } else {
                    nextTris.push({ i0: a, i1: pAB, i2: pAC, srcMat: tri.srcMat });
                    nextTris.push({ i0: pAB, i1: b, i2: c, srcMat: tri.srcMat });
                    nextTris.push({ i0: pAB, i1: c, i2: pAC, srcMat: tri.srcMat });
                }
            }
            allTris.length = 0;
            for (const t of nextTris) allTris.push(t);
        }
    }

    const totalVerts = allPos.length / 3;

    // 2. Smoothly inflate clothing vertices along spatially-averaged normals (prevents split-UV cracks!)
    if (inflateVert) {
        const smoothN = new Map();
        const keyOf = (v) => `${Math.round(allPos[v * 3] * 1000)},${Math.round(allPos[v * 3 + 1] * 1000)},${Math.round(allPos[v * 3 + 2] * 1000)}`;
        for (let v = 0; v < totalVerts; v++) {
            const k = keyOf(v);
            let acc = smoothN.get(k);
            if (!acc) { acc = [0, 0, 0]; smoothN.set(k, acc); }
            acc[0] += allNorm[v * 3];
            acc[1] += allNorm[v * 3 + 1];
            acc[2] += allNorm[v * 3 + 2];
        }
        for (const acc of smoothN.values()) {
            const l = Math.hypot(acc[0], acc[1], acc[2]) || 1;
            acc[0] /= l; acc[1] /= l; acc[2] /= l;
        }
        for (let v = 0; v < totalVerts; v++) {
            const x = allPos[v * 3], y = allPos[v * 3 + 1], z = allPos[v * 3 + 2];
            const delta = inflateVert({ x, y, z, bone: domBone[v] });
            if (delta && Math.abs(delta) > 1e-6) {
                const sn = smoothN.get(keyOf(v));
                allPos[v * 3] += sn[0] * delta;
                allPos[v * 3 + 1] += sn[1] * delta;
                allPos[v * 3 + 2] += sn[2] * delta;
            }
        }
        // Recompute smooth area-weighted normals after inflation so clothing lighting & winding are 100% consistent!
        const newN = new Float32Array(totalVerts * 3);
        for (const t of allTris) {
            const ax = allPos[t.i0 * 3], ay = allPos[t.i0 * 3 + 1], az = allPos[t.i0 * 3 + 2];
            const bx = allPos[t.i1 * 3], by = allPos[t.i1 * 3 + 1], bz = allPos[t.i1 * 3 + 2];
            const cx = allPos[t.i2 * 3], cy = allPos[t.i2 * 3 + 1], cz = allPos[t.i2 * 3 + 2];
            const ex1 = bx - ax, ey1 = by - ay, ez1 = bz - az;
            const ex2 = cx - ax, ey2 = cy - ay, ez2 = cz - az;
            const nx = ey1 * ez2 - ez1 * ey2;
            const ny = ez1 * ex2 - ex1 * ez2;
            const nz = ex1 * ey2 - ey1 * ex2;
            newN[t.i0 * 3] += nx; newN[t.i0 * 3 + 1] += ny; newN[t.i0 * 3 + 2] += nz;
            newN[t.i1 * 3] += nx; newN[t.i1 * 3 + 1] += ny; newN[t.i1 * 3 + 2] += nz;
            newN[t.i2 * 3] += nx; newN[t.i2 * 3 + 1] += ny; newN[t.i2 * 3 + 2] += nz;
        }
        for (let v = 0; v < totalVerts; v++) {
            const nx = newN[v * 3], ny = newN[v * 3 + 1], nz = newN[v * 3 + 2];
            const l = Math.hypot(nx, ny, nz);
            if (l > 1e-6) {
                allNorm[v * 3] = nx / l;
                allNorm[v * 3 + 1] = ny / l;
                allNorm[v * 3 + 2] = nz / l;
            }
        }
    }

    // 3. Bucket triangles by semantic material name
    const buckets = new Map();
    for (const tri of allTris) {
        const cx = (allPos[tri.i0 * 3] + allPos[tri.i1 * 3] + allPos[tri.i2 * 3]) / 3;
        const cy = (allPos[tri.i0 * 3 + 1] + allPos[tri.i1 * 3 + 1] + allPos[tri.i2 * 3 + 1]) / 3;
        const cz = (allPos[tri.i0 * 3 + 2] + allPos[tri.i1 * 3 + 2] + allPos[tri.i2 * 3 + 2]) / 3;
        const b0 = domBone[tri.i0], b1 = domBone[tri.i1], b2 = domBone[tri.i2];
        const bone = b0 === b1 || b0 === b2 ? b0 : b1;
        const matName = classifyTri({ x: cx, y: cy, z: cz, bone, srcMat: tri.srcMat });
        if (!matName) continue; // Allow dropping unwanted internal joint geometry if classifier returns null
        let list = buckets.get(matName);
        if (!list) { list = []; buckets.set(matName, list); }
        list.push(tri);
    }

    // 4. Compact each material bucket into a clean indexed primitive payload
    const primitives = [];
    for (const [matName, tris] of buckets.entries()) {
        if (!palette[matName]) throw new Error(`Unknown material "${matName}" in palette`);
        const remap = new Map();
        const p = [], n = [], u = [], j = [], w = [], idx = [];
        function emitVert(oldV) {
            let nv = remap.get(oldV);
            if (nv !== undefined) return nv;
            nv = p.length / 3;
            remap.set(oldV, nv);
            p.push(allPos[oldV * 3], allPos[oldV * 3 + 1], allPos[oldV * 3 + 2]);
            n.push(allNorm[oldV * 3], allNorm[oldV * 3 + 1], allNorm[oldV * 3 + 2]);
            u.push(allUv[oldV * 2], allUv[oldV * 2 + 1]);
            j.push(allJoints[oldV * 4], allJoints[oldV * 4 + 1], allJoints[oldV * 4 + 2], allJoints[oldV * 4 + 3]);
            w.push(allWeights[oldV * 4], allWeights[oldV * 4 + 1], allWeights[oldV * 4 + 2], allWeights[oldV * 4 + 3]);
            return nv;
        }
        for (const t of tris) {
            idx.push(emitVert(t.i0), emitVert(t.i1), emitVert(t.i2));
        }
        // Ensure every triangle's winding agrees with its averaged vertex normal (guarantees invertedTris=0!)
        for (let k = 0; k < idx.length; k += 3) {
            const a = idx[k], b = idx[k + 1], c = idx[k + 2];
            const ex1 = p[b * 3] - p[a * 3], ey1 = p[b * 3 + 1] - p[a * 3 + 1], ez1 = p[b * 3 + 2] - p[a * 3 + 2];
            const ex2 = p[c * 3] - p[a * 3], ey2 = p[c * 3 + 1] - p[a * 3 + 1], ez2 = p[c * 3 + 2] - p[a * 3 + 2];
            const fnx = ey1 * ez2 - ez1 * ey2;
            const fny = ez1 * ex2 - ex1 * ez2;
            const fnz = ex1 * ey2 - ey1 * ex2;
            const vnx = n[a * 3] + n[b * 3] + n[c * 3];
            const vny = n[a * 3 + 1] + n[b * 3 + 1] + n[c * 3 + 1];
            const vnz = n[a * 3 + 2] + n[b * 3 + 2] + n[c * 3 + 2];
            if (fnx * vnx + fny * vny + fnz * vnz < 0) {
                idx[k + 1] = c;
                idx[k + 2] = b;
            }
        }
        primitives.push({
            matName,
            positions: new Float32Array(p),
            normals: new Float32Array(n),
            uvs: new Float32Array(u),
            joints: new Uint8Array(j),
            weights: new Float32Array(w),
            indices: new Uint16Array(idx),
        });
    }
    return primitives;
}

/**
 * Builds sculpted GPU-skinned garments/facial details using `SkinnedGlbBuilder` and converts
 * them into primitive payloads bound directly to `doc.jointMap` (the 65-joint character skin!).
 */
export function buildSkinnedGarments(doc, palette, buildFn) {
    const g = new SkinnedGlbBuilder('Garments', palette);
    // Register every bone from the target rig by name so SkinnedGlbBuilder weights map 1:1!
    for (let i = 0; i < doc.jointNames.length; i++) {
        g.addBone(doc.jointNames[i], i === 0 ? null : doc.jointNames[0], [0, 0, 0]);
    }
    buildFn(g);

    // Extract primitives from the generated GLB buffer so we get exact smooth normals & validated winding!
    const tmpBuf = g.toGlbBuffer();
    const jl = tmpBuf.readUInt32LE(12);
    const tmpGltf = JSON.parse(tmpBuf.subarray(20, 20 + jl).toString('utf8'));
    const binOff = 20 + jl;
    const binLen = tmpBuf.readUInt32LE(binOff);
    const tmpBin = tmpBuf.subarray(binOff + 8, binOff + 8 + binLen);
    const tmpDoc = { gltf: tmpGltf, bin: tmpBin };

    const out = [];
    for (const prim of tmpGltf.meshes[0].primitives) {
        const matName = tmpGltf.materials[prim.material].name;
        const pos = readAccessorRaw(tmpDoc, prim.attributes.POSITION).array;
        const norm = readAccessorRaw(tmpDoc, prim.attributes.NORMAL).array;
        const uv = prim.attributes.TEXCOORD_0 !== undefined
            ? readAccessorRaw(tmpDoc, prim.attributes.TEXCOORD_0).array
            : new Float32Array((pos.length / 3) * 2);
        const jntRaw = readAccessorRaw(tmpDoc, prim.attributes.JOINTS_0).array;
        const wgt = readAccessorRaw(tmpDoc, prim.attributes.WEIGHTS_0).array;
        const idxRaw = readAccessorRaw(tmpDoc, prim.indices).array;
        out.push({
            matName,
            positions: new Float32Array(pos),
            normals: new Float32Array(norm),
            uvs: new Float32Array(uv),
            joints: new Uint8Array(jntRaw),
            weights: new Float32Array(wgt),
            indices: new Uint16Array(idxRaw),
        });
    }
    return out;
}

/**
 * Merges primitives sharing the same material name to minimize draw calls per character!
 */
export function mergePrimitivesByMaterial(primList) {
    const byMat = new Map();
    for (const p of primList) {
        let list = byMat.get(p.matName);
        if (!list) { list = []; byMat.set(p.matName, list); }
        list.push(p);
    }
    const merged = [];
    for (const [matName, list] of byMat.entries()) {
        if (list.length === 1) {
            merged.push(list[0]);
            continue;
        }
        let vTot = 0, iTot = 0;
        for (const p of list) { vTot += p.positions.length / 3; iTot += p.indices.length; }
        const positions = new Float32Array(vTot * 3);
        const normals = new Float32Array(vTot * 3);
        const uvs = new Float32Array(vTot * 2);
        const joints = new Uint8Array(vTot * 4);
        const weights = new Float32Array(vTot * 4);
        const indices = new Uint16Array(iTot);
        let vOff = 0, iOff = 0;
        for (const p of list) {
            const vc = p.positions.length / 3;
            positions.set(p.positions, vOff * 3);
            normals.set(p.normals, vOff * 3);
            uvs.set(p.uvs, vOff * 2);
            joints.set(p.joints, vOff * 4);
            weights.set(p.weights, vOff * 4);
            for (let k = 0; k < p.indices.length; k++) indices[iOff + k] = p.indices[k] + vOff;
            vOff += vc;
            iOff += p.indices.length;
        }
        merged.push({ matName, positions, normals, uvs, joints, weights, indices });
    }
    return merged;
}

/**
 * Saves an edited character GLB preserving the original skeleton, inverseBindMatrices, and ALL animations!
 */
export function saveEditedCharacterGlb(doc, palette, primList, outPath) {
    const mergedPrims = mergePrimitivesByMaterial(primList);
    const outGltf = {
        asset: { version: '2.0', generator: 'DinoFrontier-CharacterEditor' },
        scene: 0,
        scenes: doc.gltf.scenes,
        nodes: JSON.parse(JSON.stringify(doc.gltf.nodes)),
        materials: [],
        meshes: [{ name: doc.gltf.meshes[0].name, primitives: [] }],
        skins: JSON.parse(JSON.stringify(doc.gltf.skins)),
        accessors: [],
        bufferViews: [],
        buffers: [{ byteLength: 0 }],
        animations: [],
    };

    const usesEmissiveExt = mergedPrims.some((p) => palette[p.matName]?.emissiveStrength && palette[p.matName].emissiveStrength !== 1.0);
    if (usesEmissiveExt) {
        outGltf.extensionsUsed = ['KHR_materials_emissive_strength'];
    }

    const binChunks = [];
    let binLength = 0;

    function appendBV(bytes, target) {
        const pad = (4 - (binLength % 4)) % 4;
        if (pad > 0) { binChunks.push(Buffer.alloc(pad)); binLength += pad; }
        const byteOffset = binLength;
        binChunks.push(bytes);
        binLength += bytes.length;
        const bv = { buffer: 0, byteOffset, byteLength: bytes.length };
        if (target !== undefined) bv.target = target;
        outGltf.bufferViews.push(bv);
        return outGltf.bufferViews.length - 1;
    }

    function addTypedAccessor(typedArr, componentType, type, target, computeMinMax = false) {
        const bytes = Buffer.from(typedArr.buffer, typedArr.byteOffset, typedArr.byteLength);
        const bvIdx = appendBV(bytes, target);
        const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
        const count = typedArr.length / width;
        const acc = { bufferView: bvIdx, componentType, count, type };
        if (computeMinMax && width === 3) {
            const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
            for (let i = 0; i < count; i++) {
                for (let k = 0; k < 3; k++) {
                    const v = typedArr[i * 3 + k];
                    if (v < mn[k]) mn[k] = v;
                    if (v > mx[k]) mx[k] = v;
                }
            }
            acc.min = mn;
            acc.max = mx;
        }
        outGltf.accessors.push(acc);
        return outGltf.accessors.length - 1;
    }

    const accCache = new Map();
    function copyOrigAccessor(srcIdx) {
        if (accCache.has(srcIdx)) return accCache.get(srcIdx);
        const { acc, bytes } = readAccessorRaw(doc, srcIdx);
        const bvIdx = appendBV(bytes);
        const cloned = { bufferView: bvIdx, componentType: acc.componentType, count: acc.count, type: acc.type };
        if (acc.min) cloned.min = acc.min.slice();
        if (acc.max) cloned.max = acc.max.slice();
        if (acc.normalized) cloned.normalized = true;
        outGltf.accessors.push(cloned);
        const idx = outGltf.accessors.length - 1;
        accCache.set(srcIdx, idx);
        return idx;
    }

    // 1. Write new materials & edited mesh primitives
    const matIdxMap = new Map();
    for (const p of mergedPrims) {
        let mi = matIdxMap.get(p.matName);
        if (mi === undefined) {
            mi = outGltf.materials.length;
            outGltf.materials.push(makeGltfMaterial(p.matName, palette[p.matName]));
            matIdxMap.set(p.matName, mi);
        }
        outGltf.meshes[0].primitives.push({
            attributes: {
                POSITION: addTypedAccessor(p.positions, 5126, 'VEC3', 34962, true),
                NORMAL: addTypedAccessor(p.normals, 5126, 'VEC3', 34962, false),
                TEXCOORD_0: addTypedAccessor(p.uvs, 5126, 'VEC2', 34962, false),
                JOINTS_0: addTypedAccessor(p.joints, 5121, 'VEC4', 34962, false),
                WEIGHTS_0: addTypedAccessor(p.weights, 5126, 'VEC4', 34962, false),
            },
            indices: addTypedAccessor(p.indices, 5123, 'SCALAR', 34963, false),
            material: mi,
        });
    }

    // 2. Copy skin inverseBindMatrices untouched
    for (const skin of outGltf.skins) {
        if (skin.inverseBindMatrices !== undefined) {
            skin.inverseBindMatrices = copyOrigAccessor(skin.inverseBindMatrices);
        }
    }

    // 3. Copy all animations untouched
    for (const anim of doc.gltf.animations || []) {
        outGltf.animations.push({
            name: anim.name,
            samplers: anim.samplers.map((s) => ({
                input: copyOrigAccessor(s.input),
                interpolation: s.interpolation || 'LINEAR',
                output: copyOrigAccessor(s.output),
            })),
            channels: anim.channels.map((c) => ({
                sampler: c.sampler,
                target: { node: c.target.node, path: c.target.path },
            })),
        });
    }

    const binPad = (4 - (binLength % 4)) % 4;
    if (binPad > 0) { binChunks.push(Buffer.alloc(binPad)); binLength += binPad; }
    const finalBin = Buffer.concat(binChunks, binLength);
    outGltf.buffers[0].byteLength = finalBin.length;

    let jsonBuf = Buffer.from(JSON.stringify(outGltf), 'utf8');
    const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
    if (jsonPad > 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

    const totalLen = 12 + 8 + jsonBuf.length + 8 + finalBin.length;
    const header = Buffer.alloc(12);
    header.writeUInt32LE(0x46546c67, 0);
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(totalLen, 8);
    const jh = Buffer.alloc(8);
    jh.writeUInt32LE(jsonBuf.length, 0);
    jh.writeUInt32LE(0x4e4f534a, 4);
    const bh = Buffer.alloc(8);
    bh.writeUInt32LE(finalBin.length, 0);
    bh.writeUInt32LE(0x004e4942, 4);

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, Buffer.concat([header, jh, jsonBuf, bh, finalBin]));
    const totalTris = mergedPrims.reduce((s, p) => s + p.indices.length / 3, 0);
    console.log(`Saved ${path.basename(outPath)} (${(totalLen / 1024 / 1024).toFixed(2)} MB, ${mergedPrims.length} materials, ${totalTris} tris, ${outGltf.animations.length} clips)`);
}
