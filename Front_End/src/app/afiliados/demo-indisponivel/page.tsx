import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Demonstração indisponível",
  robots: { index: false, follow: false },
};

const MOTIVOS: Record<string, string> = {
  expired: "O prazo deste link de demonstração acabou.",
  revoked: "Este link de demonstração foi substituído ou desativado.",
  inactive: "Este acesso de demonstração está pausado.",
  limite:
    "Muitas tentativas em pouco tempo. Aguarde um minuto e tente de novo.",
  not_configured: "A demonstração está em manutenção. Tente mais tarde.",
};

/** Destino do link de demonstração de afiliado que não vale (Feature-047.4). */
export default async function DemoIndisponivelPage({
  searchParams,
}: {
  searchParams: Promise<{ motivo?: string }>;
}) {
  const { motivo } = await searchParams;
  const texto =
    (motivo && MOTIVOS[motivo]) ?? "Este link de demonstração não é válido.";
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-md flex-col justify-center gap-4 px-6 py-16 text-center">
      <h1 className="text-2xl font-bold">Demonstração indisponível</h1>
      <p className="text-base opacity-80">{texto}</p>
      <p className="text-sm opacity-70">
        Peça um novo link para quem enviou este.
      </p>
      <Link href="/" className="text-sm underline">
        Ir para o site
      </Link>
    </main>
  );
}
