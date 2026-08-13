import Image from "next/image";
import { Quote, TrendingUp, Building2 } from "lucide-react";
import {
  DEPOIMENTOS_FLOW,
  CASES_AGENCIA_SLUGS,
} from "../../content/provaSocial";
import { projects } from "../../content/projects";
import { getProvaSocialStatsForDisplay } from "../../lib/provaSocial/repository";
import { listActiveClientLogosForDisplay } from "../../lib/clientLogos/repository";

const casesAgencia = projects.filter((p) =>
  (CASES_AGENCIA_SLUGS as readonly string[]).includes(p.slug),
);

/**
 * Prova social imediatamente abaixo do hero. Usa depoimentos reais da
 * plataforma Flow quando existirem (DEPOIMENTOS_FLOW); enquanto não
 * existirem, mostra os cases de portfólio da agência com rótulo honesto —
 * nunca finge que são clientes da plataforma.
 *
 * Os 3 indicadores numéricos e os logos de clientes vêm do banco
 * (configuráveis em Comercial > Website no painel) — por isso este
 * componente é async.
 */
export async function ProvaSocial() {
  const stats = await getProvaSocialStatsForDisplay();
  const logosClientes = await listActiveClientLogosForDisplay();
  const indicadores = [
    { valor: stats.negociosAtendidos, label: "negócios atendidos" },
    { valor: stats.leadsProcessados, label: "leads processados pela IA" },
    { valor: stats.tempoRespostaMedio, label: "tempo médio de resposta" },
  ];

  return (
    <div>
      {/* Indicadores numéricos */}
      <div className="mb-14 grid gap-6 sm:grid-cols-3">
        {indicadores.map((ind) => (
          <div key={ind.label} className="text-center">
            <p className="text-3xl font-extrabold text-navy-900 sm:text-4xl">
              {ind.valor}
            </p>
            <p className="mt-1 text-sm font-medium text-gray-500">
              {ind.label}
            </p>
          </div>
        ))}
      </div>

      {DEPOIMENTOS_FLOW.length > 0 ? (
        <div className="grid gap-6 md:grid-cols-3">
          {DEPOIMENTOS_FLOW.map((dep) => (
            <div
              key={dep.nome}
              className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm"
            >
              <Quote className="mb-3 h-6 w-6 text-orange-400" />
              <p className="text-sm leading-relaxed text-gray-700">
                {dep.texto}
              </p>
              <div className="mt-5 flex items-center gap-3">
                {dep.foto ? (
                  <Image
                    src={dep.foto}
                    alt={dep.nome}
                    width={44}
                    height={44}
                    className="h-11 w-11 rounded-full object-cover"
                  />
                ) : (
                  <span className="flex h-11 w-11 items-center justify-center rounded-full bg-navy-100 text-sm font-semibold text-navy-700">
                    {dep.nome.charAt(0)}
                  </span>
                )}
                <div>
                  <p className="text-sm font-semibold text-navy-900">
                    {dep.nome}
                  </p>
                  <p className="text-xs text-gray-500">
                    {dep.cargo} · {dep.empresa}
                  </p>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div>
          <p className="mb-6 text-center text-sm font-semibold uppercase tracking-wide text-gray-400">
            Projetos entregues pela LeadForge Digital
          </p>
          <div className="grid gap-6 md:grid-cols-3">
            {casesAgencia.map((c) => (
              <div
                key={c.slug}
                className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm"
              >
                <h3 className="text-base font-bold text-navy-900">
                  {c.titulo}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-gray-600">
                  {c.resumo}
                </p>
                {c.resultado && (
                  <div className="mt-4 flex items-start gap-2 rounded-lg bg-cyan-50 p-3 text-sm font-semibold text-cyan-900">
                    <TrendingUp className="mt-0.5 h-4 w-4 flex-shrink-0" />
                    {c.resultado}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Logos de clientes */}
      <div className="mt-14 border-t border-gray-100 pt-8">
        {logosClientes.length > 0 ? (
          <div className="flex flex-wrap items-center justify-center gap-x-10 gap-y-6 opacity-70">
            {logosClientes.map((logo) => (
              <Image
                key={logo.id}
                src={logo.logoUrl}
                alt={logo.nome}
                width={120}
                height={40}
                className="h-8 w-auto object-contain grayscale"
              />
            ))}
          </div>
        ) : (
          <p className="flex items-center justify-center gap-2 text-center text-xs text-gray-400">
            <Building2 className="h-4 w-4" />
            {"{{PREENCHER: logos de clientes}}"}
          </p>
        )}
      </div>
    </div>
  );
}
