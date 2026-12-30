# MAXFLIX TV — Edge Functions em arquivo único (functions-bundle)

Cada `<nome>.ts` é auto-contido: o código de `supabase/functions/<nome>/index.ts`
com os módulos `_shared` embutidos no próprio arquivo, **sem imports relativos**
(só resta o import externo `jsr:@supabase/supabase-js@2`, resolvido pelo Supabase).
Serve para colar inteiro no editor de Edge Functions do dashboard
(nome da função = nome do arquivo sem `.ts`).

Não editar estes arquivos à mão: a fonte é `../supabase/functions/`; ao mudar
lá, regenerar o bundle. Sintaxe conferida nos 12 arquivos (transpile TypeScript,
sem declarações duplicadas, um `Deno.serve` por arquivo).

⚠️ **Nunca importar código principal por URL remota do GitHub** no editor do
Supabase: o deploy falhou em 30/12/2026 com "Failed to bundle the function —
Module not found". `criar-checkout` é **inline de verdade**: a fonte
`../supabase/functions/criar-checkout/index.ts` já é arquivo único (planos +
helpers MP + handler, só `jsr:@supabase/supabase-js@2`) e
`criar-checkout.ts` aqui é cópia idêntica dela — colar o arquivo inteiro no
editor, sem linha de import remoto. Teste de regressão:
`../tests-pagamentos/inline-criar-checkout.test.mjs`.

## Verify JWT e secrets por função

Verify JWT conforme `../supabase/config.toml` (no dashboard: desligar o toggle
"Verify JWT" só nas marcadas **OFF**).

Secrets: `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` são
injetados automaticamente pelo Supabase — **não** criar nem colar esses valores.
A coluna "Secrets a configurar" lista só o que o dono precisa cadastrar em
Edge Functions → Secrets. `PUBLIC_URL` entra em todas (origem do CORS, via
`_shared/plans.ts`); sem ela o CORS cai para `*`, exceto em `criar-checkout`,
onde ela é obrigatória (monta as URLs de retorno do Mercado Pago).

| Função | Verify JWT | Secrets a configurar | Automáticos usados |
|---|---|---|---|
| `admin-financeiro` | ON | `PUBLIC_URL` (recomendado) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |
| `area-adulta` | ON ⚠️ | `PUBLIC_URL` (recomendado) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |
| `catalogo` | ON | `PUBLIC_URL` (recomendado) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |
| `criar-checkout` | ON | `MP_ACCESS_TOKEN`, `MP_MODE`, `MP_LIVE_APPROVED`, `MP_TEST_PAYER_EMAIL` (sandbox), `MP_PUBLIC_KEY` (Public Key da mesma app, cartão SDK), `PUBLIC_URL` (obrigatória) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |
| `demo-material` | **OFF** | `PUBLIC_URL` (recomendado) | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` |
| `entregar-material` | ON | `PUBLIC_URL` (recomendado) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |
| `mp-webhook` | **OFF** | `MP_WEBHOOK_SECRET`, `MP_ACCESS_TOKEN`, `MP_COLLECTOR_ID` (opcional), `PUBLIC_URL` (recomendado) | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` |
| `status-pagamento` | ON | `MP_ACCESS_TOKEN`, `MP_COLLECTOR_ID` (opcional), `PUBLIC_URL` (recomendado) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |
| `subir-lista` | ON | `PUBLIC_URL` (recomendado) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |
| `teste-gratis` | ON | `PUBLIC_URL` (recomendado) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |
| `verificar-canais` | **OFF** | `CHANNEL_CHECK_SECRET` (só p/ cron), `PUBLIC_URL` (recomendado) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |

Notas:

- ⚠️ `area-adulta` **não está no `config.toml`**; ON é o padrão do Supabase e o
  correto aqui (a função exige usuário logado). Vale adicionar
  `[functions.area-adulta] verify_jwt = true` ao `config.toml` para travar isso.
- `mp-webhook` OFF porque quem chama é o Mercado Pago; a proteção é a
  assinatura HMAC com `MP_WEBHOOK_SECRET` + consulta do pagamento na API.
- `demo-material` OFF porque a demonstração de 60s é sem cadastro; o controle
  é sessão por aparelho/canal no servidor.
- `verificar-canais` OFF para o cron chamar com header `x-cron-secret`
  conferido contra `CHANNEL_CHECK_SECRET`; sem esse secret, só admin logado.
- `catalogo` ON mesmo exibindo grade com cadeado para visitante: o frontend
  chama com a anon key (JWT válido no gateway) e a função decide o acesso
  pelo usuário logado, se houver.
- `MP_MODE=sandbox` + token `TEST-...` para teste; produção só com token real
  e `MP_LIVE_APPROVED=true` após validação (trava no código de `criar-checkout`).
- Pix vai pela **Orders API** (`POST /v1/orders`, app Checkout Transparente;
  em `/v1/payments` esse token dá 401 live credentials). Sandbox manda
  `payer.first_name="APRO"` (aprova sozinho). Webhook da aplicação nova:
  tópico **Order (Mercado Pago)** → `.../functions/v1/mp-webhook`; se a
  assinatura dela for outra, trocar `MP_WEBHOOK_SECRET`. Cartão também Orders API com token do SDK (MP_PUBLIC_KEY). ⚠️ Token `APP_USR` da conta real move dinheiro real mesmo com
  `MP_MODE=sandbox` — sandbox exige token da seller de teste.
- Valor esperado de `PUBLIC_URL`: `https://maxtyzz.github.io/maxflix-tv/`.

## Conteúdo de cada bundle

| Arquivo | `_shared` embutido |
|---|---|
| `admin-financeiro.ts` | `plans.ts` |
| `area-adulta.ts` | `plans.ts`, `adult.ts` |
| `catalogo.ts` | `plans.ts` |
| `criar-checkout.ts` | inline na fonte (idêntico a `supabase/functions/criar-checkout/index.ts`) |
| `demo-material.ts` | `plans.ts`, `catalog.ts` |
| `entregar-material.ts` | `plans.ts`, `catalog.ts` |
| `mp-webhook.ts` | `plans.ts`, `payments.ts`, `apply-payment.ts` |
| `status-pagamento.ts` | `plans.ts`, `payments.ts`, `apply-payment.ts` |
| `subir-lista.ts` | `plans.ts`, `catalog.ts` |
| `teste-gratis.ts` | `plans.ts`, `trial.ts` |
| `verificar-canais.ts` | `plans.ts` |
