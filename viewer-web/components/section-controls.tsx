'use client';

import { ArrowLeftRight, ChevronDown, Eye, EyeOff, Plus, Trash2, Undo2, X } from 'lucide-react';
import { Slider } from '@/components/ui/slider';
import { maximumSections, type FaceSection } from '@/lib/mep-section';

type Props = {
  gamepad?: boolean; gamepadMode?: 'orbit' | 'maquette'; value: FaceSection[]; selected: string | null; picking: boolean; extent: number;
  onChange: (value: FaceSection[]) => void; onSelect: (id: string | null) => void; onPick: (picking: boolean) => void; onClose: () => void;
};

export function SectionControls({ gamepad = false, gamepadMode = 'orbit', value, selected, picking, extent, onChange, onSelect, onPick, onClose }: Props) {
  const confirm = gamepadMode === 'maquette' ? 'RT' : 'A';
  const active = value.find(item => item.id === selected);
  const update = (change: Partial<FaceSection>) => onChange(value.map(item => item.id === selected ? { ...item, ...change } : item));
  const remove = () => {
    const remaining = value.filter(item => item.id !== selected);
    onChange(remaining);
    onSelect(remaining.at(-1)?.id ?? null);
  };
  return <section className="section-controls" aria-label="Coupes de la maquette">
    <header>
      <strong>Coupes</strong>
      {picking
        ? <span className="section-prompt" role="status">{gamepad ? `Viser une face · ${confirm}` : 'Cliquer une face'}</span>
        : <button className="section-new" disabled={value.length >= maximumSections} onClick={() => onPick(true)}><Plus size={16}/> Nouvelle</button>}
      {picking && <button className="section-icon" aria-label="Annuler la sélection de face" title="Annuler la sélection de face" onClick={() => onPick(false)}><Undo2 size={15}/></button>}
      <button className="section-icon" aria-label="Fermer le panneau de coupe" title="Fermer le panneau de coupe" onClick={onClose}><X size={17}/></button>
    </header>
    {active && <div className="section-active">
      <div className="section-active-row">
        <strong>{active.name}</strong>
        <button className="section-icon" aria-label={active.enabled ? 'Désactiver la coupe' : 'Activer la coupe'} title={active.enabled ? 'Désactiver la coupe' : 'Activer la coupe'} onClick={() => update({ enabled: !active.enabled })}>{active.enabled ? <Eye size={16}/> : <EyeOff size={16}/>}</button>
        <button className="section-icon" aria-label="Inverser le côté" title="Inverser le côté" aria-pressed={active.inverted} onClick={() => update({ inverted: !active.inverted })}><ArrowLeftRight size={16}/></button>
        <button className="section-icon section-remove" aria-label="Supprimer la coupe" title="Supprimer la coupe" onClick={remove}><Trash2 size={16}/></button>
      </div>
      <div className="section-position">
        <span id="section-position-label">Décalage</span>
        <output>{(active.offset * .3048).toFixed(2)} m</output>
      </div>
      <Slider aria-labelledby="section-position-label" value={[active.offset * .3048]} min={-extent} max={extent} step={.01}
        onValueChange={next => update({ offset: (Array.isArray(next) ? next[0] : next) / .3048 })}/>
      <small title="Glisser la poignée dans la maquette pour déplacer le plan">{gamepad ? 'LB + LT / RT' : 'Ctrl + molette'} pour affiner</small>
    </div>}
    {(value.length > 1 || (value.length > 0 && !active)) && <details>
      <summary>Liste des coupes <span>{value.length}</span><ChevronDown size={16}/></summary>
      <div className="section-list" role="group" aria-label="Choisir une coupe">
        {value.map(item => <button key={item.id} aria-pressed={item.id === selected} onClick={() => onSelect(item.id)}>
          {item.enabled ? <Eye size={15}/> : <EyeOff size={15}/>} {item.name}
        </button>)}
        <button className="section-remove" onClick={() => { onChange([]); onSelect(null); onPick(false); }}><Trash2 size={15}/> Supprimer toutes les coupes</button>
      </div>
    </details>}
  </section>;
}
