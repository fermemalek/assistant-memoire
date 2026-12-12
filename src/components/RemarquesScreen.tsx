import React, { useMemo, useState } from 'react';
import { ArrowLeft, Check, NotebookPen, Pencil, Plus, Mic, Search, Trash2, X } from 'lucide-react';
import type { Remarque } from '../types/models';
import { MOIS_FR } from '../utils/dates';
import { triggerHaptic } from '../utils/haptics';

interface RemarquesScreenProps {
  remarques: Remarque[];
  onAdd: (texte: string) => Promise<void>;
  onUpdate: (id: string, texte: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onDeleteAll: () => Promise<void>;
  onBack: () => void;
  onDictate: () => void;
}

function formatNoteDate(iso: string): string {
  try {
    const d = new Date(iso);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${d.getDate()} ${MOIS_FR[d.getMonth()]} ${d.getFullYear()} · ${hh}:${mm}`;
  } catch {
    return '';
  }
}

export const RemarquesScreen: React.FC<RemarquesScreenProps> = ({
  remarques,
  onAdd,
  onUpdate,
  onDelete,
  onDeleteAll,
  onBack,
  onDictate,
}) => {
  const [newText, setNewText] = useState('');
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return remarques;
    return remarques.filter((r) => r.texte.toLowerCase().includes(q));
  }, [remarques, query]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newText.trim() || isSaving) return;
    setIsSaving(true);
    try {
      await triggerHaptic('medium');
      await onAdd(newText.trim());
      setNewText('');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editingId || !editText.trim() || isSaving) return;
    setIsSaving(true);
    try {
      await triggerHaptic('medium');
      await onUpdate(editingId, editText.trim());
      setEditingId(null);
      setEditText('');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-[#F7F7F5] select-none">
      <header className="flex items-center justify-between bg-[#0F2537] px-4 py-4 text-white shadow-sm">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={async () => {
              await triggerHaptic('light');
              onBack();
            }}
            aria-label="Retour à l'accueil"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 active:scale-95"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Remarques</h1>
            <p className="text-xs text-white/75">
              {remarques.length} remarque{remarques.length > 1 ? 's' : ''} · hors agenda
            </p>
          </div>
        </div>
      </header>

      <main className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        <button type="button" onClick={onDictate} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#0F2537] px-4 py-4 text-base font-bold text-white"><Mic className="h-5 w-5" /> Dicter une remarque</button>
        {/* Ajout rapide */}
        <form onSubmit={handleAdd} className="space-y-2.5 rounded-2xl bg-white p-4 shadow-card">
          <textarea
            rows={3}
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
            placeholder="Écrire une nouvelle remarque…"
            className="w-full rounded-xl border border-stone-300 bg-[#F7F7F5] px-3 py-2.5 text-sm text-[#2D3436] focus:border-[#0F2537] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newText.trim() || isSaving}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#2E7D32] py-2.5 text-sm font-bold text-white shadow-sm active:scale-[0.99] disabled:opacity-50"
          >
            <Plus className="h-4 w-4 stroke-[3]" />
            Ajouter la remarque
          </button>
        </form>

        {/* Recherche */}
        {remarques.length > 3 && (
          <label className="flex items-center gap-2 rounded-2xl border border-stone-200 bg-white px-3.5 py-2.5 shadow-sm">
            <Search className="h-4 w-4 text-[#636E72]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher dans les remarques…"
              className="w-full bg-transparent text-sm text-[#2D3436] focus:outline-none"
            />
          </label>
        )}

        {/* Liste */}
        {filtered.length === 0 ? (
          <div className="rounded-2xl bg-white px-5 py-8 text-center text-sm text-[#636E72] shadow-card">
            <NotebookPen className="mx-auto mb-2 h-6 w-6 text-[#0F2537]/50" />
            {remarques.length === 0
              ? 'Aucune remarque pour le moment. Vos remarques apparaîtront ici.'
              : 'Aucune remarque ne correspond à votre recherche.'}
          </div>
        ) : (
          <div className="space-y-2.5">
            {filtered.map((r) => {
              const isEditing = editingId === r.id;
              return (
                <article
                  key={r.id}
                  className="space-y-2.5 rounded-2xl border border-stone-200/60 bg-white p-4 shadow-card"
                >
                  {isEditing ? (
                    <>
                      <textarea
                        rows={4}
                        autoFocus
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        className="w-full rounded-xl border border-stone-300 bg-[#F7F7F5] px-3 py-2.5 text-sm text-[#2D3436] focus:border-[#0F2537] focus:outline-none"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="inline-flex items-center gap-1 rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-semibold text-[#2D3436]"
                        >
                          <X className="h-3.5 w-3.5" />
                          Annuler
                        </button>
                        <button
                          type="button"
                          onClick={handleSaveEdit}
                          disabled={!editText.trim() || isSaving}
                          className="inline-flex items-center gap-1 rounded-xl bg-[#0F2537] px-3.5 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5 stroke-[3]" />
                          Enregistrer
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="whitespace-pre-wrap text-[15px] font-medium leading-snug text-[#2D3436]">
                        {r.texte}
                      </p>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-[#636E72]">
                          {formatNoteDate(r.modifie_le || r.cree_le)}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(r.id);
                              setEditText(r.texte);
                              setConfirmDeleteId(null);
                            }}
                            className="inline-flex items-center gap-1 rounded-xl bg-[#F7F7F5] px-2.5 py-1.5 text-xs font-bold text-[#0F2537]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Modifier
                          </button>
                          {confirmDeleteId === r.id ? (
                            <>
                              <button
                                type="button"
                                onClick={async () => {
                                  await triggerHaptic('heavy');
                                  await onDelete(r.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="rounded-xl bg-red-600 px-2.5 py-1.5 text-xs font-bold text-white"
                              >
                                Confirmer
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded-xl border border-stone-300 px-2 py-1.5 text-xs font-semibold"
                              >
                                Non
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(r.id)}
                              aria-label="Supprimer la remarque"
                              className="inline-flex items-center gap-1 rounded-xl bg-red-50 px-2.5 py-1.5 text-xs font-bold text-red-700"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Supprimer
                            </button>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {/* Tout effacer (avec confirmation) */}
        {remarques.length > 1 && (
          <div className="flex justify-center pb-2">
            {!confirmDeleteAll ? (
              <button
                type="button"
                onClick={() => setConfirmDeleteAll(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-4 py-2 text-xs font-bold text-red-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Tout effacer ({remarques.length})
              </button>
            ) : (
              <div className="flex items-center gap-2 rounded-full border border-red-200 bg-red-50 px-3 py-1.5">
                <span className="text-xs font-semibold text-red-800">Effacer toutes les notes ?</span>
                <button
                  type="button"
                  onClick={async () => {
                    await triggerHaptic('heavy');
                    await onDeleteAll();
                    setConfirmDeleteAll(false);
                  }}
                  className="rounded-full bg-red-600 px-3 py-1 text-xs font-bold text-white"
                >
                  Oui
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteAll(false)}
                  className="rounded-full border border-stone-300 bg-white px-3 py-1 text-xs font-semibold"
                >
                  Non
                </button>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
};
