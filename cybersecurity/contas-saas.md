# Contas e autenticação do cadastro SaaS

Prepara o Ciclo 3 (cadastro Free público). O cadastro público, o Client Hub e a cobrança SaaS continuam fechados. Em 2026-11-05 o código passou a ter verificação de e-mail, aviso de senha, 2FA de desativação e exigência de 2FA nas rotas de Master. O comportamento vigente continua em `padrao-de-seguranca.md`.

Conferido no código em 2026-11-05. O que não foi medido em execução está **PENDENTE DE VALIDAÇÃO**.

| Marca                     | Significado                                      |
| ------------------------- | ------------------------------------------------ |
| **EXISTENTE**             | O código citado já faz isso                      |
| **PROPOSTO**              | Requisito do Ciclo 3; ainda não há fluxo público |
| **PENDENTE DE VALIDAÇÃO** | Hipótese não medida nesta leitura                |
| **DECISÃO PENDENTE**      | Só o proprietário fecha                          |

## O que já protege a conta

| Controle                                                                                                                               | Estado                                                            | Onde                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Login humano com a mesma recusa para usuário inexistente, inativo, senha errada e 2FA errado                                           | **EXISTENTE**                                                     | `recusar()` em `Front_End/src/auth.ts`                                       |
| 8 tentativas de login por e-mail a cada 15 min, no Postgres; Turnstile no formulário                                                   | **EXISTENTE**                                                     | `consumeSharedRateLimit` e `verifyTurnstile` em `Front_End/src/auth.ts`      |
| Rate limit em memória nas rotas fora da conta                                                                                          | Residual da SEC-004                                               | `Back_end/src/lib/rate-limit.ts`                                             |
| Redefinição: resposta genérica; 5 pedidos por IP a cada 15 min; 3 por e-mail a cada hora, sem mudar a resposta quando o e-mail estoura | **EXISTENTE**                                                     | `Front_End/src/app/api/auth/recuperar/route.ts`                              |
| Token de redefinição: 32 bytes, só SHA-256 no banco, 1 hora, consumo atômico                                                           | **EXISTENTE**                                                     | `Back_end/src/lib/auth/reset.ts`                                             |
| Senha nova com bcrypt (custo 12) e mínimo de 8 no reset e no cadastro interno                                                          | **EXISTENTE** desde 2026-11-05                                    | `password-policy.ts`, `usuarios/validation.ts`, `redefinir/route.ts`         |
| Troca por link revoga as sessões anteriores via `sessionsValidFrom`                                                                    | **EXISTENTE**                                                     | a mesma rota; releitura do JWT em até 60 s (`REVOCATION_CACHE_MS`)           |
| TOTP cifrado, janela de ±30 s, ativação só com código válido, 8 backups com hash e uso único                                           | **EXISTENTE**                                                     | `Back_end/src/lib/2fa/service.ts`, `api/painel/conta/2fa/enable`             |
| Desativar o próprio 2FA exige senha e TOTP ou backup                                                                                   | **EXISTENTE** desde 2026-11-05                                    | `api/painel/conta/2fa/disable/route.ts`                                      |
| Rotas de Master exigem 2FA ativo; admin antigo e colaborador continuam opcionais                                                       | Parcial; SEC-002 e D23 seguem abertas                             | `requireMasterAdmin` em `Back_end/src/lib/auth-guard.ts`                     |
| Verificação de posse do e-mail por link de uso único                                                                                   | **EXISTENTE** como mecanismo; o formulário público não foi aberto | `email-verification.ts`, `api/auth/verificar-email`                          |
| Aviso depois que a senha mudou, sem link e sem senha                                                                                   | **EXISTENTE** desde 2026-11-05                                    | `account-notices.ts`, chamado por `redefinir/route.ts`                       |
| Cadastro público de organização                                                                                                        | Não existe                                                        | jornada em `docs/planning/saas-ecosystem/18-jornadas-e-fluxos.md`            |
| Concessão Free + promoção, idempotente, sem fatura e sem tenant                                                                        | **EXISTENTE** como função de biblioteca, sem rota pública         | `provisionFreeOrganization` em `Back_end/src/lib/saas-catalog/repository.ts` |

