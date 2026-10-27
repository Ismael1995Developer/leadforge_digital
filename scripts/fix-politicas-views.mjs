import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const pages = [
  [
    "Front_End/src/app/politicas/cookies/page.tsx",
    "CookiesView",
    "politicas/cookies.astro",
    "/politicas/cookies",
    "Política de Cookies",
    "Cookies LeadForge.",
  ],
  [
    "Front_End/src/app/politicas/privacidade/page.tsx",
    "PrivacidadeView",
    "politicas/privacidade.astro",
    "/politicas/privacidade",
    "Política de Privacidade",
    "Privacidade LGPD.",
  ],
  [
    "Front_End/src/app/politicas/termos/page.tsx",
    "TermosView",
    "politicas/termos.astro",
    "/politicas/termos",
    "Termos de Uso",
    "Termos LeadForge.",
  ],
];

function strip(src) {
  return src
    .replace(/^import type \{ Metadata \} from ["']next["'];\r?\n/m, "")
    .replace(/export const metadata: Metadata = \{[\s\S]*?\n\};\r?\n/, "");
}

for (const [srcRel, viewName, astroRel, canonical, title, desc] of pages) {
  let code = strip(fs.readFileSync(path.join(root, srcRel), "utf8"));
  code = code.replace(
    /export default function \w+/,
    `export function ${viewName}`,
  );
  code =
    `import { PoliticasShell } from "@website/views/PoliticasShell";\n` + code;
  code = code.replace(
    `export function ${viewName}() {\n  return (\n    <>`,
    `export function ${viewName}() {\n  return (\n    <PoliticasShell>`,
  );
  const idx = code.lastIndexOf("</>");
  if (idx > 0) {
    code = code.slice(0, idx) + "</PoliticasShell>" + code.slice(idx + 3);
  }
  fs.writeFileSync(
    path.join(root, "WebSite/src/views", `${viewName}.tsx`),
    code,
  );
  fs.writeFileSync(
    path.join(root, "WebSite/src/pages", astroRel),
    `---
import BaseLayout from "../../layouts/BaseLayout.astro";
import { ${viewName} } from "@website/views/${viewName}";
---
<BaseLayout title=${JSON.stringify(title)} description=${JSON.stringify(desc)} canonical="${canonical}">
  <${viewName} client:load />
</BaseLayout>
`,
  );
  console.log("fixed", viewName);
}
