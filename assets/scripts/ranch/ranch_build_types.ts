/**
 * Dino Frontier — Phase 3C Ranch Building Catalog & Netcode-Ready Save Schema
 *
 * Pure data structures & catalog definitions shared by:
 * - `RanchBuildSystem` (live ghost preview, post-to-post snapping, prop/decor placement)
 * - `EnclosureSolver` (deterministic planar polygon pen detection & habitat scoring)
 * - `RanchSaveService` (`StorageService` JSON persistence for `ranch_save_v1.json`)
 * - Future M4 LAN Co-Op RPC replication (`netId` + `ownerPeerId` on every placed entity!)
 */

export class BuildItemDef {
    public readonly id: string;
    public readonly label: string;
    public readonly category: string; // 'fences' | 'habitats' | 'decor'
    public readonly kind: string; // 'fence_wall' | 'fence_gate' | 'watering_hole' | 'feeder_herbivore' | 'feeder_carnivore' | 'enrichment' | 'decor'
    public readonly tier: number;
    public readonly cost: number;
    public readonly assetPath: string;
    public readonly postAssetPath: string;
    public readonly colliderX: number;
    public readonly colliderY: number;
    public readonly colliderZ: number;
    public readonly waterScore: number;
    public readonly indoorAllowed: boolean;
    public readonly outdoorAllowed: boolean;

    constructor(
        id: string,
        label: string,
        category: string,
        kind: string,
        tier: number,
        cost: number,
        assetPath: string,
        postAssetPath: string,
        colliderX: number,
        colliderY: number,
        colliderZ: number,
        waterScore: number,
        indoorAllowed: boolean,
        outdoorAllowed: boolean,
    ) {
        this.id = id;
        this.label = label;
        this.category = category;
        this.kind = kind;
        this.tier = tier;
        this.cost = cost;
        this.assetPath = assetPath;
        this.postAssetPath = postAssetPath;
        this.colliderX = colliderX;
        this.colliderY = colliderY;
        this.colliderZ = colliderZ;
        this.waterScore = waterScore;
        this.indoorAllowed = indoorAllowed;
        this.outdoorAllowed = outdoorAllowed;
    }
}

export class SavedFencePost {
    public netId: number;
    public ownerPeerId: number;
    public x: number;
    public z: number;
    public tier: number;

    constructor(netId: number, ownerPeerId: number, x: number, z: number, tier: number) {
        this.netId = netId;
        this.ownerPeerId = ownerPeerId;
        this.x = x;
        this.z = z;
        this.tier = tier;
    }
}

export class SavedFenceSegment {
    public netId: number;
    public ownerPeerId: number;
    public postA: number; // netId of start post
    public postB: number; // netId of end post
    public tier: number;
    public isGate: boolean;

    constructor(netId: number, ownerPeerId: number, postA: number, postB: number, tier: number, isGate: boolean) {
        this.netId = netId;
        this.ownerPeerId = ownerPeerId;
        this.postA = postA;
        this.postB = postB;
        this.tier = tier;
        this.isGate = isGate;
    }
}

export class SavedRanchProp {
    public netId: number;
    public ownerPeerId: number;
    public itemId: string;
    public x: number;
    public y: number;
    public z: number;
    public yaw: number;
    public indoor: boolean;

    constructor(
        netId: number,
        ownerPeerId: number,
        itemId: string,
        x: number,
        y: number,
        z: number,
        yaw: number,
        indoor: boolean,
    ) {
        this.netId = netId;
        this.ownerPeerId = ownerPeerId;
        this.itemId = itemId;
        this.x = x;
        this.y = y;
        this.z = z;
        this.yaw = yaw;
        this.indoor = indoor;
    }
}

export class SavedRanchDino {
    public netId: number;
    public ownerPeerId: number;
    public species: string; // 'gallimimus' | 'triceratops' | 'velociraptor'
    public nickname: string;
    public enclosureId: number; // >= 1 for closed EnclosureInfo.id, -1 for Quarantine Holding Pad
    public x: number;
    public z: number;
    public yaw: number;
    public happiness: number; // 0..100

