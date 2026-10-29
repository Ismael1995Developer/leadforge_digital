---
name: leadforge-engineering
description: Aplicar em toda tarefa de desenvolvimento, correção, refatoração, revisão ou auditoria de código no repositório LeadForge Digital (infraestrutura, backend, frontend, UX/UI, cybersecurity, websites e SEO). Investigar o fluxo existente, reutilizar implementações, rotear para o documento do pilar tocado, avaliar arquitetura e regressões, usar Ollama com orçamento de tempo e contexto e validar mudanças pequenas. Não aplicar a conversas sem trabalho no projeto.
---

# Engenharia LeadForge

## Carregar somente o contexto necessário

1. Localizar a raiz do repositório e ler as instruções aplicáveis ao caminho.
   Usar `CLAUDE.md` para regras permanentes, `docs/engineering-workflow.md`
   para etapas, `docs/politica-de-validacao.md` para quando e quanto validar e
   `AGENTS.md` para agente/modelo e limites do Ollama. Não copiar essas regras
   para novos documentos nem reler conteúdo já disponível na sessão.
2. Consultar em `docs/architecture.md` apenas as seções do domínio afetado.
   Confirmar no código: o mapa não comprova a implementação atual. Stack e
   lugar de cada parte: `docs/arquitetura-pastas.md` e o `CLAUDE.md` da área
   (`Front_End/`, `Back_end/`, `WebSite/`). Se a tarefa continuar uma feature
   planejada, ler o `docs/features/Feature-NNN-*.md` dela primeiro.
3. Verificar `git status --short`, inclusive arquivos não rastreados. Preservar
   alterações do usuário. Reaproveitar auditoria anterior somente após comparar
   seu commit-base, alterações locais, staged e novos arquivos no escopo.
4. Delimitar objetivo, fluxo afetado e critério de aceite. Para pedido amplo de
   melhorias, começar por uma amostra declarada e priorizar achados; não alegar
   auditoria completa nem iniciar uma reescrita do sistema.

## Rotear pelo pilar tocado

A Skill só indica **onde** a regra mora; a regra fica no documento, nunca aqui.
Abrir apenas a linha dos pilares que a tarefa toca. Em cada `docs/padroes-*.md`,
só "Obrigatório" bloqueia a entrega; "Recomendações futuras" são registradas,
não aplicadas sem pedido.

| Pilar          | Quando                                                                                           | Ler                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Infraestrutura | Docker, compose, imagem, healthcheck, memória, env, CI/CD, deploy, migration em produção, backup | `docs/padroes-infraestrutura.md`; `docs/politica-de-validacao.md` para o gate                   |
| Backend        | NestJS, `Back_end/src/lib`, Prisma, endpoint, erro, log, contrato de API                         | `Back_end/CLAUDE.md`; `docs/padroes-desenvolvimento.md`                                         |
| Frontend       | Next.js, hook, estado, busca de dados, componente do painel                                      | `Front_End/CLAUDE.md`; `docs/padroes-desenvolvimento.md` (Frontend); `docs/padroes-de-reuso.md` |
| UX/UI          | tela, formulário, modal, ação destrutiva, estados, acessibilidade, mobile                        | `docs/padroes-ux-ui.md`                                                                         |
| Cybersecurity  | autenticação, sessão, permissão, rota pública, webhook, segredo, dado pessoal, dinheiro          | `cybersecurity/padrao-de-seguranca.md` (lacunas `SEC-NNN` são relatadas)                        |
| Websites e SEO | página pública, metadados, sitemap, dados estruturados, Core Web Vitals                          | `WebSite/CLAUDE.md`; `docs/padroes-website.md`                                                  |

Tarefa que cruza pilares lê os de cada um (ex.: tela com formulário público:
UX/UI, Website e Cybersecurity). Documento e código divergentes: vale o código;
corrigir o documento no mesmo PR ou relatar a divergência.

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
5. Conferir o catálogo de `docs/padroes-de-reuso.md` antes de escrever
   marcação ou helper: botão, cartão, grade, modal, campo e página do painel
   já são componentes; datas, recorrência, máscara, erro e trilha já são
   helpers. Repetição pela segunda vez vira peça compartilhada no lugar que o
   catálogo indica.

## Planejar antes de executar

1. Feature nova: depois da investigação, escrever o plano em
   `docs/features/Feature-NNN-nome-curto.md` a partir de `_TEMPLATE.md`
   (próximo número livre do índice em `docs/features/README.md`), registrar
   no índice e apresentar ao dono. O plano decide arquitetura, reuso, etapas
   e critérios de aceite.
2. Não alterar código antes da aprovação. Aprovado: status `Aprovada` e
   execução etapa por etapa, sem replanejar; desvio do plano é corrigido no
   arquivo e avisado antes de seguir.
3. Correção pequena (`fix/`) dispensa plano, salvo quando toca regra
   financeira, segurança, tenant/espaço ou migration.

## Bug e segurança

- Bug, teste vermelho ou CI quebrado: seguir `docs/bugs/README.md` —
  reproduzir, classificar (regressão, antigo, flake, ambiente, dado), achar a
  causa raiz, escrever o teste que reproduz e só então corrigir. Registrar em
  `docs/bugs/Bug-NNN-*.md` quando o README exigir. Nunca silenciar teste nem
  subir timeout.
- Mudança em autenticação, 2FA, senha, sessão, permissão, rota pública,
  webhook, segredo, dado pessoal ou dinheiro: percorrer
  `cybersecurity/padrao-de-seguranca.md` (cumpre / não cumpre / não se aplica,
  com `arquivo:linha`). Lacuna `SEC-NNN` encontrada é relatada, não corrigida
  em silêncio.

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

## Economia de tokens

- Ler seção, não arquivo: `rg -n` para achar, depois leitura do trecho.
  Lockfile, build, `.next` e saída de gate completa não entram no contexto.
- Falha de gate: ler `.make-reports/erros.md`, não repetir o log inteiro.
- Não reler o que a sessão já tem; não repetir regra de documento na resposta,
  citar `arquivo:seção`.
- Triagem repetitiva vai ao Ollama nos limites do `AGENTS.md`; decisão,
  segurança e edição ficam no modelo principal.
- Resposta final curta: feito, verificado, pendências.

## Implementar e verificar

1. Seguir as etapas do processo oficial, respeitando o escopo já autorizado.
   Implementar uma mudança coerente por vez, preservando contratos e dados.
   Trabalhar na pasta principal, numa branch `feat/feature-NNN-nome-curto`;
   não usar `git worktree`. Ao entregar cada etapa, atualizar o "Andamento"
   do plano da feature.
2. Validar pelo nível que a mudança exige em `docs/politica-de-validacao.md`:
   testes focados durante o trabalho, validação intermediária quando couber e o
   gate completo uma vez, antes de commit relevante/push/deploy — com o
   ambiente de teste e a trava de SMTP comprovados antes de suíte ampla. Após
   um gate, inspecionar seus efeitos: o formatador pode alterar outros arquivos.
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
