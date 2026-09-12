---
name: leadforge-engineering
description: Aplicar em toda tarefa de desenvolvimento, correção, refatoração, revisão ou auditoria de código no repositório LeadForge Digital. Investigar o fluxo existente, reutilizar implementações, avaliar arquitetura e regressões, usar Ollama com orçamento de tempo e contexto e validar mudanças pequenas. Não aplicar a conversas sem trabalho no projeto.
---

# Engenharia LeadForge

## Carregar somente o contexto necessário

1. Localizar a raiz do repositório e ler as instruções aplicáveis ao caminho.
   Usar `CLAUDE.md` para regras permanentes, `docs/engineering-workflow.md`
   para etapas e `AGENTS.md` para ferramentas e limites do Ollama. Não copiar
   essas regras para novos documentos nem reler conteúdo já disponível na sessão.
2. Consultar em `docs/architecture.md` apenas as seções do domínio afetado.
   Confirmar no código: o mapa não comprova a implementação atual.
3. Verificar `git status --short`, inclusive arquivos não rastreados. Preservar
   alterações do usuário. Reaproveitar auditoria anterior somente após comparar
   seu commit-base, alterações locais, staged e novos arquivos no escopo.
4. Delimitar objetivo, fluxo afetado e critério de aceite. Para pedido amplo de
   melhorias, começar por uma amostra declarada e priorizar achados; não alegar
   auditoria completa nem iniciar uma reescrita do sistema.

## Investigar antes de criar

1. Tentar `local_search` com `cwd` explícito, pergunta do domínio, `top_k: 2`
   e `path_filter` quando útil. Conferir os melhores resultados no código.
   Aplicar o diagnóstico e fallback do `AGENTS.md` se a busca falhar ou o índice
   estiver ausente. Resultado vazio não comprova ausência de implementação.
2. Usar `rg` para símbolos e usos exatos e `rg --files` para caminhos.
   Ler a função relevante, seus chamadores, validação e testes; evitar dumps
   do repositório, lockfiles e arquivos grandes inteiros.
3. Rastrear entrada → guard/validação → regra → persistência → efeitos
   colaterais → resposta/interface. Buscar componentes, hooks, services,
   repositories, tipos, schemas e helpers que já atendem ao objetivo.
4. Preferir reutilizar → estender → alterar. Criar somente quando a capacidade
   necessária não existir ou não puder ser adaptada sem violar seu contrato.
   Explicar qual implementação foi encontrada e por que não atende antes de
   adicionar abstração, dependência, tabela, endpoint ou componente.

## Auditar como engenheiro de software

- Aplicar o roteamento de `docs/orquestracao-local.md`: busca determinística ou
  semântica primeiro; `make agent-summary`/`make agent-review` apenas para
  triagem que compense; decisão e escrita com o modelo principal; Makefile
  para validação. Consultar `make agent-status` e a configuração do projeto.
  Não encadear modelos para discutir o mesmo achado. Aguardar o comando local
  terminar antes de iniciar build/testes pesados.

- Avaliar responsabilidades, direção das dependências, duplicação de regras,
  acoplamento, contratos e testabilidade dentro das camadas existentes.
  Justificar refatoração por evidência de problema; tamanho de arquivo e
  preferência estética não bastam. Evitar generalização para uso hipotético.
- Aplicar as regras de segurança, tenant/space, dados e negócio de `CLAUDE.md`
  conforme o fluxo. Verificar também erro, ausência de dados, repetição,
  concorrência e falha parcial quando relevantes.
- Para cada achado, registrar prioridade, `arquivo:linha`, condição que causa
  o problema, impacto, evidência e menor correção com forma de validação.
  Separar defeito confirmado, hipótese a verificar e melhoria opcional.
- Usar Ollama para triagem repetitiva quando compensar o tempo, conforme os
  limites do `AGENTS.md`; pedir resposta curta com evidência. Confirmar cada
  achado no código. Manter arquitetura, segurança, finanças e edição sob
  responsabilidade do modelo principal. Não transformar uma resposta local
  em aprovação nem em garantia de ausência de falhas.
- Registrar melhorias independentes para outra etapa. Resolver nesta mudança
  apenas o necessário para seu objetivo e critério de aceite.

## Implementar e verificar

1. Seguir as etapas do processo oficial, respeitando o escopo já autorizado.
   Implementar uma mudança coerente por vez, preservando contratos e dados.
2. Antes de `make check` ou testes de integração, conferir `vitest.setup.ts` e
   `test/guard-database.ts`: exigir `TEST_DATABASE_URL` para banco dedicado
   `_test`/`_ci`, nunca presumir que o banco de desenvolvimento é descartável.
   Se faltar esse ambiente, concluir verificações seguras e relatar a pendência,
   sem executar suítes destrutivas ou contornar o guard.
   Executar as verificações pertinentes e o `make check` exigido pelo projeto
   quando os pré-requisitos estiverem atendidos. Inspecionar seus efeitos:
   o formatador pode alterar outros arquivos.
   Nunca usar `make` sem alvo para validar: o alvo padrão é `ship`.
3. Revisar diff e arquivos novos. Preferir `make agent-review` para recortes
   com timeout e cache, ou usar `local_git_review` nos limites reais
   documentados; complementar a revisão de material omitido/truncado.
   Fazer a revisão final do conjunto com o modelo principal.
4. Corrigir regressões introduzidas. Relatar falhas preexistentes e limitações
   de ambiente com evidência; não chamar validação parcial de aprovação.
5. Entregar o resumo curto do processo oficial: feito, reutilizado, alterado,
   testado, segurança e pendências. Informar o uso real do Ollama, fallback e
   limitações; incluir tempo observado quando medido. Estimar tokens apenas
   como aproximação, sem inventar economia percentual ou financeira.
   Commit/push somente quando solicitados e após revisão do escopo staged.