    constructor(
        netId: number,
        ownerPeerId: number,
        species: string,
        nickname: string,
        enclosureId: number,
        x: number,
        z: number,
        yaw: number,
        happiness: number,
    ) {
        this.netId = netId;
        this.ownerPeerId = ownerPeerId;
        this.species = species;
        this.nickname = nickname;
        this.enclosureId = enclosureId;
        this.x = x;
        this.z = z;
        this.yaw = yaw;
        this.happiness = happiness;
    }
}

export class SavedRigConfig {
    public paintIndex: number = 0;      // 0..4 liveries
    public engineTier: number = 1;      // 1..3
    public suspensionTier: number = 1;  // 1..3
    public containmentTier: number = 1; // 1..3
}

export class SavedPhotoEntry {
    public id: number;
    public species: string;     // 'gallimimus' | 'triceratops' | 'velociraptor'
    public behavior: string;    // 'drinking' | 'grazing' | 'charging' | 'flanking' | 'resting' | 'patrol' | etc.
    public score: number;       // 0..1000
    public stars: number;       // 1..3
    public researchAwarded: number;
    public herdCount: number;
    public location: string;    // 'Ranch Valley' | 'Wild Meadow Reserve'

    constructor(
        id: number,
        species: string,
        behavior: string,
        score: number,
        stars: number,
        researchAwarded: number,
        herdCount: number,
        location: string,
    ) {
        this.id = id;
        this.species = species;
        this.behavior = behavior;
        this.score = score;
        this.stars = stars;
        this.researchAwarded = researchAwarded;
        this.herdCount = herdCount;
        this.location = location;
    }
}

export class RanchSaveData {
    public version: number = 1;
    public nextNetId: number = 200;
    public holdingPadTier: number = 1;
    public credits: number = 2500;
    public researchPoints: number = 0;
    public cameraZoomTier: number = 1; // 1=2.2x, 2=3.6x, 3=5.5x
    public unlockedWings: number[] = [0, 1];
    public posts: SavedFencePost[] = [];
    public segments: SavedFenceSegment[] = [];
    public props: SavedRanchProp[] = [];
    public dinos: SavedRanchDino[] = [];
    public photos: SavedPhotoEntry[] = [];
    public pinnedFramePhotos: number[] = [-1, -1, -1, -1];
    public rig: SavedRigConfig = new SavedRigConfig();
    public pendingCargoSpecies: string = '';
    public pendingExpeditionBonus: number = 0;
}

