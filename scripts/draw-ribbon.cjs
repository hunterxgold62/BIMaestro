// Artwork in a 32-unit grid, shared by Revit, the radial menu and Home.
// Run from repository root with Node and sharp.
const sharp = require('sharp');
const ink='#0b4044', mint='#7ce6bc', white='#f4fffc';
const p=(d,f=mint)=>'<path d="'+d+'" fill="'+f+'"/>', l=d=>p(d,'none'),
 c=(x,y,r,f=mint)=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+f+'"/>',
 b=(x,y,w,h,f=mint)=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="2" fill="'+f+'"/>',
 doc=p('M6 2H19L26 9V30H6Z',white)+p('M19 2V9H26Z'),
 grid=b(3,5,26,22,white)+b(3,5,26,6)+l('M12 12V27M3 19H29'),
 plus=c(23,23,7)+l('M23 20V26M20 23H26'),
 star=p('M22 2Q23 10 30 11Q23 12 22 20Q21 12 14 11Q21 10 22 2Z',white),
 pointer=p('M13 11L29 20L23 22L27 28L22 30L18 23L13 28Z',white),
 clock=c(16,16,13)+l('M16 8V16L22 19'),
 cube=p('M3 9L16 2L29 9V23L16 30L3 23Z')+p('M3 9L16 16L29 9L16 2Z',white)+l('M16 16V30'),
 glass=c(20,19,7,white)+l('M25 25L30 30'),
 chair=b(7,3,18,14)+b(4,16,24,7,white)+l('M7 23V29M25 23V29'),
 flange=c(14,15,12)+c(14,15,6,white)+[0,1,2,3].map(i=>c(14+9*Math.sin(i*Math.PI/2),15+9*Math.cos(i*Math.PI/2),.6,ink)).join(''),
 ring=c(16,16,13,white)+c(16,16,5)+l('M16 3V10M16 22V29M3 16H10M22 16H29M7 7L11 11M21 21L25 25M7 25L11 21M21 11L25 7'),
 gear=p('M13 2H19L20 6L23 7L27 6L30 12L27 15V18L30 21L26 27L22 25L19 26L18 30H12L11 26L8 24L5 26L2 20L5 17V14L2 11L6 5L10 7L12 6Z')+c(16,16,5,white),
 tick=l('M17 23L21 27L29 17'),
 trash=b(7,9,18,20)+l('M4 8H28M12 7V3H20V7M13 14V23M19 14V23'),
 ruler=p('M3 7H29V20H3Z')+l('M9 7V13M16 7V11M23 7V13'),
 eye=p('M2 16Q16 -3 30 16Q16 35 2 16Z',white)+c(16,16,6)+c(16,16,1.5,ink),
 letter=(t,x=16,y=23,size=18)=>'<text stroke="none" fill="'+ink+'" x="'+x+'" y="'+y+'" text-anchor="middle" font-family="Arial" font-weight="bold" font-size="'+size+'">'+t+'</text>',
 nodes=l('M8 16L23 6M8 16L23 26')+b(2,11,10,10)+b(19,2,9,9)+b(19,21,9,9),
 book=p('M2 5Q10 3 16 8Q22 3 30 5V27Q23 25 16 29Q9 25 2 27Z')+l('M16 8V28M6 11L11 12M6 17L11 18M21 12L26 11M21 18L26 17'),
 arrow=l('M4 24H27M21 18L27 24L21 30');
