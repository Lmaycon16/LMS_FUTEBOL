import { h } from "./dom.js";

// ---------- Toasts ----------
export function toast(message, type = "info") {
    const stack = document.getElementById("toasts");
    if (!stack) return;
    const item = h("div", { class: `toast toast-${type}`, role: type === "error" ? "alert" : "status" }, message);
    stack.append(item);
    requestAnimationFrame(() => item.classList.add("show"));
    setTimeout(() => {
        item.classList.remove("show");
        setTimeout(() => item.remove(), 250);
    }, type === "error" ? 5000 : 2800);
}

export const errorMessage = error => error?.message || "Algo deu errado.";

// ---------- Modais ----------
const openStack = [];
let modalSeq = 0;

document.addEventListener("keydown", event => {
    if (event.key === "Escape" && openStack.length) openStack[openStack.length - 1].close();
});

/**
 * openModal({ title, description, body, actions, wide, dismissable })
 * actions: [{ label, variant, onClick(close) -> Promise|void, type }]
 * Se onClick lançar erro, o erro aparece no modal e ele continua aberto.
 */
export function openModal({ title, description, body, actions = [], wide = false, dismissable = true, onClose }) {
    const previousFocus = document.activeElement;
    const titleId = `modal-title-${++modalSeq}`;
    const errorBox = h("div", { class: "form-error", role: "alert", hidden: true });
    let closed = false;

    const buttons = actions.map(action => {
        const btn = h("button", { class: `btn ${action.variant || "ghost"}`, type: action.type || "button" }, action.label);
        btn.addEventListener("click", async event => {
            event.preventDefault();
            if (!action.onClick) return close();
            errorBox.hidden = true;
            buttons.forEach(b => (b.disabled = true));
            try {
                await action.onClick(close);
            } catch (error) {
                errorBox.textContent = errorMessage(error);
                errorBox.hidden = false;
            } finally {
                buttons.forEach(b => (b.disabled = false));
            }
        });
        return btn;
    });

    const card = h("form", { class: `modal-card${wide ? " wide" : ""}`, novalidate: true },
        h("h2", { id: titleId }, title),
        description ? h("p", { class: "modal-desc" }, description) : null,
        body ? h("div", { class: "modal-body" }, body) : null,
        errorBox,
        buttons.length ? h("div", { class: "modal-actions" }, buttons) : null
    );
    // Enter no formulário aciona a última ação (a principal).
    card.addEventListener("submit", event => {
        event.preventDefault();
        buttons[buttons.length - 1]?.click();
    });

    const root = h("div", { class: "modal open", role: "dialog", "aria-modal": "true", "aria-labelledby": titleId }, card);
    if (dismissable) root.addEventListener("mousedown", event => { if (event.target === root) close(); });

    const entry = { close: () => (dismissable ? close() : null) };
    function close() {
        if (closed) return;
        closed = true;
        root.remove();
        openStack.splice(openStack.indexOf(entry), 1);
        previousFocus?.focus?.();
        onClose?.();
    }

    document.body.append(root);
    openStack.push(entry);
    const focusTarget = card.querySelector("[autofocus]") || card.querySelector("input, select, textarea") || buttons[buttons.length - 1];
    focusTarget?.focus();
    return { close, root, card };
}

export function confirmDialog(title, text, { confirmLabel = "Confirmar", danger = true } = {}) {
    return new Promise(resolve => {
        let answered = false;
        openModal({
            title,
            description: text,
            onClose: () => { if (!answered) resolve(false); },
            actions: [
                { label: "Cancelar" },
                { label: confirmLabel, variant: danger ? "danger" : "primary", onClick: close => { answered = true; resolve(true); close(); } }
            ]
        });
    });
}

/** Executa uma ação assíncrona mostrando erro em toast. */
export async function attempt(fn, successMessage) {
    try {
        const result = await fn();
        if (successMessage) toast(successMessage, "success");
        return result;
    } catch (error) {
        console.error(error);
        toast(errorMessage(error), "error");
        return undefined;
    }
}

export function field(label, control, hint) {
    return h("label", { class: "field" },
        h("span", { class: "field-label" }, label),
        control,
        hint ? h("span", { class: "field-hint" }, hint) : null
    );
}
