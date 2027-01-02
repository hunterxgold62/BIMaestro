import { expect, it } from 'vitest';
import { cityModels } from './site-city-models';

it('suggests local catalogues without disclosing any location or assuming nationwide coverage', () => {
  expect(cityModels([4.83, 45.76])).toHaveLength(2);
  expect(cityModels([7.75, 48.58])[0].label).toContain('OBJ');
  expect(cityModels([2.35, 48.86])[0].label).toContain('sans photos');
  expect(cityModels([0, 0])).toEqual([]);
  expect(cityModels([])).toEqual([]);
  expect(
    cityModels([4.83, 45.76]).every((v) => new URL(v.url).search === ''),
  ).toBe(true);
});
