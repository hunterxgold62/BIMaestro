function compare(boxes,reference,trim){
  const min=Math.min(...reference.map(q=>q[1])),max=Math.max(...reference.map(q=>q[3]));
  const candidates=[],used=new Set();
  const scope=boxes.map((a,i)=>!trim||((a[1]+a[3])/2>=min&&(a[1]+a[3])/2<=max));
  boxes.forEach((a,i)=>reference.forEach((b,j)=>{
    if(!scope[i])return;
    const dx=Math.min(a[2],b[2])-Math.max(a[0],b[0]),dy=Math.min(a[3],b[3])-Math.max(a[1],b[1]);
    if(dx<=0||dy<=0)return;
    const z=dx*dy/((a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-dx*dy);
    if(z>=.5)candidates.push({i,j,z});
  }));
  const hits=[];
  for(const p of candidates.sort((a,b)=>b.z-a.z)){
    if(used.has(p.j)||hits.includes(p.i))continue;
    hits.push(p.i);used.add(p.j);
  }
  return {hits,scope,matched:hits.length,total:reference.length,outside:scope.filter(t=>!t).length,unmatched:scope.filter(Boolean).length-hits.length};
}
module.exports={compare};