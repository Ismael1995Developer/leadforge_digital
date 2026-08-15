# CLAUDE.md

## Delegação ao modelo local (economia de tokens)

Servidor MCP `local-agent` (compartilhado em `~/.claude/local-agent/`, um só
Ollama para todos os projetos desta máquina) registrado em `.mcp.json` deste
projeto. As ferramentas leem os arquivos localmente e devolvem só a resposta —
o conteúdo bruto **não entra no contexto**. É daí que vem a economia.

Hardware: Ryzen 5700G, 15 GB RAM, **sem GPU dedicada** → tudo roda em CPU.

### `local_search` — use como PRIMEIRA opção

Busca semântica sobre o índice de embeddings (`nomic-embed-text`) **deste**
projeto. Encontra por significado, não por texto literal.

- **~4s por busca, custo zero de token**
- Prefira a Grep e a abrir arquivos quando a pergunta for "onde está X?"
- Devolve `arquivo:linha` — leia só o trecho que interessa
- **Confie no top-1/top-2; a cauda é ruído.** Score não serve de corte.

Se a busca não devolver nada, o índice deste projeto ainda não existe: rode
`local_index` primeiro (depois disso é incremental, só reprocessa o que mudou).

### `local_ask` / `local_digest` / `local_git_review` — use com parcimônia

Rodam o `deepseek-coder-v2:16b` (MoE, ~2,4B parâmetros ativos por token) em
CPU: girando em torno de **~10 tokens/s**, ~60s para uma resposta de tamanho
médio, mais na primeira chamada (carregar o modelo do disco). Não é
interativo. Com o modelo carregado a RAM livre da máquina cai bastante — evite
chamadas nesse grupo em paralelo com outros apps pesados (Docker, muitas abas).

- `local_git_review` → triagem de diff e mensagem de commit (bom custo-benefício)
- `local_digest` → reconhecer módulo desconhecido; **avise antes**, `max_files<=8`
- `local_ask` → só quando a leitura direta custaria mais de ~5k tokens

### Não delegue ao modelo local

- Decisões de arquitetura e trade-offs
- Edição de código (introduz regressões sutis)
- Precisão em detalhes finos do framework/bibliotecas deste projeto

### Regra prática

`local_search` é quase sempre vantajoso — rápido e grátis. Já as ferramentas de
geração só compensam quando substituem a leitura de bastante código; abaixo de
~5k tokens, ler direto é mais rápido _e_ mais confiável.

## Manutenção do índice

    ollama pull nomic-embed-text          # embeddings (274 MB) — já instalado, compartilhado
    ollama pull deepseek-coder-v2:16b     # geração (8,9 GB) — já instalado, compartilhado

Índice em `~/.claude/local-agent/index/`, um par `.meta.json` + `.vec.bin` por
projeto (não conflita com os outros). Reconstrução total pode levar minutos
dependendo do tamanho do projeto; incremental depois disso é rápido.
