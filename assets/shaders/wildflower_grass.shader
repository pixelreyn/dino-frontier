textures {
    trampleMap: texture2d,
}

uniforms {
    material: {
        flowerParams: vec4,
        windParams: vec4,
        stemColor: vec4,
        petalColorA: vec4,
        petalColorB: vec4,
        petalColorC: vec4,
        petalColorD: vec4,
        trampleBounds: vec4,
    },
}

vertex {
    in position: vec3 @location(0)
    in normal: vec3 @location(1)
    in aUV: vec2 @location(2)
    in aColor: vec4 @location(3)
    in inst0: vec4 @location(4)
    in inst1: vec4 @location(5)
    in inst2: vec4 @location(6)
    in inst3: vec4 @location(7)
    in instColor: vec4 @location(8)
    out worldPos: vec3
    out worldNorm: vec3
    out vFlowerMeta: vec4
    out vTintMeta: vec4
    @main
    fn main() {
        let density: float = clamp(instColor.r, 0.0, 1.0);
        let paletteIdx: float = clamp(instColor.g, 0.0, 1.0);
        let heightMult: float = clamp(instColor.b, 0.5, 1.55);
        let patchRand: float = clamp(instColor.a, 0.0, 1.0);

        let tipH: float = clamp(aColor.r, 0.0, 1.0);
        let stemPhase: float = aColor.g;
        let radialPetal: float = aColor.b;
        let isPetal: float = step(0.5, aColor.a);

        // Smooth distance fade so wildflowers bloom richly across clearings and dissolve softly far away
        let patchOrigin: vec3 = (gate_object.world * vec4(inst3.xyz, 1.0)).xyz;
        let camDist: float = length(gate_view.cameraPosition - patchOrigin);
        let distFade: float = 1.0 - smoothstep(material.flowerParams.y, material.flowerParams.z, camDist);

        // Root world position for wind phase & live trample sampling
        let rootLocal: vec4 = vec4(position.x, 0.0, position.z, 1.0);
        let rootInst: vec4 = inst0 * rootLocal.x + inst1 * rootLocal.y + inst2 * rootLocal.z + inst3 * rootLocal.w;
        let rootWorld: vec3 = (gate_object.world * rootInst).xyz;

        let trUv: vec2 = (rootWorld.xz - material.trampleBounds.xy) * material.trampleBounds.z + vec2(0.5, 0.5);
        let trCrush: float = 0.0;
        let trBend: vec2 = vec2(0.0, 0.0);
        if (material.trampleBounds.w > 0.5 && trUv.x > 0.01 && trUv.x < 0.99 && trUv.y > 0.01 && trUv.y < 0.99) {
            let trSample: vec4 = sampleLevel(trampleMap, trUv, 0.0);
            trCrush = trSample.b;
            trBend = (vec2(trSample.g, trSample.a) * 2.0 - vec2(1.0, 1.0)) * trCrush * 0.52;
        }

        let clearKeep: float = 1.0 - step(0.88, trCrush);
        let finalScaleY: float = material.flowerParams.x * heightMult * density * distFade * clearKeep * (1.0 - trCrush * 0.65);

        let scaledLocal: vec4 = vec4(position.x, position.y * finalScaleY, position.z, 1.0);
        let instPos: vec4 = inst0 * scaledLocal.x + inst1 * scaledLocal.y + inst2 * scaledLocal.z + inst3 * scaledLocal.w;
        let baseWorld: vec3 = (gate_object.world * instPos).xyz;

        let inorm: vec3 = inst0.xyz * normal.x + inst1.xyz * normal.y + inst2.xyz * normal.z;
        let wn: vec3 = normalize(gate_object.worldNormalMatrix * normalize(inorm));

        // Synchronized meadow breeze with extra gentle blossom-head bobbing
        let wPhase: float = rootWorld.x * material.windParams.w + rootWorld.z * (material.windParams.w * 0.72);
        let bendWeight: float = tipH * tipH * distFade * clearKeep * (1.0 - trCrush * 0.75);

        let t: float = gate_frame.time * material.windParams.x;
        let windWave: float = sin(t + wPhase) * 0.64 + cos(t * 1.48 - rootWorld.x * 0.052 + rootWorld.z * 0.068) * 0.36;
        let micro: float = sin(t * 3.1 + patchRand * 6.283 + stemPhase * 6.283) * material.windParams.y;
        let leanMag: float = ((0.14 + windWave) * material.windParams.z + micro) * bendWeight;
        let trPushX: float = trBend.x * tipH * clearKeep;
        let trPushZ: float = trBend.y * tipH * clearKeep;
        let trSlopeY: float = clamp(-(trPushX * wn.x + trPushZ * wn.z) / max(wn.y, 0.45), -0.02, 0.30);
        let outWorld: vec3 = baseWorld + vec3(leanMag * 0.84 + trPushX, -abs(leanMag) * 0.22 + trSlopeY, leanMag * 0.54 + trPushZ);

        // Exact previous-frame world position for Gate Engine TAA velocity buffer
        let tPrev: float = (gate_frame.time - gate_frame.deltaTime) * material.windParams.x;
        let prevWave: float = sin(tPrev + wPhase) * 0.64 + cos(tPrev * 1.48 - rootWorld.x * 0.052 + rootWorld.z * 0.068) * 0.36;
        let prevMicro: float = sin(tPrev * 3.1 + patchRand * 6.283 + stemPhase * 6.283) * material.windParams.y;
        let prevLeanMag: float = ((0.14 + prevWave) * material.windParams.z + prevMicro) * bendWeight;
        gate_prevWorldPos = baseWorld + vec3(prevLeanMag * 0.84 + trPushX, -abs(prevLeanMag) * 0.22 + trSlopeY, prevLeanMag * 0.54 + trPushZ);

        let culled: float = 1.0 - step(0.02, finalScaleY);
        let clipPos: vec4 = gate_view.projection * gate_view.view * vec4(outWorld, 1.0);

        worldPos = outWorld;
        worldNorm = wn;
        vFlowerMeta = vec4(tipH, radialPetal, isPetal, stemPhase);
        vTintMeta = vec4(paletteIdx, windWave, trCrush, patchRand);
        gl_Position = mix(clipPos, vec4(2.0, 2.0, 2.0, 1.0), culled);
    }
}

