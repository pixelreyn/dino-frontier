textures {
    macroAlbedo: texture2d,
    surfaceSplat: texture2d,
    detailHeight: texture2d,
}

uniforms {
    material: {
        worldBounds: vec4,
        detailScales: vec4,
        pomParams: vec4,
        surfaceParams: vec4,
    },
}

vertex {
    in position: vec3 @location(0)
    in normal: vec3 @location(1)
    in aUV: vec2 @location(2)
    out worldPos: vec3
    out worldNorm: vec3
    out vCamDist: float
    @main
    fn main() {
        let wp: vec4 = gate_object.world * vec4(position, 1.0);
        let wn: vec3 = normalize(gate_object.worldNormalMatrix * normal);
        worldPos = wp.xyz;
        worldNorm = wn;
        vCamDist = length(gate_view.cameraPosition - wp.xyz);
        gl_Position = gate_view.projection * gate_view.view * wp;
    }
}

fragment {
    in worldPos: vec3
    in worldNorm: vec3
    in vCamDist: float
    @main
    fn main() {
        let nBase: vec3 = normalize(worldNorm);
        let macroUv: vec2 = clamp((worldPos.xz - material.worldBounds.xy) * material.worldBounds.zw, vec2(0.0005, 0.0005), vec2(0.9995, 0.9995));
        // Custom material PNG textures are sampled as unorm (sRGB encoded); decode to linear for PBR gateLighting!
        let baseColSrgb: vec3 = max(sample(macroAlbedo, macroUv).rgb, vec3(0.0001, 0.0001, 0.0001));
        let baseCol: vec3 = pow(baseColSrgb, vec3(2.2, 2.2, 2.2));
        let splat: vec3 = sample(surfaceSplat, macroUv).rgb;

        let roadW: float = splat.r;
        let cliffW: float = clamp(max(splat.g, smoothstep(0.32, 0.68, 1.0 - nBase.y)), 0.0, 1.0);
        let rutAndWet: float = splat.b;
        let grassW: float = clamp(1.0 - max(roadW, cliffW), 0.0, 1.0);

        // View vector & distance fades (POM active close-up 0..32m; micro-bump fades smoothly past 65..140m)
        let viewDir: vec3 = normalize(gate_view.cameraPosition - worldPos);
        let pomFade: float = 1.0 - smoothstep(material.pomParams.y, material.pomParams.z, vCamDist);
        let bumpFade: float = 1.0 - smoothstep(55.0, 145.0, vCamDist);

        // Base world-space tiling UV for dirt roads & meadow earth
        let dirtUv0: vec2 = worldPos.xz * material.detailScales.x;
        let soilUv0: vec2 = worldPos.xz * material.detailScales.w;

        // 4-Tap Parallax Occlusion Mapping on close-up roads & ground (uses sampleLevel for uniform WGSL/Vulkan flow!)
        let pomWeight: float = (roadW + grassW * 0.30) * (1.0 - cliffW * 0.85) * pomFade;
        let dirtUv: vec2 = dirtUv0;
        let pomAO: float = 1.0;
        if (pomWeight > 0.02) {
            let safeVy: float = max(abs(viewDir.y), 0.34);
            let pDir: vec2 = -(viewDir.xz / safeVy) * (material.pomParams.x * pomWeight);
            let stepUv: vec2 = pDir * 0.25;
            let curUv: vec2 = dirtUv0;
            let curLayer: float = 1.0;
            let prevH: float = 1.0;
            let curH: float = sampleLevel(detailHeight, curUv, 0.0).r;

            // Step 1
            if (curH < curLayer) {
                prevH = curH;
                curLayer = 0.75;
                curUv = curUv + stepUv;
                curH = sampleLevel(detailHeight, curUv, 0.0).r;
            }
            // Step 2
            if (curH < curLayer) {
                prevH = curH;
                curLayer = 0.50;
                curUv = curUv + stepUv;
                curH = sampleLevel(detailHeight, curUv, 0.0).r;
            }
            // Step 3
            if (curH < curLayer) {
                prevH = curH;
                curLayer = 0.25;
                curUv = curUv + stepUv;
                curH = sampleLevel(detailHeight, curUv, 0.0).r;
            }
            // Step 4 + linear parallax refinement
            if (curH < curLayer) {
                prevH = curH;
                curLayer = 0.0;
                curUv = curUv + stepUv;
                curH = sampleLevel(detailHeight, curUv, 0.0).r;
            }
            let afterD: float = curH - curLayer;
            let beforeD: float = prevH - (curLayer + 0.25);
            let frac: float = clamp(afterD / max(afterD - beforeD, 0.001), 0.0, 1.0);
            dirtUv = curUv - stepUv * frac;
            pomAO = mix(1.0, clamp(0.76 + curH * 0.36, 0.72, 1.06), pomWeight);
        }

        // Dual-octave anti-tiling dirt road & meadow soil height lookups + finite-difference normal perturbation!
        let eps: float = 0.0045;
        let dC: vec3 = sample(detailHeight, dirtUv).rgb;
        let dX: vec3 = sample(detailHeight, dirtUv + vec2(eps, 0.0)).rgb;
        let dZ: vec3 = sample(detailHeight, dirtUv + vec2(0.0, eps)).rgb;

        // Secondary rotated broad dirt grain breaks up any visible repeating texture pattern on long straight roads!
        let dirtUv2: vec2 = vec2(dirtUv.x * 0.62 - dirtUv.y * 0.39, dirtUv.x * 0.39 + dirtUv.y * 0.62) * 0.43 + vec2(0.37, 0.19);
        let dBroad: float = sample(detailHeight, dirtUv2).r;
        let dBroadX: float = sample(detailHeight, dirtUv2 + vec2(eps * 1.4, 0.0)).r;
        let dBroadZ: float = sample(detailHeight, dirtUv2 + vec2(0.0, eps * 1.4)).r;

        let sC: float = sample(detailHeight, soilUv0).b;
        let sX: float = sample(detailHeight, soilUv0 + vec2(eps, 0.0)).b;
        let sZ: float = sample(detailHeight, soilUv0 + vec2(0.0, eps)).b;

        // Ground height gradients (packed dirt pebbles + broad washboard grain + meadow soil loam)
        let dirtGx: float = (dX.r - dC.r) * 0.75 + (dBroadX - dBroad) * 0.45;
        let dirtGz: float = (dZ.r - dC.r) * 0.75 + (dBroadZ - dBroad) * 0.45;
        let soilGx: float = (sX - sC);
        let soilGz: float = (sZ - sC);

        let groundScale: float = material.pomParams.w * bumpFade * (1.0 - cliffW * 0.75);
        let gx: float = (dirtGx * roadW * 2.15 + soilGx * grassW * 1.15) * groundScale;
        let gz: float = (dirtGz * roadW * 2.15 + soilGz * grassW * 1.15) * groundScale;

        // Triplanar sedimentary rock strata + crevice normal perturbation on steep cliffs & red-rock mesas!
        let rockUv: vec2 = vec2((worldPos.x + worldPos.z) * material.detailScales.y, worldPos.y * material.detailScales.z);
        let rC: float = sample(detailHeight, rockUv).g;
        let rU: float = sample(detailHeight, rockUv + vec2(eps * 1.2, 0.0)).g;
        let rV: float = sample(detailHeight, rockUv + vec2(0.0, eps * 1.2)).g;
        let cliffScale: float = cliffW * material.pomParams.w * 2.4 * bumpFade;
        let rockTang: vec3 = normalize(vec3(-nBase.z, 0.0, nBase.x + 0.0001));
        let cliffPerturb: vec3 = rockTang * ((rU - rC) * cliffScale) + vec3(0.0, (rV - rC) * cliffScale * 1.35, 0.0);

        // Combine base terrain normal + ground POM/pebble bump + triplanar cliff strata bump
        let perturbedNorm: vec3 = normalize(nBase - vec3(gx, 0.0, gz) - cliffPerturb);

        // Micro-albedo breakup: sun-bleached pebbles, dark fissures, packed tire-rut contrast, cliff ledges & soil mottle!
        let pebbleHighlight: float = smoothstep(0.62, 0.92, dC.r);
        let fissureDark: float = 1.0 - smoothstep(0.10, 0.34, dC.r);
        let roadTone: float = (1.0 + (dBroad - 0.5) * material.surfaceParams.x + pebbleHighlight * material.surfaceParams.w - fissureDark * 0.22) * pomAO;
        // Subtle compacted wheel-rut darkening on roads + damp darker bank near water
        let rutFactor: float = 1.0 - rutAndWet * (0.12 * roadW + 0.16 * (1.0 - roadW));

        let cliffTone: float = 1.0 + (rC - 0.48) * material.surfaceParams.y;
        let soilTone: float = 1.0 + (sC - 0.5) * material.surfaceParams.z + (dBroad - 0.5) * 0.08;

        let microMul: float = mix(mix(soilTone, roadTone, roadW), cliffTone, cliffW) * rutFactor;
        // Subtle warm sandstone tint on raised embedded road pebbles (linear space)
        let pebbleWarm: vec3 = vec3(0.022, 0.017, 0.011) * (pebbleHighlight * roadW * bumpFade);
        let albedo: vec3 = clamp(baseCol * microMul + pebbleWarm, vec3(0.01, 0.01, 0.01), vec3(0.96, 0.96, 0.96));

        let lit: vec3 = gateLighting(albedo, worldPos, perturbedNorm);
        return vec4(lit, 1.0);
    }
}
