# Orquestração local de engenharia

Objetivo: economizar leitura no agente principal sem trocar qualidade por
sequências lentas de modelos. A coordenação é determinística, orientada pela
Skill do projeto. Nenhum modelo local ganha permissão de editar ou executar
comandos a partir de suas respostas.

## Divisão de responsabilidades

| Etapa | Executor | Critério |
| --- | --- | --- |
| Localizar símbolo/caminho | `rg`, `rg --files` | Busca exata; custo de geração zero. |
| Localizar responsabilidade | `local_search` + nomic | Reutiliza MCP/índice existentes; sem índice, usar busca textual. |
| Resumir código existente | `make agent-summary` | Até 2 arquivos pequenos, somente quando poupar leitura. |
| Triar mudanças | `make agent-review` | Diff explícito + arquivos novos; conferir achados no código. |
| Triar log sanitizado ou erro simples (opcional) | `local_ask` + modelo coder de `ollama list` | Trecho sanitizado; resposta é pista. Ver `AGENTS.md`. |
| Arquitetura, segurança, finanças, migrations e edição | Modelo principal | Entender contratos, reutilizar e decidir com evidências. |
| Verificação | Makefile, ferramentas e testes existentes | Resultados determinísticos, no nível de `docs/politica-de-validacao.md`; não pedir ao LLM para adivinhar se passa. |

Há um modelo de embeddings e um de geração local, com papéis diferentes.
Resumo e revisão recebem instruções especializadas, mas compartilham os pesos
para evitar alternância de modelos em CPU. O modelo principal coordena o fluxo.
Um novo modelo só deve assumir um papel após medição nessa tarefa.

## Comandos

```text
make agent-status
make agent-summary FILES="Front_End/src/utils/documento.ts"
make agent-review FILES="scripts/ship.sh"
make check-agent
make check
```

O padrão e os limites ficam em `scripts/local-agent.config.json`, sem alterar
`~/.codex/config.toml`, `.mcp.json` ou o servidor compartilhado. `make agent-status`
mostra configuração, modelos instalados e carregados. Para caminhos com espaços
ou caracteres de shell, prefira argumentos diretos devidamente citados:

```text
node scripts/local-agent.mjs review "Front_End/src/app/(panel)/dashboard/page.tsx"
```

`FILES` não aceita globs nem diretórios. Arquivos removidos, material grande e
mudanças em mais arquivos exigem recorte menor ou revisão direta. Os caminhos
do Git são literais, inclusive rotas Next com colchetes. O leitor `readBundle`
é reutilizado do MCP em `~/.claude/local-agent/files.mjs`; outra instalação pode
indicar sua pasta por `LOCAL_AGENT_HOME`.

## Controle de custo e tempo

- Uma chamada por comando, contexto 4.096, saída de até 256 tokens, thinking
  desligado e timeout de 60 s. As configurações efetivas ficam no JSON.
- Cache local por conteúdo/diff, tarefa, instruções, parâmetros e digest do
  modelo, válido por 24 h. Alterações invalidam a chave. Resultados incompletos
  e falhas não são reutilizados como revisão concluída.
- Saída com métricas reais de carga, geração e contagem de tokens local.
  Essas contagens não medem a economia total de tokens pagos.
- Uma trava compartilhada pelos comandos deste orquestrador impede sobreposição
  entre suas instâncias. O MCP original e outros programas não participam dessa
  trava; não os iniciar em paralelo. Outro modelo carregado faz o comando recusar
  a chamada, sem descarregá-lo à força.
- As chamadas normais usam `keep_alive: 0`; após a análise o modelo é liberado.
  Isso favorece RAM livre para a aplicação/build. O benchmark mantém o modelo
  durante seus casos para medir separadamente carga e execução aquecida.
- Após timeout ou resposta truncada, usar o modelo principal. Não tentar
  automaticamente outro modelo, aumentar contexto ou repetir a mesma entrada.
- Conteúdo, respostas e medições ficam em `.agent-cache/`, ignorado pelo Git.
  A API é restrita a loopback. Arquivos sensíveis conhecidos, links simbólicos e
  caminhos externos são recusados. Ainda selecionar somente material de código;
  filtragem por nome não identifica segredos indevidamente gravados em código.

## Validação e Makefile

`make check-agent` verifica isolamento de caminhos, cache, interrupção real,
truncamento, concorrência e seleção literal no Git, sem banco nem Ollama.

`make check`/`make ship` reutilizam `requireTestDatabaseUrl` antes de qualquer
etapa. Sem `TEST_DATABASE_URL` para banco dedicado `_test`/`_ci`, o fluxo para e
grava `.make-reports/erros.md`. O guard valida o destino declarado; provisionar o
banco e aplicar o schema continuam sendo pré-requisitos. Não é bypass dos testes.
Quando rodar cada um: `docs/politica-de-validacao.md`.

Os comandos de agente nunca fazem commit/push. Os achados anteriores de staging
amplo e tratamento da falha de commit em `ship.sh` continuam fora desta mudança.

## Medição dos modelos

`make agent-bench` executa os candidatos sequencialmente com os mesmos casos:
reuso de helper, defeito de divisão por zero e controle sem defeito. Salva
respostas, acertos e tempos em `.agent-cache/benchmark.json`. Não muda o modelo
sozinho. Trata-se de amostra sintética pequena, não certificação de agente
autônomo ou avaliação de todo o repositório.

Medição em 2026-09-12, CPU Ryzen 5700G, contexto 4.096 e saída limitada:

| Modelo | Acertos | Primeira carga | Chamadas aquecidas | Decisão |
| --- | ---: | ---: | ---: | --- |
| `qwen3.5:4b` | 2/3 | 13,49 s (15,92 s total) | 3,04–3,87 s | Padrão de triagem local. |
| `qwen2.5-coder:7b` | 2/3 | 32,96 s (37,32 s total) | 2,64–5,18 s | Mantido instalado para comparação manual. |

Ambos falharam parcialmente no caso de divisão por zero: nenhum pode validar
correção ou ausência de bugs sozinho. O Qwen 3.5 foi escolhido pela economia de
RAM e carga, sem diferença de acertos nesta amostra. O DeepSeek não foi repetido:
medições anteriores nesta máquina já mostraram lentidão incompatível com o teto
da etapa. Reavaliar o padrão quando os casos de referência crescerem ou o
hardware mudar.

Em uso real, o resumo de `Front_End/src/utils/documento.ts` processou 793 tokens de entrada
e gerou 139 em 48,02 s, incluindo 13,76 s de carga. A repetição com o mesmo
conteúdo veio do cache em 127 ms. Isso confirma que o cache traz o maior ganho
nas consultas repetidas e que a primeira geração ainda deve ser usada somente
quando evitar uma leitura maior pelo agente principal.

Referências oficiais usadas para opções e métricas:
[API chat](https://docs.ollama.com/api/chat),
[controle de thinking](https://docs.ollama.com/capabilities/thinking),
[Qwen3.5 4B](https://ollama.com/library/qwen3.5:4b).