const art={
 home:p('M2 14L16 2L30 14H27V29H5V14Z')+p('M12 29V18H20V29Z',white),
 training:book, guide:book+star, select:b(3,3,18,18)+pointer, similar:b(3,3,10,10)+b(17,3,10,10)+b(3,17,10,10)+pointer,
 sheet:doc+b(10,12,12,10)+l('M16 25H22'),schedule:grid+arrow,template:b(3,3,17,20)+b(10,9,18,20,white)+tick,
 preview:b(3,5,26,22,white)+p('M4 24L12 14L17 19L22 12L28 24Z')+c(10,11,2),
 dwg:doc+b(2,14,28,12)+letter('DWG',16,24,10),
 paint:p('M4 15L15 4L28 17L17 28Z')+l('M4 15H26M14 15L6 4')+c(27,26,3),
 orient:cube+arrow,step:cube+letter('S',10,22,10),storage:b(3,4,26,10)+b(3,18,26,10)+l('M8 9H12M8 23H12'),
 site:b(3,12,11,17)+b(14,3,15,26,white)+l('M8 17V19M8 24V25M19 8H23M19 14H23M19 20H23'),
 walk:c(18,5,3)+l('M6 16L10 11L16 11L22 17H28M16 11L13 19L21 23V30M13 19L10 26L4 29'),
 opening:b(8,3,16,26,white)+b(2,11,28,10)+c(24,16,5,white),
 flange:flange+plus,choose:flange+pointer,remove:flange+c(23,23,7,white)+l('M20 23H26'),
 dynamo:nodes+gear,excel:grid+b(2,12,17,17)+l('M7 16L14 25M14 16L7 25'),
 valve:l('M16 17V6M9 5H23')+p('M3 11L29 27V11L3 27Z')+c(16,19,4,white),
 networks:p('M3 4H12V15Q12 20 17 20H29V29H17Q3 29 3 15Z')+l('M2 10H13M22 18V30')+p('M24 2Q14 15 24 15Q34 15 24 2Z'),
 override:eye+star,rename:doc+letter('A',14,23,15)+p('M14 26L25 15L30 20L19 30L14 30Z'),
 phases:b(3,4,10,10)+b(11,12,10,10,white)+b(19,20,10,10),clean:trash,ai:cube+star,library:book+plus,spell:doc+letter('A',13,19,14)+tick,
 render:b(3,7,25,21)+p('M4 26L12 15L24 26Z',white)+star,length:ruler+arrow,
 history:clock+p('M2 3V13H12Z',white),info:c(16,16,13)+letter('i',16,24,22),
 weight:p('M9 10H23L29 28H3Z')+c(16,7,4,white)+letter('Mo',16,24,12),time:clock,track:doc+glass,
 clash:p('M2 11H30V21H2Z',white)+p('M11 2H21V30H11Z')+l('M4 4L28 28M28 4L4 28'),
 browser:chair,radial:ring+star,family:cube+gear.replace('<path','<path transform="translate(14 14) scale(.56)"').replace('<circle','<circle transform="translate(14 14) scale(.56)"'),
 convert:b(3,3,12,12)+c(24,24,6,white)+l('M20 7H25V13M6 20V25H13'),purge:trash+star,translate:b(2,3,18,18)+letter('A',11,17,14)+b(14,14,16,16,white)+letter('B',22,27,13),views:eye+letter('A',24,29,14),
 unitsout:ruler+arrow,unitsin:ruler+l('M28 24H5M11 18L5 24L11 30'),
 palette:p('M16 3C-3 3 -2 29 14 29C24 29 11 19 24 19C34 19 31 3 16 3Z')+c(9,15,1,white)+c(15,9,1,white)+c(23,11,1,white),
 reset:l('M5 11A12 12 0 1 1 4 21')+p('M3 3V13H13Z'),start:b(3,5,26,22)+l('M3 12H29M13 12V27'),properties:b(4,3,24,26,white)+l('M9 10H22M9 21H22')+c(12,10,3)+c(19,21,3),
 winter:p('M16 2L5 15H10L3 25H29L22 15H27Z')+l('M16 25V30'),tabs:b(3,4,12,8)+b(17,4,12,8,white)+b(3,12,26,16,white),
 news:doc+l('M11 13H21M11 19H21M11 25H18'),snake:p('M5 29V22H21V18H5V4H27V11H12V12H28V29Z')+c(23,7,1),
 bird:p('M3 14Q14 -4 24 12L30 16L24 19Q20 30 8 25L3 28L6 20Z')+c(19,13,1)+l('M4 14L14 20'),
 settings:gear,contact:b(2,6,28,20)+l('M3 8L16 18L29 8'),wheel:ring,heart:p('M16 29L5 18C-4 9 8 -3 16 8C24 -3 36 9 27 18Z')
};
art.valve_off=art.valve.replaceAll(mint,"#c0d0ce");
for(let i=1;i<=5;i++)art['dyn'+i]=nodes+c(19,17,9,white)+letter(i,19,22,14);

// A different silhouette for each primary tool. The teal house and cloud anchor the brand.
const steel='#a6bfd3', navy='#173750', blue='#438bda', red='#f25747', gold='#ffc552', violet='#9471eb';
const edge=(body,color=navy,weight=1.65)=>'<g stroke="'+color+'" stroke-width="'+weight+'">'+body+'</g>';
const solid=(d,color)=>edge(p(d,color),'none',0);
const valve=(on)=>edge(
  b(2,14,28,10,steel)+b(4,11,4,16,white)+b(24,11,4,16,white)+
  c(16,19,8,on?'#24b39f':steel)+c(16,19,4,white)+l('M16 15V23')+b(14,6,4,5,steel)+
  p('M11 5L13 3H28Q31 3 30 7H17L15 9H11Z',on?'#fb713d':'#94a3b8'));
