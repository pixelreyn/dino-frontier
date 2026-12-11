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
        let p: vec2 = worldPos.xz * (material.waveParams.z * 0.42);

        // Organic flowing multi-angle domain-warped water ribbons (ZERO polka-dot grid!)
        let warpX: float = sin(p.y * 0.95 + t * 0.9) * 0.65 + cos(p.x * 0.55 - p.y * 0.72 + t * 0.65) * 0.45;
        let warpY: float = cos(p.x * 0.88 - t * 0.8) * 0.65 + sin(p.x * 0.62 + p.y * 0.48 - t * 0.55) * 0.45;
        let q: vec2 = p + vec2(warpX, warpY);
        let w1: float = sin(q.x * 1.15 + q.y * 0.62 + t * 1.45);
        let w2: float = sin(q.x * -0.78 + q.y * 1.38 - t * 1.15);
        let w3: float = sin(q.x * 0.42 - q.y * 0.85 + t * 0.85);
        let ripple: float = (w1 * 0.48 + w2 * 0.34 + w3 * 0.18);

        // Perturbed normal for crisp sunlit water sparkle & Fresnel sky sheen
        let n: vec3 = normalize(vec3(worldNorm.x + (w1 - w2) * 0.09, 1.0, worldNorm.z + (w2 + w3) * 0.09));
        let viewDir: vec3 = normalize(gate_view.cameraPosition - worldPos);
        let ndotv: float = clamp(dot(n, viewDir), 0.0, 1.0);
        let fresnel: float = pow(1.0 - ndotv, 2.6);

        // Flowing ribbon highlights + HDR soft-depth shoreline foam & crystal shallow-to-deep transition!
        let crest: float = smoothstep(0.68, 0.94, abs(w1 * 0.6 + w2 * 0.4)) * smoothstep(0.15, 0.85, w3 * 0.5 + 0.5);
        let softEdge: float = gate_softDepthFade(1.05);
        let depthShallow: float = gate_softDepthFade(3.6);
        let shoreFoam: float = (1.0 - smoothstep(0.06, 0.80, softEdge)) * (0.62 + 0.38 * sin(q.x * 1.4 + q.y * 1.2 + t * 1.8));
        let edgeFoam: float = max(smoothstep(0.43, 0.50, abs(uv.x - 0.5)) * material.waveParams.w, shoreFoam * 0.72);
        let baseRgb: vec3 = mix(material.shallowColor.rgb, material.deepColor.rgb, clamp(depthShallow * 0.76 - fresnel * 0.35 - ripple * 0.08, 0.0, 1.0));
        let foamMix: float = clamp(crest * 0.18 + edgeFoam * 0.50, 0.0, 0.76);
        let surfRgb: vec3 = mix(baseRgb, material.foamColor.rgb, foamMix);

        // Subtle sunlit specular glint + Gate scene lighting
        let sunDir: vec3 = normalize(vec3(0.42, 0.72, 0.55));
        let halfVec: vec3 = normalize(sunDir + viewDir);
        let spec: float = pow(clamp(dot(n, halfVec), 0.0, 1.0), 80.0) * 0.38;
        let lit: vec3 = gateLighting(surfRgb, worldPos, n) + vec3(spec, spec * 0.98, spec * 0.92);

        let alpha: float = clamp(mix(material.deepColor.a, 0.92, fresnel * 0.45 + foamMix * 0.42) * smoothstep(0.0, 0.28, softEdge) * gate_object.worldAlpha, 0.0, 1.0);
        // Gate's generated fragment wrapper premultiplies color.rgb * color.a automatically.
        return vec4(lit, alpha);
    }
}
