# LeadForge OS — Plano de Engenharia e Roadmap de Execução

> Documento técnico de fundação para construir o **LeadForge OS**: um sistema que começa como
> MVP enxuto (substituto do ClickUp no dia a dia) e evolui, módulo a módulo, até um ERP completo
> para a operação da LeadForge Digital — com potencial futuro de virar SaaS para outras agências.
>
> **Stack:** Next.js + NestJS (TypeScript) · Tailwind + shadcn/ui · PostgreSQL + Prisma · Python (FastAPI) para tarefas pesadas · N8N como motor de automação · Docker na VPS.
>
> **Modelo de trabalho:** solo + IA (Claude Code / Cursor) · ~10–15 h/semana.
>
> **Versão:** v1 · base: Docs 01–06 + Modelos comerciais + Backlog de Projetos LeadForge OS.

---

## 0. Como usar este documento

Este não é um documento para ler de uma vez e guardar. Ele é um **mapa de execução**. A ideia é:

1. Ler as seções 1 a 6 uma vez para entender as decisões e o porquê de cada uma.
2. Trabalhar a partir da **seção 7 (Roadmap por fases)** como sua lista de sprints.
3. Quando for codar com o Claude Code/Cursor, copiar o trecho relevante (schema da seção 5, contrato de auth da seção 4, fase atual da seção 7) direto para o prompt do agente.
4. Manter este `.md` dentro do repositório (`/docs/PLANO.md`) e ir marcando o que foi concluído.

Cada fase é uma **fatia vertical** (do banco até a tela) que entrega algo usável. Você nunca fica meses sem ter o que usar.

---

## 1. Visão geral e estratégia do produto

### 1.1 O que é o LeadForge OS

Um sistema central que substitui aos poucos o ClickUp e centraliza **clientes, serviços, combos, preços, tarefas, CRM, financeiro, automações e prospecção** — começando pelo que mais te economiza tempo hoje e crescendo conforme a operação amadurece.

### 1.2 Princípio condutor: nunca quebrar o que funciona

A LeadForge **já opera** (clientes ativos, ClickUp estruturado, combos precificados, calendários de conteúdo). O OS não pode parar a operação para ser construído. Por isso:

- Cada fase entrega valor **isolado e usável** (você usa a Fase 1 enquanto constrói a Fase 2).
- O ClickUp continua sendo a fonte da verdade **até** o módulo equivalente do OS estar estável. Migração é gradual, módulo a módulo.
- Seus dados já trabalhados (79 serviços, combos, modelos de proposta/briefing/follow-up) viram **seed** do banco — você não recomeça do zero.

### 1.3 Suas prioridades e como elas moldam o roadmap

Você definiu a ordem de prioridade do MVP assim:

| Prioridade | Objetivo                                        | Vira qual bloco do roadmap                                                          |
| ---------- | ----------------------------------------------- | ----------------------------------------------------------------------------------- |
| 1º         | Substituir o ClickUp no dia a dia               | **Fase 1 — Núcleo Operacional** (Clientes, Tarefas/Kanban, Meu Dia, Captura Rápida) |
| 2º         | Site + login pronto para captar clientes        | **Fase 2 — Site público + Login seguro**                                            |
| 3º         | Automatizar prospecção (Radar de Oportunidades) | **Fase 6 — Prospecção** (mais complexa; entra depois da base)                       |
| 4º         | CRM + financeiro para organizar a operação      | **Fase 3 (CRM)** + **Fase 4 (Financeiro)**                                          |

> **Decisão importante de sequência:** o Radar de Oportunidades é o seu 3º desejo, mas é tecnicamente o item mais pesado (scraping/APIs externas, anti-bot, serviço Python, custo de API). Construí-lo cedo, antes de ter clientes/CRM/tarefas no sistema, gera um módulo "solto" sem onde registrar o lead encontrado. Por isso ele entra na **Fase 6** — mas com uma **versão MVP simples já na Fase 5** (busca via Google Places API + score manual), para você começar a colher valor antes da automação completa. Detalho na seção 7.

---

## 2. Decisões de arquitetura (com justificativas)

### 2.1 Stack confirmada

| Camada         | Tecnologia                               | Por quê                                                                                                                        |
| -------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Frontend       | **Next.js 15 (App Router) + TypeScript** | SSR/SSG para o site público (SEO), client components para o app. Um framework só para site + app.                              |
| Estilo/UI      | **Tailwind CSS + shadcn/ui**             | shadcn dá componentes acessíveis e editáveis (você é dono do código), e casa com a identidade da marca.                        |
| Backend        | **NestJS + TypeScript**                  | Estrutura opinativa (módulos, guards, pipes) que organiza bem um sistema que vai crescer muito. Compartilha tipos com o front. |
| Banco          | **PostgreSQL 16**                        | Relacional, robusto, JSONB para campos flexíveis, ótimo para financeiro/CRM.                                                   |
| ORM            | **Prisma**                               | Migrations versionadas, type-safety ponta a ponta, schema legível.                                                             |
| Serviço pesado | **Python + FastAPI**                     | Prospecção, auditoria de site, análise de dados, orquestração de IA. Roda separado do app TS.                                  |
| Automação      | **N8N** (já na VPS)                      | Motor de automação visual. O OS decide, o N8N executa, o OS registra.                                                          |
| Fila/Jobs      | **BullMQ + Redis**                       | Tarefas assíncronas (envio de e-mail, geração de relatório, disparo de webhook).                                               |
| Infra          | **Docker + Docker Compose** na VPS       | Tudo isolado em containers; fácil subir/derrubar.                                                                              |

### 2.2 Monorepo (recomendado)

Use um **monorepo** com `pnpm workspaces` (+ Turborepo opcional). Estrutura sugerida:

```
leadforge-os/
├─ apps/
│  ├─ web/            # Next.js (site público + app autenticado)
│  └─ api/            # NestJS (API REST/GraphQL)
├─ services/
│  └─ intel/          # Python FastAPI (prospecção, auditoria, IA)
├─ packages/
│  ├─ types/          # tipos/DTOs compartilhados entre web e api
│  ├─ ui/             # design system (componentes shadcn customizados)
│  └─ config/         # eslint, tsconfig, tailwind preset compartilhados
├─ infra/
│  ├─ docker-compose.yml
│  └─ nginx/          # ou Caddy (reverse proxy + SSL)
├─ docs/
│  └─ PLANO.md        # este documento
└─ package.json
```

