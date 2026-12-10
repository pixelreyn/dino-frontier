/**
 * Dino Frontier — Game-Action & Animation Telemetry Evaluator (`tools/analyze-session.mjs`)
 *
 * Evaluates a recorded Play session dumped by ActionRecorder (`F9` in Play Mode):
 *   - Animation Health: detects frame-0 hangs (`HANG_F0`), frozen clip times (`HANG_STALE`),
 *     clip-chatter bursts (>= 3 switches in 0.35s), and locomotion clip distribution.
 *   - Combat Analytics: attacks by combo step, dodges, mantles, hits taken by weight,
 *     stamina/composure troughs, and engagement pacing.
 *   - AI / Stuck-Dino Detection: flags any window where a chasing dino stalls (< 0.25 m/s).
 *
 * Usage:
 *   node dino-frontier/tools/analyze-session.mjs <session.json | console.log>
 *   node dino-frontier/tools/analyze-session.mjs --mcp [port=47291]
 */
import fs from 'node:fs';

function extractPayload(rawText) {
    const trimmed = rawText.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        return JSON.parse(trimmed);
    }
    const beginIdx = rawText.lastIndexOf('[ACTION_LOG_BEGIN]');
    const endIdx = rawText.lastIndexOf('[ACTION_LOG_END]');
    if (beginIdx >= 0 && endIdx > beginIdx) {
        const inner = rawText.slice(beginIdx + '[ACTION_LOG_BEGIN]'.length, endIdx).trim();
        return JSON.parse(inner);
    }
    throw new Error('Could not find a JSON object or [ACTION_LOG_BEGIN]...[ACTION_LOG_END] block.');
}

async function fetchFromMcp(port) {
    const url = `http://127.0.0.1:${port}/mcp`;
    let sessionId = null;
    async function call(method, params = {}) {
        const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
        if (sessionId) headers['mcp-session-id'] = sessionId;
        const res = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify({ jsonrpc: '2.0', id: Math.floor(Math.random() * 1e6), method, params }),
        });
        const sid = res.headers.get('mcp-session-id');
        if (sid) sessionId = sid;
        const txt = await res.text();
        if (txt.startsWith('event:') || txt.includes('\ndata:')) {
            const lines = txt.split('\n').filter((l) => l.startsWith('data:'));
            return JSON.parse(lines[lines.length - 1].slice(5).trim());
        }
        return JSON.parse(txt);
    }
    await call('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'analyze-session', version: '1.0' } });
    const res = await call('tools/call', { name: 'console_get', arguments: {} });
    const text = res.result?.content?.[0]?.text ?? '';
    let consoleText = text;
    try {
        const parsed = JSON.parse(text);
        if (typeof parsed.text === 'string') consoleText = parsed.text;
    } catch {}
    return extractPayload(consoleText);
}

