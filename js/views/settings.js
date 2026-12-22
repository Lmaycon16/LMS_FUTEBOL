import { h, render } from "../ui/dom.js";
import { attempt, confirmDialog, field, toast } from "../ui/feedback.js";
import { parseMoney } from "../utils/format.js";
import { LIMITS } from "../domain/rules.js";

export function mountSettingsView(root, store) {
    const minutes = h("input", { class: "input", type: "number", min: "1", max: String(LIMITS.maxDuration / 60), step: "1" });
    const cost = h("input", { class: "input", type: "text", inputmode: "decimal" });
    const teamSize = h("input", { class: "input", type: "number", min: String(LIMITS.minTeamSize), max: String(LIMITS.maxTeamSize), step: "1" });
    const teamA = h("input", { class: "input", type: "text", maxlength: "40" });
    const teamB = h("input", { class: "input", type: "text", maxlength: "40" });
    const fileInput = h("input", { type: "file", accept: "application/json,.json", hidden: true });
    const modeInfo = h("div", { class: "info-box" });

    const form = h("form", { class: "form-grid two" },
        field("Duração da partida (minutos)", minutes),
        field("Custo padrão por partida (R$)", cost, "Rateado entre os jogadores ao encerrar."),
        field("Jogadores por time", teamSize, `De ${LIMITS.minTeamSize} a ${LIMITS.maxTeamSize}.`),
        h("div"),
        field("Nome do time 1 (verde)", teamA),
        field("Nome do time 2 (amarelo)", teamB),
        h("div", { class: "span-2 form-actions" }, h("button", { class: "btn primary", type: "submit" }, "Salvar ajustes"))
    );
    form.addEventListener("submit", async event => {
        event.preventDefault();
        await attempt(() => store.saveSettings({
            matchDuration: Math.round(Number(minutes.value) * 60),
            matchCost: parseMoney(cost.value),
            teamSize: Number(teamSize.value),
            teamAName: teamA.value,
            teamBName: teamB.value
        }), "Ajustes salvos.");
        fill();
    });

    fileInput.addEventListener("change", async () => {
        const file = fileInput.files?.[0];
        fileInput.value = "";
        if (!file) return;
        let data;
        try {
            data = JSON.parse(await file.text());
        } catch {
            toast("Arquivo inválido.", "error");
            return;
        }
        const msg = store.state.mode === "cloud"
            ? "Os dados do arquivo serão enviados para a sua conta (somados aos existentes)."
            : "Os dados atuais deste navegador serão substituídos pelos do arquivo.";
        if (await confirmDialog("Importar backup", msg, { confirmLabel: "Importar" })) {
            await attempt(() => store.importData(data), "Backup importado.");
        }
    });

    function exportBackup() {
        const blob = new Blob([JSON.stringify(store.exportData(), null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = h("a", { href: url, download: `futpro-backup-${new Date().toISOString().slice(0, 10)}.json` });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function resetDay() {
        const ok = await confirmDialog("Encerrar o dia", "Limpa times, fila e placar. Jogadores, partidas e financeiro continuam salvos.", { confirmLabel: "Limpar campo" });
        if (ok) {
            store.resetDay();
            toast("Campo e fila zerados.", "success");
        }
    }

    render(root,
        h("div", { class: "page-stack narrow" },
            h("section", { class: "panel page" },
                h("header", { class: "panel-header" }, h("h2", { class: "panel-title" }, "Ajustes da partida")),
                h("div", { class: "page-body" }, form)
            ),
            h("section", { class: "panel page" },
                h("header", { class: "panel-header" }, h("h2", { class: "panel-title" }, "Dados e conta")),
                h("div", { class: "page-body stack" },
                    modeInfo,
                    h("div", { class: "button-row" },
                        h("button", { class: "btn ghost", onClick: exportBackup }, "Exportar backup"),
                        h("button", { class: "btn ghost", onClick: () => fileInput.click() }, "Importar backup"),
                        h("button", { class: "btn danger", onClick: resetDay }, "Encerrar o dia"),
                        store.state.mode === "cloud"
                            ? h("button", { class: "btn ghost", onClick: async () => { await store.signOut(); location.reload(); } }, "Sair da conta")
                            : null
                    ),
                    fileInput
                )
            )
        )
    );

    function fill() {
        const s = store.state.settings;
        minutes.value = String(Math.round(s.matchDuration / 60));
        cost.value = s.matchCost.toFixed(2).replace(".", ",");
        teamSize.value = String(s.teamSize);
        teamA.value = s.teamAName;
        teamB.value = s.teamBName;
    }

    function renderMode() {
        const { mode, user } = store.state;
        render(modeInfo, mode === "cloud"
            ? [h("strong", {}, "Modo nuvem (Supabase)"), h("span", {}, `Conectado como ${user?.email}. Os dados ficam salvos na sua conta e podem ser acessados de qualquer dispositivo.`)]
            : [h("strong", {}, "Modo local"), h("span", {}, "Os dados ficam só neste navegador. Para usar o Supabase, preencha js/config.js (veja o README). Depois, use “Exportar backup” aqui e “Importar backup” já logado para levar seus dados para a nuvem.")]
        );
    }

    // Só repreenche o formulário quando os ajustes mudarem (ex.: importação de backup).
    let lastSettings = null;
    store.subscribe(state => {
        if (state.settings !== lastSettings) {
            lastSettings = state.settings;
            fill();
        }
    });
    lastSettings = store.state.settings;
    fill();
    renderMode();
}
