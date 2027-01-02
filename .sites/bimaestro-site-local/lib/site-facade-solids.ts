import * as T from 'three';
import type { Proof } from './site-architecture';
import { isOpening, isPassage } from './site-architecture';
import { archCurve,archSegments } from './site-facade-passage';
import { joinery } from './site-facade-joinery';
import { relief } from './site-facade-relief';
import {balconyProfile,documentedOpening,openingProfile} from './site-facade-profiles';

export const finish = {
  stone: 'd8cdbb', trim: 'efe5d2', sill: 'e8ddc8', balcony: 'cfbfaa',
  rail: '455154', frame: 'e0dbcc', glass: '657d88', door: '46625d',
  metal:'8c928e', sign:'bbb9ab',
};
type Material=keyof typeof finish;
type Point=[number,number,number];
export type Solid={kind:Material;feature:number;loop:Point[];delta:Point};

// All profiles are in an orthonormal facade frame (right, up, outward), metres.
// Anchor dimensions come from the evidence. Sections are deliberately marked
// estimated and the same extrusion is used for preview, JSON and IFC.
export function facadeSolids(proof:Proof) {
  const solids:Solid[]=[];
  const limit=proof.reliefMode==='estimated'?4000:1000;
  proof.elements.forEach((f,feature)=>{
    const {cx,cy,width:w,height:h}=f;
    const l=cx-w/2,r=cx+w/2,b=cy-h/2,t=cy+h/2;
    const d=f.depth??f.projection??0;
    const extrude=(kind:Material,loop:Point[],delta:Point)=>{
      if(solids.length>=limit)throw Error('Plus de '+limit.toLocaleString('fr-FR')+' solides sur une façade. Réduis la sélection.');
      solids.push({kind,loop,delta,feature});
    };
    function box(kind:Material,x:number,y:number,width:number,height:number,z:number,depth:number){
      if(Math.min(width,height,depth)<.003)return;
      extrude(kind,[[x,y,z],[x+width,y,z],[x+width,y+height,z],[x,y+height,z]],[0,0,depth]);
    }
    function horizontal(kind:Material,profile:number[][]){
      // Profile points are (fraction of height, fraction of projection).
      extrude(kind,profile.map(([v,q])=>[l,b+v*h,q*d]),[w,0,0]);
    }
    if(proof.reliefMode==='estimated'&&f.finish==='ironwork'){
      const q=relief(feature);
      q.balcony(cx,t,w,d,1.04,Math.min(64,Math.max(8,Math.round(w/.14))));
      solids.push(...q.solids);
      return;
    }
    if(proof.reliefMode==='estimated'&&f.finish==='ashlar'){
      const q=relief(feature),wall=f.hostWall??proof.wall;
      const bays=proof.elements.filter(e=>isOpening(e.kind)&&
        Math.hypot((e.hostWall??proof.wall).east-wall.east,(e.hostWall??proof.wall).north-wall.north)<.01)
        .map(e=>({...e,rise:e.rise??0}));
      q.plinth(w,b,t,bays,.42);
      solids.push(...q.solids);
      return;
    }
    if(isOpening(f.kind)&&documentedOpening(proof,f)){
      const parts=openingProfile(f,feature);
      if(parts){
        solids.push(...parts);
        return;
      }
    }
    if(proof.reliefMode==='estimated'&&isOpening(f.kind)&&f.finish){
      const role=f.finish==='portal'?'portal':f.finish==='french'?'french':'window';
      const pieces=joinery({cx,cy,width:w,height:h,rise:f.rise??0,depth:d,role,leafHeight:h*.59},feature);
      if(pieces.length){
        solids.push(...pieces);
        return;
      }
    }
    if(isPassage(f.kind)||f.kind==='archivolte'){
      const a=f.archBand;
      if(f.kind==='passage'||!a)return;
      // The joints between voussoirs follow the exact polygon of the reveal.
      const n=archSegments(proof.elements.filter(e=>e.kind==='arche').length);
      const rise=f.rise??w/2;
      const inner=archCurve(cx,w,t,rise,n),outer=archCurve(cx,w+2*a,t+a,rise+a,n);
      const q=f.kind==='archivolte'?d:Math.min(.14,a*.45);
      for(const x of [l-a,r])box('stone',x,b,a,t-rise-b,0,q);
      for(let j=0;j<n;j++){
        extrude('trim',[inner[j],inner[j+1],outer[j+1],outer[j]].map(([x,y])=>[x,y,0]),[0,0,q]);
      }
      return;
    }
    if(isOpening(f.kind)){
      const procedural=proof.reliefMode==='estimated'&&f.status==='estimated'&&!f.imageContour;
      if(procedural){
        // A light surround for ordinary façades. The richer articulated
        // section is reserved for elevations that carry architectural cues.
        const q=relief(feature);
        q.course(l-.11,w+.22,b-.12,.12,.15);
        for(const x of [l-.085,r])box('stone',x,b,.085,h,0,.048);
        box('trim',l-.085,t,w+.17,.115,0,.078);
        solids.push(...q.solids);
      }
      const trim=Math.min(.066,w*.10,h*.10);
      const door=f.kind==='porte';
      const innerW=w-2*trim,innerH=h-2*trim;
      // The deep cap and the 72 mm shoulder are already cut into the envelope.
      // Keep frames clear of the shoulder, and the infill in front of the cap.
      for(const x of [l,r-trim])box('frame',x,b,trim,h,-.071,.058);
      for(const y of [b,t-trim])box('frame',l+trim,y,innerW,trim,-.071,.058);
      const paneZ=-d+.006;
      box(door?'door':'glass',l+trim,b+trim,innerW,innerH,paneZ,.012);
      // Subdivisions are optional observations. No symmetric grid completion.
      const bars=f.divisions??(procedural?
        {vertical:[.5],horizontal:[.68]}:undefined);
      const half=Math.min(.022,trim*.35);
      const postZ=paneZ+.012;
      const postDepth=-.027-postZ;
      const xs=(bars?.vertical??[]).map(u=>l+w*u).filter(x=>x>l+trim+half&&x<r-trim-half);
      for(const x of xs)box('frame',x-half,b+trim,2*half,innerH,postZ,postDepth);
      for(const v of bars?.horizontal??[]){
        const y=b+h*v;
        if(y<=b+trim+half||y>=t-trim-half)continue;
        let x=l+trim;
        for(const right of [...xs,r-trim+half]){
          box('frame',x,y-half,right-half-x,2*half,postZ,postDepth);
          x=right+half;
        }
      }
      return;
    }
    switch(f.kind){
      case 'fronton': {
        const crest=f.crest;
        if(!crest || crest.length<5 || crest.length>16 ||
            crest.some(v=>!(v>0 && v<=1)))break;
        const band=Math.min(.23,Math.min(...crest)*h*.5);
        const edge:Point[]=crest.map((v,i)=>[l+w*i/(crest.length-1),b+h*v,0]);
        const lower:Point[]=edge.map(([u,z])=>[u,z-band,0]);
        extrude('stone',[[l,b,0],[r,b,0],...lower.slice().reverse()],[0,0,d*.8]);
        extrude('trim',[...lower,...edge.reverse()],[0,0,d]);
        if(proof.reliefMode==='estimated'&&f.finish==='pediment'){
          // Project two smaller fillets along the sampled LiDAR outline.
          for(const [offset,q] of [[.06,.095],[.21,.055]]){
            const strip=(drop:number):Point[]=>edge.map(([u,z])=>[u,z-drop,d*.78]);
            extrude('trim',[...strip(offset),...strip(offset+.052).reverse()],[0,0,d*.22+q]);
          }
        }
        break;
      }
      case 'corniche':
        horizontal('trim',[[0,0],[0,.28],[.1,.28],[.1,.39],[.22,.39],[.26,.44],[.33,.53],[.39,.65],[.42,.77],[.54,.77],[.54,.91],[.67,.91],[.67,.8],[.75,.8],[.75,1],[.93,1],[1,.85],[1,0]]);
        break;
      case 'moulure':
        horizontal('trim',[[0,0],[0,.56],[.18,.56],[.18,.78],[.28,.78],[.37,.94],[.5,1],[.63,.94],[.72,.78],[.82,.78],[.82,.56],[1,.56],[1,0]]);
        break;
      case 'appui':
        horizontal('sill',[[0,0],[0,.60],[.22,.60],[.22,.84],[.45,.84],[.45,1],[.8,1],[1,0]]);
        break;
      case 'encadrement': {
        const a=Math.min(.13,w*.12,h*.12);
        // Trace the OUTSIDE of a casing. Only the two jambs and lintel
        // project. A sill needs its own observation.
        for(const x of [l,r-a])box('stone',x,b,a,h-a,0,d*.8);
        box('trim',l,t-a,w,a,0,d);
        break;
      }
      case 'garde-corps': {
        const q=Math.min(.05,w/6,h/6,d);
        box('rail',l,t-q,w,q,d-q,q);
        box('rail',l,b,w,q,d-q,q);
        for(const x of [l,r-q]){
          box('rail',x,b+q,q,h-2*q,d-q,q);
          // Return the two rails to the wall at each end.
          for(const y of [b,t-q])box('rail',x,y,q,q,0,d-q);
        }
        const n=f.balusters??0;
        // Preserve observed positions and gaps. Uniform spacing is only for
        // the historical manual tool where the user entered a count.
        const xs=f.divisions?.vertical.map(u=>l+w*u)??
          Array.from({length:n},(_,i)=>l+q+(w-2*q)*(i+1)/(n+1));
        let last=l+q;
        for(const x of xs){
          if(x-.008<last||x+.008>r-q)continue;
          box('rail',x-.008,b+q,.016,h-2*q,d-q*.7,.016);
          last=x+.008;
        }
        // Join the observed slopes to the two rails. The two directions
        // occupy adjacent planes so the solids meet without crossing.
        for(const [a,bottom] of f.braces??[]){
          const x=l+w*(a+(bottom-a)*q/h),y=l+w*(bottom+(a-bottom)*q/h);
          const half=.008*Math.hypot(1,(x-y)/(h-2*q));
          if(Math.min(x,y)-half<l+q||Math.max(x,y)+half>r-q)continue;
          const depth=Math.min(.016,q*.5);
          const z=d-q*.5-(a<bottom?depth:0);
          extrude('rail',[[x-half,t-q,z],[x+half,t-q,z],[y+half,b+q,z],[y-half,b+q,z]],[0,0,depth]);
        }
        break;
      }
      case 'colonne': {
        const loop:Point[]=Array.from({length:20},(_,i)=>{
          const a=Math.PI*i/10;
          return [cx+w*Math.cos(a)/2,b,d*(1+Math.sin(a))/2];
        });
        extrude('stone',loop,[0,h,0]);
        break;
      }
      case 'balcon': {
        const slab=balconyProfile(f,feature);
        if(slab)solids.push(slab);
        else horizontal('balcony',[[0,0],[0,.94],[.3,.94],[.3,1],[1,1],[1,0]]);
        break;
      }
      case 'enseigne':box('sign',l,b,w,h,0,d);break;
      case 'auvent': horizontal('metal',[[.5,0],[0,1],[.5,1],[1,0]]);break;
      case 'volet':{
        if(!f.rolling){box('door',l,b,w,h,0,d);break}
        // The traced bounds represent the lowered portion of the blind.
        // The pitch, guide widths and lap are estimated section dimensions.
        const n=Math.max(1,Math.min(60,Math.round(h/.065)));
        const pitch=h/n,side=Math.min(.028,w*.1),lip=Math.min(.007,d*.25);
        for(const x of [l,r-side])box('metal',x,b,side,h,0,d);
        for(let i=0;i<n;i++){
          const v=b+pitch*i;
          extrude('metal',[[l+side,v,0],[l+side,v,d-lip],
            [l+side,v+pitch*.24,d],[l+side,v+pitch*.92,d],
            [l+side,v+pitch,d-lip],[l+side,v+pitch,0]],[w-2*side,0,0]);
        }
        break;
      }
      case 'pilier':
      case 'soubassement':box('stone',l,b,w,h,0,d);break;
    }
  });
  if(solids.length>limit)throw Error('Budget de solides dépassé sur cette façade.');
  return solids;
}