export function analyzeSession(data) {
    const frames = data.frames || [];
    const events = data.events || [];
    const dur = data.duration || (frames.length > 0 ? frames[frames.length - 1].t : 0);

    // 1. Animation clip transitions, hang detection & chatter bursts
    const clipEvents = events.filter((e) => e.ev === 'CLIP');
    const hangEvents = events.filter((e) => e.ev === 'HANG_F0' || e.ev === 'HANG_STALE');
    const chatterBursts = [];
    for (let i = 0; i < clipEvents.length; i++) {
        let j = i;
        while (j + 1 < clipEvents.length && clipEvents[j + 1].t - clipEvents[i].t <= 0.35) j++;
        if (j - i + 1 >= 3) {
            chatterBursts.push({
                t: clipEvents[i].t,
                count: j - i + 1,
                chain: clipEvents.slice(i, j + 1).map((c) => `${c.to}@${c.at}`).join(' -> '),
            });
            i = j;
        }
    }

    const clipCounts = new Map();
    let onFootFrames = 0;
    let minEnergy = 100, minComp = 100;
    let stuckDinoTicks = 0;
    const stuckEvents = [];

    for (const f of frames) {
        if (!f.seat) {
            onFootFrames++;
            clipCounts.set(f.clip || '(none)', (clipCounts.get(f.clip || '(none)') || 0) + 1);
            if (f.eng < minEnergy) minEnergy = f.eng;
            if (f.comp < minComp) minComp = f.comp;
            // Detect chasing dino stalling far from player
            if ((f.nst === 'flank' || f.nst === 'charge') && f.ndist > 4.2 && f.nspd < 0.25) {
                stuckDinoTicks++;
                if (stuckDinoTicks === 15) {
                    stuckEvents.push({ t: f.t, species: f.nd, dist: f.ndist, state: f.nst });
                }
            } else {
                stuckDinoTicks = 0;
            }
        }
    }

    const atkEvents = events.filter((e) => e.ev === 'ATK');
    const atkByKind = {};
    for (const a of atkEvents) atkByKind[a.kind] = (atkByKind[a.kind] || 0) + 1;

    const hitEvents = events.filter((e) => e.ev === 'HIT_TAKEN');
    const hitByWeight = {};
    for (const h of hitEvents) hitByWeight[h.weight] = (hitByWeight[h.weight] || 0) + 1;

    const dodges = events.filter((e) => e.ev === 'DODGE').length;
    const mantles = events.filter((e) => e.ev === 'MANTLE').length;
    const brokens = events.filter((e) => e.ev === 'BROKEN').length;

    console.log('\n=== DINO FRONTIER ACTION & ANIMATION SESSION EVALUATION ===');
    console.log(`Duration: ${dur.toFixed(1)}s | Frames: ${frames.length} (on-foot: ${onFootFrames}) | Events: ${events.length}`);

    console.log('\n[1] ANIMATION & MOTION MATCHING HEALTH');
    const switchesPerSec = dur > 0.5 ? (clipEvents.length / dur).toFixed(2) : '0.00';
    console.log(`  Clip switches: ${clipEvents.length} (${switchesPerSec}/s)`);
    console.log(`  Frame-0 / Stale hangs: ${hangEvents.length}${hangEvents.length === 0 ? ' (CLEAN!)' : ' (NEEDS ATTENTION!)'}`);
    for (const h of hangEvents.slice(0, 8)) {
        console.log(`    ! t=${h.t}s ${h.ev} clip=${h.clip} mode=${h.mode} at=${h.at}s ticks=${h.ticks}`);
    }
    console.log(`  Chatter bursts (>=3 switches in 0.35s): ${chatterBursts.length}${chatterBursts.length === 0 ? ' (CLEAN!)' : ''}`);
    for (const b of chatterBursts.slice(0, 6)) {
        console.log(`    ! t=${b.t}s (${b.count}x): ${b.chain}`);
    }
    const sortedClips = [...clipCounts.entries()].sort((a, b) => b[1] - a[1]);
    if (sortedClips.length > 0) {
        console.log('  Top clips:');
        for (const [c, cnt] of sortedClips.slice(0, 10)) {
            const pct = onFootFrames > 0 ? ((cnt / onFootFrames) * 100).toFixed(1) : '0.0';
            console.log(`    - ${c.padEnd(22)} ${String(cnt).padStart(4)} frames (${pct}%)`);
        }
    }

    console.log('\n[2] COMBAT & RESOURCES');
    console.log(`  Attacks: ${atkEvents.length} (${JSON.stringify(atkByKind)}) | Dodges: ${dodges} | Mantles: ${mantles}`);
    console.log(`  Hits Taken: ${hitEvents.length} (${JSON.stringify(hitByWeight)}) | Composure Breaks: ${brokens}`);
    console.log(`  Min Stamina (Green): ${minEnergy.toFixed(1)} | Min Composure (Red): ${minComp.toFixed(1)}`);

    console.log('\n[3] DINOSAUR AI NAVIGATION');
    console.log(`  Stalled chasing-dino alerts: ${stuckEvents.length}${stuckEvents.length === 0 ? ' (CLEAN!)' : ''}`);
    for (const s of stuckEvents) {
        console.log(`    ! t=${s.t}s ${s.species} stalled (${s.state}) at dist=${s.dist}m`);
    }
    console.log('');
    return { hangEvents, chatterBursts, stuckEvents, clipEvents };
}

if (process.argv[1] && process.argv[1].endsWith('analyze-session.mjs')) {
    const arg = process.argv[2];
    if (!arg) {
        console.log('Usage:\n  node dino-frontier/tools/analyze-session.mjs <session.json | console.log>\n  node dino-frontier/tools/analyze-session.mjs --mcp [port=47291]');
        process.exit(0);
    }
    const payload = arg === '--mcp'
        ? await fetchFromMcp(Number(process.argv[3] || 47291))
        : extractPayload(fs.readFileSync(arg, 'utf8'));
    analyzeSession(payload);
}
