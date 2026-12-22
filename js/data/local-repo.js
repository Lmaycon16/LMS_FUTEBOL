// Repositório local: guarda tudo no localStorage deste navegador.
import { DEFAULT_SETTINGS, createLive } from "../domain/rules.js";
import { LEGACY_KEY, migrateV2 } from "./migrate.js";

const KEY = "futpro.v3";

const empty = () => ({
    version: 3,
    settings: { ...DEFAULT_SETTINGS },
    players: [],
    matches: [],
    charges: [],
    payments: [],
    live: createLive(DEFAULT_SETTINGS)
});

export function createLocalRepo(storage = globalThis.localStorage) {
    let db = null;

    function read() {
        try {
            const raw = storage.getItem(KEY);
            if (raw) return { ...empty(), ...JSON.parse(raw) };
            const legacy = storage.getItem(LEGACY_KEY);
            if (legacy) {
                const migrated = { ...empty(), ...migrateV2(JSON.parse(legacy)) };
                storage.setItem(KEY, JSON.stringify(migrated));
                return migrated;
            }
        } catch (error) {
            console.error("Falha ao ler dados locais", error);
        }
        return empty();
    }

    function write() {
        try {
            storage.setItem(KEY, JSON.stringify(db));
        } catch (error) {
            throw new Error("Não foi possível salvar no navegador (armazenamento cheio ou bloqueado).");
        }
    }

    const upsert = (list, item) => {
        const i = list.findIndex(x => x.id === item.id);
        if (i === -1) list.push(item);
        else list[i] = item;
    };

    return {
        mode: "local",
        user: null,

        async load() {
            db = read();
            return structuredClone(db);
        },
        async saveSettings(settings) {
            db.settings = { ...settings };
            write();
        },
        async savePlayer(player) {
            upsert(db.players, { ...player });
            write();
        },
        async saveLive(live) {
            db.live = structuredClone(live);
            write();
        },
        async recordMatch({ match, charges, payments }) {
            db.matches.unshift(structuredClone(match));
            db.charges.push(...structuredClone(charges));
            db.payments.push(...structuredClone(payments));
            write();
        },
        async deleteMatch(id) {
            db.matches = db.matches.filter(m => m.id !== id);
            db.charges = db.charges.filter(c => c.matchId !== id);
            db.payments = db.payments.map(p => (p.matchId === id ? { ...p, matchId: null } : p));
            write();
        },
        async addPayment(payment) {
            db.payments.push({ ...payment });
            write();
        },
        async deletePayment(id) {
            db.payments = db.payments.filter(p => p.id !== id);
            write();
        },
        async addCharge(charge) {
            db.charges.push({ ...charge });
            write();
        },
        async deleteCharge(id) {
            db.charges = db.charges.filter(c => c.id !== id);
            write();
        },
        async importAll(data) {
            db = { ...empty(), ...structuredClone(data), version: 3 };
            write();
        },
        async signOut() {}
    };
}
