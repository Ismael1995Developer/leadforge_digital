/**
 * Anúncio em código (Feature-039) isolado no site: `iframe srcDoc` com
 * `sandbox` SEM `allow-scripts` e SEM `allow-same-origin`, então o HTML nunca
 * entra no DOM da página nem executa código. `allow-popups` só existe para o
 * link (`target="_blank"`) abrir a nova aba. O documento, com CSP, vem pronto
 * do servidor (`buildAnnouncementFrame`). Mesmo contrato do painel, sem
 * importar o Front_End.
 */
export function SandboxedHtmlFrame({
  doc,
  height,
  title,
  className = "",
}: {
  doc: string;
  height: number;
  title: string;
  className?: string;
}) {
  return (
    <iframe
      title={title}
      srcDoc={doc}
      sandbox="allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      loading="lazy"
      scrolling="no"
      style={{ height }}
      className={`block w-full border-0 bg-transparent ${className}`.trim()}
    />
  );
}
