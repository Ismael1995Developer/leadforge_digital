import { redirect } from "next/navigation";

/**
 * O Dashboard de KPIs foi unificado com "Meu Dia" em /dashboard (ver
 * UnifiedDashboard) — esta rota some do menu, mas continua respondendo pra
 * não quebrar link/favorito antigo.
 */
export default function DashboardKpisPage() {
  redirect("/dashboard");
}
