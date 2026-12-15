# Feature-071 — Service token do Cloudflare Access na API do n8n

| Campo        | Valor                                                     |
| ------------ | --------------------------------------------------------- |
| Status       | Concluída (PR aberto)                                     |
| Área         | Back_end + docs                                           |
| Branch       | `feat/feature-071-n8n-cf-access`                          |
| Criado em    | 2026-12-15                                                |
| Responsável  | dono / Claude                                             |
| Relacionados | `Back_end/src/lib/n8n/client.ts`, `docs/n8n/README.md`    |

## 1. Objetivo

A instância do n8n passou a ficar atrás do Cloudflare Access. As chamadas que
o LeadForge faz à API REST do n8n (aba Automações e teste de conexão em
Configurações) precisam se identificar com um service token do Access, senão
o Cloudflare devolve a tela de login no lugar da API.

## 2. Escopo

- **Entra:** headers `CF-Access-Client-Id` e `CF-Access-Client-Secret` no
  `fetch` de `${baseUrl}/api/v1...` (`api()` em `lib/n8n/client.ts`), lidos de
  `N8N_CF_ACCESS_CLIENT_ID` e `N8N_CF_ACCESS_CLIENT_SECRET`, só quando as duas
  existem; as duas variáveis documentadas no `env.example`, sem valor.
- **Fica de fora:** webhooks (`/webhook/*`): `triggerWebhook` em
  `lib/n8n/client.ts` e `postSigned` em `lib/social-publications/dispatch.ts`
  continuam sem esses headers. Configurar o token pela tela de Configurações
  (cifrado no banco) também fica de fora: o pedido é só por variável de
  ambiente. Deploy e migration: não há.

## 3. Fluxo atual

`listWorkflows`, `recentExecutions` e `testN8nConnection` →
`api()` (`lib/n8n/client.ts`) → `fetch` com `X-N8N-API-KEY`. Os webhooks usam
`fetch` próprio em `triggerWebhook` e em `social-publications/dispatch.ts`.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| Ponto único das chamadas à API | `api()` em `lib/n8n/client.ts` | usar: todo `/api/v1` passa por ele |
| Teste com env e fetch simulados | `vi.stubEnv` / `vi.stubGlobal` (padrão de `webhook-url.test.ts`) | usar |

## 5. Arquitetura escolhida

Função privada `cloudflareAccessHeaders()` em `lib/n8n/client.ts`, espalhada
nos headers de `api()`. Nenhuma peça nova fora do módulo.

## 6. Regras de negócio

Os dois headers vão juntos ou nenhum vai (uma variável sozinha não envia nada).

## 7. Dados e migrations

Não se aplica.

## 8. Segurança

- O segredo mora em variável de ambiente; não é logado nem devolvido em
  resposta (`N8nConnectionInfo` não muda).
- Os headers vão só para a `baseUrl` já configurada do n8n, nunca para a URL de
  webhook cadastrada por automação, que é outro destino possível.
- Teste usa valores fictícios.

## 8.1 UX/UI e performance

Não se aplica.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos | Risco | Critério de aceite |
| ----- | -------- | -------- | ----- | ------------------ |
| 071.1 | Headers na API + doc + teste | `lib/n8n/client.ts`, `client.test.ts`, `env.example`, `docs/n8n/README.md` | baixo | com as variáveis os headers vão; sem elas (ou com só uma), não vão; webhook nunca recebe |

## 10. Validação

Teste unitário `Back_end/src/lib/n8n/client.test.ts` (prisma e fetch
simulados; não toca banco). Gate do Makefile antes do PR.

## 11. Riscos e pontos em aberto

- Depois do merge, a FORGE precisa cadastrar as duas variáveis no ambiente de
  produção com o service token criado no Cloudflare.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-12-15 | 071.1 | headers, doc e teste | — | — |
