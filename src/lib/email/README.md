# Sistema de E-mail

Sistema completo para envio de e-mails através do servidor SMTP do Hostinger.

## 📋 Configuração

### Variáveis de Ambiente

Adicione as seguintes variáveis no arquivo `.env.local`:

```env
# Servidor SMTP (Hostinger)
SMTP_HOST=smtp.hostinger.com
SMTP_PORT=465
SMTP_SECURE=true

# Credenciais
SMTP_USER=contato@ismaelcode.dev.br
SMTP_PASS=sua_senha_aqui

# Email de envio
EMAIL_FROM=contato@ismaelcode.dev.br
EMAIL_FROM_NAME=José Ismael - Portfolio

# Email do administrador
EMAIL_ADMIN=contato@ismaelcode.dev.br
```

### Configurações do Hostinger

Baseado nas configurações do Hostinger:

- **SMTP**: `smtp.hostinger.com:465` (SSL/TLS)
- **IMAP**: `imap.hostinger.com:993` (SSL/TLS)
- **POP**: `pop.hostinger.com:995` (SSL/TLS)

## 🚀 Uso

### Via API Route

```typescript
// Enviar formulário de contato
const response = await fetch("/api/email/send", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    type: "contact",
    data: {
      nome: "João Silva",
      email: "joao@example.com",
      telefone: "(54) 99999-9999",
      servico: "Landing Page",
      mensagem: "Gostaria de solicitar um orçamento...",
    },
  }),
});
```

### Diretamente (Server-side)

```typescript
import { sendEmail, emailTemplates } from "@/lib/email";

// Enviar e-mail customizado
const result = await sendEmail({
  to: "destinatario@example.com",
  subject: "Assunto do E-mail",
  html: emailTemplates.contactForm({
    nome: "João",
    email: "joao@example.com",
    servico: "Landing Page",
    mensagem: "Mensagem...",
  }),
});
```

## 📧 Tipos de E-mail

### 1. Formulário de Contato (`type: "contact"`)

Envia e-mail para o administrador e confirmação para o cliente.

```json
{
  "type": "contact",
  "data": {
    "nome": "string",
    "email": "string",
    "telefone": "string (opcional)",
    "servico": "string",
    "mensagem": "string"
  }
}
```

### 2. Notificação (`type: "notification"`)

E-mail de notificação genérico.

```json
{
  "type": "notification",
  "to": "destinatario@example.com",
  "subject": "Assunto",
  "html": "<p>Conteúdo HTML</p>",
  "data": {} // opcional
}
```

### 3. Customizado (`type: "custom"`)

E-mail totalmente customizado.

```json
{
  "type": "custom",
  "to": "destinatario@example.com",
  "subject": "Assunto",
  "html": "<p>HTML customizado</p>",
  "replyTo": "reply@example.com" // opcional
}
```

## 📚 Templates Disponíveis

### `emailTemplates.contactForm(data)`

Template formatado para mensagens de formulário de contato.

### `emailTemplates.contactConfirmation(data)`

Template de confirmação para o cliente após envio.

## 🔍 Verificar Configuração

```bash
# Via GET /api/email/send
curl http://localhost:3000/api/email/send
```

Retorna:

```json
{
  "configured": true,
  "message": "Configuração de e-mail válida"
}
```

## ⚠️ Troubleshooting

### Erro: "Configuração de e-mail não encontrada"

- Verifique se as variáveis de ambiente estão configuradas no `.env.local`
- Reinicie o servidor após adicionar variáveis de ambiente

### Erro: "Não foi possível conectar ao servidor de e-mail"

- Verifique se as credenciais estão corretas
- Verifique se a porta 465 está aberta (SSL/TLS)
- Teste com outro cliente de e-mail (Thunderbird, Outlook) para validar credenciais

### E-mails não chegam

- Verifique a pasta de spam
- Verifique se o e-mail destinatário está correto
- Verifique os logs do servidor para erros

## 📝 Notas

- O sistema envia automaticamente uma confirmação para o cliente quando o tipo é `contact`
- O campo `replyTo` é configurado automaticamente para o e-mail do cliente
- Todos os e-mails são enviados com formato HTML e texto plano (fallback)