**Por que monorepo:** front e back em TypeScript compartilham os mesmos tipos (`packages/types`). Quando você cria um endpoint na API, o front consome com o tipo certo — menos bug, menos retrabalho. Para solo + IA, isso acelera muito.

### 2.3 Single-tenant agora, multi-tenant depois — mas prepare o terreno

Você escolheu **single-tenant primeiro** (só LeadForge), refatorando depois. Concordo: é o caminho mais rápido para ter valor. **Porém**, dois cuidados baratos agora evitam uma refatoração dolorosa depois:

1. **Adicione um campo `tenantId` (ou `organizationId`) nas tabelas principais desde o início**, mesmo que tenha um único valor fixo (`tenantId = 'leadforge'`). Custa quase nada hoje e poupa uma migração gigante amanhã.
2. **Nunca filtre dados "no front".** Toda query no backend passa por um filtro de tenant (mesmo que hoje seja sempre o mesmo). Encapsule isso numa camada (ex: um `PrismaService` que injeta o `tenantId` automaticamente).

Assim, virar SaaS no futuro vira "ligar a chave", não "reescrever o sistema".

### 2.4 Onde entra o Python

Python entra **apenas onde o ecossistema TS é fraco ou onde o trabalho é pesado/assíncrono**:

- **Prospecção** (Radar de Oportunidades): consultas ao Google Places API, enriquecimento de dados.
- **Auditoria de site / Diagnóstico de presença digital**: checar SSL, velocidade, SEO, pixel, formulário, mobile.
- **Análise de dados e relatórios**: agregações, métricas de campanha.
- **Orquestração de IA**: prompts complexos, geração de propostas/relatórios, scoring.

Ele roda como **microserviço FastAPI** separado, chamado pela API NestJS ou pelo N8N. O app principal (clientes, tarefas, CRM, financeiro) **não depende** do Python para funcionar — se o serviço de intel cair, o resto do sistema segue de pé.

### 2.5 Onde entra o N8N (padrão "decide → executa → registra")

O N8N **não é o cérebro** do sistema — ele é o braço executor. O padrão (que seu backlog já intui corretamente):

```
[LeadForge OS]  --webhook-->  [N8N]  --faz o trabalho externo-->  [API/WhatsApp/E-mail/etc.]
       ^                                                                    |
       |________________ callback (registra resultado/log) _________________|
```

- O **OS decide** quando algo deve acontecer (ex.: "proposta enviada → criar follow-up").
- O **N8N executa** a integração externa (enviar mensagem, consultar API, mover dado).
- O **OS registra** o resultado numa tabela de `automation_runs` (sucesso, erro, payload).

Isso te dá rastreabilidade e evita transformar o N8N numa caixa-preta. Catálogo de automações concretas na **seção 8**.

### 2.6 Infra e deploy (recomendação pragmática)

Você tem VPS e quer controle, mas tem tempo limitado. Recomendo um **híbrido**:

| Componente          | Onde hospedar                                        | Motivo                                                                                                                                                      |
| ------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `web` (Next.js)     | **VPS (Docker)** ou **Vercel**                       | Vercel = deploy trivial, SSL e CDN grátis, zero ops. VPS = controle total. **Comece na Vercel** para o front, migre para a VPS depois se quiser consolidar. |
| `api` (NestJS)      | **VPS (Docker)**                                     | Backend, jobs e banco juntos, perto do N8N.                                                                                                                 |
| `intel` (Python)    | **VPS (Docker)**                                     | Tarefas pesadas, perto do banco.                                                                                                                            |
| PostgreSQL          | **VPS (Docker, volume persistente)** + backup diário | Faça **backup automatizado** (pg_dump → storage externo) desde o dia 1.                                                                                     |
| Redis               | **VPS (Docker)**                                     | Filas BullMQ.                                                                                                                                               |
| N8N                 | **VPS (já existe)**                                  | Mantém.                                                                                                                                                     |
| Reverse proxy + SSL | **Caddy** (recomendo) ou Nginx + Certbot             | Caddy faz HTTPS automático com 1 linha de config.                                                                                                           |

> **Regra de ouro de infra solo:** backup do banco automatizado e testado **antes** de colocar dado real. Perder a base de clientes/financeiro é catastrófico e 100% evitável.

---

## 3. Arquitetura do site + login (`ismaelcode.dev.br`)

### 3.1 Estrutura: site público + app autenticado no mesmo Next.js

O site (`ismaelcode.dev.br`) e o sistema (LeadForge OS) vivem no **mesmo app Next.js**, separados por _route groups_:

```
apps/web/app/
├─ (site)/                 # PÚBLICO — site institucional LeadForge
│  ├─ page.tsx             # home (marketing, proposta de valor)
│  ├─ servicos/            # combos, serviços, diferenciais
│  ├─ sobre/               # sobre a LeadForge / você
│  ├─ contato/             # formulário (com proteção anti-bot)
│  └─ diagnostico/         # "Diagnóstico digital gratuito" (isca de captação)
├─ (auth)/                 # login, 2FA, recuperação de senha
│  ├─ login/
│  ├─ 2fa/
│  └─ recuperar-senha/
└─ (app)/                  # PRIVADO — o LeadForge OS (protegido por sessão)
   ├─ meu-dia/
   ├─ clientes/
   ├─ tarefas/
   ├─ crm/
   ├─ financeiro/
   └─ ...
```

O **ícone de login** fica no header do site público e leva para `(auth)/login`. Após autenticar (+ 2FA), o usuário cai em `(app)/meu-dia`.

### 3.2 Estratégia de domínio

| Domínio                 | Aponta para          | Uso                                                   |
| ----------------------- | -------------------- | ----------------------------------------------------- |
| `ismaelcode.dev.br`     | route group `(site)` | Site institucional LeadForge + botão de login         |
| `app.ismaelcode.dev.br` | route group `(app)`  | O sistema (após login) — opcional, dá separação limpa |
| `api.ismaelcode.dev.br` | NestJS               | API backend                                           |

