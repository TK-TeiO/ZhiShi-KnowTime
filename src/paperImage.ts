import {pngCrc} from "./bankImages";

// Monochrome print at the original pixel dimensions. Four levels keep anti-aliased
// text while reducing the storage cost of installing several decades together.
export async function paperImage(ctx:CanvasRenderingContext2D){
  const {width:w,height:h}=ctx.canvas;
  const pixels=ctx.getImageData(0,0,w,h).data;
  const stride=1+Math.ceil(w/4),rows=new Uint8Array(stride*h);
  for(let y=0,i=0;y<h;y++){
    const start=y*stride+1; // PNG filter type 0
    for(let x=0;x<w;x++,i+=4){
      const light=(pixels[i]*77+pixels[i+1]*150+pixels[i+2]*29)>>>8;
      rows[start+(x>>2)]|=Math.round(light/85)<<(6-2*(x%4));
    }
  }
  const stream=new Blob([rows]).stream().pipeThrough(new CompressionStream("deflate"));
  const body=new Uint8Array(await new Response(stream).arrayBuffer());
  const header=new Uint8Array(13),size=new DataView(header.buffer);
  size.setUint32(0,w);size.setUint32(4,h);header[8]=2;
  const png=new Uint8Array(body.length+57),view=new DataView(png.buffer);
  png.set([137,80,78,71,13,10,26,10]);
  let pos=8;
  function chunk(name:string,data:Uint8Array){
    view.setUint32(pos,data.length);
    png.set(new TextEncoder().encode(name),pos+4);
    png.set(data,pos+8);
    const end=pos+8+data.length;
    view.setUint32(end,pngCrc(png,pos+4,end));pos=end+4;
  }
  chunk("IHDR",header);chunk("IDAT",body);chunk("IEND",new Uint8Array());
  let raw="";
  for(let i=0;i<png.length;i+=16384)raw+=String.fromCharCode(...png.subarray(i,i+16384));
  return "data:image/png;base64,"+btoa(raw);
}