O cookie de sessão está explícito em `sessionCookieOptions` (`Front_End/src/auth.config.ts`): `httpOnly`, `sameSite: lax`, `path: /`. O nome ganha o prefixo `__Secure-` e `secure: true` quando `AUTH_URL` ou `NEXTAUTH_URL` começa com `https`. Em HTTP local o nome continua `authjs.session-token`. Não há token CSRF próprio em `/api/auth/recuperar`. Com `SameSite=Lax`, um POST vindo de outro site não leva o cookie; isso não foi ensaiado no navegador.

A resposta de `/api/auth/recuperar` é genérica, mas o ramo que encontra o usuário ainda envia e-mail. A diferença de tempo entre "existe" e "não existe" está **PENDENTE DE VALIDAÇÃO**. Não é, por esta leitura, uma enumeração comprovada.

Ao emitir um token novo de redefinição, os anteriores ainda não usados daquele usuário são marcados como usados na mesma gravação (`createResetToken`). O consumo de um também marca os demais.

## Verificação de e-mail — mecanismo no código

O formulário público do Ciclo 3 continua **PROPOSTO**. O que já existe:

Canal único na primeira entrega: **link**. Código numérico só se a feature trocar o link por código. Os dois canais juntos ficam fora.

| Regra    | Critério                                                                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Segredo  | 32 bytes aleatórios. O banco guarda só o SHA-256, no mesmo espírito de `PasswordResetToken`                                                      |
| Validade | 24 horas                                                                                                                                         |
| Uso      | Um consumo atômico. O segundo uso do mesmo link falha sem novo efeito                                                                            |
| Reenvio  | No máximo 3 por e-mail a cada hora e 5 por IP a cada 15 min. Resposta sempre genérica. O envio novo invalida o token anterior                    |
| Abuso    | Turnstile no formulário público, já usado no login. O limite não pode ser só a memória do processo quando houver mais de uma instância (SEC-004) |
| Log      | Sem link, token, código ou e-mail completo                                                                                                       |

Até a confirmação, a conta pode existir só para a tela "confirme seu e-mail". Não chama `provisionFreeOrganization`, não abre promoção, não convida outra pessoa e não mostra dado de organização.

Conta criada pelo admin no painel grava `emailVerifiedAt` na aplicação. O banco não tem default desde a migration `20261105133000`: um insert sem a data nasce sem confirmação. O backfill das contas antigas (`createdAt`) permanece. Login com `emailVerifiedAt` nulo recebe a mesma recusa genérica dos outros erros. Exigir confirmação das contas já existentes é **DECISÃO PENDENTE** e não foi ativada. A confirmação não chama `provisionFreeOrganization`. Dois pedidos simultâneos do mesmo usuário travam a linha do usuário e deixam um único link válido.

## Recuperação de senha

O fluxo "Esqueci minha senha" **já existe** (`/recuperar-senha` → `/api/auth/recuperar` → `/redefinir-senha`). O Ciclo 3 reutiliza esse caminho para a conta nova. Não cria um segundo reset.

| Regra                                                                              | Estado                                  |
| ---------------------------------------------------------------------------------- | --------------------------------------- |
| Não revelar se o e-mail existe                                                     | **EXISTENTE**                           |
| Token aleatório, hash, uso único, 1 hora                                           | **EXISTENTE**                           |
| Revogar sessões na troca                                                           | **EXISTENTE** (`sessionsValidFrom`)     |
| Mínimo de 8 caracteres neste fluxo e no cadastro interno                           | **EXISTENTE** desde 2026-11-05          |
| Aviso ao titular depois da troca, sem link e sem token                             | **EXISTENTE** (`notifyPasswordChanged`) |
| Invalidar tokens anteriores ao pedir outro                                         | **EXISTENTE** (`createResetToken`)      |
| Erro de token inválido ou expirado continua genérico ("Link inválido ou expirado") | **EXISTENTE**                           |

