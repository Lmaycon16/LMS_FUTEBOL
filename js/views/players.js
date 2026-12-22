import { h, render, empty } from "../ui/dom.js";
import { openModal, attempt, field } from "../ui/feedback.js";
import { formatCurrency } from "../utils/format.js";
import { locate, nameKey } from "../domain/rules.js";

const LOCATION_LABEL = { A: "Em campo", B: "Em campo", queue: "Na fila" };

export function mountPlayersView(root, store) {
    let filter = "active";
    let search = "";

    const name = h("input", { class: "input", type: "text", maxlength: "40", placeholder: "Nome", "aria-label": "Nome do novo jogador", autocomplete: "off" });
    const phone = h("input", { class: "input", type: "tel", maxlength: "20", placeholder: "Telefone (opcional)", "aria-label": "Telefone" });
    const searchInput = h("input", { class: "input", type: "search", placeholder: "Buscar jogador…", "aria-label": "Buscar jogador" });
    const filterSelect = h("select", { class: "input", "aria-label": "Filtro" },
        h("option", { value: "active" }, "Ativos"),
        h("option", { value: "inactive" }, "Inativos"),
        h("option", { value: "debt" }, "Com débito"),
        h("option", { value: "all" }, "Todos")
    );
    const list = h("div", { class: "table-list" });
    const counter = h("span", { class: "muted" });

    const addForm = h("form", { class: "inline-form" }, name, phone, h("button", { class: "btn primary", type: "submit" }, "Cadastrar"));
    addForm.addEventListener("submit", async event => {
        event.preventDefault();
        const ok = await attempt(() => store.savePlayer({ name: name.value, phone: phone.value }), "Jogador cadastrado.");
        if (ok) {
            name.value = "";
            phone.value = "";
        }
        name.focus();
    });
    searchInput.addEventListener("input", () => { search = nameKey(searchInput.value); update(); });
    filterSelect.addEventListener("change", () => { filter = filterSelect.value; update(); });

    render(root,
        h("section", { class: "panel page" },
            h("header", { class: "panel-header" }, h("h2", { class: "panel-title" }, "Jogadores"), counter),
            h("div", { class: "page-body" },
                addForm,
                h("div", { class: "toolbar" }, searchInput, filterSelect),
                list
            )
        )
    );

    function editPlayer(player) {
        const nameInput = h("input", { class: "input", value: player.name, maxlength: "40", autofocus: true });
        const phoneInput = h("input", { class: "input", type: "tel", value: player.phone || "", maxlength: "20" });
        openModal({
            title: "Editar jogador",
            body: h("div", { class: "form-grid" }, field("Nome", nameInput), field("Telefone", phoneInput)),
            actions: [
                { label: "Cancelar" },
                { label: "Salvar", variant: "primary", onClick: async close => { await store.savePlayer({ ...player, name: nameInput.value, phone: phoneInput.value }); close(); } }
            ]
        });
    }

    function row(player, stats) {
        const { live } = store.state;
        const where = locate(live, player.id);
        const balance = store.derived.balances.get(player.id)?.balance || 0;
        const games = stats.get(player.id) || 0;

        return h("div", { class: `table-row${player.active ? "" : " inactive"}` },
            h("div", { class: "cell-main" },
                h("strong", {}, player.name),
                h("span", { class: "muted small" },
                    `${games} partida${games === 1 ? "" : "s"}`,
                    player.phone ? ` · ${player.phone}` : ""
                )
            ),
            h("div", { class: "cell-tags" },
                where ? h("span", { class: "chip chip-success" }, LOCATION_LABEL[where]) : null,
                !player.active ? h("span", { class: "chip" }, "Inativo") : null,
                balance > 0 ? h("span", { class: "chip chip-danger" }, `Deve ${formatCurrency(balance)}`) : null,
                balance < 0 ? h("span", { class: "chip chip-info" }, `Crédito ${formatCurrency(-balance)}`) : null
            ),
            h("div", { class: "row-actions" },
                player.active && !where
                    ? h("button", { class: "btn primary sm", onClick: () => attempt(() => store.addToQueue(player.id), `${player.name} entrou na fila.`) }, "Chegou")
                    : null,
                h("button", { class: "btn ghost sm", onClick: () => editPlayer(player) }, "Editar"),
                h("button", {
                    class: "btn ghost sm",
                    onClick: () => attempt(() => store.setPlayerActive(player.id, !player.active), player.active ? "Jogador desativado." : "Jogador reativado.")
                }, player.active ? "Desativar" : "Reativar")
            )
        );
    }

    function update() {
        const { players, matches } = store.state;
        const balances = store.derived.balances;
        const stats = new Map();
        for (const m of matches) for (const p of m.participants || []) stats.set(p.playerId, (stats.get(p.playerId) || 0) + 1);

        const visible = players.filter(p => {
            if (search && !nameKey(p.name).includes(search)) return false;
            if (filter === "active") return p.active;
            if (filter === "inactive") return !p.active;
            if (filter === "debt") return (balances.get(p.id)?.balance || 0) > 0;
            return true;
        });
        counter.textContent = `${players.filter(p => p.active).length} ativos`;
        render(list, visible.length
            ? visible.map(p => row(p, stats))
            : empty(players.length ? "Nenhum jogador encontrado" : "Nenhum jogador cadastrado", players.length ? "Ajuste a busca ou o filtro." : "Cadastre acima ou adicione direto na fila da partida."));
    }

    store.subscribe(update);
    update();
}
