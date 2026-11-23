# Feature-049 — Só maiores de 18: data de nascimento e declaração do ECA Digital

| Campo        | Valor                                                                         |
| ------------ | ----------------------------------------------------------------------------- |
| Status       | Entregue no código (sem commit; `check-feature` verde em 2026-11-23)          |
| Área         | Back_end + Front_End + database + legispro                                    |
| Branch       | `feat/feature-049-maioridade-eca-digital` (+ branch no repo legispro)         |
| Criado em    | 2026-11-23                                                                    |
| Responsável  | dono (pedido) / Claude (execução)                                             |
| Relacionados | Feature-033.C3 (aceite de Termos), 036 (checkout), 048, Lei 15.211/2025 (ECA Digital) |

## 1. Objetivo

Só pessoas com 18 anos completos podem ter conta nos apps (LeadForge/Flow e
LegisPro). Todo usuário informa a data de nascimento e marca uma declaração
de que é maior de idade e conhece o ECA Digital (Lei 15.211/2025). Menor de
18 não consegue concluir o cadastro, aceitar convite nem continuar usando a
conta. O backend decide; o navegador só ajuda.

## 2. Escopo

- **Entra:**
  - cadastro público (`CadastroWizard`) e checkout do LegisPro
    (`CheckoutLegispro`): data de nascimento + checkbox de declaração;
  - aceite de convite de equipe (`acceptMemberInvite`);
  - usuários que já existem (LeadForge e LegisPro): no próximo login, tela
    obrigatória "Complete seu cadastro" (data + declaração) antes de usar;
  - usuários criados dentro do LegisPro pelo escritório e o titular criado
    pela ponte: completam na primeira entrada;
  - versão da declaração gravada com data e hora (evidência).
- **Fica de fora:**
  - verificação documental (selfie, documento, CPF na Receita): não é
    proporcional para software profissional B2B; fica registrada como
    evolução se a regulamentação exigir (§11);
  - login social: não existe hoje (sem Google/OAuth no `Front_End` nem no
    LegisPro), então não há fluxo a cobrir.

## 3. Fluxo atual

- Cadastro: `POST /api/auth/cadastro` (`Front_End/src/app/api/auth/cadastro/route.ts:49`)
  valida com `signupBodySchema` (`Back_end/src/lib/saas-signup/validation.ts:64`):
  nome, PF/PJ, CPF/CNPJ, endereço, Turnstile e aceite de Termos/Privacidade
  (`acceptTerms: z.literal(true)` + versões, `validation.ts:108-116`). Não há
  data de nascimento em nenhum modelo (`schema.prisma` sem `birth`).
- Aceite gravado em `SignupTermsAcceptance` (versões, data, IP truncado,
  user agent); versões em `saas-signup/terms.ts:9-10`.
- Checkout do LegisPro manda `acceptTerms: true` depois do checkbox
  (`Front_End/src/components/checkout/CheckoutLegispro.tsx:315`, `:519`).
- Convite de equipe cria o usuário em `acceptMemberInvite`
  (`Back_end/src/lib/saas-team/invite.ts:181`, `user.create` em `:225`) só
  com nome e senha.
- LegisPro cria usuário em três lugares: titular pela ponte
  (`legispro/src/lib/platform/provision-tenant.ts:123`), equipe do escritório
  (`legispro/src/lib/users/repository.ts:372`) e o Master
  (`legispro/src/lib/platform/bootstrap-master.ts:215`). O login bloqueia só
  `INACTIVE`/`SUSPENDED` (`legispro/src/app/api/auth/login/route.ts:70`,
  `src/lib/auth.ts:196`).

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| --- | --- | --- |
| Evidência de aceite com versão | `SignupTermsAcceptance` + `terms.ts` + `truncateIpForConsent` | **Estender**: coluna da versão da declaração de maioridade |
| Validação do cadastro | `signupBodySchema` | **Estender** com `birthDate` + `adultDeclaration` |
| Calendário comercial (fuso SP) | `saas-billing/calendar.ts` (`commercialDate`) | **Usar** para "hoje" no cálculo da idade |
| Formulários | `CadastroWizard`, `CheckoutLegispro`, componentes de `ui` | **Estender** |
| Convite | `acceptMemberInvite` + `saas-team/validation.ts` | **Estender** |
| Bloqueio de sessão no LegisPro | `getCurrentUser` (`auth.ts:152-196`) | **Estender** (pendência de cadastro) |
| Ponte LegisPro | payload de provisão/entitlements | **Estender** só com "declaração feita em" (sem a data de nascimento) |

