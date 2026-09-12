# Auditoria inicial de engenharia e uso do Ollama

Data: 2026-09-12. Base: `d7c033f`, branch `feat/prospect-enrichment-crm`.
Árvore limpa no início. Escopo: instruções, Skill, validação e envio de código;
não é uma auditoria funcional de todos os módulos da aplicação.

## Fluxo atual e reuso

`AGENTS.md` encaminha para regras em `CLAUDE.md`, mapa em
`docs/architecture.md` e etapas em `docs/engineering-workflow.md`.
`make check` executa `scripts/ship.sh --check`; `make ship` executa o mesmo
script com commit/push. O MCP compartilhado delega buscas e triagem ao Ollama.

As regras e o servidor existentes foram reaproveitados. A nova Skill apenas
organiza sua aplicação; não adiciona dependências, outro motor de análise ou
mudanças na aplicação. O vínculo em `AGENTS.md` exige sua leitura mesmo sem
seleção automática. `skills/list` do Codex confirmou `scope: repo` e
`enabled: true` para `leadforge-engineering`.

## Achados confirmados e melhorias propostas

| Prioridade | Evidência | Condição e impacto | Menor correção proposta / validação |
| --- | --- | --- | --- |
| P1 | `vitest.setup.ts`, ramo sem `TEST_DATABASE_URL`; `docker-compose.dev.yml`, `POSTGRES_DB` | Sem variável explícita, o setup apenas avisa e permite que suítes antigas usem `.env`/`DATABASE_URL`. O banco de desenvolvimento contém dados reais segundo `test/guard-database.ts`. A orientação anterior de apenas subir o Postgres não isolava os testes. | Pré-checagem obrigatória na Skill e instruções (feita). Em etapa de código, migrar suítes antigas para `requireTestDatabaseUrl`, preservando execução independente dos unitários; validar que integração aborta antes de qualquer query quando a variável falta. |
| P1 | `scripts/ship.sh:128-133`, com `set -uo pipefail` na linha 11 | Se `git commit` falhar, por exemplo por hook ou assinatura, o script não verifica seu resultado e continua até `git push`. Pode enviar commits anteriores pendentes e terminar com sucesso apesar da falha do commit pedido. | Interromper explicitamente se staging/commit falharem. Validar em repositório temporário com commit rejeitado e comprovar que push não é chamado. |
| P1 | `scripts/ship.sh:117` | `git add -A` inclui alterações e arquivos novos de outras tarefas numa árvore mista. A listagem posterior não restringe o conteúdo. | Permitir lista explícita de arquivos ou staged previamente revisado. Testar com um arquivo solicitado e outro independente; apenas o solicitado deve entrar. |
| P2 | `scripts/ship.sh:32` e `package.json`, script `format` | `make check` usa `prettier --write .`: uma validação pode alterar arquivos fora do escopo antes de falhar em outra etapa. | Separar a checagem de formatação da correção seletiva, preservando a barreira completa do projeto. Verificar que um arquivo não relacionado permanece idêntico. |
| P3 | `scripts/ship.sh:31,36` e `package.json`, script `build` | Prisma Client é gerado antes do typecheck e novamente pelo build. É trabalho repetido; o custo nesta máquina ainda precisa ser medido. | Medir e, se compensar, reaproveitar a geração dentro do pipeline sem retirar a proteção do build executado sozinho. |

P1 indica risco de publicação/escopo; P2, efeito indesejado do processo; P3,
otimização opcional. Os achados são de análise estática: não foi executado
commit/push nem simulado envio remoto. As correções no script ficam para uma
etapa própria; esta entrega é a Skill e a análise solicitadas.

## Correções feitas nas instruções

- Vincular a Skill local de engenharia para desenvolvimento, revisão e auditoria.
- Exigir busca e entendimento do fluxo antes de criar, com justificativa quando
  reuso não atender ao contrato; priorizar arquitetura e regressões por evidência.
- Distinguir inferência local gratuita de contexto consumido pelas respostas.
- Reaproveitar auditorias apenas após verificar a base e mudanças locais,
  incluindo staged e arquivos novos.
- Definir orçamento desejado de 60 s por geração / 120 s por etapa, com fallback
  e sem atribuir ao MCP um timeout por chamada que ele não oferece.
