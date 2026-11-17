# Processo de desenvolvimento assistido por IA — LeadForge

Este é o processo oficial de trabalho com agentes de IA neste repositório: a
ordem das etapas, o que cada uma entrega e quando parar.

As **regras permanentes de engenharia** (reuso, escopo, tenant, migrations,
segurança, testes, Git) estão em `CLAUDE.md`. A **operação das ferramentas
locais** (Ollama, MCP, limites de cada uma) está em `AGENTS.md`. Aqui não se
repete nenhuma das duas — este documento trata só do **processo**.

---

## Fluxo obrigatório

### 0. Contexto existente

Antes de auditar qualquer coisa, verifique se **já existe auditoria recente**
daquela feature ou módulo — nesta conversa, em `docs/`, ou num relatório
anterior.

Se existir e o código relevante não mudou desde então, **reutilize o
resultado**. Auditoria repetida sem mudança de código é desperdício de tempo e
de tokens, e ainda produz respostas ligeiramente diferentes que confundem o
histórico.

**Como confirmar que o código não mudou** — os dois lados, sempre:

    git log --oneline -5 -- <caminho>    # o que foi commitado desde a auditoria
    git diff -- <caminho>                # mudanças locais ainda não staged
    git diff --staged -- <caminho>       # mudanças já staged, ainda não commitadas

Olhar só o `git log` é insuficiente: uma alteração local não commitada invalida
a auditoria do mesmo jeito que um commit novo, e é justamente a que passa
despercebida. Se qualquer um dos três mostrar movimento no caminho auditado,
trate a auditoria anterior como vencida.

Só siga para a etapa 1 quando não houver auditoria aproveitável.

### 1. Auditoria

**Não altera código.** O objetivo é entender antes de decidir.

Ordem das ferramentas:

1. **`local_search`** — sempre primeiro. Custo zero, segundos, devolve
   `arquivo:linha`. Confie no top-1/top-2.
2. **`local_ask` / `local_digest`** — só quando a leitura direta sairia mais
   cara (acima de ~5 k tokens), e com moderação.

Aplicar o orçamento e fallback do `AGENTS.md`: índice ausente ou geração lenta
não bloqueia a auditoria por leitura direta. Informar quando o Ollama não foi
usado ou quando cobriu apenas parte do material.

**Arquivos muito grandes:** não jogue o arquivo inteiro no agente local.
Localize a função ou o símbolo primeiro (`local_search`, Grep) e leia só o
trecho relevante (`Read` com `offset`/`limit`). Arquivos densos estouram o
timeout do agente local e voltam `fetch failed`. Quando isso acontecer, **não
insista**: leia direto. Perder duas chamadas de 60 s para receber o mesmo erro é
pior que ler o trecho.

Entregue, nesta ordem:

- **fluxo atual** — como funciona hoje, ponta a ponta;
- **arquivos relevantes** — com caminho, agrupados por papel;
- **código reutilizável** — o que já existe e serve;
- **duplicações** — mesma regra escrita em mais de um lugar;
- **lacunas** — o que falta para o objetivo;
- **riscos** — o que pode quebrar ao mexer ali;
- **plano mínimo** — a menor sequência de mudanças que resolve.

### 2. Plano — arquitetura e etapas, documentados

**Toda feature nova é planejada e documentada antes de ser executada.** O
plano é um arquivo `docs/features/Feature-NNN-nome-curto.md`, feito a partir de
`docs/features/_TEMPLATE.md`. Nomenclatura, índice e status estão em
`docs/features/README.md`.

O plano decide, com base na auditoria da etapa 1:

- **a melhor arquitetura dentro da que já existe**: em que área e camada cada
  parte mora (`docs/arquitetura-pastas.md`), com qual stack, e quais
  alternativas foram descartadas;
- **o que é reutilizado**: componentes, módulos de `Back_end/src/lib`,
  schemas e helpers (`docs/padroes-de-reuso.md`), e o que precisa ser
  extraído como peça compartilhada;
- **o que pode ser feito agora** e o que fica para outra feature.

Feature complexa é **dividida em entregas pequenas e independentes**. Cada uma
precisa poder ser implementada, validada e commitada sozinha.

Cada etapa declara:

| Campo | O que responde |
| --- | --- |
| **Objetivo** | o que muda para o usuário ou para o sistema |
| **Arquivos prováveis** | onde a mudança deve cair (hipótese, não contrato) |
| **Regra de negócio** | a regra que a etapa implementa ou preserva |
| **Risco** | o que pode quebrar, e o que observar |
| **Critério de aceite** | como saber que ficou pronto, de forma verificável |

