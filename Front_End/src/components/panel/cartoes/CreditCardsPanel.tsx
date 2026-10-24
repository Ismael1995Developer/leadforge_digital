"use client";

import { useCallback, useEffect, useState } from "react";
import { CreditCard as CreditCardIcon, Plus, Trash2 } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { CreditCardForm } from "./CreditCardForm";
import type { CreditCardDTO } from "@backend/lib/cartoes/types";

/**
 * Cadastro de Cartões de Crédito (espaço Particular) — renderizado dentro de
 * um Modal a partir de FerramentasPanel. `onChange` avisa o pai pra recarregar
 * a lista de cartões usada no seletor das Assinaturas.
 */
export function CreditCardsPanel({
  onClose,
  onChange,
}: {
  onClose: () => void;
  onChange: () => void;
}) {
  const [cards, setCards] = useState<CreditCardDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<CreditCardDTO | null>(null);

  const fetchCards = useCallback(async () => {
    const res = await fetch("/api/painel/cartoes");
    if (res.ok) {
      const j = await res.json();
      setCards(j.cards ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchCards();
  }, [fetchCards]);

  const remove = async (id: string) => {
    setEditing(null);
    await fetch(`/api/painel/cartoes/${id}`, { method: "DELETE" });
    fetchCards();
    onChange();
  };

  return (
    <Modal title="Cartões de crédito" onClose={onClose}>
      <div className="mb-4 flex justify-end">
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
        >
          <Plus className="h-4 w-4" />
          Novo cartão
        </button>
      </div>

      {loading ? (
        <p className="p-4 text-center text-sm text-navy-100/40">
          Carregando...
        </p>
      ) : cards.length === 0 ? (
        <div className="p-8 text-center">
          <CreditCardIcon className="mx-auto mb-3 h-8 w-8 text-navy-100/20" />
          <p className="text-sm text-navy-100/50">Nenhum cartão cadastrado.</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {cards.map((c) => (
            <li
              key={c.id}
              onClick={() => setEditing(c)}
              className={`flex cursor-pointer items-center justify-between rounded-lg border border-white/10 bg-white/5 px-4 py-3 transition-colors hover:bg-white/10 ${
                c.active ? "" : "opacity-50"
              }`}
            >
              <div>
                <p className="text-sm font-medium text-white">
                  {c.name}
                  {c.brand && (
                    <span className="ml-2 text-[11px] text-navy-100/40">
                      {c.brand}
                    </span>
                  )}
                </p>
                <p className="text-xs text-navy-100/50">
                  {c.lastDigits ? `•••• ${c.lastDigits}` : "sem dígitos"}
                  {c.closingDay ? ` · fecha dia ${c.closingDay}` : ""}
                  {c.dueDay ? ` · vence dia ${c.dueDay}` : ""}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}

      {showForm && (
        <Modal title="Novo cartão" onClose={() => setShowForm(false)}>
          <CreditCardForm
            onCancel={() => setShowForm(false)}
            onSuccess={() => {
              setShowForm(false);
              fetchCards();
              onChange();
            }}
          />
        </Modal>
      )}
      {editing && (
        <Modal title="Editar cartão" onClose={() => setEditing(null)}>
          <div className="mb-3 flex justify-end">
            <button
              type="button"
              onClick={() => remove(editing.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
          </div>
          <CreditCardForm
            initial={editing}
            onCancel={() => setEditing(null)}
            onSuccess={() => {
              setEditing(null);
              fetchCards();
              onChange();
            }}
          />
        </Modal>
      )}
    </Modal>
  );
}
