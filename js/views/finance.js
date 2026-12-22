import { h, render, empty } from "../ui/dom.js";
import { openModal, confirmDialog, attempt, field } from "../ui/feedback.js";
import { formatCurrency, formatDate, formatTime, parseMoney, PAYMENT_METHODS, methodLabel } from "../utils/format.js";

export function mountFinanceView(root, store) {
    const cards = h("div", { class: "stat-grid" });
    const debtors = h("div", { class: "table-list" });
    const moves = h("div", { class: "table-list" });
    let showAllMoves = false;
    const moreBtn = h("button", { class: "btn ghost sm", onClick: () => { showAllMoves = !showAllMoves; update(); } });

    render(root,
        h("div", { class: "page-stack" },
            h("section", { class: "panel page" },
                h("header", { class: "panel-header" },
                    h("h2", { class: "panel-title" }, "Financeiro"),
                    h("div", { class: "row-actions" },
                        h("button", { class: "btn ghost sm", onClick: () => chargeModal() }, "Cobrança avulsa"),
                        h("button", { class: "btn primary sm", onClick: () => paymentModal() }, "Registrar pagamento")
                    )
                ),
                h("div", { class: "page-body" }, cards)
            ),
            h("div", { class: "two-col" },
                h("section", { class: "panel page" },
                    h("header", { class: "panel-header" }, h("h2", { class: "panel-title" }, "Quem está devendo")),
                    h("div", { class: "page-body" }, debtors)
                ),
                h("section", { class: "panel page" },
                    h("header", { class: "panel-header" }, h("h2", { class: "panel-title" }, "Movimentações"), moreBtn),
                    h("div", { class: "page-body" }, moves)
                )
            )
        )
    );

    const playerOptions = selected => store.state.players
        .filter(p => p.active || p.id === selected)
        .map(p => h("option", { value: p.id, selected: p.id === selected }, p.name));

    function paymentModal(playerId = "") {
        const balance = playerId ? store.derived.balances.get(playerId)?.balance || 0 : 0;
        const player = h("select", { class: "input" }, h("option", { value: "" }, "Selecione…"), playerOptions(playerId));
        const amount = h("input", { class: "input", type: "text", inputmode: "decimal", value: balance > 0 ? balance.toFixed(2).replace(".", ",") : "", placeholder: "0,00", autofocus: Boolean(playerId) });
        const method = h("select", { class: "input" }, PAYMENT_METHODS.map(m => h("option", { value: m.value }, m.label)));
        const note = h("input", { class: "input", type: "text", maxlength: "120", placeholder: "Opcional" });
        const hint = h("span", { class: "field-hint" });
        const showBalance = () => {
            const b = store.derived.balances.get(player.value)?.balance || 0;
            hint.textContent = player.value ? (b > 0 ? `Saldo devedor: ${formatCurrency(b)}` : b < 0 ? `Crédito: ${formatCurrency(-b)}` : "Sem pendências") : "";
            if (!amount.value && b > 0) amount.value = b.toFixed(2).replace(".", ",");
        };
        player.addEventListener("change", showBalance);
        showBalance();
        openModal({
            title: "Registrar pagamento",
            body: h("div", { class: "form-grid two" },
                h("label", { class: "field span-2" }, h("span", { class: "field-label" }, "Jogador"), player, hint),
                field("Valor (R$)", amount),
                field("Forma", method),
                h("div", { class: "span-2" }, field("Observação", note))
            ),
            actions: [
                { label: "Cancelar" },
                {
                    label: "Registrar", variant: "primary",
                    onClick: async close => {
                        await store.addPayment({ playerId: player.value, amount: parseMoney(amount.value), method: method.value, note: note.value });
                        close();
                    }
                }
            ]
        });
    }

    function chargeModal() {
        const active = store.state.players.filter(p => p.active);
        const checks = active.map(p => ({ id: p.id, input: h("input", { type: "checkbox" }), name: p.name }));
        const amount = h("input", { class: "input", type: "text", inputmode: "decimal", placeholder: "0,00" });
        const description = h("input", { class: "input", type: "text", maxlength: "80", placeholder: "Ex.: mensalidade, bola nova" });
        const toggleAll = h("button", { class: "btn ghost sm", type: "button" }, "Marcar todos");
        toggleAll.addEventListener("click", () => {
            const all = checks.every(c => c.input.checked);
            checks.forEach(c => (c.input.checked = !all));
        });
        openModal({
            title: "Cobrança avulsa",
            description: "Lança o mesmo valor para cada jogador selecionado.",
            wide: true,
            body: [
                h("div", { class: "form-grid two" }, field("Valor por jogador (R$)", amount), field("Descrição", description)),
                h("div", { class: "checklist-header" }, h("span", { class: "field-label" }, "Jogadores"), toggleAll),
                active.length
                    ? h("div", { class: "checklist" }, checks.map(c => h("label", { class: "check-item" }, c.input, c.name)))
                    : empty("Nenhum jogador ativo")
            ],
            actions: [
                { label: "Cancelar" },
                {
                    label: "Lançar cobrança", variant: "primary",
                    onClick: async close => {
                        await store.addCharge({ playerIds: checks.filter(c => c.input.checked).map(c => c.id), amount: parseMoney(amount.value), description: description.value });
                        close();
                    }
                }
            ]
        });
    }

    async function removeMove(move) {
        const label = move.kind === "payment" ? "pagamento" : "cobrança";
        if (!(await confirmDialog(`Excluir ${label}`, `${store.playerName(move.playerId)} · ${formatCurrency(move.amount)}. Essa ação não pode ser desfeita.`))) return;
        await attempt(() => (move.kind === "payment" ? store.deletePayment(move.id) : store.deleteCharge(move.id)), "Lançamento excluído.");
    }

    function update() {
        const { charges, payments, players } = store.state;
        const balances = store.derived.balances;
        let toReceive = 0;
        let credits = 0;
        for (const b of balances.values()) {
            if (b.balance > 0) toReceive += b.balance;
            else credits -= b.balance;
        }
        const received = payments.reduce((t, p) => t + p.amount, 0);
        const monthKey = new Date().toISOString().slice(0, 7);
        const receivedMonth = payments.filter(p => String(p.paidAt).startsWith(monthKey)).reduce((t, p) => t + p.amount, 0);

        render(cards,
            stat("A receber", formatCurrency(toReceive), "danger"),
            stat("Recebido no mês", formatCurrency(receivedMonth), "success"),
            stat("Recebido total", formatCurrency(received)),
            stat("Créditos", formatCurrency(credits), "info")
        );

        const owing = players
            .map(p => ({ player: p, balance: balances.get(p.id)?.balance || 0 }))
            .filter(x => x.balance > 0)
            .sort((a, b) => b.balance - a.balance);
        render(debtors, owing.length
            ? owing.map(({ player, balance }) => h("div", { class: "table-row" },
                h("div", { class: "cell-main" }, h("strong", {}, player.name), player.phone ? h("span", { class: "muted small" }, player.phone) : null),
                h("span", { class: "amount text-danger" }, formatCurrency(balance)),
                h("div", { class: "row-actions" }, h("button", { class: "btn primary sm", onClick: () => paymentModal(player.id) }, "Receber"))
            ))
            : empty("Ninguém devendo", "Tudo em dia por aqui."));

        const all = [
            ...charges.map(c => ({ kind: "charge", id: c.id, playerId: c.playerId, amount: c.amount, date: c.createdAt, label: c.description || "Cobrança", matchId: c.matchId })),
            ...payments.map(p => ({ kind: "payment", id: p.id, playerId: p.playerId, amount: p.amount, date: p.paidAt, label: `Pagamento · ${methodLabel(p.method)}${p.note ? ` · ${p.note}` : ""}` }))
        ].sort((a, b) => String(b.date).localeCompare(String(a.date)));
        const shown = showAllMoves ? all : all.slice(0, 30);
        moreBtn.hidden = all.length <= 30;
        moreBtn.textContent = showAllMoves ? "Mostrar menos" : `Ver todas (${all.length})`;

        render(moves, shown.length
            ? shown.map(m => h("div", { class: "table-row" },
                h("div", { class: "cell-main" },
                    h("strong", {}, store.playerName(m.playerId)),
                    h("span", { class: "muted small" }, `${m.label} · ${formatDate(m.date)} ${formatTime(m.date)}`)
                ),
                h("span", { class: `amount ${m.kind === "payment" ? "text-success" : "text-danger"}` }, `${m.kind === "payment" ? "+" : "−"} ${formatCurrency(m.amount)}`),
                h("div", { class: "row-actions" },
                    m.kind === "charge" && m.matchId ? null : h("button", { class: "btn ghost icon", title: "Excluir", "aria-label": "Excluir lançamento", onClick: () => removeMove(m) }, "×")
                )
            ))
            : empty("Sem movimentações", "Cobranças e pagamentos aparecem aqui."));
    }

    store.subscribe(update);
    update();
}

function stat(label, value, tone = "") {
    return h("div", { class: `stat-card${tone ? ` ${tone}` : ""}` }, h("span", {}, label), h("strong", {}, value));
}
