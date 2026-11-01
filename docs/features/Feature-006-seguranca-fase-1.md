# Feature-006 — Segurança, Fase 1 da auditoria de 2026-10-30

| Campo        | Valor                                                                                    |
| ------------ | ---------------------------------------------------------------------------------------- |
| Status       | Em execução                                                                              |
| Área         | Back_end / infra                                                                         |
| Branch       | `fix/feature-006-contencao-download` (006.1), `fix/feature-006-download-seguro` (006.2), `fix/feature-006-compose-dev-local` (006.3) |
| Criado em    | 2026-10-30                                                                               |
| Responsável  | dono / agente                                                                            |
| Relacionados | `cybersecurity/padrao-de-seguranca.md` (SEC-008 a SEC-011), `docs/tickets-*.md` (anexos) |

## 1. Objetivo

Fechar os dois riscos P1 da auditoria técnica de 2026-10-30 que se resolvem no
código: documento enviado por upload não pode rodar como página na origem do
painel (SEC-008), e o Postgres de desenvolvimento, que tem dado real, não pode
ficar acessível pela rede local (SEC-010). Os dois itens que dependem da VPS
(backup, SEC-011; acesso direto à origem, SEC-009) ficam registrados e são
conferidos pelo dono.

## 2. Escopo

- **Entra:** downloads de documentos de Projetos e de Onboarding; anexos do
  intake público solar; portas e senha do `docker-compose.dev.yml`; registro
  de SEC-008 a SEC-011 no padrão de segurança.
- **Fica de fora:** allowlist de tipo no upload do painel (ARQ-04, Fase 4); CSP
  do site (SEC-005, Fase 4); rotina de backup automática (Fase 2); qualquer
  mudança na VPS (o dono executa, com roteiro preparado aqui).

## 3. Fluxo atual

- Upload: `saveUpload` (`Back_end/src/lib/uploads/storage.ts:40`) grava o
  arquivo e devolve `mimeType: file.type`, o tipo que o navegador declarou.
- Projetos: `addProjectDocument` (`lib/projetos/repository.ts:336`) e o intake
  público `createSolarProjectFromIntake` (`lib/intake/solar-project.ts:205`)
  gravam esse MIME em `ProjectDocument.mimeType`, sem conferir o tipo.
- Onboarding: `addOnboardingDocument` (`lib/onboarding/repository.ts:222`),
  mesmo padrão.
- Download: `projetos.controller.ts` (`baixarAnexo`) e
  `onboarding.controller.ts` (`baixarDocumento`) respondem `inline` com o MIME
  gravado. O Nest atende na mesma origem do painel pelo rewrite de
  `/api/painel/**` (`Front_End/next.config.ts`). Um `.html` declarado como
  `text/html` abre como página com a sessão de quem clicou em "Ver"
  (`ProjetoForm.tsx`, `ProjetosArquivado.tsx`, `OnboardingViewer.tsx`).
- Tickets já resolve o mesmo problema: tipo derivado da extensão, `inline` só
  para imagem raster com assinatura confirmada, `nosniff`, CSP com `sandbox`
  (`lib/tickets/attachment-serving.ts`, `lib/tickets/file-signature.ts`).
- Dev: `docker-compose.dev.yml` publica `5432` e `8080` em todas as interfaces,
  com `POSTGRES_PASSWORD` fixo no arquivo.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| Tipo da resposta pela extensão | `safeContentType` (`lib/tickets/attachment-serving.ts`) | Usar |
| Conferir o conteúdo pelos primeiros bytes | `verifySignature`, `isVerifiedRasterImage`, `SIGNATURE_HEAD_BYTES` (`lib/tickets/file-signature.ts`); já importados fora de Tickets por `lib/uploads/logo-image.ts` e `lib/marca/client-brand.ts` | Usar, sem mover os arquivos |
| Cabeçalhos de download seguros | `attachmentHeaders` (Tickets) | Estender com função irmã para documentos, que também abre PDF verificado; a de Tickets não muda |
| Aplicar cabeçalhos no Nest | `tickets.controller.ts` (download de anexo) | Mesmo padrão |

## 5. Arquitetura escolhida

- **Onde mora:** regra de cabeçalho em `Back_end/src/lib/tickets/attachment-serving.ts`
  (função nova `documentDownloadHeaders`); controllers Nest de projetos e
  onboarding só a chamam; conferência do intake em `lib/intake/solar-project.ts`.
- **Peças novas:** só `documentDownloadHeaders`. `attachmentHeaders` não serve
  sozinho porque, por decisão de Tickets, PDF sempre baixa; em Projetos o dono
  quer que PDF verificado continue abrindo no "Ver".
- **Alternativas descartadas:** mover os helpers de Tickets para `lib/uploads`
  (refatoração fora do escopo); allowlist no upload do painel (tipos legítimos
  variados, como DOCX, DWG e KMZ; a proteção está no download).

## 6. Regras de negócio

