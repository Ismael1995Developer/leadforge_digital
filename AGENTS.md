# AGENTS.md

## Regra para qualquer agente de código (Codex, Claude Code, etc.): priorize o modelo local

Esta máquina tem um Ollama local rodando (`http://localhost:11434`), com um
servidor MCP `local-agent` já configurado para o Claude Code em `.mcp.json`
(`local_search`, `local_ask`, `local_digest`, `local_git_review`, `local_index`).
Antes de ler arquivos inteiros ou fazer buscas amplas pelo repositório, prefira
essas ferramentas — elas rodam localmente e a resposta (não o conteúdo bruto)
é o que entra no contexto do modelo pago. É daí que vem a economia de tokens.

Hardware: Ryzen 5700G, 15 GB RAM, sem GPU dedicada → tudo roda em CPU. Modelo
de geração: `deepseek-coder-v2:16b` (~10 tokens/s); embeddings: `nomic-embed-text`.

### Se o agente for o Codex CLI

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

### Regra prática

- Buscar "onde está X" → `local_search` primeiro (segundos, custo zero).
- Entender um módulo/arquivo desconhecido, ou revisar um diff → `local_ask` /
  `local_digest` / `local_git_review`, com parcimônia (~60s por chamada).
- Decisões de arquitetura, edição de código e precisão fina de framework →
  sempre no modelo principal, nunca delegado ao modelo local.
- Se a busca semântica não retornar nada, rode `local_index` primeiro (o
  índice é por projeto e ainda pode não existir aqui).
