# Dino Frontier *(Working Title)* — GDD & Technical Plan

> **Status:** Designer-confirmed baseline (post-interview). Everything here reflects explicit decisions; open tuning knobs are marked clearly.
> **Engine:** Gate Engine (`../gate-engine`, WebGPU + Windows Vulkan + Android export, direct-host LAN co-op).
> **Shared Engine Synergy:** Shares the reusable `gate-engine` Vehicle Physics subsystem with [`../apex-forge/CONCEPT.md`](../apex-forge/CONCEPT.md).

---

## 1. Pitch & Identity

A sunlit, co-op dinosaur wrangling and sanctuary-building game where you drive a tunable **Safari Rig** out from your custom Ranch into distinct island biomes—photographing wild herds, splitting targets with melee and behavior-shaping gadgets, hauling sedated dinosaurs back on your flatbed before they wake up, and building a thriving dinosaur sanctuary together.

- **Visual & Tech Register:** **Cozy Jurassic Safari × Bright Stylized Adventure** — warm, sunlit, *Mario / Slime Rancher*-bright color palette paired with grounded safari expedition gear (off-road rig, timber/stone + glowing electric/emissive fences, field camera, bola/acoustic gadgets).
- **Target Players:** Solo-complete with a high driving/wrangling skill ceiling, designed natively for **2-player direct-host LAN co-op** ($0 server cost) with cozy toggles so both high-intensity and chill sessions feel great.

---

## 2. Core Gameplay Loop

```
Ranch Hub (build pens, tend, breed, tune Safari Rig, pick Mini-Companion)
  ↓ Drive out Road-Gate → pick Island Destination
Island Destination (drive roads/trails → photograph herds → split/trap/wrangle → deplete stamina → faint)
  ↓ Load onto Safari Rig flatbed/trailer
Haul-Back (Lively wake-timer & predator chase, or Cozy secure drive → Extraction Gate)
  ↓ Unload at Ranch pen
Ranch Hub (research unlocks blueprints; ranch + field resources pay to craft & build)
```

---

## 3. Core Pillars

### 3.1 The Safari Rig (Wrangling, Co-Op & Hauling)
- **Full Wrangling & Hauling Vehicle:** Core to moment-to-moment play, not just fast travel.
  - **Drive & Herd:** Tactile *Forza / Halo Warthog* raycast suspension, surface drift/grip, and weight transfer for herding stampedes, cornering canyon trails, and outrunning pursuits.
  - **Passenger / Roof Mount:** In co-op (or quick-switch solo), the passenger aims the **field camera**, **bola/stun launcher**, **acoustic herd-splitter**, or **lure flares** from the rig while moving.
  - **Physical Hauling:** Captured dinos load physically onto your rig's cargo frame/trailer—their weight compresses suspension and shifts handling, making engine/suspension/tire upgrades tangibly felt.
- **Reusable Containment Tiers:** Upgrade your rig's containment hardware rather than crafting disposable boxes:
  - **Tier 1:** Small Flatbed Cage (Raptors, Gallimimus, small species)
  - **Tier 2:** Reinforced Heavy Frame (Triceratops, Ankylosaur, Carnotaurus)
  - **Tier 3:** Heavy Tow Trailer / Lifting Rig (Sauropods, T-Rex, Spinosaurus)
- **Haul Mode Toggle (Game Difficulty Option):**
  - **`Lively` (Default):** Sedated dinos have a generous wake timer shaken down by rough crashes or predator chases, turning the drive to the Extraction Gate into a lively Warthog escape. Breaking free costs time, never permanent progress.
  - **`Cozy`:** Once loaded onto the proper tier, dinos stay safely secured; hauling tension stays purely physical (weight, terrain, predator chases).

### 3.2 Hybrid Wrangling & Non-Lethal Combat
- **Creature Stamina Is the Only Bar:** No death, no gore. Every attack or gadget depletes creature stamina until the animal visibly tires (slower gait, drooping head/tail, heavy breathing) and faints for loading.
- **Commitment Over Player Stamina:** No player stamina bar. Melee attacks carry readable wind-up and recovery frames—skill comes from reading dino telegraphs and timing commitments.
- **Hybrid Loadout (Zero Forced Roles):** Every player carries:
  1. **Primary Melee Stunner** (fast, punchy stamina drain; starter weapon first, expanding to distinct moveset archetypes like heavy stun-blade, twin batons, shock-spear, impact hammer).
  2. **Ranged Wrangler Tool** (bola launcher / stun-pulse / acoustic horn).
  3. **2–3 Tactical Cooldown Gadgets** focused on **shaping behavior & space**: herd-splitter flare, ground snare trap, bait lure, shock-slam/dash.