Não implemente tudo de uma vez. Plano aprovado é pré-requisito da etapa 3: o
agente apresenta o plano, o dono aprova (ou ajusta), e o status do arquivo
passa a `Aprovada`.

### 3. Implementação — executar o plano aprovado

Com o plano aprovado, **execute; não replaneje**. A implementação segue as
etapas do arquivo da feature, uma por vez, e atualiza a seção "Andamento" ao
entregar cada uma. Se a execução mostrar que o plano estava errado (um
arquivo que não existe, uma regra que conflita), pare, corrija o plano e
avise antes de seguir por outro caminho.

Aplique a **menor mudança possível** que atende ao critério de aceite.

Ordem obrigatória:

    buscar → entender → reutilizar → alterar → criar somente se necessário

Criar é o último recurso, não o primeiro. Se criar mesmo assim, diga o que foi
encontrado na busca e por que não serviu.

**Não refatore fora do escopo.** Melhoria que você enxergou mas ninguém pediu
vira anotação para depois, não linha no diff desta etapa.

### 4. Validação

Segue **`docs/politica-de-validacao.md`** — fonte única de quando e quanto
validar. Em resumo: testes focados e `git diff` a cada correção; validação
intermediária quando a mudança toca contrato, tipo, Prisma, autenticação ou
dependência; gate em 3 etapas (`make check-rapido` a cada etapa do plano,
`make check-feature` ao fechar uma feature, `make check` ou `make ship`
**uma vez**, com o plano terminado, antes de push/PR); o CI roda no push da
branch, o merge é `make merge PR=N` e a `main` só faz o deploy; mudança só de
documentação dispensa o gate, com justificativa. Pré-requisitos de ambiente, falhas repetidas e a trava de SMTP
estão lá.

### 5. Segurança

Para mudança relevante — qualquer coisa que toque rota, banco, dinheiro ou dado
de cliente — revise conscientemente esta lista antes de seguir. Para login,
2FA, senha, sessão e operação sensível, o padrão detalhado e as lacunas
conhecidas estão em `cybersecurity/padrao-de-seguranca.md`:

- **autenticação** — a rota tem guard explícito?
- **autorização** — o papel certo é exigido?
- **tenant** — a consulta filtra por `tenantId`?
- **space** — filtra por `space`, e o espaço é explícito onde não há cookie?
- **validação backend** — a entrada passa por Zod no servidor?
- **secrets** — nada de segredo em código, log ou commit;
- **logs** — sem dado pessoal nem payload cru de webhook;
- **idempotência** — repetir a operação produz o mesmo resultado?
- **transações** — o que precisa ser tudo-ou-nada está junto?
- **concorrência** — duas execuções simultâneas se atrapalham?
- **exposição pública** — o que ficou acessível sem login?
- **dados financeiros** — o valor é recalculado no servidor?

Não é checklist para preencher no automático: é para percorrer e responder.
Item que não se aplica, diga que não se aplica.

### 6. Revisão do diff

Execute **`make agent-review FILES="<caminhos>"`** para recortes limitados ou
**`local_git_review`** antes de qualquer commit. O comando do projeto aplica o
modelo e orçamento de `scripts/local-agent.config.json`, cache e limite de
saída. Ambos fazem triagem; a revisão final continua com o modelo principal.
Ver `docs/orquestracao-local.md` para roteamento e fallback.

**Diff grande estoura o agente local** (`fetch failed`) — acontece bem antes do
que parece. Quando acontecer, **não repita a chamada completa indefinidamente**.
Divida a revisão:

1. obter localmente `git diff HEAD -- <caminhos>` por **módulo**;
2. reduzir por **arquivo** ou **grupo relacionado** quando necessário;
3. revisar o material selecionado diretamente ou com `local_ask`, quando a
   geração compensar o custo e respeitar o orçamento do `AGENTS.md`.

O `local_git_review` instalado não oferece filtro de caminhos; mudar o `cwd`
não segmenta o diff. Não embutir caminhos/opções no parâmetro `base`.
Arquivos novos não rastreados precisam de leitura explícita. Diff truncado
ou arquivo omitido exige revisão complementar, não aprovação automática.

Depois das partes, faça a **revisão final com o modelo principal**, olhando o
conjunto: coerência entre as partes, efeito cruzado, o que só aparece quando se
vê o diff inteiro. O agente local revisa trechos; a decisão sobre o todo é do
modelo principal.

Se a revisão local não puder ser feita de jeito nenhum, diga isso no relatório —
"revisão manual, `local_git_review` indisponível" — em vez de omitir a etapa.

### 7. Descoberta inesperada

Se, durante a feature, aparecer um problema importante **fora do escopo**:

**Não corrija silenciosamente.** Uma correção não pedida dentro de um diff de
feature esconde as duas coisas: a feature fica confusa de revisar, e a correção
passa sem a atenção que merecia.

