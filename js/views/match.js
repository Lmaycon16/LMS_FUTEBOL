import { h, render, empty, isTyping } from "../ui/dom.js";
import { openModal, confirmDialog, attempt, toast, field } from "../ui/feedback.js";
import { formatClock, formatCurrency, formatTime, parseMoney, PAYMENT_METHODS } from "../utils/format.js";
import { splitCost } from "../domain/rules.js";

export function mountMatchView(root, store) {
    const el = {};
    let ticker = null;
    let finishing = false;

    const scoreSide = team => {
        const color = team === "A" ? "green" : "yellow";
        el[`name${team}`] = h("span", { class: `team-name team-${color}` });
        el[`score${team}`] = h("span", { class: "score", "aria-live": "polite" }, "0");
        const actions = h("div", { class: "score-actions" },
            h("button", { class: `btn score-btn ${team === "A" ? "primary" : "yellow"}`, "aria-label": "Adicionar gol", onClick: () => store.changeScore(team, 1) }, "+"),
            h("button", { class: "btn score-btn ghost", "aria-label": "Remover gol", onClick: () => store.changeScore(team, -1) }, "−")
        );
        return h("div", { class: `team-score ${team === "A" ? "left" : "right"}` },
            el[`name${team}`],
            h("div", { class: "score-row" }, team === "A" ? [actions, el[`score${team}`]] : [el[`score${team}`], actions])
        );
    };

    const teamColumn = team => {
        el[`title${team}`] = h("span", { class: team === "A" ? "team-green" : "team-yellow" });
        el[`count${team}`] = h("span", { class: "muted" });
        el[`list${team}`] = h("ul", { class: "player-list" });
        return h("div", { class: "team-column" },
            h("div", { class: "team-header" }, el[`title${team}`], el[`count${team}`]),
            el[`list${team}`]
        );
    };

    el.status = h("span", { class: "status-badge" });
    el.timer = h("div", { class: "timer-value" }, "00:00");
    el.timerStatus = h("div", { class: "timer-status" });
    el.progress = h("div", { class: "timer-progress-bar" });
    el.toggle = h("button", { class: "btn primary", onClick: () => toggleTimer() });
    el.input = h("input", { class: "input", type: "text", maxlength: "40", autocomplete: "off", placeholder: "Nome do jogador", "aria-label": "Nome do jogador", list: "player-suggestions" });
    el.suggestions = h("datalist", { id: "player-suggestions" });
    el.queueCount = h("strong", {}, "0");
    el.totalCount = h("strong", {}, "0");
    el.queue = h("ul", { class: "player-list queue-list" });

    el.input.addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();
            addPlayer();
        }
    });

    render(root,
        h("div", { class: "match-layout" },
            h("section", { class: "panel match" },
                h("header", { class: "panel-header" }, h("h2", { class: "panel-title" }, "Partida"), el.status),
                h("div", { class: "match-body" },
                    h("div", { class: "scoreboard" },
                        scoreSide("A"),
                        h("div", { class: "timer" }, el.timer, el.timerStatus, h("div", { class: "timer-progress" }, el.progress)),
                        scoreSide("B")
                    ),
                    h("div", { class: "controls" },
                        el.toggle,
                        h("button", { class: "btn ghost", onClick: () => store.resetTimer() }, "Zerar tempo"),
                        h("button", { class: "btn danger", onClick: () => openFinish() }, "Encerrar partida")
                    ),
                    h("div", { class: "teams" }, teamColumn("A"), teamColumn("B"))
                )
            ),
            h("aside", { class: "panel queue" },
                h("header", { class: "panel-header" },
                    h("h2", { class: "panel-title" }, "Fila de espera"),
                    h("button", { class: "btn ghost sm", onClick: clearQueue }, "Limpar")
                ),
                h("div", { class: "queue-body" },
                    h("div", { class: "input-row" },
                        el.input,
                        el.suggestions,
                        h("button", { class: "btn primary", "aria-label": "Adicionar à fila", onClick: addPlayer }, "+")
                    ),
                    h("div", { class: "queue-tools" },
                        h("span", {}, "Na fila: ", el.queueCount),
                        h("span", {}, "Presentes: ", el.totalCount)
                    ),
                    el.queue
                )
            )
        )
    );

    // ---------- ações ----------
    async function addPlayer() {
        const name = el.input.value;
        if (!name.trim()) {
            toast("Digite o nome do jogador.");
            el.input.focus();
            return;
        }
        const ok = await attempt(async () => {
            await store.addToQueueByName(name);
            return true;
        });
        if (ok) el.input.value = "";
        el.input.focus();
    }

    async function clearQueue() {
        if (!store.state.live.queue.length) return;
        if (await confirmDialog("Limpar fila", "Todos os jogadores da fila serão removidos (os times em campo continuam).")) {
            store.clearQueue();
        }
    }

    function toggleTimer() {
        if (store.state.live.endAt) store.pauseTimer();
        else store.startTimer();
    }

    document.addEventListener("keydown", event => {
        if (event.code !== "Space" || isTyping() || document.querySelector(".modal.open") || root.hidden) return;
        event.preventDefault();
        toggleTimer();
    });

    // ---------- cronômetro ----------
    function syncTicker() {
        const running = Boolean(store.state.live.endAt);
        if (running && !ticker) ticker = setInterval(tick, 250);
        if (!running && ticker) {
            clearInterval(ticker);
            ticker = null;
        }
        tick();
    }

    function tick() {
        const { live, settings } = store.state;
        const remaining = store.remainingSeconds();
        el.timer.textContent = formatClock(remaining);
        const pct = settings.matchDuration ? (1 - remaining / settings.matchDuration) * 100 : 0;
        el.progress.style.width = `${Math.min(100, Math.max(0, pct))}%`;
        document.title = live.endAt ? `${formatClock(remaining)} · FutPro` : "FutPro Manager";
        if (live.endAt && remaining <= 0) {
            store.pauseTimer();
            alarm();
            toast("Tempo esgotado!", "warning");
            openFinish();
        }
    }

    // ---------- encerrar partida + cobrança ----------
    function openFinish() {
        if (finishing) return;
        const { live, settings } = store.state;
        if (!live.teamA.length && !live.teamB.length) {
            toast("Não há jogadores em campo.");
            return;
        }
        finishing = true;
        store.pauseTimer();

        const participants = [
            ...live.teamA.map(id => ({ id, team: "A" })),
            ...live.teamB.map(id => ({ id, team: "B" }))
        ];
        const costInput = h("input", { class: "input", type: "text", inputmode: "decimal", value: settings.matchCost ? String(settings.matchCost).replace(".", ",") : "0" });
        const methodSelect = h("select", { class: "input" }, PAYMENT_METHODS.map(m => h("option", { value: m.value }, m.label)));
        const summary = h("p", { class: "muted small" });

        const rows = participants.map(p => {
            const charge = h("input", { type: "checkbox", checked: true, "aria-label": `Cobrar ${store.playerName(p.id)}` });
            const due = h("span", { class: "finance-amount" });
            const received = h("input", { class: "received-input", type: "text", inputmode: "decimal", value: "", placeholder: "0,00", "aria-label": `Valor recebido de ${store.playerName(p.id)}` });
            const paidBtn = h("button", { class: "btn ghost sm", type: "button" }, "Pagou");
            const balance = store.derived.balances.get(p.id)?.balance || 0;
            const row = { ...p, charge, received, due, paidBtn, share: 0 };
            paidBtn.addEventListener("click", () => {
                received.value = row.share.toFixed(2).replace(".", ",");
            });
            charge.addEventListener("change", recalc);
            row.node = h("div", { class: "finance-row" },
                h("label", { class: "finance-check" }, charge),
                h("div", { class: "finance-player" },
                    h("strong", {}, store.playerName(p.id)),
                    h("span", {}, h("span", { class: `dot dot-${p.team === "A" ? "green" : "yellow"}` }), " ", due,
                        balance > 0 ? h("span", { class: "text-danger" }, ` · já devia ${formatCurrency(balance)}`) : null)
                ),
                h("div", { class: "payment-controls" }, received, paidBtn)
            );
            return row;
        });

        function recalc() {
            const cost = parseMoney(costInput.value);
            const charged = rows.filter(r => r.charge.checked);
            const split = splitCost(cost, charged.length);
            rows.forEach(r => {
                const i = charged.indexOf(r);
                r.share = i === -1 ? 0 : split[i];
                r.due.textContent = i === -1 ? "Isento" : `Deve ${formatCurrency(r.share)}`;
            });
            summary.textContent = charged.length
                ? `${formatCurrency(cost)} rateado entre ${charged.length} jogador(es).`
                : "Ninguém será cobrado nesta partida.";
        }
        costInput.addEventListener("input", recalc);
        recalc();

        const { scores } = live;
        openModal({
            title: "Encerrar partida",
            description: `${settings.teamAName} ${scores.A} × ${scores.B} ${settings.teamBName}. Confira a cobrança antes de fechar.`,
            wide: true,
            onClose: () => { finishing = false; },
            body: [
                h("div", { class: "form-grid two" },
                    field("Custo desta partida (R$)", costInput),
                    field("Forma de pagamento", methodSelect)
                ),
                summary,
                h("div", { class: "finance-list" }, rows.map(r => r.node))
            ],
            actions: [
                { label: "Voltar" },
                {
                    label: "Encerrar e registrar",
                    variant: "primary",
                    onClick: async close => {
                        const result = await store.finishMatch({
                            cost: parseMoney(costInput.value),
                            method: methodSelect.value,
                            rows: rows.map(r => ({ playerId: r.id, charge: r.charge.checked, received: parseMoney(r.received.value) }))
                        });
                        close();
                        openModal({
                            title: "Fim de jogo",
                            description: `${result.text} Os próximos times já foram montados.`,
                            actions: [{ label: "Fechar", variant: "primary" }]
                        });
                    }
                }
            ]
        });
    }

    // ---------- renderização ----------
    function playerRow(id, team) {
        const balance = store.derived.balances.get(id)?.balance || 0;
        return h("li", { class: "player-item" },
            h("div", { class: "player-info" },
                h("span", { class: "player-name" }, store.playerName(id)),
                balance > 0 ? h("span", { class: "chip chip-danger", title: "Saldo devedor" }, formatCurrency(balance)) : null
            ),
            h("div", { class: "row-actions" },
                h("button", { class: "btn ghost icon", title: "Mandar para o fim da fila", "aria-label": `Mandar ${store.playerName(id)} para a fila`, onClick: () => store.benchPlayer(id) }, "↓"),
                h("button", { class: "btn danger icon", title: "Saiu (remover)", "aria-label": `Remover ${store.playerName(id)}`, onClick: () => store.dropPlayer(id) }, "×")
            )
        );
    }

    function renderTeam(team) {
        const { live, settings } = store.state;
        const ids = team === "A" ? live.teamA : live.teamB;
        el[`count${team}`].textContent = `${ids.length}/${settings.teamSize}`;
        render(el[`list${team}`], ids.length
            ? ids.map(id => playerRow(id, team))
            : h("li", {}, empty("Aguardando jogadores")));
    }

    function renderQueue() {
        const { live, settings } = store.state;
        el.queueCount.textContent = live.queue.length;
        el.totalCount.textContent = live.teamA.length + live.teamB.length + live.queue.length;
        if (!live.queue.length) {
            render(el.queue, h("li", {}, empty("A fila está vazia", "Adicione jogadores pelo campo acima.")));
            return;
        }
        render(el.queue, live.queue.map((id, index) => {
            const next = index < settings.teamSize;
            const arrival = live.arrivals[id];
            return h("li", { class: `player-item queue-item${next ? " next" : ""}` },
                h("span", { class: "position" }, index + 1),
                h("div", { class: "player-info column" },
                    h("span", { class: "player-name" }, store.playerName(id)),
                    h("span", { class: "player-meta" }, next ? "Próximo time" : "Aguardando", arrival ? ` · chegou ${formatTime(arrival)}` : "")
                ),
                h("div", { class: "row-actions" },
                    h("button", { class: "btn ghost icon", title: "Subir na fila", "aria-label": "Subir na fila", disabled: index === 0, onClick: () => store.moveInQueue(id, -1) }, "↑"),
                    h("button", { class: "btn ghost icon", title: "Remover da fila", "aria-label": `Remover ${store.playerName(id)} da fila`, onClick: () => store.dropPlayer(id) }, "×")
                )
            );
        }));
    }

    function renderSuggestions() {
        const { players, live } = store.state;
        const inLive = new Set([...live.teamA, ...live.teamB, ...live.queue]);
        render(el.suggestions, players.filter(p => p.active && !inLive.has(p.id)).map(p => h("option", { value: p.name })));
    }

    function update() {
        const { live, settings } = store.state;
        el.nameA.textContent = settings.teamAName;
        el.nameB.textContent = settings.teamBName;
        el.titleA.textContent = settings.teamAName.toUpperCase();
        el.titleB.textContent = settings.teamBName.toUpperCase();
        el.scoreA.textContent = live.scores.A;
        el.scoreB.textContent = live.scores.B;

        const running = Boolean(live.endAt);
        const remaining = store.remainingSeconds();
        const fresh = remaining === settings.matchDuration;
        el.timerStatus.textContent = running ? "EM JOGO" : remaining === 0 ? "ENCERRADO" : fresh ? "PRONTO" : "PAUSADO";
        el.timerStatus.className = `timer-status${running ? " running" : ""}`;
        el.toggle.textContent = running ? "Pausar" : fresh ? "Iniciar partida" : "Continuar";
        el.toggle.className = `btn ${running ? "ghost" : "primary"}`;

        const ready = live.teamA.length === settings.teamSize && live.teamB.length === settings.teamSize;
        el.status.textContent = running ? "Em andamento" : ready ? "Times completos" : "Completando times";
        el.status.className = `status-badge${ready || running ? " ready" : ""}`;

        renderTeam("A");
        renderTeam("B");
        renderQueue();
        renderSuggestions();
        syncTicker();
    }

    store.subscribe(update);
    update();
}

function alarm() {
    try {
        navigator.vibrate?.([300, 150, 300, 150, 600]);
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        [0, 0.45, 0.9].forEach(offset => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.frequency.value = 880;
            gain.gain.setValueAtTime(0.25, ctx.currentTime + offset);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + 0.35);
            osc.connect(gain).connect(ctx.destination);
            osc.start(ctx.currentTime + offset);
            osc.stop(ctx.currentTime + offset + 0.36);
        });
    } catch {
        // Sem áudio disponível: só o toast.
    }
}
