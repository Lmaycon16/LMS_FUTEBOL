// Estado central do app. As telas leem `store.state` e chamam as ações;
// as ações aplicam as regras (domain/rules.js) e persistem pelo repositório.
import * as rules from "./domain/rules.js";
import { uuid } from "./utils/id.js";

export function createStore(repo, { onError = console.error } = {}) {
    let state = {
        mode: repo.mode,
        user: repo.user,
        settings: { ...rules.DEFAULT_SETTINGS },
        players: [],
        matches: [],
        charges: [],
        payments: [],
        live: rules.createLive(rules.DEFAULT_SETTINGS)
    };
    const listeners = new Set();
    let derivedCache = null;

    const emit = () => {
        derivedCache = null;
        listeners.forEach(fn => fn(state));
    };
    const set = patch => {
        state = { ...state, ...patch };
        emit();
    };

    // Persistência do estado ao vivo com debounce (placar/fila mudam com frequência).
    let liveTimer = null;
    const persistLive = () => {
        clearTimeout(liveTimer);
        liveTimer = setTimeout(() => repo.saveLive(state.live).catch(onError), 400);
    };
    const flushLive = () => {
        if (!liveTimer) return Promise.resolve();
        clearTimeout(liveTimer);
        liveTimer = null;
        return repo.saveLive(state.live).catch(onError);
    };
    const setLive = live => {
        set({ live });
        persistLive();
    };

    const playerById = id => derived().playersById.get(id);

    function derived() {
        if (!derivedCache) {
            derivedCache = {
                playersById: new Map(state.players.map(p => [p.id, p])),
                balances: rules.computeBalances(state.charges, state.payments)
            };
        }
        return derivedCache;
    }

    async function ensurePlayer(name) {
        const key = rules.nameKey(name);
        if (!key) throw new Error("Digite o nome do jogador.");
        const existing = state.players.find(p => rules.nameKey(p.name) === key);
        if (existing) {
            if (!existing.active) await savePlayer({ ...existing, active: true });
            return existing.id;
        }
        const player = { id: uuid(), name: rules.cleanName(name), phone: "", active: true, createdAt: new Date().toISOString() };
        await repo.savePlayer(player);
        set({ players: [...state.players, player].sort(byName) });
        return player.id;
    }

    async function savePlayer(input) {
        const name = rules.cleanName(input.name);
        if (!name) throw new Error("Informe o nome do jogador.");
        const clash = state.players.find(p => p.id !== input.id && rules.nameKey(p.name) === rules.nameKey(name));
        if (clash) throw new Error(`Já existe um jogador chamado "${clash.name}".`);
        const current = input.id ? playerById(input.id) : null;
        const player = {
            id: input.id || uuid(),
            name,
            phone: String(input.phone ?? current?.phone ?? "").trim().slice(0, 20),
            active: input.active ?? current?.active ?? true,
            createdAt: current?.createdAt || new Date().toISOString()
        };
        await repo.savePlayer(player);
        const players = current
            ? state.players.map(p => (p.id === player.id ? player : p))
            : [...state.players, player];
        set({ players: players.sort(byName) });
        if (!player.active && rules.isInLive(state.live, player.id)) {
            setLive(rules.dropPlayer(state.live, player.id, state.settings.teamSize));
        }
        return player;
    }

    const store = {
        get state() { return state; },
        get derived() { return derived(); },
        playerById,
        playerName: id => playerById(id)?.name ?? "Jogador removido",

        subscribe(fn) {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },

        async load() {
            const data = await repo.load();
            const settings = rules.normalizeSettings(data.settings);
            const validIds = new Set(data.players.filter(p => p.active).map(p => p.id));
            state = {
                ...state,
                ...data,
                settings,
                players: [...data.players].sort(byName),
                matches: [...data.matches].sort((a, b) => String(b.playedAt).localeCompare(String(a.playedAt))),
                live: rules.normalizeLive(data.live, settings, validIds)
            };
            emit();
        },

        flush: flushLive,

        // ---------- jogadores ----------
        savePlayer,
        async setPlayerActive(id, active) {
            const player = playerById(id);
            if (player) await savePlayer({ ...player, active });
        },

        // ---------- fila / times ----------
        async addToQueueByName(name) {
            const id = await ensurePlayer(name);
            return store.addToQueue(id);
        },
        addToQueue(id) {
            const result = rules.enqueue(state.live, id, state.settings.teamSize);
            if (!result.ok) throw new Error(result.reason);
            setLive(result.live);
        },
        benchPlayer(id) {
            setLive(rules.benchPlayer(state.live, id, state.settings.teamSize));
        },
        dropPlayer(id) {
            setLive(rules.dropPlayer(state.live, id, state.settings.teamSize));
        },
        moveInQueue(id, delta) {
            setLive(rules.moveInQueue(state.live, id, delta));
        },
        clearQueue() {
            setLive({ ...state.live, queue: [] });
        },
        resetDay() {
            setLive(rules.createLive(state.settings));
        },
        changeScore(team, delta) {
            setLive(rules.changeScore(state.live, team, delta));
        },

        // ---------- cronômetro ----------
        remainingSeconds() {
            const { endAt, timeLeft } = state.live;
            return endAt ? Math.max(0, Math.ceil((endAt - Date.now()) / 1000)) : timeLeft;
        },
        startTimer() {
            const timeLeft = state.live.timeLeft > 0 ? state.live.timeLeft : state.settings.matchDuration;
            setLive({ ...state.live, timeLeft, endAt: Date.now() + timeLeft * 1000 });
        },
        pauseTimer() {
            if (!state.live.endAt) return;
            setLive({ ...state.live, timeLeft: store.remainingSeconds(), endAt: null });
        },
        resetTimer() {
            setLive({ ...state.live, timeLeft: state.settings.matchDuration, endAt: null });
        },

        // ---------- encerrar partida ----------
        /**
         * rows: [{ playerId, charge: boolean, received: number }]
         * O custo é rateado entre quem tem `charge` marcado; `received` vira pagamento.
         */
        async finishMatch({ cost, rows, method = "pix" }) {
            const { live, settings } = state;
            const now = new Date().toISOString();
            const matchId = uuid();
            const remaining = store.remainingSeconds();
            const participants = [
                ...live.teamA.map(id => ({ playerId: id, team: "A", name: store.playerName(id) })),
                ...live.teamB.map(id => ({ playerId: id, team: "B", name: store.playerName(id) }))
            ];
            const scores = { ...live.scores };
            const result = rules.finishMatch(live, settings);
            const totalCost = Math.max(0, rules.roundMoney(cost));

            const charged = rows.filter(r => r.charge);
            const split = rules.splitCost(totalCost, charged.length);
            const charges = charged
                .map((r, i) => ({ id: uuid(), matchId, playerId: r.playerId, amount: split[i], description: "Partida", createdAt: now }))
                .filter(c => c.amount > 0);
            const payments = rows
                .filter(r => rules.roundMoney(r.received) > 0)
                .map(r => ({ id: uuid(), playerId: r.playerId, matchId, amount: rules.roundMoney(r.received), method, note: "", paidAt: now }));

            const match = {
                id: matchId,
                playedAt: now,
                scoreA: scores.A,
                scoreB: scores.B,
                winner: result.winner,
                durationSeconds: settings.matchDuration - remaining,
                cost: totalCost,
                teamAName: settings.teamAName,
                teamBName: settings.teamBName,
                participants
            };

            await repo.recordMatch({ match, charges, payments });
            state = {
                ...state,
                matches: [match, ...state.matches],
                charges: [...state.charges, ...charges],
                payments: [...state.payments, ...payments],
                live: result.live
            };
            emit();
            persistLive();
            return {
                match,
                text: rules.describeResult(result, scores, { A: settings.teamAName, B: settings.teamBName })
            };
        },

        async deleteMatch(id) {
            await repo.deleteMatch(id);
            set({
                matches: state.matches.filter(m => m.id !== id),
                charges: state.charges.filter(c => c.matchId !== id),
                payments: state.payments.map(p => (p.matchId === id ? { ...p, matchId: null } : p))
            });
        },

        // ---------- financeiro ----------
        async addPayment({ playerId, amount, method = "pix", note = "" }) {
            const value = rules.roundMoney(amount);
            if (!playerById(playerId)) throw new Error("Selecione o jogador.");
            if (value <= 0) throw new Error("Informe um valor maior que zero.");
            const payment = { id: uuid(), playerId, matchId: null, amount: value, method, note: String(note).trim().slice(0, 120), paidAt: new Date().toISOString() };
            await repo.addPayment(payment);
            set({ payments: [...state.payments, payment] });
        },
        async deletePayment(id) {
            await repo.deletePayment(id);
            set({ payments: state.payments.filter(p => p.id !== id) });
        },
        async addCharge({ playerIds, amount, description }) {
            const value = rules.roundMoney(amount);
            if (!playerIds?.length) throw new Error("Selecione ao menos um jogador.");
            if (value <= 0) throw new Error("Informe um valor maior que zero.");
            const now = new Date().toISOString();
            const text = String(description || "Cobrança avulsa").trim().slice(0, 80) || "Cobrança avulsa";
            const created = playerIds.map(playerId => ({ id: uuid(), matchId: null, playerId, amount: value, description: text, createdAt: now }));
            for (const charge of created) await repo.addCharge(charge);
            set({ charges: [...state.charges, ...created] });
        },
        async deleteCharge(id) {
            await repo.deleteCharge(id);
            set({ charges: state.charges.filter(c => c.id !== id) });
        },

        // ---------- ajustes ----------
        async saveSettings(input) {
            const settings = rules.normalizeSettings(input);
            await repo.saveSettings(settings);
            let live = rules.applyTeamSize(state.live, settings.teamSize);
            if (!live.endAt && settings.matchDuration !== state.settings.matchDuration) {
                live = { ...live, timeLeft: settings.matchDuration };
            }
            set({ settings });
            setLive(live);
        },

        exportData() {
            const { settings, players, matches, charges, payments, live } = state;
            return { app: "futpro-manager", version: 3, exportedAt: new Date().toISOString(), settings, players, matches, charges, payments, live };
        },
        async importData(data) {
            if (!data || data.app !== "futpro-manager" || !Array.isArray(data.players)) {
                throw new Error("Arquivo de backup inválido.");
            }
            await flushLive();
            await repo.importAll(data);
            await store.load();
        },

        async signOut() {
            await flushLive();
            await repo.signOut();
        }
    };

    return store;
}

const byName = (a, b) => a.name.localeCompare(b.name, "pt-BR");
