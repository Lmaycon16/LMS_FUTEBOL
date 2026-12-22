import { h, render } from "../ui/dom.js";
import { field } from "../ui/feedback.js";

const AUTH_ERRORS = {
    "Invalid login credentials": "E-mail ou senha incorretos.",
    "Email not confirmed": "Confirme seu e-mail pelo link enviado antes de entrar.",
    "User already registered": "Este e-mail já tem conta. Use “Entrar”."
};

export function mountAuthView(root, client, onSignedIn) {
    const email = h("input", { class: "input", type: "email", autocomplete: "email", required: true, autofocus: true });
    const password = h("input", { class: "input", type: "password", autocomplete: "current-password", minlength: "6", required: true });
    const message = h("div", { class: "form-error", role: "alert", hidden: true });
    const submit = h("button", { class: "btn primary", type: "submit" }, "Entrar");
    const signUp = h("button", { class: "btn ghost", type: "button" }, "Criar conta");

    const show = (text, ok = false) => {
        message.textContent = text;
        message.className = ok ? "form-success" : "form-error";
        message.hidden = false;
    };

    async function run(action) {
        message.hidden = true;
        if (!email.value || password.value.length < 6) {
            show("Informe e-mail e senha (mínimo 6 caracteres).");
            return;
        }
        submit.disabled = signUp.disabled = true;
        try {
            const credentials = { email: email.value.trim(), password: password.value };
            const { data, error } = action === "signup"
                ? await client.auth.signUp(credentials)
                : await client.auth.signInWithPassword(credentials);
            if (error) throw error;
            if (data.session) onSignedIn(data.session);
            else show("Conta criada! Verifique seu e-mail para confirmar e depois entre.", true);
        } catch (error) {
            show(AUTH_ERRORS[error.message] || error.message || "Não foi possível entrar.");
        } finally {
            submit.disabled = signUp.disabled = false;
        }
    }

    const form = h("form", { class: "auth-card panel" },
        h("div", { class: "brand auth-brand" }, h("div", { class: "brand-mark" }, "⚽"), h("h1", {}, "FutPro Manager")),
        h("p", { class: "muted" }, "Entre para acessar sua pelada de qualquer dispositivo."),
        field("E-mail", email),
        field("Senha", password),
        message,
        h("div", { class: "button-row" }, submit, signUp)
    );
    form.addEventListener("submit", event => { event.preventDefault(); run("signin"); });
    signUp.addEventListener("click", () => run("signup"));

    render(root, h("div", { class: "auth-screen" }, form));
}