A notificação de senha alterada não serve para entrar de novo. Se o envio falhar, a senha nova permanece e a falha vira pendência registrada, sem voltar a senha antiga.

## 2FA — política

O mecanismo TOTP **já existe**. A linha do Master está no código desde 2026-11-05. As demais continuam **PROPOSTO** e a SEC-002 não fecha.

| Conta                                               | Política                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Administrador Master                                | **EXISTENTE.** Obrigatório antes de qualquer ação que use `requireMasterAdmin`. Sem TOTP ativo, a rota responde 403 com "Ative a verificação em duas etapas para continuar." e não devolve catálogo. O login e o cartão de segurança continuam disponíveis para a pessoa ativar o fator. Não há "lembrar depois" nas rotas de Master |
| Cliente do cadastro Free                            | A etapa mostra o autenticador depois do e-mail confirmado. Adiar uma vez é permitido. Adiar não cria organização extra, não empurra os 90 dias e não libera convite, troca de e-mail nem cobrança futura                                                                                                                             |
| Admin antigo do painel e dono com acesso financeiro | Continuam na SEC-002. O prazo para exigir 2FA neles é **DECISÃO PENDENTE**. Este documento não bloqueia a operação atual da agência                                                                                                                                                                                                  |
| Colaborador antigo                                  | Permanece opcional até o proprietário dizer o contrário                                                                                                                                                                                                                                                                              |

Ativação continua exigindo um código válido do app e a entrega única dos 8 códigos de recuperação. O segredo TOTP continua cifrado; depois de ativo, a API não o devolve.

Desativar o próprio 2FA exige senha **e** código TOTP ou de backup, com limite de 8 tentativas a cada 15 minutos por usuário, trilha sem o código e e-mail ao titular. Senha sozinha, código errado e conta sem 2FA recebem a mesma recusa.

Um administrador pode desligar o 2FA de um colaborador do mesmo tenant. A rota recusa quando o alvo é o próprio ator (ele usa a rota da própria conta) e quando o alvo é Master, mesmo que o ator também seja Master. Perda do autenticador do Master não tem API: a recuperação continua fora da aplicação, no banco, sem bypass por esta rota. Cliente que ainda tem um código de backup usa esse código, de uso único.

Tentativas de código no login já caem na mesma recusa genérica do login. O limite novo de ativação e de desativação segue a SEC-001.

## Quando a organização nasce e quando os 90 dias começam

`provisionFreeOrganization` já cria a organização, amarra o produto e grava a promoção na mesma transação. A data final sai da duração congelada no snapshot e de `now` do servidor. A mesma chave de idempotência devolve a organização existente e não abre outra promoção. Versão sem limite aprovado ou sem publicação é recusada. A função não cria fatura, pagamento nem `Tenant`.

O Ciclo 3 **não** chama essa função no submit do formulário.

1. O formulário grava a conta pendente: nome da organização, e-mail, senha e produto escolhido. Ainda não há organização SaaS.
2. A pessoa confirma o e-mail.
3. Configura o TOTP ou registra o adiamento permitido ao cliente.
4. Só então o servidor chama `provisionFreeOrganization` uma vez.
5. Os 90 dias começam no `now` desse passo, não na abertura do formulário e não no envio do e-mail.
6. O primeiro acesso ao dashboard mostra a organização já concedida e a data de fim que o servidor gravou.

A chave de idempotência é derivada no servidor a partir do usuário já verificado e da chave do produto. O browser não escolhe essa chave. Uma chave nova escolhida pelo cliente criaria outra organização e outra promoção: a idempotência atual só evita repetir a **mesma** chave.

Repetir o passo 4 devolve a mesma organização (`created: false`) e não altera `endsAt`.

O documento fiscal não entra no primeiro cadastro. Uma segunda concessão do mesmo produto, para o mesmo documento, não ganha outra promoção: cai no Free sem o pacote. Isso continua **PROPOSTO**, como em `09-seguranca-lgpd.md`.

