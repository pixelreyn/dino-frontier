/**
 * Dino Frontier — Ranch Hub 1.6km x 1.6km Valley Baker (`tools/bake-ranch-world.mjs`)
 *
 * Uses `tools/world-terrain-gen.mjs` to bake:
 *   - 36 chunked stylized terrain `.glb`s (6x6 grid of 266.7m = 1,600m x 1,600m)
 *   - Embedded 256x256 procedural painterly sRGB PNG albedo textures per chunk
 *   - Translucent turquoise waterways & natural lagoons
 *   - Adaptive quadtree-fitted static physics slabs + LUT (`assets/scripts/world/ranch_terrain_data.ts`)
 *   - Thematic expansion barriers & Homestead landmarks (`assets/models/ranch/props/`)
 *   - Complete playable `assets/scenes/ranch.node` with procedural Skybox3D, camera-fit shadows,
 *     drivable Safari Rig, on-foot Wrangler, and biome-grounded foliage!
 *
 * Usage:
 *   node dino-frontier/tools/bake-ranch-world.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bakeChunkedWorld } from './world-terrain-gen.mjs';
import { bakeInstancedBiomeFoliage } from './world-foliage-batcher.mjs';
import { SkinnedGlbBuilder, validateGlbsWithGate } from './glb-sculpt.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const gateEngineDir = path.resolve(projectRoot, '..', 'gate-engine');

// ============================================================================
// 1. 1.6 km x 1.6 km Ranch Valley Declarative Specification
// ============================================================================

const RANCH_SPEC = {
    name: 'Dino Frontier Ranch Valley',
    seed: 9123,
    worldSize: 1600,
    chunkGrid: 6,
    vertsPerChunk: 49,
    texSize: 256,
    defaultBiome: 'meadow',
    hillAmp: 15.5,

    rim: {
        startRatio: 0.74,
        maxHeight: 74,
        terraceStep: 9.0,
    },

    // Biome flavor regions (smoothly blended across the 1.6km valley!)
    biomeZones: [
        { cx: 0,    cz: -310, rx: 240, rz: 220, biome: 'homestead', wing: 'homestead' },
        { cx: -70,  cz: 80,   rx: 340, rz: 280, biome: 'meadow',    wing: 'creek_meadow' },
        { cx: 450,  cz: -90,  rx: 310, rz: 330, biome: 'red_rock',  wing: 'red_rock_mesa' },
        { cx: -485, cz: 260,  rx: 295, rz: 295, biome: 'cypress',   wing: 'cypress_basin' },
        { cx: 140,  cz: 490,  rx: 380, rz: 260, biome: 'caldera',   wing: 'caldera_paddock' },
    ],

    // Broad organic buildable pasture terraces nestled naturally into each valley wing
    terraces: [
        // Homestead Plateau (elevated +7.5m scenic overlook facing North across the whole 1.6km valley!)
        { id: 'homestead_core', wing: 'homestead', biome: 'homestead', cx: 0, cz: -310, rx: 145, rz: 125, elevation: 7.5, shape: 'roundedRect', flatInnerRatio: 0.76, blendMeters: 42, organicAmp: 0.10 },
        { id: 'homestead_gate_approach', wing: 'homestead', biome: 'homestead', cx: 0, cz: -495, rx: 70, rz: 65, elevation: 7.5, shape: 'ellipse', flatInnerRatio: 0.70, blendMeters: 35, organicAmp: 0.08 },

        // Wing 1: Sunlit Creek Meadow (3 generous lush pastures flanking the winding creek!)
        { id: 'meadow_west',   wing: 'creek_meadow', biome: 'meadow', cx: -215, cz: 15,  rx: 135, rz: 125, elevation: 0.8, flatInnerRatio: 0.74, blendMeters: 38, organicAmp: 0.14 },
        { id: 'meadow_center', wing: 'creek_meadow', biome: 'meadow', cx: 85,   cz: 70,  rx: 135, rz: 115, elevation: 0.8, flatInnerRatio: 0.74, blendMeters: 38, organicAmp: 0.14 },
        { id: 'meadow_north',  wing: 'creek_meadow', biome: 'meadow', cx: -85,  cz: 245, rx: 140, rz: 105, elevation: 0.5, flatInnerRatio: 0.74, blendMeters: 38, organicAmp: 0.14 },

        // Wing 2: Red-Rock Upper Mesa (elevated +20m terracotta plateau + mid-bench overlook!)
        { id: 'mesa_bench', wing: 'red_rock_mesa', biome: 'red_rock', cx: 315, cz: -270, rx: 105, rz: 95,  elevation: 13.0, flatInnerRatio: 0.70, blendMeters: 34, organicAmp: 0.13 },
        { id: 'mesa_main',  wing: 'red_rock_mesa', biome: 'red_rock', cx: 455, cz: -40,  rx: 175, rz: 190, elevation: 20.5, flatInnerRatio: 0.76, blendMeters: 42, organicAmp: 0.13 },

        // Wing 3: Misty Cypress Basin (sunken -5m wetland flats & shallow cypress clearings!)
        { id: 'cypress_south', wing: 'cypress_basin', biome: 'cypress', cx: -475, cz: 170, rx: 150, rz: 125, elevation: -4.5, flatInnerRatio: 0.72, blendMeters: 38, organicAmp: 0.15 },
        { id: 'cypress_north', wing: 'cypress_basin', biome: 'cypress', cx: -460, cz: 380, rx: 160, rz: 125, elevation: -5.0, flatInnerRatio: 0.74, blendMeters: 38, organicAmp: 0.15 },

        // Wing 4: Caldera Mega-Paddock (colossal ~460m x 290m sunlit basin for 30m Sauropod pods & T-Rexes!)
        { id: 'caldera_mega', wing: 'caldera_paddock', biome: 'caldera', cx: 145, cz: 475, rx: 245, rz: 160, elevation: 8.5, shape: 'roundedRect', flatInnerRatio: 0.78, blendMeters: 46, organicAmp: 0.11 },
    ],

    // Interior stepped ridges & hills framing dramatic valleys and canyon passes between expansion wings
    ridges: [
        // Ridge separating Homestead/Meadow from Red-Rock Mesa (leaving a clear canyon road pass near z=-250!)
        { cx: 255, cz: 40,   rx: 68, rz: 160, rot: 0.15, height: 28, step: 7.0 },
        // Scenic hillside bluffs framing West Valley & Cypress Basin approach
        { cx: -355, cz: -145, rx: 100, rz: 120, rot: -0.25, height: 24, step: 6.5 },
        { cx: -275, cz: -380, rx: 110, rz: 90,  rot: 0.18, height: 20, step: 6.5 },
        // Volcanic twin ridges framing the south amphitheater wall of Caldera Mega-Paddock
        { cx: -120, cz: 395, rx: 120, rz: 68,  rot: 0.22, height: 30, step: 7.5 },
        { cx: 405,  cz: 265, rx: 140, rz: 74,  rot: -0.20, height: 32, step: 7.5 },
    ],

    // Graded smooth dirt road loop & wing spurs (max grade kept gentle for exhilarating Safari Rig driving!)
    roads: [
        {
            id: 'homestead_entry',
            width: 12, shoulder: 5, surface: 'dirt', smoothPasses: 12,
            startY: 7.5, endY: 7.5,
            points: [[0, -520], [0, -430], [0, -340], [0, -245]],
        },
        {
            id: 'meadow_loop',
            width: 11, shoulder: 5, surface: 'dirt', smoothPasses: 16,
            points: [
                [0, -245], [-60, -165], [-135, -80], [-195, 20],
                [-170, 145], [-65, 225], [65, 190], [140, 85],
                [125, -45], [65, -165], [0, -245],
            ],
        },
        {
            id: 'mesa_climb',
            width: 11, shoulder: 5, surface: 'dirt', smoothPasses: 18,
            startY: 7.5, endY: 20.5,
            points: [[95, -295], [195, -285], [295, -265], [385, -210], [435, -110], [445, 25]],
        },
        {
            id: 'cypress_spur',
            width: 10, shoulder: 5, surface: 'dirt', smoothPasses: 14,
            startY: 0.8, endY: -4.8,
            points: [[-205, 50], [-290, 95], [-365, 150], [-440, 225], [-465, 345]],
        },
        {
            id: 'caldera_pass',
            width: 12, shoulder: 5, surface: 'dirt', smoothPasses: 16,
            startY: 0.8, endY: 8.5,
            points: [[65, 190], [105, 275], [135, 360], [150, 455]],
        },
    ],

    // Deeply carved waterways & natural lagoons with dedicated animated StylizedWaterMaterial planes!
    waterways: [
        {
            id: 'sunlit_creek',
            width: 15, depth: 2.6, waterY: -1.35,
            // Stays cleanly inside Wing 1 Meadow (+0.8m ground) so banks ALWAYS rise above waterY (zero floating!)
            points: [[155, 185], [70, 130], [-25, 60], [-105, -20], [-195, 55], [-265, 95]],
        },
        {
            id: 'meadow_pond',
            cx: -35, cz: 55, rx: 30, rz: 22, depth: 2.8, waterY: -1.35,
        },
        {
            id: 'cypress_lagoon',
            cx: -480, cz: 270, rx: 56, rz: 42, depth: 2.4, waterY: -5.45,
        },
        {
            id: 'caldera_oasis',
            cx: 245, cz: 515, rx: 40, rz: 32, depth: 2.8, waterY: 6.95,
        },
    ],
};

// ============================================================================
// 2. Bake Stylized Ranch Landmarks & Expansion Barriers (Clean Multi-Material GLBs)
// ============================================================================

const RANCH_PROP_PALETTE = {
    TimberWarm:   { baseColor: [0.56, 0.37, 0.21, 1.0], metallic: 0.0,  roughness: 0.80 },
    TimberDark:   { baseColor: [0.34, 0.22, 0.13, 1.0], metallic: 0.0,  roughness: 0.82 },
    StoneWarm:    { baseColor: [0.64, 0.58, 0.49, 1.0], metallic: 0.0,  roughness: 0.88 },
    RedRock:      { baseColor: [0.76, 0.41, 0.26, 1.0], metallic: 0.0,  roughness: 0.86 },
    BasaltDark:   { baseColor: [0.24, 0.24, 0.27, 1.0], metallic: 0.05, roughness: 0.84 },
    RoofTeal:     { baseColor: [0.16, 0.58, 0.60, 1.0], metallic: 0.08, roughness: 0.55 },
    GlassSky:     { baseColor: [0.58, 0.82, 0.90, 1.0], metallic: 0.15, roughness: 0.18 },
    BeaconGlow:   { baseColor: [0.42, 0.94, 0.98, 1.0], metallic: 0.0,  roughness: 0.20, emissive: [0.28, 0.86, 0.94] },
    WarnAmber:    { baseColor: [0.96, 0.66, 0.16, 1.0], metallic: 0.05, roughness: 0.35, emissive: [0.72, 0.44, 0.06] },
    SteelSlate:   { baseColor: [0.32, 0.36, 0.40, 1.0], metallic: 0.55, roughness: 0.42 },
};

function addBox(b, mat, cx, cy, cz, sx, sy, sz) {
    const x0 = cx - sx * 0.5, x1 = cx + sx * 0.5;
    const y0 = cy - sy * 0.5, y1 = cy + sy * 0.5;
    const z0 = cz - sz * 0.5, z1 = cz + sz * 0.5;
    // Outward-facing CCW quads
    b.addQuad(mat, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]); // +Y
    b.addQuad(mat, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]); // -Y
    b.addQuad(mat, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); // +Z
    b.addQuad(mat, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]); // -Z
    b.addQuad(mat, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]); // +X
    b.addQuad(mat, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]); // -X
}

function bakeRanchLandmarkProps(propDir) {
    fs.mkdirSync(propDir, { recursive: true });
    const outFiles = [];

    // 1. Road-Gate Archway (iconic Safari Reserve entrance archway!)
    {
        const b = new SkinnedGlbBuilder('RoadGateArch', RANCH_PROP_PALETTE);
        for (const sx of [-1, 1]) {
            addBox(b, 'StoneWarm', sx * 8.2, 1.6, 0, 2.8, 3.2, 2.8);
            addBox(b, 'TimberDark', sx * 8.2, 5.4, 0, 1.5, 4.6, 1.5);
            addBox(b, 'BeaconGlow', sx * 8.2, 8.1, 0, 1.1, 0.9, 1.1);
            addBox(b, 'RoofTeal', sx * 8.2, 8.8, 0, 1.9, 0.5, 1.9);
        }
        // Overhead timber sign beam + glowing emerald/cyan gateway header
        addBox(b, 'TimberWarm', 0, 7.2, 0, 17.8, 1.3, 1.3);
        addBox(b, 'RoofTeal', 0, 8.2, 0, 19.2, 0.65, 2.2);
        addBox(b, 'BeaconGlow', 0, 7.2, 0.68, 10.0, 0.35, 0.14);
        addBox(b, 'BeaconGlow', 0, 7.2, -0.68, 10.0, 0.35, 0.14);
        const f = path.join(propDir, 'road_gate_arch.glb');
        fs.writeFileSync(f, b.toGlbBuffer());
        outFiles.push(f);
    }

    // 2. Wing 2 Rockslide Barrier (stacked red-rock boulders + amber caution posts)
    {
        const b = new SkinnedGlbBuilder('BarrierRockslide', RANCH_PROP_PALETTE);
        b.addSmoothSphere([-3.4, 2.2, 0.4], 3.2, 2.6, 2.8, 'RedRock', null, 8, 10);
        b.addSmoothSphere([0.4, 2.8, -0.5], 3.8, 3.2, 3.0, 'RedRock', null, 8, 10);
        b.addSmoothSphere([4.0, 2.0, 0.6], 3.1, 2.4, 2.6, 'RedRock', null, 8, 10);
        b.addSmoothSphere([-1.4, 1.3, 2.4], 2.0, 1.5, 1.9, 'StoneWarm', null, 6, 8);
        b.addSmoothSphere([2.6, 1.2, 2.5], 1.8, 1.4, 1.7, 'StoneWarm', null, 6, 8);
        for (const sx of [-5.8, 5.8]) {
            addBox(b, 'TimberDark', sx, 1.1, 3.8, 0.35, 2.2, 0.35);
            addBox(b, 'WarnAmber', sx, 2.35, 3.8, 0.45, 0.38, 0.45);
        }
        const f = path.join(propDir, 'barrier_rockslide.glb');
        fs.writeFileSync(f, b.toGlbBuffer());
        outFiles.push(f);
    }

    // 3. Wing 3 Timber Barricade / Broken Creek Bridge Gate
    {
        const b = new SkinnedGlbBuilder('BarrierBrokenBridge', RANCH_PROP_PALETTE);
        for (const sx of [-5.5, -1.8, 1.8, 5.5]) {
            addBox(b, 'TimberDark', sx, 1.4, 0, 0.55, 2.8, 0.55);
        }
        addBox(b, 'TimberWarm', 0, 1.85, 0.35, 12.2, 0.48, 0.24);
        addBox(b, 'TimberWarm', 0, 0.95, 0.35, 12.2, 0.48, 0.24);
        addBox(b, 'WarnAmber', -3.6, 1.85, 0.52, 2.2, 0.32, 0.10);
        addBox(b, 'WarnAmber', 3.6, 1.85, 0.52, 2.2, 0.32, 0.10);
        const f = path.join(propDir, 'barrier_broken_bridge.glb');
        fs.writeFileSync(f, b.toGlbBuffer());
        outFiles.push(f);
    }

    // 4. Wing 4 Basalt Canyon Mega-Gate (dramatic locked gate framing the Caldera!)
    {
        const b = new SkinnedGlbBuilder('BarrierBasaltGate', RANCH_PROP_PALETTE);
        for (const sx of [-1, 1]) {
            addBox(b, 'BasaltDark', sx * 7.5, 4.5, 0, 3.2, 9.0, 3.2);
            addBox(b, 'WarnAmber', sx * 7.5, 9.4, 0, 1.6, 0.9, 1.6);
        }
        addBox(b, 'SteelSlate', 0, 7.6, 0, 15.6, 1.4, 1.4);
        // Heavy closed security cross-bars
        addBox(b, 'SteelSlate', 0, 4.4, 0, 12.2, 0.65, 0.55);
        addBox(b, 'SteelSlate', 0, 2.2, 0, 12.2, 0.65, 0.55);
        for (let x = -4.8; x <= 4.81; x += 2.4) {
            addBox(b, 'BasaltDark', x, 3.3, 0, 0.45, 5.2, 0.45);
        }
        addBox(b, 'WarnAmber', 0, 4.4, 0.36, 4.8, 0.35, 0.12);
        const f = path.join(propDir, 'barrier_basalt_gate.glb');
        fs.writeFileSync(f, b.toGlbBuffer());
        outFiles.push(f);
    }

    // 5. Homestead Safari Lodge Preview Footprint (Phase 3B replaces with full walk-in interior + bunk beds!)
    {
        const b = new SkinnedGlbBuilder('HomesteadLodgePreview', RANCH_PROP_PALETTE);
        // Raised stone deck & timber porch overlooking the north valley
        addBox(b, 'StoneWarm', 0, 0.45, 0, 18.0, 0.9, 14.0);
        addBox(b, 'TimberWarm', 0, 0.95, 7.2, 18.0, 0.25, 3.4); // North overlook porch
        // Main lodge walls & big panorama glass overlook windows
        addBox(b, 'TimberWarm', 0, 3.4, -0.5, 16.2, 5.0, 11.5);
        addBox(b, 'GlassSky', 0, 3.6, 5.32, 12.0, 3.0, 0.18);
        addBox(b, 'GlassSky', -8.15, 3.6, -0.5, 0.18, 2.8, 7.0);
        addBox(b, 'GlassSky', 8.15, 3.6, -0.5, 0.18, 2.8, 7.0);
        // Pitched teal-metal safari roof with generous overhang
        addBox(b, 'RoofTeal', 0, 6.4, 0.8, 19.6, 0.7, 16.4);
        addBox(b, 'RoofTeal', 0, 7.2, 0.5, 16.8, 0.9, 12.2);
        // Porch support columns
        for (const sx of [-7.5, -2.5, 2.5, 7.5]) {
            addBox(b, 'TimberDark', sx, 3.5, 8.4, 0.48, 5.4, 0.48);
        }
        const f = path.join(propDir, 'lodge_preview.glb');
        fs.writeFileSync(f, b.toGlbBuffer());
        outFiles.push(f);
    }

    // 6. Safari Rig Open Drive-In Garage Bay Preview (Phase 3B adds interactive lift/paint workbench!)
    {
        const b = new SkinnedGlbBuilder('GarageBayPreview', RANCH_PROP_PALETTE);
        addBox(b, 'StoneWarm', 0, 0.18, 0, 13.0, 0.36, 15.0);
        addBox(b, 'TimberWarm', -6.2, 3.2, 0, 0.6, 6.0, 14.4);
        addBox(b, 'TimberWarm', 0, 3.2, -7.2, 12.8, 6.0, 0.6);
        addBox(b, 'TimberDark', 6.1, 3.2, 6.8, 0.65, 6.0, 0.65);
        addBox(b, 'TimberDark', 6.1, 3.2, -6.8, 0.65, 6.0, 0.65);
        addBox(b, 'TimberDark', 6.1, 3.2, 0.0, 0.65, 6.0, 0.65);
        addBox(b, 'RoofTeal', 0, 6.45, 0, 14.4, 0.6, 16.2);
        addBox(b, 'BeaconGlow', 0, 0.38, 0, 4.4, 0.06, 7.8); // Drive-in service bay highlight
        const f = path.join(propDir, 'garage_preview.glb');
        fs.writeFileSync(f, b.toGlbBuffer());
        outFiles.push(f);
    }

    return outFiles;
}

// ============================================================================
// 3. Execute World Bake + Assemble `assets/scenes/ranch.node`
// ============================================================================

const terrainOutDir = path.join(projectRoot, 'assets', 'models', 'ranch', 'terrain');
const instOutDir = path.join(projectRoot, 'assets', 'models', 'ranch', 'instanced');
const propOutDir = path.join(projectRoot, 'assets', 'models', 'ranch', 'props');
const dataTsPath = path.join(projectRoot, 'assets', 'scripts', 'world', 'ranch_terrain_data.ts');

// Clean up superseded per-chunk foliage folder & giant base64 data file (RanchInstancedFoliage scatters in <5ms!)
fs.rmSync(path.join(projectRoot, 'assets', 'models', 'ranch', 'foliage'), { recursive: true, force: true });
fs.rmSync(path.join(projectRoot, 'assets', 'scripts', 'world', 'ranch_foliage_data.ts'), { force: true });

const { world, chunkFiles, waterFiles, horizonPath } = bakeChunkedWorld(RANCH_SPEC, terrainOutDir, dataTsPath);
const { modelFiles: instModelFiles, totalInstances } = bakeInstancedBiomeFoliage(world, instOutDir, null, {
    grassCount: 12000,
    wildflowerCount: 1400,
    reedCount: 800,
    clearZones: [
        { cx: 0, cz: -315, radius: 75 },
        { cx: 0, cz: -490, radius: 34 },
    ],
});
const propGlbs = bakeRanchLandmarkProps(propOutDir);

// Validate generated prop GLBs + sample terrain, water, horizon skirt & all 9 instanced hero GLBs with Gate's GLB validator
await validateGlbsWithGate(gateEngineDir, path.join(projectRoot, '.cache'), [
    ...propGlbs,
    ...instModelFiles,
    path.join(terrainOutDir, 'chunk_2_2.glb'),
    path.join(terrainOutDir, 'water', 'water_sunlit_creek.glb'),
    horizonPath,
]);

// Helper builders for standard Gate Engine `.node` scene documents
function quatY(yawRad) {
    const h = yawRad * 0.5;
    return { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) };
}
function makeNode(id, name, opts = {}) {
    return {
        id, name,
        active: opts.active ?? true,
        visible: opts.visible ?? true,
        renderSpace: opts.renderSpace ?? 'world',
        position: opts.position ?? { x: 0, y: 0, z: 0 },
        rotation: opts.rotation ?? { x: 0, y: 0, z: 0, w: 1 },
        scale: opts.scale ?? { x: 1, y: 1, z: 1 },
        components: opts.components ?? [],
        children: opts.children ?? [],
    };
}
function comp(id, type, fields = {}) {
    return { id, type, active: true, visible: true, fields };
}
function prefabNode(id, name, prefabPath, x, y, z, yaw = 0, s = 1) {
    return makeNode(id, name, {
        position: { x, y, z },
        rotation: quatY(yaw),
        scale: { x: s, y: s, z: s },
        components: [comp(`c_${id}`, 'PrefabInstance', { prefabPath })],
    });
}
function propNode(id, name, glbPath, x, y, z, yaw = 0, colliderBox = null) {
    const comps = [comp(`c_${id}_m`, 'Mesh3D', { asset: glbPath, castShadows: true, receiveShadows: true })];
    if (colliderBox) {
        comps.push(comp(`c_${id}_c`, 'BoxCollider3D', {
            offset: { x: 0, y: colliderBox[1] * 0.5, z: 0 },
            size: { x: colliderBox[0], y: colliderBox[1], z: colliderBox[2] },
            surfaceTag: 'default',
        }));
    }
    return makeNode(id, name, { position: { x, y, z }, rotation: quatY(yaw), components: comps });
}

// Deterministic seeded scatter for biome-appropriate foliage grounded to exact `world.sampleHeight(x, z)`!
let rng = 133791;
function rand() { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng / 4294967296; }
function randRange(lo, hi) { return lo + (hi - lo) * rand(); }

// Encode an array of { x, y, z, yaw, scale } transforms into Gate's self-describing GTIN `.bin` format
// ([magic 'GTIN', count: u32, floatsPerInstance: u32 = 16, reserved: u32 = 0, col-major mat4 f32[]]).
function writeInstancedBin(outPath, items) {
    const headerBytes = 16;
    const buf = Buffer.alloc(headerBytes + items.length * 16 * 4);
    buf.writeUInt32LE(0x4E495447, 0); // 'GTIN'
    buf.writeUInt32LE(items.length, 4);
    buf.writeUInt32LE(16, 8);
    buf.writeUInt32LE(0, 12);
    let off = headerBytes;
    for (const it of items) {
        const c = Math.cos(it.yaw) * it.scale;
        const s = Math.sin(it.yaw) * it.scale;
        const m = [
            c, 0, -s, 0,
            0, it.scale, 0, 0,
            s, 0, c, 0,
            it.x, it.y, it.z, 1,
        ];
        for (let k = 0; k < 16; k++) {
            buf.writeFloatLE(m[k], off);
            off += 4;
        }
    }
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, buf);
}

// Add ~36 hero sculptural Palm & Cycad accents batched into 2 GPU-instanced `InstancedMesh3D` `.bin` layers!
// (Drops 36 PrefabInstances / ~432 draws/frame down to 2 instanced layers + lightweight palm trunk colliders.)
const heroPalms = [];
const heroCycads = [];
const foliageNodes = [];
let folIdx = 0;
for (let attempt = 0; attempt < 260 && (heroPalms.length + heroCycads.length) < 36; attempt++) {
    const x = randRange(-320, 320);
    const z = randRange(-460, 260);
    const s = world.sample(x, z);
    const n = world.sampleNormal(x, z, 2.0);
    if (s.roadBlend > 0.14 || s.waterDepth > 0.05 || Math.hypot(n[0], n[2]) > 0.36) continue;
    if (Math.hypot(x, z + 315) < 62) continue;
    let inFlatCore = false;
    for (const t of RANCH_SPEC.terraces) {
        if (Math.hypot((x - t.cx) / (t.rx * 0.65), (z - t.cz) / (t.rz * 0.65)) < 1.0) { inFlatCore = true; break; }
    }
    if (inFlatCore && rand() < 0.85) continue;
    const isPalm = rand() < 0.65;
    const scale = isPalm ? randRange(1.1, 1.55) : randRange(1.0, 1.45);
    const yaw = randRange(0, 6.28);
    const px = Number(x.toFixed(2));
    const py = Number((s.h - 0.12).toFixed(2));
    const pz = Number(z.toFixed(2));
    const ps = Number(scale.toFixed(2));
    folIdx++;
    if (isPalm) {
        heroPalms.push({ x: px, y: py, z: pz, yaw, scale: ps });
        foliageNodes.push(makeNode(`rfol_col_${folIdx}`, `HeroPalmCol_${folIdx}`, {
            position: { x: px, y: py, z: pz },
            rotation: quatY(yaw),
            components: [
                comp(`c_rfol_col_${folIdx}`, 'BoxCollider3D', {
                    offset: { x: 0, y: 2.2 * ps, z: 0 },
                    size: { x: 0.85 * ps, y: 4.4 * ps, z: 0.85 * ps },
                    friction: 0.8,
                    surfaceTag: 'default',
                }),
            ],
        }));
    } else {
        heroCycads.push({ x: px, y: py, z: pz, yaw, scale: ps });
    }
}
writeInstancedBin(path.join(projectRoot, 'assets', 'models', 'ranch', 'instanced', 'hero_palms.bin'), heroPalms);
writeInstancedBin(path.join(projectRoot, 'assets', 'models', 'ranch', 'instanced', 'hero_cycads.bin'), heroCycads);
foliageNodes.push(makeNode('n_inst_hero_palms', 'HeroPalmsInstanced', {
    components: [
        comp('c_inst_hero_palms', 'InstancedMesh3D', {
            asset: 'assets/models/foliage/palm_tree.glb',
            dataAsset: 'assets/models/ranch/instanced/hero_palms.bin',
            castShadows: true,
            receiveShadows: true,
        }),
    ],
}));
foliageNodes.push(makeNode('n_inst_hero_cycads', 'HeroCycadsInstanced', {
    components: [
        comp('c_inst_hero_cycads', 'InstancedMesh3D', {
            asset: 'assets/models/foliage/cycad_bush.glb',
            dataAsset: 'assets/models/ranch/instanced/hero_cycads.bin',
            castShadows: true,
            receiveShadows: true,
        }),
    ],
}));

// 9 GPU-instanced foliage & biome prop layers (~17,000+ swaying grass tufts, wildflowers, reeds, rocks & trees in 9 draw calls!)
function instNode(id, name, glbName, castShadows, materialPath = null) {
    const fields = {
        asset: `assets/models/ranch/instanced/${glbName}`,
        castShadows,
        receiveShadows: true,
    };
    if (materialPath) fields.material = { path: materialPath };
    return makeNode(id, name, {
        components: [comp(`c_${id}`, 'InstancedMesh3D', fields)],
    });
}
const instancedFoliageRoot = makeNode('n_ranch_instanced_foliage', 'RanchInstancedFoliage', {
    components: [
        comp('c_ranch_inst_ctrl', 'RanchInstancedFoliage', {
            grassMesh: 'c_n_inst_grass',
            wildflowerMesh: 'c_n_inst_wildflower',
            reedMesh: 'c_n_inst_reed',
            shrubMesh: 'c_n_inst_shrub',
            acaciaMesh: 'c_n_inst_acacia',
            cypressMesh: 'c_n_inst_cypress',
            redwoodMesh: 'c_n_inst_redwood',
            hoodooMesh: 'c_n_inst_hoodoo',
            basaltMesh: 'c_n_inst_basalt',
        }),
    ],
    children: [
        instNode('n_inst_grass', 'Inst_SwayingGrass', 'grass_tuft.glb', false, 'assets/materials/instanced_grass.material'),
        instNode('n_inst_wildflower', 'Inst_Wildflowers', 'wildflower_clump.glb', false),
        instNode('n_inst_reed', 'Inst_ShorelineReeds', 'river_reed.glb', false),
        instNode('n_inst_shrub', 'Inst_Shrubs', 'shrub_cluster.glb', true, 'assets/materials/foliage_shrub.material'),
        instNode('n_inst_acacia', 'Inst_SafariAcacias', 'safari_acacia.glb', true, 'assets/materials/foliage_acacia.material'),
        instNode('n_inst_cypress', 'Inst_SwampCypress', 'swamp_cypress.glb', true, 'assets/materials/foliage_cypress.material'),
        instNode('n_inst_redwood', 'Inst_GiantRedwoods', 'giant_redwood.glb', true, 'assets/materials/foliage_redwood.material'),
        instNode('n_inst_hoodoo', 'Inst_RedRockHoodoos', 'redrock_hoodoo.glb', true, 'assets/materials/rock_hoodoo.material'),
        instNode('n_inst_basalt', 'Inst_BasaltColumns', 'basalt_column.glb', true, 'assets/materials/rock_basalt.material'),
    ],
});

// Dedicated smooth water plane nodes wired with our custom animated StylizedWaterMaterial!
const waterPlaneNodes = waterFiles.map((wf) =>
    makeNode(`n_water_${wf.id}`, `Water_${wf.id}`, {
        position: { x: Number(wf.centerX.toFixed(2)), y: 0, z: Number(wf.centerZ.toFixed(2)) },
        components: [
            comp(`c_water_${wf.id}`, 'Mesh3D', {
                asset: `assets/models/ranch/terrain/water/${wf.filename}`,
                material: { path: 'assets/materials/stylized_water.material' },
                castShadows: false,
                receiveShadows: true,
            }),
        ],
    }),
);

// 360° distant mountain skirt + turquoise island ocean horizon (eliminates world edge drop-off!)
const horizonSkirtNode = makeNode('n_horizon_skirt', 'RanchHorizonSkirt', {
    position: { x: 0, y: 0, z: 0 },
    components: [
        comp('c_horizon_skirt', 'Mesh3D', {
            asset: 'assets/models/ranch/terrain/horizon_skirt.glb',
            castShadows: false,
            receiveShadows: false,
        }),
    ],
});

// Build 36 chunk Mesh3D nodes (`castShadows: false, receiveShadows: true` -> zero self-shadow acne!
// Shared `ranch_terrain.material` adds close-up 4-tap POM pebbles/fissures, triplanar cliff strata & micro-normals!)
const terrainChunkNodes = chunkFiles.map((cf) =>
    makeNode(`n_rchunk_${cf.cx}_${cf.cz}`, `TerrainChunk_${cf.cx}_${cf.cz}`, {
        position: { x: Number(cf.centerX.toFixed(2)), y: 0, z: Number(cf.centerZ.toFixed(2)) },
        components: [
            comp(`c_rchunk_${cf.cx}_${cf.cz}`, 'Mesh3D', {
                asset: `assets/models/ranch/terrain/${cf.filename}`,
                castShadows: false,
                receiveShadows: true,
                material: { path: 'assets/materials/ranch_terrain.material' },
            }),
        ],
    }),
);

// Place Homestead landmarks (Walk-in Safari Lodge, Open Drive-In Garage Bay, Holding Pad T1,
// Road-Gate Archway, Wing Barriers) + Warm Starter Editable Paddock built from modular pieces!
const yGate = world.sampleHeight(0, -490);
const yRockslide = world.sampleHeight(245, -276);
const yBridge = world.sampleHeight(-325, 118);
const yCalderaGate = world.sampleHeight(112, 290);

function boxCol(id, cx, cy, cz, sx, sy, sz, tag = 'default') {
    return comp(id, 'BoxCollider3D', {
        offset: { x: cx, y: cy, z: cz },
        size: { x: sx, y: sy, z: sz },
        surfaceTag: tag,
    });
}

// 1. Walk-In Safari Lodge with open South & North doorways + walkable floor & starter interior decor!
const lodgeX = -26, lodgeZ = -328, lodgeY = world.sampleHeight(lodgeX, lodgeZ);
const lodgeNode = makeNode('n_lodge', 'SafariLodge', {
    position: { x: lodgeX, y: lodgeY, z: lodgeZ },
    rotation: quatY(0.12),
    components: [
        comp('c_lodge_m', 'Mesh3D', { asset: 'assets/models/ranch/props/safari_lodge.glb', castShadows: true, receiveShadows: true }),
        // Walkable stone+plank interior & porch floor (y=0.40) + generous 0.20m entry steps (two smooth 20cm steps!)
        boxCol('c_lodge_fl', 0, 0.20, 1.3, 18.0, 0.40, 14.6, 'tarmac'),
        boxCol('c_lodge_step_s', 0, 0.10, -6.8, 5.2, 0.20, 1.8, 'tarmac'),
        boxCol('c_lodge_step_n', 0, 0.10, 9.1, 5.6, 0.20, 1.6, 'tarmac'),
        // Perimeter walls leaving 4.4m center South front door & North porch doorway 100% open to walk through!
        boxCol('c_lodge_w', -8.4, 2.7, -0.2, 0.5, 4.6, 10.8),
        boxCol('c_lodge_e', 8.4, 2.7, -0.2, 0.5, 4.6, 10.8),
        boxCol('c_lodge_sl', -5.4, 2.7, -5.6, 5.8, 4.6, 0.5),
        boxCol('c_lodge_sr', 5.4, 2.7, -5.6, 5.8, 4.6, 0.5),
        boxCol('c_lodge_nl', -5.4, 2.7, 5.2, 5.8, 4.6, 0.5),
        boxCol('c_lodge_nr', 5.4, 2.7, 5.2, 5.8, 4.6, 0.5),
    ],
    children: [
        // Starter cozy interior decor placed cleanly on the Lodge floor & desk!
        makeNode('n_dec_cycad_l', 'Decor_PottedCycad_L', {
            position: { x: -3.2, y: 0.40, z: -4.6 },
            components: [comp('c_dec_cl', 'Mesh3D', { asset: 'assets/models/ranch/decor/decor_potted_cycad.glb', castShadows: true, receiveShadows: true })],
        }),
        makeNode('n_dec_cycad_r', 'Decor_PottedCycad_R', {
            position: { x: 3.2, y: 0.40, z: -4.6 },
            components: [comp('c_dec_cr', 'Mesh3D', { asset: 'assets/models/ranch/decor/decor_potted_cycad.glb', castShadows: true, receiveShadows: true })],
        }),
        makeNode('n_dec_fossil', 'Decor_FossilPedestal', {
            position: { x: -7.2, y: 0.40, z: -3.9 },
            rotation: quatY(0.65),
            components: [comp('c_dec_fos', 'Mesh3D', { asset: 'assets/models/ranch/decor/decor_fossil_display.glb', castShadows: true, receiveShadows: true })],
        }),
        makeNode('n_dec_lantern', 'Decor_CampLantern', {
            position: { x: 6.45, y: 1.24, z: 2.95 },
            components: [comp('c_dec_lan', 'Mesh3D', { asset: 'assets/models/ranch/decor/decor_camp_lantern.glb', castShadows: true, receiveShadows: true })],
        }),
        makeNode('n_dec_plush', 'Decor_TrikePlush', {
            position: { x: -6.2, y: 1.19, z: 3.35 },
            rotation: quatY(2.55),
            components: [comp('c_dec_plu', 'Mesh3D', { asset: 'assets/models/ranch/decor/decor_dino_plush_trike.glb', castShadows: true, receiveShadows: true })],
        }),
    ],
});

// 2. Open Drive-In Safari Garage Bay (drive straight onto the glowing cyan service pad!)
const garX = 28, garZ = -326, garY = world.sampleHeight(garX, garZ);
const garageNode = makeNode('n_garage', 'SafariGarageBay', {
    position: { x: garX, y: garY, z: garZ },
    rotation: quatY(-0.14),
    components: [
        comp('c_gar_m', 'Mesh3D', { asset: 'assets/models/ranch/props/garage_bay.glb', castShadows: true, receiveShadows: true }),
        boxCol('c_gar_fl', 0, 0.12, 0, 14.0, 0.24, 16.0, 'tarmac'),
        boxCol('c_gar_e', 6.6, 3.2, 0, 0.6, 6.0, 15.2),
        boxCol('c_gar_b', 0, 3.2, -7.6, 13.6, 6.0, 0.6),
    ],
});

// 3. Tier-1 Upgradeable Holding / Quarantine Pad beside the Garage
const holdX = 54, holdZ = -298, holdY = world.sampleHeight(holdX, holdZ);
const holdingPadNode = makeNode('n_holding_pad', 'HoldingPad_Tier1', {
    position: { x: holdX, y: holdY, z: holdZ },
    components: [
        comp('c_holding_pad_m', 'Mesh3D', {
            asset: 'assets/models/ranch/props/holding_pad_t1.glb',
            castShadows: true,
            receiveShadows: true,
        }),
    ],
});

// 4. Warm Starter Editable Meadow Paddock (built from the EXACT same modular fence/gate/watering-hole pieces!)
//    Positioned on the flat Homestead North-West pasture (x = -68..-36, z = -290..-262, Y = 7.50m!)
const starterPaddockChildren = [];
let spId = 0;
function addStarterPiece(name, glbPath, x, z, yaw = 0, colSize = null) {
    spId++;
    const y = world.sampleHeight(x, z);
    const comps = [comp(`c_sp_${spId}_m`, 'Mesh3D', { asset: glbPath, castShadows: true, receiveShadows: true })];
    if (colSize) {
        comps.push(comp(`c_sp_${spId}_c`, 'BoxCollider3D', {
            offset: { x: 0, y: colSize[1] * 0.5, z: 0 },
            size: { x: colSize[0], y: colSize[1], z: colSize[2] },
            surfaceTag: 'default',
        }));
    }
    starterPaddockChildren.push(makeNode(`n_sp_${spId}`, name, { position: { x, y, z }, rotation: quatY(yaw), components: comps }));
}
// Build 28m x 24m rectangular timber paddock (-68..-40 in X, -286..-262 in Z) with 10m drivable Gate on East (+X) facing the road!
const px0 = -68, px1 = -40, pz0 = -286, pz1 = -262;
// 4 corner posts
for (const [cx, cz] of [[px0, pz0], [px1, pz0], [px1, pz1], [px0, pz1]]) {
    addStarterPiece('StarterPost', 'assets/models/ranch/build/fence_post_t1.glb', cx, cz, 0);
}
// South & North edges (7 x 4m walls = 28m)
for (let i = 0; i < 7; i++) {
    addStarterPiece(`StarterWallS_${i}`, 'assets/models/ranch/build/fence_wall_t1.glb', px0 + 2 + i * 4, pz0, 0, [4.0, 2.2, 0.3]);
    addStarterPiece(`StarterWallN_${i}`, 'assets/models/ranch/build/fence_wall_t1.glb', px0 + 2 + i * 4, pz1, 0, [4.0, 2.2, 0.3]);
}
// West edge (6 x 4m walls = 24m)
for (let i = 0; i < 6; i++) {
    addStarterPiece(`StarterWallW_${i}`, 'assets/models/ranch/build/fence_wall_t1.glb', px0, pz0 + 2 + i * 4, Math.PI * 0.5, [4.0, 2.2, 0.3]);
}
// East edge facing Homestead road: 2 walls + 10m Drivable Gate + 2 walls (7m + 10m + 7m = 24m!)
addStarterPiece('StarterWallE_0', 'assets/models/ranch/build/fence_wall_t1.glb', px1, pz0 + 2, Math.PI * 0.5, [4.0, 2.2, 0.3]);
addStarterPiece('StarterWallE_1', 'assets/models/ranch/build/fence_wall_t1.glb', px1, pz0 + 5.5, Math.PI * 0.5, [3.0, 2.2, 0.3]);
addStarterPiece('StarterGate_E', 'assets/models/ranch/build/fence_gate_t1.glb', px1, (pz0 + pz1) * 0.5, Math.PI * 0.5);
addStarterPiece('StarterWallE_2', 'assets/models/ranch/build/fence_wall_t1.glb', px1, pz1 - 5.5, Math.PI * 0.5, [3.0, 2.2, 0.3]);
addStarterPiece('StarterWallE_3', 'assets/models/ranch/build/fence_wall_t1.glb', px1, pz1 - 2, Math.PI * 0.5, [4.0, 2.2, 0.3]);
// Inside Starter Paddock: Small Watering Hole + Herbivore Feeder + Scratching Post!
addStarterPiece('StarterWateringHole', 'assets/models/ranch/build/watering_hole_s.glb', -58, -271, 0.3);
addStarterPiece('StarterFeeder', 'assets/models/ranch/build/feeder_herbivore.glb', -48, -278, -0.4, [3.2, 2.4, 1.7]);
addStarterPiece('StarterScratchPost', 'assets/models/ranch/build/enrichment_scratch_post.glb', -60, -280, 0.2, [1.2, 3.8, 1.2]);

const starterPaddockRoot = makeNode('n_starter_paddock', 'StarterPaddock_01', { children: starterPaddockChildren });

const landmarkNodes = [
    propNode('n_road_gate', 'RoadGateArchway', 'assets/models/ranch/props/road_gate_arch.glb', 0, yGate, -490, 0),
    lodgeNode,
    garageNode,
    propNode('n_barrier_mesa', 'Barrier_RedRockMesa', 'assets/models/ranch/props/barrier_rockslide.glb', 245, yRockslide, -276, 1.42, [12.5, 5.0, 5.5]),
    propNode('n_barrier_cypress', 'Barrier_CypressBridge', 'assets/models/ranch/props/barrier_broken_bridge.glb', -325, yBridge, 118, -0.92, [12.5, 3.0, 1.5]),
    propNode('n_barrier_caldera', 'Barrier_CalderaGate', 'assets/models/ranch/props/barrier_basalt_gate.glb', 112, yCalderaGate, 290, 0.34, [16.0, 8.5, 3.2]),
];

// Spawn Safari Rig & Player right on the Homestead Plateau road looking North across the 1.6km valley!
const spawnY = world.sampleHeight(0, -290);

// Preserve any live Editor tweaks to SceneSettings3D, RanchSkybox, and SunKeyLight across rebakes!
const existingRanchPath = path.join(projectRoot, 'assets', 'scenes', 'ranch.node');
let existingRanchScene = null;
if (fs.existsSync(existingRanchPath)) {
    try {
        existingRanchScene = JSON.parse(fs.readFileSync(existingRanchPath, 'utf8'));
    } catch {}
}
function findSavedComponentNode(nodes, compType, nodeName = null) {
    for (const n of (nodes || [])) {
        if (!nodeName || n.name === nodeName) {
            for (const c of (n.components || [])) {
                if (c.type === compType && c.fields) return { node: n, fields: c.fields };
            }
        }
        const sub = findSavedComponentNode(n.children, compType, nodeName);
        if (sub) return sub;
    }
    return null;
}

const ranchScene = {
    version: 1,
    roots: [
        makeNode('n_gm', 'GameManager', {
            components: [
                comp('c_gm', 'GameManager', {
                    playerManager: 'c_pm',
                    vehicleManager: 'c_vm',
                    dinoManager: 'c_dm',
                    worldManager: 'c_wm',
                    hud: 'c_hud',
                    actionRecorder: 'c_rec',
                }),
                comp('c_rec', 'ActionRecorder', {
                    autoRecord: true,
                    sampleHz: 10,
                    maxFrames: 2400,
                    maxEvents: 600,
                }),
            ],
            children: [
                makeNode('n_pm', 'PlayerManager', {
                    components: [
                        comp('c_pm', 'PlayerManager', {
                            playerPrefab: 'assets/prefabs/player/player.node',
                            playerInstance: 'n_player_inst',
                            mainCamera: 'c_cam',
                            startInVehicle: true,
                        }),
                    ],
                }),
                makeNode('n_vm', 'VehicleManager', {
                    components: [
                        comp('c_vm', 'VehicleManager', {
                            safariRigPrefab: 'assets/prefabs/vehicles/safari_rig.node',
                            safariRigInstance: 'n_rig_inst',
                        }),
                    ],
                }),
                makeNode('n_dm', 'DinoManager', {
                    components: [
                        comp('c_dm', 'DinoManager', {
                            velociraptorPrefab: 'assets/prefabs/dinos/velociraptor.node',
                            triceratopsPrefab: 'assets/prefabs/dinos/triceratops.node',
                            gallimimusPrefab: 'assets/prefabs/dinos/gallimimus.node',
                        }),
                    ],
                }),
                makeNode('n_wm', 'WorldManager', {
                    components: [
                        comp('c_wm', 'WorldManager', {
                            dropoffPadNode: 'n_holding_pad',
                            dropoffRadius: 8.5,
                            defaultHaulMode: 'lively',
                        }),
                    ],
                }),
                (() => {
                    // Default SceneSettings3D (n12) — matches current tuned UE5-grade lighting/SSGI/AO/ACES baseline
                    // and auto-preserves any live Editor tweaks saved in ranch.node!
                    const defaultFields = {
                        lightingQuality: 'inherit',
                        ambientColor: { x: 1, y: 1, z: 1, w: 1 },
                        ambientIntensity: 0.18,
                        skyLightMode: 'inherit',
                        skyLightIntensity: 1,
                        specularIblIntensity: 1,
                        skyLightSource: 'skybox',
                        skyZenithColor: { x: 0.28, y: 0.52, z: 0.92, w: 1 },
                        skyHorizonColor: { x: 0.72, y: 0.82, z: 0.94, w: 1 },
                        skyGroundColor: { x: 0.24, y: 0.21, z: 0.17, w: 1 },
                        multiBounceAo: 1,
                        backgroundMode: 'default',
                        backgroundColor: { x: 0, y: 0, z: 0, w: 1 },
                        fogMode: 'height',
                        fogColor: { x: 0.7, y: 0.75, z: 0.8, w: 1 },
                        fogNear: 1,
                        fogFar: 1000,
                        fogDensity: 0.0018,
                        fogHeight: 0,
                        fogHeightFalloff: 0.08,
                        fogMaxOpacity: 0.42,
                        fogStartDistance: 80,
                        fogInscatteringColor: { x: 1, y: 0.86, z: 0.65, w: 1 },
                        fogInscatteringExponent: 8,
                        fogInscatteringIntensity: 0.55,
                        toneMapping: 'aces',
                        toneMappingExposure: 1,
                        postProcessMode: 'inherit',
                        antiAliasing: 'inherit',
                        autoExposure: 'inherit',
                        autoExposureMinEv: -1.5,
                        autoExposureMaxEv: 2,
                        autoExposureSpeed: 2.5,
                        saturation: 1,
                        contrast: 1,
                        vignetteIntensity: 0,
                        ssrQuality: 'inherit',
                        ssrIntensity: 0.75,
                        ssrMaxDistance: 40,
                        ssgiQuality: 'inherit',
                        ssgiIntensity: 0.7,
                        ssgiRadius: 8,
                        bloomEnabled: 'inherit',
                        bloomThreshold: 0.8,
                        bloomSoftKnee: 0.5,
                        bloomIntensity: 0.25,
                        bloomRadius: 1,
                        aoQuality: 'inherit',
                        aoRadius: 1.6,
                        aoIntensity: 1,
                        aoBias: 0.03,
                        shadowMapSize: null,
                        shadowBias: null,
                        shadowNormalBias: null,
                        shadowIntensity: 1,
                        shadowRadius: 1,
                        shadowDistance: null,
                        shadowFit: 'inherit',
                        shadowQuality: 'inherit',
                        shadowCascades: null,
                        contactShadows: 'inherit',
                        contactShadowLength: 0.45,
                        contactShadowIntensity: 0.65,
                    };
                    const saved = existingRanchScene ? findSavedComponentNode(existingRanchScene.roots, 'SceneSettings3D') : null;
                    const fields = saved ? { ...defaultFields, ...saved.fields } : defaultFields;
                    return makeNode('n12', 'SceneSettings', {
                        components: [comp('c13', 'SceneSettings3D', fields)],
                    });
                })(),
            ],
        }),
        makeNode('n_hud', 'HudController', {
            renderSpace: 'screen',
            components: [comp('c_hud', 'GameHud', {})],
        }),
        (() => {
            const defaultSky = {
                drawOrder: 0,
                mode: 'procedural',
                exposure: 1.05,
                rotation: 0,
                positiveX: '',
                negativeX: '',
                positiveY: '',
                negativeY: '',
                positiveZ: '',
                negativeZ: '',
                sunSync: 'auto',
                cloudCoverage: 1,
                sunDirection: { x: 0.3594, y: 0.7938, z: -0.4906 },
                sunColor: { x: 1.0, y: 0.94, z: 0.80, w: 1.0 },
                sunIntensity: 1.25,
                skyTint: { x: 0.44, y: 0.74, z: 0.98, w: 1.0 },
                groundColor: { x: 0.42, y: 0.52, z: 0.36, w: 1.0 },
                horizonSharpness: 1.4,
                atmosphereThickness: 1.15,
                mieCoefficient: 0.005,
                mieDirectionalG: 0.8,
                rayleighCoefficient: 1.8,
                topColor: { x: 0.5, y: 0.7, z: 1.0, w: 1.0 },
                bottomColor: { x: 1.0, y: 1.0, z: 1.0, w: 1.0 },
                gradientExponent: 1,
                backgroundColor: { x: 0.5, y: 0.5, z: 0.5, w: 1.0 },
            };
            const savedSky = existingRanchScene ? findSavedComponentNode(existingRanchScene.roots, 'Skybox3D', 'RanchSkybox') : null;
            return makeNode('n_sky', 'RanchSkybox', {
                components: [comp('c_sky', 'Skybox3D', savedSky ? { ...defaultSky, ...savedSky.fields } : defaultSky)],
            });
        })(),
        makeNode('n_cam', 'MainCamera', {
            position: { x: 0, y: spawnY + 5.0, z: -302 },
            rotation: { x: 0.08, y: 0, z: 0, w: 0.9968 },
            components: [
                comp('c_cam', 'Camera', {
                    isMain: true,
                    orthographic: false,
                    verticalFov: 0.96,
                    near: 0.15,
                    far: 3400,
                    resizeMode: 'hor-plus',
                }),
                comp('c_chase', 'VehicleChaseCamera', {
                    followDistance: 7.8,
                    followHeight: 3.0,
                    lookAheadDistance: 4.6,
                    lookTargetHeight: 1.1,
                }),
            ],
        }),
        prefabNode('n_player_inst', 'Player', 'assets/prefabs/player/player.node', -4.5, spawnY + 1.0, -290),
        prefabNode('n_rig_inst', 'SafariRig', 'assets/prefabs/vehicles/safari_rig.node', 0.0, spawnY + 1.05, -290),
        holdingPadNode,
        makeNode('n_ranch_terrain', 'RanchTerrainRoot', {
            components: [
                comp('c_ranch_hf', 'HeightfieldCollider3D', {
                    dataAsset: 'assets/models/ranch/terrain/ranch_heightfield.bin',
                    rows: 289,
                    cols: 289,
                    cellSizeX: 1600 / 288,
                    cellSizeZ: 1600 / 288,
                    centered: true,
                    thickness: 4.0,
                    friction: 0.76,
                    surfaceTag: 'grass',
                }),
                comp('c_ranch_phys', 'RanchTerrainPhysics', {
                    heightfield: 'c_ranch_hf',
                }),
            ],
            children: terrainChunkNodes,
        }),
        horizonSkirtNode,
        makeNode('n_ranch_water', 'RanchWaterPlanes', { children: waterPlaneNodes }),
        makeNode('n_ranch_landmarks', 'RanchLandmarks', { children: landmarkNodes }),
        starterPaddockRoot,
        makeNode('n_ranch_build', 'RanchBuildSystem', {
            components: [
                comp('c_ranch_build', 'RanchBuildSystem', {
                    gridSnapMeters: 2.0,
                    postSnapRadius: 3.6,
                    walkAimDistance: 6.5,
                    dronePanSpeed: 42.0,
                    droneDefaultHeight: 34.0,
                }),
            ],
        }),
        instancedFoliageRoot,
        makeNode('n_ranch_shell_grass', 'RanchShellGrassCarpet', {
            components: [
                comp('c_shell_grass_mesh', 'InstancedMesh3D', {
                    asset: '',
                    castShadows: false,
                    receiveShadows: true,
                    material: { path: 'assets/materials/shell_grass.material' },
                }),
                comp('c_shell_grass', 'RanchShellGrass', {
                    maxGrassHeight: 0.62,
                    nearFadeEnd: 38.0,
                    fadeStart: 74.0,
                    fadeEnd: 94.0,
                    trampleRecoverySeconds: 4.5,
                    shellMesh: 'c_shell_grass_mesh',
                    midMesh: 'c_shell_grass_mid_mesh',
                }),
            ],
            children: [
                makeNode('n_ranch_grass_mid', 'RanchGrassMidRing', {
                    components: [
                        comp('c_shell_grass_mid_mesh', 'InstancedMesh3D', {
                            asset: '',
                            castShadows: false,
                            receiveShadows: true,
                            material: { path: 'assets/materials/shell_grass.material' },
                        }),
                    ],
                }),
            ],
        }),
        makeNode('n_ranch_foliage_hero', 'RanchHeroFoliage', { children: foliageNodes }),
        // Warm UE5-contrast directional sun with tight camera-fit shadows (preserves live Editor tweaks across rebakes!)
        (() => {
            const defaultSunFields = {
                lightType: 'directional',
                color: { x: 1.0, y: 0.95, z: 0.85, w: 1.0 },
                intensity: 2.85,
                range: 10,
                angle: 45,
                affectsAllLayers: true,
                castShadows: true,
                shadowMapSize: null,
                shadowBias: -0.0005,
                shadowNormalBias: 0.025,
                shadowIntensity: 1,
                shadowRadius: null,
                shadowDistance: null,
                shadowFit: 'camera',
                shadowQuality: 'pcf-soft',
                shadowCascades: null,
            };
            const savedSun = existingRanchScene ? findSavedComponentNode(existingRanchScene.roots, 'Light3D', 'SunKeyLight') : null;
            return makeNode('n_sun', 'SunKeyLight', {
                position: savedSun?.node?.position ?? { x: -40, y: 80, z: -40 },
                rotation: savedSun?.node?.rotation ?? { x: 0.42, y: -0.28, z: 0.14, w: 0.852 },
                components: [
                    comp('c_sun', 'Light3D', savedSun ? { ...defaultSunFields, ...savedSun.fields } : defaultSunFields),
                ],
            });
        })(),
    ],
};

const ranchScenePath = path.join(projectRoot, 'assets', 'scenes', 'ranch.node');
fs.mkdirSync(path.dirname(ranchScenePath), { recursive: true });
fs.writeFileSync(ranchScenePath, JSON.stringify(ranchScene, null, 2) + '\n', 'utf8');
console.log(`Wrote assets/scenes/ranch.node (${terrainChunkNodes.length} chunks, ${totalInstances} GPU-instanced foliage props + ${foliageNodes.length} hero prefabs, ${landmarkNodes.length} landmarks, spawnY=${spawnY.toFixed(2)})`);
