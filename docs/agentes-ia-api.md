# Agentes de IA — acesso à API por chave

Como um agente de IA (Claude, n8n, um script) acessa o LeadForge em nome
próprio. Decisão do proprietário de 2026-10-06; arquitetura em
`docs/architecture.md` ("Chaves de API dos agentes de IA").

## 1. Criar o agente e a chave

1. **Configurações → Usuários → Novo usuário**, tipo **Agente de IA**. Marque
   os espaços em que ele trabalha (marketing, solar…). Agente nunca é admin e
   não tem senha.
2. Edite o agente: na seção **Chaves de API**, dê um nome à chave
   (ex.: "Claude — tarefas"), escolha a validade e clique em **Gerar chave**.
3. **Copie a chave na hora.** Ela aparece uma única vez; depois só o começo
   (`lfk_xxxxxxxx…`) fica visível. Perdeu? Revogue e gere outra.

Só o dono da conta gera e revoga chaves. Cada agente tem no máximo 5 chaves
ativas.

## 2. Chamar a API

Envie a chave no header `Authorization` e, se o agente tiver mais de um
espaço, o espaço em `X-LeadForge-Space`:

```bash
curl https://leadforgedigital.com.br/api/painel/tarefas \
  -H "Authorization: Bearer $LEADFORGE_API_KEY" \
  -H "X-LeadForge-Space: marketing"
```

- Guarde a chave em variável de ambiente ou cofre do agente — **nunca** em
  código, prompt, repositório, log ou mensagem.
- O agente acessa as mesmas rotas `/api/painel/*` de um colaborador, nos
  espaços dele: tarefas e cronômetro de IA, chamados, CRM, prospecção.
- Tudo o que ele faz fica registrado no nome dele.

## 3. Respostas de erro

| Status | Quando |
| --- | --- |
| 401 | Chave ausente, errada, revogada, expirada, ou agente desativado. A resposta nunca diz qual. |
| 403 | Espaço do header fora dos espaços do agente; rota de administrador; rota da conta pessoal (2FA, Telegram). |
| 400 | Agente com mais de um espaço chamou sem `X-LeadForge-Space`. |
| 429 | Mais de 300 requisições por minuto com a mesma chave. Espere os segundos indicados. |

## 4. O que a chave nunca faz

- Entrar no painel (`/dashboard`) — o painel é só com login.
- Administrar: usuários, permissões, configurações, Master.
- Mexer em 2FA ou no Telegram pessoal.
- Ver ou gerar outras chaves.

## 5. Rotação e incidente

- **Rotação:** gere a chave nova, troque no agente, revogue a antiga.
- **Vazou?** Revogue na hora (vale na próxima requisição) e gere outra. A
  coluna "último uso" ajuda a ver se a chave antiga ainda estava em uso.
