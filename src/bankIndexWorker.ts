import {savedBank,summarizeBank} from "./questionBank";
self.onmessage=({data}:{data:ArrayBuffer})=>{
  try{
    const bank=savedBank(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data)));
    self.postMessage({summary:summarizeBank(bank),search:bank.questions.map(q=>q.question)});
  }catch(e){self.postMessage({error:String(e)})}
};
