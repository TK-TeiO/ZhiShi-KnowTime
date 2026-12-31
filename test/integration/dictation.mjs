import assert from "node:assert/strict";

// Only run inside the disposable desktop test. Feed PCM blocks directly to the
// fallback audio node and hold the local recognizer responses until released.
export async function checkDictation(page, snap) {
  await page.evaluate(()=>{
    const saved=window.fetch, ctx=window.AudioContext, devices=navigator.mediaDevices;
    const original=Object.getOwnPropertyDescriptor(devices,"getUserMedia");
    const track={readyState:"live",stop(){this.readyState="ended"}};
    const signal=new MediaStream();
    Object.defineProperty(devices,"getUserMedia",{configurable:true,value:async()=>{
      track.readyState="live";
      return {getAudioTracks:()=>[track],getTracks:()=>[track]};
    }});
    const stream=window.MediaStream;
    window.MediaStream=class {constructor(){return signal}};
    let node;
    const port=()=>({gain:{},connect(next){return next},disconnect(){}});
    window.AudioContext=class {
      sampleRate=16000;
      async resume(){}
      async close(){}
      createMediaStreamSource(){return port()}
      createGain(){return port()}
      createScriptProcessor(){return node=port()}
    };
    const lengths=[], replies=[];
    const reply=value=>new Response(JSON.stringify(value),{headers:{"Content-Type":"application/json","Tauri-Response":"ok"}});
    window.fetch=async(url,req)=>{
      const path=String(url);
      if(path.endsWith("/voice_status"))return reply({asr:true});
      if(path.endsWith("/voice_input")){
        lengths.push(atob(JSON.parse(req.body).pcm).length/2);
        return new Promise(resolve=>replies.push(text=>resolve(reply(text))));
      }
      return saved(url,req);
    };
    window.dictationTest={track,lengths,replies,
      feed(seconds){
        const samples=new Float32Array(1600).fill(.04);
        for(let i=0;i<seconds*10;i++)node.onaudioprocess({inputBuffer:{getChannelData:()=>samples}});
      },
      restore(){
        window.fetch=saved;
        window.AudioContext=ctx;
        window.MediaStream=stream;
        if(original)Object.defineProperty(devices,"getUserMedia",original);
        else delete devices.getUserMedia;
        delete window.dictationTest;
      }
    };
  });
  const button=name=>page.getByRole("button",{name,exact:true});
  const field=page.getByRole("textbox",{name:"输入问题",exact:true});
  const bar=page.locator(".composer .voice-bar");
  const record=async seconds=>{
    await button("语音输入").click();
    await button("说完了").waitFor();
    await page.evaluate(n=>window.dictationTest.feed(n),seconds);
  };
  const reply=async text=>{
    await page.waitForFunction(()=>window.dictationTest.replies.length===1);
    await page.evaluate(t=>window.dictationTest.replies.shift()(t),text);
  };
  try{
    await field.fill("听写示例 · ");
    await record(37);
    await bar.getByText("0:37",{exact:true}).waitFor();
    assert.equal(await page.locator("dialog:modal").count(),0);
    assert.equal(await page.evaluate(()=>window.dictationTest.track.readyState),"live");
    assert.equal(await field.inputValue(),"听写示例 · ");
    await snap(page,"模拟录音 37 秒 · 继续录音，页面可操作");
    await button("说完了").click();
    await bar.getByText("本机转写中…").waitFor();
    assert.equal(await page.evaluate(()=>window.dictationTest.track.readyState),"ended");
    await field.click();
    await snap(page,"模拟本机转写 · 已停麦，输入框仍可用");
    await reply("同步和异步");
    await reply("有什么区别？");
    await reply("请举例。");
    await bar.waitFor({state:"detached"});
    assert.deepEqual(await page.evaluate(()=>window.dictationTest.lengths),[248000,248000,120000]);
    assert.equal(await field.inputValue(),"听写示例 · 同步和异步有什么区别？请举例。");
    await snap(page,"模拟结果 · 按序填入，没有自动发送");
    await record(2);
    await button("说完了").click();
    await field.fill("我刚输入的内容。");
    await reply("这是补充。");
    await bar.getByText("这是补充。").waitFor();
    assert.equal(await field.inputValue(),"我刚输入的内容。");
    await button("插入光标处").click();
    assert.equal(await field.inputValue(),"我刚输入的内容。这是补充。");
    await record(18);
    await button("说完了").click();
    await button("放弃结果").click();
    await reply("迟到的结果");
    await bar.waitFor({state:"detached"});
    await record(1);
    await button("取消").click();
    assert.equal(await page.evaluate(()=>window.dictationTest.lengths.length),5);
    assert.equal(await field.inputValue(),"我刚输入的内容。这是补充。");
    assert.equal(await page.evaluate(()=>window.dictationTest.track.readyState),"ended");
    await field.fill("");
  }finally{
    await page.evaluate(()=>window.dictationTest.restore());
  }
}
