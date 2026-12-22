import { uuid } from "../utils/id.js";
import { cleanName, nameKey, normalizeSettings, roundMoney } from "../domain/rules.js";

export const LEGACY_KEY = "futProManager.v2";

/**
 * Converte os dados da versão antiga (arquivo único, chave futProManager.v2)
 * para o formato novo, com cadastro de jogadores e lançamentos financeiros.
 */
export function migrateV2(old, now = new Date().toISOString()) {
    const players = new Map();
    const playerFor = name => {
        const key = nameKey(name);
        if (!key) return null;
        if (!players.has(key)) {
            players.set(key, { id: uuid(), name: cleanName(name), phone: "", active: true, createdAt: now });
        }
        return players.get(key);
    };
    const ids = list => (Array.isArray(list) ? list : [])
        .map(p => (p && typeof p.name === "string" ? playerFor(p.name)?.id : null))
        .filter(Boolean);

    const settings = normalizeSettings({ matchDuration: old.duration, matchCost: old.matchCost });

    const live = {
        teamA: ids(old.teamA),
        teamB: ids(old.teamB),
        queue: ids(old.queue),
        arrivals: {},
        scores: { A: Number(old.scores?.A) || 0, B: Number(old.scores?.B) || 0 },
        timeLeft: Number.isFinite(old.timeLeft) ? old.timeLeft : settings.matchDuration,
        endAt: null,
        stayingTeam: ["A", "B"].includes(old.stayingTeam) ? old.stayingTeam : null
    };

    const charges = [];
    const payments = [];
    for (const record of Array.isArray(old.payments) ? old.payments : []) {
        const createdAt = record.date || now;
        for (const p of record.players || []) {
            const player = playerFor(p.name);
            if (!player) continue;
            const amount = roundMoney(p.amount);
            const paid = roundMoney(p.paidAmount ?? (p.paid ? p.amount : 0));
            if (amount > 0) {
                charges.push({ id: uuid(), matchId: null, playerId: player.id, amount, description: "Partida (versão anterior)", createdAt });
            }
            if (paid > 0) {
                payments.push({ id: uuid(), playerId: player.id, matchId: null, amount: paid, method: "outro", note: "Migrado da versão anterior", paidAt: createdAt });
            }
        }
    }

    const matches = (Array.isArray(old.history) ? old.history : []).map(h => {
        const [a, b] = String(h.text || "").split("×").map(v => parseInt(v, 10) || 0);
        const [d, m, y] = String(h.date || "").split("/").map(Number);
        const [hh, mm] = String(h.time || "").split(":").map(Number);
        const playedAt = y ? new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0).toISOString() : now;
        return {
            id: uuid(),
            playedAt,
            scoreA: a,
            scoreB: b,
            winner: a > b ? "A" : b > a ? "B" : null,
            durationSeconds: settings.matchDuration,
            cost: 0,
            teamAName: settings.teamAName,
            teamBName: settings.teamBName,
            participants: []
        };
    });

    return { settings, players: [...players.values()], matches, charges, payments, live };
}
