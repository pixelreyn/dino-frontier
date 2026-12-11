uniforms {
    material: {
        beamColor: vec4,
        beamParams: vec4,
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
    out vUv: vec2
    out vMeta: vec4
    @main
    fn main() {
        let localPos: vec4 = vec4(position, 1.0);
        let instPos: vec4 = inst0 * localPos.x + inst1 * localPos.y + inst2 * localPos.z + inst3 * localPos.w;
        let wp: vec3 = (gate_object.world * instPos).xyz;
        let inorm: vec3 = inst0.xyz * normal.x + inst1.xyz * normal.y + inst2.xyz * normal.z;
        let wn: vec3 = normalize(gate_object.worldNormalMatrix * normalize(inorm));

        worldPos = wp;
        worldNorm = wn;
        vUv = aUV;
        vMeta = instColor;
        gl_Position = gate_view.projection * gate_view.view * vec4(wp, 1.0);
    }
}

fragment {
    in worldPos: vec3
    in worldNorm: vec3
    in vUv: vec2
    in vMeta: vec4
    @main
    fn main() {
        let n: vec3 = normalize(worldNorm);
        let viewDir: vec3 = normalize(gate_view.cameraPosition - worldPos);
        let camDist: float = length(gate_view.cameraPosition - worldPos);

        // Soft volumetric edge fade (strongest through beam center, invisible at grazing silhouette edge!)
        let edgeSoft: float = pow(abs(dot(n, viewDir)), 1.75);
        // Smooth vertical fade at both canopy entry (vUv.y = 1) and meadow floor (vUv.y = 0)
        let vertFade: float = smoothstep(0.0, 0.24, vUv.y) * (1.0 - smoothstep(0.68, 1.0, vUv.y));
        // Fade gently when player walks straight into the shaft or from far away
        let distFade: float = smoothstep(4.0, 14.0, camDist) * (1.0 - smoothstep(material.beamParams.y, material.beamParams.z, camDist));
        // Subtle drifting dappled canopy-leaf shimmer along the shaft
        let t: float = gate_frame.time * material.beamParams.x;
        let dapple: float = 0.72 + 0.28 * sin(vUv.x * 12.566 + t + vMeta.g * 6.283) * cos(vUv.y * 6.283 - t * 0.45);

        let softDepth: float = gate_softDepthFade(2.4);
        let strength: float = edgeSoft * vertFade * distFade * dapple * softDepth * material.beamColor.a * vMeta.r;
        let col: vec3 = material.beamColor.rgb * strength;
        return vec4(col, strength);
    }
}
