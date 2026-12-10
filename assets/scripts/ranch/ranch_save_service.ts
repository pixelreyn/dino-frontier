import { StorageService } from '@engine/storage/storage_service';
import { readArray, readBoolean, readField, readNumber, readString } from '@engine/serialization/values';
import {
    RanchSaveData,
    SavedFencePost,
    SavedFenceSegment,
    SavedPhotoEntry,
    SavedRanchDino,
    SavedRanchProp,
} from './ranch_build_types';
import { RanchTerrainPhysics } from '../world/ranch_terrain_physics';

export const RANCH_SAVE_KEY: string = 'dino-frontier/ranch_save_v1.json';

/**
 * Creates the cozy default Ranch Hub state on first boot:
 * - Warm Starter Editable Meadow Paddock (`28m x 24m` west of Homestead road)
 *   built from 4 corner posts, 3 Tier-1 timber wall runs, 1 East 10m drivable gate run,
 *   a Small Watering Hole, Herbivore Feeder, and Dino Scratching Post — 100% live & editable!
 */
export function createDefaultRanchSave(terrain: RanchTerrainPhysics | null): RanchSaveData {
    const data = new RanchSaveData();
    data.version = 1;
    data.nextNetId = 200;
    data.holdingPadTier = 1;
    data.credits = 2500;
    data.unlockedWings = [0, 1];

    const px0: number = -68.0;
    const px1: number = -40.0;
    const pz0: number = -286.0;
    const pz1: number = -262.0;

    // 4 Corner Posts (netIds 101..104)
    data.posts.push(new SavedFencePost(101, 0, px0, pz0, 1));
    data.posts.push(new SavedFencePost(102, 0, px1, pz0, 1));
    data.posts.push(new SavedFencePost(103, 0, px1, pz1, 1));
    data.posts.push(new SavedFencePost(104, 0, px0, pz1, 1));

    // 4 Enclosing Runs (South wall, East 10m Drivable Gate, North wall, West wall)
    data.segments.push(new SavedFenceSegment(111, 0, 101, 102, 1, false));
    data.segments.push(new SavedFenceSegment(112, 0, 102, 103, 1, true));
    data.segments.push(new SavedFenceSegment(113, 0, 103, 104, 1, false));
    data.segments.push(new SavedFenceSegment(114, 0, 104, 101, 1, false));

    const yWater: number = terrain !== null ? RanchTerrainPhysics.sampleHeight(-58.0, -271.0) : 7.5;
    const yFeed: number = terrain !== null ? RanchTerrainPhysics.sampleHeight(-48.0, -278.0) : 7.5;
    const yScratch: number = terrain !== null ? RanchTerrainPhysics.sampleHeight(-60.0, -280.0) : 7.5;

    data.props.push(new SavedRanchProp(121, 0, 'water_s', -58.0, yWater, -271.0, 0.30, false));
    data.props.push(new SavedRanchProp(122, 0, 'feeder_herb', -48.0, yFeed, -278.0, -0.40, false));
    data.props.push(new SavedRanchProp(123, 0, 'enrich_scratch', -60.0, yScratch, -280.0, 0.20, false));

    // Cozy starter residents right inside the Starter Editable Meadow Paddock so the ranch feels alive on frame 0!
    data.dinos.push(new SavedRanchDino(151, 0, 'gallimimus', 'Pip', 1, -55.0, -275.0, 0.6, 86));
    data.dinos.push(new SavedRanchDino(152, 0, 'gallimimus', 'Clover', 1, -50.0, -270.0, 2.4, 88));

    return data;
}

