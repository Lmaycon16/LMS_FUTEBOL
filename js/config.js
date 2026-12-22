// Configuração do Supabase.
// Preencha com os dados de Project Settings → API no painel do Supabase.
// A "anon key" é pública por natureza: a segurança vem das políticas RLS (supabase/schema.sql).
// Deixe em branco para usar o modo local (dados apenas neste navegador).
export const SUPABASE_URL = "https://kmdtojutipnispczzahk.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_NGUsv27E9PVfenfcflZAbw_ljnMKtg4";

export const isCloudConfigured = () => Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
