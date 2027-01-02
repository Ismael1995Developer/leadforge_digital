# Bugs — protocolo de análise e registro

**Leitura obrigatória para qualquer IA ou pessoa** antes de investigar ou
corrigir um defeito: erro relatado pelo usuário, teste vermelho, CI quebrado,
comportamento diferente do esperado em produção.

O objetivo é corrigir a **causa**, com um teste que prova a correção, sem
esconder o problema e sem misturar a correção com outra entrega.

## Regras que não mudam

1. **Reproduzir antes de corrigir.** Sem reprodução, o que existe é uma
   hipótese, e o registro diz isso. Correção "no escuro" só com aval do dono.
2. **O teste que reproduz o bug vem junto da correção** (`CLAUDE.md`,
   "Testes"). Ele falha antes e passa depois, e o relatório mostra os dois.
3. **Causa raiz, não sintoma.** Tirar o `throw`, engolir o erro, aumentar
   `testTimeout`, marcar `.skip`, apagar a asserção ou reexecutar até passar
   **não é correção**.
4. **Menor correção possível.** Melhoria vista no caminho vira anotação, não
   linha no diff (`docs/engineering-workflow.md`, etapa 7).
5. **Dados gravados são preservados.** Se o bug corrompeu registros, o reparo
   é etapa separada, com script revisado e aprovação do dono. Nunca "limpar" o
   banco para o teste passar.
6. **Bug de segurança** segue também o `cybersecurity/padrao-de-seguranca.md`
   e ganha um `SEC-NNN`. Detalhes sensíveis (como explorar) não vão para
   issue pública nem para PR.

## Protocolo de análise

### 1. Entender o relato

- O que se esperava, o que aconteceu, onde (tela, rota, cron, webhook), em
  qual espaço e tenant, desde quando.
- Em produção, primeiro descarte o cache do navegador: peça `Ctrl+Shift+R` e
  confira a resposta da API antes de diagnosticar o código.

### 2. Classificar

| Tipo | Como reconhecer |
| --- | --- |
| **Regressão** | Funcionava; `git log`/`git bisect` aponta o commit que quebrou |
| **Defeito antigo** | Nunca funcionou nesse caso; não depende da branch atual |
| **Intermitente (flake)** | Passa isolado e falha só às vezes ou sob carga; exige prova de que não é regressão |
| **Ambiente** | Banco de teste parado ou errado, variável faltando, disco cheio, processo travando arquivo; o código está certo |
| **Dado** | O código está certo e o registro gravado está inconsistente |

O registro só é classificado como "ambiente" com evidência. Erro em massa de
conexão (`PrismaClientInitializationError`) costuma ser o Postgres de teste
parado; teste rodando sem `TEST_DATABASE_URL` de um banco `_test`/`_ci` é
barrado por `test/guard-database.ts`, e esse guard não pode ser contornado.

### 3. Gravidade

| Nível | Critério | Tratamento |
| --- | --- | --- |
| **S1, crítico** | Dinheiro errado, dado de cliente exposto, brecha de segurança, perda de dado, produção fora | Para tudo; corrigir antes de qualquer feature |
| **S2, alto** | Fluxo principal quebrado sem contorno (aceite, cobrança, login, envio) | Próxima entrega |
| **S3, médio** | Funciona com contorno, ou atinge caso raro | Entra no planejamento |
| **S4, baixo** | Visual, texto, incômodo | Quando a tela for tocada |

### 4. Isolar a causa

- Rastrear o caminho entrada → guard → validação → regra → persistência →
  efeitos colaterais → resposta, com `arquivo:linha`.
- Separar o **fato observado** (log, teste, consulta) da **hipótese**. A
  hipótese só vira causa quando um teste ou uma reprodução a confirma.
- Verificar os suspeitos de sempre neste sistema: filtro de `tenantId`/`space`
  ausente ou com o espaço padrão por omissão; corrida entre duas execuções
  (duplo clique, webhook repetido); `NOT` sobre coluna nula no Postgres
  descartando linhas; fuso horário e virada de mês ou de ano; efeito colateral
  que lança e derruba a ação principal; mock que vaza entre testes.

### 5. Corrigir e provar

1. Escrever o teste que reproduz, vê-lo falhar.
2. Aplicar a menor correção na camada certa (regra em `Back_end/src/lib`,
   nunca só na tela).
3. Rodar o teste focado e os vizinhos; validar no nível de
   `docs/politica-de-validacao.md`.
4. Procurar o mesmo defeito em código irmão (`rg` pelo padrão). Encontrou:
   registrar e decidir com o dono se entra nesta correção.