> **Observação estratégica (não técnica):** `ismaelcode.dev.br` é hoje o seu domínio pessoal de desenvolvedor. Transformá-lo no site da LeadForge mistura sua marca pessoal (analista/dev) com a marca da empresa. Funciona no começo, mas pondere registrar um domínio próprio da LeadForge (ex.: `leadforgedigital.com.br`) para o site comercial, mantendo `ismaelcode.dev.br` como seu portfólio pessoal/dev. Decisão sua — sigo o que preferir. Tecnicamente, trocar o domínio depois é trivial (DNS + config).

### 3.3 Branding LeadForge no site

Aplicar a identidade do **Doc 03** rigorosamente (a marca já está fechada — ver seção 6.1 para os tokens):

- Base azul-marinho escuro, gradiente laranja, ciano e branco. **Nunca preto como base.**
- Tipografia Montserrat (ExtraBold em títulos, Light em apoio).
- Elementos: monograma LF, bigorna, chama, seta de crescimento, motivos de pixel.
- Tom semiformal, educativo, estratégico. **Sem** linguagem de oferta/desconto, sem "fature X em poucos dias".
- Ícones em estilo de linha.

---

## 4. Segurança e autenticação (2FA + anti-bot)

Esta é a parte que você pediu para projetar com cuidado. A diretriz central: **não invente criptografia nem fluxo de auth do zero — use bibliotecas testadas em batalha e siga padrões.** O que segue é a arquitetura recomendada.

### 4.1 Modelo de autenticação

- **Hash de senha:** `argon2id` (preferível) via lib `argon2`. Nunca guardar senha em texto. (Se preferir, `bcrypt` é aceitável.)
- **Tokens:** JWT de **acesso curto** (~15 min) + **refresh token** em cookie `httpOnly`, `Secure`, `SameSite=strict`, com **rotação** a cada uso (detecta roubo de token).
- **Sessões:** o refresh token tem registro no banco (tabela `sessions`) para permitir _logout remoto_ e revogação.
- **Verificação de e-mail** obrigatória no cadastro.

> **Alternativa a considerar:** para ir mais rápido com segurança madura, avalie um provedor/biblioteca pronta — **Auth.js (NextAuth v5)**, **Supabase Auth** ou **Keycloak** (self-hosted, robusto, com 2FA nativo). Trade-off: menos controle fino, mais velocidade e menos risco de erro de segurança. Como o backend é NestJS e você quer aprender/controlar, o caminho "NestJS + Passport + argon2 + otplib" é defensável — mas saiba que existe o atalho seguro se faltar tempo.

### 4.2 Dois fatores (2FA)

- **TOTP** (compatível com Google Authenticator / Authy) via lib `otplib`.
- Fluxo: usuário ativa 2FA → gera `secret` → mostra QR Code → usuário confirma com um código → 2FA ativo.
- **Backup codes:** gerar ~8 códigos de uso único (guardados com hash) para recuperação se o usuário perder o celular.
- **Evolução futura:** WebAuthn / Passkeys (biometria, FIDO2) para login sem senha — deixa para depois do MVP.

### 4.3 Proteção contra bots e abuso

| Mecanismo            | Ferramenta                                                                    | Onde aplicar                                                        |
| -------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| CAPTCHA invisível    | **Cloudflare Turnstile** (grátis, respeita privacidade, melhor que reCAPTCHA) | Login, cadastro, formulário de contato, diagnóstico                 |
| Rate limiting        | `@nestjs/throttler` + Redis                                                   | Endpoints de login, recuperação de senha, formulários públicos      |
| Bloqueio progressivo | lógica própria (backoff exponencial)                                          | Após N tentativas de login falhas, atrasar/bloquear temporariamente |
| Headers de segurança | `helmet` (NestJS)                                                             | API inteira (HSTS, CSP, X-Frame-Options, etc.)                      |
| CORS restrito        | config NestJS                                                                 | Permitir só os domínios da LeadForge                                |
| WAF/DDoS básico      | Cloudflare na frente do domínio                                               | Camada de borda                                                     |

### 4.4 Hardening geral (checklist)

- HTTPS em tudo (Caddy/Certbot). Redirect 80→443 + HSTS.
- Segredos em variáveis de ambiente / arquivo `.env` **fora do git** (`.gitignore`). Considere um gerenciador de segredos depois.
- Validação de **todo** input no backend (NestJS `class-validator` / Zod). Nunca confiar no front.
- Logs de auditoria (tabela `audit_logs`) para ações sensíveis: login, mudança financeira, exclusão, envio de mensagem.
- Princípio do menor privilégio em perfis/permissões (RBAC) — mesmo que hoje só exista o perfil "admin" (você).
- Backups de banco criptografados.

### 4.5 Cofre de acessos dos clientes (cuidado especial)

O backlog prevê um "Cofre de Acessos" (logins de Meta, Google, hospedagem dos clientes). **Nunca salve essas senhas em texto puro no banco.**

- Criptografe credenciais sensíveis **em repouso** com **AES-256-GCM**, usando uma chave gerenciada fora do banco (variável de ambiente forte ou KMS).
- Melhor ainda no longo prazo: integrar com um **gerenciador de senhas** dedicado e guardar no OS só a _referência_, não o segredo.
- No MVP, se possível, evite guardar senhas — guarde só **status do acesso** (solicitado / recebido / pendente) e quem tem acesso. Isso já resolve 80% da dor sem o risco de virar um alvo.

---

## 5. Banco de dados (PostgreSQL + Prisma)

### 5.1 Convenções

- `id`: UUID (`@default(uuid())`).
- `tenantId`: presente nas tabelas de negócio (valor fixo por ora — ver 2.3).
- `createdAt` / `updatedAt` em tudo.
- _Soft delete_ onde fizer sentido (`deletedAt`) para financeiro/CRM (nunca apagar histórico de verdade).
- Nomes de tabela no plural, em inglês (padrão Prisma).

### 5.2 Schema do MVP (Fases 0–4)

Esquema Prisma de referência (resumido — os enums e relações que importam):

