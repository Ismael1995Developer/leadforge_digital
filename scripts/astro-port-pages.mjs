import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const pages = [
  [
    "contato",
    "Front_End/src/app/contato/page.tsx",
    "contato.astro",
    "/contato",
    "Contato e orçamento",
    "Fale com a LeadForge Digital pelo formulário, WhatsApp ou e-mail.",
  ],
  [
    "sobre",
    "Front_End/src/app/sobre/page.tsx",
    "sobre.astro",
    "/sobre",
    "Sobre nós: tecnologia e marketing para pequenos negócios",
    "Conheça a LeadForge Digital.",
  ],
  [
    "diagnostico",
    "Front_End/src/app/diagnostico/page.tsx",
    "diagnostico.astro",
    "/diagnostico",
    "Diagnóstico Digital Gratuito",
    "Análise gratuita da presença digital do seu site.",
  ],
  [
    "google-ads-mcp",
    "Front_End/src/app/google-ads-mcp/page.tsx",
    "google-ads-mcp.astro",
    "/google-ads-mcp",
    "Google Ads MCP",
    "Google Ads MCP LeadForge.",
  ],
  [
    "portfolio",
    "Front_End/src/app/portfolio/page.tsx",
    "portfolio/index.astro",
    "/portfolio",
    "Portfólio",
    "Cases e demos da LeadForge Digital.",
  ],
  [
    "servicos",
    "Front_End/src/app/servicos/page.tsx",
    "servicos/index.astro",
    "/servicos",
    "Serviços",
    "Tráfego pago, sites, WordPress e CRM com IA.",
  ],
  [
    "servicos-wordpress",
    "Front_End/src/app/servicos/wordpress/page.tsx",
    "servicos/wordpress.astro",
    "/servicos/wordpress",
    "Sites WordPress",
    "Sites WordPress pela LeadForge.",
  ],
  [
    "servicos-gestor",
    "Front_End/src/app/servicos/gestor-trafego/page.tsx",
    "servicos/gestor-trafego/index.astro",
    "/servicos/gestor-trafego",
    "Gestor de Tráfego",
    "Gestão de tráfego pago.",
  ],
  [
    "servicos-dev",
    "Front_End/src/app/servicos/desenvolvimento-moderno/page.tsx",
    "servicos/desenvolvimento-moderno/index.astro",
    "/servicos/desenvolvimento-moderno",
    "Desenvolvimento moderno",
    "Sites e apps modernos.",
  ],
  [
    "crm-wa",
    "Front_End/src/app/crm-whatsapp-ia/page.tsx",
    "crm-whatsapp-ia/index.astro",
    "/crm-whatsapp-ia",
    "CRM WhatsApp IA",
    "CRM com IA no WhatsApp.",
  ],
  [
    "crm-wa-lp",
    "Front_End/src/app/crm-whatsapp-ia-lp/page.tsx",
    "crm-whatsapp-ia-lp.astro",
    "/crm-whatsapp-ia-lp",
    "CRM WhatsApp IA",
    "Landing CRM WhatsApp IA.",
  ],
  [
    "atendimento",
    "Front_End/src/app/atendimento/page.tsx",
    "atendimento/index.astro",
    "/atendimento",
    "Atendimento",
    "Atendimento LeadForge por região.",
  ],
  [
    "cookies",
    "Front_End/src/app/politicas/cookies/page.tsx",
    "politicas/cookies.astro",
    "/politicas/cookies",
    "Política de Cookies",
    "Cookies LeadForge.",
  ],
  [
    "privacidade",
    "Front_End/src/app/politicas/privacidade/page.tsx",
    "politicas/privacidade.astro",
    "/politicas/privacidade",
    "Política de Privacidade",
    "Privacidade LGPD.",
  ],
  [
    "termos",
    "Front_End/src/app/politicas/termos/page.tsx",
    "politicas/termos.astro",
    "/politicas/termos",
    "Termos de Uso",
    "Termos LeadForge.",
  ],
  [
    "demo-barb",
    "Front_End/src/app/portfolio/demonstracao/barbearia/page.tsx",
    "portfolio/demonstracao/barbearia.astro",
    "/portfolio/demonstracao/barbearia",
    "Demo Barbearia",
    "Demo portfólio.",
  ],
  [
    "demo-clin",
    "Front_End/src/app/portfolio/demonstracao/clinica-estetica/page.tsx",
    "portfolio/demonstracao/clinica-estetica.astro",
    "/portfolio/demonstracao/clinica-estetica",
    "Demo Clínica",
    "Demo portfólio.",
  ],
  [
    "demo-pet",
    "Front_End/src/app/portfolio/demonstracao/petshop/page.tsx",
    "portfolio/demonstracao/petshop.astro",
    "/portfolio/demonstracao/petshop",
    "Demo Petshop",
    "Demo portfólio.",
  ],
];

function stripNext(src) {
  let s = src;
  s = s.replace(/^import type \{ Metadata \} from ["']next["'];\r?\n/m, "");
  s = s.replace(/export const metadata: Metadata = \{[\s\S]*?\n\};\r?\n/, "");
  return s;
}

function toViewName(key) {
  return (
    key
      .split("-")
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
      .join("") + "View"
  );
}

for (const [key, srcRel, astroRel, canonical, title, desc] of pages) {
  const srcPath = path.join(root, srcRel);
  if (!fs.existsSync(srcPath)) {
    console.log("SKIP missing", srcRel);
    continue;
  }
  let code = stripNext(fs.readFileSync(srcPath, "utf8"));
  const viewName = toViewName(key);
  code = code.replace(
    /export default function \w+/,
    `export function ${viewName}`,
  );

  const needsShell =
    !code.includes("HeaderHome") && canonical.startsWith("/politicas");
  if (needsShell) {
    code =
      `import HeaderHome from "@website/components/layout/HeaderHome";\n` +
      `import { Footer } from "@website/components/layout/Footer";\n` +
      code;
    code = code.replace(
      `export function ${viewName}() {\n  return (\n    <>`,
      `export function ${viewName}() {\n  return (\n    <>\n      <HeaderHome />\n      <main className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-16 pt-32">`,
    );
    const idx = code.lastIndexOf("</>");
    if (idx > 0) {
      code =
        code.slice(0, idx) +
        "</main>\n      <Footer />\n    " +
        code.slice(idx);
    }
  }

  const viewPath = path.join(root, "WebSite/src/views", `${viewName}.tsx`);
  fs.mkdirSync(path.dirname(viewPath), { recursive: true });
  fs.writeFileSync(viewPath, code);

  const depth = astroRel.split("/").length;
  const layoutImport = "../".repeat(depth) + "layouts/BaseLayout.astro";
  const astroPath = path.join(root, "WebSite/src/pages", astroRel);
  fs.mkdirSync(path.dirname(astroPath), { recursive: true });
  fs.writeFileSync(
    astroPath,
    `---
import BaseLayout from "${layoutImport}";
import { ${viewName} } from "@website/views/${viewName}";
---
<BaseLayout title=${JSON.stringify(title)} description=${JSON.stringify(desc)} canonical="${canonical}">
  <${viewName} client:load />
</BaseLayout>
`,
  );
  console.log("OK", viewName, astroRel);
}
console.log("done");
