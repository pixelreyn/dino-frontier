/**
 * Dino Frontier — Deterministic 60Hz Combat Balance Simulator (`test-combat-sim.mjs`)
 *
 * Reads live combat tuning directly from the serialized `.node` prefabs:
 *   - `assets/prefabs/player/player.node`
 *   - `assets/prefabs/dinos/velociraptor.node`
 *   - `assets/prefabs/dinos/triceratops.node`
 *
 * Simulates 5 realistic player archetypes against live Monster Hunter-lite AI, stamina,
 * composure, dodge i-frames, attack lunges, poise, and gadget snares, and verifies
 * core balance invariants (no 1-bar Raptor knockouts, spam-clicking is punished,
 * Triceratops charges clip casual side-walkers, gadgets noticeably reward preparation).
 *
 * Run: `node dino-frontier/tools/test-combat-sim.mjs`
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');

function loadPrefabComponents(relPath) {
    const raw = JSON.parse(fs.readFileSync(path.join(projectRoot, relPath), 'utf8'));
    const map = {};
    function visit(node) {
        for (const c of node.components || []) {
            map[c.type] = c.fields || {};
        }
        for (const ch of node.children || []) visit(ch);
    }
    for (const r of raw.roots || []) visit(r);
    return map;
}

const playerCfg = loadPrefabComponents('assets/prefabs/player/player.node');
const raptorCfg = loadPrefabComponents('assets/prefabs/dinos/velociraptor.node');
const trikeCfg = loadPrefabComponents('assets/prefabs/dinos/triceratops.node');

const PM = playerCfg.PlayerMovement;
const MELEE = playerCfg.PlayerMelee;
const GADGET = playerCfg.PlayerGadgets;
const HURT = playerCfg.PlayerHurtbox;

function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
}

function makeRng(seed) {
    let s = seed | 0;
    return {
        next() {
            s = (s + 0x6d2b79f5) | 0;
            let t = Math.imul(s ^ (s >>> 15), 1 | s);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296.0;
        },
        range(a, b) {
            return a + (b - a) * this.next();
        },
    };
}

function createPlayer(x = 0, z = 0) {
    return {
        x, z, vx: 0, vz: 0, yaw: 0,
        energy: PM.maxEnergy,
        energyRegenTimer: 0,
        composure: HURT.maxComposure,
        composureRegenTimer: 0,
        invulnTimer: 0,
        hitStunTimer: 0,
        dodgeTimer: 0,
        dodgeCooldownTimer: 0,
        dodgeDirX: 0, dodgeDirZ: 1,
        activeAttack: 'none',
        attackElapsed: 0,
        attackDuration: 0,
        impactTime: 0,
        impactFired: false,
        comboStep: 0,
        comboResetTimer: 0,
        bufferedNext: 'none',
        swingAimYaw: 0,
        bolaCd: 0,
        trapCd: 0,
        activeTraps: [],
        activeBolas: [],
        // Telemetry
        totalEnergySpent: 0,
        minEnergy: PM.maxEnergy,
        energyDepletions: 0,
        wasDepleted: false,
        hitsTaken: 0,
        dodgesUsed: 0,
        dodgesEvaded: 0,
        swingsStarted: 0,
        swingsLanded: 0,
        heavyLanded: 0,
        gadgetsLanded: 0,
        minComposure: HURT.maxComposure,
        composureBroken: false,
    };
}

function createDino(species, cfg, x, z, seed = 911) {
    const v = cfg.DinoVitals;
    const ai = cfg.DinoHerdAI;
    const hb = cfg.DinoHurtbox;
    return {
        species,
        x, y: 0, z,
        vx: 0, vz: 0,
        yaw: Math.PI,
        stamina: v.maxStamina,
        maxStamina: v.maxStamina,
        regenPerSec: v.staminaRegenPerSec,
        regenDelay: v.regenDelay,
        regenTimer: 0,
        heavyPoise: !!v.heavyPoise,
        snareTimer: 0,
        staggerTimer: 0,
        fainted: false,
        bodyRadius: ai.bodyRadius,
        hitRadius: hb.hitRadius,
        state: species === 'velociraptor' ? 'flank' : 'warn',
        stateTimer: species === 'velociraptor' ? 1.2 : 1.4,
        activeDuration: 1.0,
        chargeDirX: 0, chargeDirZ: -1,
        flankSign: 1,
        rng: makeRng(seed),
        attacksLaunched: { bite: 0, claw: 0, jump: 0, charge: 0 },
    };
}

function consumeEnergy(p, cost) {
    if (p.energy < cost) return false;
    p.energy = Math.max(0, p.energy - cost);
    p.energyRegenTimer = PM.energyRegenDelay;
    p.totalEnergySpent += cost;
    if (p.energy < p.minEnergy) p.minEnergy = p.energy;
    if (p.energy < 20 && !p.wasDepleted) {
        p.energyDepletions++;
        p.wasDepleted = true;
    }
    return true;
}

function startLight(p, aimYaw) {
    const nextStep = (p.comboStep % 3) + 1;
    const cost = nextStep === 1 ? MELEE.lightEnergyCost : (nextStep === 2 ? MELEE.lightEnergyCost * 1.1 : MELEE.lightEnergyCost * 1.4);
    if (!consumeEnergy(p, cost)) return false;
    p.comboStep = nextStep;
    p.activeAttack = nextStep === 1 ? 'light1' : (nextStep === 2 ? 'light2' : 'light3');
    p.attackElapsed = 0;
    p.attackDuration = nextStep === 3 ? MELEE.lightDuration * 1.34 : (nextStep === 2 ? MELEE.lightDuration * 1.06 : MELEE.lightDuration);
    p.impactTime = p.attackDuration * 0.38;
    p.impactFired = false;
    p.comboResetTimer = MELEE.comboWindow;
    p.swingAimYaw = aimYaw;
    p.yaw = aimYaw;
    p.swingsStarted++;
    return true;
}

function startHeavy(p, aimYaw) {
    if (!consumeEnergy(p, MELEE.heavyEnergyCost)) return false;
    p.comboStep = 0;
    p.activeAttack = 'heavy';
    p.attackElapsed = 0;
    p.attackDuration = MELEE.heavyDuration;
    p.impactTime = MELEE.heavyDuration * 0.45;
    p.impactFired = false;
    p.swingAimYaw = aimYaw;
    p.yaw = aimYaw;
    p.swingsStarted++;
    return true;
}

function applyDinoDamage(d, drain, staggerSec, isHeavyHit) {
    if (d.fainted) return;
    const counterMult = (d.state === 'recover' || d.snareTimer > 0) ? 1.35 : 1.0;
    d.stamina = Math.max(0, d.stamina - drain * counterMult);
    d.regenTimer = d.regenDelay;
    if (d.stamina <= 0) {
        d.fainted = true;
        d.state = 'fainted';
        return;
    }
    if (staggerSec > 0 && (!d.heavyPoise || isHeavyHit)) {
        d.staggerTimer = Math.max(d.staggerTimer, staggerSec);
        if (d.state !== 'charge' && d.state !== 'jump_attack') {
            d.vx *= 0.25; d.vz *= 0.25;
        }
    }
}

function applyDinoSnare(d, drain, snareSec) {
    if (d.fainted) return;
    d.stamina = Math.max(0, d.stamina - drain);
    d.regenTimer = d.regenDelay;
    d.snareTimer = Math.max(d.snareTimer, snareSec);
    d.staggerTimer = Math.max(d.staggerTimer, 0.75);
    if (d.stamina <= 0) {
        d.fainted = true;
        d.state = 'fainted';
        return;
    }
    if (['charge', 'charge_windup', 'bite', 'bite_windup', 'claw_swipe', 'claw_windup', 'jump_attack', 'jump_windup'].includes(d.state)) {
        d.state = 'recover';
        d.stateTimer = 1.4;
        d.y = 0;
        d.vx *= 0.2; d.vz *= 0.2;
    }
}

function stepDino(d, p, dt) {
    // Vitals tick
    if (d.fainted) return;
    if (d.snareTimer > 0) d.snareTimer = Math.max(0, d.snareTimer - dt);
    if (d.staggerTimer > 0) d.staggerTimer = Math.max(0, d.staggerTimer - dt);
    if (d.regenTimer > 0) d.regenTimer = Math.max(0, d.regenTimer - dt);
    else if (d.stamina < d.maxStamina) d.stamina = Math.min(d.maxStamina, d.stamina + d.regenPerSec * dt);

    d.stateTimer -= dt;
    const speedScale = d.snareTimer > 0 ? 0.30 : 1.0;

    function steer(dvx, dvz, accel) {
        const b = 1 - Math.exp(-accel * dt);
        d.vx += (dvx * speedScale - d.vx) * b;
        d.vz += (dvz * speedScale - d.vz) * b;
        d.x += d.vx * dt;
        d.z += d.vz * dt;
    }

    if (d.staggerTimer > 0) {
        steer(0, 0, 10.0);
        return;
    }

    const dx = p.x - d.x;
    const dz = p.z - d.z;
    const dist = Math.hypot(dx, dz) || 0.001;

    if (d.species === 'velociraptor') {
        if (d.state === 'bite_windup') {
            if (d.stateTimer > 0.12) {
                d.chargeDirX = dx / dist; d.chargeDirZ = dz / dist;
            }
            if (d.stateTimer <= 0) {
                d.state = 'bite'; d.activeDuration = 0.24; d.stateTimer = 0.24;
                d.attacksLaunched.bite++;
            }
            steer(0, 0, 10.0);
        } else if (d.state === 'bite') {
            steer(d.chargeDirX * 10.2, d.chargeDirZ * 10.2, 14.0);
            if (d.stateTimer <= 0) { d.state = 'recover'; d.activeDuration = 1.00; d.stateTimer = 1.00; }
        } else if (d.state === 'claw_windup') {
            if (d.stateTimer > 0.14) {
                const ax = p.x + p.vx * 0.14 - d.x;
                const az = p.z + p.vz * 0.14 - d.z;
                const al = Math.hypot(ax, az) || 1;
                d.chargeDirX = ax / al; d.chargeDirZ = az / al;
            }
            if (d.stateTimer <= 0) {
                d.state = 'claw_swipe'; d.activeDuration = 0.26; d.stateTimer = 0.26;
                d.attacksLaunched.claw++;
            }
            steer(0, 0, 9.0);
        } else if (d.state === 'claw_swipe') {
            steer((d.chargeDirX - d.chargeDirZ * 0.22 * d.flankSign) * 12.2, (d.chargeDirZ + d.chargeDirX * 0.22 * d.flankSign) * 12.2, 14.0);
            if (d.stateTimer <= 0) { d.state = 'recover'; d.activeDuration = 1.25; d.stateTimer = 1.25; }
        } else if (d.state === 'jump_windup') {
            if (d.stateTimer > 0.16) {
                const ax = p.x + p.vx * 0.26 - d.x;
                const az = p.z + p.vz * 0.26 - d.z;
                const al = Math.hypot(ax, az) || 1;
                d.chargeDirX = ax / al; d.chargeDirZ = az / al;
            }
            if (d.stateTimer <= 0) {
                d.state = 'jump_attack'; d.activeDuration = 0.52; d.stateTimer = 0.52;
                d.attacksLaunched.jump++;
            }
            steer(0, 0, 8.5);
        } else if (d.state === 'jump_attack') {
            const arcP = clamp(1 - d.stateTimer / 0.52, 0, 1);
            d.y = Math.sin(arcP * Math.PI) * 1.65;
            steer(d.chargeDirX * 16.0, d.chargeDirZ * 16.0, 16.0);
            if (d.stateTimer <= 0) { d.y = 0; d.state = 'recover'; d.activeDuration = 1.45; d.stateTimer = 1.45; }
        } else if (d.state === 'recover') {
            d.y = 0;
            steer(0, 0, 7.5);
            if (d.stateTimer <= 0) {
                d.state = 'flank';
                d.stateTimer = d.rng.range(1.6, 2.9);
            }
        } else {
            // Flank & select attack!
            if (dist < 4.0 && d.snareTimer <= 0) d.stateTimer -= dt * 1.15;
            if (d.stateTimer <= 0 && d.snareTimer <= 0) {
                const roll = d.rng.next();
                if (dist < 4.0) {
                    if (roll < 0.65) { d.state = 'bite_windup'; d.activeDuration = 0.42; d.stateTimer = 0.42; }
                    else { d.state = 'claw_windup'; d.activeDuration = 0.50; d.stateTimer = 0.50; }
                } else if (dist < 6.4) {
                    if (roll < 0.52) { d.state = 'claw_windup'; d.activeDuration = 0.50; d.stateTimer = 0.50; }
                    else { d.state = 'jump_windup'; d.activeDuration = 0.64; d.stateTimer = 0.64; }
                } else if (dist < 13.5) {
                    d.state = 'jump_windup'; d.activeDuration = 0.64; d.stateTimer = 0.64;
                }
            }
            const rx = dx / dist, rz = dz / dist;
            const tanX = -rz * d.flankSign, tanZ = rx * d.flankSign;
            const radialBias = clamp((dist - 5.2) * 0.24, -0.75, 0.85);
            const dirX = tanX + rx * radialBias;
            const dirZ = tanZ + rz * radialBias;
            const dl = Math.hypot(dirX, dirZ) || 1;
            const spd = dist > 14 ? 11.2 : 6.0;
            steer((dirX / dl) * spd, (dirZ / dl) * spd, 5.5);
        }
    } else {
        // Triceratops
        if (d.state === 'recover') {
            steer(0, 0, 4.5);
            if (d.stateTimer <= 0) { d.state = 'warn'; d.stateTimer = 1.6; }
        } else if (d.state === 'charge_windup') {
            if (d.stateTimer > 0.14) {
                const ax = p.x + p.vx * 0.42 - d.x;
                const az = p.z + p.vz * 0.42 - d.z;
                const al = Math.hypot(ax, az) || 1;
                d.chargeDirX = ax / al; d.chargeDirZ = az / al;
            }
            if (d.stateTimer <= 0) {
                d.state = 'charge'; d.activeDuration = 1.65; d.stateTimer = 1.65;
                d.attacksLaunched.charge++;
            }
            steer(0, 0, 6.0);
        } else if (d.state === 'charge') {
            if (d.stateTimer > 0.55 && dist > 2.2) {
                const sb = 1 - Math.exp(-1.55 * dt);
                d.chargeDirX += (dx / dist - d.chargeDirX) * sb;
                d.chargeDirZ += (dz / dist - d.chargeDirZ) * sb;
                const cl = Math.hypot(d.chargeDirX, d.chargeDirZ) || 1;
                d.chargeDirX /= cl; d.chargeDirZ /= cl;
            }
            steer(d.chargeDirX * 14.5, d.chargeDirZ * 14.5, 10.5);
            if (d.stateTimer <= 0) { d.state = 'recover'; d.stateTimer = 1.55; }
        } else {
            // warn
            if (dist < 13.0 && d.stateTimer <= 0 && d.snareTimer <= 0) {
                d.state = 'charge_windup'; d.stateTimer = 1.15;
            }
            steer(0, 0, 5.0);
        }
    }

    // Attack hit check vs Player
    const ap = d.activeDuration > 0.01 ? clamp(1 - d.stateTimer / d.activeDuration, 0, 1) : 0;
    const extraReach = d.state === 'claw_swipe' ? 0.32 : (d.state === 'bite' ? 0.25 : 0.15);
    const bumpR = d.bodyRadius + (d.species === 'triceratops' ? 0.78 : 0.50) + extraReach;
    const ndx = p.x - d.x;
    const ndz = p.z - d.z;
    const nd = Math.hypot(ndx, ndz);
    if (nd < bumpR && nd > 1e-4) {
        const isHitState =
            (d.species === 'triceratops' && d.state === 'charge') ||
            (d.species === 'velociraptor' && (
                (d.state === 'bite' && ap >= 0.08 && ap <= 0.82) ||
                (d.state === 'claw_swipe' && ap >= 0.08 && ap <= 0.82) ||
                (d.state === 'jump_attack' && ap >= 0.12 && ap <= 0.85)
            ));
        if (isHitState && p.invulnTimer <= 0) {
            if (p.dodgeTimer > 0) {
                p.dodgesEvaded++;
                p.invulnTimer = 0.25; // Clean i-frame through single active strike!
            } else {
                const dmg = d.state === 'charge' ? 34 : (d.state === 'jump_attack' ? 32 : (d.state === 'claw_swipe' ? 26 : 20));
                const force = d.state === 'charge' ? 13.0 : (d.state === 'jump_attack' ? 11.0 : (d.state === 'claw_swipe' ? 8.2 : 5.5));
                const stunSec = (d.state === 'charge' || d.state === 'jump_attack') ? 1.15 : (d.state === 'claw_swipe' ? 0.62 : 0.36);
                const invulnSec = (d.state === 'charge' || d.state === 'jump_attack') ? 1.30 : (d.state === 'claw_swipe' ? 0.95 : HURT.invulnSeconds);
                p.composure = Math.max(0, p.composure - dmg);
                if (p.composure < p.minComposure) p.minComposure = p.composure;
                if (p.composure <= 0) p.composureBroken = true;
                p.composureRegenTimer = HURT.regenDelay;
                p.invulnTimer = Math.max(HURT.invulnSeconds, invulnSec);
                p.hitStunTimer = stunSec;
                p.vx += (ndx / nd) * force;
                p.vz += (ndz / nd) * force;
                p.hitsTaken++;
                // Taking a hit interrupts active swing
                p.activeAttack = 'none';
                p.bufferedNext = 'none';
            }
        }
    }
}

function stepPlayer(p, d, dt, decision) {
    if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
    if (p.hitStunTimer > 0) p.hitStunTimer = Math.max(0, p.hitStunTimer - dt);
    if (p.dodgeCooldownTimer > 0) p.dodgeCooldownTimer = Math.max(0, p.dodgeCooldownTimer - dt);
    if (p.bolaCd > 0) p.bolaCd = Math.max(0, p.bolaCd - dt);
    if (p.trapCd > 0) p.trapCd = Math.max(0, p.trapCd - dt);
    if (p.comboResetTimer > 0) {
        p.comboResetTimer = Math.max(0, p.comboResetTimer - dt);
        if (p.comboResetTimer <= 0 && p.activeAttack === 'none') p.comboStep = 0;
    }

    if (p.composureRegenTimer > 0) p.composureRegenTimer = Math.max(0, p.composureRegenTimer - dt);
    else if (p.composure < HURT.maxComposure) p.composure = Math.min(HURT.maxComposure, p.composure + HURT.regenPerSecond * dt);

    const stunned = p.hitStunTimer > 0;
    const dx = d.x - p.x;
    const dz = d.z - p.z;
    const dist = Math.hypot(dx, dz) || 0.001;
    const aimYaw = Math.atan2(dx, dz);

    // Dodge trigger
    if (!stunned && decision.dodge && p.dodgeTimer <= 0 && p.dodgeCooldownTimer <= 0 && consumeEnergy(p, PM.dodgeEnergyCost)) {
        p.dodgeTimer = PM.dodgeDuration;
        p.dodgeCooldownTimer = PM.dodgeCooldown;
        p.activeAttack = 'none';
        p.bufferedNext = 'none';
        p.dodgeDirX = decision.dodgeDirX;
        p.dodgeDirZ = decision.dodgeDirZ;
        p.dodgesUsed++;
    }

    // Gadgets
    if (!stunned && decision.throwBola && p.bolaCd <= 0 && p.dodgeTimer <= 0 && p.activeAttack === 'none') {
        p.bolaCd = GADGET.bolaCooldown;
        p.activeBolas.push({
            x: p.x + (dx / dist) * 0.9,
            z: p.z + (dz / dist) * 0.9,
            vx: (dx / dist) * GADGET.bolaSpeed,
            vz: (dz / dist) * GADGET.bolaSpeed,
            life: 1.6,
        });
    }
    if (!stunned && decision.deployTrap && p.trapCd <= 0 && p.dodgeTimer <= 0 && p.activeAttack === 'none') {
        p.trapCd = GADGET.trapCooldown;
        p.activeTraps.push({
            x: p.x + (dx / dist) * 2.4,
            z: p.z + (dz / dist) * 2.4,
            life: 35.0,
            triggered: false,
        });
    }

    // Melee trigger
    if (!stunned && p.dodgeTimer <= 0) {
        if (decision.heavy) {
            if (p.activeAttack !== 'none') {
                if (p.attackElapsed / Math.max(1e-4, p.attackDuration) >= 0.62) {
                    p.bufferedNext = 'heavy'; p.swingAimYaw = aimYaw;
                }
            } else {
                startHeavy(p, aimYaw);
            }
        } else if (decision.light) {
            if (p.activeAttack !== 'none') {
                if (p.attackElapsed / Math.max(1e-4, p.attackDuration) >= 0.58) {
                    p.bufferedNext = 'light'; p.swingAimYaw = aimYaw;
                }
            } else {
                startLight(p, aimYaw);
            }
        }
    }

    // Step active melee
    if (p.activeAttack !== 'none') {
        p.attackElapsed += dt;
        if (!p.impactFired && p.attackElapsed >= p.impactTime) {
            p.impactFired = true;
            const fx = Math.sin(p.swingAimYaw), fz = Math.cos(p.swingAimYaw);
            const lunge = p.activeAttack === 'heavy' ? 10.5 : (p.activeAttack === 'light3' ? 8.8 : 6.4);
            p.vx = fx * lunge; p.vz = fz * lunge;

            if (p.activeAttack === 'heavy') {
                const ix = p.x + fx * 1.95, iz = p.z + fz * 1.95;
                const hd = Math.hypot(d.x - ix, d.z - iz);
                if (hd <= MELEE.heavyRadius + d.hitRadius * 0.65) {
                    applyDinoDamage(d, MELEE.heavyStaminaDrain, 0.92, true);
                    p.swingsLanded++; p.heavyLanded++;
                }
            } else {
                const hd = Math.hypot(d.x - p.x, d.z - p.z);
                const dot = hd > 0.35 ? ((d.x - p.x) / hd) * fx + ((d.z - p.z) / hd) * fz : 1.0;
                if (hd <= MELEE.swingRange + d.hitRadius && dot >= MELEE.swingConeCos) {
                    const isFin = p.activeAttack === 'light3';
                    const drain = MELEE.baseStaminaDrain * (isFin ? MELEE.finisherMultiplier : (p.activeAttack === 'light2' ? 1.22 : 1.0));
                    applyDinoDamage(d, drain, isFin ? 0.68 : 0.0, isFin);
                    p.swingsLanded++;
                }
            }
        }
        if (p.attackElapsed >= p.attackDuration) {
            const next = p.bufferedNext;
            p.bufferedNext = 'none';
            p.activeAttack = 'none';
            if (next === 'light') startLight(p, aimYaw);
            else if (next === 'heavy') startHeavy(p, aimYaw);
        }
    }

    // Energy regen & sprint drain
    const attacking = p.activeAttack !== 'none';
    const wishLen = Math.hypot(decision.moveX, decision.moveZ);
    const wx = wishLen > 1 ? decision.moveX / wishLen : decision.moveX;
    const wz = wishLen > 1 ? decision.moveZ / wishLen : decision.moveZ;
    const sprinting = !attacking && decision.sprint && wishLen > 0.15 && p.energy > 2 && p.dodgeTimer <= 0;
    if (sprinting) {
        const drain = PM.sprintEnergyPerSec * dt;
        p.energy = Math.max(0, p.energy - drain);
        p.totalEnergySpent += drain;
        p.energyRegenTimer = PM.energyRegenDelay * 0.6;
        if (p.energy < p.minEnergy) p.minEnergy = p.energy;
    } else if (p.energyRegenTimer > 0) {
        p.energyRegenTimer = Math.max(0, p.energyRegenTimer - dt);
    } else if (p.energy < PM.maxEnergy) {
        p.energy = Math.min(PM.maxEnergy, p.energy + PM.energyRegenPerSec * dt);
        if (p.energy >= 50) p.wasDepleted = false;
    }

    // Movement integration
    if (stunned) {
        p.dodgeTimer = 0;
        const drag = 1 - Math.exp(-6.5 * dt);
        p.vx += (0 - p.vx) * drag;
        p.vz += (0 - p.vz) * drag;
    } else if (p.dodgeTimer > 0) {
        p.dodgeTimer = Math.max(0, p.dodgeTimer - dt);
        p.vx = p.dodgeDirX * PM.dodgeSpeed;
        p.vz = p.dodgeDirZ * PM.dodgeSpeed;
    } else {
        const base = sprinting ? PM.sprintSpeed : PM.walkSpeed;
        const maxSpd = attacking ? base * 0.24 : base;
        const blend = 1 - Math.exp(-PM.groundAccel * dt);
        p.vx += (wx * maxSpd - p.vx) * blend;
        p.vz += (wz * maxSpd - p.vz) * blend;
    }
    p.x += p.vx * dt;
    p.z += p.vz * dt;

    // Step flying bolas
    for (let i = p.activeBolas.length - 1; i >= 0; i--) {
        const b = p.activeBolas[i];
        b.life -= dt;
        b.x += b.vx * dt; b.z += b.vz * dt;
        if (Math.hypot(d.x - b.x, d.z - b.z) <= d.hitRadius + 0.75) {
            applyDinoSnare(d, GADGET.bolaStaminaDrain, GADGET.bolaSnareSeconds);
            p.gadgetsLanded++;
            p.activeBolas.splice(i, 1);
            continue;
        }
        if (b.life <= 0) p.activeBolas.splice(i, 1);
    }

    // Step armed net traps
    for (let i = p.activeTraps.length - 1; i >= 0; i--) {
        const t = p.activeTraps[i];
        t.life -= dt;
        if (!t.triggered && Math.hypot(d.x - t.x, d.z - t.z) <= GADGET.trapTriggerRadius + d.hitRadius * 0.5) {
            applyDinoSnare(d, GADGET.trapStaminaDrain, GADGET.trapSnareSeconds);
            p.gadgetsLanded++;
            t.triggered = true;
            t.life = 0;
        }
        if (t.life <= 0) p.activeTraps.splice(i, 1);
    }
}

function runScenario(name, species, cfg, startDist, maxSeconds, brainFn) {
    const dt = 1 / 60;
    const p = createPlayer(0, 0);
    const d = createDino(species, cfg, 0, startDist, species === 'velociraptor' ? 911 : 922);
    let t = 0;
    let firstDepletionAt = null;
    for (let step = 0; step < Math.round(maxSeconds / dt); step++) {
        t = step * dt;
        const decision = brainFn(p, d, t);
        stepPlayer(p, d, dt, decision);
        stepDino(d, p, dt);
        if (firstDepletionAt === null && p.energy < 20) firstDepletionAt = t;
        if (d.fainted || p.composureBroken) break;
    }
    return { name, time: t, p, d, firstDepletionAt };
}

// ============================================================================
// 6 FIGHT ARCHETYPES
// ============================================================================
const results = [];

// 0. AFK Standing Still vs. Lone Velociraptor (zero inputs — must break composure quickly, not take minutes!)
results.push(runScenario('0. AFK Standing Still vs. Lone Raptor', 'velociraptor', raptorCfg, 7.0, 35, () => ({
    moveX: 0, moveZ: 0, sprint: false,
    dodge: false, dodgeDirX: 0, dodgeDirZ: 1,
    light: false, heavy: false, throwBola: false, deployTrap: false,
})));

// 1. Spam-Clicker vs. Velociraptor (runs in & mashes LMB nonstop, never dodges!)
results.push(runScenario('1. Spam-Clicker vs. Velociraptor', 'velociraptor', raptorCfg, 7.5, 45, (p, d) => {
    const dx = d.x - p.x, dz = d.z - p.z;
    const dist = Math.hypot(dx, dz) || 1;
    return {
        moveX: dist > 2.4 ? dx / dist : 0,
        moveZ: dist > 2.4 ? dz / dist : 0,
        sprint: dist > 4.5,
        dodge: false, dodgeDirX: 0, dodgeDirZ: 1,
        light: dist < 4.5,
        heavy: false,
        throwBola: false,
        deployTrap: false,
    };
}));

// 2. Skilled Dodge + Combo Punish vs. Velociraptor (reads wind-ups, dodges diagonally into flank, punishes recover!)
results.push(runScenario('2. Skilled Dodge+Punish vs. Raptor', 'velociraptor', raptorCfg, 10.5, 45, (p, d) => {
    const dx = d.x - p.x, dz = d.z - p.z;
    const dist = Math.hypot(dx, dz) || 1;
    const rx = dx / dist, rz = dz / dist;
    const perpX = -rz, perpZ = rx;
    // Diagonal-forward evade into the flank (classic Monster Hunter roll-past!)
    const diagX = perpX * 0.84 + rx * 0.54;
    const diagZ = perpZ * 0.84 + rz * 0.54;
    const incomingAttack =
        (d.state === 'bite_windup' && d.stateTimer < 0.12 && dist < 4.4) ||
        (d.state === 'claw_windup' && d.stateTimer < 0.14 && dist < 5.6) ||
        (d.state === 'jump_windup' && d.stateTimer < 0.16 && dist < 12.0);
    const punishWindow = d.state === 'recover' || d.staggerTimer > 0.12;
    const safePoke = d.state === 'flank' && d.stateTimer > 0.45 && dist < 4.7 && p.energy >= 42;
    const useHeavy = punishWindow && d.stateTimer >= 0.85 && dist <= 4.7 && p.energy >= MELEE.heavyEnergyCost + 18;
    const keepCombo = p.activeAttack !== 'none' && p.comboStep < 3 && (punishWindow || d.state === 'flank') && dist <= 4.7 && p.energy >= 24;
    return {
        moveX: incomingAttack ? diagX : (dist > 2.5 ? rx : 0),
        moveZ: incomingAttack ? diagZ : (dist > 2.5 ? rz : 0),
        sprint: punishWindow && dist > 4.2 && p.energy > 44,
        dodge: incomingAttack,
        dodgeDirX: diagX,
        dodgeDirZ: diagZ,
        heavy: !incomingAttack && useHeavy,
        light: !incomingAttack && !useHeavy && (punishWindow || safePoke || keepCombo) && dist <= MELEE.swingRange + d.hitRadius - 0.1 && p.energy >= 20,
        throwBola: false,
        deployTrap: false,
    };
}));

// 3. Gadget Tactician (Bola + Net Trap + Heavy Slam) vs. Velociraptor
results.push(runScenario('3. Gadget Tactician vs. Raptor', 'velociraptor', raptorCfg, 9.0, 45, (p, d) => {
    const dx = d.x - p.x, dz = d.z - p.z;
    const dist = Math.hypot(dx, dz) || 1;
    const rx = dx / dist, rz = dz / dist;
    const perpX = -rz, perpZ = rx;
    const incomingAttack =
        (d.state === 'bite_windup' && d.stateTimer < 0.14 && dist < 5.0) ||
        (d.state === 'claw_windup' && d.stateTimer < 0.16 && dist < 6.5) ||
        (d.state === 'jump_windup' && d.stateTimer < 0.18 && dist < 12.0) ||
        ((d.state === 'bite' || d.state === 'claw_swipe' || d.state === 'jump_attack') && dist < 3.6);
    const snared = d.snareTimer > 0.5;
    const punishWindow = snared || d.state === 'recover' || d.staggerTimer > 0.2;
    return {
        moveX: incomingAttack ? perpX : (dist > 2.8 ? rx : 0),
        moveZ: incomingAttack ? perpZ : (dist > 2.8 ? rz : 0),
        sprint: punishWindow && dist > 4.8 && p.energy > 55,
        dodge: incomingAttack,
        dodgeDirX: perpX,
        dodgeDirZ: perpZ,
        throwBola: !incomingAttack && !snared && p.bolaCd <= 0 && dist > 4.0 && dist < 13.0,
        deployTrap: !incomingAttack && !snared && p.trapCd <= 0 && dist > 4.5 && dist < 9.5,
        heavy: !incomingAttack && snared && dist <= 4.6 && p.energy >= MELEE.heavyEnergyCost,
        light: !incomingAttack && punishWindow && !snared && dist <= 4.3 && p.energy >= 30,
    };
}));

// 4. Casual Walk-Sideways vs. Triceratops Charge (walks sideways at 5 m/s, NEVER dodges!)
results.push(runScenario('4. Casual Side-Walker vs. Trike Charge', 'triceratops', trikeCfg, 10.0, 12, (p, d) => {
    const dx = d.x - p.x, dz = d.z - p.z;
    const dist = Math.hypot(dx, dz) || 1;
    const perpX = -dz / dist, perpZ = dx / dist;
    const charging = d.state === 'charge' || d.state === 'charge_windup';
    return {
        moveX: charging ? perpX : (dist > 9.5 ? dx / dist : 0),
        moveZ: charging ? perpZ : (dist > 9.5 ? dz / dist : 0),
        sprint: false,
        dodge: false, dodgeDirX: perpX, dodgeDirZ: perpZ,
        light: false, heavy: false, throwBola: false, deployTrap: false,
    };
}));

// 5. Skilled Wrangler + Net Trap + Heavy Slam vs. Triceratops
results.push(runScenario('5. Skilled Trap+Slam vs. Triceratops', 'triceratops', trikeCfg, 10.5, 55, (p, d) => {
    const dx = d.x - p.x, dz = d.z - p.z;
    const dist = Math.hypot(dx, dz) || 1;
    const rx = dx / dist, rz = dz / dist;
    const perpX = -rz, perpZ = rx;
    const mustDodge = (d.state === 'charge' && dist < 6.0) || (d.state === 'charge_windup' && d.stateTimer < 0.16 && dist < 8.5);
    const snared = d.snareTimer > 0.5;
    const punish = snared || d.state === 'recover' || d.staggerTimer > 0.25;
    return {
        moveX: mustDodge ? perpX : (punish && dist > 3.6 ? rx : (!punish && dist > 10.0 ? rx : 0)),
        moveZ: mustDodge ? perpZ : (punish && dist > 3.6 ? rz : (!punish && dist > 10.0 ? rz : 0)),
        sprint: punish && dist > 5.5 && p.energy > 55,
        dodge: mustDodge,
        dodgeDirX: perpX,
        dodgeDirZ: perpZ,
        deployTrap: !mustDodge && !snared && p.trapCd <= 0 && (d.state === 'warn' || d.state === 'charge_windup') && dist > 4.0 && dist < 11.5,
        throwBola: !mustDodge && !snared && p.bolaCd <= 0 && d.state === 'warn' && dist > 5.0 && dist < 12.5,
        heavy: !mustDodge && punish && dist <= 5.0 && p.energy >= MELEE.heavyEnergyCost + 18,
        light: !mustDodge && punish && dist <= 4.8 && p.energy >= 26 && p.energy < MELEE.heavyEnergyCost + 18,
    };
}));

// ============================================================================
// REPORT & BALANCE ASSERTIONS
// ============================================================================
console.log('\n=== DINO FRONTIER COMBAT SIMULATION (LIVE PREFAB TUNING) ===');
console.log(`Wrangler: Energy=${PM.maxEnergy} (Regen=${PM.energyRegenPerSec}/s, Delay=${PM.energyRegenDelay}s, Dodge=${PM.dodgeEnergyCost})`);
console.log(`Melee: Light=${MELEE.lightDuration}s/${MELEE.lightEnergyCost}e (${MELEE.baseStaminaDrain}..${Math.round(MELEE.baseStaminaDrain * MELEE.finisherMultiplier)} drain) | Heavy=${MELEE.heavyDuration}s/${MELEE.heavyEnergyCost}e (${MELEE.heavyStaminaDrain} drain)`);
console.log(`Dinos: Raptor=${raptorCfg.DinoVitals.maxStamina} stam | Trike=${trikeCfg.DinoVitals.maxStamina} stam (heavyPoise=${trikeCfg.DinoVitals.heavyPoise})\n`);

console.log(
    'Scenario'.padEnd(39) +
    'Outcome'.padEnd(14) +
    'Time'.padEnd(8) +
    'StamSpent'.padEnd(11) +
    'MinGrn'.padEnd(8) +
    'HitsTkn'.padEnd(9) +
    'EndComp'.padEnd(9) +
    'DinoLeft'
);
console.log('-'.repeat(106));

for (const r of results) {
    const outcome = r.d.fainted ? 'KO (WIN)' : (r.p.composureBroken ? 'BROKEN' : 'TIMEOUT');
    console.log(
        r.name.padEnd(39) +
        outcome.padEnd(14) +
        `${r.time.toFixed(1)}s`.padEnd(8) +
        `${Math.round(r.p.totalEnergySpent)}`.padEnd(11) +
        `${Math.round(r.p.minEnergy)}`.padEnd(8) +
        `${r.p.hitsTaken}`.padEnd(9) +
        `${Math.round(r.p.composure)}`.padEnd(9) +
        `${Math.round(r.d.stamina)}/${r.d.maxStamina}`
    );
    const a = r.d.attacksLaunched;
    console.log(
        `   ↳ Swings: ${r.p.swingsLanded}/${r.p.swingsStarted} (Heavy ${r.p.heavyLanded}) | Gadgets: ${r.p.gadgetsLanded} | Dodges: ${r.p.dodgesUsed} (evaded ${r.p.dodgesEvaded}) | Dino Moves: bite=${a.bite}, claw=${a.claw}, jump=${a.jump}, charge=${a.charge}`
    );
}

const checks = [];
function assertCheck(label, pass, detail) {
    checks.push({ label, pass, detail });
}

const [afkRaptor, spamRaptor, skillRaptor, gadgetRaptor, walkTrike, skillTrike] = results;

assertCheck(
    'AFK player vs. lone Raptor gets Composure broken in <= 26s (no infinite mid-combat regen)',
    afkRaptor.p.composureBroken && afkRaptor.time <= 26.0,
    `broken=${afkRaptor.p.composureBroken}, time=${afkRaptor.time.toFixed(1)}s, hitsTaken=${afkRaptor.p.hitsTaken}, endComp=${Math.round(afkRaptor.p.composure)}`
);
assertCheck(
    'Spam-clicker exhausts green Stamina (< 15) & gets heavily punished (>= 3 Raptor hits)',
    spamRaptor.p.minEnergy < 15 && spamRaptor.p.hitsTaken >= 3,
    `minEnergy=${Math.round(spamRaptor.p.minEnergy)}, hitsTaken=${spamRaptor.p.hitsTaken}, endComposure=${Math.round(spamRaptor.p.composure)}`
);
assertCheck(
    'Skilled melee vs. Raptor KOs in 10-30s & demands >= 1.8 green bars (>= 180 stamina spent)',
    skillRaptor.d.fainted && skillRaptor.time >= 10 && skillRaptor.time <= 30 && skillRaptor.p.totalEnergySpent >= 180 && skillRaptor.p.composure >= 50,
    `fainted=${skillRaptor.d.fainted}, time=${skillRaptor.time.toFixed(1)}s, spent=${Math.round(skillRaptor.p.totalEnergySpent)}, comp=${Math.round(skillRaptor.p.composure)}`
);
assertCheck(
    'Gadget Tactician KOs Raptor cleanly & faster than melee-only',
    gadgetRaptor.d.fainted && gadgetRaptor.time < skillRaptor.time && gadgetRaptor.p.composure >= 65 && gadgetRaptor.p.totalEnergySpent >= 90,
    `gadgetTime=${gadgetRaptor.time.toFixed(1)}s vs meleeTime=${skillRaptor.time.toFixed(1)}s, spent=${Math.round(gadgetRaptor.p.totalEnergySpent)}, comp=${Math.round(gadgetRaptor.p.composure)}`
);
assertCheck(
    'Casual sideways-walk (no dodge) gets clipped by Triceratops homing charge',
    walkTrike.p.hitsTaken >= 1 && walkTrike.p.minComposure <= 70,
    `hitsTaken=${walkTrike.p.hitsTaken}, minComposure=${Math.round(walkTrike.p.minComposure)}`
);
assertCheck(
    'Skilled Trap+Slam vs. Triceratops KOs in 15-48s & spends >= 210 Wrangler stamina',
    skillTrike.d.fainted && skillTrike.time >= 15 && skillTrike.time <= 48 && skillTrike.p.totalEnergySpent >= 210 && skillTrike.p.composure >= 40,
    `fainted=${skillTrike.d.fainted}, time=${skillTrike.time.toFixed(1)}s, spent=${Math.round(skillTrike.p.totalEnergySpent)}, comp=${Math.round(skillTrike.p.composure)}`
);

console.log('\n=== BALANCE INVARIANT CHECKS ===');
let allPass = true;
for (const c of checks) {
    console.log(`${c.pass ? '[PASS]' : '[FAIL]'} ${c.label} (${c.detail})`);
    if (!c.pass) allPass = false;
}
console.log('');
if (!allPass) process.exit(1);
