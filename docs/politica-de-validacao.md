# Política de validação e testes — LeadForge

**Fonte única** de quando e quanto validar. `CLAUDE.md`, `AGENTS.md`,
`docs/engineering-workflow.md`, `docs/orquestracao-local.md` e a Skill
`leadforge-engineering` apontam para cá e não repetem estas regras.

As regras permanentes que ela pressupõe continuam em `CLAUDE.md`: banco de
teste dedicado, tenant e espaço, segurança, CI e Git. Nada aqui as flexibiliza.

Princípio: **validar na proporção do risco e reaproveitar o resultado
enquanto nenhuma mudança o invalidar.** O gate completo leva de 10 a 15
minutos; rodá-lo a cada correção não aumenta a segurança, só o custo.

## Níveis

| Nível | Quando | O que rodar |
| --- | --- | --- |
| **1. Desenvolvimento** | a cada correção | `git diff` + testes focados do que mudou |
| **2. Intermediária** | a mudança toca contrato, tipo compartilhado, Prisma, autenticação ou dependência | nível 1 + typecheck + consumidores |
| **3. Gate completo** | uma vez antes de commit relevante, push ou deploy | `make check` ou `make ship` |
| **Documentação** | só `.md`, comentários ou instruções de agentes | `prettier --check` nos arquivos; sem gate |

### 1. Desenvolvimento — a cada correção

    git diff -- <caminhos>
    npx vitest run <arquivos de teste do domínio tocado>
    npx eslint <arquivos alterados>
    npx prettier --check <arquivos alterados>

Não rode `make check`, `npm run build` nem a suíte inteira automaticamente
depois de cada correção.

### 2. Intermediária — quando a mudança afeta

- **contratos**: tipos/DTOs exportados, schemas Zod, formato de resposta de rota;
- **tipos compartilhados** usados fora do módulo;
- **Prisma**: `schema.prisma` ou migration;
- **autenticação e permissões**: `requireAuth`/`requireAdmin`/`requireMachineAuth`,
  sessão, escopo de tenant/espaço;
- **dependências**: `package.json`, lockfile, config de build/lint/test.

Rode, uma vez para o conjunto dessas mudanças (não a cada edição):

    npx prisma generate            # se tocou Prisma — antes do typecheck
    npm run typecheck
    npx vitest run <testes do domínio> <testes dos consumidores do contrato>

Mais `npm run lint` inteiro se mudou dependência ou configuração de lint.
Mudou fluxo de interface: o spec E2E afetado (`npm run test:e2e -- e2e/<spec>`)
e a verificação no navegador exigida por `CLAUDE.md`.
Testes de integração só com o ambiente de teste pronto (abaixo). Build isolado
(`npm run build`) só se a mudança for de configuração de build ou runtime
(`next.config`, middleware, dependência de runtime); fora isso, o build fica no
gate.

### 3. Gate completo — uma vez

`make check` antes de commit relevante (código, teste, config, schema,
dependência), push, abertura de PR para merge ou deploy — os gates de
`CLAUDE.md` (seção Makefile e Git seguro) continuam valendo.

- **Dois níveis dentro do gate.** `make check-fast` (sem banco: formatação,
  typecheck, lint, trava de SMTP, unitários) serve para validar antes de ligar
  o banco. `make check-full` (schema Prisma, integração serial, build) só vale
  sobre os mesmos arquivos que o `check-fast` aprovou; se algo mudou, ele
  roda o `check-fast` antes. `make check` é um depois do outro, sem repetir.
  Um `check-full` verde equivale ao `make check`.
- **Vai commitar e enviar?** Rode `make ship` direto: ele já executa a
  verificação completa. `make check` seguido de `make ship` roda tudo duas vezes.
- **Não repita** um gate verde sem mudança que invalide o resultado. Invalidam:
  qualquer alteração de código, teste, config, schema ou dependência depois do
  verde; merge/rebase com a `main`; migration nova aplicada ao banco de teste.
  Não invalidam: alteração só em documentação.
- O CI da `main` roda de novo e é independente. O deploy continua manual
  (`main.yml`, `workflow_dispatch`).

### Documentação — sem gate completo

Mudança só em `.md`, comentários ou instruções de agentes dispensa o gate.
Justifique no relatório ("somente documentação, nenhum código/config/teste").
Rode `npx prettier --check <arquivos>`: o CI roda `format:check` em tudo,
inclusive Markdown.

## Falha: investigar, não repetir

- Não reexecute o mesmo comando esperando outro resultado.
- **Uma** repetição é aceitável para descartar flake ou ambiente, depois de
  conferir o ambiente (banco no ar, `TEST_DATABASE_URL` carregada). Sem
  progresso, pare e vá à causa-raiz: leia `.make-reports/erros.md`, rode só o
  teste que falhou, isolado, e leia o código envolvido.
- Corrija, prove a correção com o teste focado e só então volte ao gate.
- Flake confirmado (passa isolado, falha só sob carga) é registrado com
  evidência como pendência — não é motivo para repetir o gate até ficar verde.

## Ambiente de teste

- Suíte de integração e gate exigem `TEST_DATABASE_URL` para um banco dedicado
  `_test`/`_ci` com schema aplicado:

      set -a; . ./.env.prospect.test.local; set +a

- `test/guard-database.ts` e `vitest.setup.ts` bloqueiam o resto. Nunca
  contorne o guard nem use fallback para `.env`/`DATABASE_URL`.
- Mais de um arquivo de integração numa mesma execução: use
  `--maxWorkers=1 --minWorkers=1`, como o `test:gate`. Em paralelo, as suítes
  dividem o mesmo Postgres e limpam as mesmas tabelas: as falhas que aparecem
  são espúrias e o mesmo arquivo passa sozinho.
- **Nunca** `leadforge_dev`, banco de produção, VPS ou serviço externo real em
  teste. Sem ambiente de teste: rode só o que não toca banco e declare a
  validação completa como pendente.
- Nunca `make` sem alvo: o padrão é `ship`.

## SMTP e testes de segurança

**Nenhum teste alcança e-mail real** (incidente de 2026-09-21). A trava
fail-closed está em `test/guard-smtp.ts` e `Back_end/src/lib/email/smtp-guard.ts`.

Antes de qualquer suíte ampla — `make check`, `make ship`, `npm test`,
`npm run test:gate`, `vitest` sem filtro ou um lote de arquivos de integração —
comprove a trava (cerca de 2 s, sem banco):

    npx vitest run test/guard-smtp.test.ts Back_end/src/lib/email/smtp-guard.test.ts Back_end/src/lib/email/sender.reset-modules.test.ts

Se falhar, **não rode a suíte ampla**: corrija a trava primeiro.

A trava vale para o Vitest. **O E2E não tem essa proteção:** o `webServer` do
Playwright roda a aplicação com o `.env` (banco `leadforge_dev` e SMTP reais).
Todo spec que envia formulário intercepta a requisição com `page.route`, como
`e2e/ticket-portal.spec.ts` já faz.

Testes de segurança críticos nunca são pulados para economizar tempo: guards de
banco e SMTP, isolamento de tenant/espaço, autenticação/permissão e trilha sem
segredo. Proibido nesses testes: `.skip`, `.only`, `--exclude`, desligar a
checagem `[smtp-guard]` ou mockar a própria trava. Envio real só por
`npm run test:smtp-real`, com autorização explícita do usuário.

## No relatório

Em `TESTADO` (formato de `docs/engineering-workflow.md`), informe o nível
aplicado e por quê, o que rodou e o resultado real. Gate dispensado ou pendente
precisa de justificativa; teste que não rodou não vira "ok".
