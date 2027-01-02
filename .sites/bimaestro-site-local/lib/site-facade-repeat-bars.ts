type Size = {width:number;height:number};
type Bay = Size & {cx:number;cy:number};
type Image = Size & {pixels:Uint8ClampedArray};
type Peak = {bay:Bay; fraction:number; strength:number};

// Work on the rectification before discarding the pixels. A line weaker
// than the single-window threshold may still recur on several independent
// bays. The result is a family estimate, never an additional observation.
export function repeatedBars(image:Image, wall:Size, openings:Bay[]) {
  const {pixels,width,height}=image;
  const sx=width/wall.width, sy=height/wall.height;
  if(openings.length<4||openings.length>150||!Number.isInteger(width)||!Number.isInteger(height)||
    width*height>4_000_000||pixels.length!==width*height*4||
    !(sx>=16&&sy>=16&&sx<=320&&sy<=320))return;
  const bays:Bay[]=[];
  for(const b of openings){
    if(!Number.isFinite(b.cx+b.cy+b.width+b.height)||b.width*sx<22||b.height*sy<22||
      Math.abs(b.cx)+b.width/2>wall.width/2||b.cy<b.height/2||b.cy+b.height/2>wall.height)continue;
    if(!bays.some(o=>Math.abs(o.cx-b.cx)<(b.width+o.width)/2&&
      Math.abs(o.cy-b.cy)<(b.height+o.height)/2))bays.push(b);
  }
  if(bays.length<4)return;

  function peaks(bay:Bay,vertical:boolean){
    const x0=Math.round(width/2+(bay.cx-bay.width/2)*sx);
    const y0=Math.round(height-(bay.cy+bay.height/2)*sy);
    const w=Math.round(bay.width*sx),h=Math.round(bay.height*sy);
    const length=vertical?w:h,span=vertical?h:w,scale=vertical?sx:sy;
    const grey=(i:number,j:number)=>{
      const x=x0+(vertical?i:j),y=y0+(vertical?j:i);
      if(x<0||y<0||x>=width||y>=height)return NaN;
      const k=(y*width+x)*4;
      return pixels[k+3]>=200?(pixels[k]+2*pixels[k+1]+pixels[k+2])*.25:NaN;
    };
    const hits:Peak[]=[];
    const across=Math.ceil(length/240),along=Math.ceil(span/96);
    const offsets=[.055,.09,.13].map(d=>Math.max(2,Math.ceil(d*scale)));
    for(let i=Math.round(length*.19);i<=length*.81;i+=across){
      let strength=0;
      for(const d of offsets){
        if(d>length*.16)continue;
        // A step edge cannot pass the two-sided ridge test.
        const contrast=(j:number)=>{
          const v=grey(i,j),a=grey(i-d,j),b=grey(i+d,j);
          if(!Number.isFinite(v+a+b))return NaN;
          return Math.max(0,v-Math.max(a,b))-Math.max(0,Math.min(a,b)-v);
        };
        let bright=0,dark=0,plus=0,minus=0,missing=0,count=0;
        for(let j=Math.round(span*.13);j<=span*.87;j+=along){
          const c=contrast(j);
          count++;
          if(!Number.isFinite(c))missing++;
          if(c>=9){bright++;plus+=Math.min(c,40)}
          if(c<=-9){dark++;minus+=Math.min(-c,40)}
        }
        const support=Math.max(bright,dark)/count;
        if(missing>.36*count||support<.24)continue;
        const sign=bright>dark?1:-1;
        const score=(bright>dark?plus:minus)*(1+support)/count;
        if(score<5||score<=strength)continue;
        // A wire crossing the wall continues outside both jambs, unlike
        // a real transom. Apply the same check vertically for drainpipes.
        let before=0,after=0;
        for(const t of [.04,.08,.12]){
          const gap=Math.max(2,Math.round((vertical?sy:sx)*t));
          if(sign*contrast(-gap)>=9)before++;
          if(sign*contrast(span-1+gap)>=9)after++;
        }
        if(before<2||after<2)strength=score;
      }
      if(strength)hits.push({bay,fraction:vertical?(i+.5)/length:1-(i+.5)/length,strength});
    }
    const selected:Peak[]=[];
    for(const peak of hits.sort((a,b)=>b.strength-a.strength)){
      if(selected.every(s=>Math.abs(s.fraction-peak.fraction)>Math.max(.06,.095*scale/length)))
        selected.push(peak);
      if(selected.length>5)return []; // dense shutter slats
    }
    return selected;
  }

  function consensus(vertical:boolean){
    const groups=bays.map(b=>peaks(b,vertical));
    const tolerance=vertical ? .085 : .08;
    const spansFacade=(votes:Peak[])=>votes.some(({bay:a})=>votes.some(({bay:b})=>
      Math.abs(a.cy-b.cy)>=(a.height+b.height)/2&&
      Math.abs(a.cx-b.cx)>=(a.width+b.width)/2));
    const candidates=groups.flat().map(({fraction})=>{
      // At most one vote per window, regardless of bar width or contrast.
      const votes=groups.flatMap(g=>g.filter(p=>Math.abs(p.fraction-fraction)<=tolerance).slice(0,1));
      const ordered=votes.map(v=>v.fraction).sort((a,b)=>a-b);
      const middle=(ordered[Math.floor(ordered.length/2)]+ordered[Math.floor((ordered.length-1)/2)])/2;
      const score=votes.reduce((sum,p)=>sum+1+Math.min(p.strength,40)/80-
        .4*Math.abs(p.fraction-fraction)/tolerance,0);
      return {middle,votes,score};
    });
    const lines:number[]=[];
    for(const {votes,middle} of candidates.sort((a,b)=>b.score-a.score)){
      if(votes.length<Math.max(3,Math.ceil(bays.length*.31)))continue;
      // Require support on different levels AND in different columns.
      if(!spansFacade(votes))continue;
      if(lines.every(u=>Math.abs(u-middle)>2*tolerance))lines.push(middle);
    }
    lines.sort((a,b)=>a-b);
    // A broad peak can pull a middle bar toward a partial blind on one
    // storey. Prefer the regular pitch only when its midpoint also has
    // independent, local pixel support. Never introduce an extra bar.
    return lines.map((u,i)=>{
      if(i===0||i===lines.length-1)return u;
      const pitch=(lines[i+1]-lines[i-1])/2;
      const middle=lines[i-1]+pitch;
      if(Math.abs(middle-u)>Math.min(.11,.41*pitch))return u;
      const aligned=groups.flatMap(g=>g.filter(p=>Math.abs(p.fraction-middle)<.06).slice(0,1));
      if(aligned.length>=Math.max(3,Math.ceil(bays.length*.15))&&spansFacade(aligned))return middle;
      return u;
    });
  }
  const vertical=consensus(true),horizontal=consensus(false);
  if(vertical.length||horizontal.length)return {vertical,horizontal};
}
