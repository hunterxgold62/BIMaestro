import {describe,it,expect} from 'vitest';
import {axes,head,section,elevation,mouldings,bands,doorway} from './site-facade-elevation';
import {joinery} from './site-facade-joinery';
import {solidFaces} from './site-facade-solids';

describe('lecture métrique d’une élévation',()=>{
  it('distingue un seuil d’un appui, d’un poteau et d’une ombre sans limite',()=>{
    const detect=(test:(x:number,y:number)=>boolean)=>doorway((x,y)=>test(x,y)?15:156,0,2,1.4,0,12);
    expect(detect((x,y)=>Math.abs(x-.16)<.52&&y<4)?.offset).toBeCloseTo(.16,1);
    expect(detect((x,y)=>Math.abs(x)<.52&&y>2&&y<4)).toBeUndefined();
    expect(detect(x=>Math.abs(x)<.46)).toBeUndefined();
    expect(detect(x=>x<.1)).toBeUndefined();
  });
  const centers=[1.6,4.7,7.8,10.9];
  const row=(rise:number)=>(x:number,y:number)=>{
    const dx=Math.min(...centers.map(u=>Math.abs(u-x)));
    if(dx>.65||y<1)return 170;
    return y<4-rise*(1-Math.sqrt(1-(dx/.65)**2))?30:170;
  };
  it('retrouve la trame sans lui fournir le nombre de baies',()=>{
    const L=row(.5),found=axes(L,0,12.5,.4,4.6);
    expect(found).toHaveLength(4);
    found.forEach(({x},i)=>expect(Math.abs(x-centers[i])).toBeLessThan(.25));
    expect(Math.abs(section(L,centers,1,4).width-1.30)).toBeLessThan(.23);
    expect(bands(L,centers,0,5)).toHaveLength(1);
  });
  it('ne remplace pas un linteau par un arc et refuse les données manquantes',()=>{
    expect(head(row(0),centers,1.3,4).rise).toBe(0);
    expect(head(row(.5),centers,1.3,4).rise).toBeGreaterThan(.2);
    expect(axes(()=>NaN,0,12.5,0,5)).toHaveLength(0);
    expect(mouldings(()=>80,1,1,1,1)).toHaveLength(0);
  });
  it('conserve le sens vertical avec une vue oblique',()=>{
    const image={width:10,height:10,channels:3,data:Uint8Array.from({length:300},(_,i)=>Math.floor(i/3))};
    const L=elevation(image,{left:0,right:4,base:0,top:2,corners:[[2,1],[7,1],[9,9],[0,9]]});
    expect(L(0,0)).toBe(90);
    expect(L(4,2)).toBe(17);
    expect(L(-20,2)).toBeNaN();
  });
  it('ne produit que des contours extrudables pour les baies cintrées',()=>{
    for(const role of ['portal','window','french','transom'] as const){
      const parts=joinery({role,cx:0,cy:5,width:role==='french'?4.1:1.45,height:3.2,
        rise:role==='portal'||role==='window'?.45:0,depth:.2},4);
      expect(parts.length).toBeGreaterThan(5);
      for(const s of parts){
        expect(s.loop.length).toBeLessThanOrEqual(32);
        expect(s.feature).toBe(4);
        expect(solidFaces(s).flat(2).every(Number.isFinite)).toBe(true);
      }
    }
  });
});