Nenhum helper de idade existe hoje (busca por `birth`, `nasc`, `idade`).

## 5. Arquitetura escolhida

- **Regra pura** `Back_end/src/lib/saas-signup/age.ts`:
  `ageOn(birthDate, today)` e `isAdult(...)`, com `today` no fuso
  America/Sao_Paulo. Mesma função copiada no LegisPro (repo separado, não
  importa a LeadForge) com os mesmos casos de teste.
- **Dados:** `User.birthDate DateTime? @db.Date` e
  `User.adultDeclaredAt DateTime?` + `adultDeclarationVersion String?`
  (nullable: legado fica nulo até completar). No LegisPro, as mesmas colunas
  no `User` dele.
- **Constante** `ADULT_DECLARATION_VERSION` em `terms.ts`, ao lado das versões
  dos Termos; texto da declaração num lugar só, importado pelo formulário.
- **Pendência de cadastro:** usuário com `adultDeclaredAt` nulo entra numa
  tela única "Complete seu cadastro" (middleware do `Front_End` e
  `getCurrentUser` do LegisPro), sem acesso ao resto até concluir.
- **Alternativas descartadas:** guardar só um indicador "é maior" (o dono
  pediu a data, e ela permite conferir de novo); pedir CPF para validar idade
  (desproporcional e não comprova idade sem consulta externa); validar só no
  navegador (contornável).

## 6. Regras de negócio

1. Idade em anos completos na data de hoje (fuso de São Paulo). 18 anos
   completos = pode.
2. Quem completa 18 hoje pode. Quem completa amanhã, não.
3. Nascido em 29/02: em ano não bissexto, completa o ano em **01/03**
   (escolha conservadora; ver §11).
4. Data inválida (31/02, texto), futura ou anterior a 1900: recusada.
5. Menor de 18: recusa com a mensagem "Este aplicativo é destinado
   exclusivamente a pessoas com 18 anos ou mais. Não é possível concluir seu
   cadastro." Nada da tentativa é gravado (nem rascunho, nem e-mail, nem a
   data).
6. Checkbox obrigatório, **nunca pré-marcado**: "Declaro, sob minha
   responsabilidade, que tenho 18 anos ou mais e que conheço o Estatuto
   Digital da Criança e do Adolescente (Lei 15.211/2025)." Link para a página
   de Termos. Backend exige `adultDeclaration: true` + versão vigente.
7. Grava: data de nascimento, data/hora da declaração e versão (junto do
   aceite de Termos, com o mesmo IP truncado).
8. Vale para todos os caminhos que criam ou ativam conta: cadastro, checkout,
   convite, usuário criado no LegisPro, titular da ponte.
9. Usuário existente sem declaração: completa no próximo login. Se informar
   idade abaixo de 18, a conta fica bloqueada (dados preservados) e o titular
   da organização é avisado; não é apagada.
10. A data de nascimento não pode ser trocada pelo próprio usuário depois de
    gravada (corrige só pelo suporte/Master, com trilha), para não contornar.
11. A declaração não comprova a idade real: é autodeclaração registrada (ver
    §11).

## 7. Dados e migrations

- LeadForge: migration aditiva em `User` (`birthDate`, `adultDeclaredAt`,
  `adultDeclarationVersion`, todas nulas) e em `SignupTermsAcceptance`
  (`adultDeclarationVersion String?`). Sem backfill: legado completa no login.
- LegisPro: migration aditiva equivalente no `User`.
- Nada destrutivo; nenhum dado gravado muda.

## 8. Segurança

- Validação no backend em todas as rotas (Zod + `isAdult`); o payload alterado
  não passa.
- Data de nascimento é dado pessoal: não vai para log, para a trilha comercial
  nem para a ponte (a ponte manda só "declarado em"). Aparece só para o
  próprio usuário e para o Master.
- Recusa por idade não grava nada (minimização) e responde sem dizer se o
  e-mail já existe.
