uniforms {
    material: {
        shallowColor: vec4,
        deepColor: vec4,
        foamColor: vec4,
        waveParams: vec4,
    },
}

vertex {
    in position: vec3 @location(0)
    in normal: vec3 @location(1)
    in aUV: vec2 @location(2)
    out uv: vec2
    out worldPos: vec3
    out worldNorm: vec3
    @main
    fn main() {
        let wp0: vec3 = (gate_object.world * vec4(position, 1.0)).xyz;
        let t: float = gate_frame.time * material.waveParams.x;
        let swell: float = (sin(wp0.x * 0.22 + t * 1.4) + cos(wp0.z * 0.19 - t * 1.1)) * material.waveParams.y;
        let p: vec4 = vec4(position.x, position.y + swell, position.z, 1.0);
        worldPos = (gate_object.world * p).xyz;
        worldNorm = normalize(gate_object.worldNormalMatrix * normal);
        gl_Position = gate_view.projection * gate_view.view * gate_object.world * p;
        uv = aUV;
    }
}

fragment {
    in uv: vec2
    in worldPos: vec3
    in worldNorm: vec3
    @main
    fn main() {
        let t: float = gate_frame.time * material.waveParams.x;
        let p: vec2 = worldPos.xz * material.waveParams.z;

        // Dual scrolling stylized wave ripples (Breath-of-the-Wild / Wind-Waker inspired!)
        let w1: float = sin(p.x * 1.3 + p.y * 0.7 + t * 1.8) * cos(p.y * 1.1 - p.x * 0.5 + t * 1.3);
        let w2: float = sin(p.x * 2.4 - p.y * 1.9 - t * 2.2) * cos(p.x * 1.6 + p.y * 2.1 + t * 1.5);
        let ripple: float = (w1 * 0.6 + w2 * 0.4);

        // Perturbed normal for crisp sunlit water sparkle & Fresnel sky sheen
        let n: vec3 = normalize(vec3(worldNorm.x + w1 * 0.12, 1.0, worldNorm.z + w2 * 0.12));
        let viewDir: vec3 = normalize(gate_view.cameraPosition - worldPos);
        let ndotv: float = clamp(dot(n, viewDir), 0.0, 1.0);
        let fresnel: float = pow(1.0 - ndotv, 2.6);

        // Blend deep lake teal with calmer sunlit shallow teal & fine crisp animated wave glints
        let crest: float = smoothstep(0.56, 0.88, ripple);
        let edgeFoam: float = smoothstep(0.42, 0.50, abs(uv.x - 0.5)) * material.waveParams.w;
        let baseRgb: vec3 = mix(material.deepColor.rgb, material.shallowColor.rgb, clamp(fresnel * 0.55 + 0.22 + w1 * 0.10, 0.0, 1.0));
        let foamMix: float = clamp(crest * 0.22 + edgeFoam * 0.35, 0.0, 0.65);
        let surfRgb: vec3 = mix(baseRgb, material.foamColor.rgb, foamMix);

        // Subtle sunlit specular glint + Gate scene lighting
        let sunDir: vec3 = normalize(vec3(0.42, 0.72, 0.55));
        let halfVec: vec3 = normalize(sunDir + viewDir);
        let spec: float = pow(clamp(dot(n, halfVec), 0.0, 1.0), 80.0) * 0.32;
        let lit: vec3 = gateLighting(surfRgb, worldPos, n) + vec3(spec, spec * 0.98, spec * 0.92);

        let alpha: float = clamp(mix(material.deepColor.a, 0.90, fresnel * 0.50 + foamMix * 0.35) * gate_object.worldAlpha, 0.0, 1.0);
        // Gate's generated fragment wrapper premultiplies color.rgb * color.a automatically.
        return vec4(lit, alpha);
    }
}
