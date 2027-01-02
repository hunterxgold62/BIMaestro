'use strict';
// Draw actual class-6 returns in wall coordinates. The grid denotes sampling,
// not a building survey or inferred recesses.
module.exports=function elevations(rear){
 const fmt=x=>x.toFixed(1).replace('.',',');
 const svg=['<svg xmlns="http://www.w3.org/2000/svg" width="1150" height="646" viewBox="0 0 1150 646" font-family="Segoe UI,Arial,sans-serif" fill="#163d36" font-size="16" role="img" aria-label="Retours LiDAR sur les deux façades arrière des ateliers"><rect width="1150" height="646" fill="#fafbf8"/>'];
 const text=(x,y,s,extra='')=>svg.push('<text x="'+x+'" y="'+y+'" '+extra+'>'+s+'</text>');
 text(42,40,'Ateliers · relevé des deux façades arrière','font-weight="600" font-size="24"');
 text(42,68,'IGN LiDAR HD · retours bâtiment à moins de 45 cm du plan du mur · hauteurs relatives au pied du modèle');
 rear.forEach((r,index)=>{
   const n=Math.ceil(r.width/14);
   const p=15,x0=66,bottom=292+247*index,dx=r.width*p;
   const hit=([x,z])=>x>=.5&&x<=r.width-.5&&z>=1&&z<r.height-1;
   text(x0,bottom-192,(index?'B':'A')+'   /   '+fmt(r.width)+' m   ·   '+n+' sections    —    '+r.samples+' retours dans la bande   ·   '+r.cells+' / '+r.total+' cases touchées ('+fmt(r.coverage*100)+' %)','font-size="17" font-weight="600"');
   svg.push('<rect x="'+x0+'" y="'+(bottom-180)+'" width="'+dx+'" height="180" fill="#eaf0ed"/>',
   '<rect x="'+(x0+p*.5)+'" y="'+(bottom-p*(r.height-1))+'" width="'+((r.width-1)*p)+'" height="'+((r.height-2)*p)+'" fill="#bce3d6"/>');
   for(let z=0;z<=12;z+=3){
     const y=bottom-p*z;
     text(53,y+5,z+' m','text-anchor="end" font-size="13"');
     svg.push('<path d="M'+x0+' '+y+'h'+dx+'" stroke="#b6c8c0"/>');
   }
   for(let j=0;j<=n;j++){
     const x=x0+dx*j/n;
     svg.push('<path d="M'+x+' '+bottom+'v-180" stroke="#90a59c" stroke-dasharray="3,4"/>');
     text(x,bottom+20,fmt(r.width*j/n)+' m','font-size="13" text-anchor="middle"');
   }
   for(const [x,z] of r.all)if(z<=12)svg.push('<circle cx="'+(x0+p*x).toFixed(2)+'" cy="'+(bottom-p*z).toFixed(2)+'" r="1.85" fill="'+(hit([x,z])?'#05684d':'#637389')+'"/>');
   svg.push('<g id="overlay-'+index+'" transform="translate('+x0+' '+bottom+') scale(15 -15)" fill="none" stroke="#c24c18" stroke-width=".11"></g>');
 });
 text(42,599,'Bande verte · de 1 m au-dessus du pied à 1 m sous la rive basse, hors 50 cm aux extrémités. Grille de 50 cm.');
 text(42,624,'Les points gris peuvent inclure les toitures. Une zone sans point ne suffit pas pour situer une baie ou un passage.');
 return svg.join('\n')+'\n</svg>';
};