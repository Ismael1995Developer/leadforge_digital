# LeadForge Digital

A LeadForge Digital reúne CRM, atendimento, automação e gestão comercial em uma plataforma. Este repositório contém o painel de operações, a API, o gateway de mensagens e o site institucional.

[Conheça a LeadForge Digital](https://leadforgedigital.com.br/)

## Funcionalidades

- Prospecção, cadastro de clientes e acompanhamento de oportunidades no CRM.
- Atendimento via WhatsApp, com histórico de conversas no painel.
- Criação e acompanhamento de propostas, contratos e cobranças.
- Gestão de tarefas, planejamentos, chamados e automações.

## Estrutura e tecnologias

| Diretório            | Responsabilidade                                              |
| -------------------- | ------------------------------------------------------------- |
| `Front_End/`         | Painel de operações e área do cliente em Next.js e React.     |
| `Back_end/src/`      | API NestJS e regras de negócio em TypeScript.                 |
| `Back_end/database/` | Esquema, migrações e dados iniciais do PostgreSQL com Prisma. |
| `Back_end/gateway/`  | Gateway de mensagens em Node.js, Fastify e Baileys.           |
| `WebSite/`           | Site institucional e páginas públicas em Astro e React.       |
| `e2e/`               | Testes de ponta a ponta com Playwright.                       |

[Mapa da arquitetura e dos diretórios](docs/arquitetura-pastas.md)

## Desenvolvimento local

Instale as dependências com `npm ci` na raiz do repositório. Use a versão do Node.js configurada no CI. [Workflow de CI](.github/workflows/ci.yml)

### Site institucional

```bash
npm run dev:site
```

O Astro inicia na porta `4321`. [Site local](http://localhost:4321)

### Painel e API

Em um ambiente novo, copie `env.example` para `.env`. Defina `AUTH_SECRET` e aponte `DATABASE_URL` para um PostgreSQL local dedicado ao desenvolvimento.

Com o banco local disponível, prepare o painel:

```bash
npm run db:generate
npm run db:migrate:deploy
npm run dev
```

O painel usa a porta `3000` por padrão. [Painel local](http://localhost:3000/login)

Para iniciar o NestJS, configure as variáveis de ambiente no terminal da API e execute `npm run dev:api`.

O gateway tem dependências e configuração próprias. [Documentação do gateway](Back_end/gateway/README.md)

## Verificações

```bash
npm run lint
npm run typecheck
npm run test:gate:unit
```

Os testes de integração usam um PostgreSQL descartável, com nome terminado em `_test` ou `_ci`, apontado por `TEST_DATABASE_URL`. [Política de validação](docs/politica-de-validacao.md)

## Configuração

Os arquivos `package.json`, `package-lock.json` e `env.example` fazem parte do repositório. Mantenha arquivos `.env` reais, credenciais, backups, dados pessoais, uploads e sessões do gateway em armazenamento privado.

## Licença

Licença proprietária. O uso comercial ou não comercial, incluindo a cópia e o reaproveitamento de trechos protegidos, exige autorização prévia e por escrito, observadas as permissões legais e as licenças aplicáveis. As versões distribuídas sob a MIT continuam regidas pelos seus termos. [Licença](LICENSE)
