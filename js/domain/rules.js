// Regras de negócio puras (sem DOM, sem banco). Todas retornam novos objetos.

export const DEFAULT_SETTINGS = Object.freeze({
    matchDuration: 600,
    matchCost: 0,
    teamSize: 6,
    teamAName: "Verde",
    teamBName: "Amarelo"
});

export const LIMITS = Object.freeze({
    minDuration: 60,
    maxDuration: 7200,
    minTeamSize: 2,
    maxTeamSize: 11,
    maxNameLength: 40
});

const clone = value => JSON.parse(JSON.stringify(value));

export function normalizeSettings(raw = {}) {
    const s = { ...DEFAULT_SETTINGS, ...(raw || {}) };
    const int = (v, min, max, fallback) => {
        const n = Math.round(Number(v));
        return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };
    return {
        matchDuration: int(s.matchDuration, LIMITS.minDuration, LIMITS.maxDuration, DEFAULT_SETTINGS.matchDuration),
        matchCost: Math.max(0, roundMoney(Number(s.matchCost) || 0)),
        teamSize: int(s.teamSize, LIMITS.minTeamSize, LIMITS.maxTeamSize, DEFAULT_SETTINGS.teamSize),
        teamAName: cleanName(s.teamAName) || DEFAULT_SETTINGS.teamAName,
        teamBName: cleanName(s.teamBName) || DEFAULT_SETTINGS.teamBName
    };
}

export function cleanName(name) {
    return String(name ?? "").replace(/\s+/g, " ").trim().slice(0, LIMITS.maxNameLength);
}

export function nameKey(name) {
    return cleanName(name).toLocaleLowerCase("pt-BR");
}

export function roundMoney(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
}

// ---------- Estado da partida ao vivo ----------

export function createLive(settings = DEFAULT_SETTINGS) {
    return {
        teamA: [],
        teamB: [],
        queue: [],
        arrivals: {},
        scores: { A: 0, B: 0 },
        timeLeft: settings.matchDuration,
        endAt: null,
        stayingTeam: null
    };
}

export function normalizeLive(raw, settings = DEFAULT_SETTINGS, validIds = null) {
    const base = createLive(settings);
    if (!raw || typeof raw !== "object") return base;
    const seen = new Set();
    const ids = list => (Array.isArray(list) ? list : []).filter(id => {
        if (typeof id !== "string" || seen.has(id)) return false;
        if (validIds && !validIds.has(id)) return false;
        seen.add(id);
        return true;
    });
    const live = {
        ...base,
        teamA: ids(raw.teamA),
        teamB: ids(raw.teamB),
        queue: ids(raw.queue),
        arrivals: raw.arrivals && typeof raw.arrivals === "object" ? { ...raw.arrivals } : {},
        scores: {
            A: Math.max(0, Math.floor(Number(raw.scores?.A) || 0)),
            B: Math.max(0, Math.floor(Number(raw.scores?.B) || 0))
        },
        timeLeft: Number.isFinite(raw.timeLeft)
            ? Math.max(0, Math.min(Math.floor(raw.timeLeft), settings.matchDuration))
            : settings.matchDuration,
        endAt: Number.isFinite(raw.endAt) ? raw.endAt : null,
        stayingTeam: ["A", "B"].includes(raw.stayingTeam) ? raw.stayingTeam : null
    };
    return applyTeamSize(live, settings.teamSize);
}

export function isInLive(live, playerId) {
    return live.teamA.includes(playerId) || live.teamB.includes(playerId) || live.queue.includes(playerId);
}

export function locate(live, playerId) {
    if (live.teamA.includes(playerId)) return "A";
    if (live.teamB.includes(playerId)) return "B";
    if (live.queue.includes(playerId)) return "queue";
    return null;
}

export function fillTeams(live, teamSize) {
    const next = clone(live);
    while (next.teamA.length < teamSize && next.queue.length) next.teamA.push(next.queue.shift());
    while (next.teamB.length < teamSize && next.queue.length) next.teamB.push(next.queue.shift());
    return next;
}

// Ajusta os times quando o tamanho muda: o excedente volta para o início da fila.
export function applyTeamSize(live, teamSize) {
    const next = clone(live);
    const extraA = next.teamA.splice(teamSize);
    const extraB = next.teamB.splice(teamSize);
    next.queue.unshift(...extraA, ...extraB);
    return fillTeams(next, teamSize);
}

export function enqueue(live, playerId, teamSize, at = new Date().toISOString()) {
    if (isInLive(live, playerId)) {
        return { ok: false, live, reason: "Este jogador já está em campo ou na fila." };
    }
    const next = clone(live);
    next.queue.push(playerId);
    next.arrivals[playerId] = at;
    return { ok: true, live: fillTeams(next, teamSize) };
}

// Tira do time e manda para o fim da fila.
export function benchPlayer(live, playerId, teamSize, at = new Date().toISOString()) {
    const next = clone(live);
    const team = next.teamA.includes(playerId) ? "teamA" : next.teamB.includes(playerId) ? "teamB" : null;
    if (!team) return live;
    next[team] = next[team].filter(id => id !== playerId);
    next.queue.push(playerId);
    next.arrivals[playerId] = at;
    return fillTeams(next, teamSize);
}

