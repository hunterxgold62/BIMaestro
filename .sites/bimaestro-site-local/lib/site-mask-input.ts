// Same feature extraction at training time and in the local panorama worker.
// The metric grid (10 samples/m) keeps context independent of image scale.
export function maskInput(rgb:Uint8Array,W:number,H:number,w:number,h:number) {
  const stride=w+1,light=new Float32Array(w*h);
  const integral=new Float64Array(stride*(h+1)),square=integral.slice();
  for(let y=0;y<h;y++){
    let s=0,q=0;
    for(let x=0;x<w;x++){
      let r=0,g=0,b=0;
      for(const dy of [.25,.75])for(const dx of [.25,.75]){
        const k=3*(Math.floor((y+dy)*H/h)*W+Math.floor((x+dx)*W/w));
        r+=rgb[k];g+=rgb[k+1];b+=rgb[k+2];
      }
      const a=(r+2*g+b)/16,j=y*w+x;
      light[j]=a;
      const k=(y+1)*stride+x+1;
      s+=a;q+=a*a;
      integral[k]=integral[k-stride]+s;
      square[k]=square[k-stride]+q;
    }
  }
  const features=new Float32Array(24);
  return (x:number,y:number)=>{
    function at(cx:number,cy:number,rx:number,ry:number,src=integral){
      const u=Math.max(0,Math.min(w-1,cx-rx)),v=Math.min(w,Math.max(1,cx+rx+1));
      const a=Math.max(0,Math.min(h-1,cy-ry)),b=Math.min(h,Math.max(1,cy+ry+1));
      return (src[b*stride+v]-src[b*stride+u]-src[a*stride+v]+src[a*stride+u])/((b-a)*(v-u));
    }
    const i=y*w+x,m=at(x,y,1,1),base=at(x,y,12,12);
    features[0]=m;features[1]=base-m;
    // Grayscale context also covers neutral glazing and roller shutters.
    // Synthetic hue is not a dependable material identifier.
    features[2]=Math.min(at(x-10,y,2,4),at(x+10,y,2,4))-m;
    features[3]=Math.min(at(x,y-13,3,2),at(x,y+13,3,2))-m;
    features[4]=Math.sqrt(Math.max(0,at(x,y,3,3,square)-at(x,y,3,3)**2));
    features[5]=at(x,y,6,6)-m;features[6]=light[i]-m;
    features[7]=Math.min(32,h-y);
    let k=8;
    for(const d of [4,9,15,21]){
      features[k++]=at(x-d,y,1,3)-m;features[k++]=at(x+d,y,1,3)-m;
      features[k++]=at(x,y-d,2,1)-m;features[k++]=at(x,y+d,2,1)-m;
    }
    return features;
  };
}