Interrompa a implementação e crie uma **microfase** com identificação própria,
derivada da etapa em que o problema apareceu:

    Feature-007.2B — corrigir inconsistência descoberta

A microfase tem o mesmo rito das outras: objetivo, risco, critério de aceite,
validação e commit próprios. Ela entra na tabela de etapas e no "Andamento"
do plano da feature. Se for independente da feature, vira um plano novo
(`Feature-NNN`) em vez de microfase.

**Quando resolver antes de continuar:** se o problema bloqueia a feature ou a
coloca em risco (dado incorreto, cálculo errado, brecha de segurança), resolva a
microfase primeiro. Se for independente, registre e siga — a feature em curso
termina antes.

### 8. Git

Somente **após a validação da etapa 4** e a revisão da etapa 6.

Nunca:

- push direto em `main`/`master`;
- `--force`;
- `--no-verify` ou qualquer bypass de hook;
- commit com teste crítico falhando;
- commit de secrets.

Trabalhe em branch e use o processo do Makefile:

    make ship     # roda a verificação completa; passando, pede a mensagem e envia

O `ship` recusa rodar em `main`/`master` — é proteção, não obstáculo. Crie a
branch antes, com o identificador da feature:

    git checkout -b feat/feature-007-importacao-clientes

**Sem `git worktree`.** O trabalho acontece na pasta principal do repositório,
uma branch por vez. Para trocar de frente com trabalho em andamento, faça um
commit WIP na branch atual (ou `git stash push -u -m "<tag>"`) antes do
`checkout`. Não crie pastas em `.worktrees/`.

---

## Padrão dos prompts

As regras permanentes já estão em `CLAUDE.md` e `AGENTS.md`, e são carregadas
automaticamente. **Não as repita no prompt** — repetir gasta contexto e não
muda o comportamento.

Cada prompt de feature contém somente:

0. **ferramenta e modelo** — cabeçalho `Ferramenta: … / Modelo: …`, escolhidos
   pela tabela de `AGENTS.md` ("Qual agente e modelo"), e o identificador
   (`Feature-NNN`, etapa) quando o plano já existir;
1. **objetivo** — o que se quer alcançar;
2. **escopo** — o que entra e o que fica de fora;
3. **regra específica** — a regra de negócio própria desta feature;
4. **restrições** — o que não pode acontecer;
5. **critérios de aceite** — como validar.

Meta aproximada: **100–250 palavras**. Prompt maior que isso costuma ser sinal
de que a feature deveria estar dividida (etapa 2), não de que faltava
explicação.

Não descreva a arquitetura no prompt: ela está em `docs/architecture.md`.

---

## Regra para código existente

**Arquivo grande não é motivo para quebrar arquivo.** Contagem de linhas não é
diagnóstico. Um repositório de domínio coeso com 1.200 linhas pode estar
perfeitamente saudável.

Refatore somente quando houver **evidência** de:

- **responsabilidades misturadas** — o arquivo faz coisas que mudam por razões
  diferentes;
- **duplicação** — a mesma regra escrita em mais de um lugar;
- **alto acoplamento** — mudar aqui obriga a mudar em cadeia lá;
- **baixa testabilidade** — não dá para testar a regra sem subir meio sistema;
- **risco recorrente de regressão** — aquele trecho quebra de novo e de novo.

Sem evidência, mantenha. E mesmo com evidência, a refatoração é uma **etapa
própria** (seção 2), nunca um acréscimo silencioso ao diff de uma feature.

---

## Relatório final de cada etapa

Toda etapa termina com este formato curto — sem narrativa, sem repetir o que já
foi dito durante o trabalho:

    FEITO
    REUTILIZADO
    ALTERADO
    TESTADO
    SEGURANÇA
    PENDÊNCIAS

O que cada campo carrega:

| Campo | Conteúdo |
| --- | --- |
| **FEITO** | o que a etapa entregou, em uma linha por item |
| **REUTILIZADO** | o que já existia e foi aproveitado em vez de recriado |
| **ALTERADO** | arquivos tocados, com o motivo de cada um |
| **TESTADO** | nível de validação aplicado e por quê, o que rodou e o resultado real — inclusive o que falhou |
| **SEGURANÇA** | itens da seção 5 revisados, e o que não se aplicava |
| **PENDÊNCIAS** | o que ficou em aberto, microfases criadas, riscos remanescentes |

`TESTADO` relata o que aconteceu de fato. Teste que não rodou não vira "ok"; se
algo falhou, o relatório mostra a falha.

---

**Princípio: auditar apenas o necessário, reutilizar o existente e entregar uma mudança validável por vez.**
