const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const dateFmt = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });
const weekdayFmt = new Intl.DateTimeFormat("pt-BR", { weekday: "short", day: "2-digit", month: "short" });

export const formatCurrency = value => currency.format(Number(value) || 0);

export function formatClock(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

const toDate = value => (value instanceof Date ? value : new Date(value));
const valid = d => !Number.isNaN(d.getTime());

export const formatDate = value => (valid(toDate(value)) ? dateFmt.format(toDate(value)) : "--");
export const formatTime = value => (valid(toDate(value)) ? timeFmt.format(toDate(value)) : "--:--");
export const formatDayLabel = value => (valid(toDate(value)) ? weekdayFmt.format(toDate(value)) : "--");

/** Aceita "12,50", "12.50", "R$ 1.234,56". */
export function parseMoney(input) {
    if (typeof input === "number") return input;
    let text = String(input ?? "").replace(/[^\d,.-]/g, "");
    if (text.includes(",")) text = text.replace(/\./g, "").replace(",", ".");
    const n = Number(text);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

export const PAYMENT_METHODS = [
    { value: "pix", label: "Pix" },
    { value: "dinheiro", label: "Dinheiro" },
    { value: "cartao", label: "Cartão" },
    { value: "outro", label: "Outro" }
];

export const methodLabel = value => PAYMENT_METHODS.find(m => m.value === value)?.label ?? "—";
