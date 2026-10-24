# Flake: `monitoramento/route.integration.test.ts` — investigação

**Status: SEM EXPLICAÇÃO CONFIRMADA.** Documentado para não virar folclore.

## O sintoma

Na execução completa do gate (368 arquivos, `--maxWorkers=1`), uma única
falha:

```
FAIL Front_End/src/app/api/painel/monitoramento/route.integration.test.ts
  > segredos nunca entram na trilha
  > falha de login guarda o e-mail tentado, jamais a senha
TypeError: Cannot read properties of undefined (reading 'emailAttempted')
  at route.integration.test.ts:316
```

O teste grava um `UserAccessEvent` de `LOGIN_FAILED` e depois procura essa
linha na listagem. `body.items` veio como array (o `.find` não estourou), mas
**sem** nenhum item `LOGIN_FAILED`.

Observado **uma vez**. Não reproduziu depois.

## O que foi descartado, e como

### 1. Ordem de execução / interferência de suítes vizinhas — DESCARTADO

- Passa isolada: 11/11.
- Passa junto das suítes novas de ticket, em série: 25/25.
- Na execução seguinte do gate completo, passou.

### 2. Colisão de tenant entre arquivos — DESCARTADO

`TENANT_A = \`mr-a-${randomUUID().slice(0, 8)}\``. É único por execução do
arquivo; nenhuma outra suíte escreve nesse id.

### 3. Defasagem de relógio (Node × Postgres) — DESCARTADO POR MEDIÇÃO

Era a hipótese mais promissora. `UserAccessEvent.createdAt` é
`@default(now())` — relógio do **Postgres**. O filtro da listagem
(`parseRange`) monta `to = new Date(now)` — relógio do **Node**. Se o banco
estivesse adiantado, a linha nasceria "no futuro" e cairia fora de
`createdAt <= to`.

Medido nesta máquina, 5 amostras:

```
defasagem (db − node): +30ms (1ª conexão, RTT), −4ms, −3ms, −4ms, −3ms
```

O banco está alguns milissegundos ATRÁS. Isso **inclui** a linha no filtro,
em vez de excluí-la. Hipótese não sustenta o sintoma.

**Fica o risco latente:** a assimetria existe. Num ambiente onde o Postgres
esteja adiantado em relação à aplicação (container com relógio à deriva, por
exemplo), um evento recém-gravado ficaria invisível na listagem por alguns
milissegundos — para um usuário real, não só para o teste. Não é a causa
desta falha, mas é uma fragilidade de desenho que vale endereçar: o limite
superior do intervalo poderia vir do banco, ou ter uma folga explícita.

### 4. Acúmulo de eventos empurrando a linha para fora da página — DESCARTADO

A listagem pagina em 25 e ordena por `createdAt desc`. Se muitos eventos se
acumulassem no mesmo tenant, a linha nova poderia sair da primeira página.

Dois fatos derrubam: a ordenação é **decrescente** (a linha recém-criada é a
mais nova, então viria primeiro), e a contagem no banco de teste é **zero**:

```
UserAccessEvent total: 0 | com userId nulo: 0 | tenants com órfãos: 0
```

Vale registrar o detalhe que chamou atenção no caminho: o `afterEach` do
arquivo apaga `userAccessEvent` **por `userId`**, e um `LOGIN_FAILED` tem
`userId` nulo. Essas linhas não são apagadas por ali — quem as remove é o
cascade da exclusão do tenant. Funciona, mas depende de um efeito indireto.

## O que NÃO foi feito, de propósito

- Não aumentei timeout.
- Não alterei o teste.
- Não marquei como `skip` nem adicionei retry.

Sem causa comprovada, qualquer uma dessas três esconderia o problema em vez
de resolvê-lo — e um teste que "passa porque foi afrouxado" é pior que um
teste que falha de vez em quando.

## Pendência

Continua em aberto. Se reaparecer, o próximo passo é rodar o gate com
`--reporter=verbose` guardando o `body` completo da resposta no ponto da
falha, para saber se `items` veio vazio ou com outros eventos — é a
informação que falta para separar "a linha não foi gravada" de "a linha foi
gravada e o filtro não a pegou".
