textures {
    detailPack: texture2d,
}

uniforms {
    material: {
        barkColor: vec4,
        canopyDeepColor: vec4,
        canopyLitColor: vec4,
        rimAndSss: vec4,
        windParams: vec4,
    },
}

vertex {
    in position: vec3 @location(0)
    in normal: vec3 @location(1)
    in aUV: vec2 @location(2)
    in inst0: vec4 @location(4)
    in inst1: vec4 @location(5)
    in inst2: vec4 @location(6)
    in inst3: vec4 @location(7)
    in instColor: vec4 @location(8)
    out worldPos: vec3
    out localPos: vec3
    out worldNorm: vec3
    out vPartUv: vec2
    out vInstTint: vec3
    out vCamDist: float
    @main
    fn main() {
        let lp: vec4 = vec4(position, 1.0);
        let ip: vec4 = inst0 * lp.x + inst1 * lp.y + inst2 * lp.z + inst3 * lp.w;
        let baseWorld: vec4 = gate_object.world * ip;

        // Instanced tree origin (inst3.xyz) gives each tree its own coherent wind phase
        let treeOrigin: vec3 = (gate_object.world * vec4(inst3.xyz, 1.0)).xyz;
        let isCanopy: float = step(0.25, aUV.x);
        let partWeight: float = clamp(aUV.x, 0.0, 1.0);
        let heightFrac: float = clamp(aUV.y, 0.0, 1.0);

        // Trunk stays firmly rooted at y=0; upper boughs gently lean; outer canopy tips flutter!
        let trunkFlex: float = (1.0 - isCanopy) * heightFrac * heightFrac * 0.16;
        let canopyFlex: float = isCanopy * (0.28 + 0.72 * partWeight) * (0.35 + 0.65 * heightFrac);
        let swayWeight: float = trunkFlex + canopyFlex;

        let wPhase: float = treeOrigin.x * material.windParams.w + treeOrigin.z * (material.windParams.w * 0.78);
        let leafPhase: float = position.x * 1.45 + position.z * 1.15 + position.y * 0.85;

        let t: float = gate_frame.time * material.windParams.x;
        let gust: float = sin(t + wPhase) * 0.68 + cos(t * 1.42 - wPhase * 0.85) * 0.32;
        let flutter: float = sin(t * 2.85 + wPhase + leafPhase) * isCanopy * material.windParams.z * partWeight;
        let swayMag: float = gust * material.windParams.y * swayWeight;
        let disp: vec3 = vec3(swayMag + flutter * 0.85, -abs(swayMag) * 0.14 + flutter * 0.45, swayMag * 0.58 + flutter * 0.65);
        let outWorld: vec3 = baseWorld.xyz + disp;

        // Companion previous-frame world position for Gate Engine TAA Motion Vector (Velocity) buffer!
        let tPrev: float = (gate_frame.time - gate_frame.deltaTime) * material.windParams.x;
        let prevGust: float = sin(tPrev + wPhase) * 0.68 + cos(tPrev * 1.42 - wPhase * 0.85) * 0.32;
        let prevFlutter: float = sin(tPrev * 2.85 + wPhase + leafPhase) * isCanopy * material.windParams.z * partWeight;
        let prevSwayMag: float = prevGust * material.windParams.y * swayWeight;
        let prevDisp: vec3 = vec3(prevSwayMag + prevFlutter * 0.85, -abs(prevSwayMag) * 0.14 + prevFlutter * 0.45, prevSwayMag * 0.58 + prevFlutter * 0.65);
        gate_prevWorldPos = baseWorld.xyz + prevDisp;

        let inorm: vec3 = inst0.xyz * normal.x + inst1.xyz * normal.y + inst2.xyz * normal.z;
        let wn: vec3 = normalize(gate_object.worldNormalMatrix * normalize(inorm));

        worldPos = outWorld;
        localPos = position;
        worldNorm = wn;
        vPartUv = aUV;
        vInstTint = instColor.rgb;
        vCamDist = length(gate_view.cameraPosition - outWorld);
        gl_Position = gate_view.projection * gate_view.view * vec4(outWorld, 1.0);
    }
}

