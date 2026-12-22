// Repositório na nuvem (Supabase). Converte snake_case do banco <-> camelCase do app.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../config.js";
import { DEFAULT_SETTINGS } from "../domain/rules.js";

const SUPABASE_CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";

let clientPromise = null;

export function getSupabase() {
    if (!clientPromise) {
        clientPromise = import(SUPABASE_CDN).then(({ createClient }) =>
            createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
                auth: { persistSession: true, autoRefreshToken: true }
            })
        );
    }
    return clientPromise;
}

const ERROR_MESSAGES = {
    "23505": "Já existe um registro com esse nome.",
    "23503": "Registro em uso por outros dados; não pode ser removido.",
    "42501": "Sem permissão para esta operação.",
    PGRST301: "Sessão expirada. Entre novamente."
};

function check({ data, error }) {
    if (error) {
        const friendly = ERROR_MESSAGES[error.code];
        const err = new Error(friendly || error.message || "Erro ao comunicar com o servidor.");
        err.cause = error;
        throw err;
    }
    return data;
}

// ---------- mapeamentos ----------
const toPlayer = r => ({ id: r.id, name: r.name, phone: r.phone || "", active: r.active, createdAt: r.created_at });
const fromPlayer = p => ({ id: p.id, name: p.name, phone: p.phone || null, active: p.active, created_at: p.createdAt });

const toMatch = r => ({
    id: r.id,
    playedAt: r.played_at,
    scoreA: r.score_a,
    scoreB: r.score_b,
    winner: r.winner,
    durationSeconds: r.duration_seconds,
    cost: Number(r.cost),
    teamAName: r.team_a_name,
    teamBName: r.team_b_name,
    participants: (r.match_players || []).map(mp => ({ playerId: mp.player_id, team: mp.team, name: mp.player_name }))
});
const fromMatch = m => ({
    id: m.id,
    played_at: m.playedAt,
    score_a: m.scoreA,
    score_b: m.scoreB,
    winner: m.winner,
    duration_seconds: m.durationSeconds,
    cost: m.cost,
    team_a_name: m.teamAName,
    team_b_name: m.teamBName
});
const fromParticipant = (matchId, p) => ({ match_id: matchId, player_id: p.playerId, team: p.team, player_name: p.name });

const toCharge = r => ({ id: r.id, matchId: r.match_id, playerId: r.player_id, amount: Number(r.amount), description: r.description, createdAt: r.created_at });
const fromCharge = c => ({ id: c.id, match_id: c.matchId, player_id: c.playerId, amount: c.amount, description: c.description, created_at: c.createdAt });

const toPayment = r => ({ id: r.id, playerId: r.player_id, matchId: r.match_id, amount: Number(r.amount), method: r.method, note: r.note || "", paidAt: r.paid_at });
const fromPayment = p => ({ id: p.id, player_id: p.playerId, match_id: p.matchId, amount: p.amount, method: p.method, note: p.note || null, paid_at: p.paidAt });

const toSettings = r => (r ? {
    matchDuration: r.match_duration,
    matchCost: Number(r.match_cost),
    teamSize: r.team_size,
    teamAName: r.team_a_name,
    teamBName: r.team_b_name
} : { ...DEFAULT_SETTINGS });
const fromSettings = (s, ownerId) => ({
    owner_id: ownerId,
    match_duration: s.matchDuration,
    match_cost: s.matchCost,
    team_size: s.teamSize,
    team_a_name: s.teamAName,
    team_b_name: s.teamBName,
    updated_at: new Date().toISOString()
});

export function createSupabaseRepo(client, user) {
    const uid = user.id;

    return {
        mode: "cloud",
        user: { id: user.id, email: user.email },

        async load() {
            const [settings, players, matches, charges, payments, live] = await Promise.all([
                client.from("settings").select("*").maybeSingle(),
                client.from("players").select("*").order("name"),
                client.from("matches").select("*, match_players(*)").order("played_at", { ascending: false }).limit(300),
                client.from("charges").select("*"),
                client.from("payments").select("*"),
                client.from("live_state").select("state").maybeSingle()
            ]).then(results => results.map(check));

            return {
                settings: toSettings(settings),
                players: players.map(toPlayer),
                matches: matches.map(toMatch),
                charges: charges.map(toCharge),
                payments: payments.map(toPayment),
                live: live?.state ?? null
            };
        },

        async saveSettings(settings) {
            check(await client.from("settings").upsert(fromSettings(settings, uid), { onConflict: "owner_id" }));
        },

        async savePlayer(player) {
            check(await client.from("players").upsert(fromPlayer(player), { onConflict: "id" }));
        },

        async saveLive(live) {
            check(await client.from("live_state").upsert(
                { owner_id: uid, state: live, updated_at: new Date().toISOString() },
                { onConflict: "owner_id" }
            ));
        },

        async recordMatch({ match, charges, payments }) {
            const payload = {
                match: fromMatch(match),
                participants: match.participants.map(p => ({ player_id: p.playerId, team: p.team, player_name: p.name })),
                charges: charges.map(fromCharge),
                payments: payments.map(fromPayment)
            };
            check(await client.rpc("record_match", { payload }));
        },

        async deleteMatch(id) {
            check(await client.from("matches").delete().eq("id", id));
        },

        async addPayment(payment) {
            check(await client.from("payments").insert(fromPayment(payment)));
        },

        async deletePayment(id) {
            check(await client.from("payments").delete().eq("id", id));
        },

        async addCharge(charge) {
            check(await client.from("charges").insert(fromCharge(charge)));
        },

        async deleteCharge(id) {
            check(await client.from("charges").delete().eq("id", id));
        },

        /** Importa um backup (ex.: dados do modo local). Faz upsert, não apaga o que já existe. */
        async importAll(data) {
            if (data.settings) await this.saveSettings(data.settings);
            if (data.players?.length) check(await client.from("players").upsert(data.players.map(fromPlayer), { onConflict: "id" }));
            if (data.matches?.length) {
                check(await client.from("matches").upsert(data.matches.map(fromMatch), { onConflict: "id" }));
                const participants = data.matches.flatMap(m => (m.participants || []).map(p => fromParticipant(m.id, p)));
                if (participants.length) check(await client.from("match_players").upsert(participants, { onConflict: "match_id,player_id" }));
            }
            if (data.charges?.length) check(await client.from("charges").upsert(data.charges.map(fromCharge), { onConflict: "id" }));
            if (data.payments?.length) check(await client.from("payments").upsert(data.payments.map(fromPayment), { onConflict: "id" }));
            if (data.live) await this.saveLive(data.live);
        },

        async signOut() {
            await client.auth.signOut();
        }
    };
}
