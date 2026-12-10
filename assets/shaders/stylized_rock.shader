textures {
    detailPack: texture2d,
}

uniforms {
    material: {
        rockBaseColor: vec4,
        strataColor: vec4,
        capColor: vec4,
        rockParams: vec4,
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
    out vInstTint: vec3
    out vCamDist: float
    @main
    fn main() {
        let lp: vec4 = vec4(position, 1.0);
        let ip: vec4 = inst0 * lp.x + inst1 * lp.y + inst2 * lp.z + inst3 * lp.w;
        let wp: vec4 = gate_object.world * ip;
        let inorm: vec3 = inst0.xyz * normal.x + inst1.xyz * normal.y + inst2.xyz * normal.z;
        let wn: vec3 = normalize(gate_object.worldNormalMatrix * normalize(inorm));

        worldPos = wp.xyz;
        localPos = position;
        worldNorm = wn;
        vInstTint = instColor.rgb;
        vCamDist = length(gate_view.cameraPosition - wp.xyz);
        gl_Position = gate_view.projection * gate_view.view * wp;
    }
}

fragment {
    in worldPos: vec3
    in localPos: vec3
    in worldNorm: vec3
    in vInstTint: vec3
    in vCamDist: float
    @main
    fn main() {
        let nBase: vec3 = normalize(worldNorm);
        let bumpFade: float = 1.0 - smoothstep(48.0, 150.0, vCamDist);
        let eps: float = 0.006;

        let scaleH: float = material.rockBaseColor.w;
        let scaleV: float = material.strataColor.w;
        let topW: float = smoothstep(0.55, 0.80, abs(nBase.y));
        let sideCoord: float = mix(localPos.x, localPos.z, smoothstep(0.35, 0.65, abs(nBase.x)));
        let rockUv: vec2 = mix(vec2(sideCoord * scaleH, localPos.y * scaleV), localPos.xz * scaleH, topW);

        let dC: vec3 = sample(detailPack, rockUv).rgb;
        let dU: vec3 = sample(detailPack, rockUv + vec2(eps, 0.0)).rgb;
        let dV: vec3 = sample(detailPack, rockUv + vec2(0.0, eps)).rgb;

        // Blend sandstone sedimentary strata (B) vs volcanic columnar basalt vertical cleavage (G)!
        let basaltW: float = material.rockParams.z;
        let hC: float = mix(dC.b, dC.g, basaltW);
        let hU: float = mix(dU.b, dU.g, basaltW);
        let hV: float = mix(dV.b, dV.g, basaltW);

        let bumpAmp: float = material.rockParams.x * bumpFade;
        let tang: vec3 = normalize(vec3(-nBase.z, 0.0, nBase.x + 0.0001));
        let biTang: vec3 = normalize(cross(nBase, tang));
        let rockNorm: vec3 = normalize(nBase - tang * ((hU - hC) * bumpAmp) - biTang * ((hV - hC) * bumpAmp));

        // Layered sedimentary horizontal bands + deep fracture crevice darkening + dusty/mossy flat top cap!
        let bandWave: float = sin(localPos.y * 3.6 + hC * 2.6 + worldPos.x * 0.08) * 0.5 + 0.5;
        let bandMix: float = bandWave * material.rockParams.y * (1.0 - topW * 0.75);
        let rockCol: vec3 = mix(material.rockBaseColor.rgb, material.strataColor.rgb, bandMix);

        // Crevice darkening + weathered edge highlight
        let creviceAO: float = mix(1.0 - material.rockParams.w, 1.14, smoothstep(0.14, 0.86, hC));
        let capMask: float = smoothstep(material.capColor.w, material.capColor.w + 0.24, nBase.y) * smoothstep(0.28, 0.72, hC);
        let weathered: vec3 = mix(rockCol * creviceAO, material.capColor.rgb * mix(0.86, 1.08, hC), capMask * 0.72);
        let albedo: vec3 = clamp(weathered * vInstTint, vec3(0.01, 0.01, 0.01), vec3(0.95, 0.95, 0.95));

        let lit: vec3 = gateLighting(albedo, worldPos, rockNorm);
        return vec4(lit, 1.0);
    }
}
