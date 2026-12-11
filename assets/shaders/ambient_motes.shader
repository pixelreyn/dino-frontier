uniforms {
    material: {
        moteParams: vec4,
        colorA: vec4,
        colorB: vec4,
        colorC: vec4,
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
    out vMeta: vec4
    @main
    fn main() {
        let phase: float = instColor.r * 6.28318;
        let colorPick: float = instColor.g;
        let orbitRadius: float = 1.4 + instColor.b * 3.8;
        let isButterfly: float = step(0.5, instColor.a);

        let t: float = gate_frame.time;
        let tPrev: float = gate_frame.time - gate_frame.deltaTime;

        // Current-frame wing flap + figure-8 gentle meadow drift
        let flapCur: float = sin(t * material.moteParams.x + phase * 3.0) * 0.78 * isButterfly;
        let flapPrev: float = sin(tPrev * material.moteParams.x + phase * 3.0) * 0.78 * isButterfly;

        let localCur: vec3 = vec3(position.x, position.y + abs(position.x) * flapCur, position.z);
        let localPrev: vec3 = vec3(position.x, position.y + abs(position.x) * flapPrev, position.z);

        let spd: float = mix(0.28, 0.65, isButterfly) * material.moteParams.y;
        let driftCur: vec3 = vec3(
            sin(t * spd + phase) * orbitRadius,
            sin(t * spd * 1.7 + phase * 1.3) * mix(0.65, 0.95, isButterfly),
            cos(t * spd * 0.85 + phase * 0.7) * orbitRadius
        );
        let driftPrev: vec3 = vec3(
            sin(tPrev * spd + phase) * orbitRadius,
            sin(tPrev * spd * 1.7 + phase * 1.3) * mix(0.65, 0.95, isButterfly),
            cos(tPrev * spd * 0.85 + phase * 0.7) * orbitRadius
        );

        let instCur: vec4 = inst0 * localCur.x + inst1 * localCur.y + inst2 * localCur.z + inst3;
        let instPrev: vec4 = inst0 * localPrev.x + inst1 * localPrev.y + inst2 * localPrev.z + inst3;

        let wpCur: vec3 = (gate_object.world * instCur).xyz + driftCur;
        let wpPrev: vec3 = (gate_object.world * instPrev).xyz + driftPrev;

        let inorm: vec3 = inst0.xyz * normal.x + inst1.xyz * normal.y + inst2.xyz * normal.z;
        let wn: vec3 = normalize(gate_object.worldNormalMatrix * normalize(inorm));

        let camDist: float = length(gate_view.cameraPosition - wpCur);
        let visible: float = step(camDist, material.moteParams.z);

        gate_prevWorldPos = wpPrev;
        worldPos = wpCur;
        worldNorm = wn;
        vMeta = vec4(colorPick, isButterfly, aColor.r, visible);
        let clipPos: vec4 = gate_view.projection * gate_view.view * vec4(wpCur, 1.0);
        gl_Position = mix(vec4(2.0, 2.0, 2.0, 1.0), clipPos, visible);
    }
}

fragment {
    in worldPos: vec3
    in worldNorm: vec3
    in vMeta: vec4
    @main
    fn main() {
        let pick: float = vMeta.x;
        let isButterfly: float = vMeta.y;
        let wingTip: float = vMeta.z;

        let cAB: vec3 = mix(material.colorA.rgb, material.colorB.rgb, smoothstep(0.15, 0.55, pick));
        let baseCol: vec3 = mix(cAB, material.colorC.rgb, smoothstep(0.60, 0.95, pick));

        // Butterflies have rich warm sunlit wings with dark body stripe; sun-motes glow softly golden
        let butterflyCol: vec3 = mix(vec3(0.12, 0.09, 0.06), baseCol, smoothstep(0.12, 0.45, wingTip));
        let moteCol: vec3 = vec3(1.15, 0.98, 0.62);
        let finalCol: vec3 = mix(moteCol, gateLighting(butterflyCol, worldPos, normalize(worldNorm)) + butterflyCol * 0.25, isButterfly);
        return vec4(finalCol, 1.0);
    }
}