- **Playstyle Balance:** Both players can do a bit of everything. Melee is the fastest way to wear a dino down; gadgets and ranged tools excel at separating targets from herds, driving dinos into traps, and assisting from the Safari Rig—and can bring a dino down solo if preferred, just more slowly.

### 3.3 Field Photography Bestiary & Split Economy
- **Field Photography:** Snap photos on foot or from the Rig's passenger seat. Validity uses frustum + occlusion + frame coverage; **Zoom** is the clean upgrade that lets you study dangerous species from safe distance.
- **Real Photo Album:** Kept photos populate each species' Bestiary page (and can be displayed at the Ranch). Scoring rewards both **authored behaviors** (grazing, roaring, charging, resting) and **emergent composition** (herds, hunts, rare morphs in frame).
- **Split Currencies:**
  - **Research (Observation & Photography):** Unlocks *what* you may build (Rig & containment tiers, gadgets, enclosure tech, new Island Destinations).
  - **Resources (Passive Ranch Yields + Field Finds):** Pays to actually craft and build each upgrade, pen, and prop.

### 3.4 Dinosaur AI & Layered Ecology
Built in **two explicit layers** so creatures feel genuinely alive from the first playable build without drowning early milestones in simulation complexity:

- **Layer 1 — Encounter-First AI + Vivid Ambient & Herd Reactions (First Playable):**
  - Grazing, drinking, resting, patrolling landmarks—genuinely interesting to watch before aggro.
  - **Herd Boids & Reactions:** Fast herbivores stampede as cohesive groups around obstacles; armored bruisers stomp/bellow warnings and form defensive fronts; pack predators circle-strafe and flank.
  - **Species-Specific Combat Choreography:** Every species has **"one clear thing it does"** with crisp, readable telegraphs (3–4 moves max per species).
- **Layer 2 — Dispositions, Non-Lethal Predation & Outliers (Stacked on Layer 1):**
  - **Static Dispositions** rolled per individual (`Belligerence`, `Ferocity`, `Boldness`, `Sociability`) modulating **Dynamic States** (`Hunger`, `Fear/Alertness`, `Stamina`).
  - **Non-Lethal Predation:** Hungry carnivores chase and knock out herbivores (dropping a generic meat chunk; predator-fainted dinos show a distinct dizzy effect and cannot be poached by the player).
  - **Outliers:** Rare extreme-disposition individuals (visibly larger/distinctly colored/marked) that leave a physical trail of fainted animals across a destination—creating diegetic hunts with zero quest-board clutter.

### 3.5 The Ranch Hub (Sanctuary, Garage, Breeding & Mini-Companions)
- **Creative Sanctuary + Rig Garage:** Modular snap-together fences (with emissive strength tiers), gates, feeders, enrichment props, cozy decor, and a **Garage Bay** for tuning/upgrading/painting the Safari Rig.
  - *Implementation rule:* Enclosures are stored as **placed-piece geometry data** (derived area & strength) from Day 1—never hardcoded prefab slots.
- **Gentle Consequence + Optional Breakouts Toggle:**
  - Matching terrain, space, food, and fence tier boosts happiness, passive resource yield, and breeding.
  - Mismatched or hungry dinos visibly rough up fences or grumble; an optional **`Breakouts`** setting enables full Ranch escapes you have to re-wrangle.
- **Breeding (Ranch-Only):** Inherit and mix parent color morphs and dispositions at home (no wild population simulation).
- **Mini-Companions & Ranch Mounts:**
  - Pick any species you've caught to bring into the field as a **miniature harnessed companion** (emissive safari harness keeps them visually unmistakable from wild dinos). Rides in the Rig cab/bed and follows on foot to sniff out tracks, alert to Outliers, and provide light autonomous assist.
  - Full-size tamed dinos can be **ridden around the Ranch**, keeping the Safari Rig as the undisputed star of wild traversal.

---

## 4. World Structure & Starter Roster

### 4.1 Ranch Hub → Distinct Authored Island Destinations
Drive your Safari Rig out the Ranch's **Road-Gate** and pick a destination on the Island Map. Each destination is a self-contained, cohesive scene compiled via Gate's declarative/chunked `.glb` pipeline with guaranteed drivable road/trail loops and tagged ecology pockets:

