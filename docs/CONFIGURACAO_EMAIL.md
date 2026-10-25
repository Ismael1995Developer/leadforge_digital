# 📧 Configuração do Sistema de E-mail

## Variáveis de Ambiente Necessárias

**Importante**:

- Em **desenvolvimento local**: use o arquivo `.env.local`
- Em **produção/Docker**: use o arquivo `.env`

Crie o arquivo apropriado na raiz do projeto com as seguintes variáveis:

```env
# ============================================
# Configurações do Servidor de E-mail SMTP
# ============================================
# Configurações baseadas no Hostinger

# Servidor SMTP (Hostinger)
SMTP_HOST=smtp.hostinger.com
SMTP_PORT=465
SMTP_SECURE=true

# Credenciais de autenticação
SMTP_USER=contato@ismaelcode.dev.br
SMTP_PASS=sua_senha_aqui

# Email de envio (pode ser diferente do SMTP_USER)
EMAIL_FROM=contato@ismaelcode.dev.br
EMAIL_FROM_NAME=José Ismael - Portfolio

# Email do administrador (onde receber mensagens de contato)
EMAIL_ADMIN=contato@ismaelcode.dev.br
```

## 🔧 Configurações do Hostinger

Baseado nas configurações do painel Hostinger:

- **Servidor SMTP**: `smtp.hostinger.com`
- **Porta**: `465` (SSL/TLS)
- **Segurança**: SSL/TLS habilitado

### Outras configurações disponíveis:

- **IMAP** (recebimento): `imap.hostinger.com:993` (SSL/TLS)
- **POP** (recebimento): `pop.hostinger.com:995` (SSL/TLS)

## ✅ Verificar Configuração

Após configurar as variáveis de ambiente, você pode verificar se está tudo correto:

```bash
# Iniciar o servidor de desenvolvimento
npm run dev

# Em outro terminal, testar a API
curl http://localhost:3000/api/email/send
```

Ou acesse: `http://localhost:3000/api/email/send` no navegador.

## 📝 Como Usar

O sistema de e-mail já está integrado ao formulário de contato (`/personal/contato`). Quando um usuário enviar o formulário:

1. Um e-mail será enviado para `EMAIL_ADMIN` com os dados do formulário
2. Uma confirmação automática será enviada para o e-mail do cliente

## 🚀 Uso Programático

Veja o arquivo `Back_end/src/lib/email/README.md` para exemplos de uso programático da biblioteca de e-mail.

## ⚠️ Importante

- **NUNCA** commite os arquivos `.env.local` ou `.env` no Git
- Use `.env.local` para desenvolvimento local
- Use `.env` para produção/Docker (conforme configurado no docker-compose.yml)
- Use variáveis de ambiente diferentes para desenvolvimento e produção
- Mantenha as senhas seguras e use credenciais de produção apenas no servidor
