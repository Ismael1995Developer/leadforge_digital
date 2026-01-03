import { structuredData } from "@/lib/seo";

export function StructuredData() {
  return (
    <script
      id="structured-data"
      type="application/ld+json"
      // Extensões do navegador podem injetar/alterar scripts no <head> antes da hidratação,
      // causando warning de mismatch. Isso suprime a checagem apenas para este nó.
      suppressHydrationWarning
      // JSON-LD deve ser string crua dentro do script.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
    />
  );
}