### 6. Relatar

Usar o formato curto do `docs/engineering-workflow.md` (FEITO, REUTILIZADO,
ALTERADO, TESTADO, SEGURANÇA, PENDÊNCIAS), acrescentando **causa raiz** e
**como foi reproduzido**.

## Quando registrar em arquivo

Correção simples, reproduzida e resolvida na mesma entrega dispensa arquivo:
o commit e o PR bastam. Abra `Bug-NNN-nome-curto.md` quando:

- é S1 ou S2;
- ficou aberto (não corrigido, só contornado, ou intermitente sem causa);
- precisou de investigação que alguém vai querer reler;
- envolve dado corrompido ou reparo em produção.

## Nomenclatura

    Bug-NNN-nome-curto.md

Mesmas regras de `docs/features/README.md`: três dígitos, sequencial, nunca
reutilizado, nome em kebab-case sem acento. A branch é
`fix/bug-NNN-nome-curto`, o commit é `fix(<dominio>): Bug-NNN …`. Bug que
nasce de uma feature cita o plano dela (`Feature-NNN`).

Status: `Aberto` → `Em análise` → `Corrigido` (ou `Contornado`,
`Não reproduz`, `Não é bug`, sempre com evidência).

## Índice

| Bug | Nome | Gravidade | Status | Branch / PR |
| --- | ---- | --------- | ------ | ----------- |
| [001](Bug-001-env-local-nao-carrega-no-next.md) | `.env` da raiz não carrega no Next local | S3 | Corrigido | `fix/bug-001-env-local-e-mercadopago` |
| [002](Bug-002-mercadopago-integracao.md) | Mercado Pago: webhook sem notificações, limites da Orders API | S1 / S3 | Em análise (3.5 corrigido; webhook com o dono) | #490 |
| [003](Bug-003-checkout-erro-nao-critico-derruba-formulario.md) | Erro não crítico do Brick apagava o formulário (boleto) | S1 | Corrigido | #490 |
| [004](Bug-004-painel-sem-dados-api-nest-inacessivel.md) | Painel sem dados: site em produção sem acesso ao NestJS (`api`) | S1 | Corrigido em produção | `fix/bug-004-painel-sem-dados-api-nest-inacessivel` |
| [005](Bug-005-limite-corpo-api-nest.md) | API Nest recusa corpo JSON acima de 100 kb (sync do WhatsApp parado) | S2 | Corrigido no código | `fix/bug-005-limite-corpo-api` |
| [006](Bug-006-fechamento-lista-404-nada-a-fechar.md) | Lista de fechamentos vazia (404 no Nest) e "Nada a fechar" sem motivo | S2 | Corrigido no código | #503 |
| [007](Bug-007-mercadopago-external-code-30.md) | Mercado Pago recusa a cobrança: `external_code` acima de 30 e `external_reference` acima de 64 | S2 | Corrigido no código | #505 |
| [008](Bug-008-adiar-duplica-recorrente.md) | "Adiar" numa série recorrente duplica as ocorrências seguintes | S2 | Corrigido no código | `fix/bug-008-adiar-duplica-recorrente` |
| [009](Bug-009-abas-espelham-espaco.md) | Abas do mesmo navegador espelham o espaço (gravação no espaço errado) | S2 | Corrigido no código | `fix/bug-009-espaco-por-aba` |
| [010](Bug-010-recorrente-dia-31-deriva.md) | Série recorrente do dia 31 fica presa no dia 28 | S3 | Corrigido no código | `fix/bug-010-recorrente-dia-31` |
| [011](Bug-011-telegram-avisos-producao.md) | Bot de avisos do Telegram configurado, mas sem funcionar em produção | S3 | Causa confirmada (webhook não registrado); registro em produção com o dono | `fix/bug-011-telegram-producao` |
| [012](Bug-012-telegram-perde-mensagem-sem-webhook.md) | Mensagem privada do Telegram se perdia se o webhook falhasse | S2 | Corrigido no código | `feat/feature-010-telegram-qr-conexao` |
| [013](Bug-013-email-verificado-por-default.md) | Conta nova nascia com e-mail confirmado e dois links podiam valer juntos | S2 | Corrigido no código | working tree, sem commit |
| [014](Bug-014-redirect-cadastro-porta-3000.md) | Redirect do cadastro Free ia para a porta 3000 | S3 | Corrigido no código | `feat/feature-013-cadastro-free`, sem commit |
| [015](Bug-015-convite-hub-com-vinculo.md) | Segundo convite do Hub ignorava o vínculo aceito | S3 | Corrigido no código | `feat/feature-013-cadastro-free`, sem commit |
| [016](Bug-016-hub-revisao-e-cancelado.md) | Hub não distinguia a revisão atual nem ocultava cancelado | S3 | Corrigido no código | `feat/feature-013-cadastro-free`, sem commit |
| [017](Bug-017-gate-alcanca-repositorios-aninhados.md) | Gate alcançava repositórios aninhados (ERPs) e o ship os commitaria como gitlink | S2 | Corrigido no código (exclusões + trava) | `feat/feature-013-cadastro-free`, sem commit |
| [018](Bug-018-hub-nao-atualiza-apos-aceite.md) | Hub não atualizava a tela depois do aceite e da decisão | S3 | Corrigido no código | `feat/feature-013-cadastro-free`, sem commit |
| [019](Bug-019-cartao-2fa-ilegivel-no-cadastro.md) | Cartão de 2FA ilegível no painel do cadastro | S3 | Corrigido no código | `feat/feature-013-cadastro-free`, sem commit |
| [020](Bug-020-cadastro-nao-ve-2fa-ativado.md) | Painel do cadastro não via o 2FA recém-ativado | S3 | Corrigido no código | `feat/feature-013-cadastro-free`, sem commit |
| [021](Bug-021-cadastro-alcanca-dados-da-agencia.md) | Conta do cadastro Free alcança dados da agência por repositórios de tenant fixo | S1 | Aberto (latente; flag de cadastro desligada; I.2 mergeada no #526, não publicada; I.3 pendente) | Feature-017, etapa 017.0 |
| [022](Bug-022-closure-auto-restaura-config-apagada.md) | Teste do encerramento automático não restaurava a configuração que apagou (flake de ordem) | S4 | Corrigido no código | `docs/feature-017-roadmap-ciclo-6` |
| [023](Bug-023-faturamento-horas-numero-chamado-sorteado.md) | Número de chamado sorteado colidia no teste de faturamento por horas (flake) | S4 | Corrigido no código | `docs/feature-017-roadmap-ciclo-6` |
| [024](Bug-024-financeiro-panel-teste-corrida-fetch.md) | Teste do FinanceiroPanel corre contra o fetch e falha no CI | S4 | Corrigido no código | `fix/bug-024-financeiro-panel-flake` |
| [025](Bug-025-chat-saas-mensagem-tardia-perdida.md) | Chat SaaS perde mensagem gravada em transação lenta | S3 | Corrigido no código | `feat/feature-022-lancamento-saas-mercadopago` |
| [026](Bug-026-nest-streamablefile-serializado-em-json.md) | Download pelo Nest sai como JSON (`StreamableFile`) | S2 | Corrigido no código (falta publicar a imagem da API) | `fix/bug-026-downloads-binarios` |
| [028](Bug-028-legispro-404-no-site.md) | `/legispro` responde 404 e "Entrar › Legispro" não leva ao login | S2 | Corrigido no código | `fix/bug-028-legispro-404-entrar`, sem commit |
| [029](Bug-029-ci-main-testes-data-e-auth-secret.md) | CI da `main` vermelho após a Feature-033: teste com data vencida e cookie sem `AUTH_SECRET` | S3 | Corrigido no código | `fix/bug-029-ci-main-testes-data-e-auth-secret` |
| [030](Bug-030-webhook-mp-saas-na-rota-da-agencia.md) | Pagamento do SaaS chega pela rota de webhook da agência e vira "Falha crítica"; poll da tela estoura 429 | S2 | Corrigido no código | `fix/bug-030-webhook-mp-repasse-saas` |
| [031](Bug-031-estorno-esconde-motivo-da-recusa.md) | Pedido de estorno recusado mostra só "Não foi possível enviar o pedido agora" (esconde o 2FA) | S3 | Corrigido no código | `feat/feature-036-checkout-legispro` |
| [032](Bug-032-abrir-legispro-endereco-local.md) | "Abrir LegisPro" pode levar a endereço local em produção | S2 | Corrigido no código | `feat/feature-036-checkout-legispro` |
| [033](Bug-033-anuncios-nao-chegam-ao-legispro.md) | Anúncios da Gestão SaaS nunca chegam ao LegisPro (só existem no `/flow`; segmento fixo no Flow) | S3 | Corrigido no código | `fix/bug-033-anuncios-legispro` + legispro `fix/anuncios-leadforge` |
| [034](Bug-034-indicacao-legispro-nunca-converte.md) | Indicação de cadastro do LegisPro nunca converte (conversão procurava só a provisão do Flow) | S3 | Corrigido no código | `feat/feature-038-growth-engine` |
| [035](Bug-035-crescimento-icones-rsc.md) | Gestão SaaS › Crescimento cai em produção: ícone (componente) passado ao `TabBar`, que é de cliente | S2 | Corrigido no código | `fix/bug-035-crescimento-icones-rsc` |
| [036](Bug-036-anuncio-no-ar-fora-da-janela.md) | Anúncio "No ar" não aparece no site: cartão ignorava a janela de datas (agendado/encerrado) | S3 | Corrigido (PR aberto) | `fix/bug-036-anuncio-fora-da-janela` |
| [037](Bug-037-complemento-concorrente-erro-variavel.md) | Teste intermitente: contratação simultânea de complemento devolve QUOTE_MISMATCH ou ADDON_ALREADY_CONTRACTED (uma contratação nos dois casos) | S4 | Corrigido (opção B) | `fix/bug-037-complemento-concorrente` |
| [038](Bug-038-financeiro-lista-ignora-mes.md) | A lista do Financeiro ignorava o filtro de mês/ano (só os cartões usavam) | S3 | Corrigido no código | `feat/feature-045-performance-2` |
| [039](Bug-039-estaticos-com-cookie-sem-cache.md) | Imagens do site saem com cookie do NextAuth e o Cloudflare não guarda (BYPASS) | S3 | Corrigido (PR aberto) | `fix/bug-039-estaticos-com-cookie` |
| [040](Bug-040-extra-essencial-recusado-pela-api.md) | Extra no Essencial (e com unidades/cobrança imediata) recusado pela API da oferta | S3 | Corrigido (mergeado) | #610 |
| [042](Bug-042-isencao-com-prazo-nao-vence.md) | Isenção com prazo não vence: depois da data final o cliente segue operando com o plano da isenção | S2 | Corrigido no código | `fix/bug-042-isencao-com-prazo-nao-vence` |
| [043](Bug-043-lista-whatsapp-consultas-por-conversa.md) | Lista do Atendimento fazia 2 consultas por conversa a cada 5 s e deixava o painel lento (rotas e consultas acima de 1 s) | S2 | Corrigido no código | `fix/bug-043-lista-whatsapp-consultas-por-conversa` |
| [044](Bug-044-isencao-ignorada-e-basic-vira-free.md) | Isento recebia cotação, assinatura e cobrança; `plano=basic` virava `plano=free` na URL e o checkout caía em Basic mensal | S1 | Corrigido no código | `fix/bug-044-isencao-plano-credencial-legispro` |
| [045](Bug-045-fila-teste-relogio-1ms.md) | Teste da fila de chamados falha por 1 ms no CI (relógio lido duas vezes) | S4 | Corrigido no código | `fix/bug-045-fila-teste-relogio` |
| [046](Bug-046-crm-diagnostico-teste-empate-updatedat.md) | Teste do diagnóstico comercial falha às vezes: duas submissões com o mesmo `updatedAt` e ordenação sem desempate | S4 | Aberto | — |
| [047](Bug-047-google-legispro-conta-existente.md) | "Continuar com o Google" no LegisPro para no login da LeadForge: a recusa do callback perdia o `next` da ponte | S2 | Corrigido (PR aberto) | `fix/bug-047-google-legispro-conta-existente` |
| [048](Bug-048-renovacao-troca-versao-perde-desconto.md) | Renovação que troca a versão da oferta perdia cupom e crédito | S2 | Corrigido na branch (sem publicação) | `feat/feature-078-convenios` |
| [049](Bug-049-notificacao-cliente-arredondamento-startsat.md) | Notificação do cliente pode não ser lida por até 1 ms depois de criada (teste intermitente) | S4 | Aberto | — |
| [050](Bug-050-flow-sem-produto-500.md) | `/flow` responde 500 para organização sem o LeadForge Flow | S2 | Corrigido no código | `fix/bug-050-flow-sem-produto` |
| [051](Bug-051-recorrencia-duplica-mes-planejado.md) | Recorrência cria cópia no mês que já tem o título, lançado à parte | S2 | Corrigido no código | `fix/bug-051-recorrencia-duplica-mes` |

## Antes deste padrão

Registros anteriores a 2026-10-27, mantidos com o nome original:

- `docs/flake-envio-proposta-2026-09-17.md`
- `docs/flake-monitoramento-2026-09-17.md`