/** Deterministic catalog of all Phase 3B/3C buildable ranch pieces. */
export const RANCH_BUILD_CATALOG: readonly BuildItemDef[] = [
    // --- FENCES & GATES ---
    new BuildItemDef('fence_t1_wall', 'T1 Timber Fence', 'fences', 'fence_wall', 1, 25,
        'assets/models/ranch/build/fence_wall_t1.glb', 'assets/models/ranch/build/fence_post_t1.glb',
        4.0, 2.2, 0.32, 0, false, true),
    new BuildItemDef('fence_t1_gate', 'T1 Timber Gate (10m)', 'fences', 'fence_gate', 1, 80,
        'assets/models/ranch/build/fence_gate_t1.glb', 'assets/models/ranch/build/fence_post_t1.glb',
        0, 0, 0, 0, false, true),
    new BuildItemDef('fence_t2_wall', 'T2 Electric Fence', 'fences', 'fence_wall', 2, 75,
        'assets/models/ranch/build/fence_wall_t2.glb', 'assets/models/ranch/build/fence_post_t2.glb',
        4.0, 3.6, 0.36, 0, false, true),
    new BuildItemDef('fence_t2_gate', 'T2 Electric Gate (10m)', 'fences', 'fence_gate', 2, 180,
        'assets/models/ranch/build/fence_gate_t2.glb', 'assets/models/ranch/build/fence_post_t2.glb',
        0, 0, 0, 0, false, true),
    new BuildItemDef('fence_t3_wall', 'T3 Basalt HV Fence', 'fences', 'fence_wall', 3, 200,
        'assets/models/ranch/build/fence_wall_t3.glb', 'assets/models/ranch/build/fence_post_t3.glb',
        4.0, 5.8, 0.44, 0, false, true),
    new BuildItemDef('fence_t3_gate', 'T3 Basalt HV Gate (10m)', 'fences', 'fence_gate', 3, 420,
        'assets/models/ranch/build/fence_gate_t3.glb', 'assets/models/ranch/build/fence_post_t3.glb',
        0, 0, 0, 0, false, true),

    // --- HABITAT KITS ---
    new BuildItemDef('water_s', 'Small Watering Hole (7m)', 'habitats', 'watering_hole', 1, 120,
        'assets/models/ranch/build/watering_hole_s.glb', '',
        0, 0, 0, 1, false, true),
    new BuildItemDef('water_m', 'Medium Pond (13m)', 'habitats', 'watering_hole', 2, 260,
        'assets/models/ranch/build/watering_hole_m.glb', '',
        0, 0, 0, 2, false, true),
    new BuildItemDef('water_l', 'Large Oasis Lagoon (22m)', 'habitats', 'watering_hole', 3, 520,
        'assets/models/ranch/build/watering_hole_l.glb', '',
        0, 0, 0, 4, false, true),
    new BuildItemDef('feeder_herb', 'Herbivore Foliage Feeder', 'habitats', 'feeder_herbivore', 1, 90,
        'assets/models/ranch/build/feeder_herbivore.glb', '',
        3.2, 2.4, 1.7, 0, false, true),
    new BuildItemDef('feeder_carn', 'Carnivore Bio-Feeder', 'habitats', 'feeder_carnivore', 2, 160,
        'assets/models/ranch/build/feeder_carnivore.glb', '',
        2.4, 1.4, 1.6, 0, false, true),
    new BuildItemDef('enrich_scratch', 'Dino Scratching Post', 'habitats', 'enrichment', 1, 65,
        'assets/models/ranch/build/enrichment_scratch_post.glb', '',
        1.2, 3.8, 1.2, 0, false, true),
    new BuildItemDef('enrich_shade', 'Safari Shade Canopy', 'habitats', 'enrichment', 1, 140,
        'assets/models/ranch/build/enrichment_shade_canopy.glb', '',
        0, 0, 0, 0, false, true),

    // --- INTERIOR & PORCH DECOR ---
    new BuildItemDef('decor_cycad', 'Potted Cycad', 'decor', 'decor', 1, 35,
        'assets/models/ranch/decor/decor_potted_cycad.glb', '',
        0.7, 1.1, 0.7, 0, true, true),
    new BuildItemDef('decor_rug', 'Woven Safari Rug', 'decor', 'decor', 1, 45,
        'assets/models/ranch/decor/decor_rug_safari.glb', '',
        0, 0, 0, 0, true, true),
    new BuildItemDef('decor_lantern', 'Safari Camp Lantern', 'decor', 'decor', 1, 30,
        'assets/models/ranch/decor/decor_camp_lantern.glb', '',
        0, 0, 0, 0, true, true),
    new BuildItemDef('decor_fossil', 'Fossil Display Pedestal', 'decor', 'decor', 1, 95,
        'assets/models/ranch/decor/decor_fossil_display.glb', '',
        0.9, 1.6, 0.9, 0, true, true),
    new BuildItemDef('decor_trike', 'Triceratops Plushie', 'decor', 'decor', 1, 50,
        'assets/models/ranch/decor/decor_dino_plush_trike.glb', '',
        0, 0, 0, 0, true, true),
];

export const RANCH_BUILD_CATEGORIES: readonly string[] = ['fences', 'habitats', 'decor'];

export class BuildToolDef {
    public readonly id: string;
    public readonly label: string;
    public readonly shortLabel: string;
    public readonly isDemolish: boolean;
    public readonly itemIds: readonly string[];

    constructor(id: string, label: string, shortLabel: string, isDemolish: boolean, itemIds: readonly string[]) {
        this.id = id;
        this.label = label;
        this.shortLabel = shortLabel;
        this.isDemolish = isDemolish;
        this.itemIds = itemIds;
    }
}

/**
 * Dual-Rotary Build Mode Tools (`[Q]` Tools Wheel -> `[R]` Variants Wheel):
 * Every tool carries its own material/size/style variants so ponds, feeders, enrichment,
 * decor, fences, and gates all share one consistent radial workflow!
 */