| Destination | Biome Identity & Driving Feel | Signature Species (Target) |
| :--- | :--- | :--- |
| **1. Sunlit Meadow & Riverbend** *(Vertical Slice)* | Rolling emerald meadows, shallow creek crossings, wide dirt loops, boulder outcrops | **Gallimimus**, **Triceratops**, **Velociraptor** |
| **2. Red-Rock Canyon** | Banked red dirt hairpins, jump mesas, natural stone arches, narrow box canyons | Pachycephalosaur, **Carnotaurus**, Allosaurus, Stegosaurus |
| **3. Misty Cypress Wetland** | Water fords, mossy roots, fogged clearings, high-grip boardwalk bridges | Compsognathus, **Dilophosaurus**, Saurolophus, **Spinosaurus** |
| **4. Obsidian Ridge & Caldera** | Steep switchbacks, basalt pillars, geothermal vents, open crater arena | **Ankylosaur**, Therizinosaurus, **Tyrannosaur**, **Sauropod** |

*(Optional later expansion: an "Uncharted Sector" map node using WFC tile assembly for endless procedural rally-safari runs.)*

### 4.2 Vertical-Slice Starter Trio (First 3 Species)
Chosen to stress-test every core verb immediately:
1. **Gallimimus (*Herd Fleer*):** Spooks in cohesive flocks—tests Safari Rig pursuit, drift herding, acoustic herd-splitting, and passenger action photography.
2. **Triceratops (*Defensive Charger*):** Telegraphed straight-line charge that self-staggers on boulders—tests commitment melee/dodge, trap setups, and heavy flatbed hauling.
3. **Velociraptor (*Pack Caller / Stalker*):** Circles, flanks, and calls packmates—tests isolating targets with gadgets, snappy combat, and serves as an iconic first Mini-Companion.

---

## 5. Gate Engine Technical Architecture

### 5.1 Shared `gate-engine` Vehicle Physics Subsystem
Built cleanly in `gate-engine/src/shared/physics/` (or `@engine/vehicle/`) so both **Dino Frontier** and **Apex Forge** share it:
- **`VehicleController3D`** driving a `RigidBody3D` in `fixedUpdate`:
  - Per-wheel raycast/sphere-cast spring-damper suspension + anti-roll bar force
  - Simplified Pacejka-style longitudinal/lateral friction curves with surface multipliers (dirt, grass, mud, rock, water ford, tarmac)
  - Dynamic cargo mass / center-of-mass shift when hauling dinos
  - Speed-sensitive steering + optional drift/counter-steer assist (gamepad & keyboard)
  - Automatic articulated wheel spin, steer yaw, and suspension travel synced to child `.glb` wheel nodes
  - Reusable spring-damped **VehicleChaseCamera** (look-ahead, drift yaw lag, speed FOV kick, landing impulse)

### 5.2 Smooth-Skinned Procedural `.glb` Dinosaurs (`AnimatedMesh3D`)
Gate's `AnimatedMesh3D` already supports **GPU skinning (`GlbGpuPalette`), morph targets, and runtime bone overrides (`setBoneRotation`, `setBoneTranslation`, `onPostAnimate`)**:
- Extend `GlbBuilder` with smooth-lofted organic limbs/torsos (`addLoft`, `addSweep`, `addLathe`), automatic bone skin weights (`JOINTS_0` / `WEIGHTS_0`) + `inverseBindMatrices`, and a **shared bone-naming contract**:
  - `root` → `hips` → `spine.01..NN` → `neck.01..NN` → `head` → `jaw` (plus optional `crest.01..NN`)
  - `hips` → `tail.01..NN`
  - `hind.L/R.upper` → `lower` → `foot` (and `fore.L/R.*` for quadrupeds/arms)
- **Procedural Runtime Motion (`onPostAnimate`):** One species-agnostic procedural rig controller handles walk/run gait synthesis + terrain foot placement, breathing & stamina-exhaustion droop, head look-at, tail/crest inertia, coiled attack telegraphs, and faint collapse—while allowing short authored clips for player melee swings.
- **Visual Sculpting Loop:** Every dinosaur and vehicle `.glb` is validated on `assets/scenes/model_studio.node` via Gate Editor MCP's 3-pass turntable capture loop before entering gameplay.

### 5.3 Day-1 Netcode-Ready Motion & Simulation Contract
Maintained from the very first line of engine and game code so adding 2-player LAN co-op in M4 requires **zero rewrites** of driving, character movement, or creature animation:

