import { test } from "node:test";
import assert from "node:assert/strict";
import {
    createLive, enqueue, fillTeams, benchPlayer, dropPlayer, finishMatch, splitCost,
    computeBalances, applyTeamSize, normalizeSettings, normalizeLive, computeStats, moveInQueue
} from "../js/domain/rules.js";

const settings = { ...normalizeSettings(), teamSize: 2, matchDuration: 300 };

function liveWith({ A = [], B = [], queue = [], scores = { A: 0, B: 0 }, stayingTeam = null }) {
    return { ...createLive(settings), teamA: A, teamB: B, queue, scores, stayingTeam };
}

test("enqueue preenche time A, depois B, depois fila", () => {
    let live = createLive(settings);
    for (const id of ["a", "b", "c", "d", "e"]) live = enqueue(live, id, 2, "t").live;
    assert.deepEqual(live.teamA, ["a", "b"]);
    assert.deepEqual(live.teamB, ["c", "d"]);
    assert.deepEqual(live.queue, ["e"]);
});

test("enqueue recusa jogador duplicado", () => {
    const live = liveWith({ A: ["a"] });
    const result = enqueue(live, "a", 2);
    assert.equal(result.ok, false);
});

test("vencedor fica e perdedor vai para o fim da fila", () => {
    const live = liveWith({ A: ["a1", "a2"], B: ["b1", "b2"], queue: ["q1", "q2", "q3"], scores: { A: 2, B: 1 } });
    const r = finishMatch(live, settings);
    assert.equal(r.winner, "A");
    assert.deepEqual(r.live.teamA, ["a1", "a2"]);
    assert.deepEqual(r.live.teamB, ["q1", "q2"]);
    assert.deepEqual(r.live.queue, ["q3", "b1", "b2"]);
    assert.deepEqual(r.live.scores, { A: 0, B: 0 });
    assert.equal(r.live.timeLeft, 300);
    assert.equal(r.live.stayingTeam, "A");
});

test("empate com dois times esperando: ambos saem", () => {
    const live = liveWith({ A: ["a1", "a2"], B: ["b1", "b2"], queue: ["q1", "q2", "q3", "q4"], stayingTeam: "A" });
    const r = finishMatch(live, settings);
    assert.equal(r.outcome, "draw-full-queue");
    assert.deepEqual(r.live.teamA, ["q1", "q2"]);
    assert.deepEqual(r.live.teamB, ["q3", "q4"]);
});

test("empate sem fila completa: fica quem já estava em campo", () => {
    const live = liveWith({ A: ["a1", "a2"], B: ["b1", "b2"], queue: ["q1"], stayingTeam: "B" });
    const r = finishMatch(live, settings);
    assert.equal(r.outcome, "draw-stay");
    assert.deepEqual(r.live.teamB, ["b1", "b2"]);
    assert.deepEqual(r.live.teamA, ["q1", "a1"]);
});

test("empate sem critério: ambos saem e a fila entra primeiro", () => {
    const live = liveWith({ A: ["a1", "a2"], B: ["b1", "b2"], queue: ["q1"] });
    const r = finishMatch(live, settings);
    assert.equal(r.outcome, "draw-both-out");
    assert.deepEqual(r.live.teamA, ["q1", "a1"]);
    assert.deepEqual(r.live.teamB, ["a2", "b1"]);
});

test("benchPlayer manda para o fim da fila e completa o time", () => {
    const live = liveWith({ A: ["a1", "a2"], B: ["b1", "b2"], queue: ["q1"] });
    const next = benchPlayer(live, "a1", 2, "t");
    assert.deepEqual(next.teamA, ["a2", "q1"]);
    assert.deepEqual(next.queue, ["a1"]);
});

test("dropPlayer remove de vez", () => {
    const live = liveWith({ A: ["a1", "a2"], queue: ["q1"] });
    const next = dropPlayer(live, "a1", 2);
    assert.deepEqual(next.teamA, ["a2", "q1"]);
    assert.deepEqual(next.queue, []);
});

test("applyTeamSize devolve excedente ao início da fila", () => {
    const live = fillTeams(liveWith({ A: ["a1", "a2", "a3"], B: ["b1", "b2", "b3"], queue: ["q1"] }), 3);
    const next = applyTeamSize(live, 2);
    assert.deepEqual(next.teamA, ["a1", "a2"]);
    assert.deepEqual(next.teamB, ["b1", "b2"]);
    assert.deepEqual(next.queue, ["a3", "b3", "q1"]);
});

test("moveInQueue troca posições e respeita limites", () => {
    const live = liveWith({ queue: ["x", "y", "z"] });
    assert.deepEqual(moveInQueue(live, "y", -1).queue, ["y", "x", "z"]);
    assert.deepEqual(moveInQueue(live, "x", -1).queue, ["x", "y", "z"]);
});

test("splitCost fecha centavos exatos", () => {
    const parts = splitCost(100, 3);
    assert.deepEqual(parts, [33.34, 33.33, 33.33]);
    assert.equal(Math.round(parts.reduce((a, b) => a + b, 0) * 100), 10000);
    assert.deepEqual(splitCost(10, 0), []);
});

test("computeBalances abate pagamentos sem inflar valores", () => {
    const charges = [
        { playerId: "p", amount: 10 },
        { playerId: "p", amount: 10 },
        { playerId: "q", amount: 5 }
    ];
    const payments = [{ playerId: "p", amount: 15 }, { playerId: "q", amount: 8 }];
    const b = computeBalances(charges, payments);
    assert.equal(b.get("p").balance, 5);
    assert.equal(b.get("p").paid, 15);
    assert.equal(b.get("q").balance, -3);
});

test("normalizeLive remove ids inválidos e duplicados", () => {
    const live = normalizeLive({ teamA: ["a", "a", "x"], queue: ["b", 3] }, settings, new Set(["a", "b"]));
    assert.deepEqual(live.teamA, ["a", "b"]);
    assert.deepEqual(live.queue, []);
});

test("computeStats calcula ranking por pontos", () => {
    const matches = [
        { scoreA: 1, scoreB: 0, winner: "A", participants: [{ playerId: "a", name: "Ana", team: "A" }, { playerId: "b", name: "Bia", team: "B" }] },
        { scoreA: 0, scoreB: 0, winner: null, participants: [{ playerId: "a", name: "Ana", team: "A" }, { playerId: "b", name: "Bia", team: "B" }] }
    ];
    const { totals, ranking } = computeStats(matches);
    assert.equal(totals.draws, 1);
    assert.equal(ranking[0].name, "Ana");
    assert.equal(ranking[0].points, 4);
    assert.equal(ranking[1].points, 1);
});
