'use strict';
// A display-only replacement in the local copy. No changes to the document,
// snapshot, terrain, other buildings or production export pipeline.
function attachWing(T,neighbors,source,pose,study,range){
  if(!range||range.count<=0||range.start%3||range.count%3)throw Error('Plage du bâtiment non identifiée.');
  const attr=neighbors.geometry.getAttribute('position');
  if(neighbors.geometry.index||range.start+range.count>attr.count)throw Error('Géométrie Site non reconnue.');
  neighbors.updateWorldMatrix(true,false);
  const local=new T.Matrix4().copy(neighbors.matrixWorld).invert();
  const {origin:[e,n,h],axis:[dx,dy]}=pose,[E,N,Z]=source;
  const anchor=new T.Vector3(e-E,h-Z,N-n);
  const right=new T.Vector3(dx,0,-dy),up=new T.Vector3(0,1,0),outward=new T.Vector3(dy,0,dx);
  const toWorld=(x,y,z)=>anchor.clone().addScaledVector(right,x/.3048).addScaledVector(up,y/.3048).addScaledVector(outward,z/.3048);
  // Cross-check the archived footprint against the live building. In case of
  // a different scene the regular viewer remains intact.
  let lo=Infinity,hi=-Infinity,minD=Infinity,maxD=-Infinity;
  for(let i=range.start;i<range.start+range.count;i++){
    const p=new T.Vector3().fromBufferAttribute(attr,i).applyMatrix4(neighbors.matrixWorld).sub(anchor);
    const x=p.dot(right)*.3048,z=p.dot(outward)*.3048;
    lo=Math.min(lo,x);hi=Math.max(hi,x);minD=Math.min(minD,z);maxD=Math.max(maxD,z);
  }
  if(Math.abs(lo)>.45||Math.abs(hi-study.W)>.45||Math.abs(maxD)>.45||Math.abs(minD+study.depth)>.55)
    throw Error('Empreinte différente. La vue de Site est conservée.');
  const group=new T.Group();
  group.name='Étude de façade · monovue';
  const world=new T.Matrix4().makeBasis(right,up,outward).multiply(new T.Matrix4().makeScale(1/.3048,1/.3048,1/.3048));
  world.setPosition(anchor);
  group.matrix.copy(local).multiply(world);
  group.matrixAutoUpdate=false;
  function skin(list){
    const geometry=new T.BufferGeometry(),pts=[],rgb=[];
    for(const t of list){
      const c=new T.Color(t.color);
      for(const v of t.points){pts.push(...v);rgb.push(c.r,c.g,c.b)}
    }
    geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(pts),3));
    geometry.setAttribute('color',new T.BufferAttribute(new Float32Array(rgb),3));
    geometry.computeVertexNormals();
    const mesh=new T.Mesh(geometry,new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}));
    mesh.castShadow=mesh.receiveShadow=true;group.add(mesh);
    return mesh;
  }
  const v8=skin(study.existing),v9=skin(study.triangles);
  let elements;
  function install(boxes){
    const next=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshLambertMaterial(),boxes.length);
    boxes.forEach(({x,y,z,w,h,d,color},i)=>{
      const m=new T.Matrix4().makeScale(w,h,d);
      m.setPosition(x+w/2,y+h/2,z+d/2);
      next.setMatrixAt(i,m);next.setColorAt(i,new T.Color(color));
    });
    next.instanceMatrix.needsUpdate=true;
    next.instanceColor.needsUpdate=true;
    next.castShadow=next.receiveShadow=true;
    if(elements){group.remove(elements);elements.dispose();elements.material.dispose();elements.geometry.dispose()}
    elements=next;group.add(next);
  }
  install(study.boxes);
  const first=range.start*3,last=first+range.count*3;
  const saved=attr.array.slice(first,last);
  // Degenerate triangles at one vertex of this same wing. Preserve all offsets.
  for(let i=first;i<last;i++)attr.array[i]=saved[i%3];
  attr.needsUpdate=true;
  neighbors.add(group);group.updateWorldMatrix(true,true);
  function show(next){v8.visible=!next;v9.visible=next;elements.visible=next}
  show(true);
  return {show,install,toWorld,right,outward,group,range,remove(){
    attr.array.set(saved,first);attr.needsUpdate=true;group.removeFromParent();
    for(const m of group.children){m.dispose?.();m.geometry.dispose();m.material.dispose()}
  }};
}
module.exports={attachWing};
