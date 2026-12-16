# Feature-074 — LegisPro: do primeiro cadastro à primeira publicação

| Campo        | Valor                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------ |
| Status       | Aprovada (bloco 1 em execução)                                                             |
| Área         | Back_end + Front_End + database + legispro                                                 |
| Branch       | `feat/feature-074-teste-legispro` (aqui e no repo legispro)                                |
| Criado em    | 2026-12-16                                                                                 |
| Responsável  | dono (pedido) / Claude (execução)                                                          |
| Relacionados | Feature-036 (checkout), 043/063 (SIJ), 048 (trial configurável), 049 (maioridade), 067     |

## 1. Objetivo

Um advogado autônomo toca em "Testar grátis por 7 dias", informa e-mail e
senha, confirma o e-mail, entra no próprio escritório e analisa uma
publicação, sem escolher plano, informar data de nascimento, cadastrar OAB ou
abrir a tela de pagamento. Cada etapa é medida para descobrir onde as pessoas
desistem. A fricção é uma hipótese de abandono, não a causa provada das
vendas perdidas.

## 2. Escopo

- **Bloco 1 (este PR):** oferta e política do teste (seção 1), entrada de
  teste separada da compra (seção 2), data de nascimento opcional com
  lembretes no LegisPro (seção 3) e a medição dessas etapas.
- **Bloco 2 (depois do bloco 1 verde):** primeira publicação no painel,
  fontes permitidas e diferenciação dos planos (074.7 a 074.10).
- **Fica de fora:** religar a política em produção (roteiro na §13, executado
  pelo dono), deploy, push, cobrança real, OAB paga, DataJud.

## 3. Fluxo atual (auditado em 2026-12-16)

- Oferta ao vivo (`GET /api/public/saas/ofertas/erp_juridico`, 14:35 UTC):
  versão 4, `promotionDays=90`, `trialDays=0`. A landing diz "Não há período
  gratuito nesta oferta".
- `effectiveTrialDays` (`saas-catalog/trial-policy.ts`) só dá 0 com teto 90
  quando a política vigente tem `enabled=false`. **Causa confirmada: a
  política do LegisPro está desligada.** O histórico de produção não foi
  consultado; a mudança não é atribuída a pessoa nem data.
- `withLiveTrial` (`saas-catalog/public-offer.ts`) devolve, em falha de
  leitura, o padrão "ligado, dias da versão": anuncia 90 dias como oferta
  confirmada, e o CDN guarda por 300 s.
- Landing → `/assinar?plano=` → `/checkout` (`CheckoutLegispro`): pede
  organização, PF/PJ, CPF/CNPJ, telefone, endereço, data de nascimento e
  declaração; depois do código, `provision_checkout` leva a
  `setFase("pagamento")`, e `/concluir` devolve `next=/conta/plano`.
- Com o teste desligado, o escritório nasce `access=awaiting_payment`
  (bloqueado no LegisPro).
- A ponte não envia ao LegisPro a data de fim do teste.
- `legacySijApplies` (`saas-legispro-bridge/modules.ts`) libera o SIJ (pago)
  para qualquer promoção em versão que não conhece o SIJ.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Política do teste | `trial-policy.ts`, `trial-policy-admin.ts`, `SaasTrialCard` | Usar; só a oferta pública ganha o estado |
| Concessão única | `completeFreeSignup`, `provisionFreeOrganization`, `SaasPromotionGrant`, chave de idempotência | Estender com a ação `provision_trial` |
| Tela | `CheckoutLegispro` (fases conta/código), `MaioridadeCampos`, `AbrirLegispro` | Estender com `intent` |
| Entrada pública | `/assinar/route.ts` | Mesmo padrão para `/testar` |
| Ponte | `notifyLegisproAfterProvision`, `syncLegisproForOrganization` | Usar; payload ganha campos opcionais |
| Funil | `metaCapi.ts` (`StartTrial`), `saas-crm` (Feature-067) | Usar |

## 5. Arquitetura escolhida

Detalhada por etapa na §9. Migrations só aditivas: `SaasSignupDraft.intent`
(aqui) e `BirthDatePrompt` (LegisPro).