1. **Intent-Driven Controllers (Zero Direct `InputSystem` Reads in Motion Code):**
   - `VehicleController3D` consumes a plain `VehicleIntent` (`throttle`, `brake`, `steer`, `handbrake`, `boost`, `turretYaw`, `turretPitch`, `turretFire`).
   - Player locomotion/combat consumes a plain `PlayerIntent` (`moveX`, `moveZ`, `aimYaw`, `aimPitch`, `jump`, `primaryAction`, `gadgetSlot`, `interact`).
   - Local keyboard/gamepad input populates intents in a thin input-adapter component; remote peers populate snapshots over `NetworkService`.
2. **Dual-Mode Authority (`authoritative` vs. `replicated`) Built Into Motion Components:**
   - **`VehicleController3D`:** Runs full `RigidBody3D` raycast suspension/forces when `authorityMode === 'authoritative'` (driver/owner) and exports a compact `VehicleSnapshot` (`pos`, `rot`, `vel`, `angVel`, `steerAngle`, per-wheel compression/spin, `cargoId`, `wakeTimer`). When `authorityMode === 'replicated'` (passenger/remote peer), it interpolates from incoming snapshots while still driving local wheel spin, suspension visuals, steering, and VFX/audio cleanly.
   - **Player Controller:** Kinematic state (`pos`, `vel`, `yaw`, `actionState`, `actionTimer`) with explicit `getSnapshot()` / `applySnapshot()` and teleport/snap seams; local client owns its own character, remote client interpolates.
3. **Zero-Bone-Sync Procedural Dino Animation:**
   - Dino sim outputs a compact `CreatureSnapshot` (`pos`, `yaw`, `vel`, `stamina`, `behaviorState`, `stateTimer`, `lookTargetPos`).
   - All procedural animation in `onPostAnimate` (gait cycle, foot placement, breathing/stamina droop, look-at, tail/crest inertia, coiled telegraphs, faint collapse) is driven **purely from `CreatureSnapshot` + local `dt`**—so remote peers render smooth, expressive dinos without ever replicating bone transforms.
4. **Explicit Entity IDs, Seeded RNG & Transferable Ownership:**
   - Every replicated entity (player, Safari Rig, dino, trap/projectile, Ranch fence/pen piece) carries a stable `netId` and `ownerPeerId` (host owns world/dinos; driver claims Rig ownership while seated; player claims interactable briefly during load/build).
   - No ambient `Math.random()` in simulation code—every system uses an explicit seeded RNG stream.
   - Transport uses Gate's `NetworkService` (`listen` / `connect`) for direct-host LAN co-op ($0 server cost).

---

## 6. Milestone Roadmap

| Milestone | Goal | Key Deliverables |
| :--- | :--- | :--- |
| **M0 — Shared Vehicle System** | Make driving feel *ridiculously* good in `gate-engine` | Reusable `VehicleController3D`, surface friction, chase camera, sculpted Safari Rig `.glb`, bright starter test track |
| **M1 — First 3 Skinned Dinos + AI Layer 1** | Watchable, readable dinosaurs with smooth procedural motion | Skinned `GlbBuilder` pipeline + `model_studio` sculpts for **Gallimimus, Triceratops, Velociraptor**; procedural gait/breathing/look-at/telegraphs; ambient grazing + herd stampede + pack flanking AI |
| **M2 — Wrangling, Capture & Haul-Back** | Complete expedition loop in *Sunlit Meadow* | Starter melee stunner (commitment swings) + ranged bola + herd-splitter flare & snare trap; creature stamina & fainting; flatbed loading + **Lively / Cozy** haul-back to Extraction Gate |
| **M3 — Ranch Hub & Photo Bestiary** | Close the full solo game loop | Persistent Ranch Hub with modular snap-together pens, feeders, Garage tuning bay, Road-Gate launch; Field Photography camera + Bestiary album + Research/Resource progression |
| **M4 — Direct-Host LAN Co-Op** | Playtest together early! | 2-player `NetworkService` host/join, driver + passenger Rig turret/camera/gadgets, shared Ranch building & co-op wrangling |
| **M5 — Ecology Layer 2 & Expansion** | Deepen the 2-week binge | Dispositions, non-lethal predation, visually distinct Outliers with trails, Ranch breeding, Mini-Companions + Ranch riding, and Destinations 2–4 + expanded roster |
