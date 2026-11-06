# Bug-017 — Gate alcança repositórios aninhados na pasta do projeto

| Campo       | Valor                                                         |
| ----------- | ------------------------------------------------------------- |
| Status      | Corrigido no código (exclusões + trava)                       |
| Gravidade   | S2                                                            |
| Tipo        | Ambiente                                                      |
| Área        | infra (gate local: `scripts/ship.sh`)                         |
| Branch      | `feat/feature-013-cadastro-free`, sem commit                  |
| Aberto em   | 2026-11-05                                                    |
| Relacionado | Ciclo 4 (Feature-013/014)                                     |

## 1. Relato

Os projetos jurídicos `erp-juridico` e `legispro`, cada um com o próprio
`.git`, estavam dentro da pasta da LeadForge, sem estar no git nem ignorados.
O `make check` do Ciclo 4 (2026-11-05, 19:06–19:15) ficou vermelho e
reescreveu arquivos de um deles.

## 2. Reprodução

Log do gate (`.make-reports/auditoria-ciclo4.log`, UTF-16) e um repositório
descartável com um repositório aninhado:

```
git add -A   ->  warning: adding embedded git repository: legispro
git ls-files -s  ->  160000 <sha> 0  legispro
```

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Prettier (`prettier --write .`) | 1.645 arquivos dos ERPs lidos; cerca de 360 reescritos no `erp-juridico` (50 rastreados, o resto em `dist/`); 0 fora dos ERPs |
| TypeScript (`tsc --noEmit`, `include: **/*.ts`) | 3.062 de 3.062 erros vinham dos ERPs; 0 no código da LeadForge |
| ESLint (`eslint .`) | 23.180 problemas, todos em arquivos dos ERPs |
| Vitest (include padrão) | 124 arquivos de teste dos ERPs no alcance (o gate parou antes) |
| `ship.sh` (`git add -A`) | cada pasta viraria gitlink no commit e no push, com só um aviso |
| Docker local (`COPY . .`) | o `.dockerignore` só cobre `.env*` e `node_modules` da raiz |

## 4. Causa raiz

As ferramentas do gate tomam a raiz inteira como escopo: `package.json`
(`prettier --write .`, `eslint .`), `tsconfig.json` (`**/*.ts`) e
`vitest.config.ts` (include padrão). O `scripts/ship.sh` faz `git add -A`
sem conferir gitlink. O código da LeadForge estava certo; o ambiente tinha
dois projetos estranhos dentro da árvore.

## 5. Correção

- As pastas continuam dentro da LeadForge por decisão do dono (a mudança
  para o lado foi tentada e o Windows a negou enquanto o Cursor vigiava os
  diretórios). Exclusão explícita em `.prettierignore`, `tsconfig.json`,
  `eslint.config.mjs`, `vitest.config.ts` e `.dockerignore`, mais
  `.git/info/exclude` local.
- `scripts/guard-gitlinks.sh`: antes do `git add -A`, o `ship.sh` recusa
  gitlink que não seja submódulo declarado no `.gitmodules`. Usa o mesmo
  índice temporário do `gate-fingerprint.sh` e não toca o índice real.
- Teste que reproduz: `scripts/guard-gitlinks.test.ts` (6 casos em
  repositórios descartáveis). Antes, o script não existia e o
  `git add -A` aceitava o gitlink; depois, 6/6 verdes. No repositório real,
  com os ERPs ainda dentro, a trava recusou `erp-juridico` e `legispro`
  (saída 1, índice inalterado).

## 6. Alcance

Os 50 arquivos rastreados do `erp-juridico` reescritos pelo Prettier foram
restaurados no repositório dele, com cópia de segurança fora dos três
repositórios. Artefatos regeneráveis dos ERPs removidos (`node_modules`,
`dist`, `.next`, `tsconfig.tsbuildinfo`; lockfiles versionados). Depois das
exclusões: 0 arquivos dos ERPs no programa do `tsc` e na lista do Vitest,
Prettier e ESLint os ignoram, e o gate de 2026-11-05 não citou os ERPs.

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-05 | Investigação, restauração do `erp-juridico` e trava no `ship.sh` | — |
| 2026-11-05 | Exclusões aplicadas; gate passou Prettier e tsc, parou no ESLint por 2 scripts em `.make-reports/` (outra frente, não ERPs) | — |
| 2026-11-05 | `.make-reports/**` fora do ESLint e do Prettier; `make check` completo verde (saída 0, sem citação aos ERPs) | — |
| 2026-11-06 | Teste da trava: no Windows com bash do WSL, `guard()` iniciava o processo com cwd dentro do repositório descartável e o WSL prendia a pasta (EPERM no `afterEach`, 5 de 6 casos; retries não resolveram). O processo agora nasce fora da pasta e entra nela dentro do bash. 6/6 em 3 execuções | — |
