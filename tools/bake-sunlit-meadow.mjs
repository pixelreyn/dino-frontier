/**
 * Dino Frontier — Expedition Destination 1: Sunlit Meadow & Riverbend (`tools/bake-sunlit-meadow.mjs`)
 *
 * Bakes our trailer-worthy 1.6km x 1.6km Expedition Reserve into `assets/scenes/sunlit_meadow.node`:
 *   - ~65% Cathedral Forest of towering 26–42m Giant Redwoods mixed with Alpine Pines, Drooping Spruces,
 *     Sword-Fern banks, Cycads, Fallen Mossy Nurse Logs & Mossy Boulders breaking up sightlines
 *   - Narrow, barely-drivable overgrown game trails (5.8–6.4m) weaving through trunks & shallow gravel fords
 *   - Drive-Through Hollow Fallen Giant Redwood Tunnel right along the main trail from South Outpost!
 *   - 3 Large Sunlit Forest Pond Clearings surrounded by Wildflower Grass Carpet, Water Lilies, Butterflies & Sunbeams:
 *       1. South-West Gallimimus Wildflower Pond Clearing
 *       2. Central Riverbend Limestone Arch, Timber Safari Bridge, Ranger Watchtower & Velociraptor Ambush Trails
 *       3. North-West Triceratops Mossy-Boulder Pond Glade (with 6 stagger boulders!) + Northern Field Pad
 *   - On-Foot-Only Secret Hidden Meadow behind a 2.1m mossy rock-cleft + fallen-redwood squeeze (blocks 2.8m Rig!)
 *     with Waterfall Cascade Grotto, dense Wildflowers, Cathedral Sunbeams, Butterflies & calm 3-star photo herd!
 *   - South Ridge Extraction Outpost seamlessly wired to `WorldManager` for Ranch Valley <-> Expedition return!
 *
 * Usage:
 *   node dino-frontier/tools/bake-sunlit-meadow.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bakeChunkedWorld } from './world-terrain-gen.mjs';
import { scatterWorldFlora } from './world-flora-scatter.mjs';
import { validateGlbsWithGate } from './glb-sculpt.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const gateEngineDir = path.resolve(projectRoot, '..', 'gate-engine');

// ============================================================================
// 1. 1.6 km x 1.6 km Sunlit Meadow & Riverbend World Specification
// ============================================================================

const SUNLIT_MEADOW_SPEC = {
    name: 'Expedition 1 — Sunlit Meadow & Riverbend',
    assetPrefix: 'sunlit_meadow',
    tsPrefix: 'SUNLIT_MEADOW',
    wingNames: ['south_outpost', 'redwood_forest', 'wildflower_clearing', 'riverbend', 'boulder_glade', 'secret_meadow'],
    seed: 7741,
    worldSize: 1600,
    chunkGrid: 6,
    vertsPerChunk: 49,
    texSize: 256,
    defaultBiome: 'redwood_forest',
    defaultWing: 'redwood_forest',
    hillAmp: 15.0,

    rim: {
        startRatio: 0.75,
        maxHeight: 76,
        terraceStep: 9.0,
    },

    // Smooth noise-warped forest/clearing micro-biomes (deep redwood loam -> lush emerald wildflower bowls + 4 backcountry springs!)
    biomeZones: [
        { cx:    0, cz: -520, rx: 120, rz:  95, biome: 'pine_highland',  wing: 'south_outpost',       priority: 1.30 },
        { cx:  -95, cz: -220, rx: 140, rz: 125, biome: 'meadow',         wing: 'wildflower_clearing', priority: 1.35 },
        { cx:  155, cz:  -35, rx: 145, rz: 125, biome: 'meadow',         wing: 'riverbend',           priority: 1.30 },
        { cx: -145, cz:  255, rx: 140, rz: 125, biome: 'meadow',         wing: 'boulder_glade',       priority: 1.30 },
        { cx:  385, cz:  225, rx: 118, rz: 108, biome: 'meadow',         wing: 'secret_meadow',       priority: 1.50 },
        // 4 Outer-Corner Off-Trail Backcountry Watering Holes!
        { cx: -455, cz: -345, rx:  95, rz:  85, biome: 'meadow',         wing: 'wildflower_clearing', priority: 1.30 },
        { cx: -445, cz:  385, rx:  98, rz:  88, biome: 'meadow',         wing: 'boulder_glade',       priority: 1.30 },
        { cx:  445, cz: -345, rx:  98, rz:  88, biome: 'cypress',        wing: 'riverbend',           priority: 1.30 },
        { cx:   35, cz:  515, rx:  88, rz:  76, biome: 'pine_highland',  wing: 'boulder_glade',       priority: 1.30 },
        { cx:    0, cz:   20, rx: 660, rz: 660, biome: 'redwood_forest', wing: 'redwood_forest',      priority: 0.85 },
    ],

    aprons: [
        { cx:   0, cz: -520, rx: 28, rz: 22, rot: 0.0 },  // South Ridge Extraction Outpost gravel yard
        { cx: -55, cz:  315, rx: 14, rz: 12, rot: 2.65 }, // Northern Field Outpost gravel staging pad
    ],

    // 3 Large Sunlit Clearings + South & North Outpost Pads + Secret Waterfall Meadow + 4 Outer-Corner Backcountry Watering Holes!
    terraces: [
        { id: 'south_outpost',       wing: 'south_outpost',       biome: 'pine_highland', cx:    0, cz: -520, rx: 64, rz: 52, elevation: 10.5, shape: 'ellipse', flatInnerRatio: 0.62, blendMeters: 48, organicAmp: 0.22, openRatio: 0.72 },
        { id: 'north_field_outpost', wing: 'boulder_glade',       biome: 'meadow',        cx:  -55, cz:  315, rx: 22, rz: 20, elevation:  7.2, shape: 'ellipse', flatInnerRatio: 0.78, blendMeters: 24, organicAmp: 0.08, openRatio: 0.85 },
        { id: 'clearing_gallimimus', wing: 'wildflower_clearing', biome: 'meadow',        cx:  -95, cz: -220, rx: 92, rz: 78, elevation:  4.2, flatInnerRatio: 0.72, blendMeters: 38, organicAmp: 0.16, openRatio: 0.78 },
        { id: 'clearing_riverbend',  wing: 'riverbend',           biome: 'meadow',        cx:  155, cz:  -35, rx: 94, rz: 82, elevation:  1.4, flatInnerRatio: 0.70, blendMeters: 38, organicAmp: 0.16, openRatio: 0.76 },
        { id: 'clearing_trike',      wing: 'boulder_glade',       biome: 'meadow',        cx: -145, cz:  255, rx: 90, rz: 80, elevation:  6.8, flatInnerRatio: 0.72, blendMeters: 38, organicAmp: 0.16, openRatio: 0.78 },
        { id: 'secret_meadow',       wing: 'secret_meadow',       biome: 'meadow',        cx:  385, cz:  225, rx: 86, rz: 74, elevation:  8.8, flatInnerRatio: 0.76, blendMeters: 24, organicAmp: 0.12, openRatio: 0.84 },
        // 4 Outer-Corner Off-Trail Backcountry Springs & Glades!
        { id: 'sw_fern_spring',      wing: 'wildflower_clearing', biome: 'meadow',        cx: -455, cz: -345, rx: 68, rz: 60, elevation:  5.8, flatInnerRatio: 0.66, blendMeters: 34, organicAmp: 0.18, openRatio: 0.74 },
        { id: 'nw_elder_pond',       wing: 'boulder_glade',       biome: 'meadow',        cx: -445, cz:  385, rx: 72, rz: 62, elevation:  6.4, flatInnerRatio: 0.66, blendMeters: 36, organicAmp: 0.18, openRatio: 0.74 },
        { id: 'se_basalt_lagoon',    wing: 'riverbend',           biome: 'cypress',       cx:  445, cz: -345, rx: 72, rz: 64, elevation:  3.2, flatInnerRatio: 0.66, blendMeters: 36, organicAmp: 0.18, openRatio: 0.74 },
        { id: 'north_highland_tarn', wing: 'boulder_glade',       biome: 'pine_highland', cx:   35, cz:  515, rx: 62, rz: 52, elevation: 13.8, flatInnerRatio: 0.64, blendMeters: 34, organicAmp: 0.18, openRatio: 0.72 },
    ],

    // Rolling sightline-breaking forest ridges weaving between clearings & trails (smooth natural slopes, never rings!)
    ridges: [
        { cx:  175, cz: -315, rx: 155, rz: 72, rot:  0.48, height: 18, step: 18.0 },
        { cx: -290, cz:  -55, rx: 145, rz: 76, rot: -0.38, height: 19, step: 19.0 },
        { cx:   45, cz:  365, rx: 165, rz: 68, rot: -0.18, height: 17, step: 17.0 },
        { cx: -255, cz: -345, rx: 120, rz: 64, rot:  0.62, height: 16, step: 16.0 }, // Separates SW Fern Spring from main trail
        { cx: -285, cz:  260, rx: 115, rz: 62, rot: -0.55, height: 17, step: 17.0 }, // Separates NW Elder Pond from Trike Glade
        { cx:  315, cz: -175, rx: 125, rz: 62, rot:  0.52, height: 16, step: 16.0 }, // Separates SE Basalt Lagoon from Riverbend
        { cx:   78, cz:  172, rx: 105, rz: 54, rot: -0.42, height: 15, step: 15.0 }, // Central ridge breaking north-south sightlines!
    ],

    // Horseshoe Mossy Cliff Wall enclosing the On-Foot-Only Secret Hidden Meadow (tight narrow rock crevice on West!)
    ridgeWalls: [
        {
            id: 'secret_meadow_amphitheater',
            width: 28,
            height: 29,
            step: 6.5,
            points: [
                [310, 130], [385, 115], [478, 152], [505, 228], [472, 312], [385, 338], [305, 302], [288, 225], [294, 178], [310, 130],
            ],
            // Flat-bottomed walkable rock slot (~12m flat floor at ~8.2m) piercing cleanly through the 28m cliff wall — sealed by the redwood squeeze!
            passes: [
                { x: 282, z: 180, radius: 10.6, blend: 7.0 },
                { x: 300, z: 189, radius: 10.6, blend: 7.0 },
            ],
        },
    ],

    // Narrow, barely-drivable overgrown game trails (5.8–6.2m!) weaving through the Giant Redwood Forest
    roads: [
        // Main Expedition Spine: South Outpost -> Hollow Redwood Tunnel -> Gallimimus Pond -> West Ford -> Trike Glade -> Timber Bridge -> Riverbend -> East Ford -> Loop Back!
        {
            id: 'main_game_trail',
            width: 6.2, shoulder: 2.6, surface: 'trail', smoothPasses: 14, stepMeters: 6,
            startY: 10.5,
            points: [
                [  0, -520], [ -6, -455], [ -10, -390], [ -42, -315],
                [-92, -255], [-152, -180], [-162,  -95], [-145,   -5],
                [-172,  95], [-195,  195], [-145,  255], [ -75,  295],
                [ -20, 210], [  15,  125], [  25,   55], [  65,  -15],
                [ 145, -55], [ 178, -145], [ 135, -245], [  65, -345],
                [ -10, -390],
            ],
        },
        // Hidden unmarked level grassy floor grade through the tight Secret Meadow rock crevice (~1° grade, walkable at default 26° slope!)
        {
            id: 'secret_footpath',
            width: 7.2, shoulder: 1.5, gradePad: 4.5, paint: false, smoothPasses: 4, stepMeters: 4,
            elevFn: (t) => 7.4 + (8.8 - 7.4) * t,
            points: [
                [264, 172], [280, 181], [292, 185], [312, 194], [345, 208], [378, 222],
            ],
        },
    ],

    // Sparkling Winding Riverbend + 3 Main Clearing Ponds + Secret Grotto Pool + 4 Outer-Corner Backcountry Watering Holes!
    waterways: [
        // 1. Main Sunlit Riverbend flowing diagonally across the entire cathedral valley!
        {
            id: 'riverbend_main',
            width: 19, depth: 2.6, waterYStart: 0.65, waterYEnd: -1.45, bankSpan: 15.0, allowFord: true,
            points: [
                [-420,  110], [-290,   55], [-155,  -55], [ -75,   30],
                [ -25,   95], [  25,   55], [  95,  -35], [ 175, -125],
                [ 285, -185], [ 430, -245],
            ],
        },
        // 2. South-West Gallimimus Sunlit Pond (large crystal pond surrounded by wildflowers!)
        {
            id: 'clearing_pond_sw',
            cx: -95, cz: -215, rx: 34, rz: 26, depth: 2.4, waterY: 2.95, lilyCount: 24,
        },
        // 3. Central Riverbend Sunlit Lagoon Pool
        {
            id: 'clearing_pond_east',
            cx: 175, cz: -20, rx: 36, rz: 28, depth: 2.4, waterY: 0.15, lilyCount: 26,
        },
        // 4. North-West Triceratops Boulder Glade Pond
        {
            id: 'clearing_pond_nw',
            cx: -148, cz: 258, rx: 30, rz: 24, depth: 2.4, waterY: 5.55, lilyCount: 18,
        },
        // 5. Secret Hidden Meadow Waterfall Plunge Pool!
        {
            id: 'secret_grotto_pool',
            cx: 418, cz: 230, rx: 28, rz: 24, depth: 2.5, waterY: 7.65, lilyCount: 22,
        },
        // 6. Outer SW Backcountry Mossy Fern Spring (willow-fringed watering hole off-trail!)
        {
            id: 'pond_corner_sw',
            cx: -455, cz: -345, rx: 30, rz: 24, depth: 2.4, waterY: 4.55, lilyCount: 20, willowBank: true,
        },
        // 7. Outer NW Elder Redwood Pond (secluded old-growth watering hole!)
        {
            id: 'pond_corner_nw',
            cx: -445, cz: 385, rx: 32, rz: 24, depth: 2.4, waterY: 5.15, lilyCount: 22, willowBank: true,
        },
        // 8. Outer SE Basalt Spring Lagoon (framed by basalt columns & fossil outcrop!)
        {
            id: 'pond_corner_se',
            cx: 445, cz: -345, rx: 32, rz: 26, depth: 2.5, waterY: 1.95, lilyCount: 18, basaltBank: true,
        },
        // 9. Far-North Highland Tarn (misty ridge pond by the Northern Timber Watchtower!)
        {
            id: 'pond_corner_n',
            cx: 35, cz: 515, rx: 26, rz: 20, depth: 2.3, waterY: 12.55, lilyCount: 14,
        },
    ],
};

// ============================================================================
// 2. Execute Terrain + 24-Piece Multi-Layer Forest Flora Bake
// ============================================================================

const terrainOutDir = path.join(projectRoot, 'assets', 'models', 'sunlit_meadow', 'terrain');
const instOutDir = path.join(projectRoot, 'assets', 'models', 'sunlit_meadow', 'instanced');
const dataTsPath = path.join(projectRoot, 'assets', 'scripts', 'world', 'sunlit_meadow_terrain_data.ts');

const { world, chunkFiles, waterFiles, horizonPath } = bakeChunkedWorld(SUNLIT_MEADOW_SPEC, terrainOutDir, dataTsPath);

// Hand-placed hero Cathedral Redwoods & Triceratops Stagger Boulders!
const heroFloraProps = [
    // Colossal Cathedral Giant Redwoods framing the South Outpost vista & Hollow Redwood Tunnel!
    { key: 'giant_redwood', x: -34, z: -468, yaw: 0.4, scale: 1.28 },
    { key: 'giant_redwood', x:  32, z: -458, yaw: 2.1, scale: 1.24 },
    { key: 'giant_redwood', x: -32, z: -386, yaw: 1.2, scale: 1.32 },
    { key: 'giant_redwood', x:  24, z: -382, yaw: 4.5, scale: 1.26 },
    { key: 'giant_redwood', x: -82, z: -304, yaw: 0.8, scale: 1.22 },
    { key: 'giant_redwood', x:  22, z: -262, yaw: 3.3, scale: 1.30 },
    // Fallen mossy nurse logs flanking the Gallimimus pond clearing
    { key: 'fallen_mossy_log', x: -52, z: -188, yaw: 0.72, scale: 1.25 },
    { key: 'fallen_mossy_log', x: -135, z: -242, yaw: 2.15, scale: 1.20 },
    // 6 Hero Mossy Boulders ringing the North-West Triceratops Clearing (paired with BoxCollider3D below for charge self-stagger!)
    { key: 'mossy_boulder', x: -178, z: 240, yaw: 0.3, scale: 1.65 },
    { key: 'mossy_boulder', x: -165, z: 292, yaw: 1.5, scale: 1.55 },
    { key: 'mossy_boulder', x: -112, z: 288, yaw: 2.6, scale: 1.70 },
    { key: 'mossy_boulder', x: -108, z: 235, yaw: 3.9, scale: 1.50 },
    { key: 'mossy_boulder', x: -145, z: 212, yaw: 5.1, scale: 1.60 },
    { key: 'mossy_boulder', x: -182, z: 274, yaw: 0.9, scale: 1.55 },
    // Sightline-breaking mossy boulder shoulder & flat-ground redwoods framing the tight Secret Meadow crevice!
    { key: 'giant_redwood',    x: 248, z: 196, yaw: 0.5, scale: 1.32 },
    { key: 'giant_redwood',    x: 252, z: 152, yaw: 2.2, scale: 1.26 },
    { key: 'alpine_pine',      x: 262, z: 198, yaw: 1.3, scale: 1.32 },
    { key: 'drooping_spruce',  x: 264, z: 158, yaw: 3.1, scale: 1.28 },
    { key: 'mossy_boulder',    x: 266, z: 188, yaw: 0.8, scale: 1.85 }, // Sightline-breaking rock shoulder on flat ground outside cleft!
    { key: 'mossy_boulder',    x: 318, z: 182, yaw: 1.2, scale: 1.80 }, // Interior boulder shoulder hiding the grotto pool until you slip inside!
    { key: 'sword_fern_bank',  x: 260, z: 162, yaw: 0.4, scale: 1.60 },
    { key: 'sword_fern_bank',  x: 320, z: 204, yaw: 2.1, scale: 1.65 },
    // Colossal Elder Redwoods & nurse logs ringing the 4 outer-corner backcountry watering holes!
    { key: 'giant_redwood',    x: -494, z:  372, yaw: 0.6, scale: 1.48 }, // NW Elder Pond giants
    { key: 'giant_redwood',    x: -468, z:  432, yaw: 2.1, scale: 1.52 },
    { key: 'giant_redwood',    x: -396, z:  418, yaw: 3.8, scale: 1.44 },
    { key: 'fallen_mossy_log', x: -412, z:  352, yaw: 0.9, scale: 1.35 },
    { key: 'fallen_mossy_log', x: -486, z: -316, yaw: 1.7, scale: 1.30 }, // SW Mossy Fern Spring logs
    { key: 'mossy_boulder',    x: -422, z: -368, yaw: 0.4, scale: 1.75 },
    { key: 'basalt_column',    x:  482, z: -322, yaw: 0.5, scale: 1.95 }, // SE Basalt Spring Lagoon spires
    { key: 'basalt_column',    x:  412, z: -378, yaw: 2.3, scale: 1.85 },
];

const { activeLayers: floraLayers, grandTotal: totalFloraInstances, buckets: floraBuckets } = scatterWorldFlora(
    world,
    {
        mode: 'sunlit_meadow',
        scatterAttempts: 26000,
        heroProps: heroFloraProps,
        clearZones: [
            { cx:   0, cz: -520, radius: 40 }, // South Outpost
            { cx: -10, cz: -390, radius: 17 }, // Hollow Redwood Tunnel
            { cx:  25, cz:   55, radius: 22 }, // Center Timber Safari Bridge
            { cx: -155, cz: -55, radius: 22 }, // West Timber Safari Bridge
            { cx: 170, cz: -120, radius: 22 }, // East Timber Safari Bridge
            { cx: -25, cz:   95, radius: 22 }, // Limestone River Arch
            { cx:  38, cz:  -48, radius: 15 }, // Ranger Watchtower knoll
            { cx: 135, cz:  115, radius: 15 }, // Fossil Ribcage
            { cx: 292, cz:  185, radius: 11 }, // Tight Secret Squeeze Portal (trees allowed close!)
            { cx: 307, cz:  192, radius: 10 }, // Keep interior exit mouth of Secret Squeeze clear of trunks!
            { cx: 444, cz:  232, radius: 17 }, // Waterfall Cascade cliff
            { cx: -55, cz:  315, radius: 19 }, // Northern Field Extraction Pad
            { cx:  78, cz:  525, radius: 15 }, // Far-North Highland Watchtower
            { cx: 478, cz: -372, radius: 15 }, // SE Basalt Fossil Outcrop
        ],
    },
    instOutDir,
    'assets/models/sunlit_meadow/instanced',
);

await validateGlbsWithGate(gateEngineDir, path.join(projectRoot, '.cache', 'glb-validate'), [
    path.join(terrainOutDir, 'chunk_2_2.glb'),
    path.join(terrainOutDir, 'water', 'water_riverbend_main.glb'),
    horizonPath,
]);

// Export spatial-streamed static BoxCollider3D table for all playable-basin trees, boulders, basalt columns & fallen logs!
const SOLID_FLORA_COLLIDER_SPECS = {
    giant_redwood:    { sx: 3.00, sy: 14.0, sz: 3.00, cy: 6.2 },
    alpine_pine:      { sx: 1.10, sy:  9.0, sz: 1.10, cy: 4.2 },
    drooping_spruce:  { sx: 1.10, sy:  9.0, sz: 1.10, cy: 4.2 },
    silver_snag_pine: { sx: 0.96, sy:  8.0, sz: 0.96, cy: 3.8 },
    weeping_willow:   { sx: 1.25, sy:  6.5, sz: 1.25, cy: 3.0 },
    mossy_boulder:    { sx: 4.10, sy:  2.3, sz: 3.50, cy: 1.0 },
    fallen_mossy_log: { sx: 6.30, sy:  1.1, sz: 1.18, cy: 0.48 },
    basalt_column:    { sx: 3.10, sy:  4.5, sz: 3.10, cy: 2.0 },
};
const trikeStaggerSkip = [
    [-178, 240], [-165, 292], [-112, 288], [-108, 235], [-145, 212], [-182, 274],
];
const packedPropColliders = [];
let solidColliderCount = 0;
for (const [key, spec] of Object.entries(SOLID_FLORA_COLLIDER_SPECS)) {
    const arr = floraBuckets[key] ?? [];
    for (const it of arr) {
        if (Math.abs(it.x) > 670 || Math.abs(it.z) > 670 || it.y > 38) continue;
        if (key === 'mossy_boulder') {
            let isDedicated = false;
            for (const [bx, bz] of trikeStaggerSkip) {
                if (Math.hypot(it.x - bx, it.z - bz) < 1.2) { isDedicated = true; break; }
            }
            if (isDedicated) continue;
        }
        const s = it.scale ?? 1.0;
        packedPropColliders.push(
            Number(it.x.toFixed(2)),
            Number((it.y + spec.cy * s).toFixed(2)),
            Number(it.z.toFixed(2)),
            Number((it.yaw ?? 0).toFixed(3)),
            Number((spec.sx * s).toFixed(2)),
            Number((spec.sy * s).toFixed(2)),
            Number((spec.sz * s).toFixed(2)),
        );
        solidColliderCount++;
    }
}
const collidersTsPath = path.join(projectRoot, 'assets', 'scripts', 'world', 'sunlit_meadow_colliders.ts');
fs.writeFileSync(
    collidersTsPath,
    `/**\n` +
    ` * Auto-generated by tools/bake-sunlit-meadow.mjs — DO NOT EDIT MANUALLY.\n` +
    ` * Packed [cx, cy, cz, yaw, sx, sy, sz] static BoxCollider3D records (${solidColliderCount} playable-basin flora/geology props)\n` +
    ` * streamed in O(1) by WorldFloraColliderManager.\n` +
    ` */\n` +
    `export const SUNLIT_MEADOW_PROP_COLLIDERS: readonly number[] = [\n` +
    `    ${packedPropColliders.join(',')}\n` +
    `];\n`,
    'utf8',
);
console.log(`Exported ${solidColliderCount} playable-basin flora/geology colliders -> ${path.relative(projectRoot, collidersTsPath)}`);

// ============================================================================
// 3. Assemble Complete Playable Expedition Scene (`assets/scenes/main.node`)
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
function prefabNode(id, name, prefabPath, x, y, z, yaw = 0, s = 1, extraComps = []) {
    return makeNode(id, name, {
        position: { x, y, z },
        rotation: quatY(yaw),
        scale: { x: s, y: s, z: s },
        components: [comp(`c_${id}`, 'PrefabInstance', { prefabPath }), ...extraComps],
    });
}
function boxCol(id, cx, cy, cz, sx, sy, sz, tag = 'default') {
    return comp(id, 'BoxCollider3D', {
        offset: { x: cx, y: cy, z: cz },
        size: { x: sx, y: sy, z: sz },
        surfaceTag: tag,
    });
}

// Native GTIN InstancedMesh3D layers for all forest flora & geology
const floraLayerNodes = floraLayers.map((fl) => {
    const fields = { asset: fl.asset, dataAsset: fl.dataAsset, castShadows: fl.castShadows, receiveShadows: true };
    if (fl.material) fields.material = { path: fl.material };
    return makeNode(`n_sm_flora_${fl.key}`, `Flora_${fl.key}`, {
        components: [comp(`c_sm_flora_${fl.key}`, 'InstancedMesh3D', fields)],
    });
});

// Water planes
const waterPlaneNodes = waterFiles.map((wf) =>
    makeNode(`n_sm_water_${wf.id}`, `Water_${wf.id}`, {
        position: { x: Number(wf.centerX.toFixed(2)), y: 0, z: Number(wf.centerZ.toFixed(2)) },
        components: [
            comp(`c_sm_water_${wf.id}`, 'Mesh3D', {
                asset: `assets/models/sunlit_meadow/terrain/water/${wf.filename}`,
                material: { path: 'assets/materials/stylized_water.material' },
                castShadows: false,
                receiveShadows: true,
            }),
        ],
    }),
);

// 36 POM terrain chunks
const terrainChunkNodes = chunkFiles.map((cf) =>
    makeNode(`n_sm_chunk_${cf.cx}_${cf.cz}`, `TerrainChunk_${cf.cx}_${cf.cz}`, {
        position: { x: Number(cf.centerX.toFixed(2)), y: 0, z: Number(cf.centerZ.toFixed(2)) },
        components: [
            comp(`c_sm_chunk_${cf.cx}_${cf.cz}`, 'Mesh3D', {
                asset: `assets/models/sunlit_meadow/terrain/${cf.filename}`,
                castShadows: false,
                receiveShadows: true,
                material: { path: 'assets/materials/sunlit_meadow_terrain.material' },
            }),
        ],
    }),
);

// ============================================================================
// 4. Handcrafted Expedition Trailer Showstopper Landmarks!
// ============================================================================

const yOutpost = world.sampleHeight(0, -520);
const outpostNode = makeNode('n_dropoff_pad', 'SouthRidgeExtractionOutpost', {
    position: { x: 0, y: yOutpost - 0.08, z: -520 },
    components: [
        comp('c_outpost_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/extraction_outpost.glb', castShadows: true, receiveShadows: true }),
        boxCol('c_outpost_deck', 0, 0.16, 0, 10.2, 0.36, 8.2, 'tarmac'),
        boxCol('c_outpost_tower', 4.25, 4.5, -3.05, 1.5, 9.0, 1.5),
    ],
    children: [
        makeNode('n_outpost_beacon', 'OutpostBeaconLight', {
            position: { x: 4.25, y: 10.2, z: -3.05 },
            components: [comp('c_outpost_beacon', 'Light3D', { lightType: 'point', color: { x: 0.32, y: 0.92, z: 0.98, w: 1 }, intensity: 3.4, range: 26, castShadows: false })],
        }),
    ],
});

// Drive-Through Hollow Fallen Giant Redwood Trunk (aligned along the trail at (-10, -390), 5.3m clear interior!)
const yHollow = world.sampleHeight(-10, -390);
const hollowRedwoodNode = makeNode('n_hollow_redwood', 'HollowRedwoodTunnel', {
    position: { x: -10, y: yHollow - 0.15, z: -390 },
    rotation: quatY(-0.14),
    components: [
        comp('c_hollow_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/hollow_redwood_tunnel.glb', castShadows: true, receiveShadows: true }),
        // Left & Right thick bark wall colliders leaving a full 5.0m x 4.2m drivable center arch!
        boxCol('c_hollow_wl', -3.35, 2.2, 0, 1.5, 4.4, 14.2),
        boxCol('c_hollow_wr',  3.35, 2.2, 0, 1.5, 4.4, 14.2),
        boxCol('c_hollow_top', 0, 4.95, 0, 7.4, 1.2, 14.2),
    ],
});

// Mossy Limestone River Arch spanning cleanly across Riverbend at (-25, 95)
const yArch = world.sampleHeight(-25, 95);
const riverArchNode = makeNode('n_limestone_arch', 'LimestoneRiverArch', {
    position: { x: -25, y: yArch, z: 95 },
    rotation: quatY(-0.68),
    components: [
        comp('c_arch_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/limestone_river_arch.glb', castShadows: true, receiveShadows: true }),
        boxCol('c_arch_pl', -12.2, 3.0, 0, 4.5, 7.0, 4.8),
        boxCol('c_arch_pr',  12.2, 3.0, 0, 4.5, 7.0, 4.8),
    ],
});

// Drivable Timber Safari Bridges spanning ALL THREE crossings of main_game_trail across Riverbend!
const makeTimberBridge = (id, name, cx, cz, yawRad, scaleZ = 1.48) => {
    const sampleCenter = world.sample(cx, cz);
    const dirX = Math.sin(yawRad);
    const dirZ = Math.cos(yawRad);
    const bankA = world.sampleHeight(cx - dirX * 14.0, cz - dirZ * 14.0);
    const bankB = world.sampleHeight(cx + dirX * 14.0, cz + dirZ * 14.0);
    const deckY = Math.max((bankA + bankB) * 0.5, (sampleCenter.waterY > -100 ? sampleCenter.waterY + 1.05 : sampleCenter.h + 0.65));
    return makeNode(id, name, {
        position: { x: Number(cx.toFixed(2)), y: Number(deckY.toFixed(2)), z: Number(cz.toFixed(2)) },
        rotation: quatY(yawRad),
        scale: { x: 1.08, y: 1.0, z: scaleZ },
        components: [
            comp(`c_${id}_m`, 'Mesh3D', { asset: 'assets/models/world/landmarks/timber_safari_bridge.glb', castShadows: true, receiveShadows: true }),
            boxCol(`c_${id}_deck`, 0, 0.08, 0, 7.1, 0.36, 21.0, 'dirt'),
            boxCol(`c_${id}_rl`, -3.5, 1.25, 0, 0.4, 2.2, 19.8),
            boxCol(`c_${id}_rr`,  3.5, 1.25, 0, 0.4, 2.2, 19.8),
        ],
    });
};

// 1. Central Riverbend Timber Safari Bridge at (25, 55)
const safariBridgeNode = makeTimberBridge('n_safari_bridge', 'RiverbendSafariBridge', 25, 55, 0.72, 1.48);
// 2. West Riverbend Timber Safari Bridge where main_game_trail [-162,-95 -> -145,-5] crosses riverbend_main at (-154, -52)!
const westBridgeNode = makeTimberBridge('n_west_bridge', 'WestRiverbendBridge', -154, -52, 0.19, 1.62);
// 3. East Riverbend Timber Safari Bridge where main_game_trail [145,-55 -> 178,-145] crosses riverbend_main at (168, -120)!
const eastBridgeNode = makeTimberBridge('n_east_bridge', 'EastRiverbendBridge', 168, -120, -0.35, 1.62);

// Ranger Fire-Lookout Watchtower overlooking Riverbend from central forested knoll at (38, -48)
const yTower = world.sampleHeight(38, -48);
const watchtowerNode = makeNode('n_watchtower', 'RiverbendWatchtower', {
    position: { x: 38, y: yTower, z: -48 },
    rotation: quatY(-0.72),
    components: [
        comp('c_wt_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/ranger_watchtower.glb', castShadows: true, receiveShadows: true }),
        boxCol('c_wt_col', 0, 4.5, 0, 5.2, 9.0, 5.2),
    ],
});

// Half-buried Ancient Fossil Ribcage Outcrop near Velociraptor ambush trails at (135, 115)
const yFossil = world.sampleHeight(135, 115);
const fossilNode = makeNode('n_fossil_ribcage', 'FossilRibcageOutcrop', {
    position: { x: 135, y: yFossil, z: 115 },
    rotation: quatY(0.42),
    components: [
        comp('c_fos_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/fossil_ribcage_outcrop.glb', castShadows: true, receiveShadows: true }),
        boxCol('c_fos_c', 0, 1.2, 0, 7.5, 2.4, 3.8),
    ],
});

// On-Foot-Only Secret Redwood & Boulder Squeeze at (292, 185) — wedged tight wall-to-wall into the narrow cliff cleft!
const ySqueeze = world.sampleHeight(292, 185);
console.log(
    '[SecretCleft profile] out264=', world.sampleHeight(264, 172).toFixed(2),
    'in280=', world.sampleHeight(280, 181).toFixed(2),
    'sq292=', ySqueeze.toFixed(2),
    'past304=', world.sampleHeight(304, 191).toFixed(2),
    'past320=', world.sampleHeight(320, 200).toFixed(2),
    'wallN=', world.sampleHeight(286, 206).toFixed(2),
    'wallS=', world.sampleHeight(298, 164).toFixed(2),
);
const secretSqueezeNode = makeNode('n_secret_squeeze', 'SecretMeadowOnFootSqueeze', {
    position: { x: 292, y: ySqueeze - 2.35, z: 185 },
    rotation: quatY(1.32), // Gap opens East-West along the hidden grassy cleft!
    scale: { x: 1.78, y: 1.78, z: 1.48 },
    components: [
        comp('c_sq_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/secret_redwood_squeeze.glb', castShadows: true, receiveShadows: true }),
        // Exact flanking boulder colliders leaving ~2.35m clear center width (Wrangler strolls right through at 26° slope; 2.8m Rig cannot pass!)
        boxCol('c_sq_l', -3.26, 3.0, 0, 5.2, 5.2, 5.2),
        boxCol('c_sq_r',  3.26, 3.0, 0, 5.2, 5.2, 5.2),
        boxCol('c_sq_top', 0, 4.65, 0, 14.0, 1.8, 3.2),
    ],
});

// Outer-Corner Discovery Landmarks: Far-North Highland Lookout & SE Basalt Fossil Outcrop!
const yNorthTower = world.sampleHeight(78, 525);
const northWatchtowerNode = makeNode('n_north_watchtower', 'HighlandTarnWatchtower', {
    position: { x: 78, y: yNorthTower, z: 525 },
    rotation: quatY(2.85),
    components: [
        comp('c_nwt_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/ranger_watchtower.glb', castShadows: true, receiveShadows: true }),
        boxCol('c_nwt_col', 0, 4.5, 0, 5.2, 9.0, 5.2),
    ],
});
const ySeFossil = world.sampleHeight(478, -372);
const seFossilNode = makeNode('n_se_fossil', 'BasaltSpringFossilOutcrop', {
    position: { x: 478, y: ySeFossil, z: -372 },
    rotation: quatY(-0.85),
    components: [
        comp('c_sefos_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/fossil_ribcage_outcrop.glb', castShadows: true, receiveShadows: true }),
        boxCol('c_sefos_c', 0, 1.2, 0, 7.5, 2.4, 3.8),
    ],
});
const yNwCamp = world.sampleHeight(-408, 362);
const nwCampNode = makeNode('n_nw_camp', 'ElderPondRangerCamp', {
    position: { x: -408, y: yNwCamp, z: 362 },
    rotation: quatY(0.65),
    components: [
        comp('c_nwcmp_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/homestead_supply_kit.glb', castShadows: true, receiveShadows: true }),
        boxCol('c_nwcmp_c', 0, 0.7, 0, 2.8, 1.4, 2.2),
    ],
    children: [
        makeNode('n_nw_campfire', 'ElderPondCampfire', {
            position: { x: 3.4, y: 0, z: 1.8 },
            components: [
                comp('c_nwcf_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/stone_campfire.glb', castShadows: true, receiveShadows: true }),
            ],
        }),
    ],
});

// Secret Hidden Meadow Waterfall Cascade pouring down the East cliff into the crystal grotto pool!
const yFall = world.sampleHeight(446, 232);
const waterfallNode = makeNode('n_secret_waterfall', 'SecretMeadowWaterfall', {
    position: { x: 446, y: 7.60, z: 232 },
    rotation: quatY(-Math.PI * 0.52),
    components: [
        comp('c_wf_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/waterfall_cascade.glb', castShadows: true, receiveShadows: true }),
        boxCol('c_wf_c', 0, 4.5, -1.6, 10.0, 9.5, 3.8),
    ],
});

// Northern Field Extraction Pad beside the Triceratops Boulder Glade (sits flush on graded north_field_outpost terrace!)
const yNorthPad = world.sampleHeight(-55, 315);
const northPadNode = makeNode('n_north_field_pad', 'NorthernFieldOutpost', {
    position: { x: -55, y: yNorthPad - 0.08, z: 315 },
    rotation: quatY(2.65),
    components: [
        comp('c_npad_m', 'Mesh3D', { asset: 'assets/models/world/landmarks/extraction_outpost.glb', castShadows: true, receiveShadows: true }),
        boxCol('c_npad_deck', 0, 0.16, 0, 10.2, 0.36, 8.2, 'tarmac'),
        boxCol('c_npad_tower', 4.25, 4.5, -3.05, 1.5, 9.0, 1.5),
    ],
});

// 6 Dedicated Triceratops Charge-Stagger Boulder Colliders (matching our 6 Hero Mossy Boulders!)
const trikeBoulderCoords = [
    [-178, 240, 2.4], [-165, 292, 2.3], [-112, 288, 2.5],
    [-108, 235, 2.2], [-145, 212, 2.4], [-182, 274, 2.3],
];
const trikeBoulderCols = trikeBoulderCoords.map(([bx, bz, rad], i) =>
    makeNode(`n_trike_bcol_${i}`, `StaggerBoulder_${i}`, {
        position: { x: bx, y: world.sampleHeight(bx, bz), z: bz },
        components: [boxCol(`c_tbcol_${i}`, 0, rad * 0.65, 0, rad * 1.9, rad * 1.4, rad * 1.9)],
    }),
);

// ============================================================================
// 5. Living Dinosaur Herds Placed in Their Ecological Habitats!
// ============================================================================
// Total 16 wild dinosaurs across 4 iconic encounter zones:
//   - 6 Gallimimus grazing around the SW Wildflower Pond Clearing
//   - 3 Triceratops patrolling the NW Mossy-Boulder Pond Glade
//   - 4 Velociraptors hunting along the shaded Riverbend & Fossil Ribcage trails
//   - 3 Calm 3-Star Photo Gallimimus inside the On-Foot-Only Secret Hidden Meadow!

const dinoSpawns = [
    // SW Wildflower Pond Gallimimus Flock (6 — all strictly on dry wildflower meadow banks outside pond!)
    { id: 'galli_sw_1', name: 'Gallimimus_SW_1', prefab: 'assets/prefabs/dinos/gallimimus.node', x: -52,  z: -236, yaw: 0.5 },
    { id: 'galli_sw_2', name: 'Gallimimus_SW_2', prefab: 'assets/prefabs/dinos/gallimimus.node', x: -124, z: -252, yaw: 1.9 },
    { id: 'galli_sw_3', name: 'Gallimimus_SW_3', prefab: 'assets/prefabs/dinos/gallimimus.node', x: -140, z: -206, yaw: 2.8 },
    { id: 'galli_sw_4', name: 'Gallimimus_SW_4', prefab: 'assets/prefabs/dinos/gallimimus.node', x: -48,  z: -194, yaw: -0.9 },
    { id: 'galli_sw_5', name: 'Gallimimus_SW_5', prefab: 'assets/prefabs/dinos/gallimimus.node', x: -94,  z: -172, yaw: -2.1 },
    { id: 'galli_sw_6', name: 'Gallimimus_SW_6', prefab: 'assets/prefabs/dinos/gallimimus.node', x: -120, z: -174, yaw: 0.2 },
    // NW Mossy-Boulder Glade Triceratops Herd (3 — all cleanly on dry glade outside NW pond!)
    { id: 'trike_nw_1', name: 'Triceratops_NW_1', prefab: 'assets/prefabs/dinos/triceratops.node', x: -102, z: 248, yaw: 1.1 },
    { id: 'trike_nw_2', name: 'Triceratops_NW_2', prefab: 'assets/prefabs/dinos/triceratops.node', x: -168, z: 218, yaw: -0.6 },
    { id: 'trike_nw_3', name: 'Triceratops_NW_3', prefab: 'assets/prefabs/dinos/triceratops.node', x: -138, z: 296, yaw: 2.4 },
    // Central Riverbend & Fossil Ribcage Velociraptor Pack (4)
    { id: 'raptor_rb_1', name: 'Velociraptor_RB_1', prefab: 'assets/prefabs/dinos/velociraptor.node', x: 118, z: -22,  yaw: 0.8 },
    { id: 'raptor_rb_2', name: 'Velociraptor_RB_2', prefab: 'assets/prefabs/dinos/velociraptor.node', x: 146, z:  28,  yaw: 2.2 },
    { id: 'raptor_rb_3', name: 'Velociraptor_RB_3', prefab: 'assets/prefabs/dinos/velociraptor.node', x: 122, z:  92,  yaw: -1.4 },
    { id: 'raptor_rb_4', name: 'Velociraptor_RB_4', prefab: 'assets/prefabs/dinos/velociraptor.node', x: 168, z: -68,  yaw: -0.3 },
    // On-Foot Secret Hidden Meadow Peaceful Photo Herd (3)
    { id: 'galli_sec_1', name: 'Gallimimus_Secret_1', prefab: 'assets/prefabs/dinos/gallimimus.node', x: 356, z: 215, yaw: 0.6 },
    { id: 'galli_sec_2', name: 'Gallimimus_Secret_2', prefab: 'assets/prefabs/dinos/gallimimus.node', x: 374, z: 254, yaw: 2.1 },
    { id: 'galli_sec_3', name: 'Gallimimus_Secret_3', prefab: 'assets/prefabs/dinos/gallimimus.node', x: 392, z: 188, yaw: -1.1 },
    // Outer-Corner Off-Trail Backcountry Watering Hole Herds (10 extra wild dinos — guaranteed dry banks!)
    { id: 'galli_csw_1', name: 'Gallimimus_FernSpring_1', prefab: 'assets/prefabs/dinos/gallimimus.node', x: -414, z: -318, yaw: 0.9 },
    { id: 'galli_csw_2', name: 'Gallimimus_FernSpring_2', prefab: 'assets/prefabs/dinos/gallimimus.node', x: -486, z: -372, yaw: -1.4 },
    { id: 'galli_csw_3', name: 'Gallimimus_FernSpring_3', prefab: 'assets/prefabs/dinos/gallimimus.node', x: -440, z: -384, yaw: 2.2 },
    { id: 'trike_csw_1', name: 'Triceratops_FernSpring_1', prefab: 'assets/prefabs/dinos/triceratops.node', x: -498, z: -332, yaw: 0.3 },
    { id: 'trike_cnw_1', name: 'Triceratops_ElderPond_1', prefab: 'assets/prefabs/dinos/triceratops.node', x: -404, z: 412, yaw: -0.8 },
    { id: 'trike_cnw_2', name: 'Triceratops_ElderPond_2', prefab: 'assets/prefabs/dinos/triceratops.node', x: -490, z: 364, yaw: 1.7 },
    { id: 'raptor_cse_1', name: 'Velociraptor_BasaltSpring_1', prefab: 'assets/prefabs/dinos/velociraptor.node', x: 406, z: -312, yaw: 2.5 },
    { id: 'raptor_cse_2', name: 'Velociraptor_BasaltSpring_2', prefab: 'assets/prefabs/dinos/velociraptor.node', x: 492, z: -358, yaw: -0.6 },
    { id: 'galli_cn_1', name: 'Gallimimus_HighlandTarn_1', prefab: 'assets/prefabs/dinos/gallimimus.node', x: -2, z: 496, yaw: 1.1 },
    { id: 'galli_cn_2', name: 'Gallimimus_HighlandTarn_2', prefab: 'assets/prefabs/dinos/gallimimus.node', x: 70, z: 498, yaw: -1.9 },
];

// Validate every dino spawn is guaranteed dry (>= 10m outside every pond & river)!
const isSpawnWet = (x, z) => {
    const s = world.sample(x, z);
    if (s.waterDepth > 0.01 || s.bankWetness > 0.25 || s.surface === 'water') return true;
    for (const w of SUNLIT_MEADOW_SPEC.waterways) {
        if (w.cx !== undefined && Math.hypot((x - w.cx) / (w.rx + 10), (z - w.cz) / (w.rz + 10)) < 1.0) return true;
    }
    return false;
};
for (const d of dinoSpawns) {
    if (isSpawnWet(d.x, d.z)) {
        let fixed = false;
        for (let r = 8; r <= 48 && !fixed; r += 6) {
            for (let k = 0; k < 16; k++) {
                const a = (k / 16) * Math.PI * 2;
                const tx = d.x + Math.cos(a) * r;
                const tz = d.z + Math.sin(a) * r;
                if (!isSpawnWet(tx, tz)) {
                    console.log(`[DinoSpawn dry-fix] ${d.name}: (${d.x},${d.z}) -> (${tx.toFixed(1)},${tz.toFixed(1)})`);
                    d.x = Number(tx.toFixed(1));
                    d.z = Number(tz.toFixed(1));
                    fixed = true;
                    break;
                }
            }
        }
    }
}

const dinoNodes = dinoSpawns.map((d) =>
    prefabNode(`n_dino_${d.id}`, d.name, d.prefab, d.x, world.sampleHeight(d.x, d.z), d.z, d.yaw),
);

// Spawn Safari Rig & Wrangler right at South Ridge Extraction Outpost facing North toward the Hollow Redwood Tunnel!
const spawnX = 0.0, spawnZ = -504.0;
const spawnY = world.sampleHeight(spawnX, spawnZ);

const mainScene = {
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
                    components: [comp('c_wm', 'WorldManager', { dropoffPadNode: 'n_dropoff_pad', dropoffRadius: 11.5, defaultHaulMode: 'lively' })],
                }),
                // Warm golden-hour cathedral forest atmosphere settings (rich sun contrast + gentle valley mist!)
                makeNode('n12', 'SceneSettings', {
                    components: [
                        comp('c13', 'SceneSettings3D', {
                            lightingQuality: 'inherit', ambientColor: { x: 1, y: 0.98, z: 0.94, w: 1 }, ambientIntensity: 0.16,
                            skyLightMode: 'inherit', skyLightIntensity: 1.0, specularIblIntensity: 1.0, skyLightSource: 'skybox',
                            skyZenithColor: { x: 0.24, y: 0.48, z: 0.88, w: 1 }, skyHorizonColor: { x: 0.82, y: 0.84, z: 0.78, w: 1 }, skyGroundColor: { x: 0.20, y: 0.22, z: 0.15, w: 1 },
                            multiBounceAo: 1, backgroundMode: 'default', backgroundColor: { x: 0, y: 0, z: 0, w: 1 },
                            fogMode: 'height', fogColor: { x: 0.76, y: 0.82, z: 0.80, w: 1 }, fogNear: 1, fogFar: 1000, fogDensity: 0.0022,
                            fogHeight: 4.0, fogHeightFalloff: 0.075, fogMaxOpacity: 0.46, fogStartDistance: 65,
                            fogInscatteringColor: { x: 1.0, y: 0.84, z: 0.56, w: 1 }, fogInscatteringExponent: 7, fogInscatteringIntensity: 0.68,
                            toneMapping: 'aces', toneMappingExposure: 1.02, postProcessMode: 'inherit', antiAliasing: 'inherit',
                            autoExposure: 'inherit', autoExposureMinEv: -1.5, autoExposureMaxEv: 2, autoExposureSpeed: 2.5,
                            saturation: 1.04, contrast: 1.02, vignetteIntensity: 0, ssrQuality: 'inherit', ssrIntensity: 0.75, ssrMaxDistance: 40,
                            ssgiQuality: 'inherit', ssgiIntensity: 0.7, ssgiRadius: 8, bloomEnabled: 'inherit', bloomThreshold: 0.8,
                            bloomSoftKnee: 0.5, bloomIntensity: 0.28, bloomRadius: 1, aoQuality: 'inherit', aoRadius: 1.6, aoIntensity: 1, aoBias: 0.03,
                            shadowMapSize: null, shadowBias: null, shadowNormalBias: null, shadowIntensity: 1, shadowRadius: 1, shadowDistance: null,
                            shadowFit: 'inherit', shadowQuality: 'inherit', shadowCascades: null, contactShadows: 'inherit', contactShadowLength: 0.45, contactShadowIntensity: 0.65,
                        }),
                    ],
                }),
            ],
        }),
        makeNode('n_hud', 'HudController', { renderSpace: 'screen', components: [comp('c_hud', 'GameHud', {})] }),
        makeNode('n_sky', 'ExpeditionSkybox', {
            components: [
                comp('c_sky', 'Skybox3D', {
                    drawOrder: 0, mode: 'procedural', exposure: 1.05, rotation: 0,
                    positiveX: '', negativeX: '', positiveY: '', negativeY: '', positiveZ: '', negativeZ: '',
                    sunSync: 'auto', cloudCoverage: 0.9, sunDirection: { x: 0.44, y: 0.62, z: -0.65 },
                    sunColor: { x: 1.0, y: 0.90, z: 0.70, w: 1.0 }, sunIntensity: 1.35,
                    skyTint: { x: 0.42, y: 0.72, z: 0.96, w: 1.0 }, groundColor: { x: 0.32, y: 0.44, z: 0.28, w: 1.0 },
                    horizonSharpness: 1.4, atmosphereThickness: 1.25, mieCoefficient: 0.006, mieDirectionalG: 0.82, rayleighCoefficient: 1.9,
                    topColor: { x: 0.45, y: 0.68, z: 0.98, w: 1.0 }, bottomColor: { x: 1.0, y: 0.94, z: 0.84, w: 1.0 },
                    gradientExponent: 1, backgroundColor: { x: 0.5, y: 0.5, z: 0.5, w: 1.0 },
                }),
            ],
        }),
        makeNode('n_cam', 'MainCamera', {
            position: { x: spawnX, y: spawnY + 4.8, z: spawnZ - 11.0 },
            rotation: { x: 0.08, y: 0, z: 0, w: 0.9968 },
            components: [
                comp('c_cam', 'Camera', { isMain: true, orthographic: false, verticalFov: 0.96, near: 0.15, far: 3400, resizeMode: 'hor-plus' }),
                comp('c_chase', 'VehicleChaseCamera', { followDistance: 7.8, followHeight: 3.0, lookAheadDistance: 4.6, lookTargetHeight: 1.1 }),
            ],
        }),
        prefabNode('n_player_inst', 'Player', 'assets/prefabs/player/player.node', spawnX - 4.2, spawnY + 1.0, spawnZ),
        prefabNode('n_rig_inst', 'SafariRig', 'assets/prefabs/vehicles/safari_rig.node', spawnX, spawnY + 1.05, spawnZ),
        makeNode('n_sm_terrain', 'SunlitMeadowTerrainRoot', {
            components: [
                comp('c_sm_hf', 'HeightfieldCollider3D', {
                    dataAsset: 'assets/models/sunlit_meadow/terrain/sunlit_meadow_heightfield.bin',
                    rows: 289, cols: 289, cellSizeX: 1600 / 288, cellSizeZ: 1600 / 288,
                    centered: true, thickness: 4.0, friction: 0.76, surfaceTag: 'grass',
                }),
                comp('c_sm_phys', 'RanchTerrainPhysics', { heightfield: 'c_sm_hf', worldId: 'sunlit_meadow' }),
            ],
            children: terrainChunkNodes,
        }),
        makeNode('n_sm_horizon', 'SunlitMeadowHorizonSkirt', {
            components: [comp('c_sm_horizon', 'Mesh3D', { asset: 'assets/models/sunlit_meadow/terrain/horizon_skirt.glb', castShadows: false, receiveShadows: false })],
        }),
        makeNode('n_sm_water', 'SunlitMeadowWaterPlanes', { children: waterPlaneNodes }),
        makeNode('n_sm_landmarks', 'ExpeditionLandmarks', {
            children: [
                outpostNode,
                hollowRedwoodNode,
                riverArchNode,
                safariBridgeNode,
                westBridgeNode,
                eastBridgeNode,
                watchtowerNode,
                fossilNode,
                secretSqueezeNode,
                waterfallNode,
                northPadNode,
                northWatchtowerNode,
                seFossilNode,
                nwCampNode,
                ...trikeBoulderCols,
            ],
        }),
        makeNode('n_sm_flora', 'SunlitMeadowForestFlora', {
            components: [
                comp('c_sm_flora_cols', 'WorldFloraColliderManager', { worldId: 'sunlit_meadow' }),
            ],
            children: floraLayerNodes,
        }),
        makeNode('n_sm_grass', 'SunlitMeadowGrassAndWildflowers', {
            components: [
                comp('c_sm_grass_near', 'InstancedMesh3D', { asset: '', castShadows: false, receiveShadows: true, material: { path: 'assets/materials/sunlit_meadow_grass.material' } }),
                comp('c_sm_grass_ctrl', 'RanchShellGrass', {
                    worldId: 'sunlit_meadow',
                    maxGrassHeight: 0.66, nearFadeEnd: 38.0, fadeStart: 74.0, fadeEnd: 94.0, trampleRecoverySeconds: 4.5,
                    shellMesh: 'c_sm_grass_near', midMesh: 'c_sm_grass_mid', flowerMesh: 'c_sm_wildflowers',
                }),
            ],
            children: [
                makeNode('n_sm_grass_mid', 'SunlitMeadowGrassMid', {
                    components: [comp('c_sm_grass_mid', 'InstancedMesh3D', { asset: '', castShadows: false, receiveShadows: true, material: { path: 'assets/materials/sunlit_meadow_grass.material' } })],
                }),
                makeNode('n_sm_wildflowers', 'SunlitMeadowWildflowerCarpet', {
                    components: [comp('c_sm_wildflowers', 'InstancedMesh3D', { asset: '', castShadows: false, receiveShadows: true, material: { path: 'assets/materials/wildflower_grass.material' } })],
                }),
            ],
        }),
        makeNode('n_sm_ambient_fx', 'SunlitMeadowAmbientFX', {
            components: [
                comp('c_sm_amb', 'AmbientWildlifeFX', { worldId: 'sunlit_meadow', motesMesh: 'c_sm_motes', sunbeamMesh: 'c_sm_beams' }),
            ],
            children: [
                makeNode('n_sm_motes', 'SunlitMeadowButterfliesAndMotes', {
                    components: [comp('c_sm_motes', 'InstancedMesh3D', { asset: '', castShadows: false, receiveShadows: false, material: { path: 'assets/materials/ambient_motes.material' } })],
                }),
                makeNode('n_sm_beams', 'SunlitMeadowCathedralSunbeams', {
                    components: [comp('c_sm_beams', 'InstancedMesh3D', { asset: '', castShadows: false, receiveShadows: false, material: { path: 'assets/materials/sunbeam_shaft.material' } })],
                }),
            ],
        }),
        // Localized Volumetric Atmosphere Volumes (Riverbend Morning Mist, Secret Waterfall Grotto Mist & Redwood Golden Haze!)
        makeNode('n_sm_atmo_volumes', 'ExpeditionAtmosphereVolumes', {
            children: [
                makeNode('n_atmo_riverbend', 'Atmo_RiverbendMist', {
                    position: { x: 45, y: 7.5, z: 35 },
                    components: [
                        comp('c_atmo_rb', 'AtmosphereVolume3D', {
                            shape: 'ellipsoid',
                            extents: { x: 260, y: 15, z: 165 },
                            edgeFalloff: 0.40,
                            heightFalloff: 0.72,
                            blendWeight: 1.0,
                            priority: 1,
                            startDistance: 10.0,
                            fogColor: { x: 0.74, y: 0.85, z: 0.84, w: 1.0 },
                            fogDensity: 0.0075,
                            fogMaxOpacity: 0.56,
                            sunScatter: 0.55,
                            noiseScale: 0.042,
                            noiseStrength: 0.50,
                            driftVelocity: { x: 0.42, y: 0.05, z: -0.26 },
                        }),
                    ],
                }),
                makeNode('n_atmo_secret_grotto', 'Atmo_SecretGrottoMist', {
                    position: { x: 398, y: 18.0, z: 228 },
                    components: [
                        comp('c_atmo_sg', 'AtmosphereVolume3D', {
                            shape: 'ellipsoid',
                            extents: { x: 96, y: 18, z: 86 },
                            edgeFalloff: 0.36,
                            heightFalloff: 0.62,
                            blendWeight: 1.0,
                            priority: 2,
                            startDistance: 4.0,
                            fogColor: { x: 0.94, y: 0.92, z: 0.76, w: 1.0 },
                            fogDensity: 0.0115,
                            fogMaxOpacity: 0.64,
                            sunScatter: 0.72,
                            emissiveColor: { x: 1.0, y: 0.86, z: 0.48, w: 1.0 },
                            emissiveIntensity: 0.08,
                            noiseScale: 0.065,
                            noiseStrength: 0.58,
                            driftVelocity: { x: -0.32, y: 0.14, z: 0.18 },
                        }),
                    ],
                }),
                makeNode('n_atmo_redwood_haze', 'Atmo_RedwoodCanopyHaze', {
                    position: { x: -45, y: 22.0, z: -120 },
                    components: [
                        comp('c_atmo_rw', 'AtmosphereVolume3D', {
                            shape: 'box',
                            extents: { x: 460, y: 34, z: 420 },
                            edgeFalloff: 0.38,
                            heightFalloff: 0.48,
                            blendWeight: 1.0,
                            priority: 0,
                            startDistance: 24.0,
                            fogColor: { x: 0.88, y: 0.82, z: 0.66, w: 1.0 },
                            fogDensity: 0.0024,
                            fogMaxOpacity: 0.34,
                            sunScatter: 0.65,
                            noiseScale: 0.025,
                            noiseStrength: 0.35,
                            driftVelocity: { x: 0.28, y: 0.03, z: 0.16 },
                        }),
                    ],
                }),
            ],
        }),
        makeNode('n_sm_dinos', 'WildDinoHerds', { children: dinoNodes }),
        // Warm golden-hour cathedral directional sun with crisp camera-fit shadows
        makeNode('n_sun', 'SunKeyLight', {
            position: { x: -45, y: 72, z: -55 },
            rotation: { x: 0.34, y: -0.34, z: 0.13, w: 0.867 },
            components: [
                comp('c_sun', 'Light3D', {
                    lightType: 'directional', color: { x: 1.0, y: 0.91, z: 0.76, w: 1.0 }, intensity: 3.05,
                    range: 10, angle: 45, affectsAllLayers: true, castShadows: true,
                    shadowMapSize: null, shadowBias: -0.0005, shadowNormalBias: 0.025, shadowIntensity: 1,
                    shadowRadius: null, shadowDistance: null, shadowFit: 'camera', shadowQuality: 'pcf-soft', shadowCascades: null,
                }),
            ],
        }),
    ],
};

const mainScenePath = path.join(projectRoot, 'assets', 'scenes', 'sunlit_meadow.node');
fs.mkdirSync(path.dirname(mainScenePath), { recursive: true });
fs.writeFileSync(mainScenePath, JSON.stringify(mainScene, null, 2) + '\n', 'utf8');
console.log(
    `Wrote Expedition 1 assets/scenes/sunlit_meadow.node (${terrainChunkNodes.length} chunks, ${totalFloraInstances} forest flora props in ${floraLayerNodes.length} GTIN layers, ` +
    `${dinoNodes.length} wild dinos across 4 habitats, spawnY=${spawnY.toFixed(2)})`,
);
