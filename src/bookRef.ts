export type BookRef={id:string;page:number;y:number;term:string};
export function readBookRef(raw:unknown):BookRef|undefined{
  if(!raw||typeof raw!=="object")return;
  const {id,page,y,term}=raw as BookRef;
  if(typeof id==="string"&&/^[a-f0-9]{64}$/.test(id)&&Number.isInteger(page)&&page>0&&page<=50000&&
      Number.isFinite(y)&&y>=0&&y<=1&&typeof term==="string"&&term.length<=100)return {id,page,y,term};
}
