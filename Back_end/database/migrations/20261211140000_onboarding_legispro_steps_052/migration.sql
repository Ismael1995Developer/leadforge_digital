-- Feature-052.4 — passos de onboarding do LegisPro (semente). Só dados; a
-- tabela já existe. Links são caminhos do PRÓPRIO LegisPro. Concluídos pela
-- foto de uso lida pela ponte (052.1), nunca por clique.
INSERT INTO "SaasOnboardingStep"
  ("id","productKey","sortOrder","title","href","factKey","updatedAt") VALUES
  ('onb-lp-office','erp_juridico',10,'Complete os dados do escritório','/painel/configuracoes','lp.office',CURRENT_TIMESTAMP),
  ('onb-lp-client','erp_juridico',20,'Cadastre o primeiro cliente','/painel/clientes','lp.client',CURRENT_TIMESTAMP),
  ('onb-lp-process','erp_juridico',30,'Cadastre ou importe um processo','/painel/processos','lp.process',CURRENT_TIMESTAMP),
  ('onb-lp-monitoring','erp_juridico',40,'Configure o monitoramento de publicações','/painel/configuracoes/publicacoes','lp.monitoring',CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;
