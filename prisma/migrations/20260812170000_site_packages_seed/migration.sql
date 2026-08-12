-- Seed dos pacotes públicos que já existem hardcoded no site, pra ele não
-- ficar vazio depois do deploy (briefing Combos Site, §39). Valores
-- conferidos direto em src/content/plataforma.ts (planos WhatsApp IA) e
-- src/components/panel/../sections/Pacotes.tsx (Presença/Crescimento/
-- Operação Digital) no momento desta migration. Ids determinísticos via md5
-- (mesmo padrão de 20260805214246_crm_fase2_pipelines_catalogo) — idempotente
-- via ON CONFLICT DO NOTHING.
--
-- Pacotes Digitais (Presença/Crescimento/Operação) NÃO têm preço hoje em
-- lugar nenhum do código — a seção atual é "Solicitar proposta" (sob
-- consulta), sem checkout. Preservo esse comportamento exato nesta primeira
-- INSERT (ctaType=PROPOSAL, sem priceOverride); os 3 UPDATEs no final do
-- arquivo vinculam cada um ao Combo comercial de mesmo nome (confirmado com
-- o Ismael) via useComboPrice — preço público passa a ser Combo.idealPrice,
-- sempre em dia com o comercial, sem precisar de nova migration a cada
-- reajuste. ctaType continua PROPOSAL (não foi pedido Mercado Pago pra
-- estes 3) — só o preço deixa de ser "sob consulta" quando o Combo tiver
-- idealPrice configurado no painel.

INSERT INTO "SitePackage" (
    "id", "tenantId", "space", "category", "page", "name", "slug",
    "shortDescription", "commercialDescription",
    "useComboPrice", "priceOverride", "pricePeriod", "pricePerUser", "minUsers", "priceNote",
    "badge", "highlighted", "ctaLabel", "ctaType", "destinationUrl", "trialDays",
    "benefits", "tools", "composition", "active", "sortOrder", "createdAt", "updatedAt"
)
VALUES
(
    'sitepkg_' || substr(md5('leadforge:marketing:leadforge-operations'), 1, 24),
    'leadforge', 'marketing', 'WHATSAPP_IA', 'crm-whatsapp-ia',
    'LeadForge Operations', 'leadforge-operations',
    'Para organizar o atendimento e o comercial no WhatsApp.', NULL,
    false, 60.00, 'MONTHLY', 24.00, 1, 'a partir de, 1 usuário',
    NULL, false, 'Testar 7 dias grátis', 'TRIAL',
    'https://crm.leadforgedigital.com.br/enrollment/new?product=LeadForge+Operations', 7,
    to_jsonb(ARRAY[
        'WhatsApp, funil de vendas e contatos centralizados',
        'Gestão de redes sociais e de conversões',
        'Tarefas e produtos para organizar a operação'
    ]::text[]),
    to_jsonb(ARRAY[
        'WhatsApp integrado', 'Gestão de redes sociais', 'Gestão de conversões',
        'Catálogo de produtos', 'Tarefas e equipe', 'Funil de vendas', 'Contatos e CRM'
    ]::text[]),
    jsonb_build_array(
        jsonb_build_object('label', 'Gestão de conversões', 'value', 24),
        jsonb_build_object('label', 'Gestão de redes sociais', 'value', 12)
    ),
    true, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
),
(
    'sitepkg_' || substr(md5('leadforge:marketing:leadforge-growth'), 1, 24),
    'leadforge', 'marketing', 'WHATSAPP_IA', 'crm-whatsapp-ia',
    'LeadForge Growth', 'leadforge-growth',
    'Para escalar vendas com IA atendendo no WhatsApp.', NULL,
    false, 120.00, 'MONTHLY', 24.00, 1, 'a partir de, 1 usuário',
    NULL, false, 'Testar 7 dias grátis', 'TRIAL',
    'https://crm.leadforgedigital.com.br/enrollment/new?product=LeadForge+Growth', 7,
    to_jsonb(ARRAY[
        'Agente de IA que responde e qualifica leads sozinho',
        'Gestão de conversões e funil de vendas',
        'Ideal para quem recebe muito contato no WhatsApp'
    ]::text[]),
    to_jsonb(ARRAY[
        'WhatsApp integrado', 'Agente de IA', 'Gestão de conversões',
        'Catálogo de produtos', 'Tarefas e equipe', 'Funil de vendas', 'Contatos e CRM'
    ]::text[]),
    jsonb_build_array(
        jsonb_build_object('label', 'Agente de IA', 'value', 72),
        jsonb_build_object('label', 'Gestão de conversões', 'value', 24)
    ),
    true, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
),
(
    'sitepkg_' || substr(md5('leadforge:marketing:leadforge-presence'), 1, 24),
    'leadforge', 'marketing', 'WHATSAPP_IA', 'crm-whatsapp-ia',
    'LeadForge Presence', 'leadforge-presence',
    'A plataforma completa: IA, redes sociais e CRM juntos.', NULL,
    false, 132.00, 'MONTHLY', 24.00, 1, 'a partir de, 1 usuário',
    'Mais completo', true, 'Testar 7 dias grátis', 'TRIAL',
    'https://crm.leadforgedigital.com.br/enrollment/new?product=LeadForge+Presence', 7,
    to_jsonb(ARRAY[
        'Agente de IA atendendo no WhatsApp 24h por dia',
        'Redes sociais + conversões + funil completo',
        'Tudo integrado: nada de leads perdidos'
    ]::text[]),
    to_jsonb(ARRAY[
        'WhatsApp integrado', 'Agente de IA', 'Gestão de conversões', 'Gestão de redes sociais',
        'Catálogo de produtos', 'Tarefas e equipe', 'Funil de vendas', 'Contatos e CRM'
    ]::text[]),
    jsonb_build_array(
        jsonb_build_object('label', 'Agente de IA', 'value', 72),
        jsonb_build_object('label', 'Gestão de conversões', 'value', 24),
        jsonb_build_object('label', 'Gestão de redes sociais', 'value', 12)
    ),
    true, 2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
),
(
    'sitepkg_' || substr(md5('leadforge:marketing:presenca-digital'), 1, 24),
    'leadforge', 'marketing', 'PACOTES_DIGITAIS', 'pacotes',
    'Presença Digital', 'presenca-digital',
    'Para começar a aparecer e atrair com consistência.', NULL,
    false, NULL, 'MONTHLY', NULL, NULL, NULL,
    NULL, false, 'Solicitar proposta', 'PROPOSAL', NULL, NULL,
    to_jsonb(ARRAY[
        'Conteúdo e redes sociais', 'Tráfego básico', 'Relatório simples',
        'Reunião mensal de acompanhamento'
    ]::text[]),
    '[]'::jsonb, '[]'::jsonb,
    true, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
),
(
    'sitepkg_' || substr(md5('leadforge:marketing:crescimento-digital'), 1, 24),
    'leadforge', 'marketing', 'PACOTES_DIGITAIS', 'pacotes',
    'Crescimento Digital', 'crescimento-digital',
    'Para gerar leads e organizar o atendimento.', NULL,
    false, NULL, 'MONTHLY', NULL, NULL, NULL,
    NULL, true, 'Solicitar proposta', 'PROPOSAL', NULL, NULL,
    to_jsonb(ARRAY[
        'Marketing mensal', 'Tráfego com otimização contínua', 'Atendimento e CRM básico',
        'Automações iniciais', 'Relatórios de resultado'
    ]::text[]),
    '[]'::jsonb, '[]'::jsonb,
    true, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
),
(
    'sitepkg_' || substr(md5('leadforge:marketing:operacao-digital'), 1, 24),
    'leadforge', 'marketing', 'PACOTES_DIGITAIS', 'pacotes',
    'Operação Digital', 'operacao-digital',
    'Para escalar com processo e melhoria contínua.', NULL,
    false, NULL, 'MONTHLY', NULL, NULL, NULL,
    NULL, false, 'Solicitar proposta', 'PROPOSAL', NULL, NULL,
    to_jsonb(ARRAY[
        'Marketing e tráfego completos', 'CRM e automação estruturados', 'Atendimento organizado',
        'Relatórios e dados', 'Otimização e melhoria contínua'
    ]::text[]),
    '[]'::jsonb, '[]'::jsonb,
    true, 2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
)
ON CONFLICT ("id") DO NOTHING;

