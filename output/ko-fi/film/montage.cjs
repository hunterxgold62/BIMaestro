const fs=require('fs'),cp=require('child_process'),path=require('path'),sharp=require('sharp');
process.chdir(__dirname);
const src=require('./sources.json').map(p=>path.resolve('../../..',p));
const ff=(...args)=>cp.execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y',...args],{shell:false,windowsHide:true});
const navy='#031e30',iv='#f8f2e6',gold='#ffbb65',sea='#96c6cf';
const rect=(x,y,w,h,c)=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" fill="'+c+'"/>';
const txt=(x,y,str,size,c=iv,b=700)=>'<text x="'+x+'" y="'+y+'" fill="'+c+'" font-family="Segoe UI" font-size="'+size+'" font-weight="'+b+'" letter-spacing="'+(-size*.025)+'">'+str+'</text>';
const svg=(p,s)=>sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080">'+s+'</svg>')).png().toFile('assets/'+p+'.png');
const specs=[
 [4,'BIMaestro','La boîte à outils gratuite pour Revit'],
 [4,'Trouvez la','bonne famille.','Navigateur de familles'],
 [6,'Vos favoris,','sous la main.','Menu radial'],
 [4,'Repérez vos vues','en un regard.','Arborescence personnalisée'],
 [6,'Suivez le trajet','de l’eau en 3D.','Visionneuse web'],
 [4,'Un café,','ça sert à quoi ?'],
 [4,'Un coup de main','pour la suite ?']
];
const slide=(start=.1,dist=100)=>"if(lt(t,"+start+"),"+dist+","+dist+"*pow(max(0,1-(t-"+start+")/0.55),3))";
async function scene(i){
const [dur,l1,l2,label]=specs[i],light=[2,5,6].includes(i),fg=light?navy:iv,accent=light?'#096573':gold;
let bg=rect(0,0,1920,1080,light?iv:navy),a='',b='',c='',media=[];
let brand=txt(160,150,'BIMaestro',44,fg)+rect(162,177,71,6,accent);
if(i===0){
let building=fs.readFileSync(src[9],'utf8').split('<g transform=')[1].split('</g>')[0];
bg+='<g transform="translate(-315 92) scale(2.07)"><g transform='+building+'</g></g>'+rect(0,0,875,1080,navy);
a=rect(165,355,112,10,gold)+txt(155,555,l1,158);
b=txt(164,657,l2,51,iv,400);
}else if(i<5){
bg+=brand;
let x=160,sz=i===3?78:90;
a=txt(x,490,l1,sz,fg);b=txt(x,594,l2,sz,accent);
c=txt(x+4,700,label,39,fg,400);
if(i===1)media=[[0,0,'crop=704:444:236:62,scale=1142:720',884,180]];
if(i===2)media=[[1,1.8,'crop=602:602:296:60,scale=936:936',874,72]];
if(i===3)media=[[2,0,'crop=392:900:0:0,scale=364:836',890,176],[2,14,'crop=392:900:0:0,scale=364:836',1200,122],[2,22,'crop=392:900:0:0,scale=364:836',1510,68]];
if(i===4)media=[[3,34,'crop=1176:840:330:84,scale=1232:880',860,100]];
}else if(i===5){
bg+=brand;
a=txt(160,460,'Votre soutien',105,navy)+txt(160,582,'me donne du temps',89,navy);
b=txt(165,716,'pour tester, corriger et développer',50,accent,600)+txt(165,782,'les outils que vous me suggérez.',50,accent,600);
c='<g transform="translate(1435 510) rotate(-12)"><ellipse cx="22" cy="33" rx="301" ry="296" fill="#e2dbcc"/><circle r="290" fill="#fffdf7" stroke="#cfc8ba" stroke-width="3"/><rect x="160" y="-49" width="151" height="98" rx="47" fill="#fffdf7" stroke="#cfc8ba" stroke-width="6"/><circle r="201" fill="#fffdf7" stroke="#d6cebd" stroke-width="6"/><circle r="178" fill="#b67236"/><circle r="162" fill="#562f1d"/><path d="M0 94 C-172 -17 -56 -120 0 -49 C56 -120 172 -17 0 94" fill="#ffdda5"/></g>';
}else{
bg=rect(0,0,1920,1080,navy);
a=txt(160,374,'BIMaestro vous fait',83)+txt(160,475,'gagner du temps ?',83);
b=txt(160,637,'Offrez-moi un café !',92,gold)+txt(165,747,'Merci pour votre soutien.  — Paul',43,iv,400);
c=txt(165,932,'ko-fi.com/bimaestro',47,sea)+ '<circle cx="1470" cy="509" r="301" fill="'+iv+'"/><image x="1259" y="284" width="422" height="422" href="data:image/png;base64,'+fs.readFileSync(src[5]).toString('base64')+'" xmlns:xlink="http://www.w3.org/1999/xlink"/>';
c=c.replace(' href=', ' xlink:href=');
}
let inputs=[],filters=[],n=0;
for(let [k,s] of [bg,a,b,c].entries()){if(!s)continue;let p=i+'-'+k;await svg(p,s);inputs.push('-i','assets/'+p+'.png');if(k===0)filters.push('[0:v]loop=loop=-1:size=1:start=0,setpts=N/(30*TB),fps=30,format=yuv420p[v0]');else{
let d=k===1?0:k===2?.32:.56;
filters.push('['+n+':v]format=rgba,loop=loop=-1:size=1:start=0,setpts=N/(30*TB),fps=30,fade=t=in:st='+d+':d=.28:alpha=1[f'+n+']');
filters.push('[v'+(n-1)+'][f'+n+']overlay=x=0:y=\''+slide(d,54)+'\'[v'+n+']')}
n++}
for(let [j,[id,ss,vf,x,y]] of media.entries()){
inputs.push('-ss',String(ss),'-t',String(dur),'-i',src[id]);filters.push('['+n+':v]fps=30,'+vf+',setsar=1[m'+n+']');
filters.push('[v'+(n-1)+'][m'+n+']overlay=x=\''+x+'+'+slide(j*.14,1100)+'\':y='+y+'[v'+n+']');n++}
ff(...inputs,'-filter_complex',filters.join(';').replaceAll('d=.28','d=0.28'),'-map','[v'+(n-1)+']','-frames:v',String(dur*30),'-r','30','-an','-c:v','libx264','-preset','veryfast','-crf','16','-pix_fmt','yuv420p','assets/s'+i+'.mp4')
}