```prisma
// ---------- AUTH & ORG ----------
model Organization {
  id        String   @id @default(uuid())
  name      String
  createdAt DateTime @default(now())
  users     User[]
}

model User {
  id            String    @id @default(uuid())
  tenantId      String
  email         String    @unique
  passwordHash  String
  name          String
  role          Role      @default(ADMIN)
  twoFactorEnabled Boolean @default(false)
  twoFactorSecret  String?  // criptografado
  emailVerified DateTime?
  sessions      Session[]
  createdAt     DateTime  @default(now())
}

enum Role { ADMIN OPERATOR COMMERCIAL FINANCE VIEWER CLIENT }

model Session {
  id           String   @id @default(uuid())
  userId       String
  refreshHash  String
  userAgent    String?
  ip           String?
  expiresAt    DateTime
  createdAt    DateTime @default(now())
  user         User     @relation(fields: [userId], references: [id])
}

// ---------- CLIENTES ----------
model Client {
  id           String        @id @default(uuid())
  tenantId     String
  companyName  String
  contactName  String?
  whatsapp     String?
  email        String?
  website      String?
  instagram    String?
  segment      String?       // beleza, advocacia, petshop...
  status       ClientStatus  @default(LEAD)
  startDate    DateTime?
  notes        String?
  tasks        Task[]
  deals        Deal[]
  invoices     Invoice[]
  clientServices ClientService[]
  createdAt    DateTime      @default(now())
  updatedAt    DateTime      @updatedAt
  deletedAt    DateTime?
}

enum ClientStatus { LEAD NEGOTIATION ACTIVE PAUSED CANCELLED }

// ---------- SERVIÇOS, COMBOS, PREÇOS ----------
model Service {
  id            String   @id @default(uuid())
  tenantId      String
  name          String
  category      String   // gestão mensal, tráfego, automação...
  type          ServiceType
  recurrence    Recurrence?
  minPrice      Decimal? @db.Decimal(10,2)
  idealPrice    Decimal? @db.Decimal(10,2)
  premiumPrice  Decimal? @db.Decimal(10,2)
  estimatedMin  Int?     // tempo estimado em minutos
  description   String?
  checklist     Json?    // checklist padrão do serviço
  comboServices ComboService[]
}

enum ServiceType { RECURRING SETUP ONE_OFF CONSULTING MAINTENANCE }
enum Recurrence { MONTHLY BIWEEKLY QUARTERLY YEARLY }

model Combo {
  id          String   @id @default(uuid())
  tenantId    String
  name        String   // Presença Digital, Crescimento Digital...
  audience    String?  // advocacia, beleza...
  minPrice    Decimal? @db.Decimal(10,2)
  setupPrice  Decimal? @db.Decimal(10,2)
  description String?
  status      ComboStatus @default(ACTIVE)
  services    ComboService[]
}

enum ComboStatus { ACTIVE ANALYSIS }

model ComboService {
  comboId   String
  serviceId String
  combo     Combo   @relation(fields: [comboId], references: [id])
  service   Service @relation(fields: [serviceId], references: [id])
  @@id([comboId, serviceId])
}

model ClientService { // o que cada cliente tem contratado
  id         String   @id @default(uuid())
  clientId   String
  serviceId  String?
  comboId    String?
  price      Decimal  @db.Decimal(10,2)
  startedAt  DateTime
  client     Client   @relation(fields: [clientId], references: [id])
}

// ---------- TAREFAS / KANBAN ----------
model Task {
  id          String      @id @default(uuid())
  tenantId    String
  title       String
  description String?
  clientId    String?
  serviceId   String?
  status      TaskStatus  @default(BACKLOG)
  priority    Priority    @default(MEDIUM)
  dueDate     DateTime?
  nextAction  String?     // "próxima ação obrigatória"
  nextActionAt DateTime?
  checklist   Json?
  client      Client?     @relation(fields: [clientId], references: [id])
  createdAt   DateTime    @default(now())
  updatedAt   DateTime    @updatedAt
}

enum TaskStatus { BACKLOG TODO IN_PROGRESS WAITING_CLIENT REVIEW DONE CANCELLED }
enum Priority { LOW MEDIUM HIGH URGENT }

// ---------- CRM ----------
model Deal {
  id           String     @id @default(uuid())
  tenantId     String
  clientId     String?
  title        String
  stage        DealStage  @default(NEW_LEAD)
  estimatedValue Decimal? @db.Decimal(10,2)
  source       String?    // origem do lead
  interest     String?
  nextAction   String?
  nextActionAt DateTime?  // base do "próxima ação obrigatória"
  lossReason   String?
  client       Client?    @relation(fields: [clientId], references: [id])
  followUps    FollowUp[]
  createdAt    DateTime   @default(now())
}

enum DealStage { NEW_LEAD CONTACTED DIAGNOSIS PROPOSAL_SENT NEGOTIATION WON LOST }

model FollowUp {
  id         String   @id @default(uuid())
  dealId     String
  channel    String   // whatsapp, email...
  scheduledAt DateTime
  done       Boolean  @default(false)
  notes      String?
  deal       Deal     @relation(fields: [dealId], references: [id])
}

// ---------- FINANCEIRO ----------
model Invoice {
  id         String        @id @default(uuid())
  tenantId   String
  clientId   String?
  type       InvoiceType   // receivable / payable
  description String
  amount     Decimal       @db.Decimal(10,2)
  dueDate    DateTime
  status     InvoiceStatus @default(PENDING)
  paidAt     DateTime?
  client     Client?       @relation(fields: [clientId], references: [id])
  createdAt  DateTime      @default(now())
}

enum InvoiceType { RECEIVABLE PAYABLE }
enum InvoiceStatus { PENDING PAID OVERDUE CANCELLED }

model Tool { // controle de ferramentas/assinaturas (custos fixos)
  id          String   @id @default(uuid())
  tenantId    String
  name        String   // Canva, ChatGPT, N8N, VPS...
  cost        Decimal  @db.Decimal(10,2)
  dueDay      Int?
  clientId    String?  // se for repassado a um cliente
  status      String
  notes       String?
}

// ---------- TEMPLATES ----------
model MessageTemplate {
  id        String   @id @default(uuid())
  tenantId  String
  category  String   // cobrança, follow-up, proposta, boas-vindas...
  title     String
  body      String
  channel   String?  // whatsapp, email, instagram
}

// ---------- AUTOMAÇÕES (N8N) ----------
model Automation {
  id          String   @id @default(uuid())
  tenantId    String
  name        String
  description String?
  type        String
  webhookUrl  String?  // webhook do N8N
  clientId    String?
  active      Boolean  @default(true)
  runs        AutomationRun[]
}

model AutomationRun {
  id           String   @id @default(uuid())
  automationId String
  status       String   // success / error
  payload      Json?
  error        String?
  runAt        DateTime @default(now())
  automation   Automation @relation(fields: [automationId], references: [id])
}

// ---------- AUDITORIA ----------
model AuditLog {
  id        String   @id @default(uuid())
  tenantId  String
  userId    String?
  action    String   // LOGIN, CREATE_CLIENT, UPDATE_INVOICE...
  entity    String?
  entityId  String?
  metadata  Json?
  createdAt DateTime @default(now())
}
```