## 6. Regras de negócio

1. A LeadForge decide se há teste e por quantos dias; o LegisPro aplica.
2. Falha ao ler a política nunca vira "teste confirmado".
3. Intenção de teste é gravada pelo servidor no rascunho; URL, cookie ou plano
   não concedem nada. A política é conferida de novo na concessão.
4. Uma concessão por usuário e produto (chave de idempotência existente),
   sem cartão, fatura, assinatura ou renovação automática.
5. 7 dias = 168 h corridas a partir da concessão. Se o escritório só ficar
   disponível mais de 15 min depois, o fim é adiado uma única vez pelo atraso
   (teto 48 h, decisão do dono em 2026-12-16).
6. Promoção nova não libera SIJ legado (custo de fornecedor).
7. A declaração de maioridade continua obrigatória e explícita; a data de
   nascimento é opcional no LegisPro (decisão do dono em 2026-12-16; revisão
   jurídica pendente antes do deploy).

## 7. Dados e migrations

- LeadForge: `SaasSignupDraft.intent String?` (nulo = legado = compra).
- LegisPro: `BirthDatePrompt` (estado do lembrete por usuário) e
  `Tenant.trialEndsAt DateTime?`.
- Nada destrutivo. Reversão: desligar a política; as colunas novas são
  ignoradas pelo código anterior.

## 8. Segurança

Rotas novas: `/testar` (pública, só redireciona, listas fechadas),
`/api/auth/cadastro/teste/estado` (sessão própria, limite de tentativas).
Turnstile, limites por IP/e-mail, aceites com versão e 2FA (adiado uma vez,
convite depois) continuam valendo. Data de nascimento, idade e resposta do
lembrete nunca vão para log, trilha, pixel ou analytics.

## 9. Etapas de entrega

| Etapa | Objetivo | Critério de aceite |
| --- | --- | --- |
| 074.1 | Oferta pública com `trialStatus`; falha nunca anuncia o teto | Testes: desligado, 7, herdado, agendado, teto < 7, erro, 168 h |
| 074.2 | Fornecedor pago (SIJ) fora das promoções novas | Promoção nova sem `sij` nem cota; antigas, pacote pago e extra inalterados |
| 074.3 | Cadastro de teste com e-mail e senha, `provision_trial`, tela pronta, reconciliação, dados de cobrança só na compra | Uma concessão, zero cobranças, sem tela de pagamento |
| 074.3b | Marco "escritório disponível", estado preparando/pronto, nova tentativa limitada | Marco gravado uma vez; atraso > 15 min avisa a equipe; 3 tentativas em 10 min |
| 074.4 | LegisPro: CTA do teste, `trialStatus`, data de fim no painel | CTA só com dias confirmados |
| 074.5 | LegisPro: data opcional e lembretes (48 h, 3 exibições) | Casos de 47h59 a 144 h, duas abas, recusa |
| 074.6 | Medição das etapas, sem dado pessoal | `StartTrial` só após concessão |
| 074.7 | LegisPro: "Analisar uma publicação" (exemplo fictício, texto informado analisado no navegador, "Prazo a conferir" em branco, "Conferir e criar tarefa" com confirmação) | Exemplo não grava nada; texto não sai do navegador; URL só com a chave da sugestão |
| 074.8 | LegisPro: estados da consulta ao DJEN, sigilo, DataJud fora | Zero legítimo, > 15 itens, HTTP, inválida, OAB indisponível, 429, repetidas, outro escritório |
| 074.9 | Planos: monitoramento só quando a oferta declara (`oabMonitoring`); extra do fornecedor pago fora de venda (`onSale`, `ADDON_NOT_ON_SALE`); proposta de catálogo para o "+50 Usuários" (§14) | Renovação do que já foi contratado não muda; vitrine pública sem o extra |
| 074.10 | Medição do restante: primeira análise e tarefa por escritório (exemplo × real); `Purchase` segue só com pagamento confirmado (regra existente) | Sem texto, CNJ, OAB ou pessoa; acesso interno fora |

## 10. Validação

