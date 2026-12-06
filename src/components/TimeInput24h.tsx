import React from 'react';
import { X } from 'lucide-react';

interface TimeInput24hProps {
  value: string;
  onChange: (next: string) => void;
  ariaLabel?: string;
}

const HOURS_24 = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES_60 = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

function splitHHMM(raw: string): { hh: string; mm: string } {
  const match = raw.trim().match(/^(\d{1,2})\s*[h:]\s*(\d{1,2})$/i);
  if (!match) return { hh: '', mm: '' };
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return { hh: '', mm: '' };
  }
  return {
    hh: String(h).padStart(2, '0'),
    mm: String(m).padStart(2, '0'),
  };
}

/**
 * Sélecteur d'heure strictement 24h (00:00 à 23:59), immunisé contre l'affichage AM/PM
 * des WebViews Android en locale anglaise. Retourne '' quand aucune heure n'est choisie.
 */
export const TimeInput24h: React.FC<TimeInput24hProps> = ({
  value,
  onChange,
  ariaLabel = 'Heure (format 24h)',
}) => {
  const { hh, mm } = splitHHMM(value);

  const handleHourChange = (nextH: string) => {
    if (!nextH) {
      onChange('');
      return;
    }
    onChange(`${nextH}:${mm || '00'}`);
  };

  const handleMinuteChange = (nextM: string) => {
    if (!nextM) {
      onChange('');
      return;
    }
    onChange(`${hh || '08'}:${nextM}`);
  };

  return (
    <div className="flex items-center gap-1" role="group" aria-label={ariaLabel}>
      <select
        aria-label="Heures (00-23)"
        value={hh}
        onChange={(e) => handleHourChange(e.target.value)}
        className="w-full rounded-xl border border-stone-300 bg-white px-2 py-2 font-mono text-xs font-bold text-[#0F2537] focus:border-[#0F2537] focus:outline-none"
      >
        <option value="">-- h</option>
        {HOURS_24.map((h) => (
          <option key={h} value={h}>
            {h}h
          </option>
        ))}
      </select>
      <span className="font-mono text-xs font-bold text-slate-400">:</span>
      <select
        aria-label="Minutes (00-59)"
        value={mm}
        disabled={!hh}
        onChange={(e) => handleMinuteChange(e.target.value)}
        className="w-full rounded-xl border border-stone-300 bg-white px-2 py-2 font-mono text-xs font-bold text-[#0F2537] focus:border-[#0F2537] focus:outline-none disabled:bg-stone-100 disabled:text-slate-400"
      >
        <option value="">--</option>
        {MINUTES_60.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      {hh && (
        <button
          type="button"
          onClick={() => onChange('')}
          title="Effacer l'heure"
          aria-label="Effacer l'heure"
          className="shrink-0 rounded-lg bg-stone-100 p-1.5 text-slate-500 hover:text-rose-600"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
};