> Este schema cobre **todo o MVP (Fases 0–4)**. Módulos posteriores (conteúdo, campanhas, prospecção, omnichannel, documentos) acrescentam tabelas próprias sem mexer nas existentes.

### 5.3 Seeds — aproveitando o que você já tem

Você **não recomeça do zero**. Crie scripts de seed que importam o que já está estruturado:

- **79 serviços** da lista _Serviços & Precificação_ (ClickUp) → tabela `Service` (com preços mín/ideal/premium, complexidade, recorrência).
- **5 combos ativos + 12 "Em Análise"** → tabela `Combo` + `ComboService`.
- **Modelos comerciais** (briefing, proposta, follow-up) → `MessageTemplate` e base do Gerador de Proposta. A cadência de follow-up (D+0/D+1/D+3/D+7) do seu modelo já vira regra de automação.
- **Clientes ativos** (Karine, Cristiele, MyFamily) → tabela `Client`.

Dá para exportar do ClickUp via API/CSV e popular o banco num único script.

---

## 6. Padrões de UX/UI

### 6.1 Design system (alinhado à marca LeadForge)

Tokens de design para o `packages/ui` (Tailwind preset + tema shadcn):

```css
/* Paleta — Doc 03 / Identidade da Marca */
--navy: #0b1f66; /* base de confiança/tecnologia — fundo/superfícies escuras */
--orange-1: #f2531b; /* gradiente de energia/ação — início */
--orange-2: #ff8a00; /* gradiente de energia/ação — fim   */
--cyan: #1fa9e6; /* inovação/digital — destaques/links */
--white: #ffffff;
/* NUNCA usar preto puro como base. Para texto escuro, use o navy ou cinza-azulado. */
```

- **Tipografia:** Montserrat — ExtraBold (700/800) em títulos, Light (300) em texto de apoio. (Via `next/font`.)
- **Ícones:** `lucide-react`, estilo de linha (combina com a diretriz de "ícones em linha").
- **Componentes:** shadcn/ui customizado com os tokens acima. Você é dono do código de cada componente.
- **Modo escuro:** o app pode nascer já em tema escuro (navy de base) — combina com a marca e cansa menos a vista em uso noturno (seu horário é 19h–21h).

### 6.2 Padrões de produtividade (o sistema é para VOCÊ usar rápido)

Como o objetivo nº 1 é substituir o ClickUp no dia a dia, o app precisa ser **rápido de operar**, não bonito-mas-lento:

- **Command palette (Cmd/Ctrl + K):** criar tarefa, criar lead, buscar cliente, navegar — tudo pelo teclado. Esse é o coração da "Captura Rápida".
- **Captura em texto livre → estrutura:** um campo onde você digita "ligar pra Karine amanhã sobre proposta" e a IA transforma em tarefa estruturada (cliente + ação + data).
- **Atalhos de teclado** em listas/kanban (mover card, concluir, adiar).
- **UI otimista:** ao concluir uma tarefa, a tela responde na hora (não espera o servidor).
- **"Meu Dia" como home:** ao logar, você cai numa tela que já mostra o que importa hoje (tarefas, atrasos, follow-ups vencendo, pagamentos próximos).
- **Mobile-first nas telas de uso rápido:** você às vezes opera pelo celular — captura rápida, conclusão de tarefa e visão do dia precisam funcionar bem no toque.

### 6.3 Usabilidade e acessibilidade (padrões atuais)

- **Acessibilidade (WCAG 2.1 AA):** contraste suficiente, navegação por teclado, `aria-labels`. O shadcn/ui (sobre Radix) já entrega muito disso.
- **Estados claros:** loading com _skeletons_ (não spinner travado), _empty states_ que ensinam o que fazer, mensagens de erro úteis.
- **Feedback imediato:** toda ação dá retorno visual (toast de sucesso/erro).
- **Consistência:** mesma linguagem visual e mesmos padrões de interação em todos os módulos (você define no design system uma vez).
- **Performance percebida:** dados que aparecem progressivamente, paginação/virtualização em listas grandes.
- **Princípio de integração:** uma única navegação lateral com todos os módulos; o cliente é a "entidade-âncora" que conecta tarefas, CRM, financeiro e conteúdo (clicou no cliente, vê tudo dele).

---

## 7. Roadmap de execução por fases (com cronograma)

### 7.1 Premissa de cálculo de tempo

- Ritmo: **~12 h/semana** (média da sua faixa de 10–15h), ~50 h/mês, ~25 h por sprint de 2 semanas.
- O ganho da IA (Claude Code/Cursor) já está embutido nas estimativas: CRUD e telas saem **2–3× mais rápido**; mas auth/segurança, integrações externas (WhatsApp/Meta API), scraping/anti-bot e _debug de deploy_ comprimem pouco. As estimativas são realistas, não otimistas.
- Estimativas em **faixas** (cenário bom — cenário com imprevistos). Imprevisto é a regra em projeto solo.

### 7.2 Visão geral das fases

