import type { Piece } from "./excerpts.ts";

// An in-memory provenance marker, never reconstructed from JSON, the
// clipboard or an imported file. Editing the body invalidates the marker.
const checked=new WeakMap<Piece,{body:string;text:string}>();
export function markWebPiece(piece:Piece,text:string){
  checked.set(piece,{body:piece.answer,text});
}
export function webText(piece:Piece){
  const info=checked.get(piece);
  return info?.body===piece.answer ? info.text : undefined;
}
