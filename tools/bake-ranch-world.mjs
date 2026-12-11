/**
 * Dino Frontier — Overhauled Ranch Valley 1.6km x 1.6km Baker (`tools/bake-ranch-world.mjs`)
 *
 * Bakes the lived-in, hand-crafted Ranch Valley (`assets/scenes/ranch.node`):
 *   - 36 chunked stylized POM terrain `.glb`s (6x6 grid = 1,600m x 1,600m) + 289x289 GTHF heightfield
 *   - Smooth FBM noise-warped biome blending (ZERO harsh diagonal seams!)
 *   - THREE distinct natural wing frontiers (NO copy-paste mountains!):
 *       1. East (Red-Rock Mesa): Terracotta cliff `ridgeWalls` + canyon pass (`Barrier_RedRockMesa`)
 *       2. West (Cypress Basin): Wide deep unfordable Cypress River Moat + Mangrove/Willow root banks (`Barrier_CypressBridge`)
 *       3. North (Pine Highland): Dense interlocking Alpine Pine & Drooping Spruce `treeWalls` + Ranger Gatehouse (`Barrier_CalderaGate`) — ZERO REDWOODS!
 *   - Continuous cascading waterway: Pine Highland Spring -> Meadow Creek + Footbridge -> Deep River Moat -> Cypress Lagoon
 *   - Lived-in Homestead Yard: packed gravel apron, Welcome Arch + glowing lanterns, spinning Windmill, Stone Campfire + warm glow, Supply Kits, Trail Signpost, and complete wing loop roads!
 *   - 20+ species native GTIN GPU-instanced multi-layer flora & geology kit (`assets/models/world/flora/*.glb`)
 *
 * Usage:
 *   node dino-frontier/tools/bake-ranch-world.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bakeChunkedWorld } from './world-terrain-gen.mjs';
import { scatterWorldFlora } from './world-flora-scatter.mjs';
import { SkinnedGlbBuilder, validateGlbsWithGate } from './glb-sculpt.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const gateEngineDir = path.resolve(projectRoot, '..', 'gate-engine');

// ============================================================================
// 1. Overhauled 1.6 km x 1.6 km Ranch Valley Specification
// ============================================================================

const RANCH_SPEC = {
    name: 'Dino Frontier Ranch Valley',
    assetPrefix: 'ranch',
    tsPrefix: 'RANCH',
    seed: 9123,
    worldSize: 1600,
    chunkGrid: 6,
    vertsPerChunk: 49,
    texSize: 256,
    defaultBiome: 'meadow',
    defaultWing: 'creek_meadow',
    hillAmp: 13.5,

    rim: {
        startRatio: 0.76,
        maxHeight: 70,
        terraceStep: 9.0,
    },

    // Smooth noise-warped biome regions aligned naturally with each wing frontier!
    biomeZones: [
        { cx: 0,    cz: -335, rx: 245, rz: 225, biome: 'homestead',     wing: 'homestead',       priority: 1.2 },
        { cx: -35,  cz: 35,   rx: 320, rz: 270, biome: 'meadow',        wing: 'creek_meadow',    priority: 1.0 },
        { cx: 485,  cz: -95,  rx: 275, rz: 345, biome: 'red_rock',      wing: 'red_rock_mesa',   priority: 1.35 },
        { cx: -515, cz: 225,  rx: 255, rz: 315, biome: 'cypress',       wing: 'cypress_basin',   priority: 1.35 },
        { cx: 115,  cz: 515,  rx: 430, rz: 220, biome: 'pine_highland', wing: 'caldera_paddock', priority: 1.30 },
    ],

    // Packed cobble/gravel aprons making the Homestead Yard feel lived-in & connected!
    aprons: [
        { cx: 0,   cz: -322, rx: 46, rz: 32, rot: 0.0 },
        { cx: 46,  cz: -306, rx: 24, rz: 22, rot: 0.15 },
        { cx: -30, cz: -308, rx: 22, rz: 18, rot: -0.1 },
    ],

    // Broad organic buildable pasture terraces (Homestead Plateau preserved 100% at y=7.5m with soft organic slope!)
    terraces: [
        { id: 'homestead_core', wing: 'homestead', biome: 'homestead', cx: 0, cz: -310, rx: 145, rz: 125, elevation: 7.5, shape: 'ellipse', flatInnerRatio: 0.72, blendMeters: 74, organicAmp: 0.14 },
        { id: 'homestead_gate_approach', wing: 'homestead', biome: 'homestead', cx: 0, cz: -495, rx: 70, rz: 65, elevation: 7.5, shape: 'ellipse', flatInnerRatio: 0.70, blendMeters: 52, organicAmp: 0.12 },

        // Wing 1: Sunlit Creek Meadow (gentle rolling +2.2m elevation so Homestead drop & creek banks feel natural!)
        { id: 'meadow_west',   wing: 'creek_meadow', biome: 'meadow', cx: -185, cz: 15,  rx: 115, rz: 115, elevation: 2.2, flatInnerRatio: 0.70, blendMeters: 44, organicAmp: 0.15 },
        { id: 'meadow_center', wing: 'creek_meadow', biome: 'meadow', cx: 85,   cz: 55,  rx: 125, rz: 110, elevation: 2.2, flatInnerRatio: 0.70, blendMeters: 44, organicAmp: 0.15 },
        { id: 'meadow_north',  wing: 'creek_meadow', biome: 'meadow', cx: -60,  cz: 195, rx: 125, rz: 90,  elevation: 2.4, flatInnerRatio: 0.68, blendMeters: 42, organicAmp: 0.15 },

        // Wing 2: Red-Rock Upper Mesa (elevated +18.5m terracotta plateau 100% enclosed behind East Cliff Wall!)
        { id: 'mesa_bench', wing: 'red_rock_mesa', biome: 'red_rock', cx: 340, cz: -260, rx: 95,  rz: 85,  elevation: 13.0, flatInnerRatio: 0.68, blendMeters: 38, organicAmp: 0.14 },
        { id: 'mesa_main',  wing: 'red_rock_mesa', biome: 'red_rock', cx: 475, cz: -35,  rx: 170, rz: 195, elevation: 19.5, flatInnerRatio: 0.74, blendMeters: 44, organicAmp: 0.14 },

        // Wing 3: Misty Cypress Basin (low lush +0.4m mossy flats 100% enclosed behind Deep Cypress River Moat!)
        { id: 'cypress_south', wing: 'cypress_basin', biome: 'cypress', cx: -495, cz: 145, rx: 145, rz: 120, elevation: 0.4, flatInnerRatio: 0.70, blendMeters: 44, organicAmp: 0.16 },
        { id: 'cypress_north', wing: 'cypress_basin', biome: 'cypress', cx: -480, cz: 375, rx: 155, rz: 120, elevation: 0.2, flatInnerRatio: 0.72, blendMeters: 44, organicAmp: 0.16 },

        // Wing 4: Pine Highland Mega-Paddock (organic undulating +5.2m alpine sanctuary 100% enclosed behind Pine Tree-Wall!)
        { id: 'pine_mega', wing: 'caldera_paddock', biome: 'pine_highland', cx: 115, cz: 495, rx: 245, rz: 155, elevation: 5.2, shape: 'ellipse', flatInnerRatio: 0.68, blendMeters: 68, organicAmp: 0.16 },
    ],

    // No artificial circular ring-mounds — let natural FBM hills & distinct wing frontiers frame every sightline!
    ridges: [],

    // FRONTIER 1 (EAST): Terracotta Cliff Wall encircling the ENTIRE Red-Rock Mesa from South-East Rim to East Rim!
    ridgeWalls: [
        {
            id: 'east_redrock_cliff',
            width: 58,
            height: 30,
            step: 6.5,
            points: [
                [230, -720], [234, -560], [238, -390], [242, -268], [246, -130], [258, 35], [285, 175], [335, 290], [490, 315], [730, 330],
            ],
            // Tight dramatic canyon road pass right at Barrier_RedRockMesa (hugs the 10.5m road tightly!)
            passes: [{ x: 242, z: -268, radius: 11, blend: 12 }],
        },
    ],

    // FRONTIER 3 (NORTH): Thick Interlocking Alpine Pine & Drooping Spruce Tree-Wall SEALING the entire Pine Highland!
    // Runs continuously from the West Cypress River Moat (-315, 320) across the Pine Gatehouse (112, 302) to the East Cliff Wall (355, 298),
    // AND wraps along the East flank (355, 298 -> 415, 480 -> 450, 720) right into the North-East Outer Rim! ZERO REDWOODS!
    treeWalls: [
        {
            id: 'north_pine_treewall',
            width: 30,
            colliderThickness: 12.0,
            spacing: 5.0,
            rows: [-12.0, -7.0, -2.0, 3.0, 8.0, 13.0],
            species: ['alpine_pine', 'drooping_spruce'],
            scaleMin: 1.05,
            scaleMax: 1.65,
            points: [
                [-325, 325], [-210, 320], [-95, 314], [18, 308], [112, 302], [215, 298], [320, 296], [368, 315], [405, 455], [435, 610], [455, 735],
            ],
            // Tight road gap hugged right up against the two stone piers of PineHighlandGatehouse!
            passes: [{ x: 112, z: 302, radius: 7.4 }],
        },
    ],

    // Complete connected road network (loop roads in EVERY wing — zero dead-end stubs!)
    roads: [
        {
            id: 'homestead_entry',
            width: 11.5, shoulder: 4.5, surface: 'dirt', smoothPasses: 12,
            startY: 7.5, endY: 7.5,
            points: [[0, -520], [0, -430], [0, -340], [0, -245]],
        },
        {
            id: 'meadow_loop',
            width: 10.5, shoulder: 4.5, surface: 'dirt', smoothPasses: 16,
            points: [
                [0, -245], [-65, -165], [-145, -75], [-195, 25],
                [-165, 145], [-60, 225], [65, 195], [145, 85],
                [130, -45], [65, -165], [0, -245],
            ],
        },
        {
            id: 'mesa_climb_loop',
            width: 10.5, shoulder: 4.5, surface: 'dirt', smoothPasses: 18,
            startY: 7.5,
            points: [
                [65, -295], [160, -280], [242, -268], [335, -245],
                [425, -180], [495, -80], [515, 45], [455, 110],
                [385, 30], [385, -105], [335, -245],
            ],
        },
        {
            id: 'cypress_loop',
            width: 9.5, shoulder: 4.5, surface: 'dirt', smoothPasses: 16,
            startY: 2.2,
            points: [
                [-195, 55], [-265, 88], [-325, 118], [-395, 165],
                [-435, 265], [-435, 375], [-525, 415], [-575, 305],
                [-560, 175], [-475, 118], [-395, 165],
            ],
        },
        {
            id: 'pine_highland_loop',
            width: 11.0, shoulder: 4.5, surface: 'dirt', smoothPasses: 16,
            startY: 2.4,
            points: [
                [65, 195], [95, 255], [112, 302], [135, 395],
                [225, 445], [275, 515], [185, 575], [45, 555],
                [-35, 470], [45, 405], [135, 395],
            ],
        },
    ],

    // Continuous Sparkling Cascading Waterway + FRONTIER 2 (WEST): Full-Encircling Deep Cypress River Moat!
    // Runs all the way from the West Outer Rim (-735, -140) around Cypress Basin up into the North Outer Rim (-245, 735) — 100% SEALED!
    waterways: [
        // 1. Pine Highland Headwaters Spring Pond (high bright turquoise spring at +3.9m!)
        {
            id: 'pine_spring',
            cx: 215, cz: 510, rx: 38, rz: 30, depth: 2.4, waterY: 3.95, lilyCount: 16,
        },
        // 2. Cascading Highland Stream sloping cleanly West of PineHighlandGatehouse (112, 302) -> Meadow Pond!
        {
            id: 'highland_cascade',
            width: 13, depth: 1.9, waterYStart: 3.85, waterYEnd: 0.85, bankSpan: 11.0, bankHeight: 0.75, allowFord: true,
            points: [[185, 480], [95, 395], [42, 295], [22, 195], [8, 125], [-15, 65]],
        },
        // 3. Sunlit Meadow Pond (central watering bowl at +0.85m!)
        {
            id: 'meadow_pond',
            cx: -35, cz: 55, rx: 34, rz: 26, depth: 2.6, waterY: 0.85, lilyCount: 22,
        },
        // 4. Sunlit Creek flowing West from Meadow Pond (+0.85m) -> Deep Cypress River Moat (-0.95m)!
        {
            id: 'sunlit_creek',
            width: 15, depth: 2.1, waterYStart: 0.85, waterYEnd: -0.95, bankSpan: 12.0, bankHeight: 0.75, allowFord: true,
            points: [[-58, 42], [-98, -14], [-165, 10], [-230, 58], [-312, 95]],
        },
        // 5. FRONTIER 2 (WEST): Full-Encircling Deep Unfordable Cypress River Moat (West Rim -> North Rim, 100% sealed!)
        {
            id: 'cypress_river_moat',
            width: 30, depth: 3.6, waterY: -0.95, bankSteepness: true, bankSpan: 14.0, bankHeight: 0.95, allowFord: false, mangroveBank: true,
            points: [
                [-735, -145], [-555, -135], [-380, -100], [-312, -15],
                [-322, 118], [-318, 250], [-298, 385], [-268, 535], [-245, 735],
            ],
        },
        // 6. Misty Cypress Lagoon (connected right beside the River Moat!)
        {
            id: 'cypress_lagoon',
            cx: -488, cz: 265, rx: 58, rz: 44, depth: 2.5, waterY: -0.95, lilyCount: 36,
        },
    ],
};

// ============================================================================
// 2. Bake Road-Gate & Wing Lock Barriers (Clean Multi-Material GLBs)
// ============================================================================

const RANCH_PROP_PALETTE = {
    TimberWarm: { baseColor: [0.56, 0.37, 0.21, 1.0], metallic: 0.0, roughness: 0.80 },
    TimberDark: { baseColor: [0.34, 0.22, 0.13, 1.0], metallic: 0.0, roughness: 0.82 },
    StoneWarm:  { baseColor: [0.64, 0.58, 0.49, 1.0], metallic: 0.0, roughness: 0.88 },
    RedRock:    { baseColor: [0.76, 0.41, 0.26, 1.0], metallic: 0.0, roughness: 0.86 },
    RoofTeal:   { baseColor: [0.16, 0.58, 0.60, 1.0], metallic: 0.08, roughness: 0.55 },
    BeaconGlow: { baseColor: [0.42, 0.94, 0.98, 1.0], metallic: 0.0, roughness: 0.20, emissive: [0.28, 0.86, 0.94] },
    WarnAmber:  { baseColor: [0.96, 0.66, 0.16, 1.0], metallic: 0.05, roughness: 0.35, emissive: [0.72, 0.44, 0.06] },
};

function addBox(b, mat, cx, cy, cz, sx, sy, sz) {
    const x0 = cx - sx * 0.5, x1 = cx + sx * 0.5;
    const y0 = cy - sy * 0.5, y1 = cy + sy * 0.5;
    const z0 = cz - sz * 0.5, z1 = cz + sz * 0.5;
    b.addQuad(mat, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]);
    b.addQuad(mat, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
    b.addQuad(mat, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    b.addQuad(mat, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    b.addQuad(mat, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
    b.addQuad(mat, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
}

function bakeRanchBarrierProps(propDir) {
    fs.mkdirSync(propDir, { recursive: true });
    const outFiles = [];

    // 1. Road-Gate Archway (South Expedition Departure Gate)
    {
        const b = new SkinnedGlbBuilder('RoadGateArch', RANCH_PROP_PALETTE);
        for (const sx of [-1, 1]) {
            addBox(b, 'StoneWarm', sx * 8.2, 1.6, 0, 2.8, 3.2, 2.8);
            addBox(b, 'TimberDark', sx * 8.2, 5.4, 0, 1.5, 4.6, 1.5);
            addBox(b, 'BeaconGlow', sx * 8.2, 8.1, 0, 1.1, 0.9, 1.1);
            addBox(b, 'RoofTeal', sx * 8.2, 8.8, 0, 1.9, 0.5, 1.9);
        }
        addBox(b, 'TimberWarm', 0, 7.2, 0, 17.8, 1.3, 1.3);
        addBox(b, 'RoofTeal', 0, 8.2, 0, 19.2, 0.65, 2.2);
        addBox(b, 'BeaconGlow', 0, 7.2, 0.68, 10.0, 0.35, 0.14);
        addBox(b, 'BeaconGlow', 0, 7.2, -0.68, 10.0, 0.35, 0.14);
        const f = path.join(propDir, 'road_gate_arch.glb');
        fs.writeFileSync(f, b.toGlbBuffer());
        outFiles.push(f);
    }

    // 2. Wing 2 Canyon Rockslide Barrier (24m wide bank-to-bank jagged stratified red-rock landslide + timber hazard barricade!)
    {
        const b = new SkinnedGlbBuilder('BarrierRockslide', RANCH_PROP_PALETTE);
        const addFacetRock = (mat, cx, cy, cz, rx, ry, rz, seed) => {
            const segs = 7, rings = 4;
            const lats = [-0.55, -0.10, 0.35, 0.78];
            const pts = [];
            for (let r = 0; r < rings; r++) {
                const phi = lats[r];
                const cp = Math.cos(phi), sp = Math.sin(phi);
                const row = [];
                for (let i = 0; i < segs; i++) {
                    const a = (i / segs) * Math.PI * 2 + seed * 0.4;
                    const jag = 0.76 + 0.42 * Math.abs(Math.sin(i * 2.7 + r * 3.1 + seed * 5.3));
                    row.push([cx + Math.cos(a) * cp * rx * jag, cy + sp * ry * (0.85 + 0.25 * Math.cos(i + seed)), cz + Math.sin(a) * cp * rz * jag]);
                }
                pts.push(row);
            }
            const bot = [cx, cy - ry * 0.65, cz], top = [cx, cy + ry * 0.92, cz];
            for (let i = 0; i < segs; i++) {
                const j = (i + 1) % segs;
                b.addTri(mat, bot, pts[0][i], pts[0][j]);
                for (let r = 0; r < rings - 1; r++) b.addQuad(mat, pts[r][j], pts[r][i], pts[r + 1][i], pts[r + 1][j]);
                b.addTri(mat, top, pts[rings - 1][j], pts[rings - 1][i]);
            }
        };
        // Jagged stratified rockslide wall stretching 23m wall-to-wall across the canyon pass!
        const rocks = [
            ['RedRock',   -9.8, 2.4,  0.4, 3.6, 3.4, 3.2, 1.1],
            ['RedRock',   -6.2, 3.1, -0.8, 3.8, 3.9, 3.4, 2.3],
            ['StoneWarm', -3.2, 2.0,  1.2, 2.9, 2.5, 2.8, 3.7],
            ['RedRock',    0.2, 3.6, -0.4, 4.2, 4.4, 3.6, 4.9],
            ['RedRock',    4.0, 2.8,  0.6, 3.6, 3.5, 3.2, 6.2],
            ['StoneWarm',  7.4, 2.4, -0.7, 3.4, 3.0, 3.0, 7.5],
            ['RedRock',   10.2, 2.2,  0.5, 3.5, 3.2, 3.1, 8.8],
            // Foreground tumbled scree & fallen canyon slabs
            ['StoneWarm', -7.5, 1.1,  3.0, 2.2, 1.4, 2.0, 9.4],
            ['RedRock',   -2.4, 1.2,  3.4, 2.5, 1.5, 2.2, 10.7],
            ['StoneWarm',  2.6, 1.1,  3.2, 2.4, 1.4, 2.1, 11.9],
            ['RedRock',    6.8, 1.0,  2.8, 2.2, 1.3, 1.9, 13.1],
        ];
        for (const rk of rocks) addFacetRock(...rk);
        // Sturdy timber hazard barricade & glowing amber warning beacons in front of the rockslide
        for (const sx of [-5.8, -1.9, 1.9, 5.8]) {
            addBox(b, 'TimberDark', sx, 1.1, 5.1, 0.36, 2.2, 0.36);
        }
        addBox(b, 'TimberWarm', 0, 1.65, 5.3, 12.6, 0.42, 0.18);
        addBox(b, 'WarnAmber', -3.8, 1.65, 5.42, 2.4, 0.28, 0.08);
        addBox(b, 'WarnAmber',  3.8, 1.65, 5.42, 2.4, 0.28, 0.08);
        for (const sx of [-5.8, 5.8]) addBox(b, 'WarnAmber', sx, 2.35, 5.1, 0.48, 0.42, 0.48);
        const f = path.join(propDir, 'barrier_rockslide.glb');
        fs.writeFileSync(f, b.toGlbBuffer());
        outFiles.push(f);
    }

    // 3. Wing 3 Broken River-Moat Bridge Barricade
    {
        const b = new SkinnedGlbBuilder('BarrierBrokenBridge', RANCH_PROP_PALETTE);
        for (const sx of [-5.8, -1.9, 1.9, 5.8]) {
            addBox(b, 'TimberDark', sx, 1.4, 0, 0.55, 2.8, 0.55);
        }
        addBox(b, 'TimberWarm', 0, 1.85, 0.35, 12.8, 0.48, 0.24);
        addBox(b, 'TimberWarm', 0, 0.95, 0.35, 12.8, 0.48, 0.24);
        addBox(b, 'WarnAmber', -3.6, 1.85, 0.52, 2.2, 0.32, 0.10);
        addBox(b, 'WarnAmber', 3.6, 1.85, 0.52, 2.2, 0.32, 0.10);
        const f = path.join(propDir, 'barrier_broken_bridge.glb');
        fs.writeFileSync(f, b.toGlbBuffer());
        outFiles.push(f);
    }

    return outFiles;
}

// ============================================================================
// 3. Execute Terrain + 24-Piece Multi-Layer Flora Bake & Assemble `ranch.node`
// ============================================================================

const terrainOutDir = path.join(projectRoot, 'assets', 'models', 'ranch', 'terrain');
const instOutDir = path.join(projectRoot, 'assets', 'models', 'ranch', 'instanced');
const propOutDir = path.join(projectRoot, 'assets', 'models', 'ranch', 'props');
const dataTsPath = path.join(projectRoot, 'assets', 'scripts', 'world', 'ranch_terrain_data.ts');

const { world, chunkFiles, waterFiles, horizonPath, treeWallColliders } = bakeChunkedWorld(RANCH_SPEC, terrainOutDir, dataTsPath);

// Hand-placed hero Homestead & scenic landmark trees framing key vistas!
const heroFloraProps = [
    // Iconic Ancient Baobab overlooking the Homestead courtyard on the West hill!
    { key: 'baobab_ancient', x: -78, z: -332, yaw: 0.4, scale: 1.18 },
    // Welcoming Safari Acacias flanking the Welcome Arch & Starter Paddock!
    { key: 'safari_acacia',  x: -24, z: -368, yaw: 1.1, scale: 1.15 },
    { key: 'safari_acacia',  x:  26, z: -364, yaw: 2.8, scale: 1.10 },
    { key: 'safari_acacia',  x:  62, z: -268, yaw: 0.7, scale: 1.25 },
    { key: 'cycad_palm',     x: -41, z: -330, yaw: 0.2, scale: 1.15 },
    { key: 'cycad_palm',     x:  15, z: -342, yaw: 1.8, scale: 1.10 },
    { key: 'cycad_palm',     x: -14, z: -344, yaw: 3.1, scale: 1.05 },
    { key: 'mossy_boulder',  x: -44, z: -312, yaw: 0.5, scale: 1.25 },
    { key: 'mossy_boulder',  x:  44, z: -346, yaw: 2.1, scale: 1.35 },
    // Scenic Meadow Pond framing boulders & fallen mossy log
    { key: 'fallen_mossy_log', x: -64, z: 72, yaw: 0.85, scale: 1.15 },
    { key: 'baobab_ancient',   x:  18, z: 86, yaw: 1.7,  scale: 1.12 },
    // Seal BOTH sides of PineHighlandGatehouse (112, 302, yaw 0.24) flush into the dense Pine Tree-Wall!
    { key: 'drooping_spruce',  x: 103.8, z: 304.2, yaw: 0.4, scale: 1.38 },
    { key: 'alpine_pine',      x:  99.5, z: 305.5, yaw: 1.9, scale: 1.45 },
    { key: 'drooping_spruce',  x: 102.2, z: 299.2, yaw: 3.1, scale: 1.32 },
    { key: 'mossy_boulder',    x: 103.5, z: 301.8, yaw: 0.7, scale: 1.55 },
    { key: 'drooping_spruce',  x: 120.2, z: 299.8, yaw: 2.2, scale: 1.38 },
    { key: 'alpine_pine',      x: 124.5, z: 298.6, yaw: 4.1, scale: 1.48 },
    { key: 'drooping_spruce',  x: 121.6, z: 304.5, yaw: 0.8, scale: 1.32 },
    { key: 'mossy_boulder',    x: 120.4, z: 301.4, yaw: 2.5, scale: 1.55 },
];

const { activeLayers: floraLayers, grandTotal: totalFloraInstances } = scatterWorldFlora(
    world,
    {
        mode: 'ranch',
        scatterAttempts: 13500,
        heroProps: heroFloraProps,
        clearZones: [
            // Homestead Yard (Lodge, Garage, Campfire, Holding Pad, Windmill)
            { cx: 0, cz: -315, radius: 66 },
            { cx: 56, cz: -352, radius: 14 }, // Windmill pad
            { cx: 0, cz: -372, radius: 14 },  // Welcome Arch
            { cx: 0, cz: -490, radius: 34 },  // Road Gate
            // Starter Paddock exact bounds
            { box: true, x0: -74, x1: -34, z0: -292, z1: -256 },
            // Wing barriers & footbridge (keep gatehouse clearZone tight so pine wall seals right against the stone piers!)
            { cx: 242, cz: -268, radius: 14 },
            { cx: -322, cz: 118, radius: 22 },
            { cx: 112, cz: 302, radius: 7.4 },
            { cx: -98, cz: -14, radius: 14 },
        ],
    },
    instOutDir,
    'assets/models/ranch/instanced',
);

const propGlbs = bakeRanchBarrierProps(propOutDir);
await validateGlbsWithGate(gateEngineDir, path.join(projectRoot, '.cache', 'glb-validate'), [
    ...propGlbs,
    path.join(terrainOutDir, 'chunk_2_2.glb'),
    path.join(terrainOutDir, 'water', 'water_sunlit_creek.glb'),
    path.join(terrainOutDir, 'water', 'water_cypress_river_moat.glb'),
    horizonPath,
]);

// ============================================================================
// 4. Scene Graph Helpers & Assembly
// ============================================================================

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
function propNode(id, name, glbPath, x, y, z, yaw = 0, colliderBox = null, children = []) {
    const comps = [comp(`c_${id}_m`, 'Mesh3D', { asset: glbPath, castShadows: true, receiveShadows: true })];
    if (colliderBox) {
        comps.push(comp(`c_${id}_c`, 'BoxCollider3D', {
            offset: { x: 0, y: colliderBox[1] * 0.5, z: 0 },
            size: { x: colliderBox[0], y: colliderBox[1], z: colliderBox[2] },
            surfaceTag: 'default',
        }));
    }
    return makeNode(id, name, { position: { x, y, z }, rotation: quatY(yaw), components: comps, children });
}
function boxCol(id, cx, cy, cz, sx, sy, sz, tag = 'default') {
    return comp(id, 'BoxCollider3D', {
        offset: { x: cx, y: cy, z: cz },
        size: { x: sx, y: sy, z: sz },
        surfaceTag: tag,
    });
}

// Native GTIN InstancedMesh3D layers for all active flora & geology species!
const floraLayerNodes = floraLayers.map((fl) => {
    const fields = {
        asset: fl.asset,
        dataAsset: fl.dataAsset,
        castShadows: fl.castShadows,
        receiveShadows: true,
    };
    if (fl.material) fields.material = { path: fl.material };
    return makeNode(`n_flora_${fl.key}`, `Flora_${fl.key}`, {
        components: [comp(`c_flora_${fl.key}`, 'InstancedMesh3D', fields)],
    });
});

// Hidden trunk-belt BoxCollider3D segments along the Pine Highland Tree-Wall (blocks bypass off-road!)
const treeWallColNodes = treeWallColliders.map((seg, i) =>
    makeNode(`n_twc_${i}`, `TreeWallCol_${seg.id}`, {
        position: { x: Number(seg.x.toFixed(2)), y: Number(seg.y.toFixed(2)), z: Number(seg.z.toFixed(2)) },
        rotation: quatY(seg.yaw),
        components: [boxCol(`c_twc_${i}`, 0, 0, 0, seg.sx, seg.sy, seg.sz)],
    }),
);

// Water planes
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

const horizonSkirtNode = makeNode('n_horizon_skirt', 'RanchHorizonSkirt', {
    components: [comp('c_horizon_skirt', 'Mesh3D', { asset: 'assets/models/ranch/terrain/horizon_skirt.glb', castShadows: false, receiveShadows: false })],
});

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

// 1. Walk-In Safari Lodge (exact saved coordinates!)
const lodgeX = -26, lodgeZ = -328, lodgeY = world.sampleHeight(lodgeX, lodgeZ);
const lodgeNode = makeNode('n_lodge', 'SafariLodge', {
    position: { x: lodgeX, y: lodgeY, z: lodgeZ },
    rotation: quatY(0.12),
    components: [
        comp('c_lodge_m', 'Mesh3D', { asset: 'assets/models/ranch/props/safari_lodge.glb', castShadows: true, receiveShadows: true }),
        boxCol('c_lodge_fl', 0, 0.20, 1.3, 18.0, 0.40, 14.6, 'tarmac'),
        boxCol('c_lodge_step_s', 0, 0.10, -6.8, 5.2, 0.20, 1.8, 'tarmac'),
        boxCol('c_lodge_step_n', 0, 0.10, 9.1, 5.6, 0.20, 1.6, 'tarmac'),
        boxCol('c_lodge_w', -8.4, 2.7, -0.2, 0.5, 4.6, 10.8),
        boxCol('c_lodge_e', 8.4, 2.7, -0.2, 0.5, 4.6, 10.8),
        boxCol('c_lodge_sl', -5.4, 2.7, -5.6, 5.8, 4.6, 0.5),
        boxCol('c_lodge_sr', 5.4, 2.7, -5.6, 5.8, 4.6, 0.5),
        boxCol('c_lodge_nl', -5.4, 2.7, 5.2, 5.8, 4.6, 0.5),
        boxCol('c_lodge_nr', 5.4, 2.7, 5.2, 5.8, 4.6, 0.5),
    ],
    children: [
        makeNode('n_dec_cycad_l', 'Decor_PottedCycad_L', { position: { x: -3.2, y: 0.40, z: -4.6 }, components: [comp('c_dec_cl', 'Mesh3D', { asset: 'assets/models/ranch/decor/decor_potted_cycad.glb', castShadows: true, receiveShadows: true })] }),
        makeNode('n_dec_cycad_r', 'Decor_PottedCycad_R', { position: { x: 3.2, y: 0.40, z: -4.6 }, components: [comp('c_dec_cr', 'Mesh3D', { asset: 'assets/models/ranch/decor/decor_potted_cycad.glb', castShadows: true, receiveShadows: true })] }),
        makeNode('n_dec_fossil', 'Decor_FossilPedestal', { position: { x: -7.2, y: 0.40, z: -3.9 }, rotation: quatY(0.65), components: [comp('c_dec_fos', 'Mesh3D', { asset: 'assets/models/ranch/decor/decor_fossil_display.glb', castShadows: true, receiveShadows: true })] }),
        makeNode('n_dec_lantern', 'Decor_CampLantern', { position: { x: 6.45, y: 1.24, z: 2.95 }, components: [comp('c_dec_lan', 'Mesh3D', { asset: 'assets/models/ranch/decor/decor_camp_lantern.glb', castShadows: true, receiveShadows: true })] }),
        makeNode('n_dec_plush', 'Decor_TrikePlush', { position: { x: -6.2, y: 1.19, z: 3.35 }, rotation: quatY(2.55), components: [comp('c_dec_plu', 'Mesh3D', { asset: 'assets/models/ranch/decor/decor_dino_plush_trike.glb', castShadows: true, receiveShadows: true })] }),
    ],
});

// 2. Open Drive-In Safari Garage Bay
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

// 3. Holding Pad Tier 1
const holdX = 54, holdZ = -298, holdY = world.sampleHeight(holdX, holdZ);
const holdingPadNode = makeNode('n_holding_pad', 'HoldingPad_Tier1', {
    position: { x: holdX, y: holdY, z: holdZ },
    components: [comp('c_holding_pad_m', 'Mesh3D', { asset: 'assets/models/ranch/props/holding_pad_t1.glb', castShadows: true, receiveShadows: true })],
});

// 4. Lived-In Homestead Yard Hero Landmarks (Windmill + Spinner, Welcome Arch + Lantern Lights, Campfire, Supplies, Signpost, Footbridge!)
const yWindmill = world.sampleHeight(56, -352);
const windmillNode = propNode(
    'n_homestead_windmill', 'HomesteadWindmill', 'assets/models/world/landmarks/homestead_windmill.glb',
    56, yWindmill, -352, -0.45, [3.6, 10.6, 3.6],
    [
        makeNode('n_windmill_rotor', 'HomesteadWindmillBlades', {
            position: { x: 0, y: 11.15, z: 1.05 },
            components: [
                comp('c_windmill_blades_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/homestead_windmill_blades.glb', castShadows: true, receiveShadows: true }),
                comp('c_windmill_spin', 'WindmillSpinner', { baseRadiansPerSec: 0.92 }),
            ],
        }),
    ],
);

const yWelcome = world.sampleHeight(0, -372);
const welcomeArchNode = propNode(
    'n_welcome_arch', 'RanchWelcomeArch', 'assets/models/world/landmarks/ranch_welcome_arch.glb',
    0, yWelcome, -372, 0, null,
    [
        makeNode('n_arch_light_l', 'ArchLanternLight_L', {
            position: { x: -3.95, y: 3.9, z: 0.25 },
            components: [comp('c_arch_light_l', 'Light3D', { lightType: 'point', color: { x: 1.0, y: 0.78, z: 0.38, w: 1 }, intensity: 2.2, range: 14, castShadows: false })],
        }),
        makeNode('n_arch_light_r', 'ArchLanternLight_R', {
            position: { x: 3.95, y: 3.9, z: 0.25 },
            components: [comp('c_arch_light_r', 'Light3D', { lightType: 'point', color: { x: 1.0, y: 0.78, z: 0.38, w: 1 }, intensity: 2.2, range: 14, castShadows: false })],
        }),
    ],
);

const yCamp = world.sampleHeight(-30, -304);
const campfireNode = propNode(
    'n_homestead_campfire', 'HomesteadCampfire', 'assets/models/world/landmarks/stone_campfire.glb',
    -30, yCamp, -304, 0.35, [2.2, 0.8, 2.2],
    [
        makeNode('n_camp_glow', 'CampfireLight', {
            position: { x: 0, y: 1.05, z: 0 },
            components: [comp('c_camp_glow', 'Light3D', { lightType: 'point', color: { x: 1.0, y: 0.56, z: 0.18, w: 1 }, intensity: 3.0, range: 16, castShadows: false })],
        }),
    ],
);

const ySup1 = world.sampleHeight(41, -318);
const ySup2 = world.sampleHeight(-11, -335);
const ySign = world.sampleHeight(8, -242);
const yFoot = world.sampleHeight(-98, -14);

const footbridgeNode = makeNode('n_meadow_footbridge', 'MeadowCreekFootbridge', {
    position: { x: -98, y: Math.max(yFoot, 0.95), z: -14 },
    rotation: quatY(0.58),
    components: [
        comp('c_foot_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/meadow_footbridge.glb', castShadows: true, receiveShadows: true }),
        boxCol('c_foot_deck', 0, 0.45, 0, 4.4, 0.4, 14.2, 'dirt'),
    ],
});

// 5. Starter Editable Meadow Paddock (exact coordinates preserved!)
const starterPaddockChildren = [];
let spId = 0;
function addStarterPiece(name, glbPath, x, z, yaw = 0, colSize = null) {
    spId++;
    const y = world.sampleHeight(x, z);
    const comps = [comp(`c_sp_${spId}_m`, 'Mesh3D', { asset: glbPath, castShadows: true, receiveShadows: true })];
    if (colSize) comps.push(boxCol(`c_sp_${spId}_c`, 0, colSize[1] * 0.5, 0, colSize[0], colSize[1], colSize[2]));
    starterPaddockChildren.push(makeNode(`n_sp_${spId}`, name, { position: { x, y, z }, rotation: quatY(yaw), components: comps }));
}
const px0 = -68, px1 = -40, pz0 = -286, pz1 = -262;
for (const [cx, cz] of [[px0, pz0], [px1, pz0], [px1, pz1], [px0, pz1]]) {
    addStarterPiece('StarterPost', 'assets/models/ranch/build/fence_post_t1.glb', cx, cz, 0);
}
for (let i = 0; i < 7; i++) {
    addStarterPiece(`StarterWallS_${i}`, 'assets/models/ranch/build/fence_wall_t1.glb', px0 + 2 + i * 4, pz0, 0, [4.0, 2.2, 0.3]);
    addStarterPiece(`StarterWallN_${i}`, 'assets/models/ranch/build/fence_wall_t1.glb', px0 + 2 + i * 4, pz1, 0, [4.0, 2.2, 0.3]);
}
for (let i = 0; i < 6; i++) {
    addStarterPiece(`StarterWallW_${i}`, 'assets/models/ranch/build/fence_wall_t1.glb', px0, pz0 + 2 + i * 4, Math.PI * 0.5, [4.0, 2.2, 0.3]);
}
addStarterPiece('StarterWallE_0', 'assets/models/ranch/build/fence_wall_t1.glb', px1, pz0 + 2, Math.PI * 0.5, [4.0, 2.2, 0.3]);
addStarterPiece('StarterWallE_1', 'assets/models/ranch/build/fence_wall_t1.glb', px1, pz0 + 5.5, Math.PI * 0.5, [3.0, 2.2, 0.3]);
addStarterPiece('StarterGate_E', 'assets/models/ranch/build/fence_gate_t1.glb', px1, (pz0 + pz1) * 0.5, Math.PI * 0.5);
addStarterPiece('StarterWallE_2', 'assets/models/ranch/build/fence_wall_t1.glb', px1, pz1 - 5.5, Math.PI * 0.5, [3.0, 2.2, 0.3]);
addStarterPiece('StarterWallE_3', 'assets/models/ranch/build/fence_wall_t1.glb', px1, pz1 - 2, Math.PI * 0.5, [4.0, 2.2, 0.3]);
addStarterPiece('StarterWateringHole', 'assets/models/ranch/build/watering_hole_s.glb', -58, -271, 0.3);
addStarterPiece('StarterFeeder', 'assets/models/ranch/build/feeder_herbivore.glb', -48, -278, -0.4, [3.2, 2.4, 1.7]);
addStarterPiece('StarterScratchPost', 'assets/models/ranch/build/enrichment_scratch_post.glb', -60, -280, 0.2, [1.2, 3.8, 1.2]);
const starterPaddockRoot = makeNode('n_starter_paddock', 'StarterPaddock_01', { children: starterPaddockChildren });

// 6. Wing Frontiers & Gatehouses (preserving exact Barrier_* node names for 100% wing unlock save compatibility!)
const yGate = world.sampleHeight(0, -490);
const yRockslide = world.sampleHeight(242, -268);
const yBridge = Math.max(world.sampleHeight(-322, 118), -3.8);
const yPineGate = world.sampleHeight(112, 302);

// Permanent Full-Span 41m Timber Bridge across the Deep Cypress River Moat (sits flush into BOTH East & West dry road banks!)
const yCypEast = world.sampleHeight(-302, 106);
const yCypWest = world.sampleHeight(-342, 130);
const bridgeDeckY = Math.min(yCypEast, yCypWest) + 0.08;
const cypressMoatBridge = makeNode('n_cypress_moat_bridge', 'CypressRiverMoatBridge', {
    position: { x: -322, y: Number(bridgeDeckY.toFixed(2)), z: 118 },
    rotation: quatY(-1.036),
    scale: { x: 1.05, y: 1.0, z: 2.06 },
    components: [
        comp('c_cyp_br_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/timber_safari_bridge.glb', castShadows: true, receiveShadows: true }),
        boxCol('c_cyp_br_deck', 0, 0.12, 0, 7.2, 0.35, 22.0, 'dirt'),
    ],
});

// Permanent Timber-and-Stone Pine Highland Ranger Gatehouse framing the Tree-Wall road pass (with flanking side colliders sealing both piers!)
const pineGatehouseArch = makeNode('n_pine_gatehouse_arch', 'PineHighlandGatehouse', {
    position: { x: 112, y: yPineGate, z: 302 },
    rotation: quatY(0.24),
    components: [
        comp('c_pine_gh_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/ranger_gatehouse_pine.glb', castShadows: true, receiveShadows: true }),
        // Solid stone pier & flanking forest-seam colliders so zero bypass gap exists on either side!
        boxCol('c_pine_gh_l', -8.2, 3.0, 0, 7.6, 6.0, 4.6),
        boxCol('c_pine_gh_r',  8.2, 3.0, 0, 7.6, 6.0, 4.6),
    ],
});

// Narrowed Cypress Bridge barricade fitting snugly INSIDE the 7.2m bridge truss rails on the dry East bridgehead!
const barrierCypressNode = makeNode('n_barrier_cypress', 'Barrier_CypressBridge', {
    position: { x: -308, y: Number((bridgeDeckY + 0.12).toFixed(2)), z: 110 },
    rotation: quatY(-1.036),
    scale: { x: 0.62, y: 1.0, z: 1.0 },
    components: [
        comp('c_bar_cyp_m', 'Mesh3D', { asset: 'assets/models/ranch/props/barrier_broken_bridge.glb', castShadows: true, receiveShadows: true }),
        boxCol('c_bar_cyp_c', 0, 1.5, 0, 12.2, 3.0, 1.8),
    ],
});

const landmarkNodes = [
    propNode('n_road_gate', 'RoadGateArchway', 'assets/models/ranch/props/road_gate_arch.glb', 0, yGate, -490, 0),
    lodgeNode,
    garageNode,
    windmillNode,
    welcomeArchNode,
    campfireNode,
    propNode('n_supply_1', 'HomesteadSupplies_Garage', 'assets/models/world/landmarks/homestead_supply_kit.glb', 41, ySup1, -318, 0.42, [2.6, 1.6, 2.2]),
    propNode('n_supply_2', 'HomesteadSupplies_Lodge', 'assets/models/world/landmarks/homestead_supply_kit.glb', -11, ySup2, -335, -1.25, [2.6, 1.6, 2.2]),
    propNode('n_trail_sign', 'HomesteadTrailSignpost', 'assets/models/world/landmarks/trail_signpost.glb', 8, ySign, -242, 0.15, [0.9, 3.2, 0.9]),
    footbridgeNode,
    cypressMoatBridge,
    pineGatehouseArch,
    // Unlockable wing barriers (deactivated when player unlocks each wing at Lodge Research Desk!)
    propNode('n_barrier_mesa', 'Barrier_RedRockMesa', 'assets/models/ranch/props/barrier_rockslide.glb', 242, yRockslide, -268, 1.38 + Math.PI, [22.0, 6.2, 6.8]),
    barrierCypressNode,
    propNode('n_barrier_caldera', 'Barrier_CalderaGate', 'assets/models/ranch/props/barrier_broken_bridge.glb', 112, yPineGate, 302, 0.24, [10.0, 3.2, 1.8]),
];

// Spawn Safari Rig & Player right on the Homestead Plateau gravel apron looking North!
const spawnY = world.sampleHeight(0, -290);

// Auto-preserve any live Editor tweaks to SceneSettings3D, RanchSkybox & SunKeyLight
const existingRanchPath = path.join(projectRoot, 'assets', 'scenes', 'ranch.node');
let existingRanchScene = null;
if (fs.existsSync(existingRanchPath)) {
    try { existingRanchScene = JSON.parse(fs.readFileSync(existingRanchPath, 'utf8')); } catch {}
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
                comp('c_rec', 'ActionRecorder', { autoRecord: true, sampleHz: 10, maxFrames: 2400, maxEvents: 600 }),
            ],
            children: [
                makeNode('n_pm', 'PlayerManager', {
                    components: [comp('c_pm', 'PlayerManager', { playerPrefab: 'assets/prefabs/player/player.node', playerInstance: 'n_player_inst', mainCamera: 'c_cam', startInVehicle: true })],
                }),
                makeNode('n_vm', 'VehicleManager', {
                    components: [comp('c_vm', 'VehicleManager', { safariRigPrefab: 'assets/prefabs/vehicles/safari_rig.node', safariRigInstance: 'n_rig_inst' })],
                }),
                makeNode('n_dm', 'DinoManager', {
                    components: [comp('c_dm', 'DinoManager', { velociraptorPrefab: 'assets/prefabs/dinos/velociraptor.node', triceratopsPrefab: 'assets/prefabs/dinos/triceratops.node', gallimimusPrefab: 'assets/prefabs/dinos/gallimimus.node' })],
                }),
                makeNode('n_wm', 'WorldManager', {
                    components: [comp('c_wm', 'WorldManager', { dropoffPadNode: 'n_holding_pad', dropoffRadius: 8.5, defaultHaulMode: 'lively' })],
                }),
                (() => {
                    const defaultFields = {
                        lightingQuality: 'inherit', ambientColor: { x: 1, y: 1, z: 1, w: 1 }, ambientIntensity: 0.18,
                        skyLightMode: 'inherit', skyLightIntensity: 1, specularIblIntensity: 1, skyLightSource: 'skybox',
                        skyZenithColor: { x: 0.28, y: 0.52, z: 0.92, w: 1 }, skyHorizonColor: { x: 0.72, y: 0.82, z: 0.94, w: 1 }, skyGroundColor: { x: 0.24, y: 0.21, z: 0.17, w: 1 },
                        multiBounceAo: 1, backgroundMode: 'default', backgroundColor: { x: 0, y: 0, z: 0, w: 1 },
                        fogMode: 'height', fogColor: { x: 0.7, y: 0.75, z: 0.8, w: 1 }, fogNear: 1, fogFar: 1000, fogDensity: 0.0018,
                        fogHeight: 0, fogHeightFalloff: 0.08, fogMaxOpacity: 0.42, fogStartDistance: 80,
                        fogInscatteringColor: { x: 1, y: 0.86, z: 0.65, w: 1 }, fogInscatteringExponent: 8, fogInscatteringIntensity: 0.55,
                        toneMapping: 'aces', toneMappingExposure: 1, postProcessMode: 'inherit', antiAliasing: 'inherit',
                        autoExposure: 'inherit', autoExposureMinEv: -1.5, autoExposureMaxEv: 2, autoExposureSpeed: 2.5,
                        saturation: 1, contrast: 1, vignetteIntensity: 0, ssrQuality: 'inherit', ssrIntensity: 0.75, ssrMaxDistance: 40,
                        ssgiQuality: 'inherit', ssgiIntensity: 0.7, ssgiRadius: 8, bloomEnabled: 'inherit', bloomThreshold: 0.8,
                        bloomSoftKnee: 0.5, bloomIntensity: 0.25, bloomRadius: 1, aoQuality: 'inherit', aoRadius: 1.6, aoIntensity: 1, aoBias: 0.03,
                        shadowMapSize: null, shadowBias: null, shadowNormalBias: null, shadowIntensity: 1, shadowRadius: 1, shadowDistance: null,
                        shadowFit: 'inherit', shadowQuality: 'inherit', shadowCascades: null, contactShadows: 'inherit', contactShadowLength: 0.45, contactShadowIntensity: 0.65,
                    };
                    const saved = existingRanchScene ? findSavedComponentNode(existingRanchScene.roots, 'SceneSettings3D') : null;
                    return makeNode('n12', 'SceneSettings', { components: [comp('c13', 'SceneSettings3D', saved ? { ...defaultFields, ...saved.fields } : defaultFields)] });
                })(),
            ],
        }),
        makeNode('n_hud', 'HudController', { renderSpace: 'screen', components: [comp('c_hud', 'GameHud', {})] }),
        (() => {
            const defaultSky = {
                drawOrder: 0, mode: 'procedural', exposure: 1.05, rotation: 0,
                positiveX: '', negativeX: '', positiveY: '', negativeY: '', positiveZ: '', negativeZ: '',
                sunSync: 'auto', cloudCoverage: 1, sunDirection: { x: 0.3594, y: 0.7938, z: -0.4906 },
                sunColor: { x: 1.0, y: 0.94, z: 0.80, w: 1.0 }, sunIntensity: 1.25,
                skyTint: { x: 0.44, y: 0.74, z: 0.98, w: 1.0 }, groundColor: { x: 0.42, y: 0.52, z: 0.36, w: 1.0 },
                horizonSharpness: 1.4, atmosphereThickness: 1.15, mieCoefficient: 0.005, mieDirectionalG: 0.8, rayleighCoefficient: 1.8,
                topColor: { x: 0.5, y: 0.7, z: 1.0, w: 1.0 }, bottomColor: { x: 1.0, y: 1.0, z: 1.0, w: 1.0 },
                gradientExponent: 1, backgroundColor: { x: 0.5, y: 0.5, z: 0.5, w: 1.0 },
            };
            const savedSky = existingRanchScene ? findSavedComponentNode(existingRanchScene.roots, 'Skybox3D', 'RanchSkybox') : null;
            return makeNode('n_sky', 'RanchSkybox', { components: [comp('c_sky', 'Skybox3D', savedSky ? { ...defaultSky, ...savedSky.fields } : defaultSky)] });
        })(),
        makeNode('n_cam', 'MainCamera', {
            position: { x: 0, y: spawnY + 5.0, z: -302 },
            rotation: { x: 0.08, y: 0, z: 0, w: 0.9968 },
            components: [
                comp('c_cam', 'Camera', { isMain: true, orthographic: false, verticalFov: 0.96, near: 0.15, far: 3400, resizeMode: 'hor-plus' }),
                comp('c_chase', 'VehicleChaseCamera', { followDistance: 7.8, followHeight: 3.0, lookAheadDistance: 4.6, lookTargetHeight: 1.1 }),
            ],
        }),
        prefabNode('n_player_inst', 'Player', 'assets/prefabs/player/player.node', -4.5, spawnY + 1.0, -290),
        prefabNode('n_rig_inst', 'SafariRig', 'assets/prefabs/vehicles/safari_rig.node', 0.0, spawnY + 1.05, -290),
        holdingPadNode,
        makeNode('n_ranch_terrain', 'RanchTerrainRoot', {
            components: [
                comp('c_ranch_hf', 'HeightfieldCollider3D', {
                    dataAsset: 'assets/models/ranch/terrain/ranch_heightfield.bin',
                    rows: 289, cols: 289, cellSizeX: 1600 / 288, cellSizeZ: 1600 / 288,
                    centered: true, thickness: 4.0, friction: 0.76, surfaceTag: 'grass',
                }),
                comp('c_ranch_phys', 'RanchTerrainPhysics', { heightfield: 'c_ranch_hf', worldId: 'ranch' }),
            ],
            children: terrainChunkNodes,
        }),
        horizonSkirtNode,
        makeNode('n_ranch_water', 'RanchWaterPlanes', { children: waterPlaneNodes }),
        makeNode('n_ranch_landmarks', 'RanchLandmarks', { children: landmarkNodes }),
        makeNode('n_ranch_treewall_cols', 'PineTreeWallColliders', { children: treeWallColNodes }),
        starterPaddockRoot,
        makeNode('n_ranch_build', 'RanchBuildSystem', {
            components: [comp('c_ranch_build', 'RanchBuildSystem', { gridSnapMeters: 2.0, postSnapRadius: 3.6, walkAimDistance: 6.5, dronePanSpeed: 42.0, droneDefaultHeight: 34.0 })],
        }),
        makeNode('n_ranch_flora_kit', 'RanchMultiLayerFlora', { children: floraLayerNodes }),
        makeNode('n_ranch_shell_grass', 'RanchShellGrassCarpet', {
            components: [
                comp('c_shell_grass_mesh', 'InstancedMesh3D', { asset: '', castShadows: false, receiveShadows: true, material: { path: 'assets/materials/shell_grass.material' } }),
                comp('c_shell_grass', 'RanchShellGrass', {
                    worldId: 'ranch',
                    maxGrassHeight: 0.62, nearFadeEnd: 38.0, fadeStart: 74.0, fadeEnd: 94.0, trampleRecoverySeconds: 4.5,
                    shellMesh: 'c_shell_grass_mesh', midMesh: 'c_shell_grass_mid_mesh', flowerMesh: 'c_shell_flower_mesh',
                }),
            ],
            children: [
                makeNode('n_ranch_grass_mid', 'RanchGrassMidRing', {
                    components: [comp('c_shell_grass_mid_mesh', 'InstancedMesh3D', { asset: '', castShadows: false, receiveShadows: true, material: { path: 'assets/materials/shell_grass.material' } })],
                }),
                makeNode('n_ranch_wildflowers', 'RanchWildflowerCarpet', {
                    components: [comp('c_shell_flower_mesh', 'InstancedMesh3D', { asset: '', castShadows: false, receiveShadows: true, material: { path: 'assets/materials/wildflower_grass.material' } })],
                }),
            ],
        }),
        makeNode('n_ranch_ambient_fx', 'RanchAmbientWildlifeFX', {
            components: [
                comp('c_ranch_amb', 'AmbientWildlifeFX', { worldId: 'ranch', motesMesh: 'c_ranch_motes', sunbeamMesh: 'c_ranch_beams' }),
            ],
            children: [
                makeNode('n_ranch_motes', 'RanchButterfliesAndMotes', {
                    components: [comp('c_ranch_motes', 'InstancedMesh3D', { asset: '', castShadows: false, receiveShadows: false, material: { path: 'assets/materials/ambient_motes.material' } })],
                }),
                makeNode('n_ranch_beams', 'RanchSunbeams', {
                    components: [comp('c_ranch_beams', 'InstancedMesh3D', { asset: '', castShadows: false, receiveShadows: false, material: { path: 'assets/materials/sunbeam_shaft.material' } })],
                }),
            ],
        }),
        // Localized Volumetric Atmosphere Volumes (Gate Engine HDR AtmosphereVolume3D!)
        makeNode('n_ranch_atmo_volumes', 'RanchAtmosphereVolumes', {
            children: [
                // 1. Misty Cypress Basin: cool blue-green low-lying drifting wetland mist hugging the River Moat & Lagoon!
                makeNode('n_atmo_cypress_mist', 'Atmo_CypressMist', {
                    position: { x: -475, y: 7.5, z: 245 },
                    components: [
                        comp('c_atmo_cypress', 'AtmosphereVolume3D', {
                            shape: 'ellipsoid',
                            extents: { x: 225, y: 15, z: 245 },
                            edgeFalloff: 0.35,
                            heightFalloff: 0.72,
                            blendWeight: 1.0,
                            priority: 1,
                            startDistance: 6.0,
                            fogColor: { x: 0.64, y: 0.78, z: 0.76, w: 1.0 },
                            fogDensity: 0.011,
                            fogMaxOpacity: 0.72,
                            sunScatter: 0.42,
                            noiseScale: 0.045,
                            noiseStrength: 0.55,
                            driftVelocity: { x: 0.55, y: 0.06, z: 0.32 },
                        }),
                    ],
                }),
                // 2. Red-Rock Mesa: subtle rising desert heat-haze refraction shimmer + warm terracotta air grade!
                makeNode('n_atmo_redrock_haze', 'Atmo_RedRockHeatHaze', {
                    position: { x: 475, y: 26.0, z: -45 },
                    components: [
                        comp('c_atmo_redrock', 'AtmosphereVolume3D', {
                            shape: 'box',
                            extents: { x: 215, y: 26, z: 270 },
                            edgeFalloff: 0.32,
                            heightFalloff: 0.55,
                            blendWeight: 1.0,
                            priority: 2,
                            startDistance: 8.0,
                            heatHazeStrength: 0.0052,
                            heatHazeScale: 21.0,
                            heatHazeSpeed: 3.1,
                            heatHazeStartDistance: 10.0,
                            tintColor: { x: 1.04, y: 0.98, z: 0.92, w: 1.0 },
                            tintStrength: 0.16,
                        }),
                    ],
                }),
                // 3. Pine Highland: crisp cool alpine morning mist drifting softly through the evergreen canopy!
                makeNode('n_atmo_pine_mist', 'Atmo_PineHighlandMist', {
                    position: { x: 115, y: 14.0, z: 495 },
                    components: [
                        comp('c_atmo_pine', 'AtmosphereVolume3D', {
                            shape: 'ellipsoid',
                            extents: { x: 255, y: 18, z: 175 },
                            edgeFalloff: 0.38,
                            heightFalloff: 0.68,
                            blendWeight: 1.0,
                            priority: 3,
                            startDistance: 12.0,
                            fogColor: { x: 0.76, y: 0.84, z: 0.90, w: 1.0 },
                            fogDensity: 0.0058,
                            fogMaxOpacity: 0.52,
                            sunScatter: 0.45,
                            noiseScale: 0.038,
                            noiseStrength: 0.48,
                            driftVelocity: { x: 0.35, y: 0.04, z: -0.22 },
                        }),
                    ],
                }),
            ],
        }),
        (() => {
            const defaultSunFields = {
                lightType: 'directional', color: { x: 1.0, y: 0.95, z: 0.85, w: 1.0 }, intensity: 2.85,
                range: 10, angle: 45, affectsAllLayers: true, castShadows: true,
                shadowMapSize: null, shadowBias: -0.0005, shadowNormalBias: 0.025, shadowIntensity: 1,
                shadowRadius: null, shadowDistance: null, shadowFit: 'camera', shadowQuality: 'pcf-soft', shadowCascades: null,
            };
            const savedSun = existingRanchScene ? findSavedComponentNode(existingRanchScene.roots, 'Light3D', 'SunKeyLight') : null;
            return makeNode('n_sun', 'SunKeyLight', {
                position: savedSun?.node?.position ?? { x: -40, y: 80, z: -40 },
                rotation: savedSun?.node?.rotation ?? { x: 0.42, y: -0.28, z: 0.14, w: 0.852 },
                components: [comp('c_sun', 'Light3D', savedSun ? { ...defaultSunFields, ...savedSun.fields } : defaultSunFields)],
            });
        })(),
    ],
};

const ranchScenePath = path.join(projectRoot, 'assets', 'scenes', 'ranch.node');
fs.mkdirSync(path.dirname(ranchScenePath), { recursive: true });
fs.writeFileSync(ranchScenePath, JSON.stringify(ranchScene, null, 2) + '\n', 'utf8');
console.log(
    `Wrote overhauled assets/scenes/ranch.node (${terrainChunkNodes.length} chunks, ${totalFloraInstances} flora props in ${floraLayerNodes.length} GTIN layers, ` +
    `${treeWallColNodes.length} pine tree-wall colliders, ${landmarkNodes.length} landmarks, spawnY=${spawnY.toFixed(2)})`,
);
