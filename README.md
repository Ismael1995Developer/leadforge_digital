# Portfólio José Ismael Correia - dev

Portfólio profissional desenvolvido em Next.js 15 com TypeScript, apresentando serviços de desenvolvimento front-end, marketing digital e projetos de engenharia.

## 🚀 Tecnologias Utilizadas

- **Next.js 15** - Framework React com App Router
- **TypeScript** - Tipagem estática
- **Tailwind CSS** - Estilização utilitária
- **Lucide React** - Ícones
- **Framer Motion** - Animações (opcional)
- **React Hook Form** - Formulários
- **Zod** - Validação de dados
- **Stripe** - Pagamentos online e checkout

## 📁 Estrutura do Projeto

5

```
src/
├── app/
│   ├── globals.css          # Estilos globais e paleta de cores
│   ├── layout.tsx           # Layout principal com metadados SEO
│   └── page.tsx             # Página principal
├── components/
│   ├── common/              # Componentes reutilizáveis
│   │   ├── Button.tsx       # Botão com variantes
│   │   ├── Card.tsx         # Card com header/content/footer
│   │   ├── Badge.tsx        # Badge para tags
│   │   ├── Container.tsx    # Container responsivo
│   │   ├── Section.tsx      # Seção com backgrounds
│   │   ├── Header.tsx       # Cabeçalho com navegação
│   │   └── Footer.tsx       # Rodapé
│   └── sections/            # Seções da página
│       ├── Hero.tsx         # Seção hero principal
│       ├── About.tsx        # Sobre mim
│       ├── Projects.tsx     # Projetos
│       ├── Services.tsx     # Serviços oferecidos
│       ├── Testimonials.tsx # Depoimentos
│       ├── FAQ.tsx          # Perguntas frequentes
│       └── Contact.tsx      # Formulário de contato
├── content/                 # Dados e conteúdo
│   ├── services.ts          # Serviços oferecidos
│   ├── projects.ts          # Projetos do portfólio
│   └── testimonials.ts      # Depoimentos de clientes
└── lib/
    ├── seo.ts              # Metadados SEO e structured data
    └── utils.ts            # Utilitários (cn, formatação, etc.)
```

## 🎨 Paleta de Cores

- **Primária (Indigo)**: #4F46E5 - #6366F1 - #4338CA
- **Secundária (Amber)**: #F59E0B - #D97706
- **Apoio (Sky)**: #0EA5E9 - #0284C7
- **Neutros (Zinc)**: #FAFAFA - #F4F4F5 - #3F3F46 - #18181B

## 🚀 Como Executar

### Setup Inicial Completo

Para começar com tudo funcionando (incluindo Stripe), veja: **[SETUP_COMPLETO.md](SETUP_COMPLETO.md)**

### Passo a Passo Rápido

1. **Instalar dependências:**

   ```bash
   npm install
   ```

2. **Configurar Stripe:**
   - Instalar Stripe CLI: Veja [INSTALACAO_STRIPE_CLI.md](INSTALACAO_STRIPE_CLI.md)
   - Criar arquivo `.env.local` (desenvolvimento) ou `.env` (Docker/produção) com suas chaves do Stripe
   - Verificar: `npm run check:stripe`

3. **Executar em desenvolvimento:**

   ```bash
   npm run dev
   ```

4. **Build para produção:**

   ```bash
   npm run build
   ```

5. **Executar em produção:**
   ```bash
   npm start
   ```

## 📝 Scripts Disponíveis

- `npm run dev` - Servidor de desenvolvimento
- `npm run build` - Build de produção
- `npm run start` - Servidor de produção
- `npm run lint` - Verificar código com ESLint
- `npm run lint:fix` - Corrigir problemas do ESLint
- `npm run format` - Formatar código com Prettier
- `npm run typecheck` - Verificar tipos TypeScript
- `npm run test` - Executar testes
- `npm run check:stripe` - Verificar configuração do Stripe

## 💳 Integração com Stripe

O projeto inclui sistema completo de checkout com Stripe:

- ✅ Página de checkout unificada
- ✅ Sistema de cupons (10%, 15%, 25%)
- ✅ Desconto automático de 10% para primeiro acesso
- ✅ Seleção mensal/anual para serviços recorrentes
- ✅ Integração completa com Stripe Checkout

### 📚 Documentação Stripe

- **[SETUP_COMPLETO.md](SETUP_COMPLETO.md)** - Setup completo passo a passo
- **[INSTALACAO_STRIPE_CLI.md](INSTALACAO_STRIPE_CLI.md)** - Como instalar Stripe CLI
- **[CONFIGURACAO_STRIPE.md](CONFIGURACAO_STRIPE.md)** - Configuração detalhada
- **[DEPLOY.md](DEPLOY.md)** - Guia completo de deploy
- **[README_DEPLOY.md](README_DEPLOY.md)** - Guia rápido de deploy

## 🔧 Configurações

### SEO

- Metadados otimizados para cada página
- Structured Data (Schema.org)
- Open Graph e Twitter Cards
- Sitemap e robots.txt (gerados automaticamente)

### Acessibilidade

- Navegação por teclado
- Contraste adequado
- Labels e aria-labels
- Foco visível

### Performance

- Imagens otimizadas com Next.js Image
- Lazy loading
- Fontes com display=swap
- Bundle otimizado

## 📱 Responsividade

O portfólio é totalmente responsivo e otimizado para:

- Desktop (1024px+)
- Tablet (768px - 1023px)
- Mobile (320px - 767px)

## 🎯 Seções da Página

1. **Hero** - Apresentação principal com proposta de valor e CTAs
2. **Sobre** - Formação, experiência e diferenciais
3. **Serviços** - Cards orientados a benefícios com preços
   - Criação de Sites WordPress
   - Sites em Next.js
   - Sistemas e APIs (Nest.js)
   - Hospedagem VPS com Docker (R$ 60/mês)
   - Manutenção de Sites (R$ 199/mês)
4. **Marketing** - Google Ads & Meta Ads (com seleção mensal/anual)
5. **Projetos** - Portfólio de trabalhos realizados
6. **Hospedagem VPS** - Página dedicada com planos e comparativos
7. **Personalização** - Wizard para criar landing pages customizadas
8. **Checkout** - Página unificada de checkout com Stripe
9. **Depoimentos** - Testemunhos de clientes
10. **FAQ** - Perguntas frequentes
11. **Contato** - Formulário e informações

## 📞 Contato

- **WhatsApp**: (51) 99999-9999
- **Email**: contato@ismael-correia.dev
- **GitHub**: github.com/ismael-correia
- **LinkedIn**: linkedin.com/in/ismael-correia

## 📄 Licença

Este projeto está sob a licença MIT. Veja o arquivo [LICENSE](LICENSE) para mais detalhes.
