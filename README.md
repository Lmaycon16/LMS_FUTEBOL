# FutPro Manager

Gerenciador de pelada: fila de espera com rodízio automático, placar, cronômetro,
cadastro de jogadores, rateio do custo da partida, controle de quem pagou e
histórico com ranking.

Funciona em dois modos:

- **Local** (padrão): dados salvos só no navegador. Não precisa de conta.
- **Nuvem (Supabase)**: login por e-mail; dados acessíveis de qualquer dispositivo.

## Rodando

Os scripts usam módulos ES, então o app precisa ser aberto por um servidor
(abrir o `index.html` direto pelo explorador de arquivos não funciona).

```bash
npm run dev      # abre em http://localhost:5173
npm test         # testes das regras de negócio e do fluxo completo
```

Alternativa: extensão **Live Server** do VS Code.

Para publicar, basta subir a pasta em qualquer hospedagem estática
(GitHub Pages, Netlify, Vercel, Cloudflare Pages). Não há etapa de build.

## Configurando o Supabase

1. Crie um projeto em [supabase.com](https://supabase.com).
2. No painel, abra **SQL Editor → New query**, cole o conteúdo de
   [`supabase/schema.sql`](supabase/schema.sql) e clique em **Run**.
3. Em **Project Settings → API**, copie a *Project URL* e a *anon public key*
   para [`js/config.js`](js/config.js).
4. Em **Authentication → URL Configuration**, coloque o endereço onde o app
   está publicado (ou `http://localhost:5173` para testes) em *Site URL*.
5. Recarregue o app: aparecerá a tela de login. Use **Criar conta**.

A *anon key* é pública por natureza. Quem protege os dados são as políticas
RLS do `schema.sql`: cada conta só lê e grava os próprios registros.

### Levando os dados locais para a nuvem

Antes de preencher o `config.js`, vá em **Ajustes → Exportar backup**.
Depois de entrar na conta, use **Ajustes → Importar backup** com o arquivo salvo.

Dados da versão antiga (arquivo único) são migrados automaticamente na
primeira abertura em modo local.

## Estrutura

```
index.html               estrutura da página (abas e áreas de cada tela)
css/
  base.css               cores, tipografia, botões, campos
  components.css         painéis, listas, chips, modais, toasts, navegação
  views.css              estilos de cada tela
js/
  main.js                inicialização, login, roteamento por abas
  config.js              credenciais do Supabase (vazio = modo local)
  store.js               estado central e ações (liga regras e dados)
  domain/rules.js        regras puras: fila, rodízio, rateio, saldos, ranking
  data/local-repo.js     persistência no navegador
  data/supabase-repo.js  persistência no Supabase
  data/migrate.js        migração da versão antiga
  ui/                    helpers de DOM, modais e avisos
  views/                 uma tela por arquivo
supabase/schema.sql      tabelas, índices, RLS, view de saldos e função record_match
tests/                   testes (node:test, sem dependências)
```

## Regras de negócio

- **Rodízio**: quem vence fica; o perdedor vai para o fim da fila.
  No empate, se há dois times completos esperando, ambos saem; senão fica quem
  já estava em campo na partida anterior; sem esse critério, ambos saem.
- **Financeiro**: ao encerrar, o custo é rateado (centavos exatos) entre os
  jogadores marcados como "cobrar". Cada cobrança e cada pagamento são
  lançamentos separados; o saldo do jogador é `cobrado − pago`
  (positivo = deve, negativo = crédito). Também há cobranças avulsas
  (mensalidade, bola nova etc.).

## Atalhos

- **Espaço**: iniciar/pausar o cronômetro (na aba Partida).
- **Enter** no campo de nome: adiciona à fila (cadastra se for novo).
