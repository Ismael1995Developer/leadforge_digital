# Componentes de Tracking e Analytics

Esta pasta contém todos os componentes relacionados a tracking, analytics e verificações de mecanismos de busca.

## Estrutura

```
src/lib/tracking/
├── GoogleAnalytics.tsx    # Componente para Google Analytics
├── MetaPixel.tsx          # Componente para o Meta Pixel (Facebook/Instagram)
├── MetaVerification.tsx   # Componente para meta tags de verificação
├── index.ts              # Exportações centralizadas
└── README.md             # Este arquivo
```

## Configuração

Configure as variáveis de ambiente no arquivo `.env.local`:

```env
# Google Analytics
NEXT_PUBLIC_GA_ID=G-XXXXXXXXXX

# Meta Pixel (opcional — config.ts já traz o ID de produção como padrão)
NEXT_PUBLIC_META_PIXEL_ID=0000000000000000

# Verificações de propriedade do site
NEXT_PUBLIC_GOOGLE_SEARCH_CONSOLE=seu-codigo-de-verificacao
NEXT_PUBLIC_BING_VERIFICATION=seu-codigo-bing
NEXT_PUBLIC_YANDEX_VERIFICATION=seu-codigo-yandex
NEXT_PUBLIC_FACEBOOK_VERIFICATION=seu-codigo-facebook
```

## Uso

### No Layout Principal

```tsx
import { GoogleAnalytics } from "@/components/tracking";

export default function RootLayout({ children }) {
  return (
    <html>
      <body>
        {children}
        <GoogleAnalytics />
      </body>
    </html>
  );
}
```

### Meta Tags de Verificação

As meta tags de verificação são adicionadas automaticamente através do `metadata` no layout:

```tsx
// src/lib/seo.ts já está configurado para usar META_VERIFICATIONS
```

### Funções de Tracking

```tsx
import { pageview, event, trackWhatsAppClick } from "@/lib/tracking";

// Rastrear visualização de página
pageview("/servicos");

// Rastrear evento customizado
event({
  action: "button_click",
  category: "Navigation",
  label: "Header CTA",
});

// Rastrear cliques no WhatsApp
trackWhatsAppClick("header");
```

## Componentes Disponíveis

### GoogleAnalytics

Componente que renderiza o script do Google Analytics usando `@next/third-parties/google`.

- **Props**: Nenhuma (usa configuração do `.env`)
- **Comportamento**: Não renderiza se `GA_TRACKING_ID` não estiver configurado

### MetaPixel

Carrega o `fbevents.js` e dispara o `PageView` inicial, mais o `<noscript>` com o beacon 1x1.

- **Props**: Nenhuma (usa `META_PIXEL_ID` do `config.ts`)
- **Comportamento**: Não renderiza se `META_PIXEL_ID` estiver vazio
- **Estratégia**: `lazyOnload`, mesma razão do GoogleAnalytics — manter script de terceiro fora da janela do LCP no celular
- **Consentimento**: NÃO consulta o consentimento de cookies, por decisão explícita (mesmo comportamento do GoogleAnalytics). O gate entraria dentro deste componente, caso o banner passe a ser exibido de fato

### MetaVerification

Componente para meta tags de verificação de propriedade do site.

- **Nota**: Meta tags são adicionadas via `metadata` no Next.js 13+
- **Função auxiliar**: `getMetaVerifications()` retorna array de tags

## Configurações

Todas as configurações estão em `src/lib/tracking/config.ts`:

- `GA_TRACKING_ID`: ID do Google Analytics
- `META_VERIFICATIONS`: Objeto com códigos de verificação
- `isTrackingConfigured()`: Helper para verificar se algum tracking está configurado

## Funções de Analytics

Todas as funções de tracking estão em `src/lib/tracking/analytics.ts`:

- `pageview(url)`: Rastrear visualização de página
- `event({ action, category, label, value })`: Rastrear evento genérico
- `trackLandingPageInteraction(interaction, value)`: Rastrear interações em landing pages
- `trackPlanSelection(planName, planPrice)`: Rastrear seleção de planos
- `trackFeatureSelection(featureName, featurePrice)`: Rastrear seleção de features
- `trackWhatsAppClick(context)`: Rastrear cliques no WhatsApp
- `trackFormSubmission(formName)`: Rastrear envio de formulários

## Importações Centralizadas

Use o export centralizado para importar tudo de uma vez:

```tsx
import {
  GoogleAnalytics,
  GA_TRACKING_ID,
  pageview,
  event,
} from "@/components/tracking";
```

Ou importe diretamente:

```tsx
import { GoogleAnalytics } from "@/components/tracking";
import { pageview, event } from "@/lib/tracking";
```
