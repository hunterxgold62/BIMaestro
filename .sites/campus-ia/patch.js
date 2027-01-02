// All edits are in-memory and limited to the Photos layer. Check every
// changed triangle against the exact embedded model before displaying it.
function patch(mesh,changes){
  const pos=mesh.geometry.attributes.position.array,col=mesh.geometry.attributes.color.array;
  const omit=new Set(changes.remove),need=changes.add.reduce((s,[,xyz])=>s+xyz.length,0);
  const vectors=new Float32Array(pos.length+need-omit.size*9),colors=new Float32Array(vectors.length);
  let k=0;
  for(let i=0;i<pos.length;i+=9){
    const tri=pos.subarray(i,i+9);
    if(omit.delete(tri.join(',')))continue;
    vectors.set(tri,k);colors.set(col.subarray(i,i+9),k);k+=9;
  }
  if(omit.size)throw Error('Coque différente de celle contrôlée');
  const T=window.ensembleThree;
  for(const [hex,xyz] of changes.add){
    const c=new T.Color('#'+hex);vectors.set(xyz,k);
    for(let i=0;i<xyz.length;i+=3){colors[k++]=c.r;colors[k++]=c.g;colors[k++]=c.b}
  }
  if(k!==vectors.length||!vectors.every(Number.isFinite))throw Error('Maillage incomplet');
  mesh.geometry.setAttribute('position',new T.BufferAttribute(vectors,3));
  mesh.geometry.setAttribute('color',new T.BufferAttribute(colors,3));
  mesh.geometry.computeVertexNormals();
}
let delta=null;
const prior=info.stats.photo;
const invalidate=()=>{if(visible?.name==='photo')visible.name='previous'};
function applyAI(change){
  delta=change;invalidate();mode='photo';
  info.stats.photo=prior+' + '+delta.accepted.length+' baies IA en 3D uniquement.';
  if(ready)still=false;
  layer();
}
function clearAI(){
  if(!delta)return;
  delta=null;info.stats.photo=prior;invalidate();layer();
}
function focusAI(pose){
 if(!ready){status('Affichage des nouveaux résultats réservé à la 3D WebGL.');return}
 mode='photo';still=false;layer();frame(pose);
}
