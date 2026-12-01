# AGENTS.md — Manual operacional dos agentes

Como operar os agentes pagos (Claude Code, Codex CLI) junto do Ollama/MCP local
nesta máquina: ferramentas, limites, custos e ordem de trabalho.

Os outros documentos de governança, para não procurar no lugar errado:

| Documento                              | Responde                                                                                     |
| -------------------------------------- | -------------------------------------------------------------------------------------------- |
| `CLAUDE.md`                            | regras permanentes de engenharia (reuso, escopo, tenant, migrations, segurança, testes, Git) |
| `docs/architecture.md`                 | mapa real do sistema — camadas, domínios, helpers                                            |
| `docs/arquitetura-pastas.md`           | onde cada coisa mora e **qual stack/linguagem** cada área usa (Next.js, NestJS, Astro)       |
| `docs/padroes-de-reuso.md`             | catálogo de componentes e helpers; quando extrair peça compartilhada                         |
| `docs/engineering-workflow.md`         | processo de cada feature, etapa a etapa                                                      |
| `docs/features/`                       | plano documentado de cada feature (`Feature-NNN-nome-curto.md`), feito antes de executar     |
| `docs/bugs/`                           | protocolo de análise de bug e registro `Bug-NNN-nome-curto.md`                               |
| `cybersecurity/padrao-de-seguranca.md` | padrão de segurança (2FA, sessão, senha, webhooks…), lacunas `SEC-NNN`                       |
| `docs/politica-de-validacao.md`        | quando e quanto validar: testes focados, gate completo, falhas repetidas, SMTP               |
| `<Área>/CLAUDE.md`                     | regras curtas de `Front_End/`, `Back_end/` e `WebSite/`                                      |
| **`AGENTS.md`** (este)                 | qual agente e modelo; ferramentas locais: quais são, quanto custam, onde falham              |

Nenhum deles é repetido aqui.

## Qual agente e modelo

- **Claude Code é o padrão.** Codex CLI só quando o usuário pedir.
- Modelo pela natureza da tarefa, não pelo hábito:

  | Modelo     | Quando                                                                                       |
  | ---------- | -------------------------------------------------------------------------------------------- |
  | **Haiku**  | tarefa simples e mecânica: busca, renomear, ajustar texto/doc, resumo curto                  |
  | **Sonnet** | desenvolvimento do dia a dia: feature, correção, teste, revisão de diff                      |
  | **Opus**   | problema complexo: incidente, segurança, concorrência, migration arriscada, regra financeira |

- **Todo prompt identifica ferramenta e modelo** no cabeçalho
  (`Ferramenta: Claude Code` / `Modelo: Sonnet`), conforme o padrão de prompts
  de `docs/engineering-workflow.md`. Sem indicação, vale Claude Code + Sonnet,
  e o agente sinaliza se a tarefa pedir outro nível.
- O agente não troca de ferramenta sozinho. Se a tarefa ficou maior (ou menor)
  que o modelo escolhido, ele diz isso e sugere a troca.

## Skill obrigatória neste repositório

Em toda tarefa de desenvolvimento, correção, refatoração, revisão ou auditoria,
aplique a Skill
`leadforge-engineering` (`.agents/skills/leadforge-engineering/SKILL.md`,
versionada; única exceção do `.gitignore` em `.agents/`).
Leia seu `SKILL.md` antes de alterar código, mesmo que ela não apareça no seletor
de Skills. Ela organiza a aplicação dos documentos acima, sem substituí-los.
Vale para Codex CLI e Cursor, que leem este arquivo; Claude Code chega a ela
pelo `CLAUDE.md`.
Não releia instruções que já estejam disponíveis no contexto da sessão.

## Máquina e modelos

Ryzen 5700G, 15 GB RAM, **sem GPU dedicada** → tudo roda em CPU. Isso define
todos os limites abaixo.

| Modelo                  | Papel      | Tamanho | Velocidade em CPU            |
| ----------------------- | ---------- | ------- | ---------------------------- |
| `nomic-embed-text`      | embeddings | 274 MB  | ~4 s por busca               |
| `deepseek-coder-v2:16b` | geração    | 8,9 GB  | ~10 tok/s (~60 s/resposta)   |
| `qwen2.5-coder:7b`      | geração    | 4,7 GB  | medir na chamada real        |
| `qwen3.5:4b`            | triagem    | 3,4 GB  | padrão do comando do projeto |

Consulte `local_status` para saber qual modelo está ativo; não presuma que é o
DeepSeek. Em 2026-09-12, esta sessão retornou `qwen2.5-coder:7b` como padrão.
Tamanhos e tempos são referências, não garantia de desempenho.