- Exigir banco dedicado antes de integração/`make check`, reutilizando o guard
  existente e corrigindo a orientação sobre o banco de desenvolvimento.
- Corrigir a recomendação de filtrar `local_git_review` por módulo: a versão
  instalada aceita `cwd`, `base`, `mode` e executa `git diff HEAD --`, sem
  pathspec. Arquivos não rastreados e trechos truncados exigem revisão adicional.

## Observação real do Ollama

O servidor estava parado; foi iniciado com janela oculta. `local_status`
confirmou `qwen2.5-coder:7b` ativo como padrão, contexto de 16.384 e timeout de
900 s, além de DeepSeek e nomic instalados. Não houve mudança na configuração
global nem download de modelos.

`local_search` informou ausência de índice. A enumeração de `src`, `prisma`,
`scripts` e `docs` retornou 1.534 arquivos. Dado esse escopo e a execução em CPU,
a indexação completa foi adiada para não bloquear esta tarefa pequena.
A busca foi complementada com `rg` e leitura seletiva.

Foi reutilizado o mesmo servidor MCP em um processo dedicado para
`local_git_review`, com timeout efetivo de 60.000 ms, contexto de 4.096 e
`keep_alive: 0`. A chamada atingiu 60 s e devolveu timeout, sem parecer de
revisão. Não foi repetida; a revisão seguiu diretamente no código. A consulta
`/api/ps` confirmou nenhum modelo carregado no início da validação.
Não há economia líquida de tokens demonstrada por essa tentativa.

## Validação

- `quick_validate.py`: Skill válida.
- Codex `skills/list`: Skill encontrada, habilitada, escopo do repositório.
- Prettier dos arquivos da Skill e instruções: aprovado.
- `git diff --check`: sem erros de whitespace.
- Revisão local: timeout; revisão direta complementar realizada.
- `make check`: Prisma generate, Prettier, TypeScript e ESLint passaram. Os
  testes começaram sem `TEST_DATABASE_URL`, emitiram o aviso de ausência de
  proteção global e apresentaram falhas, incluindo asserção de concorrência
  em `repository.movetask-concurrency.integration.test.ts` e timeouts.
  A execução foi interrompida após identificar o risco do ambiente; não há
  aprovação da suíte nem do build. Parte dos testes já havia executado:
  não foi realizada auditoria dos efeitos no banco. Não houve nova tentativa
  contra esse ambiente. As falhas exigem análise em banco de teste isolado.

## Próximas etapas mínimas

1. Configurar banco de teste dedicado e completar a proteção das suítes antigas
   antes de repetir integração/`make check`.
2. Corrigir as duas falhas P1 do envio em mudança separada, com validação em Git
   temporário, sem publicação real.
3. Medir o tempo de geração de Prisma e decidir sobre a otimização; revisar
   formatação seletiva mantendo os checks obrigatórios.
4. Preparar o índice semântico quando houver uma janela adequada ou uma tarefa
   ampla que justifique seu custo; medir busca e geração separadamente.
5. Em uma auditoria funcional, escolher um domínio e seguir seu fluxo completo,
   reutilizando o mapa de arquitetura e registrando evidências e testes.

## Complemento: orquestração local

Foi adicionada uma camada pequena, acessível pelo Makefile, para resumo e revisão
de até dois arquivos com cache por conteúdo, timeout real, limite de contexto e
saída e bloqueio de material sensível. Ela reutiliza o leitor do MCP existente.
A busca permanece com `local_search`/`rg`; arquitetura, edição e confirmação dos
achados permanecem com o modelo principal; validação permanece no Makefile.

O benchmark comparou `qwen3.5:4b` e `qwen2.5-coder:7b` sequencialmente. Ambos
acertaram 2/3 casos. O Qwen 3.5 carregou em 13,49 s contra 32,96 s e passou a ser
o padrão do comando do projeto por economia de memória e carga. O resultado não
justifica executar vários modelos em paralelo nem promover a triagem a decisão.
Um resumo real de arquivo pequeno levou 48,02 s na primeira chamada e 127 ms no
cache. O limite de 60 s e o fallback direto continuam necessários.