export function cloneRanchSave(src: RanchSaveData): RanchSaveData {
    const copy = new RanchSaveData();
    copy.version = src.version;
    copy.nextNetId = src.nextNetId;
    copy.holdingPadTier = src.holdingPadTier;
    copy.credits = src.credits;
    copy.researchPoints = src.researchPoints;
    copy.cameraZoomTier = src.cameraZoomTier;
    copy.pendingCargoSpecies = src.pendingCargoSpecies;
    copy.pendingExpeditionBonus = src.pendingExpeditionBonus;
    copy.pinnedFramePhotos = [];
    for (let i: number = 0; i < 4; i++) {
        copy.pinnedFramePhotos.push(src.pinnedFramePhotos[i] ?? -1);
    }
    copy.rig.paintIndex = src.rig.paintIndex;
    copy.rig.engineTier = src.rig.engineTier;
    copy.rig.suspensionTier = src.rig.suspensionTier;
    copy.rig.containmentTier = src.rig.containmentTier;
    copy.unlockedWings = [];
    for (let i: number = 0; i < src.unlockedWings.length; i++) {
        copy.unlockedWings.push(src.unlockedWings[i]!);
    }
    for (let i: number = 0; i < src.posts.length; i++) {
        const p = src.posts[i]!;
        copy.posts.push(new SavedFencePost(p.netId, p.ownerPeerId, p.x, p.z, p.tier));
    }
    for (let i: number = 0; i < src.segments.length; i++) {
        const s = src.segments[i]!;
        copy.segments.push(new SavedFenceSegment(s.netId, s.ownerPeerId, s.postA, s.postB, s.tier, s.isGate));
    }
    for (let i: number = 0; i < src.props.length; i++) {
        const pr = src.props[i]!;
        copy.props.push(new SavedRanchProp(pr.netId, pr.ownerPeerId, pr.itemId, pr.x, pr.y, pr.z, pr.yaw, pr.indoor));
    }
    for (let i: number = 0; i < src.dinos.length; i++) {
        const d = src.dinos[i]!;
        copy.dinos.push(new SavedRanchDino(d.netId, d.ownerPeerId, d.species, d.nickname, d.enclosureId, d.x, d.z, d.yaw, d.happiness));
    }
    for (let i: number = 0; i < src.photos.length; i++) {
        const ph = src.photos[i]!;
        copy.photos.push(new SavedPhotoEntry(ph.id, ph.species, ph.behavior, ph.score, ph.stars, ph.researchAwarded, ph.herdCount, ph.location));
    }
    return copy;
}

function round3(v: number): number {
    return Math.round(v * 1000.0) / 1000.0;
}