O modelo de geração do MCP depende de quem o inicia: o Claude Code usa o
`.mcp.json` deste repositório (`deepseek-coder-v2:16b`) e o Codex, o
`~/.codex/config.toml` (`qwen2.5-coder:7b`). O orquestrador deste projeto
usa `qwen3.5:4b` para resumo e revisão: na amostra registrada em
`docs/orquestracao-local.md`, teve os mesmos acertos (2/3) com menor carga e
tempo aquecido. O resultado não autoriza arquitetura ou edição pelo modelo local.

`deepseek-coder-v2:16b` é MoE (~2,4 B parâmetros ativos por token) — por isso
roda em CPU, mas não é interativo. Com o modelo carregado a RAM livre cai
bastante: evite chamadas de geração em paralelo com Docker, build ou muitas abas
abertas.

O servidor MCP `local-agent` fica em `~/.claude/local-agent/` — **um só Ollama
compartilhado por todos os projetos desta máquina**, registrado no `.mcp.json`
deste repositório. As ferramentas leem os arquivos localmente e devolvem só a
resposta: o conteúdo bruto **não entra no contexto do modelo pago**. É daí que
vem a economia de tokens.

A inferência local não usa tokens de uma API paga. Porém, instruções, chamadas
e respostas que voltam ao agente principal consomem contexto. Peça saídas curtas
e leia apenas os trechos necessários para confirmar os achados.

## Preparar o ambiente

    ollama serve                          # o servidor NÃO sobe sozinho no boot
    ollama list                           # o que está instalado — é daqui que se escolhe

**Não baixe modelos automaticamente.** Os da tabela acima já estão instalados;
`ollama pull` (GBs de download, muda o que está na máquina) só com pedido
explícito do usuário. Modelo ausente é pendência a relatar, não download.

**`fetch failed` tem duas causas distintas** — diagnostique antes de reagir:

1. **Servidor fora do ar.** `local_status` também falha. Rode `ollama serve`.
2. **Entrada grande demais.** `local_status` responde normalmente, mas a chamada
   estoura o timeout do cliente. Aqui insistir não resolve: reduza o escopo
   (menos arquivos, trecho em vez de arquivo inteiro) ou leia direto.

`local_status` é o desempate: mostra servidor, modelo padrão, modelos instalados
e o estado do índice deste projeto.

## Fluxo padrão

    local_search  →  entender/reutilizar  →  plano em docs/features/ (aprovado)
                  →  modelo principal implementa
                  →  validação (docs/politica-de-validacao.md)  →  local_git_review

Qual ferramenta em cada momento: a busca abre o trabalho, o modelo principal
edita o código, e a revisão do diff fecha. O processo completo de uma feature —
auditoria, plano, validação, segurança, microfases, Git — está em
**`docs/engineering-workflow.md`**, que é a autoridade sobre as etapas; aqui
está só o papel das ferramentas dentro delas.

### Orquestração por tarefa

Use o fluxo de [`docs/orquestracao-local.md`](docs/orquestracao-local.md): busca
com o MCP existente, resumo/triagem local com `make agent-summary` e
`make agent-review`, arquitetura/edição com o modelo principal e validação pelo
Makefile. O modelo de geração e limites do comando do projeto ficam em
`scripts/local-agent.config.json`; consulte `make agent-status` para o estado real.
Essa configuração é do projeto e não altera o padrão do MCP compartilhado.

Antes de pedir geração, verifique se `rg`, testes ou uma auditoria ainda válida
já respondem. Não distribua a mesma pergunta entre vários modelos, nem inicie
debates/novas gerações a partir da resposta local. Em falha, revisão direta.
Use especialidades por tarefa; não invente um modelo diferente para cada pasta.

### Orçamento de tempo e fallback

- Comece com uma busca restrita e, se necessário, uma reformulação. Para símbolo
  conhecido, use `rg`; para trecho pequeno, leia direto.
- Faça uma geração local por vez, sem build/testes pesados concorrentes. Prefira
  uma chamada curta por etapa; use uma segunda apenas para uma lacuna concreta.
  Peça até 5 achados com `arquivo:linha`, sem reproduzir o material.
- Use **60 s por geração e 120 s acumulados por etapa como orçamento desejado**,
  incluindo carregamento do modelo. Não são timeouts garantidos pelo MCP.
  Confira os argumentos disponíveis: a versão atual não expõe timeout por
  chamada e o servidor desta sessão estava configurado para 900 s.
  Se não houver cancelamento ou execução isolada com timeout efetivo, use
  leitura direta quando esse tempo máximo for incompatível com a tarefa.
