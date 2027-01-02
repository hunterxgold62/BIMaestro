import type {Solid} from './site-facade-solids';
type Bay={cx:number;cy:number;width:number;height:number;rise:number};
type Material=Solid['kind'];
type Point=Solid['delta'];

// Projecting mouldings have a continuous section with a fillet, a bevel
// and a drip. These profile dimensions are estimates, never survey points.
export function relief(feature:number){
  const solids:Solid[]=[];
  function part(kind:Material,loop:Point[],delta:Point){
    solids.push({kind,feature,loop,delta});
  }
  function box(kind:Material,x:number,y:number,w:number,h:number,z:number,d:number){
    if(Math.min(w,h,d)>.006)part(kind,[[x,y,z],[x+w,y,z],[x+w,y+h,z],[x,y+h,z]],[0,0,d]);
  }
  function course(x:number,width:number,y:number,h:number,d:number,from=0){
    const p=[[0,0],[0,.32],[.14,.32],[.14,.49],[.23,.49],[.39,.65],[.46,.65],
      [.46,.73],[.56,.73],[.64,1],[.85,1],[.85,.88],[.94,.88],[1,.64],[1,0]];
    part('trim',p.map(([v,q])=>[x,y+v*h,from+q*d]),[width,0,0]);
  }
  function plinth(width:number,lo:number,hi:number,bays:Bay[],pitch:number){
    const count=Math.max(1,Math.round((hi-lo)/pitch));
    for(let i=0;i<count;i++){
      const step=(hi-lo)/count,y=lo+i*step;
      let a=-width/2;
      for(const b of [...bays].sort((a,b)=>a.cx-b.cx)){
        if(y>b.cy+b.height/2+.24||y+step<b.cy-b.height/2-.14)continue;
        const q=b.width/2+.14;
        box('stone',a,y,b.cx-q-a,step-.033,0,.068);
        a=b.cx+q;
      }
      box('stone',a,y,width/2-a,step-.033,0,.068);
    }
  }
  function balcony(cx:number,y:number,w:number,d:number,h:number,posts:number){
    const x=cx-w/2;
    course(x,w,y-.32,.32,d);
    for(const s of [-1,1]){
      const u=cx+s*w*.41;
      part('balcony',[[u-.15,y-.25,0],[u-.15,y-.25,.76*d],[u-.15,y-.48,.76*d],
        [u-.15,y-.56,.61*d],[u-.15,y-.62,.45*d],[u-.15,y-.84,.3*d],
        [u-.15,y-1.08,.24*d],[u-.15,y-1.08,0]],[.30,0,0]);
      for(let i=0;i<6;i++)box('rail',cx+s*(w/2-.105)-.021,y,.042,h,i*d*.17,.045);
      for(const v of [.08,.85,1])box('rail',cx+s*(w/2-.105)-.025,y+h*v,.05,.05,0,d-.07);
    }
    const gap=(w-.21)/posts;
    for(let i=0;i<=posts;i++){
      const u=x+.105+i*gap,wide=i%4===0;
      box('rail',u-.018,y,.036,h,d-.12,.04);
      if(wide){
        for(const v of [.15,.74])box('rail',u-.047,y+h*v,.094,.078,d-.144,.086);
      }else if(gap>.115){
        for(const sign of [-1,1]){
          const a=u+.014*sign,b=u+gap*.40*sign;
          part('rail',[[a,y+h*.23,d-.112],[b,y+h*.50,d-.112],[a,y+h*.77,d-.112],
            [a+sign*.018,y+h*.77,d-.112],[b+sign*.018,y+h*.50,d-.112],[a+sign*.018,y+h*.23,d-.112]],[0,0,.024]);
        }
      }
    }
    for(const v of [.08,.19,.82,1])box('rail',x+.066,y+v*h,w-.132,v===1?.068:.035,d-.135,.08);
  }
  function pediment(cx:number,y:number,width:number,height:number,depth:number,rings:number[]){
    // The arch is fitted to the measured outer span. Each return follows
    // a concentric band identified on the registered close-up.
    const curve=(q:number,a:number,b:number,n:number)=>Array.from({length:n+1},(_,i)=>{
      const t=Math.PI*(a+(b-a)*i/n);
      return [cx+q*width*.5*Math.cos(t),y+height*q*Math.sin(t)];
    });
    for(const [i,q] of rings.entries())for(let j=0;j<4;j++){
      const inner=curve(q-.034,j/4,(j+1)/4,10),outer=curve(q,j/4,(j+1)/4,10);
      part(i%2?'stone':'trim',[...outer,...inner.reverse()].map(([u,v])=>[u,v,depth-.03]),[0,0,.07+.11*q]);
    }
    for(const s of [-1,1]){
      const u=cx+s*width*.43;
      course(u-.40,.80,y-.40,.42,.49);
      box('stone',u-.26,y-1.94,.52,1.55,0,.24);
      part('balcony',[[u-.21,y-.39,0],[u-.21,y-.39,.39],[u-.21,y-.61,.39],
        [u-.21,y-.77,.51],[u-.21,y-.94,.49],[u-.21,y-1.33,.32],[u-.21,y-1.87,.30],
        [u-.21,y-2.04,.18],[u-.21,y-2.04,0]],[.42,0,0]);
      course(u-.34,.68,y-2.07,.19,.38);
    }
  }
  return {solids,box,course,plinth,balcony,pediment};
}
