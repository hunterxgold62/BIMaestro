async function decodeCloud(token){
 const T=window.ensembleThree;
 const packet=JSON.parse(el('packet-cloud').textContent);
 const raw=atob(packet.gzip),data=new Uint8Array(raw.length);
 for(let i=0;i<raw.length;i++)data[i]=raw.charCodeAt(i);
 const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
 const cm=new Int16Array(await new Response(stream).arrayBuffer());
 if(seq!==token)return null;
 if(cm.length!==packet.count*3)throw Error('Nuage IGN incomplet');
 const pos=new Float32Array(cm.length),rgb=new Uint8Array(cm.length);
 for(let i=0;i<cm.length;i+=3){
   pos[i]=cm[i]*.01;pos[i+1]=cm[i+1]*.01;pos[i+2]=cm[i+2]*.01;
   const h=Math.min(1,Math.max(0,(pos[i+1]+6)/40));
   rgb[i]=3+36*h;rgb[i+1]=14+80*h;rgb[i+2]=17+90*h;
   if(i>=cm.length-3*packet.marks){rgb[i]=255;rgb[i+1]=44;rgb[i+2]=2}
 }
 const geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.BufferAttribute(pos,3));
 geometry.setAttribute('color',new T.BufferAttribute(rgb,3,true));
 const mesh=new T.Points(geometry,new T.PointsMaterial({vertexColors:true,size:2,sizeAttenuation:false}));
 mesh.name='cloud';
 return mesh;
}