- Em execução isolada do servidor existente, `OLLAMA_TIMEOUT_MS` pode limitar
  a geração naquele processo. Não altere a configuração global para uma tarefa.
  Um aviso ou `Promise.race` sozinho não cancela a inferência: não deixe trabalho
  local pesado em segundo plano ao iniciar o build.
- Após uma falha, consulte `local_status`. Servidor parado: tente iniciá-lo uma
  vez (janela oculta no Windows). Servidor saudável: reduza o escopo ou leia
  direto, sem repetir a mesma entrada nem aumentar o timeout por tentativa.
- Índice ausente: estime o custo antes de `local_index`. Para tarefa pequena,
  se a primeira indexação de todo o projeto ultrapassar o orçamento, use `rg`
  e registre a indexação como pendência. Uma busca sem correspondência em índice
  existente não exige reconstrução. Atualize incrementalmente quando compensar.
- Em `local_digest`, comece com **até 2 arquivos pequenos**, respeitando o teto
  absoluto de 8. Evite reler com o modelo principal tudo que já foi resumido;
  confirme somente evidências e contratos relevantes.

## Ferramentas

### `local_search` — primeira opção, sempre

Busca semântica no índice de embeddings **deste** projeto: encontra por
significado, não por texto literal.

- ~4 s por busca, **sem inferência paga para os embeddings**
- Prefira a Grep e a abrir arquivos quando a pergunta for "onde está X?"
- Devolve `arquivo:linha` — leia só o trecho que interessa
- **Confie no top-1/top-2; a cauda é ruído.** Score não serve de corte
- `path_filter` (regex) e `top_k` estreitam o resultado quando o tema é amplo
- Sem resultado: diferencie ausência de índice de falta de correspondência.
  Consulte `local_status` e aplique o orçamento acima antes de `local_index`.

### `local_index` — criar/atualizar o índice

Primeira execução reconstrói tudo e pode levar minutos, proporcional ao tamanho
do projeto. Depois é incremental: só reprocessa o que mudou.

### `local_status` — diagnóstico

Servidor, modelo padrão, contexto, timeout, modelos instalados e estado do
índice (arquivos, trechos, data de construção). Primeiro comando quando algo
falha.

### `local_ask` — perguntar sobre arquivos

Só quando a leitura direta custaria mais de **~5 k tokens**. Abaixo disso, ler
direto é mais rápido _e_ mais confiável.

Funciona bem em arquivos pequenos e médios. **Em arquivo grande (≳1000 linhas)
estoura o timeout do cliente e volta `fetch failed`** — nesse caso leia direto,
não insista (observado em 2026-08-17).

### `local_digest` — resumir vários arquivos

Map-reduce local para reconhecer um módulo desconhecido. Uso **moderado**:

- **`max_files <= 8`**, sempre
- **Avise o usuário antes** — são ~60-90 s por arquivo
- Mesma limitação do `local_ask`: lotes grandes ou arquivos densos falham com
  `fetch failed`. Prefira poucos arquivos pequenos por chamada

### `local_git_review` — revisar diff

Melhor custo-benefício do grupo de geração: triagem do diff e mensagem de
commit. Fecha o fluxo padrão, antes do commit.

Para revisão segmentada com timeout, cache e controle de saída, prefira
`make agent-review FILES="caminho/do/arquivo.ts"`. É a alternativa local à revisão
do MCP nesta máquina. As limitações abaixo descrevem a ferramenta MCP original.

Na versão inspecionada em 2026-09-12, aceita apenas `cwd`, `base` e `mode`:
**não há filtro por arquivo**. Mudar `cwd` para uma subpasta não restringe o
`git diff HEAD --` executado pelo servidor. `base` é uma referência Git, não
um lugar para embutir opções. Não invente parâmetros de filtragem.

Inspecione `git diff --stat` e `git status --short` antes. Arquivos não
rastreados não entram no diff; revise-os por caminho explícito. Para diff grande,
obtenha `git diff HEAD -- <caminhos>` localmente e use somente o trecho necessário
em uma chamada limitada de `local_ask` (quando compensar), ou faça revisão direta.
Se houver truncamento, não declare revisão completa.

### Logs e erros simples — opcional, com o modelo coder

Uso **opcional**, quando ler o log inteiro custaria mais contexto pago do que a
pergunta vale: triar uma falha de teste simples, explicar um erro de tipo,
sugerir onde corrigir.

1. **Escolha o modelo** com `ollama list`: prefira `qwen2.5-coder:7b`;
   `deepseek-coder-v2:16b` (~60 s por resposta) só se o outro faltar. Nenhum
   coder instalado → leitura direta, sem download.
