import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import {
  getDatasComemorativas,
  mergeCustomHolidays,
} from "./datas-comemorativas";
import { getCustomHolidaysForMonth } from "./custom-holidays-repository";
import { getEditorialReminderSettings } from "./reminder-settings";

const TENANT_ID = "leadforge";

interface ReminderItem {
  clientName: string;
  date: string;
  description: string | null;
  network: string | null;
  type: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Hora atual (0-23) em America/Sao_Paulo, independente do TZ do servidor. */
function currentHourSaoPaulo(): number {
  const hourStr = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    hour: "numeric",
    hour12: false,
  }).format(new Date());
  return Number(hourStr) % 24;
}

function buildReminderHtml(
  userName: string,
  dateLabel: string,
  items: ReminderItem[],
  holidays: { date: string; nome: string }[],
  advanceDays: number,
): string {
  const whenLabel = advanceDays === 1 ? "amanha" : `em ${advanceDays} dias`;
  const postRows = items
    .map(
      (it) =>
        `<tr>
          <td style="padding:8px;border-bottom:1px solid #eee;color:#333;">${it.clientName}</td>
          <td style="padding:8px;border-bottom:1px solid #eee;color:#555;">${it.type === "REUNIAO" ? "Reuniao" : (it.network ?? "—")}</td>
          <td style="padding:8px;border-bottom:1px solid #eee;color:#555;">${it.description ?? "—"}</td>
        </tr>`,
    )
    .join("");

  const holidayRows = holidays
    .map(
      (h) =>
        `<li style="color:#555;margin-bottom:4px;">
          <strong>${h.date.slice(8, 10)}/${h.date.slice(5, 7)}</strong> — ${h.nome}
        </li>`,
    )
    .join("");

  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family:Arial,sans-serif;line-height:1.6;color:#333;max-width:600px;margin:0 auto;padding:20px;">
  <div style="background:linear-gradient(135deg,#f97316 0%,#fb923c 100%);color:#fff;padding:24px;text-align:center;border-radius:10px 10px 0 0;">
    <h1 style="margin:0;font-size:20px;">Lembrete do Calendario Editorial</h1>
    <p style="margin:4px 0 0;font-size:14px;opacity:.85;">${dateLabel}</p>
  </div>
  <div style="background:#f9f9f9;padding:24px;border-radius:0 0 10px 10px;">
    <p style="color:#333;">Ola <strong>${userName}</strong>,</p>
    ${
      items.length > 0
        ? `<p style="color:#555;">Voce tem <strong>${items.length}</strong> item(ns) agendado(s) para ${whenLabel}:</p>
    <table style="width:100%;border-collapse:collapse;">
      <tr style="background:#eee;">
        <th style="padding:8px;text-align:left;font-size:13px;">Cliente</th>
        <th style="padding:8px;text-align:left;font-size:13px;">Rede/Tipo</th>
        <th style="padding:8px;text-align:left;font-size:13px;">Descricao</th>
      </tr>
      ${postRows}
    </table>`
        : ""
    }
    ${
      holidays.length > 0
        ? `<h3 style="color:#f97316;margin-top:20px;">Datas comemorativas proximas</h3>
    <ul style="padding-left:20px;">${holidayRows}</ul>`
        : ""
    }
    <p style="margin-top:20px;color:#777;font-size:12px;">
      Acesse o painel para gerenciar seus posts e reunioes.
    </p>
  </div>
</body>
</html>`;
}

export async function sendEditorialReminders(): Promise<{
  emailsSent: number;
  errors: number;
  skipped?: "disabled" | "outside_window";
}> {
  const settings = await getEditorialReminderSettings();
  if (!settings.enabled) {
    return { emailsSent: 0, errors: 0, skipped: "disabled" };
  }
  // O cron chama esta rota a cada hora (ver docs/n8n) — só envia de fato na
  // hora configurada, o que torna o horário ajustável sem editar o N8N.
  if (currentHourSaoPaulo() !== settings.sendHour) {
    return { emailsSent: 0, errors: 0, skipped: "outside_window" };
  }

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + settings.advanceDays);
  tomorrow.setHours(0, 0, 0, 0);

  const dayAfter = new Date(tomorrow);
  dayAfter.setDate(dayAfter.getDate() + 1);

  const dateLabel = `${pad2(tomorrow.getDate())}/${pad2(tomorrow.getMonth() + 1)}/${tomorrow.getFullYear()}`;

  const rawPosts = await prisma.contentPost.findMany({
    where: {
      tenantId: TENANT_ID,
      deletedAt: null,
      date: { gte: tomorrow, lt: dayAfter },
    },
  });

  const clientIds = [...new Set(rawPosts.map((p) => p.clientId))];
  const clients = clientIds.length
    ? await prisma.client.findMany({
        where: { id: { in: clientIds } },
        select: { id: true, companyName: true },
      })
    : [];
  const clientMap = new Map(clients.map((c) => [c.id, c.companyName]));

  const month = tomorrow.getMonth() + 1;
  const year = tomorrow.getFullYear();
  const builtIn = getDatasComemorativas(year).filter(
    (d) => d.date === `${year}-${pad2(month)}-${pad2(tomorrow.getDate())}`,
  );
  const customRaw = await getCustomHolidaysForMonth(month);
  const allHolidays = mergeCustomHolidays(year, builtIn, customRaw).filter(
    (h) => h.date === `${year}-${pad2(month)}-${pad2(tomorrow.getDate())}`,
  );

  const toItems = (postList: typeof rawPosts): ReminderItem[] =>
    postList.map((p) => ({
      clientName: clientMap.get(p.clientId) ?? "Cliente",
      date: p.date.toISOString().slice(0, 10),
      description: p.description,
      network: p.network,
      type: p.type,
    }));

  const socialMidiaRoles = await prisma.userSpaceRole.findMany({
    where: { departamentos: { has: "social_midia" } },
  });

  const userIds = [...new Set(socialMidiaRoles.map((r) => r.userId))];
  const socialMidiaUsers = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds }, active: true },
        select: { id: true, name: true, email: true },
      })
    : [];

  if (socialMidiaUsers.length === 0 && rawPosts.length === 0) {
    return { emailsSent: 0, errors: 0 };
  }

  if (socialMidiaUsers.length === 0) {
    const admins = await prisma.user.findMany({
      where: { role: "admin", active: true },
      select: { name: true, email: true },
    });
    if (admins.length === 0) return { emailsSent: 0, errors: 0 };

    const items = toItems(rawPosts);
    let sent = 0;
    let errors = 0;
    for (const admin of admins) {
      const html = buildReminderHtml(
        admin.name,
        dateLabel,
        items,
        allHolidays,
        settings.advanceDays,
      );
      const result = await sendEmail({
        to: admin.email,
        subject: `Lembrete: ${items.length} post(s) agendado(s) para ${dateLabel}`,
        html,
        senderProfile: "UPDATES",
      });
      if (result.success) sent++;
      else errors++;
    }
    return { emailsSent: sent, errors };
  }

  const items = toItems(rawPosts);

  if (items.length === 0 && allHolidays.length === 0) {
    return { emailsSent: 0, errors: 0 };
  }

  let emailsSent = 0;
  let errors = 0;

  const seen = new Set<string>();
  for (const user of socialMidiaUsers) {
    if (seen.has(user.email)) continue;
    seen.add(user.email);

    const html = buildReminderHtml(
      user.name,
      dateLabel,
      items,
      allHolidays,
      settings.advanceDays,
    );
    const result = await sendEmail({
      to: user.email,
      subject: `Lembrete: ${items.length} post(s) agendado(s) para ${dateLabel}`,
      html,
      senderProfile: "UPDATES",
    });
    if (result.success) emailsSent++;
    else errors++;
  }

  return { emailsSent, errors };
}
