import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { WaitlistForm } from "@frontend/components/forms/WaitlistForm";
import { prisma } from "@backend/lib/prisma";
import { getPublicWaitlist } from "@backend/lib/saas-waitlist/repository";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sair da lista de espera",
  robots: { index: false, follow: false },
};

type Props = { params: Promise<{ slug: string }> };

/** Descadastro público (Feature-055.2): pede só o e-mail e responde sempre igual. */
export default async function WaitlistUnsubscribePage({ params }: Props) {
  const { slug } = await params;
  const list = await getPublicWaitlist(prisma, slug);
  if (!list) notFound();
  return (
    <main className="mx-auto w-full max-w-xl space-y-6 px-4 py-12">
      <h1 className="text-2xl font-semibold">Sair da lista de espera</h1>
      <p className="text-muted-foreground">
        Informe o e-mail usado na inscrição. Removemos o seu nome e o seu
        interesse e não enviaremos mais avisos sobre esta lista.
      </p>
      <WaitlistForm slug={slug} list={list} mode="unsubscribe" />
      <p className="text-sm">
        <Link href={`/lista-espera/${slug}`} className="underline">
          Voltar
        </Link>
      </p>
    </main>
  );
}
