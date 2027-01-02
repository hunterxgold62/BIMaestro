let treeLayer=null,treePreference=true;
function setTrees(on){
  treePreference=on;el('trees').setAttribute('aria-pressed',String(on));
  if(!treeLayer)return;
  treeLayer.visible=on&&mode!=='cloud';renderer.shadowMap.needsUpdate=true;light.shadow.needsUpdate=true;render();
}
async function loadTrees(){
 try{
   treeLayer=await decode('essai',seq);scene.add(treeLayer);setTrees(treePreference);
 }catch{el('trees').disabled=true}
}
el('trees').onclick=()=>setTrees(!treePreference);
el('ign').onclick=()=>el('aerial').showModal();
el('close-ortho').onclick=()=>el('aerial').close();