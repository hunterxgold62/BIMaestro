// Orthographic test image from Site's real triangles. Rotate to the detected
// wall frame and crop, without drawing or fabricating a single opening.
import * as T from 'three';
import path from 'node:path';
import {render} from '../../../../Site-architecture/rendu.mjs';
const ft=.3048;
export async function renderControl(r,layer,model,entry,folder,label,street=false,district=null){
  r.group.updateMatrixWorld(true);
  if(district)entry={wall:{east:r.east,north:r.north,ux:1,uy:0,width:district.span},ground:r.center,height:0};
  const w=entry.wall, x=w.east-r.east, y=w.north-r.north;
  const origin=new T.Vector3(r.a*x+r.b*y,(entry.ground-r.alt)/ft,r.b*x-r.a*y);
  const u=new T.Vector3(r.a*w.ux+r.b*w.uy,0,r.b*w.ux-r.a*w.uy).normalize();
  const v=new T.Vector3(-u.z,0,u.x);
  const toFrame=new T.Matrix4().makeBasis(u,new T.Vector3(0,1,0),v).setPosition(origin).invert();
  if(district)toFrame.makeTranslation(0,-origin.y,0);
  toFrame.premultiply(new T.Matrix4().makeScale(ft,ft,ft));
  const parts=new Map(),color=new T.Color(),vertices=[new T.Vector3(),new T.Vector3(),new T.Vector3()];
  const radius=district?.span*1.48;
  const region=district?new T.Box3(new T.Vector3(-radius,-15,-radius),new T.Vector3(radius,100,radius)):street
    ? new T.Box3(new T.Vector3(-47,-5,-42),new T.Vector3(47,65,6))
    : new T.Box3(new T.Vector3(-w.width,-1,-30),new T.Vector3(w.width,18,8));
  const instances=region.clone().expandByScalar(2);
  const center=new T.Vector3(),world=new T.Matrix4(),instance=new T.Matrix4();
  const box=new T.Box3();
  for(const node of [layer.neighbors,r.terrain,model]){
    node.traverseVisible(mesh=>{
      if(!mesh.isMesh)return;
      const base=new T.Matrix4().multiplyMatrices(toFrame,mesh.matrixWorld);
      const {attributes:{position:p,color:c},index}=mesh.geometry;
      const count=index?index.count:p.count;
      function draw(mat,instanceId){
      for(let j=0;j<count;j+=3){
        const id=k=>index?index.getX(j+k):j+k;
        for(let k=0;k<3;k++)vertices[k].fromBufferAttribute(p,id(k)).applyMatrix4(mat);
        if(!box.setFromPoints(vertices).intersectsBox(region))continue;
        const shade=mesh.instanceColor?color.fromBufferAttribute(mesh.instanceColor,instanceId).getHexString():mesh===r.terrain?'969b8f':c?color.fromBufferAttribute(c,id(0)).getHexString():mesh.material.color.getHexString();
        if(!parts.has(shade))parts.set(shade,[]);
        const list=parts.get(shade);
        for(const pt of vertices)list.push(pt.x,pt.y,pt.z);
      }
      }
      if(!mesh.isInstancedMesh)return draw(base);
      for(let i=0;i<mesh.count;i++){
        mesh.getMatrixAt(i,instance);
        world.multiplyMatrices(base,instance);
        if(instances.containsPoint(center.setFromMatrixPosition(world)))draw(world,i);
      }
    });
  }
  const span=Math.max(w.width/1.58,entry.height*2.7);
  const shot=district??(street
    ? {target:[0,12,0],span:34,dir:[-.32,.205,1],ratio:2.06}
    : {target:[entry.cx*.18,entry.height+.23,0],span:span*1.04,dir:[-.19,.105,1],ratio:2.06,renderWidth:2550,outputWidth:1540});
  await render({parts},shot,path.join(folder,label+'.png'));
}