// Remove completamente (foi embora).
export function dropPlayer(live, playerId, teamSize) {
    const next = clone(live);
    next.teamA = next.teamA.filter(id => id !== playerId);
    next.teamB = next.teamB.filter(id => id !== playerId);
    next.queue = next.queue.filter(id => id !== playerId);
    delete next.arrivals[playerId];
    return fillTeams(next, teamSize);
}

export function moveInQueue(live, playerId, delta) {
    const next = clone(live);
    const index = next.queue.indexOf(playerId);
    const target = index + delta;
    if (index === -1 || target < 0 || target >= next.queue.length) return live;
    [next.queue[index], next.queue[target]] = [next.queue[target], next.queue[index]];
    return next;
}

export function changeScore(live, team, delta) {
    const next = clone(live);
    next.scores[team] = Math.max(0, next.scores[team] + delta);
    return next;
}

/**
 * Encerra a partida aplicando a regra de rodízio:
 * - vencedor fica, perdedor vai para o fim da fila;
 * - empate: se há dois times completos esperando, ambos saem;
 *   senão fica quem já estava em campo na partida anterior;
 *   sem esse critério, ambos saem.
 */
export function finishMatch(live, settings) {
    const { teamSize, matchDuration } = settings;
    const { A, B } = live.scores;
    const next = clone(live);
    const sendOff = key => {
        next.queue.push(...next[key]);
        next[key] = [];
    };

    let winner = null;
    let outcome;
    if (A > B) {
        winner = "A";
        outcome = "win";
        sendOff("teamB");
        next.stayingTeam = "A";
    } else if (B > A) {
        winner = "B";
        outcome = "win";
        sendOff("teamA");
        next.stayingTeam = "B";
    } else if (live.queue.length >= teamSize * 2) {
        outcome = "draw-full-queue";
        sendOff("teamA");
        sendOff("teamB");
        next.stayingTeam = null;
    } else if (live.stayingTeam === "A") {
        outcome = "draw-stay";
        sendOff("teamB");
    } else if (live.stayingTeam === "B") {
        outcome = "draw-stay";
        sendOff("teamA");
    } else {
        outcome = "draw-both-out";
        sendOff("teamA");
        sendOff("teamB");
        next.stayingTeam = null;
    }

    next.scores = { A: 0, B: 0 };
    next.timeLeft = matchDuration;
    next.endAt = null;
    return { live: fillTeams(next, teamSize), winner, outcome, stayed: next.stayingTeam };
}

export function describeResult({ outcome, winner, stayed }, scores, names) {
    const label = key => (key === "A" ? names.A : names.B);
    switch (outcome) {
        case "win": {
            const loser = winner === "A" ? "B" : "A";
            return `${label(winner)} venceu por ${scores[winner]} a ${scores[loser]}.`;
        }
        case "draw-full-queue":
            return `Empate por ${scores.A} a ${scores.B}. Havia dois times completos esperando, então ambos deixaram o campo.`;
        case "draw-stay":
            return `Empate por ${scores.A} a ${scores.B}. ${label(stayed)} ficou por já estar em campo na partida anterior.`;
        default:
            return `Empate por ${scores.A} a ${scores.B}. Ambos deixaram o campo.`;
    }
}

// ---------- Financeiro ----------

/** Divide um valor em n partes com centavos exatos (a sobra vai para os primeiros). */
export function splitCost(cost, n) {
    if (!n || n < 1) return [];
    const cents = Math.max(0, Math.round((Number(cost) || 0) * 100));
    const base = Math.floor(cents / n);
    const remainder = cents - base * n;
    return Array.from({ length: n }, (_, i) => (base + (i < remainder ? 1 : 0)) / 100);
}

/** Saldo por jogador: cobrado - pago. Positivo = deve; negativo = crédito. */
export function computeBalances(charges, payments) {
    const map = new Map();
    const entry = id => {
        if (!map.has(id)) map.set(id, { charged: 0, paid: 0, balance: 0 });
        return map.get(id);
    };
    for (const c of charges) entry(c.playerId).charged += Math.round(Number(c.amount) * 100);
    for (const p of payments) entry(p.playerId).paid += Math.round(Number(p.amount) * 100);
    for (const value of map.values()) {
        value.balance = (value.charged - value.paid) / 100;
        value.charged /= 100;
        value.paid /= 100;
    }
    return map;
}

// ---------- Estatísticas ----------

export function computeStats(matches) {
    const players = new Map();
    const totals = { matches: matches.length, winsA: 0, winsB: 0, draws: 0, goals: 0 };
    for (const m of matches) {
        totals.goals += (m.scoreA || 0) + (m.scoreB || 0);
        if (m.winner === "A") totals.winsA++;
        else if (m.winner === "B") totals.winsB++;
        else totals.draws++;
        for (const p of m.participants || []) {
            if (!players.has(p.playerId)) players.set(p.playerId, { playerId: p.playerId, name: p.name, games: 0, wins: 0, draws: 0, losses: 0 });
            const s = players.get(p.playerId);
            s.games++;
            if (!m.winner) s.draws++;
            else if (m.winner === p.team) s.wins++;
            else s.losses++;
        }
    }
    const ranking = [...players.values()]
        .map(s => ({ ...s, points: s.wins * 3 + s.draws }))
        .sort((a, b) => b.points - a.points || b.wins - a.wins || b.games - a.games || a.name.localeCompare(b.name, "pt-BR"));
    return { totals, ranking };
}
