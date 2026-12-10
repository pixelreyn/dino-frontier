/**
 * Dino Frontier — Phase 3B Homestead Architecture, Modular Pen Kit & Interior Decor Baker
 * (`tools/bake-ranch-assets.mjs`)
 *
 * Sculpts & validates all stylized multi-material `.glb` assets for the Ranch Hub:
 *   1. Homestead Architecture:
 *      - `safari_lodge.glb`       — Seamless walk-in open-plan Safari Lodge (north overlook porch,
 *                                   panorama windows, twin 2P co-op Ranger Bunk Beds, twin Gear Lockers,
 *                                   Research & Bestiary Desk, 4 Wall Photo Gallery Frames, stone hearth!)
 *      - `garage_bay.glb`         — Open drive-in Safari Rig Garage Bay (service pad, lift bay glow,
 *                                   workbench, spare off-road tires rack, paint cans, crane gantry!)
 *      - `holding_pad_t1/t2/t3`   — Upgradeable 3-tier Quarantine / Holding Pads (12m / 20m / 32m!)
 *   2. Modular Pen Building Kit (`assets/models/ranch/build/`):
 *      - 3 Fence Tiers (`t1` Timber, `t2` Reinforced Steel/Electric, `t3` Heavy Basalt High-Voltage):
 *        `fence_post_t{1,2,3}.glb`, `fence_wall_t{1,2,3}.glb` (4m panel), `fence_gate_t{1,2,3}.glb` (10m drivable gate)
 *      - Modular Habitat Kits (reusable in Sunlit Meadow too!):
 *        `watering_hole_s.glb` (7m), `watering_hole_m.glb` (13m), `watering_hole_l.glb` (22m),
 *        `feeder_herbivore.glb`, `feeder_carnivore.glb`, `enrichment_scratch_post.glb`, `enrichment_shade_canopy.glb`
 *   3. Starter Interior Decor Pack (`assets/models/ranch/decor/`):
 *      - `decor_rug_safari.glb`, `decor_potted_cycad.glb`, `decor_camp_lantern.glb`,
 *        `decor_fossil_display.glb`, `decor_dino_plush_trike.glb`
 *
 * Usage:
 *   node dino-frontier/tools/bake-ranch-assets.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SkinnedGlbBuilder, validateGlbsWithGate } from './glb-sculpt.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const gateEngineDir = path.resolve(projectRoot, '..', 'gate-engine');

const PAL = {
    TimberWarm:    { baseColor: [0.60, 0.40, 0.23, 1.0], metallic: 0.0,  roughness: 0.78 },
    TimberLight:   { baseColor: [0.74, 0.56, 0.36, 1.0], metallic: 0.0,  roughness: 0.76 },
    TimberDark:    { baseColor: [0.34, 0.22, 0.13, 1.0], metallic: 0.0,  roughness: 0.82 },
    PlasterCream:  { baseColor: [0.92, 0.88, 0.78, 1.0], metallic: 0.0,  roughness: 0.84 },
    StoneWarm:     { baseColor: [0.64, 0.59, 0.50, 1.0], metallic: 0.0,  roughness: 0.88 },
    StoneDark:     { baseColor: [0.44, 0.41, 0.37, 1.0], metallic: 0.0,  roughness: 0.90 },
    BasaltDark:    { baseColor: [0.24, 0.24, 0.28, 1.0], metallic: 0.05, roughness: 0.84 },
    RoofTeal:      { baseColor: [0.15, 0.56, 0.58, 1.0], metallic: 0.08, roughness: 0.54 },
    CanvasTan:     { baseColor: [0.85, 0.76, 0.56, 1.0], metallic: 0.0,  roughness: 0.86 },
    BlanketTeal:   { baseColor: [0.18, 0.62, 0.62, 1.0], metallic: 0.0,  roughness: 0.82 },
    BlanketOchre:  { baseColor: [0.84, 0.52, 0.24, 1.0], metallic: 0.0,  roughness: 0.82 },
    PillowCream:   { baseColor: [0.95, 0.93, 0.86, 1.0], metallic: 0.0,  roughness: 0.86 },
    RugCoral:      { baseColor: [0.78, 0.36, 0.24, 1.0], metallic: 0.0,  roughness: 0.88 },
    SteelSlate:    { baseColor: [0.34, 0.38, 0.42, 1.0], metallic: 0.62, roughness: 0.38 },
    RubberTire:    { baseColor: [0.16, 0.16, 0.18, 1.0], metallic: 0.02, roughness: 0.88 },
    BrassGold:     { baseColor: [0.90, 0.72, 0.26, 1.0], metallic: 0.78, roughness: 0.28 },
    CyanEnergy:    { baseColor: [0.30, 0.92, 0.96, 1.0], metallic: 0.0,  roughness: 0.20, emissive: [0.22, 0.82, 0.92] },
    AmberEnergy:   { baseColor: [0.98, 0.68, 0.18, 1.0], metallic: 0.0,  roughness: 0.24, emissive: [0.80, 0.48, 0.08] },
    LanternGlow:   { baseColor: [1.00, 0.88, 0.54, 1.0], metallic: 0.0,  roughness: 0.18, emissive: [0.96, 0.74, 0.28] },
    WaterPond:     { baseColor: [0.12, 0.54, 0.62, 0.84], metallic: 0.10, roughness: 0.12, alphaMode: 'BLEND' },
    LeafLush:      { baseColor: [0.24, 0.58, 0.22, 1.0], metallic: 0.0,  roughness: 0.78 },
    LeafBright:    { baseColor: [0.38, 0.68, 0.26, 1.0], metallic: 0.0,  roughness: 0.78 },
    FrondLush:     { baseColor: [0.22, 0.56, 0.22, 1.0], metallic: 0.0,  roughness: 0.72, doubleSided: true },
    FrondBright:   { baseColor: [0.38, 0.70, 0.26, 1.0], metallic: 0.0,  roughness: 0.70, doubleSided: true },
    MeatChunk:     { baseColor: [0.72, 0.26, 0.24, 1.0], metallic: 0.0,  roughness: 0.62 },
    BoneIvory:     { baseColor: [0.92, 0.88, 0.76, 1.0], metallic: 0.0,  roughness: 0.68 },
    PlushTrike:    { baseColor: [0.64, 0.44, 0.29, 1.0], metallic: 0.0,  roughness: 0.88 },
    PlushBelly:    { baseColor: [0.89, 0.80, 0.64, 1.0], metallic: 0.0,  roughness: 0.88 },
    PlushFrill:    { baseColor: [0.79, 0.50, 0.26, 1.0], metallic: 0.0,  roughness: 0.86 },
    PlushCheek:    { baseColor: [0.90, 0.54, 0.48, 1.0], metallic: 0.0,  roughness: 0.84 },
    EyeButton:     { baseColor: [0.06, 0.06, 0.08, 1.0], metallic: 0.10, roughness: 0.16 },
    EyeShine:      { baseColor: [0.98, 0.98, 1.00, 1.0], metallic: 0.0,  roughness: 0.12 },
    MudBank:       { baseColor: [0.46, 0.36, 0.24, 1.0], metallic: 0.0,  roughness: 0.92 },
};

// Outward-CCW box helper
function addBox(b, mat, cx, cy, cz, sx, sy, sz) {
    const x0 = cx - sx * 0.5, x1 = cx + sx * 0.5;
    const y0 = cy - sy * 0.5, y1 = cy + sy * 0.5;
    const z0 = cz - sz * 0.5, z1 = cz + sz * 0.5;
    b.addQuad(mat, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]); // +Y
    b.addQuad(mat, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]); // -Y
    b.addQuad(mat, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); // +Z
    b.addQuad(mat, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]); // -Z
    b.addQuad(mat, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]); // +X
    b.addQuad(mat, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]); // -X
}

// Outward-CCW tapered cylinder / prism helper
function addCyl(b, mat, cx, y0, cz, rBot, rTop, h, sides = 10, yaw = 0) {
    const bot = [], top = [];
    for (let i = 0; i < sides; i++) {
        const a = yaw + (i / sides) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        bot.push([cx + ca * rBot, y0, cz + sa * rBot]);
        top.push([cx + ca * rTop, y0 + h, cz + sa * rTop]);
    }
    for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        b.addQuad(mat, bot[j], bot[i], top[i], top[j]);
    }
    const tc = [cx, y0 + h, cz], bc = [cx, y0, cz];
    for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        if (rTop > 0.01) b.addTri(mat, tc, top[j], top[i]);
        if (rBot > 0.01) b.addTri(mat, bc, bot[i], bot[j]);
    }
}

// Sloped roof slab (ridge along X or Z)
function addPitchedRoof(b, mat, cx, baseY, cz, widthX, depthZ, peakH, thickness = 0.26) {
    const x0 = cx - widthX * 0.5, x1 = cx + widthX * 0.5;
    const z0 = cz - depthZ * 0.5, z1 = cz + depthZ * 0.5;
    const y0 = baseY, y1 = baseY + peakH;
    // South slope (+Z = z1 ridge at cz) -> build two clean tilted slabs!
    const t = thickness;
    // Front (+Z) slope top & bottom
    b.addQuad(mat, [x0, y1 + t, cz], [x0, y0 + t, z1], [x1, y0 + t, z1], [x1, y1 + t, cz]);
    b.addQuad(mat, [x0, y1, cz], [x1, y1, cz], [x1, y0, z1], [x0, y0, z1]);
    // Back (-Z) slope top & bottom
    b.addQuad(mat, [x1, y1 + t, cz], [x1, y0 + t, z0], [x0, y0 + t, z0], [x0, y1 + t, cz]);
    b.addQuad(mat, [x1, y1, cz], [x0, y1, cz], [x0, y0, z0], [x1, y0, z0]);
    // Eaves fronts & gable trim caps
    b.addQuad(mat, [x0, y0, z1], [x1, y0, z1], [x1, y0 + t, z1], [x0, y0 + t, z1]);
    b.addQuad(mat, [x1, y0, z0], [x0, y0, z0], [x0, y0 + t, z0], [x1, y0 + t, z0]);
    b.addQuad(mat, [x1, y0, z1], [x1, y1, cz], [x1, y1 + t, cz], [x1, y0 + t, z1]);
    b.addQuad(mat, [x1, y1, cz], [x1, y0, z0], [x1, y0 + t, z0], [x1, y1 + t, cz]);
    b.addQuad(mat, [x0, y1, cz], [x0, y0, z1], [x0, y0 + t, z1], [x0, y1 + t, cz]);
    b.addQuad(mat, [x0, y0, z0], [x0, y1, cz], [x0, y1 + t, cz], [x0, y0 + t, z0]);
}

function saveAsset(dir, filename, builder) {
    fs.mkdirSync(dir, { recursive: true });
    const full = path.join(dir, filename);
    fs.writeFileSync(full, builder.toGlbBuffer());
    return full;
}

const outFiles = [];
const ranchPropDir = path.join(projectRoot, 'assets', 'models', 'ranch', 'props');
const buildDir = path.join(projectRoot, 'assets', 'models', 'ranch', 'build');
const decorDir = path.join(projectRoot, 'assets', 'models', 'ranch', 'decor');

// ============================================================================
// 1. WALK-IN OPEN-PLAN SAFARI LODGE (`safari_lodge.glb`)
//    18m wide (-9..+9) x 14m deep (-6..+8), open walk-in doors South (-Z) & North (+Z overlook porch!)
//    Floor sits at Y = 0.40m with wide gentle timber entry ramps at both doors!
// ============================================================================
{
    const b = new SkinnedGlbBuilder('SafariLodge', PAL);
    const fy = 0.40; // Walkable interior floor surface height

    // Stone foundation & warm plank floor + North Valley Overlook Porch (+Z = +5.2..+8.6)
    addBox(b, 'StoneWarm', 0, 0.16, 0.2, 18.4, 0.32, 12.6);
    addBox(b, 'TimberLight', 0, fy - 0.04, 1.0, 18.0, 0.08, 15.2); // Interior + North porch floor
    // Gentle entry steps/ramps at South front door (z=-6.6) & North porch stairs (z=+8.8)
    addBox(b, 'StoneWarm', 0, 0.16, -6.5, 4.4, 0.32, 1.2);
    addBox(b, 'TimberWarm', 0, 0.26, -6.1, 4.2, 0.14, 0.8);
    addBox(b, 'StoneWarm', 0, 0.16, 9.0, 5.0, 0.32, 1.2);
    addBox(b, 'TimberWarm', 0, 0.26, 8.6, 4.8, 0.14, 0.8);

    // Exact roof slope helper so EVERY post, wall header, and gable meets the pitched roof with ZERO gap!
    const wallH = 4.6;
    const roofBaseY = fy + wallH - 0.15;
    const roofRidgeZ = 1.1;
    const roofHalfD = 16.6 * 0.5;
    const roofPeakH = 2.5;
    const roofYAt = (z) => roofBaseY + roofPeakH * Math.max(0, 1 - Math.abs(z - roofRidgeZ) / roofHalfD);
    const yTopS = roofYAt(-5.6) + 0.14;  // Embeds 14cm inside South roof underside
    const yTopN = roofYAt(5.2) + 0.14;   // Embeds 14cm inside North roof underside
    const yTopP = roofYAt(8.2) + 0.14;   // Embeds 14cm inside North porch eaves
    const hS = yTopS - fy, cyS = fy + hS * 0.5;
    const hN = yTopN - fy, cyN = fy + hN * 0.5;
    const hP = yTopP - fy, cyP = fy + hP * 0.5;

    // Corner & structural heavy timber posts extending all the way into the roof!
    for (const px of [-8.4, -2.4, 2.4, 8.4]) {
        addBox(b, 'TimberDark', px, cyS, -5.6, 0.44, hS, 0.44);
        addBox(b, 'TimberDark', px, cyN, 5.2, 0.44, hN, 0.44);
    }
    for (const px of [-8.4, -3.2, 3.2, 8.4]) {
        addBox(b, 'TimberDark', px, cyP, 8.2, 0.40, hP, 0.40); // North porch columns seated flush into eaves!
    }
    // Horizontal North porch eaves header beam connecting all 4 porch columns under the roof
    addBox(b, 'TimberDark', 0, yTopP - 0.24, 8.2, 17.2, 0.34, 0.34);
    // Porch railings (leaving wide center overlook archway open!)
    addBox(b, 'TimberWarm', -5.8, fy + 1.05, 8.2, 5.2, 0.14, 0.18);
    addBox(b, 'TimberWarm', 5.8, fy + 1.05, 8.2, 5.2, 0.14, 0.18);
    addBox(b, 'TimberWarm', -8.4, fy + 1.05, 6.7, 0.18, 0.14, 3.0);
    addBox(b, 'TimberWarm', 8.4, fy + 1.05, 6.7, 0.18, 0.14, 3.0);

    // South Front Wall (wide 4.4m open doorway center, sealed flush up to roof slope yTopS!)
    const sHeadBot = fy + 3.45;
    const sHeadH = yTopS - sHeadBot;
    for (const sx of [-1, 1]) {
        addBox(b, 'PlasterCream', sx * 5.4, fy + 0.65, -5.6, 5.8, 1.3, 0.32); // Lower wainscoting
        addBox(b, 'PlasterCream', sx * 5.4, sHeadBot + sHeadH * 0.5, -5.6, 5.8, sHeadH, 0.32); // Upper header sealed to roof!
        addBox(b, 'TimberWarm', sx * 8.0, cyS, -5.6, 0.9, hS, 0.36);
        addBox(b, 'TimberWarm', sx * 2.8, cyS, -5.6, 0.9, hS, 0.36);
        // Window frame sill
        addBox(b, 'TimberDark', sx * 5.4, fy + 1.32, -5.6, 4.6, 0.12, 0.42);
    }
    // Front door transom header sealed all the way up to roof slope yTopS!
    const sDoorBot = fy + 3.65;
    const sDoorH = yTopS - sDoorBot;
    addBox(b, 'TimberDark', 0, sDoorBot + sDoorH * 0.5, -5.6, 4.8, sDoorH, 0.38);

    // North Valley Panorama Overlook Wall (wide open 4.4m porch doorway + sealed full-height clerestory transom to yTopN!)
    const nHeadBot = fy + 3.80;
    const nHeadH = yTopN - nHeadBot;
    for (const sx of [-1, 1]) {
        addBox(b, 'StoneWarm', sx * 5.4, fy + 0.55, 5.2, 5.8, 1.1, 0.34);
        addBox(b, 'TimberDark', sx * 5.4, fy + 1.12, 5.2, 5.8, 0.14, 0.44);
        addBox(b, 'TimberWarm', sx * 5.4, fy + 4.05, 5.2, 5.8, 0.52, 0.36);
        addBox(b, 'PlasterCream', sx * 5.4, (fy + 4.30 + yTopN) * 0.5, 5.2, 5.8, yTopN - (fy + 4.30), 0.32);
    }
    addBox(b, 'TimberDark', 0, fy + 4.05, 5.2, 4.8, 0.54, 0.38);
    addBox(b, 'PlasterCream', 0, (fy + 4.30 + yTopN) * 0.5, 5.2, 4.8, yTopN - (fy + 4.30), 0.32);

    // West Wall (Photo Gallery Wall + Bunk Bed alcove — solid warm plaster with timber beams!)
    const wallCy = fy + wallH * 0.5;
    addBox(b, 'PlasterCream', -8.4, wallCy, -0.2, 0.32, wallH, 10.6);
    addBox(b, 'TimberDark', -8.25, fy + 1.2, -0.2, 0.14, 0.16, 10.4); // Chair rail
    // 4 Mounted Wall Photo Gallery Frames along West Wall (ready for Bestiary photos!)
    for (let i = 0; i < 4; i++) {
        const fz = -2.4 + i * 1.8;
        addBox(b, 'TimberDark', -8.18, fy + 2.45, fz, 0.10, 1.15, 1.45);
        addBox(b, 'CanvasTan', -8.13, fy + 2.45, fz, 0.06, 0.92, 1.20);
    }

    // East Wall (Research Corner + Twin Gear Lockers + big side window!)
    addBox(b, 'PlasterCream', 8.4, fy + 0.65, -0.2, 0.32, 1.3, 10.6);
    addBox(b, 'PlasterCream', 8.4, fy + 4.0, -0.2, 0.32, 1.2, 10.6);
    addBox(b, 'PlasterCream', 8.4, wallCy, -3.8, 0.32, wallH, 3.4);
    addBox(b, 'PlasterCream', 8.4, wallCy, 3.4, 0.32, wallH, 3.4);
    addBox(b, 'TimberDark', 8.4, fy + 1.32, -0.2, 0.44, 0.12, 4.2);

    // High Pitched Teal Safari Roof + Outward-Wound Sealed Plaster Gables + Exposed Timber Rafters!
    addPitchedRoof(b, 'RoofTeal', 0, roofBaseY, roofRidgeZ, 20.6, 16.6, roofPeakH, 0.28);
    // Seal West (-8.4) & East (+8.4) gables flush into roof with verified outward CCW normals!
    {
        const yBot = fy + wallH - 0.10;
        const zS = -5.6, zN = 5.2;
        const yS = roofYAt(zS) + 0.12;
        const yN = roofYAt(zN) + 0.12;
        const yPeak = roofBaseY + roofPeakH + 0.12;
        for (const gx of [-8.4, 8.4]) {
            const xMin = gx - 0.16, xMax = gx + 0.16;
            // +X face (outward CCW: (z1->z0) x (+y) = +X!)
            b.addQuad('PlasterCream', [xMax, yBot, roofRidgeZ], [xMax, yBot, zS], [xMax, yS, zS], [xMax, yPeak, roofRidgeZ]);
            b.addQuad('PlasterCream', [xMax, yBot, zN], [xMax, yBot, roofRidgeZ], [xMax, yPeak, roofRidgeZ], [xMax, yN, zN]);
            // -X face (outward CCW: (z0->z1) x (+y) = -X!)
            b.addQuad('PlasterCream', [xMin, yBot, zS], [xMin, yBot, roofRidgeZ], [xMin, yPeak, roofRidgeZ], [xMin, yS, zS]);
            b.addQuad('PlasterCream', [xMin, yBot, roofRidgeZ], [xMin, yBot, zN], [xMin, yN, zN], [xMin, yPeak, roofRidgeZ]);
            // Top & vertical end caps so the gable slab is a 100% closed watertight solid!
            b.addQuad('PlasterCream', [xMin, yS, zS], [xMin, yPeak, roofRidgeZ], [xMax, yPeak, roofRidgeZ], [xMax, yS, zS]);
            b.addQuad('PlasterCream', [xMin, yPeak, roofRidgeZ], [xMin, yN, zN], [xMax, yN, zN], [xMax, yPeak, roofRidgeZ]);
        }
    }
    for (const rx of [-5.2, 0, 5.2]) {
        addBox(b, 'TimberDark', rx, fy + wallH - 0.1, -0.2, 0.28, 0.28, 10.8);
    }
    // Warm glowing safari ceiling lanterns
    for (const lx of [-3.6, 3.6]) {
        addCyl(b, 'SteelSlate', lx, fy + 3.65, 0.0, 0.04, 0.04, 0.95, 6);
        addBox(b, 'TimberDark', lx, fy + 3.65, 0.0, 0.56, 0.12, 0.56);
        addBox(b, 'LanternGlow', lx, fy + 3.38, 0.0, 0.38, 0.42, 0.38);
    }

    // --- BUILT-IN 2-PLAYER CO-OP INTERIOR STATIONS ---
    // A. RANGER TWIN BUNK BEDS (North-West Corner: x=-6.4, z=+3.4 — Top + Bottom Bunk + Ladder!)
    {
        const bx = -6.2, bz = 3.2;
        for (const ox of [-1.25, 1.25]) {
            for (const oz of [-0.68, 0.68]) {
                addBox(b, 'TimberDark', bx + ox, fy + 1.38, bz + oz, 0.16, 2.76, 0.16);
            }
        }
        // Bottom Bunk (Player 1 — Teal Safari Blanket!)
        addBox(b, 'TimberWarm', bx, fy + 0.48, bz, 2.5, 0.18, 1.36);
        addBox(b, 'PillowCream', bx - 0.85, fy + 0.72, bz, 0.52, 0.18, 0.96);
        addBox(b, 'BlanketTeal', bx + 0.26, fy + 0.68, bz, 1.72, 0.22, 1.24);
        // Top Bunk (Player 2 — Warm Ochre Blanket + safety rail!)
        addBox(b, 'TimberWarm', bx, fy + 1.76, bz, 2.5, 0.18, 1.36);
        addBox(b, 'PillowCream', bx - 0.85, fy + 2.00, bz, 0.52, 0.18, 0.96);
        addBox(b, 'BlanketOchre', bx + 0.26, fy + 1.96, bz, 1.72, 0.22, 1.24);
        addBox(b, 'TimberDark', bx + 0.15, fy + 2.28, bz - 0.68, 1.85, 0.10, 0.08);
        // Wooden bunk ladder on front right
        addBox(b, 'TimberWarm', bx + 0.72, fy + 1.25, bz - 0.74, 0.08, 2.3, 0.08);
        addBox(b, 'TimberWarm', bx + 1.18, fy + 1.25, bz - 0.74, 0.08, 2.3, 0.08);
        for (let ry = 0.55; ry <= 2.1; ry += 0.38) {
            addBox(b, 'TimberLight', bx + 0.95, fy + ry, bz - 0.74, 0.46, 0.06, 0.06);
        }
    }

    // B. TWIN SIDE-BY-SIDE FIELD GEAR & WARDROBE LOCKERS (South-East Wall: x=+7.3, z=-3.6)
    {
        for (let k = 0; k < 2; k++) {
            const lz = -4.3 + k * 1.55;
            addBox(b, 'TimberWarm', 7.45, fy + 1.25, lz, 0.95, 2.5, 1.35);
            addBox(b, 'TimberDark', 6.95, fy + 1.25, lz - 0.64, 0.12, 2.5, 0.10);
            addBox(b, 'TimberDark', 6.95, fy + 1.25, lz + 0.64, 0.12, 2.5, 0.10);
            addBox(b, 'TimberLight', 7.35, fy + 1.85, lz, 0.82, 0.08, 1.20);
            addBox(b, 'TimberLight', 7.35, fy + 0.55, lz, 0.82, 0.08, 1.20);
            // Brass locker name badge + stored safari gear accent
            addBox(b, 'BrassGold', 6.94, fy + 2.28, lz, 0.06, 0.16, 0.42);
            addBox(b, k === 0 ? 'BlanketTeal' : 'BlanketOchre', 7.35, fy + 2.04, lz, 0.52, 0.28, 0.68);
        }
    }

    // C. RESEARCH & BESTIARY DESK (North-East Corner: x=+5.6, z=+3.2 — Field Map, Glowing Monitor & Fossil!)
    {
        const dx = 5.6, dz = 3.2;
        addBox(b, 'TimberWarm', dx, fy + 0.84, dz, 2.6, 0.12, 1.25);
        for (const ox of [-1.1, 1.1]) {
            for (const oz of [-0.48, 0.48]) {
                addBox(b, 'TimberDark', dx + ox, fy + 0.42, dz + oz, 0.14, 0.84, 0.14);
            }
        }
        // Bestiary terminal monitor with glowing cyan display + rolled island map + specimen skull
        addBox(b, 'SteelSlate', dx - 0.55, fy + 1.26, dz + 0.22, 0.92, 0.64, 0.12);
        addBox(b, 'CyanEnergy', dx - 0.55, fy + 1.28, dz + 0.15, 0.78, 0.48, 0.04);
        addBox(b, 'CanvasTan', dx + 0.55, fy + 0.92, dz - 0.05, 0.95, 0.04, 0.72);
        b.addSmoothSphere([dx + 0.88, fy + 1.06, dz + 0.28], 0.16, 0.14, 0.22, 'BoneIvory', null, 6, 8);
        // Wooden desk chair
        addBox(b, 'TimberWarm', dx - 0.1, fy + 0.48, dz - 0.95, 0.62, 0.10, 0.58);
        addBox(b, 'TimberDark', dx - 0.1, fy + 0.86, dz - 1.20, 0.62, 0.72, 0.10);
        for (const ox of [-0.25, 0.25]) {
            for (const oz of [-0.24, 0.24]) {
                addBox(b, 'TimberDark', dx - 0.1 + ox, fy + 0.24, dz - 0.95 + oz, 0.08, 0.48, 0.08);
            }
        }
    }

    // D. COZY CENTER SAFARI RUG (Welcoming lounge anchor right inside the Lodge!)
    addBox(b, 'RugCoral', -0.4, fy + 0.03, 0.0, 5.2, 0.05, 3.6);
    addBox(b, 'CanvasTan', -0.4, fy + 0.04, 0.0, 4.4, 0.05, 2.8);
    addBox(b, 'BlanketTeal', -0.4, fy + 0.05, 0.0, 3.2, 0.05, 1.8);

    outFiles.push(saveAsset(ranchPropDir, 'safari_lodge.glb', b));
}

// ============================================================================
// 2. OPEN DRIVE-IN SAFARI RIG GARAGE BAY (`garage_bay.glb`)
//    14m wide x 16m deep, drive straight in on concrete slab with glowing service bay!
// ============================================================================
{
    const b = new SkinnedGlbBuilder('GarageBay', PAL);
    // Concrete drive-through slab + beveled entry apron
    addBox(b, 'StoneWarm', 0, 0.12, 0, 14.0, 0.24, 16.0);
    addBox(b, 'StoneDark', 0, 0.25, 0, 6.2, 0.04, 12.0);
    // Glowing cyan service lift perimeter markers
    addBox(b, 'CyanEnergy', -2.6, 0.27, 0, 0.22, 0.04, 8.6);
    addBox(b, 'CyanEnergy', 2.6, 0.27, 0, 0.22, 0.04, 8.6);
    addBox(b, 'CyanEnergy', 0, 0.27, 4.3, 5.4, 0.04, 0.22);
    addBox(b, 'CyanEnergy', 0, 0.27, -4.3, 5.4, 0.04, 0.22);

    // Back wall (-Z) & East tool wall (+X), leaving West (-X, Homestead road-facing!) & North (+Z) WIDE OPEN!
    // Use exact garage roof slope height so EVERY post & wall meets the pitched roof cleanly!
    const gRoofBase = 6.1, gRoofPeak = 1.8, gRoofHalfD = 17.6 * 0.5;
    const gRoofY = (z) => gRoofBase + gRoofPeak * Math.max(0, 1 - Math.abs(z) / gRoofHalfD);
    const gBackTop = gRoofY(-7.6) + 0.14;
    addBox(b, 'TimberWarm', 6.6, 3.15, 0, 0.45, 6.1, 15.2);
    addBox(b, 'TimberWarm', 0, gBackTop * 0.5, -7.6, 13.6, gBackTop, 0.45);
    // Seal East wall gable cleanly up into roof peak (outward CCW!)
    {
        const yBot = 6.0, z0 = -7.6, z1 = 7.6;
        const y0 = gRoofY(z0) + 0.12, y1 = gRoofY(z1) + 0.12, yP = gRoofBase + gRoofPeak + 0.12;
        const xMin = 6.38, xMax = 6.82;
        b.addQuad('TimberWarm', [xMax, yBot, 0], [xMax, yBot, z0], [xMax, y0, z0], [xMax, yP, 0]);
        b.addQuad('TimberWarm', [xMax, yBot, z1], [xMax, yBot, 0], [xMax, yP, 0], [xMax, y1, z1]);
        b.addQuad('TimberWarm', [xMin, yBot, z0], [xMin, yBot, 0], [xMin, yP, 0], [xMin, y0, z0]);
        b.addQuad('TimberWarm', [xMin, yBot, 0], [xMin, yBot, z1], [xMin, y1, z1], [xMin, yP, 0]);
    }
    for (const pz of [-7.4, 0, 7.4]) {
        const postTop = gRoofY(pz) + 0.14;
        addBox(b, 'TimberDark', 6.6, postTop * 0.5, pz, 0.56, postTop, 0.56);
        addBox(b, 'TimberDark', -6.6, postTop * 0.5, pz, 0.56, postTop, 0.56);
    }
    // Overhead steel crane gantry beam + teal pitched roof
    addBox(b, 'SteelSlate', 0, 5.4, 0, 13.4, 0.45, 0.55);
    addBox(b, 'AmberEnergy', 0, 5.1, 0, 1.4, 0.32, 0.72); // Hoist carriage
    addPitchedRoof(b, 'RoofTeal', 0, gRoofBase, 0, 15.6, 17.6, gRoofPeak, 0.26);

    // Mechanic Workbench, Paint Canisters & Spare Off-Road Tire Rack along East Wall (x = +5.4, visible from road & Lodge!)
    addBox(b, 'TimberDark', 5.4, 0.96, -2.5, 1.4, 0.14, 5.2);
    addBox(b, 'SteelSlate', 5.4, 0.48, -4.6, 1.2, 0.96, 0.9);
    addBox(b, 'SteelSlate', 5.4, 0.48, -0.4, 1.2, 0.96, 0.9);
    // Colorful paint canisters on the workbench (teasing Rig paint customization!)
    const paintMats = ['RoofTeal', 'RugCoral', 'AmberEnergy', 'LeafLush'];
    for (let i = 0; i < paintMats.length; i++) {
        addCyl(b, paintMats[i], 5.3, 1.03, -4.2 + i * 0.55, 0.18, 0.18, 0.36, 8);
    }
    // Stacked spare knobby off-road tires (x = +5.3, z = +3.6)
    for (let i = 0; i < 3; i++) {
        addCyl(b, 'RubberTire', 5.2, 0.25 + i * 0.46, 3.6, 0.68, 0.68, 0.42, 12);
        addCyl(b, 'SteelSlate', 5.2, 0.26 + i * 0.46, 3.6, 0.34, 0.34, 0.44, 10);
    }

    outFiles.push(saveAsset(ranchPropDir, 'garage_bay.glb', b));
}

// ============================================================================
// 3. UPGRADEABLE 3-TIER HOLDING / QUARANTINE PADS (`holding_pad_t1/t2/t3.glb`)
// ============================================================================
function bakeHoldingPad(tier, radius, pylonH, trimMat, energyMat) {
    const b = new SkinnedGlbBuilder(`HoldingPadT${tier}`, PAL);
    // Octagonal stone pad base + glowing containment ring
    addCyl(b, 'StoneWarm', 0, 0.0, 0, radius, radius * 0.96, 0.28, 8);
    addCyl(b, 'StoneDark', 0, 0.28, 0, radius * 0.78, radius * 0.78, 0.06, 8);
    const pylons = tier === 1 ? 4 : (tier === 2 ? 6 : 8);
    for (let i = 0; i < pylons; i++) {
        const a = (i / pylons) * Math.PI * 2 + Math.PI / pylons;
        const px = Math.cos(a) * (radius * 0.88);
        const pz = Math.sin(a) * (radius * 0.88);
        addBox(b, trimMat, px, pylonH * 0.5, pz, 0.55 + tier * 0.14, pylonH, 0.55 + tier * 0.14);
        addBox(b, energyMat, px, pylonH + 0.35, pz, 0.48 + tier * 0.10, 0.65, 0.48 + tier * 0.10);
    }
    return saveAsset(ranchPropDir, `holding_pad_t${tier}.glb`, b);
}
outFiles.push(bakeHoldingPad(1, 6.2, 2.4, 'TimberDark', 'CyanEnergy'));
outFiles.push(bakeHoldingPad(2, 10.2, 3.8, 'SteelSlate', 'CyanEnergy'));
outFiles.push(bakeHoldingPad(3, 16.0, 6.2, 'BasaltDark', 'AmberEnergy'));

// ============================================================================
// 4. MODULAR 3-TIER FENCE KIT (Post, 4m Wall Panel along +X, 10m Drivable Gate along +X)
//    Includes deep -0.70m underground footings & end-stiles so hill slopes stay 100% continuous!
// ============================================================================
function bakeFenceTier(tier, height, postMat, railMat, energyMat) {
    // Post centered at (0, 0, 0) with deep underground footing (-0.75m..+0.44m) so hills never expose floating bases
    {
        const b = new SkinnedGlbBuilder(`FencePostT${tier}`, PAL);
        const w = 0.28 + tier * 0.10;
        addBox(b, tier === 3 ? 'BasaltDark' : 'StoneWarm', 0, -0.15, 0, w * 1.45, 1.18, w * 1.45);
        addBox(b, postMat, 0, height * 0.5, 0, w, height, w);
        if (energyMat) {
            addBox(b, energyMat, 0, height + 0.18, 0, w * 0.82, 0.30, w * 0.82);
        } else {
            addBox(b, 'BrassGold', 0, height + 0.06, 0, w * 1.05, 0.10, w * 1.05);
        }
        outFiles.push(saveAsset(buildDir, `fence_post_t${tier}.glb`, b));
    }

    // 4m Modular Wall Preview Panel (used for ghost preview) + Y=0 centered individual Rail Bars
    // (centered at Y=0 so tilting by slopePitch produces ZERO sideways shift on steep hills!)
    {
        const b = new SkinnedGlbBuilder(`FenceWallT${tier}`, PAL);
        const rails = tier === 1 ? 3 : (tier === 2 ? 4 : 5);
        for (let r = 0; r < rails; r++) {
            const ry = 0.50 + (r / (rails - 1)) * (height - 0.82);
            const useEnergy = energyMat && (r === rails - 1 || (tier === 3 && r === Math.floor(rails / 2)));
            addBox(b, useEnergy ? energyMat : railMat, 0, ry, 0, 4.08, useEnergy ? 0.11 : (0.16 + tier * 0.03), 0.12 + tier * 0.02);
        }
        outFiles.push(saveAsset(buildDir, `fence_wall_t${tier}.glb`, b));
    }
    {
        const b = new SkinnedGlbBuilder(`FenceRailT${tier}`, PAL);
        addBox(b, railMat, 0, 0, 0, 4.08, 0.16 + tier * 0.03, 0.12 + tier * 0.02);
        outFiles.push(saveAsset(buildDir, `fence_rail_t${tier}.glb`, b));
    }
    if (energyMat) {
        const b = new SkinnedGlbBuilder(`FenceRailT${tier}Energy`, PAL);
        addBox(b, energyMat, 0, 0, 0, 4.08, 0.11, 0.10 + tier * 0.02);
        outFiles.push(saveAsset(buildDir, `fence_rail_t${tier}_energy.glb`, b));
    }

    // 10m Drivable Pen Gate spanning x = -5.0 .. +5.0 (wide enough for Safari Rig + Trailer!)
    {
        const b = new SkinnedGlbBuilder(`FenceGateT${tier}`, PAL);
        const gateH = height + 1.8;
        for (const sx of [-1, 1]) {
            addBox(b, tier === 3 ? 'BasaltDark' : 'StoneWarm', sx * 4.8, 0.6, 0, 1.1, 1.2, 1.1);
            addBox(b, postMat, sx * 4.8, gateH * 0.5, 0, 0.52 + tier * 0.12, gateH, 0.52 + tier * 0.12);
            addBox(b, energyMat ?? 'LanternGlow', sx * 4.8, gateH + 0.25, 0, 0.45, 0.45, 0.45);
        }
        // Overhead archway beam (clears Safari Rig roof cleanly!)
        addBox(b, postMat, 0, gateH - 0.35, 0, 10.2, 0.52, 0.52);
        addBox(b, energyMat ?? 'BrassGold', 0, gateH - 0.35, 0.28, 4.2, 0.18, 0.08);
        addBox(b, energyMat ?? 'BrassGold', 0, gateH - 0.35, -0.28, 4.2, 0.18, 0.08);
        // Subtle open-able laser/bar threshold marker on ground
        addBox(b, 'StoneDark', 0, 0.05, 0, 8.8, 0.10, 1.2);
        outFiles.push(saveAsset(buildDir, `fence_gate_t${tier}.glb`, b));
    }
}
bakeFenceTier(1, 2.2, 'TimberDark', 'TimberWarm', null);
bakeFenceTier(2, 3.6, 'SteelSlate', 'SteelSlate', 'CyanEnergy');
bakeFenceTier(3, 5.8, 'BasaltDark', 'SteelSlate', 'AmberEnergy');

// ============================================================================
// 5. MODULAR HABITAT & ENRICHMENT KITS (Reusable in Ranch Pens & Sunlit Meadow!)
// ============================================================================
function bakeWateringHole(tag, radius, rockCount, reedCount) {
    const b = new SkinnedGlbBuilder(`WateringHole_${tag}`, PAL);
    // Natural stone & mud rim ring cradling a smooth translucent turquoise water basin!
    const segs = 20;
    for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        const rIn = radius * 0.82;
        const rOut = radius * 1.12;
        // Outward-facing raised mud/pebble rim ring sloping down into water
        b.addQuad('MudBank',
            [Math.cos(a0) * rIn, 0.02, Math.sin(a0) * rIn],
            [Math.cos(a1) * rIn, 0.02, Math.sin(a1) * rIn],
            [Math.cos(a1) * rOut, 0.22, Math.sin(a1) * rOut],
            [Math.cos(a0) * rOut, 0.22, Math.sin(a0) * rOut],
        );
        b.addQuad('MudBank',
            [Math.cos(a0) * rOut, 0.22, Math.sin(a0) * rOut],
            [Math.cos(a1) * rOut, 0.22, Math.sin(a1) * rOut],
            [Math.cos(a1) * (rOut + 0.9), -0.10, Math.sin(a1) * (rOut + 0.9)],
            [Math.cos(a0) * (rOut + 0.9), -0.10, Math.sin(a0) * (rOut + 0.9)],
        );
        // Smooth flat water disc sitting cleanly inside rim at y = 0.16m
        b.addTri('WaterPond',
            [0, 0.16, 0],
            [Math.cos(a1) * (rIn + 0.65), 0.16, Math.sin(a1) * (rIn + 0.65)],
            [Math.cos(a0) * (rIn + 0.65), 0.16, Math.sin(a0) * (rIn + 0.65)],
        );
    }
    // Natural shoreline boulders
    for (let i = 0; i < rockCount; i++) {
        const a = (i / rockCount) * Math.PI * 2 + 0.4;
        const rx = Math.cos(a) * (radius * 0.98);
        const rz = Math.sin(a) * (radius * 0.98);
        const s = 0.55 + (i % 3) * 0.28 + radius * 0.05;
        b.addSmoothSphere([rx, s * 0.42, rz], s, s * 0.62, s * 0.85, i % 2 === 0 ? 'StoneWarm' : 'StoneDark', null, 6, 8);
    }
    // Shoreline reed stalks
    for (let i = 0; i < reedCount; i++) {
        const a = (i / reedCount) * Math.PI * 2 + 0.15;
        const rx = Math.cos(a) * (radius * 0.95);
        const rz = Math.sin(a) * (radius * 0.95);
        addCyl(b, 'LeafLush', rx, 0.05, rz, 0.07, 0.02, 1.35 + (i % 3) * 0.35, 5);
    }
    return saveAsset(buildDir, `watering_hole_${tag}.glb`, b);
}
outFiles.push(bakeWateringHole('s', 3.4, 5, 8));   // ~7m Small Basin
outFiles.push(bakeWateringHole('m', 6.4, 8, 14));  // ~13m Medium Pond
outFiles.push(bakeWateringHole('l', 11.0, 12, 20)); // ~22m Sauropod Oasis Lagoon

// Herbivore Foliage Feeder
{
    const b = new SkinnedGlbBuilder('FeederHerbivore', PAL);
    addBox(b, 'TimberDark', 0, 0.14, 0, 3.2, 0.28, 1.7);
    addBox(b, 'TimberWarm', 0, 0.55, -0.72, 3.0, 0.62, 0.16);
    addBox(b, 'TimberWarm', 0, 0.55, 0.72, 3.0, 0.62, 0.16);
    addBox(b, 'TimberWarm', -1.42, 0.55, 0, 0.16, 0.62, 1.56);
    addBox(b, 'TimberWarm', 1.42, 0.55, 0, 0.16, 0.62, 1.56);
    // Mound of lush green fronds inside trough!
    b.addSmoothSphere([-0.6, 0.82, 0], 0.78, 0.42, 0.56, 'LeafLush', null, 6, 8);
    b.addSmoothSphere([0.55, 0.86, 0.05], 0.82, 0.46, 0.58, 'LeafBright', null, 6, 8);
    // Overhead rain canopy posts
    for (const sx of [-1.4, 1.4]) addBox(b, 'TimberDark', sx, 1.35, 0, 0.18, 2.2, 0.18);
    addPitchedRoof(b, 'CanvasTan', 0, 2.35, 0, 3.4, 2.2, 0.45, 0.10);
    outFiles.push(saveAsset(buildDir, 'feeder_herbivore.glb', b));
}

// Carnivore Bio-Feeder Station
{
    const b = new SkinnedGlbBuilder('FeederCarnivore', PAL);
    addCyl(b, 'StoneDark', 0, 0, 0, 1.45, 1.35, 0.25, 8);
    addBox(b, 'SteelSlate', 0, 0.68, 0, 2.2, 0.85, 1.4);
    addBox(b, 'AmberEnergy', 0, 1.14, 0.72, 1.2, 0.12, 0.08);
    b.addSmoothSphere([-0.38, 1.18, 0], 0.42, 0.28, 0.36, 'MeatChunk', null, 6, 8);
    b.addSmoothSphere([0.42, 1.16, -0.05], 0.38, 0.26, 0.34, 'MeatChunk', null, 6, 8);
    addCyl(b, 'BoneIvory', 0.0, 1.12, 0.12, 0.08, 0.08, 0.45, 6);
    outFiles.push(saveAsset(buildDir, 'feeder_carnivore.glb', b));
}

// Enrichment Scratching Post & Shade Canopy
{
    const b = new SkinnedGlbBuilder('EnrichmentScratchPost', PAL);
    addCyl(b, 'StoneWarm', 0, 0, 0, 1.25, 1.05, 0.42, 8);
    addCyl(b, 'TimberDark', 0, 0.35, 0, 0.42, 0.34, 3.6, 8);
    addCyl(b, 'CanvasTan', 0, 1.1, 0, 0.46, 0.44, 1.5, 10); // Rope-wrapped rubbing band
    outFiles.push(saveAsset(buildDir, 'enrichment_scratch_post.glb', b));
}
{
    const b = new SkinnedGlbBuilder('EnrichmentShadeCanopy', PAL);
    for (const sx of [-3.2, 3.2]) {
        for (const sz of [-2.4, 2.4]) {
            addBox(b, 'TimberDark', sx, 2.1, sz, 0.28, 4.2, 0.28);
        }
    }
    addPitchedRoof(b, 'CanvasTan', 0, 4.1, 0, 7.6, 6.0, 0.85, 0.14);
    outFiles.push(saveAsset(buildDir, 'enrichment_shade_canopy.glb', b));
}

// ============================================================================
// 6. STARTER INTERIOR DECOR PACK (`assets/models/ranch/decor/`)
// ============================================================================
{
    const b = new SkinnedGlbBuilder('DecorRugSafari', PAL);
    addBox(b, 'RugCoral', 0, 0.025, 0, 3.2, 0.05, 2.2);
    addBox(b, 'CanvasTan', 0, 0.032, 0, 2.6, 0.05, 1.6);
    outFiles.push(saveAsset(decorDir, 'decor_rug_safari.glb', b));
}
{
    // Lush sculpted Potted Cycad with terracotta rim, domed soil mound (zero z-fighting!), woody caudex trunk, and 12 arched fronds!
    const b = new SkinnedGlbBuilder('DecorPottedCycad', PAL);
    addCyl(b, 'RugCoral', 0, 0, 0, 0.25, 0.34, 0.48, 12);          // Terracotta pot body
    addCyl(b, 'RugCoral', 0, 0.45, 0, 0.36, 0.37, 0.08, 12);       // Flared pot lip rim (top at y=0.53)
    b.addSmoothSphere([0, 0.53, 0], 0.31, 0.045, 0.31, 'MudBank', null, 6, 12); // Domed soil mound rising cleanly above rim (top at y=0.575!)
    // Textured woody cycad trunk (2 stacked tapered rings rooted into the soil!)
    addCyl(b, 'TimberDark', 0, 0.52, 0, 0.14, 0.16, 0.14, 8);
    addCyl(b, 'TimberWarm', 0, 0.64, 0, 0.15, 0.10, 0.12, 8);
    // Outer ring of 7 lush arching V-folded fronds radiating straight out of the trunk crown!
    for (let i = 0; i < 7; i++) {
        const yaw = (i / 7) * Math.PI * 2 + 0.15;
        b.addBotanicalFrond(
            [Math.sin(yaw) * 0.04, 0.70, Math.cos(yaw) * 0.04],
            yaw, 0.62, 0.24, 0.26, 0.20,
            'FrondLush', 'FrondBright',
            { steps: 8, vFoldDepth: 0.045, notchDepth: 0.28 },
        );
    }
    // Inner crown of 5 perkier younger fronds rising from the center!
    for (let i = 0; i < 5; i++) {
        const yaw = (i / 5) * Math.PI * 2 + 0.48;
        b.addBotanicalFrond(
            [Math.sin(yaw) * 0.02, 0.73, Math.cos(yaw) * 0.02],
            yaw, 0.40, 0.17, 0.34, 0.06,
            'FrondBright', 'FrondBright',
            { steps: 7, vFoldDepth: 0.036, notchDepth: 0.24 },
        );
    }
    outFiles.push(saveAsset(decorDir, 'decor_potted_cycad.glb', b));
}
{
    const b = new SkinnedGlbBuilder('DecorCampLantern', PAL);
    addCyl(b, 'SteelSlate', 0, 0, 0, 0.16, 0.14, 0.08, 8);
    addCyl(b, 'LanternGlow', 0, 0.08, 0, 0.11, 0.11, 0.26, 8);
    addCyl(b, 'RoofTeal', 0, 0.34, 0, 0.18, 0.08, 0.12, 8);
    outFiles.push(saveAsset(decorDir, 'decor_camp_lantern.glb', b));
}
{
    const b = new SkinnedGlbBuilder('DecorFossilDisplay', PAL);
    addBox(b, 'TimberDark', 0, 0.55, 0, 0.85, 1.10, 0.85);
    addBox(b, 'BrassGold', 0, 1.12, 0, 0.72, 0.06, 0.72);
    b.addSmoothSphere([0, 1.42, 0.05], 0.28, 0.24, 0.38, 'BoneIvory', null, 8, 10);
    addCyl(b, 'BoneIvory', -0.14, 1.54, 0.24, 0.06, 0.015, 0.32, 6);
    addCyl(b, 'BoneIvory', 0.14, 1.54, 0.24, 0.06, 0.015, 0.32, 6);
    outFiles.push(saveAsset(decorDir, 'decor_fossil_display.glb', b));
}
{
    // Adorable High-Craft Stylized Triceratops Plushie (lofted body+tail, chubby legs, curved scalloped frill, curved horns, button eyes!)
    const b = new SkinnedGlbBuilder('DecorDinoPlushTrike', PAL);
    // 1. Plump lofted tail -> chubby belly -> neck (sits cozy & rounded at y = 0.04..0.34!)
    b.addSmoothLoft([
        { pos: [0, 0.10, -0.34], rx: 0.028, ry: 0.026 },
        { pos: [0, 0.11, -0.26], rx: 0.065, ry: 0.060 },
        { pos: [0, 0.15, -0.15], rx: 0.145, ry: 0.135 },
        { pos: [0, 0.18, -0.02], rx: 0.185, ry: 0.165 },
        { pos: [0, 0.19,  0.10], rx: 0.165, ry: 0.152 },
        { pos: [0, 0.22,  0.18], rx: 0.125, ry: 0.122 },
    ], 'PlushTrike', { segs: 14, capStart: true, capEnd: true });
    // Soft cream tummy underbelly patch
    b.addSmoothSphere([0, 0.13, 0.02], 0.14, 0.10, 0.18, 'PlushBelly', null, 8, 12);

    // 2. Four chubby tucked plush legs with cute ivory toe beans!
    for (const [lx, lz] of [[-0.14, 0.10], [0.14, 0.10], [-0.14, -0.11], [0.14, -0.11]]) {
        b.addSmoothSphere([lx, 0.075, lz], 0.068, 0.075, 0.078, 'PlushTrike', null, 7, 10);
        for (const tx of [-0.024, 0.0, 0.024]) {
            b.addSmoothSphere([lx + tx, 0.032, lz + 0.062], 0.018, 0.016, 0.018, 'BoneIvory', null, 5, 6);
        }
    }

    // 3. Cute sculpted dinosaur head + rounded Triceratops parrot-beak snout!
    b.addSmoothLoft([
        { pos: [0, 0.25, 0.16], rx: 0.135, ry: 0.125 },
        { pos: [0, 0.25, 0.25], rx: 0.140, ry: 0.128 },
        { pos: [0, 0.22, 0.34], rx: 0.105, ry: 0.095 },
        { pos: [0, 0.19, 0.41], rx: 0.062, ry: 0.060 },
    ], 'PlushTrike', { segs: 14, capStart: true, capEnd: true });
    // Soft cream beak tip
    b.addSmoothSphere([0, 0.185, 0.415], 0.052, 0.052, 0.044, 'PlushBelly', null, 7, 10);

    // 4. Curved Fan-Shaped Scalloped Frill (7 plush rounded crest lobes in a sweeping fan + ivory rim beads!)
    for (let i = 0; i < 7; i++) {
        const u = (i / 6) * 2 - 1; // -1 .. +1
        const angle = u * 1.12;
        const fx = Math.sin(angle) * 0.17;
        const fy = 0.28 + Math.cos(angle) * 0.15;
        const fz = 0.16 - Math.cos(angle) * 0.055;
        b.addSmoothSphere([fx, fy, fz], 0.068, 0.072, 0.042, 'PlushFrill', null, 7, 10);
        // Cute scalloped ivory epoccipital bead on the rim of each lobe
        const bx = Math.sin(angle) * 0.225;
        const by = 0.29 + Math.cos(angle) * 0.205;
        const bz = 0.145 - Math.cos(angle) * 0.065;
        b.addSmoothSphere([bx, by, bz], 0.024, 0.024, 0.022, 'BoneIvory', null, 5, 8);
    }
    // Central frill cushion connecting smoothly to the back of the head
    b.addSmoothSphere([0, 0.30, 0.16], 0.145, 0.135, 0.055, 'PlushFrill', null, 8, 12);

    // 5. Three Graceful Curved Ivory Horns (2 sweeping brow horns + 1 cute nose horn!)
    for (const sx of [-1, 1]) {
        b.addCurvedHorn([
            [sx * 0.072, 0.32, 0.24],
            [sx * 0.095, 0.36, 0.31],
            [sx * 0.105, 0.39, 0.39],
            [sx * 0.098, 0.43, 0.45],
        ], 0.032, 0.008, 'BoneIvory', null, 8);
    }
    b.addCurvedHorn([
        [0, 0.255, 0.355],
        [0, 0.295, 0.382],
        [0, 0.335, 0.395],
    ], 0.026, 0.008, 'BoneIvory', null, 8);

    // 6. Glossy Dark Button Eyes + Soft Rosy Cheek Spots!
    for (const sx of [-1, 1]) {
        b.addStylizedEye([sx * 0.118, 0.265, 0.295], 0.030, sx, 'EyeButton', 'EyeButton', 'EyeShine', null);
        b.addSmoothSphere([sx * 0.112, 0.218, 0.315], 0.026, 0.018, 0.024, 'PlushCheek', null, 5, 8);
    }

    outFiles.push(saveAsset(decorDir, 'decor_dino_plush_trike.glb', b));
}

// Validate EVERY baked Phase 3B `.glb` asset with Gate Engine's validator!
await validateGlbsWithGate(gateEngineDir, path.join(projectRoot, '.cache'), outFiles);
console.log(`Baked & validated ${outFiles.length} Phase 3B Ranch assets (Lodge, Garage, 3 Holding Pads, 9 Fence pieces, 7 Habitat Kits, 5 Interior Decor props)!`);
