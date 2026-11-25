# Tracking e Analytics (lado servidor e contratos)

Esta pasta guarda a lógica de tracking que serve ao backend e ao navegador: configuração, atribuição, eventos server-side (Conversions API) e o contrato do cookie de consentimento. Os **componentes React** (GoogleAnalytics, MetaPixel, UmamiAnalytics, MetaPageView, MetaVerification) ficam em `WebSite/src/components/tracking/` — o backend não importa interface.

## Estrutura

```
Back_end/src/lib/tracking/
├── config.ts              # IDs e flags (GA, Meta, Umami)
├── cookieConsent.ts       # Contrato do cookie de consentimento (cliente e servidor)
├── metaCapi.ts            # Eventos server-side da Conversions API
├── metaCapiHash.ts        # Normalização e SHA-256 de user_data
├── metaEnvironment.ts     # Gate de localhost/preview e URL canônica
├── saas-subscribe.ts      # Subscribe da assinatura SaaS pelo servidor (Feature-061)
├── legispro-registration.ts # CompleteRegistration do LegisPro (dataset da landing)
├── fbq.ts                 # Helper client-safe de eventos do Pixel
├── attribution.ts         # Captura de atribuição (UTM, fbclid)
├── index.ts               # Exportações centralizadas (sem componentes)
└── README.md              # Este arquivo

WebSite/src/components/tracking/
├── GoogleAnalytics.tsx    # Google Analytics
├── MetaPixel.tsx          # Meta Pixel (Facebook/Instagram)
├── MetaPageView.tsx       # PageView nas mudanças de rota do App Router
├── UmamiAnalytics.tsx     # Pageviews cookieless do site institucional
└── MetaVerification.tsx   # Meta tags de verificação
```

## Configuração

Configure as variáveis de ambiente no arquivo `.env.local`:

```env
# Google Analytics
NEXT_PUBLIC_GA_ID=G-XXXXXXXXXX

# Meta Pixel público (secret de build no GitHub Actions)
NEXT_PUBLIC_META_PIXEL_ID=1558366032601563

# Umami Cloud (ID público do site)
NEXT_PUBLIC_UMAMI_WEBSITE_ID=2c05b0fa-99a4-45b5-8c51-2d4b8e0444b9

# Meta CAPI — runtime e somente servidor
META_CAPI_ACCESS_TOKEN=token-secreto
META_CAPI_API_VERSION=vXX.X # fixe uma versão suportada validada no changelog oficial

# Somente durante a validação no Events Manager; remover depois
META_CAPI_TEST_EVENT_CODE=

# Verificações de propriedade do site
NEXT_PUBLIC_GOOGLE_SEARCH_CONSOLE=seu-codigo-de-verificacao
NEXT_PUBLIC_BING_VERIFICATION=seu-codigo-bing
NEXT_PUBLIC_YANDEX_VERIFICATION=seu-codigo-yandex
NEXT_PUBLIC_FACEBOOK_VERIFICATION=seu-codigo-facebook
```

## Uso

### No Layout Principal

```tsx
import { GoogleAnalytics } from "@website/components/tracking/GoogleAnalytics";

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
// Back_end/src/lib/seo.ts já está configurado para usar META_VERIFICATIONS
```

### Funções de Tracking

```tsx
import { pageview, event, trackWhatsAppClick } from "@backend/lib/tracking";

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

### Meta Pixel e eventos

Carrega o `fbevents.js` e dispara o `PageView` inicial, mais o `<noscript>` com o beacon 1x1.

- **Props**: Nenhuma (usa `META_PIXEL_ID` do `config.ts`)
- **Ambiente**: carrega somente em `leadforgedigital.com.br` e `www`
- **Estratégia**: `lazyOnload`, mesma razão do GoogleAnalytics — manter script de terceiro fora da janela do LCP no celular
- **PageView**: carga inicial e navegações client-side, sem duplicar a primeira
- **Lead**: após confirmação do backend; Browser + CAPI usam o mesmo `event_id`
- **Contact**: clique intencional nos CTAs comerciais de WhatsApp; somente Browser
- **Schedule**: não implementado porque não existe confirmação pública de agendamento
- **Consentimento**: NÃO consulta o consentimento de cookies, por decisão explícita (mesmo comportamento do GoogleAnalytics). O gate entraria dentro deste componente, caso o banner passe a ser exibido de fato

### Umami Analytics

Carrega o tracker cookieless do Umami Cloud para pageviews e navegações do
site institucional.

- **ID**: `NEXT_PUBLIC_UMAMI_WEBSITE_ID`, com fallback para o site oficial
- **Ambiente**: `data-domains` permite somente `leadforgedigital.com.br` e `www`
- **Escopo**: exclui painel, autenticação e rotas com tokens via `data-before-send`; query strings não são coletadas
- **Estratégia**: `afterInteractive`; o tracker tem cerca de 5 kB
- **Consentimento**: não usa cookies nem identificador persistente, conforme o contrato Umami adotado em `docs/architecture/umami-analytics.md`

### Subscribe da assinatura SaaS (Feature-061)

- Evento de conversão das campanhas de assinatura. LegisPro (`erp_juridico`) e Flow (`leadforge_flow`) vão ao pixel institucional (`META_PIXEL_ID`) com `META_CAPI_ACCESS_TOKEN`; o produto vai em `content_ids` (`produto:plano:ciclo`) e `content_category`.
- Servidor primeiro: `notifySubscribeAfterSettlement` roda depois do pagamento confirmado (webhook do Mercado Pago e conciliação) e envia a **primeira** cobrança paga da assinatura, uma vez (`SaasBillingEvent` `meta:subscribe:<assinatura>`). Renovação e upgrade não repetem.
- Aceite: gravado na contratação (`POST /api/saas/assinaturas`), com fbp/fbc e user-agent, só quando há aceite de marketing da LeadForge ou `lp_mkt_consent=granted`. IP não é guardado.
- Navegador: `trackSaasSubscribe` (checkout do LegisPro) envia o mesmo `event_id` (`subscribe:<cobrança>`) para a Meta deduplicar.
- Purchase não sai na assinatura SaaS; continua só no negócio ganho do CRM. O dataset da landing (`1484249093573500`) fica com InitiateCheckout e CompleteRegistration.

### User data da CAPI

Quando disponíveis, são enviados `em`, `ph`, `fn`, `ln`, `external_id`,
`fbp`, `fbc`, `client_ip_address` e `client_user_agent`. Os cinco primeiros
identificadores pessoais são normalizados e protegidos por SHA-256; valores
ausentes são omitidos. `_fbc` também pode ser derivado de `fbclid` presente em
um referer do domínio oficial quando o cookie ainda não existe.

Falhas de Pixel ou CAPI nunca interrompem o formulário, CRM, diagnóstico ou
e-mail. Logs registram nome do evento e classe/status do erro, sem token ou PII.

### MetaVerification

Componente para meta tags de verificação de propriedade do site.

- **Nota**: Meta tags são adicionadas via `metadata` no Next.js 13+
- **Função auxiliar**: `getMetaVerifications()` retorna array de tags

## Configurações

Todas as configurações estão em `Back_end/src/lib/tracking/config.ts`:

- `GA_TRACKING_ID`: ID do Google Analytics
- `UMAMI_WEBSITE_ID`: ID público do site no Umami
- `META_VERIFICATIONS`: Objeto com códigos de verificação
- `isTrackingConfigured()`: Helper para verificar se algum tracking está configurado

## Funções de Analytics

Todas as funções de tracking estão em `Back_end/src/lib/tracking/analytics.ts`:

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
import { pageview, event } from "@backend/lib/tracking";
```