export function revitSolids(proof:Proof,east:number,north:number,base:number,rev:(x:number,y:number,z:number)=>number[]){
  return facadeSolids(proof).map(({loop,delta,kind,feature}):Solid=>{
    const w=proof.elements[feature].hostWall??proof.wall;
    function point([u,v,d]:Point):Point{
    const x=w.east-east+w.ux*u+w.uy*d;
    const y=w.north-north+w.uy*u-w.ux*d;
    return rev(x,y,base+v/.3048) as Point;
    }
    const a=point(loop[0]),b=point(loop[0].map((x,i)=>x+delta[i]) as Point);
    return {kind,feature,loop:loop.map(point),delta:b.map((n,i)=>+(n-a[i]).toFixed(5)) as Point};
  });
}

// Triangulate in the cross-section, never the XY footprint. Cornices have
// concave vertical sections. Emit paired edges even at the re-entrant steps.
export function solidFaces({loop,delta}:Solid){
  const n=loop.length;
  const normal=new T.Vector3(...delta).normalize();
  const x=new T.Vector3(...loop[1]).sub(new T.Vector3(...loop[0])).normalize();
  const y=normal.clone().cross(x);
  const pts=loop.map(p=>{
    const v=new T.Vector3(...p).sub(new T.Vector3(...loop[0]));
    return new T.Vector2(v.dot(x),v.dot(y));
  });
  const a=T.ShapeUtils.isClockWise(pts)?[...loop].reverse():loop;
  if(a!==loop)pts.reverse();
  const b=a.map(p=>p.map((q,i)=>q+delta[i]) as Point);
  const faces:Point[][]=[];
  for(const [i,j,k] of T.ShapeUtils.triangulateShape(pts,[])){
    faces.push([a[k],a[j],a[i]],[b[i],b[j],b[k]]);
  }
  for(let i=0;i<n;i++){
    const j=(i+1)%n;
    faces.push([a[i],a[j],b[j]],[a[i],b[j],b[i]]);
  }
  return faces;
}

export function reliefMesh(proof:Proof,east:number,north:number,transform:T.Matrix4){
  const positions:number[]=[],colors:number[]=[];
  for(const part of facadeSolids(proof)){
    const w=proof.elements[part.feature].hostWall??proof.wall;
    const c=new T.Color('#'+finish[part.kind]);
    for(const face of solidFaces(part))for(const [u,v,d] of face){
      positions.push(w.east-east+w.ux*u+w.uy*d,w.north-north+w.uy*u-w.ux*d,2+v);
      colors.push(c.r,c.g,c.b);
    }
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  geo.applyMatrix4(transform);
  geo.computeVertexNormals();
  const mesh=new T.Mesh(geo,new T.MeshLambertMaterial({vertexColors:true,flatShading:true}));
  mesh.name='Reliefs 3D · Site';
  mesh.castShadow=mesh.receiveShadow=true;
  mesh.userData.architecture=proof;
  return mesh;
}
