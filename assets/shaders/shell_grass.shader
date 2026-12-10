textures {
    grassPattern: texture2d,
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
    out vShellH: float
    out vMask: float
    out vDryness: float
    out vDistFade: float
    out vCamDist: float
    @main
    fn main() {
        let lp: vec4 = vec4(position, 1.0);
        let ip: vec4 = inst0 * lp.x + inst1 * lp.y + inst2 * lp.z + inst3 * lp.w;
        let baseWorld: vec4 = gate_object.world * ip;

        let h: float = clamp(instColor.r, 0.02, 1.0);
        let mask: float = clamp(aColor.r, 0.0, 1.0);
        let dryness: float = clamp(aColor.g, 0.0, 1.0);
        let heightMult: float = clamp(aColor.b * 1.4, 0.35, 1.50);

        let toCam: vec3 = gate_view.cameraPosition - baseWorld.xyz;
        let camDist: float = length(toCam);
        let distFade: float = 1.0 - smoothstep(material.grassParams.z, material.grassParams.w, camDist);
        let nearSmoosh: float = mix(0.42, 1.0, smoothstep(0.6, 2.5, camDist));

        let nWorld: vec3 = normalize(gate_object.worldNormalMatrix * normal);

        // Undulating macro meadow height patches (breaks up flat mowed-lawn silhouette!)
        let m1: float = sin(baseWorld.x * 0.13 + baseWorld.z * 0.09) * cos(baseWorld.z * 0.12 - baseWorld.x * 0.07);
        let m2: float = sin(baseWorld.x * 0.27 - baseWorld.z * 0.23) * 0.5;
        let macroHeight: float = clamp(0.76 + m1 * 0.28 + m2 * 0.16, 0.42, 1.18);

        // Sweeping wind wave lean on upper shells
        let t: float = gate_frame.time * material.windParams.x;
        let wPhase: float = baseWorld.x * material.windParams.w + baseWorld.z * (material.windParams.w * 0.72);
        let gust: float = sin(t + wPhase) * 0.65 + sin(t * 1.75 - wPhase * 1.35) * 0.35;
        let leanMag: float = (0.14 + gust) * material.windParams.z * h * h * mask * distFade;

        let extrude: float = (0.012 + h * material.grassParams.x * heightMult * macroHeight * mask * nearSmoosh * distFade);
        let outWorld: vec3 = baseWorld.xyz + nWorld * extrude + vec3(leanMag, -abs(leanMag) * 0.18, leanMag * 0.60);

        worldPos = outWorld;
        worldNorm = nWorld;
        vShellH = h;
        vMask = mask;
        vDryness = dryness;
        vDistFade = distFade;
        vCamDist = camDist;
        gl_Position = gate_view.projection * gate_view.view * vec4(outWorld, 1.0);
    }
}