| Fase  | Entrega                                                                              | Tempo estimado | Marco                                                      |
| ----- | ------------------------------------------------------------------------------------ | -------------- | ---------------------------------------------------------- |
| **0** | Fundação (monorepo, Docker, Postgres, auth base, design system)                      | 2–3 semanas    | Ambiente roda local + deploy "hello world"                 |
| **1** | Núcleo Operacional: Clientes, Tarefas/Kanban, Meu Dia, Captura Rápida                | 5–6 semanas    | **Você começa a sair do ClickUp** ✅ (prioridade nº 1)     |
| **2** | Site público LeadForge + Login seguro (2FA + anti-bot)                               | 2–3 semanas    | **Site no ar com login** ✅ (prioridade nº 2)              |
| **3** | Comercial: Serviços, Combos, CRM, Gerador de Proposta, Templates                     | 5–6 semanas    | Funil + propostas dentro do sistema                        |
| **4** | Financeiro: contas a receber/pagar, mensalidades, ferramentas                        | 3–4 semanas    | **MVP completo** — operação inteira no OS                  |
| **5** | Automação N8N + Lembretes Inteligentes + Radar Diário + Radar de Oportunidades (MVP) | 3–4 semanas    | Sistema começa a trabalhar sozinho                         |
| **6** | Prospecção completa (serviço Python: Places, auditoria, score, abordagem)            | 5–7 semanas    | **Radar de Oportunidades automático** ✅ (prioridade nº 3) |

### 7.3 Marcos de tempo acumulado (o que você mais quer saber)

| Você terá...                                                                                            | Quando (acumulado)  |
| ------------------------------------------------------------------------------------------------------- | ------------------- |
| Substituído o ClickUp no dia a dia (Fases 0+1)                                                          | **~2 meses**        |
| Site no ar + login seguro (até Fase 2)                                                                  | **~2,5 meses**      |
| MVP completo: clientes + tarefas + CRM + propostas + financeiro (até Fase 4)                            | **~5–6 meses**      |
| Sistema com automações + prospecção funcional (até Fase 6)                                              | **~8–10 meses**     |
| ERP completo (omnichannel, documentos, portal do cliente, monitoramento, multi-tenant — todo o backlog) | **~1,5 a 2,5 anos** |

> **Leitura honesta:** o "ERP completo" do seu backlog tem ~75 módulos. Isso é uma jornada de anos, não meses — e tudo bem. O ponto é que você tem **valor real a partir do 2º mês** e nunca fica parado esperando o "sistema ficar pronto". Construir em fatias verticais é o que torna isso sustentável com 12h/semana.

### 7.4 Detalhamento das fases

#### Fase 0 — Fundação · 2–3 semanas

**Objetivo:** ambiente de dev e deploy prontos, sem feature de negócio ainda.

- Monorepo (`pnpm` workspaces), configs compartilhadas (eslint, tsconfig, tailwind preset).
- NestJS skeleton + Prisma conectado ao Postgres (Docker local).
- Next.js skeleton + design system base (tokens da marca, Montserrat, shadcn instalado).
- `docker-compose` (postgres, redis, api, web, caddy) + **backup automatizado do banco**.
- Esqueleto de auth (modelos `User`/`Session`, hash argon2, login/logout básico **sem** 2FA ainda).
- Deploy inicial na VPS/Vercel ("hello world" autenticado no ar).
- CI mínimo (lint + build no push).

#### Fase 1 — Núcleo Operacional (substituir o ClickUp) · 5–6 semanas — **prioridade nº 1**

**Objetivo:** fazer você operar o dia a dia fora do ClickUp.

- **Clientes:** CRUD + ficha completa (dados, status, observações).
- **Tarefas/Kanban:** criar tarefa, cliente/serviço vinculado, prioridade, prazo, checklist, status Kanban (Backlog → A Fazer → Em Andamento → Aguardando Cliente → Em Revisão → Concluído → Cancelado), drag-and-drop.
- **Captura Rápida (Cmd+K):** criar tarefa/lead/nota em segundos; campo texto-livre → estrutura com IA.
- **Próxima Ação Obrigatória:** todo item pode ter próxima ação + data; o que vence aparece no Meu Dia.
- **Meu Dia Inteligente:** tela home com tarefas de hoje, atrasadas, próximas ações vencendo.
- Migrar suas tarefas/clientes atuais do ClickUp (seed/import).

#### Fase 2 — Site público + Login seguro · 2–3 semanas — **prioridade nº 2**

**Objetivo:** presença comercial no ar e porta de entrada segura.

- Site institucional LeadForge em `ismaelcode.dev.br` (home, serviços/combos, sobre, contato).
- Página **"Diagnóstico digital gratuito"** como isca de captação (recomendação do Doc 05/06).
- **Login seguro completo:** 2FA (TOTP + backup codes), recuperação de senha, Turnstile anti-bot, rate limiting, headers de segurança.
- Formulário de contato → cria lead no CRM (gancho para a Fase 5/automação).
- SEO técnico básico (metadados, sitemap, Open Graph) — o site é vitrine comercial.

#### Fase 3 — Comercial · 5–6 semanas — **prioridade nº 4 (parte CRM)**

**Objetivo:** vender e acompanhar dentro do sistema.

- **Serviços e Pacotes:** catálogo (seed dos 79 serviços) com preços e checklist padrão.
- **Combos:** os 5 ativos + 12 em análise, com público-alvo e precificação.
- **CRM:** funil (Novo lead → Contato → Diagnóstico → Proposta → Negociação → Fechado/Perdido), motivo de perda, origem.
- **Gerador de Proposta:** seleciona cliente + combo/serviço → gera proposta (a partir do seu modelo) em PDF/texto WhatsApp/e-mail → registra no CRM → cria follow-up.
- **Central de Templates:** mensagens de cobrança, follow-up, boas-vindas etc. (seed dos seus modelos), com versões geradas por IA (curta/persuasiva/neutra).

#### Fase 4 — Financeiro · 3–4 semanas — **prioridade nº 4 (parte financeiro)**

**Objetivo:** controle financeiro da operação. **Conclui o MVP.**

- Contas a receber / a pagar, mensalidades recorrentes, status (pendente/pago/atrasado).
- Receita prevista vs. recebida, clientes em atraso, lucro estimado.
- **Controle de Ferramentas/Assinaturas** (Canva, ChatGPT, N8N, VPS, domínios) com vencimentos.
- Vínculo cliente ↔ cobrança ↔ serviço contratado.

#### Fase 5 — Automação + Radar (MVP) · 3–4 semanas

**Objetivo:** o sistema começa a trabalhar por você.

