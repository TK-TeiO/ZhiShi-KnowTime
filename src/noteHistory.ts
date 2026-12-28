// Drafts are immutable. Unchanged pages, images and board objects are shared.
export function sameDraft<T extends object>(a:T,b:T){
  if(a===b)return true;
  const keys=Object.keys(a) as (keyof T)[];
  return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&a[k]===b[k]);
}

// Approximate the extra strings retained by a step in either direction.
// Count changed fields, not a serialization of the entire note on every key.
function changedUnits(a:unknown,b:unknown):number{
  if(a===b)return 0;
  const left=(a&&typeof a==="object"?a:undefined) as Record<string,unknown>|undefined;
  const right=(b&&typeof b==="object"?b:undefined) as Record<string,unknown>|undefined;
  let size=Math.max(typeof a==="string"?a.length:0,typeof b==="string"?b.length:0);
  if(left)for(const k of Object.keys(left))size+=changedUnits(left[k],right?.[k]);
  if(right)for(const k of Object.keys(right)){
    if(!left||!Object.hasOwn(left,k))size+=changedUnits(undefined,right[k]);
  }
  return size;
}

export function noteHistory<T extends object>(initial:T,limit=50,budget=8*1024*1024){
  const steps:{before:T;after:T;units:number}[]=[];
  let present=initial,cursor=0,units=0;
  let last:{target:unknown;at:number}|undefined;
  return {
    get canUndo(){return cursor>0},
    get canRedo(){return cursor<steps.length},
    boundary(){last=undefined},
    record(next:T,target?:unknown,at=Date.now()){
      if(sameDraft(next,present))return false;
      while(steps.length>cursor)units-=steps.pop()!.units;
      let before=present;
      if(cursor&&target&&last?.target===target&&at-last.at<=750){
        const prior=steps.pop()!;
        before=prior.before;
        units-=prior.units;
      }
      const cost=changedUnits(before,next);
      steps.push({before,after:next,units:cost});
      units+=cost;
      // Even a single very large edit can be undone.
      while(steps.length>Math.max(0,limit)||(steps.length>1&&units>budget))units-=steps.shift()!.units;
      cursor=steps.length;
      last=target?{target,at}:undefined;
      present=next;
      return true;
    },
    step(forward:boolean){
      if(forward?cursor===steps.length:!cursor)return;
      present=forward?steps[cursor++].after:steps[--cursor].before;
      last=undefined;
      return present;
    }
  };
}
