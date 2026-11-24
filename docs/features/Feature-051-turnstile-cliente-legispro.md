# Feature-051 — Turnstile no cliente do LegisPro (token em /api/crm/track)

| Campo        | Valor                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------ |
| Status       | Entregue no código, PR aberto no repo legispro (sem merge, sem deploy)                     |
| Área         | legispro (cliente + build) — nenhum código do LeadForge muda                               |
| Branch       | `feat/feature-051-turnstile-cliente` (repo legispro); este plano em `docs/feature-051-turnstile-legispro` |
| Criado em    | 2026-11-23                                                                                 |
| Responsável  | dono (pedido) / Claude (execução)                                                          |
| Relacionados | legispro#49; Feature-046.5 (tempo-limite do siteverify); `cybersecurity/padrao-de-seguranca.md` |

## 1. Objetivo

O servidor do LegisPro já exige o Cloudflare Turnstile em `POST /api/crm/track`
quando a origem grava dado pessoal (`form`, `assistant`, `newsletter`), mas o
cliente nunca gerava nem enviava o token e a site key não entrava no build da
imagem. Ligar a ponta do cliente, sem mudar o contrato do servidor.

## 2. Escopo

- **Entra:** helper do widget em modo managed; envio do token pelo `crm-sync`;
  hook que dispara o `source` correto; CSP liberando o Cloudflare; site key no
  Dockerfile e no `docker-publish.yml`; testes.
- **Fica de fora:** deploy, merge, `.env` da VPS (`TURNSTILE_SECRET_KEY` é um
  passo à parte), Turnstile no `BookingForm` (fala com `/api/website/booking`,
  não grava via `/api/crm/track`) e a correção de servidor da seção 11.

## 3. Fluxo atual (antes do PR)

`useBehaviorIntelligence` só gravava no storage e reclassificava; o efeito da
classificação chamava `scheduleCrmSync()` sem `source`, ou seja, `passive`
(`crm-sync.ts`: `source: extras?.source ?? "passive"`). O servidor só checa o
Turnstile para as outras três origens (`route.ts`, `requiresTurnstile`), então
a checagem nunca disparava. `turnstile-client.ts` existia, mas ninguém o
importava. O hook também não é importado por nenhuma página hoje.

## 4. O que já existe e foi reutilizado

| Necessidade | Existente | Decisão |
| ----------- | --------- | ------- |
| Obter token | `getTurnstileToken` (`turnstile-client.ts`) | Estendido (managed, fila, guarda do /painel) |
| Quem exige token | `requiresTurnstile` / `verifyTurnstile` (`turnstile.ts`) | Reutilizado como está; `requiresTurnstile` é pura e serve ao cliente |
| Campo no payload | `TrackRequest.turnstileToken`, `TrackSource` | Reutilizados |
| Ponto único de envio | `flushCrmSync` (`crm-sync.ts`) | Estendido |
| Dependência de teste | Vitest em `environment: node` | `window`/`document` falsos; sem jsdom |

## 5. Arquitetura escolhida

O `crm-sync.ts` decide o token pelo `source`; o hook só informa o `source`.
Envios protegidos fazem flush imediato (não debounce): o efeito da
classificação reagenda o sync como passivo e cancelaria o protegido. O widget
é managed (`appearance: "interaction-only"`): só aparece se o Cloudflare exigir
clique; nesse caso o tempo sobe de 8 s para 60 s. Os callbacks do `render`
(feito uma vez) falam com o pedido atual via um ponteiro de módulo — achado
durante os testes: sem isso o 2º pedido nunca receberia o token. Pedidos andam
em fila porque o widget é único.

Alternativas descartadas: manter `size: "invisible"` (impede o desafio
gerenciado); ler a site key em runtime (no Next é de build).

## 6. Regras de negócio

- `form | assistant | newsletter`: pede token e o envia em `turnstileToken`.
  Sem token (site key ausente, script bloqueado, tempo esgotado) o POST sai
  assim mesmo; o servidor decide.
- `passive` (debounce e beacon de saída): nunca chama o Turnstile.
- Rotas `/painel` e filhas: o helper devolve `undefined` antes de carregar o
  script; nenhum arquivo do painel importa o helper (teste estático).
- Servidor inalterado: sem secret → `not_configured` (libera); com secret e
  sem token → 403 `TURNSTILE_FAILED`.

## 7. Dados e migrations

Não se aplica.

## 8. Segurança

- Site key é pública, mas de build: entra só pelo secret de Actions
  `NEXT_PUBLIC_TURNSTILE_SITE_KEY`; padrão vazio no Dockerfile. A secret do
  servidor (`TURNSTILE_SECRET_KEY`) segue só de runtime, fora do GitHub e do
  build. Nenhuma chave ou token real em código, teste, log ou PR.
- CSP: `https://challenges.cloudflare.com` em `script-src` e `frame-src`
  (sem curinga; produção continua sem `unsafe-eval`).
- Sem log de token nem de payload.

## 8.1 UX/UI e performance

Sem tela nova. O contêiner do widget é criado por DOM no canto inferior
direito e só fica visível se o Cloudflare pedir interação. O script só é
carregado no primeiro pedido protegido, nunca no painel.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos | Critério de aceite |
| ----- | -------- | -------- | ------------------ |
| 051.0 | Este plano | `docs/features/` (LeadForge) | Plano no repo |
| 051.1 | Helper managed + guarda do /painel | `turnstile-client.ts` | Testes do helper |
| 051.2 | `crm-sync` envia o token | `crm-sync.ts` | Token só nas 3 origens |
| 051.3 | Hook dispara o `source` | `useBehaviorIntelligence.ts` | `assistant`/`newsletter`/`form` |
| 051.4 | CSP | `next.config.ts` | Asserts de CSP |
| 051.5 | Site key no build | `Dockerfile`, `docker-publish.yml`, `.env.example` | Build sem a chave passa |
| 051.6 | Testes do servidor | `turnstile.test.ts`, `crm/track/route.test.ts` | 403 nas 3 origens; passive livre |

## 10. Validação

Typecheck, lint, `format:check` e `npm run build` (sem site key) verdes;
`npm test` com 4115 passando. Falham também na `origin/main` limpa:
`seo.test.ts` (robots/GPTBot) e as 3 suítes "banco paralelo". Não conferido no
navegador: nenhuma página usa o hook, então não há fluxo de UI para exercitar.

## 11. Riscos e pontos em aberto

- **PII no sync passivo (aberto, decisão do dono: registrar e corrigir
  depois).** `ingestLead` (`lead-repository.ts`) grava nome, e-mail e telefone
  do `snapshot.providedData` seja qual for o `source`. Um robô pode mandar
  `source: "passive"` com dados pessoais e pular o Turnstile; o sync passivo
  legítimo também os carrega. Correção prevista: descartar PII do snapshot
  quando `passive` (etapa de servidor própria, com teste).
- **Antes de ativar o widget:** o dono cadastra o secret de Actions
  `NEXT_PUBLIC_TURNSTILE_SITE_KEY` no repo legispro e roda o Docker Publish;
  só depois põe `TURNSTILE_SECRET_KEY` no `.env` da VPS (na ordem inversa,
  clientes sem widget levariam 403). O widget no Cloudflare deve ser Managed e
  listar o domínio do LegisPro.
- Sem consumidor: enquanto nenhuma página usar `useBehaviorIntelligence`, nada
  dispara o widget.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-23 | 051.1–051.6 | Código e testes no repo legispro | legispro#49 | Sem merge nem deploy; corrida do 2º pedido achada e corrigida nos testes |
| 2026-11-23 | 051.0 | Este plano | — | — |
