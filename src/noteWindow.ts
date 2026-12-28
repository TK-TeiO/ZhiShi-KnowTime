// Keep adjacent rows mounted for keyboard navigation. Clamping is important
// when a search or deletion shortens a scrolled list before the next scroll event.
export function visibleRows(count:number,first:number,capacity:number){
  if(count<=80)return {windowed:false,start:0,end:count};
  const top=Math.max(0,Math.min(first,count-capacity));
  return {windowed:true,start:Math.max(0,top-12),end:Math.min(count,top+capacity+12)};
}
