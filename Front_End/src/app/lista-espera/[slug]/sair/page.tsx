import type { Metadata } from "next";
import { WaitlistPublic } from "@frontend/components/forms/WaitlistPublic";

export const metadata: Metadata = {
  title: "Sair da lista de espera",
  robots: { index: false, follow: false },
};

type Props = { params: Promise<{ slug: string }> };

/** Descadastro público (Feature-055.2): pede só o e-mail e responde sempre igual. */
export default async function WaitlistUnsubscribePage({ params }: Props) {
  const { slug } = await params;
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-12">
      <WaitlistPublic slug={slug} mode="unsubscribe" />
    </main>
  );
}