- **Central de Automações** + integração N8N (registro de webhooks, `AutomationRun`/logs, botão "executar agora").
- **Lembretes Inteligentes** (baseados em contexto, não só data — ex.: proposta 3 dias sem resposta).
- **Radar Diário** (resumo do dia: leads novos, follow-ups, pagamentos, alertas).
- **Radar de Oportunidades — versão MVP:** busca via **Google Places API** (compliant) + score **manual/semiautomático** + criação de lead no CRM. (A automação pesada vem na Fase 6.)
- Automações concretas da seção 8 (lead novo → CRM; proposta → follow-up D+1/D+3/D+7; pagamento a vencer → lembrete; etc.).

#### Fase 6 — Prospecção completa · 5–7 semanas — **prioridade nº 3**

**Objetivo:** Radar de Oportunidades automático de verdade.

- **Serviço Python (FastAPI) `intel`:** busca/enriquecimento via Google Places API, **auditoria automática de site** (online, SSL, velocidade, mobile, SEO, pixel, WhatsApp, formulário), **diagnóstico de presença digital** (nota 0–100), **score de oportunidade** (lead frio/morno/quente), **gerador de abordagem** personalizada por IA, **gerador de pacote ideal** (regras do backlog).
- Detector de empresas sem site; mapa de oportunidades por cidade/nicho (Serra Gaúcha).
- Tudo joga lead + diagnóstico no CRM, pronto para abordagem.

> **Atenção técnica e ética sobre prospecção:** **não faça scraping direto do Google Maps** — viola os Termos de Uso do Google, quebra a cada mudança de layout e pode bloquear seu IP. O caminho correto e sustentável é a **Google Places API** (paga, mas barata no seu volume e compatível). Para auditoria de sites, respeite `robots.txt` e use rate limiting educado. Isso protege a reputação da LeadForge e evita dor de cabeça jurídica.

---

## 8. Automações N8N recomendadas (catálogo)

Automações de alto impacto que conectam o OS ao N8N — priorizadas por economia de tempo e impacto comercial. As 6 primeiras dão o maior retorno e devem entrar já na Fase 5.

| #   | Gatilho (OS decide)                   | Ação (N8N executa)                                            | Valor                                   |
| --- | ------------------------------------- | ------------------------------------------------------------- | --------------------------------------- |
| 1   | Lead novo (form do site/Meta)         | Cria lead no CRM + notifica você (Telegram/WhatsApp)          | Nenhum lead se perde                    |
| 2   | Cliente novo / serviço vendido        | Cria automaticamente as tarefas-padrão do serviço (checklist) | Onboarding sem esforço manual           |
| 3   | Proposta enviada                      | Cria follow-ups **D+1, D+3, D+7** (sua cadência do modelo)    | Acompanhamento garantido                |
| 4   | Pagamento próximo do vencimento       | Lembrete interno + (opcional) mensagem de cobrança ao cliente | Reduz inadimplência                     |
| 5   | Site de cliente fora do ar (uptime)   | Alerta urgente + cria tarefa                                  | Você descobre antes do cliente reclamar |
| 6   | Fim do mês                            | Gera **rascunho de relatório mensal** com IA por cliente      | Horas economizadas no fechamento        |
| 7   | Avaliação nova no Google (nota baixa) | Notifica + IA sugere resposta + cria tarefa                   | Reputação dos clientes protegida        |
| 8   | Data comemorativa do nicho            | Sugere conteúdo/post para o calendário                        | Conteúdo nunca atrasa                   |
| 9   | Lead 7 dias sem contato               | Gera alerta de "próxima ação"                                 | Funil sempre vivo                       |
| 10  | Campanha gastando sem leads           | Alerta de performance                                         | Evita queimar verba do cliente          |

> Padrão de implementação (seção 2.5): cada automação é um workflow N8N com um webhook de entrada (chamado pela API) e um callback de saída (registra em `AutomationRun`). Comece pelas nº 1, 2 e 3 — são as que mais te devolvem tempo.

---

## 9. Ideias extras de alto valor (além do backlog)

Ideias que potencializam o negócio, sua produtividade e o aproveitamento do tempo — priorizadas pelo retorno vs. esforço.

### Alto retorno, baixo esforço (faça cedo)

- **Modo "1 Hora Produtiva" / Energia e Contexto** (já no seu backlog): com 12h/semana, uma tela que diz "tenho 30min, o que faço?" ou "estou cansado, me dê tarefas leves" é ouro para você. Vale subir de prioridade.
- **Relatório mensal com IA** (automação nº 6): provavelmente a maior economia de tempo recorrente da operação. Cada cliente fechado = relatório mensal; automatizar isso é horas/mês de volta.
- **Diagnóstico digital gratuito como isca** (Doc 05/06 recomendam): porta de entrada comercial. Conecta direto com o Radar/Auditoria da Fase 6 e com o CRM. Funil de captação semiautomático.
- **Pontuação de Produtividade por impacto** (não por volume de tarefas): "+10 gera dinheiro, +8 destrava cliente". Foca sua energia limitada no que importa.

### Alto retorno, esforço médio