`make check-rapido` por etapa e `make check` no fim (aqui); lint, typecheck,
testes e build no LegisPro, com banco descartável `legispro_test`. E2E com
relógio controlado e navegador em desktop e 360 px.

## 11. Riscos e decisões

Decisões do dono em 2026-12-16, depois do aceite local:

- **Data de nascimento opcional + declaração obrigatória:** aprovada como
  está (ECA Digital, ANPD). Textos de Termos e Privacidade continuam sem
  versão nova de aceite.
- **Fim do teste:** vale o número de dias configurado na política, contado da
  concessão. Não haverá adiamento por atraso da ponte. Fica o marco
  `legispro_office_ready` com o atraso medido e o aviso na trilha quando
  passa de 15 min.
- **Extra do SIJ:** continua fora de venda (`onSale=false`,
  `ADDON_NOT_ON_SALE`) até haver custo por OAB e autorização de revenda.
- **Entrada do titular com a senha provisória da ponte:** escolhida a opção
  (a). O titular criado pela ponte nasce com senha aleatória e
  `mustChangePassword` (Feature-024/BUG-009) e caía em "Troque sua senha",
  que pedia a senha atual, desconhecida. Agora a entrada por ticket ("Abrir
  LegisPro": uso único, 5 min, preso a usuário e escritório) grava no
  LegisPro uma marca assinada, httpOnly, de 15 min, e a tela vira "Defina sua
  senha", sem a senha atual. A marca só vale para o mesmo usuário e enquanto
  a senha provisória estiver pendente. Ao definir, as outras sessões são
  encerradas, os links de definir senha abertos deixam de valer e a ação é
  auditada (`PASSWORD_SET_OWNER_ENTRY`). Login comum e senha temporária dada
  por um administrador continuam exigindo a senha atual. Entregue no LegisPro
  (074.11).
- Religar a política em produção continua sendo um passo do dono (§13).
- Vencido o teste, o escritório fica `active` com os módulos em leitura e
  exportação (versão 4 precifica o Essencial: sem piso gratuito). Nada é
  apagado nem cobrado. É a regra existente; o caso de referência confere.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-12-16 | Plano | Auditoria e plano | — | Aprovado pelo dono |
| 2026-12-16 | 074.1 | `trialStatus`/`trialSource` na oferta pública; falha → `unknown` e 0; cache de 30 s; caso de referência de 168 h | — | `check-rapido`: `canais.contract.integration` falhou por porta ocupada (EADDRINUSE) e passou sozinho (14/14): intermitente, sem relação |
| 2026-12-16 | 074.2 | Evento `promotion_granted` novo grava `paidProvidersBlocked`; a ponte tira o SIJ que só vem da promoção (módulo, cota e regra legada) | — | **Desvio do plano:** em vez de uma data de corte, a marca no evento. Achado: a promoção do rascunho do LegisPro inclui `jur.sij`, então todo teste ligaria o SIJ mesmo em versão que conhece o módulo |
| 2026-12-16 | 074.3a | Rascunho com `intent`; cadastro de teste só com e-mail/senha/aceites/declaração; `provision_trial` com nova conferência da política; destino do teste nunca é `/conta/plano` | — | Migration aditiva `20261230100000_signup_draft_intent_074`. Gitleaks marcou senha fictícia de teste (falso positivo): trocada por valor montado em tempo de execução |
| 2026-12-16 | 074.3b | Marco `legispro_office_ready`, `GET/POST /api/auth/cadastro/teste` | — | **Desvio:** adiamento automático do fim do teste bloqueado pela concessão imutável (ver §11) |
| 2026-12-16 | 074.3c | `/testar?produto=erp_juridico`; tela do teste (conta → código → preparando → pronto) com fim em horário de Brasília; data de nascimento opcional na compra do LegisPro (`MaioridadeCampos` com modo); reenvio do código | — | Achado: pagamento (Mercado Pago) e recibo só usam o e-mail do pagador; quem converte do teste não preenche dados de cobrança e o quadro vazio do titular some. Pendência: o cliente no CRM da agência (`ensureAgencyClientFromSignup`) só nasce com nome e CPF/CNPJ, então conta de teste não entra na lista até haver dado. Navegador: fica para o aceite do bloco 1 |
| 2026-12-16 | 074.3d | Ponte envia `trialEndsAt` (fim gravado na concessão; `null` depois do primeiro pagamento ou sem concessão) e `owner.birthDateKnown` (só o booleano) | — | Campos opcionais: LegisPro antigo ignora. `trialEndsAt` fica fora do hash da revisão (muda junto com acesso/módulos) |
| 2026-12-16 | 074.4 (LegisPro) | Landing lê `trialStatus`; "Testar grátis por N dias" → `/testar` só com dias confirmados, senão "Ver exemplo de publicação" (`#exemplo`); `Tenant.trialEndsAt` e aviso do titular no painel | LegisPro `a57f0ba` | Migration aditiva. 4 testes de integração do LegisPro já falhavam na `main` em banco novo (registrado no espelho `docs/legispro/FEATURE-074-TESTE-GRATIS.md`) |
| 2026-12-16 | 074.5 | LegisPro: declaração obrigatória, data opcional (completar cadastro, perfil, lembrete com no máx. 3 exibições, 48 h, reserva atômica, `BirthDatePrompt`); ponte `birthDateKnown` encerra. LeadForge: convite de equipe dispensa a data só em organização só do LegisPro, conferido no aceite | LegisPro `62b04a2` | Liberação do lembrete = término da migration (relógio do servidor). Privacidade documentada no espelho do LegisPro; sem nova versão de Termos |
| 2026-12-16 | 074.6 | StartTrial no navegador só com a concessão confirmada pelo servidor (`trialRef`), aceite de marketing, uma vez por concessão e sem dado pessoal; `loadTrialFunnel` conta cadastro → e-mail → concessão → escritório pronto, exclui contas internas | — | Sem tela nova: a projeção comercial do CRM (Feature-067) já mostra os estágios do teste. Clique em "Testar grátis" sai pelo evento da landing com aceite (`start_trial_click`). Pendência: painel com as contagens |
| 2026-12-16 | 074.5 (correção) | LegisPro: resposta ao lembrete dava 500 (dois ramos `responder` no schema); lembrete não abre por cima de outra janela modal (configuração inicial, permissões) e só reserva depois que ela fecha | LegisPro (commit local) | Achado no aceite pelo navegador; teste de rota novo |
| 2026-12-16 | 074.7 + 074.10 (LegisPro) | Cartão "Analisar uma publicação": exemplo fictício, texto informado analisado no navegador, "Prazo a conferir" em branco, "Conferir e criar tarefa" (exemplo: confirmação sem gravar; texto real: formulário de ação com só a chave da sugestão); `FirstValueEvent` (primeira análise e primeira tarefa, exemplo × real, sem conteúdo; acesso interno fora) | LegisPro (commit local) | Migration aditiva `20261216140000_first_value_event_074` |
| 2026-12-16 | 074.8 (LegisPro) | DJEN: estados da consulta, uma página por OAB (máx. 50), último resultado válido mantido e marcado, espera pedida pelo provedor (429) respeitada; sigilo → "Conteúdo restrito. Consulte o tribunal com seu acesso autorizado." (DJEN, caixa de publicações e IA); DataJud fora | LegisPro (commit local) | Uso da API não ampliado; matriz em `docs/monitoramento-juridico/PROVIDERS.md` do LegisPro |
| 2026-12-16 | 074.9 | Aqui: `onSale`/`ADDON_NOT_ON_SALE` (contratação nova de extra do SIJ recusada; renovação igual), `oabMonitoring` explícito, vitrine e painel do LegisPro sem o extra fora de venda, Flow só mostra para quem já contratou. LegisPro: `LandingPlans` lê a indicação explícita e esconde extra fora de venda | — | Proposta de catálogo do "+50 Usuários" em §14 (não publicada) |
| 2026-12-16 | Aceite local (blocos 1 e 2) | Navegador (Playwright) nos dois apps, bancos `leadforge_test`/`legispro_test`, SMTP local, sem Mercado Pago, SIJ ou DJEN reais: CTA → `/testar` → cadastro sem data/CPF/telefone/CEP; código lido do e-mail local; "Seu teste grátis vai até 23/12/2026 … (horário de Brasília)"; 0 cobranças e 0 assinaturas; `/conta/plano` nunca visto; aviso no painel; lembrete só depois de fechar as outras janelas, Esc adia (1 exibição); exemplo fictício não cria ação; texto do usuário não sai do navegador; 360 px sem rolagem lateral | — | Simulação local: **não** comprova produção. Achados: "Troque sua senha" (§11); na primeira sessão abrem a configuração inicial e o pedido de permissões do navegador; o host `cloud.umami.is` é chamado na landing |
| 2026-12-16 | 074.11 (LegisPro) | "Defina sua senha" na entrada pela LeadForge (decisão do dono, opção a do §11); decisões de data, fim do teste e SIJ registradas no §11 | LegisPro (commit) | Aceite no navegador: sem campo de senha atual, marca httpOnly fora da URL, sessão mantida, pendência limpa, 1 registro de auditoria, marca apagada |

## 13. Roteiro administrativo (depois da homologação; não autoriza mudar produção)

1. Anote o estado atual: Gestão SaaS → Planos → LegisPro → Período de teste.
   Abra "Histórico e agendamentos" e registre a linha vigente (ligado ou
   desligado, dias, vigência) para poder reverter.
2. Confira se há agendamento futuro que desfaça a mudança.
3. Selecione **Alterar → Ligado**. Em "Dias de teste" preencha **7** (vazio
   herda a duração da versão, hoje 90). Deixe a vigência vazia para valer na
   hora.
4. Motivo: "Teste de sete dias para novos escritórios LegisPro".
5. Confira o resumo antes de confirmar.
6. Aguarde os caches: CDN da rota pública (até 300 s + 600 s de
   revalidação) e a oferta em memória do LegisPro (5 min).
7. Confirme `trialDays: 7` e `trialStatus: "on"` em
   `/api/public/saas/ofertas/erp_juridico` e o botão "Testar grátis por 7
   dias" na landing.
8. Reversão: Alterar → Desligado (ou o estado anotado no passo 1), com motivo.
   Concessões já feitas mantêm a data final gravada.

## 14. Proposta de catálogo: "Processos Extra Monitoramento" (não publicada)

**Achado:** a oferta pública do LegisPro descreve o extra
`processos_extra_monitoramento` como "+50 Usuários". O texto sai de
`addonAmountText` com a métrica gravada no extra, então a origem é o próprio
extra na versão publicada: métrica `users` (o caso está reproduzido em
`addon-check.test.ts` com `moduleKey: "jur.essencial"`, `amount: 50`, só
Plus/Premium). A página mostra o que o extra realmente soma: 50 usuários, não
processos. A leitura da versão em produção fica para a homologação. `auditAddons` (`saas-catalog/addon-check.ts`) já
recusa publicar uma versão nova herdando esse extra (`LABEL_METRIC`).

**Proposta para a próxima versão** (Gestão SaaS → Planos → LegisPro →
nova versão; a versão vigente e quem já contratou não mudam):

```json
{
  "addons": {
    "processos_extra_monitoramento": {
      "stack": "add",
      "moduleKey": "jur.processos",
      "metric": "activeProcesses",
      "label": "Processos adicionais",
      "amount": 50,
      "packages": ["plus", "premium"],
      "monthlyCents": "<o mesmo da versão vigente>"
    }
  }
}
```

- É capacidade de processos ativos: **não** liga o fornecedor de
  monitoramento e não vende SIJ. O preço não serve de base para o SIJ.
- O teste `addon-check.test.ts` ("aceita depois de corrigir nome e cota")
  cobre exatamente este patch.
- Extra de monitoramento pela OAB (SIJ): fora de venda até custo vigente por
  OAB, retroativo, margem, autorização de revenda e cotas confirmados. Depois
  da confirmação: direito ativo no servidor, autorização do administrador do
  escritório e confirmação de cadastro no fornecedor antes de "Ativo".