- Rate limit e Turnstile do cadastro continuam valendo.
- Rota da tela "Complete seu cadastro" exige sessão; não muda papel nem
  senha.

## 8.1 UX/UI e performance

- Campo de data com dia/mês/ano (teclado numérico no celular), mensagem de
  erro clara por caso (inválida, futura, menor de idade).
- Checkbox com texto completo e link; botão de concluir desabilitado até
  marcar, mas a regra vale no servidor.
- Tela "Complete seu cadastro" curta (data + checkbox), no padrão do
  `PanelPage`; estados de carregando, erro e sucesso.
- Sem consulta nova pesada.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| --- | --- | --- | --- | --- |
| 049.1 | `age.ts` + testes (17 anos, 18 hoje, 18 completos, futura, inválida, 29/02) + migration LeadForge | `saas-signup/age.ts`, `schema.prisma`, migration | Baixo | Todos os casos do §6 cobertos |
| 049.2 | Cadastro e checkout: campo, checkbox, validação e gravação | `saas-signup/validation.ts`, `repository.ts`, `terms.ts`, `api/auth/cadastro/route.ts`, `CadastroWizard.tsx`, `CheckoutLegispro.tsx` | Médio | Menor recusado sem gravar; payload alterado recusado; adulto grava data + versão |
| 049.3 | Convite de equipe com a mesma regra | `saas-team/invite.ts`, `validation.ts`, tela do convite | Baixo | Convidado menor não cria conta |
| 049.4 | Legado LeadForge: tela "Complete seu cadastro" no login | `Front_End/src/middleware.ts`, rota e página novas | Médio | Sem declaração não acessa nada além da tela; menor bloqueado |
| 049.5 | LegisPro: colunas, mesma regra, tela de primeira entrada, bloqueio em `getCurrentUser` | repo `legispro` | Médio | Equipe, titular e Master passam pela declaração |
| 049.5B | LegisPro: "Excluir definitivamente" só para usuário desativado (`INACTIVE`/`SUSPENDED`); ativo ou convidado → "Desative o usuário antes de excluir." | `legispro/src/lib/users/repository.ts` (`deleteUser`), `UserManager.tsx`, testes | Baixo | Servidor recusa excluir ativo; botão só habilita para desativado; regras atuais (último gestor, transferir conteúdo, auditoria na transação) mantidas |
| 049.6 | Termos: seção de maioridade e ECA Digital (texto para revisão jurídica) | `Front_End/src/app/politicas/termos/page.tsx`, versão em `terms.ts` | Baixo | Versão nova; quem já aceitou não é afetado no cadastro |

`make check-rapido` por etapa; `make check` no fim. LegisPro com PR próprio.

## 10. Validação

- Unitário: `age.ts` com datas fixas (relógio injetado), inclusive virada de
  dia no fuso de São Paulo.
- Integração: cadastro adulto, menor (nada gravado), data futura/inválida,
  sem checkbox, versão errada, payload alterado direto na API; convite menor;
  legado sem declaração barrado; legado que informa menor fica bloqueado.
- LegisPro: login e sessão com usuário sem declaração.
- Navegador: cadastro, checkout, convite e tela de completar (desktop e
  celular).

## 11. Riscos e pontos em aberto

- **ECA Digital (Lei 15.211/2025), em vigor desde 17/03/2026:** a lei veda a
  autodeclaração como verificação de idade para **conteúdo restrito a 18+** e
  é aplicada pela ANPD (Decreto 12.622/2025). Os apps são software
  profissional (CRM, ERP jurídico), não conteúdo restrito; data de
  nascimento + declaração é a medida proporcional proposta, **mas não é
  verificação confiável de idade**. Um advogado precisa confirmar se os apps
  entram em "acesso provável por crianças e adolescentes" e se é preciso
  algo além.
- Confirmado pelo dono (2026-11-23): 29/02 → 01/03 em ano não bissexto; vale
  também para a equipe interna da agência e para o Master (todo usuário que
  entra no painel completa uma vez; usuário de IA não entra pelo login e fica
  de fora); legado menor fica bloqueado e o titular é avisado, sem exclusão.
