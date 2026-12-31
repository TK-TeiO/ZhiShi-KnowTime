import {savedBank,savedDraft,changes,type Bank,type BankDraft} from "./questionBank.ts";
import {sourceMap} from "./bankImport.ts";

// Install a usable edition and keep a full working copy under the same identity.
// Only a full commit may remove an installed question or apply unreviewed changes.
export function reviewedEdition(draft:BankDraft,previous?:Bank){
  const {bank,pending}=draft,checked=new Set(draft.reviewed);
  if(previous?(draft.origin!==previous.id||bank.id!==previous.id||bank.edition!==previous.edition+1):draft.origin)
    throw Error("题库版本已变化。请返回核对当前版本。");
  if(draft.corrections?.length)throw Error("请先处理待核对的纠错单。");
  const chosen=bank.questions.filter(q=>checked.has(q.id));
  if(!chosen.length)throw Error("请先将要练习的题目标为已核对。");
  const ids=new Set(bank.questions.map(q=>q.id));
  if(previous?.questions.some(q=>!ids.has(q.id)))
    throw Error("草稿中移除或拆分了已入库的题。请整理完后用「确认入库」核对整版差异。");
  const edges=sourceMap(pending).edges;
  if(edges.some(e=>!e.joined&&pending[e.batch].edge!=="skip"&&e.previous&&checked.has(e.previous)))
    throw Error("已核对的题目仍有页首文字待处理。请先检查跨页接续。");
  const installed=new Map(previous?.questions.map(q=>[q.id,q]));
  const questions=bank.questions.flatMap(q=>checked.has(q.id)?[q]:installed.get(q.id)??[]);
  const edition=savedBank({...bank,questions,previous:undefined});
  const diff=previous?changes(previous,edition):{added:questions.length,edited:0,removed:0};
  if(!diff.added&&!diff.edited&&previous&&JSON.stringify(previous.questions)===JSON.stringify(edition.questions))
    throw Error("已核对的题目都已入库。请继续核对其他题目。");
  const working=savedDraft({...draft,origin:edition.id,bank:{...bank,edition:bank.edition+1,revisionNote:undefined}});
  return {edition,working,chosen,diff};
}