function escapeJsonStr(s: string): string {
    return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** Deterministic strict JSON encoder for `ranch_save_v1.json`. */
export function encodeRanchSaveJson(data: RanchSaveData): string {
    const parts: string[] = [];
    parts.push('{');
    parts.push(`"version":${data.version},`);
    parts.push(`"nextNetId":${data.nextNetId},`);
    parts.push(`"holdingPadTier":${data.holdingPadTier},`);
    parts.push(`"credits":${Math.round(data.credits)},`);

    const wings: string[] = [];
    for (let i: number = 0; i < data.unlockedWings.length; i++) {
        wings.push(String(data.unlockedWings[i]!));
    }
    parts.push(`"unlockedWings":[${wings.join(',')}],`);

    const postParts: string[] = [];
    for (let i: number = 0; i < data.posts.length; i++) {
        const p = data.posts[i]!;
        postParts.push(`{"netId":${p.netId},"ownerPeerId":${p.ownerPeerId},"x":${round3(p.x)},"z":${round3(p.z)},"tier":${p.tier}}`);
    }
    parts.push(`"posts":[${postParts.join(',')}],`);

    const segParts: string[] = [];
    for (let i: number = 0; i < data.segments.length; i++) {
        const s = data.segments[i]!;
        segParts.push(`{"netId":${s.netId},"ownerPeerId":${s.ownerPeerId},"postA":${s.postA},"postB":${s.postB},"tier":${s.tier},"isGate":${s.isGate ? 'true' : 'false'}}`);
    }
    parts.push(`"segments":[${segParts.join(',')}],`);

    const propParts: string[] = [];
    for (let i: number = 0; i < data.props.length; i++) {
        const pr = data.props[i]!;
        propParts.push(
            `{"netId":${pr.netId},"ownerPeerId":${pr.ownerPeerId},"itemId":"${escapeJsonStr(pr.itemId)}",` +
            `"x":${round3(pr.x)},"y":${round3(pr.y)},"z":${round3(pr.z)},"yaw":${round3(pr.yaw)},"indoor":${pr.indoor ? 'true' : 'false'}}`,
        );
    }
    parts.push(`"props":[${propParts.join(',')}],`);

    const dinoParts: string[] = [];
    for (let i: number = 0; i < data.dinos.length; i++) {
        const d = data.dinos[i]!;
        dinoParts.push(
            `{"netId":${d.netId},"ownerPeerId":${d.ownerPeerId},"species":"${escapeJsonStr(d.species)}",` +
            `"nickname":"${escapeJsonStr(d.nickname)}","enclosureId":${d.enclosureId},` +
            `"x":${round3(d.x)},"z":${round3(d.z)},"yaw":${round3(d.yaw)},"happiness":${Math.round(d.happiness)}}`,
        );
    }
    parts.push(`"dinos":[${dinoParts.join(',')}],`);
    parts.push(
        `"rig":{"paintIndex":${data.rig.paintIndex},"engineTier":${data.rig.engineTier},` +
        `"suspensionTier":${data.rig.suspensionTier},"containmentTier":${data.rig.containmentTier}},`,
    );
    parts.push(`"pendingCargoSpecies":"${escapeJsonStr(data.pendingCargoSpecies)}",`);
    parts.push(`"pendingExpeditionBonus":${Math.round(data.pendingExpeditionBonus)},`);
    parts.push(`"researchPoints":${Math.round(data.researchPoints)},`);
    parts.push(`"cameraZoomTier":${data.cameraZoomTier},`);
    const photoParts: string[] = [];
    for (let i: number = 0; i < data.photos.length; i++) {
        const ph = data.photos[i]!;
        photoParts.push(
            `{"id":${ph.id},"species":"${escapeJsonStr(ph.species)}","behavior":"${escapeJsonStr(ph.behavior)}",` +
            `"score":${Math.round(ph.score)},"stars":${ph.stars},"researchAwarded":${Math.round(ph.researchAwarded)},` +
            `"herdCount":${ph.herdCount},"location":"${escapeJsonStr(ph.location)}"}`,
        );
    }
    parts.push(`"photos":[${photoParts.join(',')}],`);
    const pinParts: string[] = [];
    for (let i: number = 0; i < 4; i++) {
        pinParts.push(String(data.pinnedFramePhotos[i] ?? -1));
    }
    parts.push(`"pinnedFramePhotos":[${pinParts.join(',')}]`);
    parts.push('}');
    return parts.join('');
}

/** Strict JSON decoder using Gate Engine's `@engine/serialization/values` helpers. */
export function decodeRanchSaveJson(rawText: string): RanchSaveData | null {
    try {
        const root: unknown = JSON.parse(rawText);
        const version: number = readNumber(readField(root, 'version'));
        if (version !== 1) return null;

        const data = new RanchSaveData();
        data.version = version;
        data.nextNetId = readNumber(readField(root, 'nextNetId'));
        data.holdingPadTier = readNumber(readField(root, 'holdingPadTier'));
        data.credits = readNumber(readField(root, 'credits'));

        const rawWings = readArray(readField(root, 'unlockedWings'));
        data.unlockedWings = [];
        for (let i: number = 0; i < rawWings.length; i++) {
            data.unlockedWings.push(readNumber(rawWings[i]));
        }

        const rawPosts = readArray(readField(root, 'posts'));
        for (let i: number = 0; i < rawPosts.length; i++) {
            const p = rawPosts[i];
            data.posts.push(new SavedFencePost(
                readNumber(readField(p, 'netId')),
                readNumber(readField(p, 'ownerPeerId')),
                readNumber(readField(p, 'x')),
                readNumber(readField(p, 'z')),
                readNumber(readField(p, 'tier')),
            ));
        }

        const rawSegs = readArray(readField(root, 'segments'));
        for (let i: number = 0; i < rawSegs.length; i++) {
            const s = rawSegs[i];
            data.segments.push(new SavedFenceSegment(
                readNumber(readField(s, 'netId')),
                readNumber(readField(s, 'ownerPeerId')),
                readNumber(readField(s, 'postA')),
                readNumber(readField(s, 'postB')),
                readNumber(readField(s, 'tier')),
                readBoolean(readField(s, 'isGate')),
            ));
        }

        const rawProps = readArray(readField(root, 'props'));
        for (let i: number = 0; i < rawProps.length; i++) {
            const pr = rawProps[i];
            data.props.push(new SavedRanchProp(
                readNumber(readField(pr, 'netId')),
                readNumber(readField(pr, 'ownerPeerId')),
                readString(readField(pr, 'itemId')),
                readNumber(readField(pr, 'x')),
                readNumber(readField(pr, 'y')),
                readNumber(readField(pr, 'z')),
                readNumber(readField(pr, 'yaw')),
                readBoolean(readField(pr, 'indoor')),
            ));
        }

        // Phase 3D optional fields (backward-compatible with Phase 3C ranch_save_v1.json files!)
        const rawDinosField = readField(root, 'dinos');
        if (rawDinosField !== undefined && rawDinosField !== null) {
            const rawDinos = readArray(rawDinosField);
            for (let i: number = 0; i < rawDinos.length; i++) {
                const d = rawDinos[i];
                data.dinos.push(new SavedRanchDino(
                    readNumber(readField(d, 'netId')),
                    readNumber(readField(d, 'ownerPeerId')),
                    readString(readField(d, 'species')),
                    readString(readField(d, 'nickname')),
                    readNumber(readField(d, 'enclosureId')),
                    readNumber(readField(d, 'x')),
                    readNumber(readField(d, 'z')),
                    readNumber(readField(d, 'yaw')),
                    readNumber(readField(d, 'happiness')),
                ));
            }
        } else {
            // Seamlessly seed cozy starter Gallimimus pair into migrated Phase 3C saves!
            data.dinos.push(new SavedRanchDino(151, 0, 'gallimimus', 'Pip', 1, -55.0, -275.0, 0.6, 86));
            data.dinos.push(new SavedRanchDino(152, 0, 'gallimimus', 'Clover', 1, -50.0, -270.0, 2.4, 88));
        }

        const rawRig = readField(root, 'rig');
        if (rawRig !== undefined && rawRig !== null) {
            data.rig.paintIndex = readNumber(readField(rawRig, 'paintIndex'));
            data.rig.engineTier = Math.max(1, Math.min(3, readNumber(readField(rawRig, 'engineTier'))));
            data.rig.suspensionTier = Math.max(1, Math.min(3, readNumber(readField(rawRig, 'suspensionTier'))));
            data.rig.containmentTier = Math.max(1, Math.min(3, readNumber(readField(rawRig, 'containmentTier'))));
        }

        const rawCargo = readField(root, 'pendingCargoSpecies');
        if (typeof rawCargo === 'string') {
            data.pendingCargoSpecies = rawCargo;
        }
        const rawBonus = readField(root, 'pendingExpeditionBonus');
        if (typeof rawBonus === 'number' && Number.isFinite(rawBonus)) {
            data.pendingExpeditionBonus = rawBonus;
        }

        // Phase 3E optional Photo Bestiary & Research fields (backward-compatible!)
        const rawRp = readField(root, 'researchPoints');
        if (typeof rawRp === 'number' && Number.isFinite(rawRp)) {
            data.researchPoints = rawRp;
        }
        const rawZoom = readField(root, 'cameraZoomTier');
        if (typeof rawZoom === 'number' && Number.isFinite(rawZoom)) {
            data.cameraZoomTier = Math.max(1, Math.min(3, Math.round(rawZoom)));
        }
        const rawPhotosField = readField(root, 'photos');
        if (rawPhotosField !== undefined && rawPhotosField !== null) {
            const rawPhotos = readArray(rawPhotosField);
            for (let i: number = 0; i < rawPhotos.length; i++) {
                const ph = rawPhotos[i];
                data.photos.push(new SavedPhotoEntry(
                    readNumber(readField(ph, 'id')),
                    readString(readField(ph, 'species')),
                    readString(readField(ph, 'behavior')),
                    readNumber(readField(ph, 'score')),
                    readNumber(readField(ph, 'stars')),
                    readNumber(readField(ph, 'researchAwarded')),
                    readNumber(readField(ph, 'herdCount')),
                    readString(readField(ph, 'location')),
                ));
            }
        }
        const rawPinsField = readField(root, 'pinnedFramePhotos');
        if (rawPinsField !== undefined && rawPinsField !== null) {
            const rawPins = readArray(rawPinsField);
            data.pinnedFramePhotos = [-1, -1, -1, -1];
            for (let i: number = 0; i < Math.min(4, rawPins.length); i++) {
                data.pinnedFramePhotos[i] = readNumber(rawPins[i]);
            }
        }

        return data;
    } catch {
        return null;
    }
}

export async function loadRanchSaveFromStorage(
    storage: StorageService | null,
    terrain: RanchTerrainPhysics | null,
): Promise<RanchSaveData> {
    if (storage !== null) {
        try {
            const raw: string | null = await storage.readText(RANCH_SAVE_KEY);
            if (raw !== null && raw.length > 2) {
                const decoded = decodeRanchSaveJson(raw);
                if (decoded !== null) return decoded;
            }
        } catch {
            // Fall through to clean default Homestead save
        }
    }
    return createDefaultRanchSave(terrain);
}

export async function saveRanchToStorage(
    storage: StorageService | null,
    data: RanchSaveData,
): Promise<boolean> {
    if (storage === null) return false;
    try {
        await storage.writeText(RANCH_SAVE_KEY, encodeRanchSaveJson(data));
        return true;
    } catch {
        return false;
    }
}