const pipe=(color)=>p('M3 9L24 21L29 14L8 2Z',color)+p('M4 7L25 19',white)+c(26,18,4,white);
Object.assign(art,{
 home:edge(p('M5 13L16 4L27 13V29H5Z','#08a487')+p('M2 13L16 1L30 13L28 16L16 6L4 16Z','#88eed0')+
 p('M13 29V17H20V29Z',white)+p('M7 15H10V19H7Z',white),'#064e4b',1.8),

 valve:valve(true),valve_off:valve(false),
 flange:edge(p('M12 9L22 7Q28 7 30 15Q31 23 23 24L13 25Z','#87a6bf')+
 '<ellipse cx="13" cy="16" rx="11" ry="14" fill="#e1eaf2"/>'+
 '<ellipse cx="13" cy="16" rx="5.6" ry="7.5" fill="#405875"/>'+
 c(13,5.5,1.1,gold)+c(13,26.5,1.1,gold)+c(5,16,1.1,gold)+c(21,16,1.1,gold)),
 select:edge('<g stroke-dasharray="3 3">'+b(2,2,21,21,'#c7e4ff')+'</g>'+p('M12 10L30 20L22 21L27 28L22 31L17 23L13 29Z',blue)),
 clash:edge(pipe('#69b5ff')+p('M2 22L24 7L30 13L8 29Z',red)+c(5.5,25,4,white)+
 p('M16 6L19 12L25 11L21 16L25 22L18 20L15 27L13 20L7 20L11 15L7 9L14 12Z',gold),'#702e2b',1.45),
 history:edge(c(18,16,12,'#fff2dc')+l('M18 9V16L23 19'))+
 edge(l('M3 13A14 14 0 0 1 21 3M4 4L3 13L11 12'),'#d37406',3.3),
 browser:edge(p('M7 16Q4 2 11 2H21Q28 2 25 16L22 22H10Z','#f3ab49')+
 b(5,17,22,8,'#dc792a')+b(2,13,6,11,gold)+b(24,13,6,11,gold)+l('M7 25L6 30M25 25L26 30M11 13H21'),'#673b20',1.8),
 family:edge(b(3,3,17,23,'#deeffc')+l('M7 9H16M7 14H12M7 19H11')+
 p('M29 8Q22 6 19 10Q16 13 17 18L8 26Q7 30 12 30L21 21Q30 22 30 13L25 17L21 13Z',steel)),
 ai:edge(p('M2 12L13 6L25 12V24L13 30L2 24Z',violet)+p('M2 12L13 18L25 12L13 6Z','#e7e0ff')+
 p('M13 18V30L25 24V12Z','#714bce')+p('M23 1L25 7L31 9L25 11L23 17L21 11L15 9L21 7Z',gold),'#422778',1.5),
 rename:edge(b(3,3,21,26,white)+l('M7 9H9M13 9H20M7 15H9M13 15H18M7 21H9')+
 p('M13 24L26 10L31 15L18 28L12 30Z',gold)+l('M23 14L27 18M13 24L18 28')),
 excel:edge(b(9,3,21,26,'#179456')+l('M20 5V27M10 12H29M10 20H29'),'#0b5b39',1.4)+
 edge(b(1,8,18,18,'#086638'),'#084b35',1.4)+edge(l('M6 12L14 22M14 12L6 22'),'#fff',2.4),
 settings:edge(gear.replace(mint,'#93a9c2')+c(16,16,5.4,'#eaf3ff')),
 palette:edge(p('M16 2C-3 2 -2 29 14 29C24 29 10 19 24 19C34 19 31 2 16 2Z','#ffe4aa')+
 c(8,15,2.4,blue)+c(14,8,2.4,red)+c(22,10,2.4,'#1db782')+c(10,23,2.4,violet),'#704626',1.2)
});
for(let i=1;i<=5;i++)art['dyn'+i]=edge(l('M8 16L18 6H25M8 16L18 26H25'),'#2176c4',2.6)+
 edge(b(2,12,10,9,'#276dc3')+b(18,2,12,9,'#7bd4f5')+b(18,21,12,9,'#7bd4f5'),navy,1.4)+letter(i,24,19,10);
const accents={};
for(const [fill,names] of [[gold,'library step convert length phases sheet unitsout unitsin paint'],[blue,'preview similar template orient walk tabs start properties radial wheel site dwg'],[red,'remove clean purge spell heart'],[violet,'translate views render schedule override info news'],['#80b6e0','weight time track storage choose networks']])
 for(const name of names.split(' ')) accents[name]=fill;
// The same vector badge is baked into the 16/32 px images, the wheel and Home.
// A solid star denotes an AI action. An outlined one denotes an optional AI feature.
const workshop = require('./ribbon-workshop.json');
const primaryAI = new Set(['ai', 'render', 'spell', 'translate', 'views']);
const optionalAI = new Set(['family', 'browser']);

function aiBadge(name) {
  const optional = optionalAI.has(name);
  if (!optional && !primaryAI.has(name)) return '';
  const shape = 'M11 1Q12.4 9.4 21 11Q12.5 12.5 11 21Q9.4 12.5 1 11Q9.5 9.5 11 1Z';
  const position = optional ? 'translate(17.6 0) scale(.65)' : 'translate(15.5 0) scale(.74)';
  return '<g transform="' + position + '" stroke-linejoin="round">' +
    edge(p(shape, '#fff'), '#fff', 3.8) +
    edge(p(shape, optional ? '#fff' : '#924df3'), '#6328bb', optional ? 2.45 : 1.55) + '</g>';
}

async function draw(){
 for(const [name,body] of Object.entries({...art, ...workshop})){
 const graphic = workshop[name] ? edge(body, '#183850', 1.75) :
     (accents[name] ? body.replaceAll(mint, accents[name]) : body);
 const svg='<svg width="128" height="128" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg"><g stroke="'+ink+'" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">'+graphic+aiBadge(name)+'</g></svg>';
 await sharp(Buffer.from(svg)).withMetadata({ density: 96 }).png().toFile('BIMaestro/Resources/Mint_'+name+'.png');
 }
}
draw().catch(e=>{console.error(e);process.exitCode=1});
