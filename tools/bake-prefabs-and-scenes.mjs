/**
 * Dino Frontier — M2 Editor-First Prefabs & Main Scene Authoring Tool
 *
 * Generates standard Gate Engine `.node` prefabs under `assets/prefabs/` and
 * wires `assets/scenes/main.node` using `PrefabInstance` nodes, `GameManager` ->
 * managers (`PlayerManager`, `VehicleManager`, `DinoManager`, `WorldManager`, `GameHud`),
 * and explicit `@property()` node/component/asset links (zero code-spawning bootstrap!).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');

function writeJson(relPath, obj) {
    const full = path.join(projectRoot, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    console.log(`Wrote ${relPath}`);
}

function quatY(yawRad) {
    const h = yawRad * 0.5;
    return { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) };
}

function quatYX(yawRad, pitchRad) {
    const hy = yawRad * 0.5, hx = pitchRad * 0.5;
    const cy = Math.cos(hy), sy = Math.sin(hy);
    const cx = Math.cos(hx), sx = Math.sin(hx);
    return {
        x: cy * sx,
        y: sy * cx,
        z: -sy * sx,
        w: cy * cx,
    };
}

function makeNode(id, name, opts = {}) {
    return {
        id,
        name,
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

// ============================================================================
// 1. PLAYER PREFAB (`assets/prefabs/player/player.node`)
// ============================================================================
writeJson('assets/prefabs/player/player.node', {
    version: 1,
    roots: [
        makeNode('n_player', 'Player', {
            position: { x: 0, y: 0, z: 0 },
            components: [
                comp('p_cc', 'CharacterController3D', {
                    radius: 0.42,
                    height: 1.8,
                    stepOffset: 0.36,
                    maxSlopeAngle: 46,
                    skinWidth: 0.025,
                    stickToFloor: true,
                    enableStepUp: true,
                    autoStep: true,
                }),
                comp('p_move', 'PlayerMovement', {
                    walkSpeed: 5.0,
                    sprintSpeed: 7.4,
                    dodgeSpeed: 8.6,
                    dodgeDuration: 0.30,
                    dodgeCooldown: 0.72,
                    maxEnergy: 100,
                    energyRegenPerSec: 20,
                    energyRegenDelay: 0.95,
                    sprintEnergyPerSec: 16,
                    dodgeEnergyCost: 26,
                    jumpSpeed: 8.0,
                    gravity: 22.0,
                    coyoteTime: 0.12,
                    groundAccel: 12.0,
                    turnRate: 7.2,
                }),
                comp('p_interact', 'PlayerInteraction', {
                    loadDinoRange: 4.6,
                    maxRigWinchDistance: 14.0,
                }),
                comp('p_vehicle', 'PlayerVehicle', {
                    boardRange: 4.2,
                    exitSideOffset: 2.75,
                    resetPosition: { x: 0, y: 1.05, z: -14 },
                }),
                comp('p_melee', 'PlayerMelee', {
                    burstFxModel: 'assets/models/props/stun_burst.glb',
                    swingRange: 3.7,
                    swingConeCos: 0.18,
                    baseStaminaDrain: 18,
                    finisherMultiplier: 1.88,
                    lightDuration: 0.64,
                    lightEnergyCost: 20,
                    comboWindow: 1.35,
                    heavyRadius: 4.2,
                    heavyStaminaDrain: 44,
                    heavyDuration: 1.08,
                    heavyEnergyCost: 38,
                }),
                comp('p_gadgets', 'PlayerGadgets', {
                    bolaModel: 'assets/models/props/tranq_bolas.glb',
                    lureModel: 'assets/models/props/sonic_lure.glb',
                    trapModel: 'assets/models/props/net_trap.glb',
                    bolaCooldown: 4.2,
                    bolaSpeed: 24.0,
                    bolaStaminaDrain: 20,
                    bolaSnareSeconds: 2.8,
                    lureCooldown: 5.5,
                    lureRadius: 26.0,
                    lureDuration: 8.0,
                    trapCooldown: 6.5,
                    trapTriggerRadius: 2.6,
                    trapStaminaDrain: 46,
                    trapSnareSeconds: 3.0,
                }),
                comp('p_hurtbox', 'PlayerHurtbox', {
                    maxComposure: 100,
                    regenPerSecond: 5.5,
                    regenDelay: 9.0,
                    invulnSeconds: 0.85,
                }),
                comp('p_combat', 'PlayerCombatSystem', {
                    melee: 'p_melee',
                    gadgets: 'p_gadgets',
                    hurtbox: 'p_hurtbox',
                    lockReticleModel: 'assets/models/props/lock_reticle.glb',
                }),
                comp('p_ctrl', 'PlayerController', {
                    authorityMode: 'authoritative',
                    movement: 'p_move',
                    interaction: 'p_interact',
                    vehicle: 'p_vehicle',
                    combat: 'p_combat',
                    avatarRoot: 'n_wrangler_vis',
                    followDistance: 6.2,
                    followHeight: 2.65,
                    lookAtHeight: 1.35,
                    mouseOrbitSensitivity: 0.0032,
                    invertY: false,
                }),
            ],
            children: [
                makeNode('n_wrangler_vis', 'WranglerVisual', {
                    position: { x: 0, y: -0.9, z: 0 },
                    components: [
                        comp('c_wrangler_motion', 'WranglerMotionController', {
                            asset: 'assets/models/character/wrangler_rig.glb',
                            defaultClip: 'Idle_Loop',
                            castShadows: true,
                            receiveShadows: true,
                            playOnAwake: true,
                            searchInterval: 0.08,
                            matchBlendSeconds: 0.07,
                            minSwitchCooldown: 0.14,
                            postureSlouch: 0.06,
                            turnBankStrength: 0.75,
                            lookAtWeight: 0.85,
                            hatNode: 'n_costume_hat',
                            backpackNode: 'n_costume_pack',
                            batonNode: 'n_costume_baton',
                        }),
                    ],
                    children: [
                        makeNode('n_costume_hat', 'Costume_SafariHat', {
                            components: [
                                comp('c_costume_hat_mesh', 'Mesh3D', {
                                    asset: 'assets/models/props/safari_hat.glb',
                                    castShadows: true,
                                    receiveShadows: true,
                                }),
                            ],
                        }),
                        makeNode('n_costume_pack', 'Costume_Backpack', {
                            components: [
                                comp('c_costume_pack_mesh', 'Mesh3D', {
                                    asset: 'assets/models/props/wrangler_backpack.glb',
                                    castShadows: true,
                                    receiveShadows: true,
                                }),
                            ],
                        }),
                        makeNode('n_costume_baton', 'Costume_ShockBaton', {
                            components: [
                                comp('c_costume_baton_mesh', 'Mesh3D', {
                                    asset: 'assets/models/props/wrangler_baton.glb',
                                    castShadows: true,
                                    receiveShadows: true,
                                }),
                            ],
                        }),
                    ],
                }),
            ],
        }),
    ],
});

// ============================================================================
// 2. SAFARI RIG PREFAB (`assets/prefabs/vehicles/safari_rig.node`)
// ============================================================================
writeJson('assets/prefabs/vehicles/safari_rig.node', {
    version: 1,
    roots: [
        makeNode('n_rig', 'SafariRig', {
            position: { x: 0, y: 0, z: 0 },
            components: [
                comp('c_rig_rb', 'RigidBody3D', {
                    bodyType: 'dynamic',
                    mass: 1650,
                    linearDamping: 0.02,
                    angularDamping: 0.08,
                    canSleep: false,
                    interpolate: true,
                }),
                comp('c_rig_col', 'BoxCollider3D', {
                    offset: { x: 0, y: 0.62, z: 0 },
                    size: { x: 1.86, y: 0.85, z: 4.15 },
                    friction: 0.4,
                    surfaceTag: 'default',
                }),
                comp('c_rig_mesh', 'Mesh3D', {
                    asset: 'assets/models/safari_rig_chassis.glb',
                    castShadows: true,
                    receiveShadows: true,
                }),
                comp('c_rig_veh', 'VehicleController3D', {
                    preset: 'safari-tier-1',
                    authorityMode: 'authoritative',
                    wheelNodes: ['n_w_fl', 'n_w_fr', 'n_w_rl', 'n_w_rr'],
                }),
                comp('c_rig_bed', 'RigFlatbedController', {
                    haulMode: 'lively',
                    livelyWakeSeconds: 48,
                    cargoCrateNode: 'n_rig_cargo',
                    vehicle: 'c_rig_veh',
                }),
            ],
            children: [
                makeNode('n_w_fl', 'Wheel_FL', {
                    components: [comp('c_w_fl', 'Mesh3D', { asset: 'assets/models/safari_wheel.glb', castShadows: true, receiveShadows: true })],
                }),
                makeNode('n_w_fr', 'Wheel_FR', {
                    components: [comp('c_w_fr', 'Mesh3D', { asset: 'assets/models/safari_wheel.glb', castShadows: true, receiveShadows: true })],
                }),
                makeNode('n_w_rl', 'Wheel_RL', {
                    components: [comp('c_w_rl', 'Mesh3D', { asset: 'assets/models/safari_wheel.glb', castShadows: true, receiveShadows: true })],
                }),
                makeNode('n_w_rr', 'Wheel_RR', {
                    components: [comp('c_w_rr', 'Mesh3D', { asset: 'assets/models/safari_wheel.glb', castShadows: true, receiveShadows: true })],
                }),
                makeNode('n_rig_cargo', 'CargoCrateVisual', {
                    visible: false,
                    position: { x: 0, y: 0.56, z: -1.32 },
                    components: [comp('c_cargo_mesh', 'Mesh3D', { asset: 'assets/models/cargo_crate.glb', castShadows: true, receiveShadows: true })],
                }),
            ],
        }),
    ],
});

// ============================================================================
// 3. DINOSAUR PREFABS (`assets/prefabs/dinos/*.node`)
// ============================================================================
function writeDinoPrefab(slug, cfg) {
    writeJson(`assets/prefabs/dinos/${slug}.node`, {
        version: 1,
        roots: [
            makeNode(`n_${slug}`, cfg.displayName, {
                components: [
                    comp(`c_${slug}_mesh`, 'ProceduralDinoMesh', {
                        asset: cfg.asset,
                        castShadows: true,
                        receiveShadows: true,
                        playOnAwake: false,
                        isQuadruped: cfg.isQuad,
                        strideFrequency: cfg.strideFreq,
                        legSwingMax: cfg.legSwing,
                        bobAmplitude: cfg.bobAmp,
                    }),
                    comp(`c_${slug}_vitals`, 'DinoVitals', {
                        displayName: cfg.displayName,
                        maxStamina: cfg.maxStamina,
                        staminaRegenPerSec: cfg.regen,
                        regenDelay: 8.0,
                        groundFaintDuration: 30,
                        heavyPoise: cfg.heavyPoise,
                        cargoMassKg: cfg.cargoMassKg,
                        creditReward: cfg.creditReward,
                    }),
                    comp(`c_${slug}_ai`, 'DinoHerdAI', {
                        species: slug,
                        authorityMode: 'authoritative',
                        netId: 0,
                        rngSeed: cfg.seed,
                        homeX: 0,
                        homeZ: 0,
                        territoryRadius: cfg.territoryRadius,
                        bodyRadius: cfg.bodyRadius,
                    }),
                    comp(`c_${slug}_hb`, 'DinoHurtbox', {
                        hitRadius: cfg.hitRadius,
                        lockAcquireRange: cfg.lockAcquireRange,
                        lockBreakRange: cfg.lockBreakRange,
                        lockCameraPullback: cfg.lockCameraPullback,
                        vitals: `c_${slug}_vitals`,
                        ai: `c_${slug}_ai`,
                    }),
                ],
            }),
        ],
    });
}

writeDinoPrefab('velociraptor', {
    displayName: 'Velociraptor',
    asset: 'assets/models/dinos/velociraptor.glb',
    isQuad: false,
    strideFreq: 1.55,
    legSwing: 0.78,
    bobAmp: 0.095,
    maxStamina: 180,
    regen: 4.5,
    heavyPoise: false,
    cargoMassKg: 280,
    creditReward: 180,
    seed: 911,
    territoryRadius: 24,
    bodyRadius: 0.95,
    hitRadius: 1.25,
    lockAcquireRange: 15.0,
    lockBreakRange: 20.0,
    lockCameraPullback: 0.0,
});

writeDinoPrefab('triceratops', {
    displayName: 'Triceratops',
    asset: 'assets/models/dinos/triceratops.glb',
    isQuad: true,
    strideFreq: 1.65,
    legSwing: 0.72,
    bobAmp: 0.085,
    maxStamina: 340,
    regen: 3.5,
    heavyPoise: true,
    cargoMassKg: 600,
    creditReward: 360,
    seed: 922,
    territoryRadius: 22,
    bodyRadius: 1.85,
    hitRadius: 2.1,
    lockAcquireRange: 23.0,
    lockBreakRange: 29.0,
    lockCameraPullback: 1.8,
});

writeDinoPrefab('gallimimus', {
    displayName: 'Gallimimus',
    asset: 'assets/models/dinos/gallimimus.glb',
    isQuad: false,
    strideFreq: 1.35,
    legSwing: 0.80,
    bobAmp: 0.11,
    maxStamina: 140,
    regen: 5.0,
    heavyPoise: false,
    cargoMassKg: 340,
    creditReward: 220,
    seed: 933,
    territoryRadius: 28,
    bodyRadius: 0.95,
    hitRadius: 1.3,
    lockAcquireRange: 17.0,
    lockBreakRange: 22.0,
    lockCameraPullback: 0.4,
});

// ============================================================================
// 4. FOLIAGE PREFABS (`assets/prefabs/foliage/*.node`)
// ============================================================================
function writeFoliagePrefab(slug, name, asset, collider = null, castShadows = true) {
    const comps = [
        comp(`c_${slug}_mesh`, 'Mesh3D', {
            asset,
            castShadows,
            receiveShadows: true,
        }),
    ];
    if (collider) {
        comps.push(comp(`c_${slug}_col`, 'BoxCollider3D', {
            offset: collider.offset,
            size: collider.size,
            friction: 0.8,
            surfaceTag: 'default',
        }));
    }
    writeJson(`assets/prefabs/foliage/${slug}.node`, {
        version: 1,
        roots: [makeNode(`n_${slug}`, name, { components: comps })],
    });
}

writeFoliagePrefab('palm_tree', 'Palm_Tree', 'assets/models/foliage/palm_tree.glb', {
    offset: { x: 0, y: 2.2, z: 0 },
    size: { x: 0.85, y: 4.4, z: 0.85 },
});
writeFoliagePrefab('redwood_pine', 'Redwood_Pine', 'assets/models/foliage/redwood_pine.glb', {
    offset: { x: 0, y: 2.2, z: 0 },
    size: { x: 0.95, y: 4.4, z: 0.95 },
});
writeFoliagePrefab('cycad_bush', 'Cycad_Bush', 'assets/models/foliage/cycad_bush.glb', null, true);
writeFoliagePrefab('fern_cluster', 'Fern_Cluster', 'assets/models/foliage/fern_cluster.glb', null, true);
writeFoliagePrefab('boulder_mossy', 'Mossy_Boulder', 'assets/models/foliage/boulder_mossy.glb', {
    offset: { x: 0, y: 1.0, z: 0 },
    size: { x: 2.8, y: 2.0, z: 2.6 },
});

// ============================================================================
// 5. EDITOR-FIRST MAIN SCENE (`assets/scenes/main.node`)
// ============================================================================
let nextId = 100;
const nid = (p = 'n') => `${p}_${nextId++}`;
const cid = (p = 'c') => `${p}_${nextId++}`;

function staticBoxNode(name, x, y, z, sx, sy, sz, surfaceTag, rotX = 0, rotY = 0) {
    return makeNode(nid('col'), name, {
        position: { x, y, z },
        rotation: quatYX(rotY, rotX),
        components: [
            comp(cid('box'), 'BoxCollider3D', {
                size: { x: sx, y: sy, z: sz },
                surfaceTag,
                friction: 0.85,
            }),
        ],
    });
}

function prefabNode(id, name, prefabPath, x, y, z, yaw = 0, scale = 1) {
    return makeNode(id, name, {
        position: { x, y, z },
        rotation: quatY(yaw),
        scale: { x: scale, y: scale, z: scale },
        components: [comp(cid('pi'), 'PrefabInstance', { prefabPath })],
    });
}

// Deterministic Mulberry32 matching M1 placement
let rngState = 4207;
function nextRand() {
    rngState = (rngState + 0x6d2b79f5) | 0;
    let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296.0;
}
const randRange = (a, b) => a + (b - a) * nextRand();

const rampAngle = -Math.atan2(1.9, 12.0);
const rampLen = Math.sqrt(12.0 * 12.0 + 1.9 * 1.9);

const courseColliders = [
    staticBoxNode('Col_Grass', 0, -0.5, 0, 280, 1, 280, 'grass'),
    staticBoxNode('Col_Tarmac', 0, -0.498, 25, 16, 1, 130, 'tarmac'),
    staticBoxNode('Col_DirtW', -46, -0.497, 20, 18, 1, 140, 'dirt'),
    staticBoxNode('Col_DirtE', 46, -0.497, 20, 18, 1, 140, 'dirt'),
    staticBoxNode('Col_DirtN', 0, -0.497, 92, 110, 1, 18, 'dirt'),
    staticBoxNode('Col_DirtS', 0, -0.497, -48, 110, 1, 18, 'dirt'),
    staticBoxNode('Col_Mud', -46, -0.495, 30, 16, 1, 48, 'mud'),
    staticBoxNode('Col_Ice', 46, -0.495, 30, 16, 1, 34, 'ice'),
    staticBoxNode('Col_Boost', 0, -0.494, 34, 10, 1, 16, 'boost'),
    staticBoxNode('Col_JumpRamp', 0, 0.78, 52, 10, 0.36, rampLen, 'dirt', rampAngle, 0),
    ...Array.from({ length: 6 }, (_, i) => staticBoxNode(`Col_Bump_${i}`, 22, 0.14, 10 + i * 5.2, 9, 0.28, 1.1, 'dirt')),
    staticBoxNode('Col_WallN', 0, 8, 134, 252, 16, 3, 'default'),
    staticBoxNode('Col_WallS', 0, 8, -104, 252, 16, 3, 'default'),
    staticBoxNode('Col_WallW', -124, 8, 15, 3, 16, 242, 'default'),
    staticBoxNode('Col_WallE', 124, 8, 15, 3, 16, 242, 'default'),
    staticBoxNode('Col_ArchL', -7.2, 3, 14, 0.9, 6, 0.9, 'default'),
    staticBoxNode('Col_ArchR', 7.2, 3, 14, 0.9, 6, 0.9, 'default'),
    staticBoxNode('Col_RimBoulder1', -75, 4.5, 95, 16, 9, 14, 'default', 0, 0.3),
    staticBoxNode('Col_RimBoulder2', 78, 5.0, 100, 18, 10, 16, 'default', 0, -0.4),
    staticBoxNode('Col_RimBoulder3', -84, 3.8, -10, 14, 7.6, 18, 'default', 0, 0.6),
    staticBoxNode('Col_RimBoulder4', 86, 4.2, 15, 15, 8.4, 16, 'default', 0, -0.2),
    staticBoxNode('Col_RimBoulder5', 0, 6.0, 126, 26, 12, 14, 'default', 0, 0.1),
    staticBoxNode('Col_BoulderA', -22, 2.2, 35, 5.4, 4.4, 4.9, 'default', 0, 0.5),
    staticBoxNode('Col_BoulderB', 24, 1.8, -22, 4.7, 3.6, 4.5, 'default', 0, -0.5),
];

const foliageNodes = [];
const palmCoords = [
    -26, 12, -30, 48, -64, 18, -66, 56, -58, -14,
     28, -8,  30, 62,  64, 12,  66, 52,  62, -26,
    -18, 74,  20, 74, -16, -68, 22, -66,
];
for (let i = 0; i < palmCoords.length; i += 2) {
    foliageNodes.push(prefabNode(nid('palm'), `Palm_${i / 2}`, 'assets/prefabs/foliage/palm_tree.node', palmCoords[i], 0, palmCoords[i + 1], randRange(0, 6.28), randRange(0.88, 1.24)));
}
const pineCoords = [
    -92, 68, -98, 22, -94, -42, -62, 110, -28, 114,
     92, 72,  96, 28,  94, -38,  62, 112,  30, 114,
    -78, -78, 78, -78,
];
for (let i = 0; i < pineCoords.length; i += 2) {
    foliageNodes.push(prefabNode(nid('pine'), `Redwood_${i / 2}`, 'assets/prefabs/foliage/redwood_pine.node', pineCoords[i], 0, pineCoords[i + 1], randRange(0, 6.28), randRange(0.92, 1.32)));
}
const cycadCoords = [
    -21, 28, -28, 18, -62, 34, -60, 44, 29, 48,
     62, 34,  60, 44, -16, -24, 18, -28, -32, 74,
     32, 74, -14, 62,
];
for (let i = 0; i < cycadCoords.length; i += 2) {
    foliageNodes.push(prefabNode(nid('cycad'), `Cycad_${i / 2}`, 'assets/prefabs/foliage/cycad_bush.node', cycadCoords[i], 0, cycadCoords[i + 1], randRange(0, 6.28), randRange(0.85, 1.25)));
}
const fernCoords = [
    -25, 34, -19, 39, -29, 44, -61, 24, -63, 40, -59, 50,
     26, -18, 29, -24, 61, 20,  63, 38,  60, 48,  29, 54,
    -14, 16,  14, 16, -16, 70,  16, 70, -34, -22, 34, 66,
];
for (let i = 0; i < fernCoords.length; i += 2) {
    foliageNodes.push(prefabNode(nid('fern'), `Fern_${i / 2}`, 'assets/prefabs/foliage/fern_cluster.node', fernCoords[i], 0, fernCoords[i + 1], randRange(0, 6.28), randRange(0.85, 1.35)));
}
const mossyCoords = [-31, 62, 32, -32, -68, -2, 70, -8];
for (let i = 0; i < mossyCoords.length; i += 2) {
    foliageNodes.push(prefabNode(nid('moss'), `MossyBoulder_${i / 2}`, 'assets/prefabs/foliage/boulder_mossy.node', mossyCoords[i], 0, mossyCoords[i + 1], randRange(0, 6.28), randRange(0.95, 1.25)));
}

const herdNodes = [];
const galliPts = [[19, 65], [24, 68], [29.5, 65.5], [21.5, 73], [28, 72.5]];
galliPts.forEach(([x, z], i) => herdNodes.push(prefabNode(nid('galli'), `Gallimimus_${i + 1}`, 'assets/prefabs/dinos/gallimimus.node', x, 0, z)));

const trikePts = [[-32, 0], [-24, 6], [-28, 11]];
trikePts.forEach(([x, z], i) => herdNodes.push(prefabNode(nid('trike'), `Triceratops_${i + 1}`, 'assets/prefabs/dinos/triceratops.node', x, 0, z)));

const raptorPts = [[22, -17], [29.5, -12.5], [25, -9]];
raptorPts.forEach(([x, z], i) => herdNodes.push(prefabNode(nid('raptor'), `Velociraptor_${i + 1}`, 'assets/prefabs/dinos/velociraptor.node', x, 0, z)));

writeJson('assets/scenes/main.node', {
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
                            dropoffPadNode: 'n_dropoff_pad',
                            dropoffRadius: 7.0,
                            defaultHaulMode: 'lively',
                        }),
                    ],
                }),
            ],
        }),
        makeNode('n_hud', 'HudController', {
            renderSpace: 'screen',
            components: [comp('c_hud', 'GameHud', {})],
        }),
        makeNode('n_cam', 'MainCamera', {
            position: { x: 0, y: 4.2, z: -22.5 },
            rotation: { x: 0.08, y: 0, z: 0, w: 0.9968 },
            components: [
                comp('c_cam', 'Camera', {
                    isMain: true,
                    orthographic: false,
                    verticalFov: 0.96,
                    near: 0.12,
                    far: 450,
                    resizeMode: 'hor-plus',
                }),
                comp('c_chase', 'VehicleChaseCamera', {
                    followDistance: 7.6,
                    followHeight: 2.9,
                    lookAheadDistance: 4.4,
                    lookTargetHeight: 1.1,
                }),
            ],
        }),
        prefabNode('n_player_inst', 'Player', 'assets/prefabs/player/player.node', -2.5, 1.0, -14.0),
        prefabNode('n_rig_inst', 'SafariRig', 'assets/prefabs/vehicles/safari_rig.node', 0.0, 1.05, -14.0),
        makeNode('n_dropoff_pad', 'SanctuaryDropoffPad', {
            position: { x: 0, y: 0.0, z: -32.0 },
            components: [
                comp('c_pad_mesh', 'Mesh3D', {
                    asset: 'assets/models/props/ranch_dropoff_pad.glb',
                    castShadows: true,
                    receiveShadows: true,
                }),
            ],
        }),
        makeNode('n_env', 'Environment', {
            children: [
                makeNode('n_course_vis', 'MeadowCourseMesh', {
                    components: [
                        comp('c_course_mesh', 'Mesh3D', {
                            asset: 'assets/models/test_meadow_course.glb',
                            castShadows: false,
                            receiveShadows: true,
                        }),
                    ],
                }),
                makeNode('n_colliders', 'CourseColliders', { children: courseColliders }),
                makeNode('n_foliage', 'PrehistoricFoliage', { children: foliageNodes }),
            ],
        }),
        makeNode('n_herds', 'DinoHerds', { children: herdNodes }),
        makeNode('n_sky', 'SunlitSky', {
            components: [
                comp('c_sky', 'Skybox3D', {
                    mode: 'gradient',
                    topColor: { x: 0.24, y: 0.56, z: 0.92, w: 1 },
                    bottomColor: { x: 0.86, y: 0.93, z: 0.98, w: 1 },
                    gradientExponent: 0.85,
                }),
            ],
        }),
        makeNode('n_sun', 'SunKeyLight', {
            position: { x: -18, y: 32, z: -16 },
            rotation: { x: 0.35, y: 0.22, z: -0.08, w: 0.907 },
            components: [
                comp('c_sun', 'Light3D', {
                    lightType: 'directional',
                    color: { x: 1.0, y: 0.96, z: 0.86, w: 1 },
                    intensity: 2.1,
                    castShadows: true,
                }),
            ],
        }),
        makeNode('n_amb', 'SkyAmbientLight', {
            position: { x: 0, y: 10, z: 0 },
            components: [
                comp('c_amb', 'Light3D', {
                    lightType: 'ambient',
                    color: { x: 0.68, y: 0.78, z: 0.90, w: 1 },
                    intensity: 0.95,
                    castShadows: false,
                }),
            ],
        }),
    ],
});
