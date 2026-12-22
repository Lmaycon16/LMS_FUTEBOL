import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../js/store.js";
import { createLocalRepo } from "../js/data/local-repo.js";
import { migrateV2, LEGACY_KEY } from "../js/data/migrate.js";

function memoryStorage(initial = {}) {
    const data = new Map(Object.entries(initial));
    return {
        getItem: key => (data.has(key) ? data.get(key) : null),
        setItem: (key, value) => data.set(key, String(value)),
        removeItem: key => data.delete(key)
    };
}

async function newStore(storage = memoryStorage()) {
    const store = createStore(createLocalRepo(storage), { onError: e => { throw e; } });
    await store.load();
    return store;
}

test("fluxo completo: fila, partida, rateio e pagamento", async () => {
    const store = await newStore();
    await store.saveSettings({ ...store.state.settings, teamSize: 2, matchCost: 40 });
    for (const name of ["Ana", "Bia", "Caio", "Davi", "Edu"]) await store.addToQueueByName(name);

    const { live } = store.state;
    assert.equal(live.teamA.length, 2);
    assert.equal(live.teamB.length, 2);
    assert.equal(live.queue.length, 1);

    store.changeScore("A", 1);
    const ana = store.state.players.find(p => p.name === "Ana");
    const rows = [...live.teamA, ...live.teamB].map(id => ({ playerId: id, charge: true, received: id === ana.id ? 10 : 0 }));
    const { text } = await store.finishMatch({ cost: 40, rows });

    assert.match(text, /Verde venceu por 1 a 0/);
    assert.equal(store.state.matches.length, 1);
    assert.equal(store.state.charges.length, 4);
    assert.equal(store.derived.balances.get(ana.id).balance, 0);
    const caio = store.state.players.find(p => p.name === "Caio");
    assert.equal(store.derived.balances.get(caio.id).balance, 10);
    // Perdedores (Caio, Davi) foram para o fim da fila; Edu entrou no time B.
    assert.deepEqual(store.state.live.teamB.map(store.playerName), ["Edu", "Caio"]);

    await store.addPayment({ playerId: caio.id, amount: 4 });
    assert.equal(store.derived.balances.get(caio.id).balance, 6);
});

test("nomes duplicados são recusados sem diferenciar maiúsculas", async () => {
    const store = await newStore();
    await store.addToQueueByName("João");
    await assert.rejects(() => store.addToQueueByName("joão"), /já está/);
    await assert.rejects(() => store.savePlayer({ name: "JOÃO" }), /Já existe/);
});

test("desativar jogador tira ele do campo", async () => {
    const store = await newStore();
    await store.addToQueueByName("Ana");
    const ana = store.state.players[0];
    await store.setPlayerActive(ana.id, false);
    assert.equal(store.state.live.teamA.length, 0);
});

test("dados persistem e recarregam do armazenamento", async () => {
    const storage = memoryStorage();
    const store = await newStore(storage);
    await store.addToQueueByName("Ana");
    await store.flush();
    const again = await newStore(storage);
    assert.equal(again.state.players.length, 1);
    assert.deepEqual(again.state.live.teamA, [again.state.players[0].id]);
});

test("backup exporta e importa", async () => {
    const store = await newStore();
    await store.addToQueueByName("Ana");
    const backup = store.exportData();
    const other = await newStore();
    await other.importData(JSON.parse(JSON.stringify(backup)));
    assert.equal(other.state.players[0].name, "Ana");
    await assert.rejects(() => other.importData({ foo: 1 }), /inválido/);
});

test("migração da versão antiga preserva jogadores, fila e dívidas", async () => {
    const legacy = {
        teamA: [{ id: "1", name: "Ana" }],
        teamB: [{ id: "2", name: "Bia" }],
        queue: [{ id: "3", name: "Caio" }],
        scores: { A: 1, B: 0 },
        duration: 900,
        timeLeft: 500,
        history: [{ text: "2 × 1", detail: "Verde venceu", time: "20:15", date: "27/11/2026" }],
        matchCost: 30,
        payments: [{ date: "2026-11-27T23:00:00.000Z", cost: 20, players: [
            { id: "x", name: "Ana", amount: 10, paidAmount: 10, paid: true },
            { id: "y", name: "bia", amount: 10, paidAmount: 4 }
        ] }],
        stayingTeam: "A"
    };
    const migrated = migrateV2(legacy);
    assert.equal(migrated.players.length, 3);
    assert.equal(migrated.settings.matchDuration, 900);
    assert.equal(migrated.matches[0].scoreA, 2);

    const store = await newStore(memoryStorage({ [LEGACY_KEY]: JSON.stringify(legacy) }));
    const bia = store.state.players.find(p => p.name === "Bia");
    assert.equal(store.derived.balances.get(bia.id).balance, 6);
    // Times de 6: o Caio, que estava na fila, completa o time A.
    assert.deepEqual(store.state.live.teamA.map(store.playerName), ["Ana", "Caio"]);
    assert.equal(store.state.live.stayingTeam, "A");
});
