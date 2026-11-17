import { SaasComunicacaoView } from "@frontend/components/panel/saas/comunicacao/SaasComunicacaoView";

/**
 * Comunicação: só a central de novidades. Os anúncios (faixa, cartão, popup,
 * imagem e posições) ficam em Crescimento › Anúncios (Feature-038.4).
 * Guard e espaço: `saas/layout.tsx` (Master + 2FA + `showSaasAdmin`).
 */
export default function SaasCommunicationPage() {
  return <SaasComunicacaoView scope="novidades" />;
}