export const RANCH_BUILD_TOOLS: readonly BuildToolDef[] = [
    new BuildToolDef('fence', 'Fence Wall', 'FENCE', false, ['fence_t1_wall', 'fence_t2_wall', 'fence_t3_wall']),
    new BuildToolDef('gate', 'Drivable Gate', 'GATE', false, ['fence_t1_gate', 'fence_t2_gate', 'fence_t3_gate']),
    new BuildToolDef('water', 'Watering Hole', 'POND', false, ['water_s', 'water_m', 'water_l']),
    new BuildToolDef('feeder', 'Feeder Station', 'FEEDER', false, ['feeder_herb', 'feeder_carn']),
    new BuildToolDef('enrichment', 'Enrichment', 'ENRICH', false, ['enrich_scratch', 'enrich_shade']),
    new BuildToolDef('decor', 'Ranch Decor', 'DECOR', false, ['decor_cycad', 'decor_rug', 'decor_lantern', 'decor_fossil', 'decor_trike']),
    new BuildToolDef('demolish', 'Demolish Tool', 'DELETE', true, []),
];

export function getToolVariantItems(tool: BuildToolDef): BuildItemDef[] {
    const out: BuildItemDef[] = [];
    for (let i: number = 0; i < tool.itemIds.length; i++) {
        const item = findBuildItem(tool.itemIds[i]!);
        if (item !== null) out.push(item);
    }
    return out;
}

export function findBuildItem(id: string): BuildItemDef | null {
    for (let i: number = 0; i < RANCH_BUILD_CATALOG.length; i++) {
        const item = RANCH_BUILD_CATALOG[i]!;
        if (item.id === id) return item;
    }
    return null;
}

export function getItemsInCategory(category: string): BuildItemDef[] {
    const list: BuildItemDef[] = [];
    for (let i: number = 0; i < RANCH_BUILD_CATALOG.length; i++) {
        const item = RANCH_BUILD_CATALOG[i]!;
        if (item.category === category) list.push(item);
    }
    return list;
}

export function fencePostAssetForTier(tier: number): string {
    if (tier >= 3) return 'assets/models/ranch/build/fence_post_t3.glb';
    if (tier === 2) return 'assets/models/ranch/build/fence_post_t2.glb';
    return 'assets/models/ranch/build/fence_post_t1.glb';
}

export function fenceWallAssetForTier(tier: number): string {
    if (tier >= 3) return 'assets/models/ranch/build/fence_wall_t3.glb';
    if (tier === 2) return 'assets/models/ranch/build/fence_wall_t2.glb';
    return 'assets/models/ranch/build/fence_wall_t1.glb';
}

export function fenceRailAssetForTier(tier: number, energy: boolean): string {
    if (tier >= 3) return energy ? 'assets/models/ranch/build/fence_rail_t3_energy.glb' : 'assets/models/ranch/build/fence_rail_t3.glb';
    if (tier === 2) return energy ? 'assets/models/ranch/build/fence_rail_t2_energy.glb' : 'assets/models/ranch/build/fence_rail_t2.glb';
    return 'assets/models/ranch/build/fence_rail_t1.glb';
}

export function fenceGateAssetForTier(tier: number): string {
    if (tier >= 3) return 'assets/models/ranch/build/fence_gate_t3.glb';
    if (tier === 2) return 'assets/models/ranch/build/fence_gate_t2.glb';
    return 'assets/models/ranch/build/fence_gate_t1.glb';
}

export function fenceHeightForTier(tier: number): number {
    if (tier >= 3) return 5.8;
    if (tier === 2) return 3.6;
    return 2.2;
}

export function wingLabel(wingCode: number): string {
    if (wingCode === 0) return 'Homestead Plateau';
    if (wingCode === 1) return 'Sunlit Creek Meadow';
    if (wingCode === 2) return 'Red-Rock Mesa';
    if (wingCode === 3) return 'Misty Cypress Basin';
    if (wingCode === 4) return 'Caldera Mega-Paddock';
    return 'Frontier Rim';
}

export function holdingPadAssetForTier(tier: number): string {
    if (tier >= 3) return 'assets/models/ranch/props/holding_pad_t3.glb';
    if (tier === 2) return 'assets/models/ranch/props/holding_pad_t2.glb';
    return 'assets/models/ranch/props/holding_pad_t1.glb';
}