fragment {
    in worldPos: vec3
    in worldNorm: vec3
    in vFlowerMeta: vec4
    in vTintMeta: vec4
    @main
    fn main() {
        let tipH: float = vFlowerMeta.x;
        let radialPetal: float = vFlowerMeta.y;
        let isPetal: float = vFlowerMeta.z;
        let stemPhase: float = vFlowerMeta.w;

        let pal: float = clamp(vTintMeta.x + (stemPhase - 0.5) * 0.22, 0.0, 1.0);
        let windWave: float = vTintMeta.y;
        let trCrush: float = vTintMeta.z;

        // 4-color curated sunlit wildflower palette (Buttercup Gold -> Cream Daisy -> Sky Lupine -> Coral Paintbrush)
        let cAB: vec3 = mix(material.petalColorA.rgb, material.petalColorB.rgb, smoothstep(0.08, 0.36, pal));
        let cABC: vec3 = mix(cAB, material.petalColorC.rgb, smoothstep(0.42, 0.68, pal));
        let petalBase: vec3 = mix(cABC, material.petalColorD.rgb, smoothstep(0.74, 0.96, pal));

        // Warm golden pollen heart in the center of each blossom transitioning to luminous petals!
        let pollenCenter: vec3 = vec3(0.96, 0.68, 0.08);
        let flowerCol: vec3 = mix(pollenCenter, petalBase, smoothstep(0.18, 0.72, radialPetal));

        // Fresh emerald wildflower stem darkening toward root
        let stemCol: vec3 = material.stemColor.rgb * mix(0.55, 1.12, tipH);
        let gustGlow: float = smoothstep(0.15, 0.92, windWave * 0.5 + 0.5) * 0.14;
        let albedo: vec3 = mix(stemCol, flowerCol * (1.0 + gustGlow), isPetal) * (1.0 - trCrush * 0.25);

        let n: vec3 = normalize(worldNorm);
        let viewDir: vec3 = normalize(gate_view.cameraPosition - worldPos);
        let petalTranslucency: float = pow(1.0 - clamp(dot(n, viewDir), 0.0, 1.0), 2.0) * isPetal * material.flowerParams.w;
        let lit: vec3 = gateLighting(albedo, worldPos, n) + flowerCol * petalTranslucency;
        return vec4(lit, 1.0);
    }
}
