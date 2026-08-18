# AGENTS.md — Manual operacional dos agentes

Como operar os agentes pagos (Claude Code, Codex CLI) junto do Ollama/MCP local
nesta máquina: ferramentas, limites, custos e ordem de trabalho.

Os outros documentos de governança, para não procurar no lugar errado:

| Documento                      | Responde                                                                                     |
| ------------------------------ | -------------------------------------------------------------------------------------------- |
| `CLAUDE.md`                    | regras permanentes de engenharia (reuso, escopo, tenant, migrations, segurança, testes, Git) |
| `docs/architecture.md`         | mapa real do sistema — camadas, domínios, helpers                                            |
| `docs/engineering-workflow.md` | processo de cada feature, etapa a etapa                                                      |
| **`AGENTS.md`** (este)         | ferramentas locais: quais são, quanto custam, onde falham                                    |

Nenhum deles é repetido aqui.

## Máquina e modelos

Ryzen 5700G, 15 GB RAM, **sem GPU dedicada** → tudo roda em CPU. Isso define
todos os limites abaixo.

| Modelo                  | Papel      | Tamanho | Velocidade em CPU          |
| ----------------------- | ---------- | ------- | -------------------------- |
| `nomic-embed-text`      | embeddings | 274 MB  | ~4 s por busca             |
| `deepseek-coder-v2:16b` | geração    | 8,9 GB  | ~10 tok/s (~60 s/resposta) |

`deepseek-coder-v2:16b` é MoE (~2,4 B parâmetros ativos por token) — por isso
roda em CPU, mas não é interativo. Com o modelo carregado a RAM livre cai
bastante: evite chamadas de geração em paralelo com Docker, build ou muitas abas
abertas.

O servidor MCP `local-agent` fica em `~/.claude/local-agent/` — **um só Ollama
compartilhado por todos os projetos desta máquina**, registrado no `.mcp.json`
deste repositório. As ferramentas leem os arquivos localmente e devolvem só a
resposta: o conteúdo bruto **não entra no contexto do modelo pago**. É daí que
vem a economia de tokens.

## Preparar o ambiente

    ollama serve                          # o servidor NÃO sobe sozinho no boot
    ollama pull nomic-embed-text          # embeddings — já instalado
    ollama pull deepseek-coder-v2:16b     # geração — já instalado

**`fetch failed` tem duas causas distintas** — diagnostique antes de reagir:

1. **Servidor fora do ar.** `local_status` também falha. Rode `ollama serve`.
2. **Entrada grande demais.** `local_status` responde normalmente, mas a chamada
   estoura o timeout do cliente. Aqui insistir não resolve: reduza o escopo
   (menos arquivos, trecho em vez de arquivo inteiro) ou leia direto.

`local_status` é o desempate: mostra servidor, modelo padrão, modelos instalados
e o estado do índice deste projeto.

## Fluxo padrão

    local_search  →  entender/reutilizar  →  modelo principal implementa
                  →  testes (make check)  →  local_git_review

Qual ferramenta em cada momento: a busca abre o trabalho, o modelo principal
edita o código, e a revisão do diff fecha. O processo completo de uma feature —
auditoria, plano, validação, segurança, microfases, Git — está em
**`docs/engineering-workflow.md`**, que é a autoridade sobre as etapas; aqui
está só o papel das ferramentas dentro delas.

## Ferramentas

### `local_search` — primeira opção, sempre

Busca semântica no índice de embeddings **deste** projeto: encontra por
significado, não por texto literal.

- ~4 s por busca, **custo zero de token**
- Prefira a Grep e a abrir arquivos quando a pergunta for "onde está X?"
- Devolve `arquivo:linha` — leia só o trecho que interessa
- **Confie no top-1/top-2; a cauda é ruído.** Score não serve de corte
- `path_filter` (regex) e `top_k` estreitam o resultado quando o tema é amplo
- Não devolveu nada? O índice deste projeto ainda não existe → `local_index`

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

O Codex CLI lê a própria configuração de MCP em `~/.codex/config.toml` (formato
TOML), não o `.mcp.json` do Claude Code (JSON) — são convenções diferentes.
**Isto ainda não foi verificado nesta máquina** (o Codex CLI não estava
instalado quando este arquivo foi criado). Para ativar o mesmo `local-agent`
aqui, adicione ao `config.toml` do Codex algo equivalente a:

    [mcp_servers.local-agent]
    command = "C:\\Program Files\\nodejs\\node.exe"
    args = ["C:\\Users\\CLIENTE\\.claude\\local-agent\\server.mjs"]
    env = { OLLAMA_HOST = "http://localhost:11434", OLLAMA_MODEL = "deepseek-coder-v2:16b", OLLAMA_EMBED_MODEL = "nomic-embed-text", OLLAMA_NUM_CTX = "16384", OLLAMA_KEEP_ALIVE = "10m", OLLAMA_TIMEOUT_MS = "900000" }

Confirme a sintaxe exata na documentação do Codex antes de usar — não testado.
