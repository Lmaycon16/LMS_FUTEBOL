import { h, render, empty } from "../ui/dom.js";
import { confirmDialog, attempt } from "../ui/feedback.js";
import { formatCurrency, formatDayLabel, formatTime, formatClock } from "../utils/format.js";
import { computeStats } from "../domain/rules.js";

export function mountHistoryView(root, store) {
    const cards = h("div", { class: "stat-grid" });
    const ranking = h("div", { class: "table-list" });
    const list = h("div", { class: "match-list" });
    const period = h("select", { class: "input sm", "aria-label": "Período" },
        h("option", { value: "today" }, "Hoje"),
        h("option", { value: "30" }, "Últimos 30 dias"),
        h("option", { value: "all", selected: true }, "Tudo")
    );
    period.addEventListener("change", update);

    render(root,
        h("div", { class: "page-stack" },
            h("section", { class: "panel page" },
                h("header", { class: "panel-header" }, h("h2", { class: "panel-title" }, "Histórico"), period),
                h("div", { class: "page-body" }, cards)
            ),
            h("div", { class: "two-col history-cols" },
                h("section", { class: "panel page" },
                    h("header", { class: "panel-header" }, h("h2", { class: "panel-title" }, "Partidas")),
                    h("div", { class: "page-body" }, list)
                ),
                h("section", { class: "panel page" },
                    h("header", { class: "panel-header" }, h("h2", { class: "panel-title" }, "Ranking"), h("span", { class: "muted small" }, "V = 3 pts · E = 1 pt")),
                    h("div", { class: "page-body" }, ranking)
                )
            )
        )
    );

    function filtered() {
        const { matches } = store.state;
        if (period.value === "all") return matches;
        const since = new Date();
        if (period.value === "today") since.setHours(0, 0, 0, 0);
        else since.setDate(since.getDate() - Number(period.value));
        return matches.filter(m => new Date(m.playedAt) >= since);
    }

    async function remove(match) {
        const ok = await confirmDialog("Excluir partida", "A partida e as cobranças geradas por ela serão removidas. Pagamentos recebidos continuam registrados.");
        if (ok) await attempt(() => store.deleteMatch(match.id), "Partida excluída.");
    }

    function matchCard(m) {
        const team = key => (m.participants || []).filter(p => p.team === key).map(p => p.name);
        const result = m.winner === "A" ? `${m.teamAName} venceu` : m.winner === "B" ? `${m.teamBName} venceu` : "Empate";
        const roster = (key, name) => {
            const names = team(key);
            return h("div", { class: "roster" },
                h("span", { class: `roster-title ${key === "A" ? "team-green" : "team-yellow"}` }, name),
                h("span", { class: "muted small" }, names.length ? names.join(", ") : "—")
            );
        };
        return h("article", { class: "match-card" },
            h("div", { class: "match-card-head" },
                h("div", {},
                    h("strong", {}, result),
                    h("span", { class: "muted small" }, ` · ${formatDayLabel(m.playedAt)} ${formatTime(m.playedAt)}`)
                ),
                h("button", { class: "btn ghost icon", title: "Excluir partida", "aria-label": "Excluir partida", onClick: () => remove(m) }, "×")
            ),
            h("div", { class: "match-score" },
                h("span", { class: "team-green" }, m.teamAName),
                h("span", { class: "match-score-value" }, `${m.scoreA} × ${m.scoreB}`),
                h("span", { class: "team-yellow" }, m.teamBName)
            ),
            (m.participants || []).length ? h("div", { class: "rosters" }, roster("A", m.teamAName), roster("B", m.teamBName)) : null,
            h("div", { class: "muted small" },
                `Duração ${formatClock(m.durationSeconds || 0)}`,
                m.cost ? ` · Custo ${formatCurrency(m.cost)}` : ""
            )
        );
    }

    function update() {
        const matches = filtered();
        const { totals, ranking: rows } = computeStats(matches);
        const { teamAName, teamBName } = store.state.settings;
        render(cards,
            stat("Partidas", totals.matches),
            stat(`Vitórias ${teamAName}`, totals.winsA, "success"),
            stat(`Vitórias ${teamBName}`, totals.winsB, "warning"),
            stat("Empates", totals.draws),
            stat("Gols", totals.goals, "info")
        );

        render(list, matches.length ? matches.slice(0, 100).map(matchCard) : empty("Nenhuma partida no período"));

        render(ranking, rows.length
            ? [
                h("div", { class: "table-row table-head" },
                    h("span", {}, "#"), h("span", {}, "Jogador"), h("span", {}, "J"), h("span", {}, "V"), h("span", {}, "E"), h("span", {}, "D"), h("span", {}, "Pts")
                ),
                ...rows.slice(0, 50).map((r, i) => h("div", { class: "table-row rank-row" },
                    h("span", { class: "position" }, i + 1),
                    h("strong", { class: "ellipsis" }, store.playerById(r.playerId)?.name || r.name),
                    h("span", {}, r.games), h("span", {}, r.wins), h("span", {}, r.draws), h("span", {}, r.losses),
                    h("strong", {}, r.points)
                ))
            ]
            : empty("Sem dados para o ranking", "Ele aparece depois das primeiras partidas registradas."));
    }

    store.subscribe(update);
    update();
}

function stat(label, value, tone = "") {
    return h("div", { class: `stat-card${tone ? ` ${tone}` : ""}` }, h("span", {}, label), h("strong", {}, String(value)));
}