-- Vincula os 3 Pacotes Digitais ao Combo comercial de mesmo nome (confirmado
-- com o Ismael — ver comentário acima). `FROM "Combo" c ... AND c."name" = …`
-- só casa se o combo existir ativo neste espaço; se não existir (catálogo
-- comercial de prisma/seed-comercial.ts ainda não rodado neste ambiente), o
-- UPDATE não afeta nenhuma linha e o pacote continua exatamente como a
-- INSERT acima deixou (comboId NULL, useComboPrice false, "sob consulta") —
-- degradação segura, sem violar a regra de useComboPrice exigir comboId.
UPDATE "SitePackage" sp
SET "comboId" = c."id", "useComboPrice" = true
FROM "Combo" c
WHERE sp."id" = 'sitepkg_' || substr(md5('leadforge:marketing:presenca-digital'), 1, 24)
  AND c."tenantId" = 'leadforge' AND c."space" = 'marketing' AND c."deletedAt" IS NULL
  AND c."name" = 'Presença Digital';

UPDATE "SitePackage" sp
SET "comboId" = c."id", "useComboPrice" = true
FROM "Combo" c
WHERE sp."id" = 'sitepkg_' || substr(md5('leadforge:marketing:crescimento-digital'), 1, 24)
  AND c."tenantId" = 'leadforge' AND c."space" = 'marketing' AND c."deletedAt" IS NULL
  AND c."name" = 'Crescimento Digital';

UPDATE "SitePackage" sp
SET "comboId" = c."id", "useComboPrice" = true
FROM "Combo" c
WHERE sp."id" = 'sitepkg_' || substr(md5('leadforge:marketing:operacao-digital'), 1, 24)
  AND c."tenantId" = 'leadforge' AND c."space" = 'marketing' AND c."deletedAt" IS NULL
  AND c."name" = 'Operação Digital';
