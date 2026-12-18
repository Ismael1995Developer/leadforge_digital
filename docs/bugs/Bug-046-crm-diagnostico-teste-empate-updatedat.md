# Bug-046 — Teste do diagnóstico comercial falha às vezes (empate de `updatedAt`)

| Campo       | Valor                                                                 |
| ----------- | --------------------------------------------------------------------- |
| Status      | Aberto                                                                |
| Gravidade   | S4                                                                    |
| Tipo        | Intermitente                                                          |
| Área        | Back_end (teste de integração do CRM)                                 |
| Branch      | `fix/bug-046-crm-diagnostico-empate-updatedat` (ainda não criada)     |
| Aberto em   | 2026-12-18                                                            |
| Relacionado | Feature-076.3 (onde apareceu no `make check-rapido`); nenhuma mudança no CRM |

## 1. Relato

No `make check-rapido` da Feature-076.3 (banco de teste descartável, em
memória), um único teste de integração falhou, fora do escopo da feature:

```
FAIL Back_end/src/lib/crm/repository.commercial-diagnosis.integration.test.ts
  > 15. mais de 1 submissão pro mesmo Deal (mesmo escopo): usa a mais recente
    (updatedAt desc), não a primeira que o banco devolver
expected "NAO" to be "SIM"
Integração: 4830 passaram, 1 falhou
```

A 076.3 não toca no CRM nem nas tabelas do teste. Rodado sozinho, o teste
passou 3 vezes em 3.

## 2. Reprodução

Não reproduz de forma determinística. Tentado: o arquivo sozinho, 3 vezes
(verde). Aparece na suíte inteira, com o banco rápido e carga paralela.

```
node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/crm/repository.commercial-diagnosis.integration.test.ts
```

## 3. Evidências

| Verificação                                        | Resultado            |
| -------------------------------------------------- | -------------------- |
| Suíte inteira (`make check-rapido`), 076.3         | 1 falha neste teste  |
| Arquivo sozinho, 3 execuções                       | 3 verdes             |
| Diff da 076.3 em `Back_end/src/lib/crm/`           | Vazio                |

## 4. Hipótese

O teste cria a submissão A ("Não"), cria a B ("Sim") e atualiza a B. A busca
(`suggestedPrefillFor`, `Back_end/src/lib/crm/repository.ts:2589`) usa
`orderBy: { updatedAt: "desc" }` **sem desempate**. O `@updatedAt` do Prisma
tem precisão de milissegundo e vem do relógio do processo. Com o banco em
memória, as três operações podem cair no mesmo milissegundo: A e B ficam com o
mesmo `updatedAt` e o Postgres devolve qualquer uma, às vezes a A.

Falta confirmar: reproduzir forçando o mesmo `updatedAt` nas duas linhas (por
exemplo, gravando o valor explícito) e ver o teste falhar sempre.

## 5. Correção

Não feita: registrada como dívida técnica separada, sem alterar o CRM durante
a 076.3. Caminhos possíveis, a decidir na branch própria:

- no teste: gravar `updatedAt` explícito e distinto nas duas submissões;
- no código: desempate estável (`orderBy: [{ updatedAt: "desc" }, { id: "desc" }]`
  não garante "a mais recente", então o desempate precisa de um critério real,
  como `createdAt`).

## 6. Alcance

Outras consultas com `orderBy` por data sem desempate podem ter o mesmo
padrão; levantar na correção.

## 7. Andamento

| Data       | O que aconteceu                                                     | PR |
| ---------- | ------------------------------------------------------------------- | -- |
| 2026-12-18 | Registrado durante a 076.3; CRM não alterado                        | —  |
