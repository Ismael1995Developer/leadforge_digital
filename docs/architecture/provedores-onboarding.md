# Template — onboarding de um provider novo (5B.3.1)

Copie este arquivo para `docs/architecture/provider-<nome>.md` e preencha
**antes** de escrever qualquer adapter. Seção sem resposta = provider ainda
não pode entrar. Nenhum provider real foi escolhido até aqui: este documento
NÃO autoriza adapter, migration nem flag — o adapter real é o 5B.3.2, depois
da escolha do proprietário.

Contexto obrigatório: `docs/architecture/provedores.md` (o que o framework faz
e o que NUNCA faz) e `Back_end/src/lib/provedores/registry.ts` (Bolten e Postiz como
exemplos de fila legada e de pausa interna).

---

## 0. Identificação

- Nome interno (nunca vai ao cliente — white-label):
- Chave no registry = valor de `IntegrationPlatform` (MAIÚSCULAS):
- Recurso comercial vendido (`featureKey` **neutra**, sem o nome do fornecedor;
  ex.: `crm.usuarios`, `site.analytics`):
- Dono do contrato com o fornecedor / contato técnico:

## 1. API

| Pergunta | Resposta |
| --- | --- |
| Documentação oficial (URL, versão, data da leitura) | |
| Host FIXO da API (vai no código do adapter, nunca no banco) | |
| Autenticação (tipo, escopo mínimo, rotação, expiração) | |
| Criar conta/projeto do cliente (PROVISION) existe? Endpoint | |
| Suspender / reativar (SUSPEND / REACTIVATE) existe? Endpoint | |
| Encerrar (CANCEL) existe? É reversível? | |
| Ler o estado da conta (READ_STATUS)? Quais estados devolve | |
| Respostas de erro (formato, códigos) | |

Para cada capability: **API** (a LeadForge executa) ou **MANUAL** (operador,
com texto em `manualInstructions`). Capability inexistente = ausente no
registry (nunca inventar). Sem CANCEL → `cancelFallback: "SUSPEND"` ou
`"NONE"` — decidir com o proprietário.

## 2. Sandbox

- Existe ambiente de teste isolado? Como obter credencial de sandbox:
- O sandbox reproduz suspensão/reativação e erros 429/5xx?
- Sem sandbox: o teste real é SÓ leitura (ver §10); escrita apenas com fake.

## 3. Idempotência

- A API aceita chave de idempotência? Header/campo e janela de validade:
- O framework manda `ProviderOperation.id` como `idempotencyKey`, estável
  entre tentativas. Sem suporte do provider: como provar se uma escrita
  aconteceu (READ_STATUS)? Sem prova → resultado incerto vai ao operador.
- Criar duas vezes a mesma conta é possível? Como detectar duplicata:

## 4. Capabilities e estado

- Tabela final capability → API/MANUAL:
- Estado do ciclo → o que o provider faz (o padrão do framework: TRIAL/ACTIVE/
  GRACE ligado; AWAITING_PAYMENT/READ_ONLY mantém como está; SUSPENDED
  desliga; CANCELLED encerra ou cai no fallback). Alguma exceção? (exige
  decisão do proprietário)
- Premissa de estado de uma conta já vinculada sem histórico (`boundBaseline`):

## 5. Webhook

- O provider envia eventos? Quais, assinatura (algoritmo, segredo), janela de
  tempo, id de evento para replay:
- Regra do framework: rota PRÓPRIA (`api/webhooks/<provider>`), assinatura
  sobre o corpo cru com `timingSafeEqual`, janela e dedupe por id; o webhook
  só registra o estado observado e **nunca** muda o ciclo de vida. Sem webhook
  confiável: não criar rota.

## 6. Rate limit

- Limites (por minuto/hora/dia, por conta ou global):
- Cabeçalho `Retry-After`? Formato:
- O executor respeita `Retry-After` (teto de 1 h), 5 tentativas e para o
  provider após 3 falhas seguidas na rodada. Algo além disso é necessário?

## 7. Account identifier

- O que identifica a conta do cliente (id, slug, e-mail?):
- Formato (regex) para `externalRef.pattern` no registry:
- É único no provider? Pode mudar? Pode ser reaproveitado por outro cliente?
- Migration: valor novo em `IntegrationPlatform` + índice ÚNICO PARCIAL do
  `externalId` da plataforma (uma conta = um cliente).

## 8. Custo

- Modo de cobrança do fornecedor: PER_UNIT_MONTHLY / PER_CLIENT_MONTHLY /
  MONTHLY_FIXED_WITH_CAPACITY (teto e unidade) / MONTHLY_FIXED / ONE_TIME:
- Moeda, câmbio, impostos e data de corte da fatura:
- `offDaysBillable`: conta desligada continua sendo cobrada?
- Custo real: `COMPETENCE_PAYABLE` (a apuração lança uma conta por
  competência, com a ferramenta/categoria) ou `SUBSCRIPTION` (a conta já existe
  no Financeiro — nome exato da ferramenta)? **Nunca os dois** (custo em dobro).
- Sem perfil de custo o provider aparece como "custo não configurado".

## 9. Trial

- O provider tem período gratuito próprio? Ele cobra a LeadForge durante o
  teste do cliente?
- Decisão vigente: custo de provider durante o teste do cliente ENTRA na
  apuração e é marcado (`trialDays`); nada é escondido.
- A conta criada no teste é a mesma do cliente pagante?

## 10. Segredos e smoke test

- Variáveis de ambiente (nomes) — só no servidor, nunca em banco, tela, log,
  auditoria, commit ou teste; documentar em `env.example` sem valor:
- Quem guarda e rotaciona o segredo:
- Smoke test **somente leitura** (script em `scripts/`, como
  `scripts/bolten-smoke.ts`): autentica, lê uma conta conhecida, não escreve
  nada; roda manualmente e o resultado vai neste documento.

## 11. Migrations necessárias

- [ ] Valor em `IntegrationPlatform` (+ índice único parcial do `externalId`)
- [ ] Nada mais é esperado: fila, custo e apuração já são genéricos. Qualquer
      outra migration = PARAR e pedir aprovação.

## 12. Entrada no sistema (ordem)

1. Adapter com `providerFetch` (host fixo, timeout, `redirect: "error"`, erro só
   por código) e testes de contrato com fetch fake — incluindo incerteza
   (5xx/timeout em escrita) e 429.
2. `ProviderDefinition` no registry (capabilities, `manualInstructions`,
   `externalRef`, `featureKeys`, `cost`, `usage`, `credentialConfigured`).
3. `ExternalAddon` inativo com `featureKey` neutra e custo; combo com o add-on
   incluído; página em `content/produtos.ts`; `SitePackage` pela tela.
4. Jornada de teste com fixture (compra → teste → ativo → suspenso → reativado →
   cancelado) e a apuração com o perfil de custo.
5. Prévia `GET /api/painel/provedores/previsao` com o operador.
6. Plataforma em `PROVIDER_OPERATIONS_ENABLED` — decisão do proprietário.
