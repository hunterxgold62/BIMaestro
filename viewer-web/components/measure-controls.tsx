import { ChevronDown, Plus, Trash2, Undo2, X } from 'lucide-react';
import { measureReadings, type TemporaryMeasure } from '@/lib/mep-measure';

export function MeasureControls({ gamepad = false, gamepadMode = 'orbit', measures, picking, hasStart, onStart, onCancel, onRemove, onClear, onClose }: { gamepad?: boolean; gamepadMode?: 'orbit' | 'maquette'; measures: TemporaryMeasure[]; picking: boolean; hasStart: boolean; onStart: () => void; onCancel: () => void; onRemove: (id: string) => void; onClear: () => void; onClose: () => void }) {
  const confirm = gamepadMode === 'maquette' ? 'RT' : 'A';
  const point = hasStart ? 'Point B' : 'Point A';
  return <aside className="measure-controls" aria-label="Mesures temporaires">
    <header>
      <strong>Mesures</strong>
      {picking
        ? <span className="measure-prompt" role="status">{point} · {gamepad ? confirm : 'Cliquer'}</span>
        : <button className="measure-new" disabled={measures.length >= 20} onClick={onStart}><Plus size={16}/> Nouvelle</button>}
      {picking && <button className="measure-icon" aria-label="Annuler la mesure" title="Annuler la mesure" onClick={onCancel}><Undo2 size={15}/></button>}
      <button className="measure-icon" aria-label="Fermer les mesures" title="Fermer les mesures" onClick={onClose}><X size={17}/></button>
    </header>
    {measures.length > 0 && <details>
      <summary>Historique <span>{measures.length}</span><ChevronDown size={16}/></summary>
      <div className="measure-history">
        {measures.map((measure, index) => <div className="measure-result" key={measure.id}>
          <div className="measure-result-head"><strong>Mesure {index + 1}</strong><button className="measure-icon" onClick={() => onRemove(measure.id)} aria-label={`Retirer la mesure ${index + 1}`} title="Retirer la mesure"><Trash2 size={15}/></button></div>
          <dl>{measureReadings(measure).map(({ label, metres }) => <div key={label}><dt>{label}</dt><dd>{metres.toFixed(3)} m</dd></div>)}</dl>
        </div>)}
        <button className="measure-clear" onClick={onClear}><Trash2 size={15}/> Tout effacer</button>
      </div>
    </details>}
  </aside>;
}