function finish(){
const events=[[6,3880],[7,5140],[7,6630],[6,7860],[8,8320],[7,10850],[7,12180],[6,13890],[8,14400],[6,17890],[6,23870],[8,24600],[6,27870],[8,28600]];
let args=['-t','32','-i',src[4]],fx=['[0:a]volume=1.25,afade=t=in:d=0.25,afade=t=out:st=30.25:d=1.75[a0]'],inputs='[a0]';
events.forEach(([n,t],i)=>{args.push('-i',src[n]);let k=i+1;fx.push('['+k+':a]volume='+(n===6?0.23:0.34)+',adelay='+t+':all=1[a'+k+']');inputs+='[a'+k+']'});
fx.push(inputs+'amix=inputs='+(events.length+1)+':duration=first:normalize=0,loudnorm=I=-16:LRA=9:TP=-1.8[a]');
ff(...args,'-filter_complex',fx.join(';'),'-map','[a]','-ac','2','-ar','48000','assets/mix.wav');
let start=0,html='<!doctype html><html lang="fr"><head><meta charset="UTF-8"><title>BIMaestro • Ko-fi</title><style>*{margin:0}body{background:#031e30}main,video{position:absolute;inset:0;width:1920px;height:1080px;overflow:hidden}</style></head><body><main id="root" data-composition-id="root" data-no-timeline data-start="0" data-width="1920" data-height="1080" data-duration="32">\n';
specs.forEach(([d],i)=>{html+='<video id="plan-'+i+'" class="clip" data-start="'+start+'" data-duration="'+d+'" data-track-index="0" src="assets/s'+i+'.mp4" muted playsinline></video>\n';start+=d});
fs.writeFileSync('index.html',html+'<audio id="musique" class="clip" data-start="0" data-duration="32" data-track-index="1" src="assets/mix.wav"></audio></main></body></html>');
fs.writeFileSync('plans.txt',specs.map((_,i)=>"file 'assets/s"+i+".mp4'").join('\n'));
ff('-f','concat','-safe','0','-i','plans.txt','-i','assets/mix.wav','-c:v','copy','-c:a','aac','-b:a','192k','-movflags','+faststart','../BIMaestro-Ko-fi.mp4');
}
(async()=>{for(const i of process.argv.slice(2))await scene(+i);finish()})()
