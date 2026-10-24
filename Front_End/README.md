# Front_End

Área do **sistema**: o painel autenticado que a equipe usa no dia a dia.

O código ainda mora em `src/` (ver `docs/arquitetura-pastas.md`, etapas 2 e 3).
Esta pasta marca o destino e lista o que pertence a ela:

- `src/app/(panel)/dashboard/**` — páginas do painel
- `src/components/panel/**`, `ui/**`, `tickets/**`, `plataforma/**`,
  `pagamentos/**`, `layout/**`, `forms/**`
- `src/hooks/`, `src/features/`

Regra: componente de tela não decide preço, total, desconto, permissão nem
status. Isso é recalculado pelo backend (`src/lib/<dominio>/`).
