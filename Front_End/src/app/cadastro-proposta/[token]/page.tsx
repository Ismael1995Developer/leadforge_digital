import type { Metadata } from "next";
import { getRegistrationView } from "@backend/lib/propostas/registration";
import { CadastroForm } from "./CadastroForm";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Cadastro da proposta",
    robots: { index: false, follow: false },
  };
}

function Aviso({ titulo, texto }: { titulo: string; texto: string }) {
  return (
    <div className="p-6 text-center">
      <h2 className="text-xl font-bold text-slate-900">{titulo}</h2>
      <p className="mt-2 text-sm text-slate-600">{texto}</p>
    </div>
  );
}

export default async function CadastroPropostaPage({ params }: Params) {
  const { token } = await params;
  const view = await getRegistrationView(token);

  return (
    <main className="min-h-screen bg-slate-100 px-3 py-8 sm:px-6">
      <div className="mx-auto max-w-lg">
        <div className="mb-5 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
            LeadForge
          </p>
          <p className="mt-1 text-sm text-slate-600">Cadastro da contratação</p>
        </div>
        <div className="overflow-hidden rounded-[24px] bg-white shadow-2xl shadow-black/10">
          <div className="bg-[#031a38] p-6 text-white">
            <p className="text-xs font-semibold uppercase tracking-wide text-blue-300">
              Depois do pagamento
            </p>
            <h1 className="mt-2 text-lg font-bold leading-snug">
              {view.state === "invalid" || view.state === "expired"
                ? "Link de cadastro"
                : view.title}
            </h1>
          </div>
          {view.state === "invalid" ? (
            <Aviso
              titulo="Link inválido"
              texto="Este endereço não corresponde a um cadastro em aberto."
            />
          ) : view.state === "expired" ? (
            <Aviso
              titulo="Link expirado"
              texto="Peça ao comercial um novo envio. O pagamento continua registrado."
            />
          ) : view.state === "pending_payment" ? (
            <Aviso
              titulo="Pagamento ainda não confirmado"
              texto="O cadastro abre quando o pagamento for confirmado pelo sistema."
            />
          ) : view.state === "completed" ? (
            <Aviso
              titulo="Cadastro já concluído"
              texto="Estes dados já foram recebidos. Não é preciso enviar de novo."
            />
          ) : (
            <div className="p-6">
              <CadastroForm token={token} prefill={view.prefill} />
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