2. **Sanitize antes**: só o trecho relevante (a falha, não o log inteiro), sem
   credencial, token, connection string, e-mail/CPF/telefone de cliente nem
   payload de webhook. Grave num arquivo ignorado pelo Git (ex.:
   `.make-reports/trecho.md`).
3. **Pergunte curto** com `local_ask` (`files` = o trecho, até 5 itens com
   `arquivo:linha`), no orçamento de tempo acima.
4. **A resposta é pista.** O modelo principal confirma no código e decide.

O modelo local **nunca executa comandos nem altera o projeto**: as ferramentas
daqui só leem e respondem, e nenhuma resposta vira comando ou edição sem o
agente principal verificar — e, se for destrutivo, sem autorização do usuário.

## O índice semântico

Fica em `~/.claude/local-agent/index/`, com um par `.meta.json` + `.vec.bin`
**por projeto** — os projetos não conflitam entre si. Cada trecho indexado
guarda o caminho e a faixa de linhas, que é o que `local_search` devolve.

O índice não se atualiza sozinho: depois de uma leva grande de mudanças, rode
`local_index` (incremental) para a busca não apontar para linhas antigas.

## Nunca delegar ao Ollama sozinho

O modelo local ajuda em **busca, leitura, resumo, comparação e revisão
repetitiva**. Fora disso, a decisão e a escrita são do modelo principal:

- **Arquitetura** e trade-offs de design
- **Migrations** e mudanças de schema
- **Autenticação e permissões**
- **Segurança** (secrets, exposição de dados, superfície pública)
- **Regras financeiras** (preço, desconto, cobrança, contrato)
- **Alterações destrutivas** (apagar, resetar, sobrescrever, forçar push)
- **Edição de código** em geral — introduz regressões sutis
- **Precisão fina** de framework/bibliotecas deste projeto

Saída do modelo local é insumo, nunca decisão. Vale como pista a verificar, não
como fato: confirme no código antes de agir.

## Se o agente for o Codex CLI

Só quando o usuário pedir (ver "Qual agente e modelo").

O `~/.codex/config.toml` tem um perfil `local` que põe o `qwen2.5-coder:7b` no
comando do Codex — ou seja, com poder de executar comandos e editar arquivos.
Neste repositório, não use esse perfil para editar ou executar. Se for
necessário, só em modo leitura (`codex --profile local --sandbox read-only`) e
com a mesma regra acima: resposta local é pista, não ação.

O Codex CLI lê a própria configuração de MCP em `~/.codex/config.toml` (formato
TOML), não o `.mcp.json` do Claude Code (JSON) — são convenções diferentes.
Em 2026-09-12, as ferramentas `local-agent` estavam disponíveis nesta sessão e
`local_status` respondeu após iniciar o Ollama. Confira as ferramentas disponíveis
antes de configurar outra instância. Exemplo para uma instalação ainda sem MCP:

    [mcp_servers.local-agent]
    command = "C:\\Program Files\\nodejs\\node.exe"
    args = ["C:\\Users\\CLIENTE\\.claude\\local-agent\\server.mjs"]
    env = { OLLAMA_HOST = "http://localhost:11434", OLLAMA_MODEL = "deepseek-coder-v2:16b", OLLAMA_EMBED_MODEL = "nomic-embed-text", OLLAMA_NUM_CTX = "16384", OLLAMA_KEEP_ALIVE = "10m", OLLAMA_TIMEOUT_MS = "900000" }

Confirme a sintaxe na documentação do Codex e os modelos em `local_status` antes
de aplicar o exemplo; ele não define o modelo nem o timeout da sessão atual.

## Repositório público

O GitHub deste projeto é público. Antes de qualquer commit ou push:

- Revise `git diff` e os arquivos novos. Não use `git add .` nem `git add -A`.
- Com as mudanças já no stage, rode `powershell -File scripts/verificar-segredos.ps1`. A saída não mostra o valor de segredo.
- O push só sai depois da mesma checagem nos commits novos, pelo hook `.githooks/pre-push`. Ative uma vez por clone: `git config core.hooksPath .githooks`. Sem gitleaks no PATH (ou em `GITLEAKS_PATH`), o push é bloqueado. Não use `--no-verify`.
- Não versione `.env` real, token, chave privada, certificado, dump, backup, dado de cliente, peça jurídica, preço, margem, roadmap interno ou relatório da FORGE.
- Documentação necessária ao desenvolvimento usa exemplo fictício. O original sensível fica fora do Git, em disco privado.
- Não publique relatório de auditoria de segurança.
- Não reescreva histórico e não faça force push. Não rotacione credencial de produção sem a FORGE.
- A `main` exige pull request e o check `ci`. Publicar a imagem não troca o container em produção.