fragment {
    in worldPos: vec3
    in localPos: vec3
    in worldNorm: vec3
    in vPartUv: vec2
    in vInstTint: vec3
    in vCamDist: float
    @main
    fn main() {
        let nBase: vec3 = normalize(worldNorm);
        let viewDir: vec3 = normalize(gate_view.cameraPosition - worldPos);
        let bumpFade: float = 1.0 - smoothstep(42.0, 135.0, vCamDist);
        let eps: float = 0.0065;
        let isCanopy: float = step(0.25, vPartUv.x);

        // Compute both bark & canopy UVs and sample detailPack in 100% uniform control flow (3 taps total!)
        let bScale: float = material.barkColor.w;
        let sideCoord: float = mix(localPos.x, localPos.z, smoothstep(0.35, 0.65, abs(nBase.x)));
        let barkUv: vec2 = vec2(sideCoord * bScale * 1.15 + localPos.y * 0.05, localPos.y * bScale * 0.42);

        let lScale: float = material.canopyDeepColor.w;
        let topBlend: float = smoothstep(0.42, 0.72, abs(nBase.y));
        let uvTop: vec2 = localPos.xz * lScale;
        let uvSide: vec2 = vec2((localPos.x + localPos.z) * 0.72, localPos.y) * lScale;
        let leafUv: vec2 = mix(uvSide, uvTop, topBlend);

        let detailUv: vec2 = mix(barkUv, leafUv, isCanopy);
        let dC: vec3 = sample(detailPack, detailUv).rgb;
        let dU: vec3 = sample(detailPack, detailUv + vec2(eps, 0.0)).rgb;
        let dV: vec3 = sample(detailPack, detailUv + vec2(0.0, eps)).rgb;

        // Select G (furrowed vertical bark) vs R (painterly overlapping leaf puffs)
        let hC: float = mix(dC.g, dC.r, isCanopy);
        let hU: float = mix(dU.g, dU.r, isCanopy);
        let hV: float = mix(dV.g, dV.r, isCanopy);

        // Normal perturbation: crisp vertical furrows on bark; fluffy upward-lifted leaf relief on canopy!
        let softNorm: vec3 = normalize(mix(nBase, normalize(nBase + vec3(0.0, 0.48, 0.0)), 0.34 * isCanopy));
        let bumpScale: float = material.canopyLitColor.w * mix(1.35, 1.15, isCanopy) * bumpFade;
        let tang: vec3 = normalize(vec3(-nBase.z, 0.0, nBase.x + 0.0001));
        let biTang: vec3 = normalize(cross(softNorm, tang));
        let perturbedNorm: vec3 = normalize(softNorm - tang * ((hU - hC) * bumpScale) - biTang * ((hV - hC) * bumpScale * mix(0.65, 1.0, isCanopy)));

        // Bark shading: deep furrow crevices + mossy damp roots + under-canopy trunk AO
        let ridgeTone: float = mix(0.62, 1.16, hC);
        let underCanopyAO: float = mix(1.0, 0.72, smoothstep(0.68, 1.0, vPartUv.y));
        let mossBlend: float = (1.0 - smoothstep(0.0, 0.22, vPartUv.y)) * smoothstep(0.42, 0.78, hC) * 0.42;
        let baseBark: vec3 = mix(material.barkColor.rgb * ridgeTone, material.canopyDeepColor.rgb * 0.78, mossBlend);
        let barkAlbedo: vec3 = baseBark * underCanopyAO * mix(vec3(1.0, 1.0, 1.0), vInstTint, 0.35);

        // Canopy shading: shaded inner pockets -> sunlit crown puffs + leaf-cluster AO
        let outerSun: float = clamp((vPartUv.x - 0.50) * 1.35 + vPartUv.y * 0.55, 0.0, 1.0);
        let puffFactor: float = smoothstep(0.24, 0.88, hC);
        let crownMix: float = clamp(outerSun * 0.58 + puffFactor * 0.52 - 0.08, 0.0, 1.0);
        let canopyCol: vec3 = mix(material.canopyDeepColor.rgb, material.canopyLitColor.rgb, crownMix);
        let leafAO: float = mix(0.68, 1.10, puffFactor) * mix(0.76, 1.04, smoothstep(0.0, 0.82, vPartUv.y));
        let canopyAlbedo: vec3 = canopyCol * leafAO * vInstTint;

        let albedo: vec3 = clamp(mix(barkAlbedo, canopyAlbedo, isCanopy), vec3(0.01, 0.01, 0.01), vec3(0.95, 0.95, 0.95));

        // Warm backlit sun-through-leaves subsurface rim glow on canopy edges
        let fresnel: float = pow(1.0 - clamp(dot(perturbedNorm, viewDir), 0.0, 1.0), 2.4);
        let sssGlow: vec3 = material.rimAndSss.rgb * (fresnel * puffFactor * (0.45 + 0.55 * vPartUv.y) * material.rimAndSss.w * isCanopy);

        let lit: vec3 = gateLighting(albedo, worldPos, perturbedNorm) + sssGlow;
        return vec4(lit, 1.0);
    }
}