D6 segue aberta. Nenhuma versão pode ser publicada por este documento. Sem versão publicada e aprovada, o passo 4 falha com a regra já existente e **não** concede os 90 dias.

## Ordem do Ciclo 3

| #   | Jornada                                                               | Pode gravar                                                             |
| --- | --------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1   | Cadastro Free em etapas (produto, nome, e-mail, senha de no mínimo 8) | Conta pendente. Sem organização e sem promoção                          |
| 2   | Verificação de e-mail                                                 | Confirmação do endereço. Sem promoção                                   |
| 3   | Configuração de 2FA, ou adiamento único do cliente                    | Segredo cifrado, ou a marca de adiamento. Sem promoção                  |
| 4   | Criação da organização                                                | `provisionFreeOrganization`, uma vez                                    |
| 5   | Ativação dos 90 dias                                                  | Acontece dentro do passo 4, no mesmo `now`. Não é uma segunda concessão |
| 6   | Primeiro acesso ao dashboard                                          | Leitura da organização e da data de fim                                 |
| 7   | Esqueci minha senha                                                   | Fluxo já existente, mais o aviso da SEC-013                             |

O passo 7 não depende dos anteriores: a conta pendente e a conta já confirmada usam o mesmo pedido genérico.

## Critérios de aceite da feature futura

- E-mail desconhecido e e-mail conhecido recebem a mesma resposta no cadastro, no reenvio e na recuperação.
- Token de verificação e token de senha não aparecem em log, trilha ou mensagem de erro.
- Dois consumos simultâneos do mesmo link: um sucede, o outro não cria efeito.
- Reenvio acima do teto não envia outro e-mail e não revela se a conta existe.
- Submit repetido do formulário não cria duas contas para o mesmo e-mail.
- Chamar a concessão duas vezes para o mesmo usuário e produto não cria segunda organização nem empurra a data de fim.
- Conta sem e-mail confirmado não possui linha de promoção.
- Versão não publicada não concede promoção.
- Master sem 2FA não lê o catálogo administrativo.
- Desativar 2FA sem o segundo fator falha, deixa o fator ligado e registra a tentativa sem o código.
- Troca de senha invalida o JWT anterior e dispara o aviso sem o token.
- Nenhum desses fluxos cria `Invoice`, `Payment` ou altera o teste de 7 dias.

## Testes de segurança esperados

Na feature, com banco `*_test` ou `*_ci`, sem SMTP real:

- recuperação e reenvio não distinguem e-mail cadastrado de e-mail ausente no corpo e no status, salvo o 429 do limite por IP;
- hash no banco difere do valor que iria no e-mail;
- token vencido, token já usado e token truncado falham;
- `sessionsValidFrom` se move na troca de senha;
- `provisionFreeOrganization` com a mesma chave de servidor não duplica a promoção;
- chamada antes da confirmação do e-mail não é exposta por rota pública;
- desativação de 2FA cobre senha certa sem código, código certo sem senha e código de backup já usado.

## Dependências e riscos

| Dependência                                               | Efeito se ignorar                                                                                  |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| SEC-001 no caminho em que o 2FA do master for obrigatório | O master desliga o fator só com a senha                                                            |
| SEC-003 no schema do cadastro novo                        | A conta pública nasce com senha de 6 caracteres                                                    |
| SEC-004                                                   | Residual só nas rotas que ainda usam memória. Cadastro, login e recuperação usam `RateLimitBucket` |
| D6 e versão publicada                                     | Sem isso o passo 4 recusa a concessão. Não contornar com versão rascunho                           |
| Função `provisionFreeOrganization`                        | Reutilizar. Não criar outro gravador de organização                                                |
| Reset já existente                                        | Reutilizar. Não criar outro token de senha                                                         |
| Trial de 7 dias, ERP Jurídico, cobrança                   | Fora do Ciclo 3                                                                                    |

Risco principal: conceder os 90 dias no submit, antes da prova de que o e-mail existe, ou aceitar uma chave de idempotência vinda do browser. Os dois abrem promoção repetida sem cartão.
