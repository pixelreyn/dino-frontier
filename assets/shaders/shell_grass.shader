textures {
    macroAlbedo: texture2d,
    trampleMap: texture2d,
}

uniforms {
    material: {
        grassParams: vec4,
        windParams: vec4,
        rootColor: vec4,
        tipColor: vec4,
        dryTipColor: vec4,
        rimColor: vec4,
        trampleBounds: vec4,
        worldBounds: vec4,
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
    out vTerrainCol: vec3
    out vBladeMeta: vec4
    out vPatchMeta: vec4
    @main
    fn main() {
        let mask: float = clamp(instColor.r, 0.0, 1.0);
        let dryness: float = clamp(instColor.g, 0.0, 1.0);
        let heightMult: float = clamp(instColor.b, 0.45, 1.45);
        let isMidRing: float = step(0.5, instColor.a);
        let patchRand: float = fract(instColor.a * 2.0);

        let tipH: float = clamp(aColor.r, 0.0, 1.0);
        let bladePhase: float = aColor.g;
        let bladeAO: float = aColor.b;

        // Patch world origin (inst3.xyz) & exact camera distance for seamless 2-tier crossfade
        let patchOrigin: vec3 = (gate_object.world * vec4(inst3.xyz, 1.0)).xyz;
        let camDist: float = length(gate_view.cameraPosition - patchOrigin);

        // Generous 100%-overlap crossfade (ZERO gap band!):
        // Near Ring: full 0..32m -> fades out 32..42m. Mid Ring: rises 24..34m -> fades out 74..94m!
        let nearFade: float = 1.0 - smoothstep(material.grassParams.y - 6.0, material.grassParams.y + 4.0, camDist);
        let midRise: float = smoothstep(material.grassParams.y - 14.0, material.grassParams.y - 4.0, camDist);
        let midOut: float = 1.0 - smoothstep(material.grassParams.z, material.grassParams.w, camDist);
        let ringFade: float = mix(nearFade, midRise * midOut, isMidRing);

        // Compute world-space root position of this blade inside the terrain-conformed patch
        let rootLocal: vec4 = vec4(position.x, 0.0, position.z, 1.0);
        let rootInst: vec4 = inst0 * rootLocal.x + inst1 * rootLocal.y + inst2 * rootLocal.z + inst3 * rootLocal.w;
        let rootWorld: vec3 = (gate_object.world * rootInst).xyz;

        // Sample underlying terrain macroAlbedo in vertex stage so blade roots match terrain 1:1 across all biomes!
        let macroUv: vec2 = clamp((rootWorld.xz - material.worldBounds.xy) * material.worldBounds.zw, vec2(0.0005, 0.0005), vec2(0.9995, 0.9995));
        let terrSrgb: vec3 = max(sampleLevel(macroAlbedo, macroUv, 0.0).rgb, vec3(0.0001, 0.0001, 0.0001));
        let terrLin: vec3 = pow(terrSrgb, vec3(2.2, 2.2, 2.2));

        // Sample live interactive trample & building-clearance map in vertex stage!
        let trUv: vec2 = (rootWorld.xz - material.trampleBounds.xy) * material.trampleBounds.z + vec2(0.5, 0.5);
        let trCrush: float = 0.0;
        let trDark: float = 0.0;
        let trBend: vec2 = vec2(0.0, 0.0);
        if (material.trampleBounds.w > 0.5 && trUv.x > 0.01 && trUv.x < 0.99 && trUv.y > 0.01 && trUv.y < 0.99) {
            let trSample: vec4 = sampleLevel(trampleMap, trUv, 0.0);
            trCrush = trSample.b;
            trDark = trSample.r;
            trBend = (vec2(trSample.g, trSample.a) * 2.0 - vec2(1.0, 1.0)) * trCrush * 0.52;
        }

        // Collapse blades cleanly to zero inside hard building clearances or outside ring fade!
        let clearKeep: float = 1.0 - step(0.88, trCrush);
        let edgeH: float = smoothstep(0.06, 0.58, mask);
        let finalScaleY: float = material.grassParams.x * heightMult * edgeH * ringFade * clearKeep * (1.0 - trCrush * 0.68);

        // Scale blade height smoothly in local patch space while keeping XZ 100% world-locked (zero lateral sliding during crossfade!)
        let scaledLocal: vec4 = vec4(position.x, position.y * finalScaleY, position.z, 1.0);
        let instPos: vec4 = inst0 * scaledLocal.x + inst1 * scaledLocal.y + inst2 * scaledLocal.z + inst3 * scaledLocal.w;
        let baseWorld: vec3 = (gate_object.world * instPos).xyz;

        // Soft stylized upward-tilted terrain-conformed normal (needed here so trample push slides parallel to slopes!)
        let inorm: vec3 = inst0.xyz * normal.x + inst1.xyz * normal.y + inst2.xyz * normal.z;
        let wn: vec3 = normalize(gate_object.worldNormalMatrix * normalize(inorm));

        // Sweeping painterly meadow wind waves + subtle individual blade tip flutter!
        let wPhase: float = rootWorld.x * material.windParams.w + rootWorld.z * (material.windParams.w * 0.72);
        let bendWeight: float = tipH * tipH * edgeH * ringFade * clearKeep * (1.0 - trCrush * 0.75);

        let t: float = gate_frame.time * material.windParams.x;
        let gust1: float = sin(t + wPhase);
        let gust2: float = cos(t * 1.48 - rootWorld.x * 0.052 + rootWorld.z * 0.068);
        let windWave: float = gust1 * 0.64 + gust2 * 0.36;
        let micro: float = sin(t * 2.65 + patchRand * 6.283 + bladePhase * 6.283) * material.windParams.y;
        let leanMag: float = ((0.14 + windWave) * material.windParams.z + micro) * bendWeight;
        let trPushX: float = trBend.x * tipH * clearKeep;
        let trPushZ: float = trBend.y * tipH * clearKeep;
        // Project horizontal trample bend onto the slope tangent plane so trampled blades never sink under uphill terrain!
        let trSlopeY: float = clamp(-(trPushX * wn.x + trPushZ * wn.z) / max(wn.y, 0.45), -0.02, 0.32);
        let outWorld: vec3 = baseWorld + vec3(leanMag * 0.84 + trPushX, -abs(leanMag) * 0.20 + trSlopeY, leanMag * 0.54 + trPushZ);

        // Exact previous-frame 3D vertex world position for Gate Engine's TAA Motion Vector (Velocity) buffer!
        let tPrev: float = (gate_frame.time - gate_frame.deltaTime) * material.windParams.x;
        let prevGust1: float = sin(tPrev + wPhase);
        let prevGust2: float = cos(tPrev * 1.48 - rootWorld.x * 0.052 + rootWorld.z * 0.068);
        let prevWindWave: float = prevGust1 * 0.64 + prevGust2 * 0.36;
        let prevMicro: float = sin(tPrev * 2.65 + patchRand * 6.283 + bladePhase * 6.283) * material.windParams.y;
        let prevLeanMag: float = ((0.14 + prevWindWave) * material.windParams.z + prevMicro) * bendWeight;
        gate_prevWorldPos = baseWorld + vec3(prevLeanMag * 0.84 + trPushX, -abs(prevLeanMag) * 0.20 + trSlopeY, prevLeanMag * 0.54 + trPushZ);

        // Cull completely collapsed blades cleanly off-screen so zero degenerate fragments rasterize!
        let culled: float = 1.0 - step(0.02, finalScaleY);
        let clipPos: vec4 = gate_view.projection * gate_view.view * vec4(outWorld, 1.0);

        let broadPatch: float = sin(rootWorld.x * 0.042 + 0.7) * cos(rootWorld.z * 0.038 - 0.5) * 0.5 + 0.5;

        worldPos = outWorld;
        worldNorm = wn;
        vTerrainCol = terrLin;
        vBladeMeta = vec4(tipH, aUV.x, bladeAO, bladePhase);
        vPatchMeta = vec4(dryness, windWave, broadPatch, trDark);
        gl_Position = mix(clipPos, vec4(2.0, 2.0, 2.0, 1.0), culled);
    }
}

fragment {
    in worldPos: vec3
    in worldNorm: vec3
    in vTerrainCol: vec3
    in vBladeMeta: vec4
    in vPatchMeta: vec4
    @main
    fn main() {
        let tipH: float = vBladeMeta.x;
        let bladeU: float = vBladeMeta.y;
        let bladeAO: float = vBladeMeta.z;
        let bladePhase: float = vBladeMeta.w;

        let dryness: float = vPatchMeta.x;
        let windWave: float = vPatchMeta.y;
        let broadPatch: float = vPatchMeta.z;
        let trDark: float = vPatchMeta.w;

        // 1. Root matches exact terrain macroAlbedo beneath the blade (zero seam, seamless fade into ground!)
        let rootCol: vec3 = vTerrainCol * material.rootColor.rgb;

        // 2. Vibrant BotW/Genshin sunlit blade tips modulated by biome dryness, broad patches & sweeping wind ribbons!
        let biomeTip: vec3 = mix(material.tipColor.rgb, material.dryTipColor.rgb, dryness);
        let patchTint: float = 0.86 + 0.28 * (broadPatch * 0.74 + bladePhase * 0.26);
        let gustHighlight: float = smoothstep(0.15, 0.90, windWave * 0.5 + 0.5) * tipH * tipH;
        let windLitTip: vec3 = mix(biomeTip * patchTint, biomeTip * patchTint * vec3(1.18, 1.15, 0.84), gustHighlight * 0.48);

        // 3. Root-to-tip gradient + baked vertical AO + clear pressed-trail darkening + subtle sculptural midrib sheen!
        let midrib: float = 0.92 + 0.14 * (1.0 - abs(bladeU * 2.0 - 1.0));
        let crushedTip: vec3 = mix(windLitTip, rootCol * 1.12, trDark * 0.58);
        let grad: vec3 = mix(rootCol, crushedTip, smoothstep(0.06, 0.92, tipH));
        let ao: float = mix(0.62, 1.08, bladeAO) * (1.0 - trDark * 0.34);
        let albedo: vec3 = clamp(grad * ao * midrib, vec3(0.01, 0.01, 0.01), vec3(0.95, 0.95, 0.95));

        // 4. Warm backlit sun-through-grass Fresnel translucency + single Gate scene lighting!
        let n: vec3 = normalize(worldNorm);
        let viewDir: vec3 = normalize(gate_view.cameraPosition - worldPos);
        let rim: float = pow(1.0 - clamp(dot(n, viewDir), 0.0, 1.0), 2.5) * tipH * tipH * material.rimColor.a;
        let lit: vec3 = gateLighting(albedo, worldPos, n) + material.rimColor.rgb * rim;

        return vec4(lit, 1.0);
    }
}