- **Robô de Briefing Inteligente** (backlog #44): cliente preenche formulário → IA gera briefing + proposta + checklist + tarefas. Reduz drasticamente o tempo de onboarding e usa seus modelos já prontos.
- **Score de Clientes Atuais** (saúde/risco/upgrade): identifica cliente em risco de cancelar **antes** de cancelar e cliente pronto para upgrade. Protege e cresce a receita recorrente.
- **Base de Soluções Técnicas** (backlog #46): sua biblioteca pessoal de erros/soluções (Power Automate, Docker, NestJS, APIs). Acelera seu trabalho de dev/analista a cada problema repetido. Baixa complexidade, alto valor pessoal.

### Estratégico (depois do MVP)

- **Portal do Cliente:** cliente aprova conteúdo, envia material, vê relatórios e cobranças. Profissionaliza a entrega e reduz mensagens soltas no WhatsApp. É também um diferencial de venda (nenhum concorrente local mapeado oferece — Doc 06).
- **WhatsApp Cloud API + Inbox:** o WhatsApp é o canal central dos seus clientes e nichos (Doc 06). Centralizar atendimento/templates/cobrança é diferencial forte — mas é integração pesada; só vale depois da base sólida.
- **Multi-tenant + SaaS:** se a operação validar, abrir o OS para outras micro-agências da Serra Gaúcha (a lacuna de mercado do Doc 06 também existe do lado das ferramentas). Por isso o cuidado com `tenantId` desde já.

---

## 10. Riscos e como mitigar

| Risco                                                                         | Probabilidade | Mitigação                                                                                                                       |
| ----------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Sistema engolir o tempo da operação (você para de atender cliente para codar) | **Alta**      | Time-box rígido: dev só nas horas reservadas; operação dos clientes vem primeiro. Fatias verticais para sempre ter algo usável. |
| Over-engineering (microserviços/omnichannel cedo demais)                      | Alta          | Seguir a ordem das fases. Nada de WhatsApp API/inbox/multi-tenant antes da Fase 6. Tecnologia "chata" e provada.                |
| Perda de dados (banco)                                                        | Média         | **Backup automatizado e testado desde a Fase 0.** Sem isso, não coloque dado real.                                              |
| Falha de segurança no login/cofre                                             | Média         | Bibliotecas testadas (argon2, otplib), Turnstile, rate limit. Não inventar cripto. Considerar provedor pronto se faltar tempo.  |
| Scraping de prospecção quebrar/bloquear/violar ToS                            | Média         | Usar Google Places API (compliant), não scraping de Maps. Respeitar robots.txt na auditoria.                                    |
| Custo de APIs (Places, LLM) crescer                                           | Baixa-Média   | Volume pequeno = custo baixo (suas próprias notas confirmam isso para LLM). Monitorar; cachear resultados de prospecção.        |
| Desânimo/abandono (projeto longo solo)                                        | Média         | Marcos curtos e visíveis (a cada 2–3 semanas algo novo no ar). Comemorar o "saí do ClickUp" no 2º mês.                          |

---

## 11. Primeiros passos (checklist da semana 1)

Para sair do planejamento e entrar na execução já:

1. Criar o repositório `leadforge-os` (monorepo `pnpm`) e subir este `.md` em `/docs/PLANO.md`.
2. Subir `docker-compose` com Postgres + Redis rodando local.
3. Iniciar NestJS (`apps/api`) + Prisma; rodar a primeira migration com o schema da seção 5.2.
4. Iniciar Next.js (`apps/web`) com o design system base (tokens da marca + Montserrat + shadcn).
5. Configurar `.env` (fora do git) e o backup automatizado do banco.
6. Fazer o primeiro deploy "hello world" autenticado na VPS/Vercel + Caddy/SSL.
7. Exportar do ClickUp (API/CSV) os 79 serviços, combos e clientes para preparar os seeds.

A partir daí, você está na **Fase 0 → 1** e a engrenagem começa a girar.

---

## 12. Apêndice — Mapeamento dos 75 projetos do backlog → fases

Para você não perder nenhuma ideia: onde cada projeto do seu backlog se encaixa.

| Fase                             | Projetos do backlog incluídos                                                                                                                                                                                     |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **0 — Fundação**                 | Auth (#74 base), Auditoria/Logs (#73), Permissões (#74)                                                                                                                                                           |
| **1 — Núcleo Operacional**       | LeadForge OS núcleo (#1), Meu Dia (#2), Tarefas/Kanban (#3), Clientes (#4), Próxima Ação (#10), Captura Rápida (#69)                                                                                              |
| **2 — Site + Login**             | (novo) Site institucional + Login seguro 2FA + anti-bot                                                                                                                                                           |
| **3 — Comercial**                | Serviços/Pacotes (#5), Checklist por serviço (#6), CRM (#9), Gerador de Proposta (#11), Templates (#12), Assistente IA (#13 parcial)                                                                              |
| **4 — Financeiro**               | Financeiro (#7), Ferramentas/Assinaturas (#8), Central de Pendências (#42), Cofre de Acessos (#43)                                                                                                                |
| **5 — Automação**                | Central de Automações (#14), N8N (#14), Automations Hub (#15), Lembretes (#70), Radar Diário (#40), Score de Clientes (#66)                                                                                       |
| **6 — Prospecção**               | Radar de Oportunidades (#28), Score (#29), Detector sem site (#30), Auditor de Site (#31), Diagnóstico (#32), Gerador de Abordagem (#33), Pacote Ideal (#34), Mapa (#35), Radar de Palavras-chave (#68)           |
| **Futuro — Produtividade Dev**   | Base de Soluções Técnicas (#46), Doc Técnica (#47), Decisões Técnicas (#48), Painel de Projetos (#49), Monitor VPS (#50), Trilha Dev (#51), Estudos (#52), Modo 1h (#53), Energia/Contexto (#54), Pontuação (#55) |
| **Futuro — Conteúdo/Campanhas**  | Agenda de Conteúdo (#23), Publicador (#24), Central de Campanhas (#25), Meta Ads (#26), Google Ads (#27), Monitor de Campanhas (#38), Tendências por Nicho (#67), Relatório Mensal IA (#41)                       |
| **Futuro — Omnichannel**         | WhatsApp API (#16), Telegram (#17), E-mail (#18), Inbox (#19), Instagram (#20), Facebook (#21), TikTok (#22)                                                                                                      |
| **Futuro — Monitoramento**       | Monitoramento de Sites (#37), Radar de Concorrentes (#36), Monitor de Avaliações (#39)                                                                                                                            |
| **Futuro — Documentos**          | Central de Documentos (#63), Gerador Jurídico (#62), Assinatura Eletrônica (#59), Assinatura gov.br (#60), Provedor de Assinatura (#61)                                                                           |
| **Futuro — Engenharia Elétrica** | Calculadoras (#56), Biblioteca Técnica (#57), Checklists Elétricos (#58)                                                                                                                                          |
| **Futuro — SaaS**                | Multi-tenant (#72), Portal do Cliente (#75), Assistente de Decisão (#65), Painel Semanal (#64)                                                                                                                    |

---

_Documento de fundação — LeadForge OS · base: Docs 01–06 + Modelos comerciais + Backlog de Projetos. Atualize-o conforme as decisões evoluírem (domínio definitivo, escolha de auth, etc.)._
