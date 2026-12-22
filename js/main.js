import { isCloudConfigured } from "./config.js";
import { createLocalRepo } from "./data/local-repo.js";
import { createSupabaseRepo, getSupabase } from "./data/supabase-repo.js";
import { createStore } from "./store.js";
import { toast, errorMessage } from "./ui/feedback.js";
import { mountAuthView } from "./views/auth.js";
import { mountMatchView } from "./views/match.js";
import { mountPlayersView } from "./views/players.js";
import { mountFinanceView } from "./views/finance.js";
import { mountHistoryView } from "./views/history.js";
import { mountSettingsView } from "./views/settings.js";

const ROUTES = {
    partida: mountMatchView,
    jogadores: mountPlayersView,
    financeiro: mountFinanceView,
    historico: mountHistoryView,
    ajustes: mountSettingsView
};
const DEFAULT_ROUTE = "partida";

const $ = selector => document.querySelector(selector);

function showApp() {
    $("#boot").hidden = true;
    $("#auth").hidden = true;
    $("#app").hidden = false;
}

function setupRouter(store) {
    const mounted = new Set();
    function go() {
        const name = location.hash.replace(/^#\/?/, "") || DEFAULT_ROUTE;
        const route = ROUTES[name] ? name : DEFAULT_ROUTE;
        if (!mounted.has(route)) {
            ROUTES[route]($(`#route-${route}`), store);
            mounted.add(route);
        }
        document.querySelectorAll(".route").forEach(section => (section.hidden = section.dataset.route !== route));
        document.querySelectorAll("#tabs a").forEach(link => {
            const active = link.dataset.route === route;
            link.classList.toggle("active", active);
            if (active) link.setAttribute("aria-current", "page");
            else link.removeAttribute("aria-current");
        });
    }
    window.addEventListener("hashchange", go);
    go();
}

function setupBadges(store) {
    const badge = $("#modeBadge");
    const debtBadge = $("#debtBadge");
    const update = () => {
        const { mode, user } = store.state;
        badge.textContent = mode === "cloud" ? `☁ ${user?.email ?? "nuvem"}` : "Modo local";
        badge.title = mode === "cloud" ? "Dados sincronizados com o Supabase" : "Dados salvos apenas neste navegador";
        let debtors = 0;
        for (const b of store.derived.balances.values()) if (b.balance > 0) debtors++;
        debtBadge.textContent = debtors;
        debtBadge.hidden = debtors === 0;
    };
    store.subscribe(update);
    update();
}

async function start(repo) {
    const store = createStore(repo, {
        onError: error => {
            console.error(error);
            toast(`Falha ao salvar: ${errorMessage(error)}`, "error");
        }
    });
    await store.load();
    showApp();
    setupBadges(store);
    setupRouter(store);
    // Garante que a última alteração da fila/placar seja gravada antes de fechar a aba.
    window.addEventListener("pagehide", () => store.flush());
    document.addEventListener("visibilitychange", () => { if (document.hidden) store.flush(); });
}

async function boot() {
    try {
        if (!isCloudConfigured()) {
            await start(createLocalRepo());
            return;
        }
        const client = await getSupabase();
        const { data: { session } } = await client.auth.getSession();
        if (session) {
            await start(createSupabaseRepo(client, session.user));
            return;
        }
        $("#boot").hidden = true;
        $("#auth").hidden = false;
        mountAuthView($("#auth"), client, async newSession => {
            $("#auth").hidden = true;
            $("#boot").hidden = false;
            await start(createSupabaseRepo(client, newSession.user));
        });
    } catch (error) {
        console.error(error);
        $("#boot").textContent = `Não foi possível iniciar: ${errorMessage(error)}`;
        $("#boot").classList.add("boot-error");
    }
}

boot();

// Service worker (instalação como app + abertura offline). Exige HTTPS ou localhost.
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch(error => console.warn("Service worker não registrado", error));
    });
}
