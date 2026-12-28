// Each change shares unchanged document subtrees and images with its neighbours.
export function sameDraft<T extends object>(a:T,b:T){
  return a===b || (Object.keys(a) as (keyof T)[]).every(k=>a[k]===b[k]);
}
export function noteHistory<T extends object>(initial:T,limit=50){
  const undo:T[]=[],redo:T[]=[];
  let present=initial;
  let last:{target:unknown;at:number}|undefined;
  return {
    get canUndo(){return !!undo.length},
    get canRedo(){return !!redo.length},
    boundary(){last=undefined},
    record(next:T,target?:unknown,at=Date.now()){
      if(sameDraft(next,present))return false;
      if(!target||!last||target!==last.target||at-last.at>750){
        undo.push(present);
        if(undo.length>limit)undo.shift();
      }
      last=target?{target,at}:undefined;
      redo.length=0;
      present=next;
      return true;
    },
    step(forward:boolean){
      const target=(forward?redo:undo).pop();
      if(!target)return;
      (forward?undo:redo).push(present);
      last=undefined;
      present=target;
      return target;
    }
  };
}
