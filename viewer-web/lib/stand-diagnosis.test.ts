import { describe, expect, it } from 'vitest';
import { clearanceMessage, mainRejection, roundedCentimetres, upperBodyWarning } from './stand-diagnosis';

describe('clearanceMessage', () => {
  it('nomme l’élément gênant, la zone et la profondeur arrondie', () => {
    expect(clearanceMessage([{ name: 'Canalisation acier', zone: 'technicien', depth: 17.2 }], true))
      .toBe('« Canalisation acier » entre dans la zone de dégagement (en rouge), jusqu’à 20 cm dans la place du technicien : impossible de sortir la pièce.');
  });

  it('cite deux éléments distincts au plus', () => {
    const text = clearanceMessage([
      { name: 'Canalisation acier', zone: 'bras', depth: 31 },
      { name: 'Massif équipement', zone: 'technicien', depth: 8 },
      { name: 'Mur', zone: 'technicien', depth: 3 },
    ], false);
    expect(text).toContain('« Canalisation acier » et « Massif équipement » entrent');
    expect(text).toContain('35 cm dans l’espace de ses bras');
    expect(text).toContain('impossible de manœuvrer');
    expect(text).not.toContain('Mur');
  });

  it('ne répète pas un même nom', () => {
    expect(clearanceMessage([{ name: 'Té', zone: 'piece', depth: 2 }, { name: 'Té', zone: 'bras', depth: 1 }], true))
      .toMatch(/^« Té » entre .* 5 cm dans le passage de la pièce/);
  });

  it('ne dit rien sans élément dans la zone', () => {
    expect(clearanceMessage([], true)).toBeNull();
  });
});

describe('upperBodyWarning', () => {
  it('nomme au plus deux éléments, sans doublon', () => {
    expect(upperBodyWarning(['Canalisation', 'Canalisation', null, 'Té', 'Coude'])).toBe('Épaule ou casque contre « Canalisation » et « Té » (en rouge) : intervention possible mais inconfortable pour le technicien.');
  });
  it('reste lisible sans nom', () => {
    expect(upperBodyWarning([null])).toContain('contre un élément');
  });
});

describe('mainRejection', () => {
  it('signale l’absence de sol quand elle domine', () => {
    expect(mainRejection([{ reason: 'sol' }, { reason: 'sol' }, { reason: 'corps', obstacle: 'Mur' }], true)).toMatch(/Aucun sol publié/);
  });

  it('nomme le massif qui occupe le sol', () => {
    expect(mainRejection([{ reason: 'occupe', obstacle: 'Massif équipement' }], true)).toContain('« Massif équipement »');
  });

  it('arrondit à 5 cm au-dessus, 5 cm au moins', () => {
    expect([roundedCentimetres(.4), roundedCentimetres(10), roundedCentimetres(10.1)]).toEqual([5, 10, 15]);
  });
});
