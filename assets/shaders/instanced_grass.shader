uniforms {
    material: {
        windParams: vec4,
        tipTint: vec4,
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
    out worldNorm: vec3
    out bladeColor: vec3
    out tipFactor: float
    @main
    fn main() {
        let lp: vec4 = vec4(position, 1.0);
        // Multiply by column-major per-instance mat4 (inst0..inst3)
        let ip: vec4 = inst0 * lp.x + inst1 * lp.y + inst2 * lp.z + inst3 * lp.w;
        let baseWorld: vec4 = gate_object.world * ip;

        // Organic GPU wind sway (roots stay anchored at y=0, tips sway with rolling wind waves!)
        let tip: float = clamp(position.y * 1.15, 0.0, 1.0);
        let t: float = gate_frame.time * material.windParams.x;
        let phase: float = baseWorld.x * material.windParams.z + baseWorld.z * material.windParams.w + instColor.a * 6.283;
        let gust: float = sin(t + phase) * 0.72 + sin(t * 1.9 + phase * 1.7) * 0.28;
        let bend: float = gust * material.windParams.y * tip * tip;
        let swayedWorld: vec4 = vec4(baseWorld.x + bend, baseWorld.y - abs(bend) * 0.18, baseWorld.z + bend * 0.55, 1.0);

        let tPrev: float = (gate_frame.time - gate_frame.deltaTime) * material.windParams.x;
        let prevGust: float = sin(tPrev + phase) * 0.72 + sin(tPrev * 1.9 + phase * 1.7) * 0.28;
        let prevBend: float = prevGust * material.windParams.y * tip * tip;
        gate_prevWorldPos = vec3(baseWorld.x + prevBend, baseWorld.y - abs(prevBend) * 0.18, baseWorld.z + prevBend * 0.55);

        let inorm: vec3 = inst0.xyz * normal.x + inst1.xyz * normal.y + inst2.xyz * normal.z;
        worldPos = swayedWorld.xyz;
        worldNorm = normalize(gate_object.worldNormalMatrix * normalize(inorm + vec3(0.0, 0.35, 0.0)));
        bladeColor = instColor.rgb;
        tipFactor = tip;
        gl_Position = gate_view.projection * gate_view.view * swayedWorld;
    }
}

fragment {
    in worldPos: vec3
    in worldNorm: vec3
    in bladeColor: vec3
    in tipFactor: float
    @main
    fn main() {
        let rooted: vec3 = mix(bladeColor * 0.74, bladeColor * material.tipTint.rgb, tipFactor);
        let lit: vec3 = gateLighting(rooted, worldPos, worldNorm);
        return vec4(lit, 1.0);
    }
}