fragment {
    in worldPos: vec3
    in worldNorm: vec3
    in vShellH: float
    in vMask: float
    in vDryness: float
    in vDistFade: float
    in vCamDist: float
    @main
    fn main() {
        if (vMask < 0.03 || vDistFade < 0.02) {
            discard;
        }

        // Organic road/path edge breakup so grass tufts creep naturally onto dirt borders!
        let edgeWobble: float = sin(worldPos.x * 0.62 + sin(worldPos.z * 0.44) * 1.35) * cos(worldPos.z * 0.54 - worldPos.x * 0.31);
        let borderBand: float = smoothstep(0.02, 0.42, vMask) * (1.0 - smoothstep(0.58, 0.94, vMask));
        let organicMask: float = clamp(vMask + edgeWobble * 0.24 * borderBand, 0.0, 1.0);
        if (organicMask < 0.04) {
            discard;
        }

        // Live rolling top-down trample trail sampling (Safari Rig tires, Wrangler boots, Ranch dinos!)
        let trUv: vec2 = (worldPos.xz - material.trampleBounds.xy) * material.trampleBounds.z + vec2(0.5, 0.5);
        let inTrample: float = material.trampleBounds.w * step(0.01, trUv.x) * step(trUv.x, 0.99) * step(0.01, trUv.y) * step(trUv.y, 0.99);
        let trSample: vec4 = sample(trampleMap, clamp(trUv, vec2(0.005, 0.005), vec2(0.995, 0.995)));
        let trCrush: float = trSample.b * inTrample;
        if (trCrush > 0.91) {
            discard;
        }
        let trDark: float = trSample.r * inTrample;
        let trBend: vec2 = (vec2(trSample.g, trSample.a) * 2.0 - vec2(1.0, 1.0)) * trCrush * 0.22;

        // Broad, sweeping painterly wind waves (Breath-of-the-Wild style gusts!)
        let t: float = gate_frame.time * material.windParams.x;
        let wPhase: float = worldPos.x * material.windParams.w + worldPos.z * (material.windParams.w * 0.72);
        let gust1: float = sin(t + wPhase);
        let gust2: float = cos(t * 1.45 - worldPos.x * 0.055 + worldPos.z * 0.072);
        let windWave: float = gust1 * 0.65 + gust2 * 0.35;
        let windShear: vec2 = vec2(0.84, 0.54) * (windWave * material.windParams.y * vShellH * vShellH * (1.0 - trCrush * 0.75));

        // Chunky stylized tuft pattern lookup (broad painterly blades — zero salt-and-pepper fizz!)
        let uvBase: vec2 = worldPos.xz * material.grassParams.y + windShear + trBend * vShellH;
        let uvRot: vec2 = vec2(uvBase.x * 0.80 - uvBase.y * 0.60, uvBase.x * 0.60 + uvBase.y * 0.80) * 1.29 + vec2(0.37, 0.71);
        let p1: vec4 = sample(grassPattern, uvBase);
        let p2: vec4 = sample(grassPattern, uvRot);

        // Organic meadow height undulation so tall wild tufts rise cleanly above shorter turf!
        let hillWave: float = 0.74 + 0.26 * sin(worldPos.x * 0.19 + cos(worldPos.z * 0.16) * 1.4) * cos(worldPos.z * 0.17 - worldPos.x * 0.11);
        let rawBlade: float = max(p1.r, p2.g * 0.88);
        // Gently thicken blade silhouette with distance to keep far meadows velvety instead of noisy
        let distSoft: float = smoothstep(14.0, 52.0, vCamDist);
        let smoothBlade: float = mix(rawBlade, clamp(rawBlade * 1.18 + 0.08, 0.0, 1.0), distSoft * 0.55);

        let clumpEnv: float = (0.62 + 0.38 * p1.b) * hillWave;
        let edgeDensity: float = smoothstep(0.04, 0.68, organicMask) * vDistFade;
        let effectiveHeight: float = smoothBlade * clumpEnv * edgeDensity * (1.0 - trCrush * 0.74);

        if (effectiveHeight < vShellH * 0.88) {
            discard;
        }

        // Calm, painterly meadow palette harmonized with terrain + sweeping sunlit wind ribbons!
        let broadPatch: float = sin(worldPos.x * 0.042 + 0.7) * cos(worldPos.z * 0.038 - 0.5) * 0.5 + 0.5;
        let biomeTip: vec3 = mix(material.tipColor.rgb, material.dryTipColor.rgb, vDryness);
        let patchTip: vec3 = mix(biomeTip * 0.90, biomeTip * 1.12, broadPatch * 0.88 + p1.a * 0.12);

        // Sweeping golden-olive sunlit wind ribbon highlight on tips catching a gust
        let gustHighlight: float = smoothstep(0.15, 0.90, windWave * 0.5 + 0.5) * vShellH * vShellH;
        let windLitTip: vec3 = mix(patchTip, patchTip * vec3(1.18, 1.16, 0.92), gustHighlight * 0.48);

        // Rich root-to-tip depth gradient & grounded root AO (gives strong 3D blade volume!)
        let bladeGrad: vec3 = mix(material.rootColor.rgb, windLitTip, smoothstep(0.05, 0.92, vShellH));
        let ao: float = mix(0.58, 1.04, pow(vShellH, 0.85));
        let rutShade: float = 1.0 - trDark * 0.16 * (1.0 - vShellH * 0.55);
        let albedo: vec3 = bladeGrad * ao * rutShade;

        // Subtle grazing sunlit rim sheen + real-time Gate directional shadows & scene lighting
        let viewDir: vec3 = normalize(gate_view.cameraPosition - worldPos);
        let rim: float = pow(1.0 - clamp(dot(worldNorm, viewDir), 0.0, 1.0), 2.8) * vShellH * material.rimColor.a;
        let vis: float = gateShadow(worldPos, worldNorm);
        let lit: vec3 = gateLighting(albedo, worldPos, worldNorm) * mix(0.46, 1.0, vis) + material.rimColor.rgb * (rim * mix(0.25, 1.0, vis));

        return vec4(lit, 1.0);
    }
}
