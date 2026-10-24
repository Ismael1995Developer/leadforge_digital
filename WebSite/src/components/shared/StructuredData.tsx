import { structuredData, organizationStructuredData } from "@backend/lib/seo";

export function StructuredData() {
  return (
    <>
      {/* Dados estruturados da Person */}
      <script
        id="structured-data-person"
        type="application/ld+json"
        // Extensões do navegador podem injetar/alterar scripts no <head> antes da hidratação,
        // causando warning de mismatch. Isso suprime a checagem apenas para este nó.
        suppressHydrationWarning
        // JSON-LD deve ser string crua dentro do script.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      {/* Dados estruturados da Organization com logo */}
      <script
        id="structured-data-organization"
        type="application/ld+json"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(organizationStructuredData),
        }}
      />
    </>
  );
}
