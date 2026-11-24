import type { Metadata } from "next";
import { WaitlistPublic } from "@frontend/components/forms/WaitlistPublic";

// Lista de espera é campanha, não página de busca: nunca indexada.
export const metadata: Metadata = {
  title: "Lista de espera",
  robots: { index: false, follow: false },
};

type Props = { params: Promise<{ slug: string }> };

/** Página pública da lista de espera (Feature-055.2). Sem sessão, de propósito. */
export default async function WaitlistPage({ params }: Props) {
  const { slug } = await params;
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-12">
      <WaitlistPublic slug={slug} mode="subscribe" />
    </main>
  );
}