- Abre na aba (`inline`) só imagem raster ou PDF cujos bytes confirmam o tipo.
  Todo o resto desce como `attachment`.
- O `Content-Type` da resposta vem da extensão, nunca do MIME gravado no
  upload.
- O intake público aceita só PDF, JPG, PNG, WebP e HEIC com assinatura
  confirmada. Anexo recusado é pulado e registrado no log (só o tipo do
  documento e a extensão); a solicitação do cliente se completa.

## 7. Dados e migrations

Sem migration. Registros já gravados não mudam: o `mimeType` antigo deixa de
ser usado na resposta, mas continua no banco.

## 8. Segurança

- Guards: inalterados (`usuarioAutenticado` nos dois controllers; intake segue
  com `x-intake-secret`).
- Tenant e espaço: não se aplica (nenhuma consulta nova).
- Logs: o intake registra só `kind` e extensão do anexo recusado, nunca o nome
  do arquivo nem dado do cliente.
- Exposição pública: o intake é a entrada pública; passa a recusar tipos fora
  da lista.
- Secrets: a senha do Postgres de dev sai do repositório e passa a vir do
  `.env` local; a troca da senha é feita pelo dono, sem passar pelo chat.

## 8.1 UX/UI e performance

- Durante a 006.1 (contenção), o "Ver" de projetos e onboarding baixa o arquivo
  em vez de abrir. A 006.2 devolve a abertura para PDF e imagem verificados.
- Performance: a conferência lê os primeiros 64 bytes de um arquivo que já está
  em memória. Não há consulta nova.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| 006.1 | Contenção: downloads de projetos e onboarding sempre como `attachment` + `application/octet-stream`; registro SEC-008 a SEC-011 | `projetos.controller.ts`, `onboarding.controller.ts`, contratos dos dois, `padrao-de-seguranca.md` | Baixo: "Ver" passa a baixar | Contrato: `.html` com `text/html` desce como `attachment` + `octet-stream` |
| 006.2 | `documentDownloadHeaders` (`inline` só para PDF e imagem verificados) e allowlist por assinatura no intake | `lib/tickets/attachment-serving.ts`, os dois controllers, `lib/intake/solar-project.ts`, testes | Médio: confirmar o visualizador de PDF no navegador | PDF e PNG reais abrem; HTML, SVG e PDF falso baixam; intake pula `.html` e cria a solicitação |
| 006.3 | Postgres e gateway do dev só em `127.0.0.1`; senha via `.env` | `docker-compose.dev.yml`, `env.example` | Baixo: exige atualizar `.env` local e trocar a senha | `netstat` sem `0.0.0.0:5432`/`:8080`; contagens do `leadforge_dev` iguais |

Fora do código, com o dono: SEC-011 (confirmar backup na VPS; dump manual se
não houver) e SEC-009 (testar de fora se a porta 4003 da origem responde).

## 10. Validação

- 006.1: contratos de projetos e onboarding (integração, `leadforge_test`).
- 006.2: unitários de `attachment-serving`; teste do intake; contratos; abrir um
  PDF e baixar um `.html` no painel local (Chrome/Edge).
- 006.3: `netstat`, contagem de linhas antes e depois, `make check-testes`.
- Cada PR: `make check` uma vez antes do push.

## 11. Riscos e pontos em aberto

- CSP com `sandbox` impede o visualizador de PDF do Chrome/Edge: o PDF `inline`
  vai sem `sandbox`. Confirmar no navegador na 006.2.
- Backup de produção e acesso direto à origem dependem do dono (VPS).

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-10-30 | 006.1 | Contenção e registro SEC-008 a SEC-011 | — | Teste falhou antes e passou depois; `make check` verde (1072 s); sem commit |
| 2026-10-30 | 006.2 | `documentDownloadHeaders` nos downloads de projetos e onboarding; intake solar só com PDF/imagem confirmados (`lib/intake/intake-files.ts`) | — | Desvio: PDF `inline` vai sem CSP (o `sandbox` bloqueia o visualizador do Chrome/Edge), protegido por `nosniff` + `application/pdf`. Tickets também descartava `nosniff`/CSP no controller; aqui os cabeçalhos são aplicados por inteiro. Conferência do "Ver" no navegador pendente com o dono |
| 2026-10-30 | Decisões | SEC-010: risco aceito (ambiente local), a 006.3 não segue. SEC-011: há backup na VPS; não ativar rotina de backup (2.1 e 2.2 saem da Fase 2). SEC-009: `curl` da origem pendente com o dono | — | Decisões do dono |
| 2026-10-30 | 006.3 | Compose de dev em `127.0.0.1` e senha via `POSTGRES_DEV_PASSWORD` | — | Pronta no stash `feature-006.3-compose-dev-local`, sem commit; **não segue** (risco aceito pelo dono) |
| 2026-11-01 | SEC-008 | Marcada como resolvida no padrão de segurança | #500, #501 | Pendência registrada na Feature-007 |
