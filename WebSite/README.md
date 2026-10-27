# WebSite

Área **pública**: site institucional, landings e (no Next) páginas por token.

## Astro (Fase W)

O site de marketing sobe com Astro + React (`@astrojs/react`), reusando
`src/components`, `src/content` e `src/features`.

```bash
npm run dev:site      # http://localhost:4321
npm run build:site
npm run preview:site
```

- Páginas em `src/pages/**/*.astro`
- Views React em `src/views/**`
- Shims de `next/link|image|navigation|script|font` em `src/shims/`
- Painel, auth e rotas por token (**proposta**, **contrato**, **cobrança**,
  **checkout**, **chamados**, **login**, **pagamento**) continuam no Next
  (`Front_End`) até a Fase 11.

Regra: página pública nunca assume o espaço por omissão — use `spaceOverride`
quando gravar lead/registro.

Mapa completo: `docs/arquitetura-pastas.md`.