export function holdingPadRadiusForTier(tier: number): number {
    if (tier >= 3) return 13.0;
    if (tier === 2) return 8.5;
    return 5.0;
}

export function holdingPadUpgradeCost(currentTier: number): number {
    if (currentTier === 1) return 600;
    if (currentTier === 2) return 1400;
    return 0;
}

export function dinoModelAssetForSpecies(species: string): string {
    if (species === 'triceratops') return 'assets/models/dinos/triceratops.glb';
    if (species === 'velociraptor') return 'assets/models/dinos/velociraptor.glb';
    return 'assets/models/dinos/gallimimus.glb';
}

export function dinoDisplayNameForSpecies(species: string): string {
    if (species === 'triceratops') return 'Triceratops';
    if (species === 'velociraptor') return 'Velociraptor';
    return 'Gallimimus';
}

export function dinoIsQuadruped(species: string): boolean {
    return species === 'triceratops';
}

export function dinoIsCarnivore(species: string): boolean {
    return species === 'velociraptor';
}

export function dinoMinAreaSqm(species: string): number {
    if (species === 'triceratops') return 520;
    if (species === 'velociraptor') return 420;
    return 340;
}

export function dinoMinFenceTier(species: string): number {
    if (species === 'triceratops') return 2;
    if (species === 'velociraptor') return 2;
    return 1;
}

export function dinoCreditsPerMin(species: string): number {
    if (species === 'triceratops') return 110;
    if (species === 'velociraptor') return 95;
    return 65;
}

export function dinoCargoMassKgForSpecies(species: string): number {
    if (species === 'triceratops') return 580;
    if (species === 'velociraptor') return 280;
    return 340;
}

export function dinoDeliveryBonus(species: string): number {
    if (species === 'triceratops') return 420;
    if (species === 'velociraptor') return 320;
    return 220;
}

export function rigPaintLabel(idx: number): string {
    const i: number = ((Math.floor(idx) % 5) + 5) % 5;
    if (i === 1) return 'Ranger Emerald';
    if (i === 2) return 'Canyon Ochre';
    if (i === 3) return 'Volcanic Slate';
    if (i === 4) return 'Expedition Teal';
    return 'Safari Sand';
}

export function rigPaintTintR(idx: number): number {
    const i: number = ((Math.floor(idx) % 5) + 5) % 5;
    if (i === 1) return 0.72;
    if (i === 2) return 1.00;
    if (i === 3) return 0.68;
    if (i === 4) return 0.66;
    return 1.0;
}

export function rigPaintTintG(idx: number): number {
    const i: number = ((Math.floor(idx) % 5) + 5) % 5;
    if (i === 1) return 0.96;
    if (i === 2) return 0.78;
    if (i === 3) return 0.72;
    if (i === 4) return 0.96;
    return 1.0;
}

export function rigPaintTintB(idx: number): number {
    const i: number = ((Math.floor(idx) % 5) + 5) % 5;
    if (i === 1) return 0.78;
    if (i === 2) return 0.62;
    if (i === 3) return 0.80;
    if (i === 4) return 0.98;
    return 1.0;
}

export function cameraMaxZoomForTier(tier: number): number {
    if (tier >= 3) return 5.5;
    if (tier === 2) return 3.6;
    return 2.2;
}

export function cameraZoomUpgradeResearchCost(currentTier: number): number {
    if (currentTier === 1) return 120;
    if (currentTier === 2) return 280;
    return 0;
}

export function nextLockedWingCode(unlocked: readonly number[]): number {
    for (let w: number = 2; w <= 4; w++) {
        let has: boolean = false;
        for (let i: number = 0; i < unlocked.length; i++) {
            if (unlocked[i] === w) { has = true; break; }
        }
        if (!has) return w;
    }
    return -1;
}

export function wingDisplayName(wingCode: number): string {
    if (wingCode === 2) return 'Red-Rock Mesa';
    if (wingCode === 3) return 'Misty Cypress Basin';
    if (wingCode === 4) return 'Caldera Mega-Paddock';
    return 'Starter Meadow';
}

export function wingUnlockResearchCost(wingCode: number): number {
    if (wingCode === 2) return 150;
    if (wingCode === 3) return 300;
    if (wingCode === 4) return 500;
    return 0;
}