- Texto da declaração e dos Termos: revisão jurídica antes de publicar.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-23 | Plano | Auditoria e plano escritos | — | Aprovado pelo dono com as 3 hipóteses |
| 2026-11-23 | 049.1 | `saas-signup/age.ts` (+21 testes: 17 anos, 18 hoje/amanhã, futura, inválida, 29/02, fuso de SP) e migration aditiva `20261210120000_user_adult_declaration_049` (aplicada e conferida só no `leadforge_test`) | — | `check-rapido` verde |
| 2026-11-23 | 049.2 | `adultDeclarationFields` no `signupBodySchema`; rota grava data, declaração e versão; `MaioridadeCampos` (componente único) no `CadastroWizard` e no `CheckoutLegispro` | — | Integração do cadastro: menor/data futura/inválida/sem declaração → 400 e nada gravado. Teste passou a zerar os contadores de tentativa dos IPs fictícios (rodar 3× em 15 min dava 429; problema anterior do teste, não do código) |
| 2026-11-23 | 049.3 | Convite de equipe: schema, rota e `acceptMemberInvite` (confere de novo; menor não grava e o convite segue aberto); `MaioridadeCampos` na página `/convite`. Convite do Hub exige sessão de conta existente → coberto pela 049.4 | — | `check-rapido` verde |
| 2026-11-23 | 049.4 | Legado LeadForge: `auth/adult-gate.ts` (puro; páginas autenticadas → `/conta/completar-cadastro`, APIs → 403, auth/sessão livres; IA nunca pendente), marca `adultPending` no login (senha e ticket do checkout), relida a cada minuto em `session-claims` e na hora no `update()`; `POST /api/auth/maioridade` + `completeAdultDeclaration` (menor: conta desativada, sessões revogadas, data travada, titular — ou Master, sem titular — avisado por notificação idempotente); tela de completar | — | `check-rapido` verde (15 min: o login aciona muita integração); teste de arquitetura rodado à parte |
| 2026-11-23 | 049.5 | LegisPro (branch `feat/feature-049-maioridade-eca-digital` no repo legispro): colunas + migration aditiva, `age.ts` (mesmos casos), `adultPending` em `getCurrentUser` (fora do modo suporte/demo), barrado nos guards de negócio como a senha temporária, layout → `/painel/completar-cadastro`, `POST /api/painel/perfil/maioridade`. Ponte: a LeadForge manda só "declarado em" e a versão do titular (nunca a data), o LegisPro aplica ao criar e converge no titular existente | — | **Desvio:** o LegisPro não tem notificação interna; o aviso ao titular é a conta "Suspensa" na lista de usuários + auditoria `USER_BLOCKED_UNDERAGE` (sem a data). Integração rodada num banco descartável criado e apagado no container (`legispro_tmp_049`). `seo.test.ts` (robots) do LegisPro falha sem relação com a mudança |
| 2026-11-23 | 049.4B | Achado na conferência no navegador: com data de menor, a mensagem aparecia ao SAIR do campo — no meio do clique na caixa de declaração — e empurrava a caixa; o clique se perdia. Agora a mensagem aparece assim que a data é preenchida (LeadForge e LegisPro) | — | Reproduzido com Playwright antes da correção |
| 2026-11-23 | 049.6 | Termos: quadro "Idade mínima: somente maiores de 18 anos" + versão `2026-11-23` | — | Texto para revisão jurídica |
| 2026-11-23 | 049.5B | Microetapa criada a pedido do dono e entregue: `deleteUser` recusa ativo/convidado com 409 "Desative o usuário antes de excluir."; botão só habilita para desativado/suspenso; regras antigas mantidas | — | Mesmo branch do LegisPro da 049.5; 20 testes do repositório verdes |
| 2026-11-23 | Navegador + fechamento | Conferido no Chromium (next start :3100, `leadforge_test`, usuário temporário apagado): cadastro (menor travado com mensagem, adulto libera, caixa desmarcada, 360 px), bloco no checkout do LegisPro, conta antiga levada à tela de completar, API do painel 403 enquanto pendente e liberada depois. `make check-feature` verde | — | Telas do LegisPro (completar e excluir usuário) **não** conferidas no navegador; só testes e typecheck. Falta `make check`, commit e PRs (LeadForge e legispro) |
