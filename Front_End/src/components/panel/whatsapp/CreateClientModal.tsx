"use client";

import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { maskPhone } from "@backend/lib/shared/masks";
import { jidToNumber } from "@backend/lib/whatsapp/ui";
import type { WaChat } from "@backend/lib/whatsapp/types";
import { Modal } from "@frontend/components/panel/Modal";
import { ClienteForm } from "@frontend/components/panel/clientes/ClienteForm";

/** Dígitos locais (sem +55) para o campo whatsapp do CRM — mesma convenção do form de clientes. */
function localDigits(jid: string): string {
  const digits = jidToNumber(jid).replace(/\D/g, "");
  return digits.length >= 12 && digits.startsWith("55")
    ? digits.slice(2)
    : digits;
}

/** Cria um cliente/lead no CRM a partir de uma conversa do WhatsApp. */
export function CreateClientModal({
  account,
  chat,
  onClose,
}: {
  account: SpaceId;
  chat: WaChat;
  onClose: () => void;
}) {
  const space = getSpace(account);
  const name = chat.customName || chat.name || jidToNumber(chat.id);

  return (
    <Modal title="Criar cliente no CRM" onClose={onClose}>
      <ClienteForm
        segments={space.segments}
        prefill={{
          companyName: name,
          contactName: name,
          whatsapp: maskPhone(localDigits(chat.id)),
        }}
        onCancel={onClose}
        onSuccess={onClose}
      />
    </Modal>
  );
}
