export type Point=[number,number];
export type Stroke={points:Point[];color:string;marker:boolean};
export const colors=["#265ccb","#c43f32","#128363","#252934"];
export const markers=["#ffda30","#80e6ad","#fd92bd","#79c7ff"];
export const maxSheets=8,maxPoints=24000,maxStrokes=1000;
export function inkSize(pages:Stroke[][]){
  let strokes=0,points=0;
  for(const page of pages)for(const line of page){strokes++;points+=line.points.length}
  return {strokes,points};
}
export function path(points:Point[],ratio:number){
  return "M"+points.map(([x,y])=>x+" "+y*ratio).join(" L")+(points.length===1?" l.01 0":"");
}
export function near([x,y]:Point,stroke:Stroke,ratio:number){
  return stroke.points.some(([a,b],i)=>{
    const [u,v]=stroke.points[Math.max(0,i-1)];
    const dx=a-u,dy=(b-v)*ratio,px=x-u,py=(y-v)*ratio;
    const fraction=Math.min(1,Math.max(0,(px*dx+py*dy)/(dx*dx+dy*dy||1)));
    return Math.hypot(px-fraction*dx,py-fraction*dy)<(stroke.marker?20:10);
  });
}
