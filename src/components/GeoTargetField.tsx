import React, { useEffect, useRef, useState } from 'react';
import type { Tache } from '../types/models';
import {
  captureTaskGeoPoint,
  confirmTaskGeoPoint,
  getTaskGeoTarget,
  hasStoredTaskGeoTarget,
  requiresExplicitGeoTarget,
  sameGeoDestination,
  normalizeDestination,
  type GeoCapture,
  type GeoTargetDecision,
} from '../services/taskGeoTarget';

interface Props {
  destination: Pick<Tache, 'lieu_personnalise' | 'lieu_wilaya'>;
  existingId?: string;
  decision: GeoTargetDecision;
  onChange: (decision: GeoTargetDecision) => void;
  disabled?: boolean;
}

/** Aucun géocodage implicite. Le propriétaire relève le point lorsqu'il est sur place. */
export const GeoTargetField: React.FC<Props> = ({ destination, existingId, decision, onChange, disabled }) => {
  const [capture, setCapture] = useState<GeoCapture | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const placeKey = JSON.stringify([
    normalizeDestination(destination.lieu_personnalise),
    normalizeDestination(destination.lieu_wilaya),
    existingId,
  ]);
  const captureGeneration = useRef(0);
  useEffect(() => {
    captureGeneration.current += 1;
    setCapture(null);
    setError('');
    setBusy(false);
    return () => { captureGeneration.current += 1; };
  }, [placeKey]);
  if (!destination.lieu_personnalise.trim()) return null;

  const existing = existingId ? getTaskGeoTarget({ id: existingId, ...destination }) : null;
  const invalidStored = decision.mode === 'keep' && !!existingId && !existing && hasStoredTaskGeoTarget({ id: existingId });
  const selected = decision.mode === 'set'
    ? (sameGeoDestination(decision.target, destination) ? decision.target : null)
    : decision.mode === 'remove' ? null : existing;
  const displayedCapture = capture && sameGeoDestination(capture, destination) ? capture : null;

  const collect = async () => {
    const generation = ++captureGeneration.current;
    setBusy(true);
    setCapture(null);
    setError('');
    try {
      const fix = await captureTaskGeoPoint(destination);
      if (generation === captureGeneration.current) setCapture(fix);
    } catch (err) {
      if (generation === captureGeneration.current) {
        setError(err instanceof Error ? err.message : 'GPS indisponible. Recommencez sur place.');
      }
    } finally {
      if (generation === captureGeneration.current) setBusy(false);
    }
  };

  const confirm = () => {
    if (!displayedCapture) return;
    try {
      onChange({ mode: 'set', target: confirmTaskGeoPoint(displayedCapture, destination) });
      setCapture(null);
      setError('');
    } catch (err) {
      setCapture(null);
      setError(err instanceof Error ? err.message : 'Point invalide.');
    }
  };

  return (
    <fieldset className="space-y-2 rounded-xl border border-stone-300 bg-white p-3 text-xs">
      <legend className="font-bold text-[#0F2537]">Rappel GPS au lieu précis (facultatif)</legend>
      <p>Les coordonnées restent sur cet appareil. Relevez le point seulement si vous êtes au lieu nommé.</p>
      {selected ? (
        <p className="font-semibold text-green-800">
          Point GPS confirmé : {selected.latitude.toFixed(6)}, {selected.longitude.toFixed(6)}
          {' · précision '}{Math.round(selected.accuracyMeters)} m
        </p>
      ) : (
        <p className="text-[#636E72]">
          {(requiresExplicitGeoTarget(destination) || invalidStored)
            ? 'Sans point validé, le rappel horaire est conservé, mais pas le rappel GPS de ce lieu.'
            : 'Sans point validé, le rappel GPS utilise le point de la commune du dictionnaire.'}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || disabled}
          onClick={() => void collect()}
          className="rounded-lg border px-3 py-2 font-semibold disabled:opacity-50"
        >
          {busy ? 'Relevé GPS…' : 'Je suis sur place, relever le point GPS'}
        </button>
        {(selected || invalidStored) && (
          <button
            type="button"
            disabled={busy || disabled}
            onClick={() => { setCapture(null); onChange({ mode: 'remove' }); }}
            className="rounded-lg border px-3 py-2 disabled:opacity-50"
          >
            Retirer le point précis
          </button>
        )}
      </div>
      {invalidStored && <p role="alert" className="text-red-800">Point enregistré illisible ou associé à une autre destination : relevez-le à nouveau ou retirez-le.</p>}
      {displayedCapture && (
        <div className="space-y-1">
          <p>{displayedCapture.latitude.toFixed(6)}, {displayedCapture.longitude.toFixed(6)} · précision {Math.round(displayedCapture.accuracyMeters)} m</p>
          <button type="button" disabled={disabled} onClick={confirm} className="rounded-lg bg-[#0F2537] px-3 py-2 font-bold text-white">
            Je confirme que ce point est le lieu « {displayedCapture.name} »
          </button>
        </div>
      )}
      {error && <p role="alert" className="text-red-800">{error}</p>}
    </fieldset>
  );
};
