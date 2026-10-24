import { redirect } from "next/navigation";
import { UserCircle } from "lucide-react";
import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { SegurancaCard } from "@frontend/components/panel/conta/SegurancaCard";
import { TelegramCard } from "@frontend/components/panel/conta/TelegramCard";
import { getTelegramLinkStatus } from "@backend/lib/telegram/link";
import { normalizeBotUsername } from "@backend/lib/telegram/config";
import { PanelPage } from "@frontend/components/panel/PanelPage";

export const dynamic = "force-dynamic";

export default async function ContaPage() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) redirect("/login");

  const [user, telegramStatus] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        name: true,
        email: true,
        twoFactorEnabled: true,
        twoFactorBackupCodes: true,
      },
    }),
    getTelegramLinkStatus(userId),
  ]);

  return (
    <PanelPage>
      <div className="mb-6 flex items-center gap-3">
        <UserCircle className="h-6 w-6 text-orange-400" />
        <h1 className="text-2xl font-bold text-white">Minha conta</h1>
      </div>

      <div className="mb-6 max-w-xl rounded-2xl border border-white/10 bg-white/5 p-6">
        <p className="text-sm text-navy-100/50">Conectado como</p>
        <p className="text-base font-semibold text-white">{user?.name}</p>
        <p className="text-sm text-navy-100/60">{user?.email}</p>
      </div>

      <div className="space-y-6">
        <SegurancaCard
          email={user?.email ?? ""}
          enabled={user?.twoFactorEnabled ?? false}
          backupCount={user?.twoFactorBackupCodes.length ?? 0}
        />

        <TelegramCard
          initialStatus={telegramStatus.status}
          initialExpiresAt={telegramStatus.expiresAt}
          botUsername={normalizeBotUsername(process.env.TELEGRAM_BOT_USERNAME)}
        />
      </div>
    </PanelPage>
  );
}
