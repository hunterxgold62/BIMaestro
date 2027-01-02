import { it, expect } from 'vitest';
import { facadeArches } from './site-facade-arches';

const wall = { width: 10, height: 6 };
function scene(scale = 40) {
  const width = wall.width * scale,
    height = wall.height * scale;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  function bay(
    cx: number,
    span: number,
    rise: number,
    shape = 'round',
    bottom = 0,
    shade = 45,
  ) {
    for (let i = 0; i < width; i++) {
      const dx = (((i + 0.5) / scale - wall.width / 2 - cx) * 2) / span;
      if (Math.abs(dx) >= 1) continue;
      const roof =
        2 +
        rise * (shape === 'round' ? Math.sqrt(1 - dx * dx) : 1 - Math.abs(dx));
      for (let j = 0; j < height; j++) {
        const z = wall.height - (j + 0.5) / scale;
        if (z < bottom || z > roof) continue;
        const k = (j * width + i) * 4;
        pixels[k] = pixels[k + 1] = pixels[k + 2] = shade;
        if (shape === 'masked') pixels[k + 3] = 0;
      }
    }
  }
  return { width, height, pixels, bay };
}

it('fits observed semicircular and flattened arches in metres and leaves exits unconfirmed', () => {
  for (const resolution of [24, 40, 60]) {
    const image = scene(resolution);
    image.bay(-2, 3, 1.5);
    image.bay(2, 2, 0.5);
    const arches = facadeArches(image, wall);
    expect(arches).toHaveLength(2);
    for (const [i, [cx, width, rise]] of [
      [-2, 3, 1.5],
      [2, 2, 0.5],
    ].entries()) {
      expect(arches[i]).toMatchObject({
        kind: 'arche',
        confidence: 'review',
        confirmedExit: false,
      });
      expect(arches[i].cx).toBeCloseTo(cx);
      expect(arches[i].width).toBeCloseTo(width);
      expect(arches[i].height).toBeCloseTo(2 + rise, 1);
      expect(arches[i].rise).toBeCloseTo(rise, 1);
      expect(arches[i].cy).toBe(arches[i].height / 2);
    }
  }
});

it('rejects straight lintels, gables, raised windows, masks and low contrast', () => {
  const image = scene();
  image.bay(-4, 1.5, 0);
  image.bay(-2, 1.5, 0.7, 'gable');
  image.bay(0, 1.5, 0.7, 'round', 0.6);
  image.bay(2, 1.5, 0.7, 'masked');
  image.bay(4, 1.5, 0.7, 'round', 0, 245);
  expect(facadeArches(image, wall)).toEqual([]);
});

it('does not extrapolate through a masked crown or outside a cropped facade', () => {
  const image = scene();
  image.bay(0, 4, 2);
  image.bay(4.5, 2, 1);
  for (let i = 0; i < image.width; i++)
    image.pixels[4 * (image.width * 115 + i) + 3] = 0;
  expect(facadeArches(image, wall)).toEqual([]);
});

it('retains the curved crown when a narrow gate post crosses it',()=>{
  const image=scene();
  image.bay(0,4,1.4);
  for(let i=190;i<210;i++)for(let j=145;j<184;j++){
    const k=4*(image.width*j+i);
    image.pixels[k]=image.pixels[k+1]=image.pixels[k+2]=185;
  }
  const [f]=facadeArches(image,wall);
  expect(f.width).toBeCloseTo(4);
  expect(f.rise).toBeCloseTo(1.4,1);
  expect(f.archBand).toBeUndefined();
  expect(f.confirmedExit).toBe(false);
});

it('requires a separate curved edge with both jambs to model a surround',()=>{
  for(const scale of [30,40,60]){
    const image=scene(scale);
    image.bay(0,3.4,1.7,'round',0,scale===40?165:235);
    image.bay(0,3,1.5);
    const [f]=facadeArches(image,wall);
    expect(f.archBand).toBeCloseTo(.2,1);
    const broken=scene(scale);
    broken.bay(0,3.4,1.7,'round',1.8,235);
    broken.bay(0,3,1.5);
    expect(facadeArches(broken,wall)[0].archBand).toBeUndefined();
  }
});
