// Desktop regression with a self-authored 3-page PDF. No private library or AI calls.
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";
import {resolve,join} from "node:path";
import {readFile,writeFile,mkdir,cp} from "node:fs/promises";
import assert from "node:assert/strict";
import {crc32,deflateRawSync} from "node:zlib";
import {createHash} from "node:crypto";
const out=resolve("测试输出/学习资料/独立工作区");
const path=resolve("测试输出/学习资料/408 页面置换 · 书架体验.pdf");
// A clean checkout can build its own document. The optional local illustrated
// edition stays in the private test output and is never part of a release.
async function makeFixture(page){
  const jpeg=await page.evaluate(()=>{
    const c=document.createElement("canvas");c.width=1200;c.height=1460;
    const g=c.getContext("2d");g.fillStyle="white";g.fillRect(0,0,c.width,c.height);
    g.fillStyle="#173847";g.font="64px sans-serif";
    g.fillText("缺页中断",100,220);g.font="44px sans-serif";g.fillText("缺页中断与页面置换",100,430);
    return c.toDataURL("image/jpeg").split(",")[1];
  });
  const raw=Buffer.from(jpeg,"base64").toString("latin1");
  const stream=(s,options="")=>"<< /Length "+s.length+" "+options+" >>\nstream\n"+s+"\nendstream";
  const sheet=n=>"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 730] /Resources << /Font << /F1 9 0 R >> /XObject << /Photo 10 0 R >> >> /Contents "+n+" 0 R >>";
  const title=Buffer.from("页面置换的两种策略","utf16le").swap16().toString("hex");
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R /Outlines 11 0 R >>",
    "<< /Type /Pages /Count 3 /Kids [3 0 R 4 0 R 5 0 R] >>",sheet(6),sheet(7),sheet(8),
    stream("BT /F1 20 Tf 50 620 Td (408 - Test document) Tj ET"),
    stream("BT /F1 20 Tf 50 620 Td (FIFO and LRU) Tj ET"),
    stream("q 600 0 0 730 0 0 cm /Photo Do Q"),"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream(raw,"/Type /XObject /Subtype /Image /Filter /DCTDecode /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width 1200 /Height 1460"),
    "<< /Type /Outlines /First 12 0 R /Last 12 0 R /Count 1 >>",
    "<< /Title <FEFF"+title+"> /Parent 11 0 R /Dest [4 0 R /Fit] >>"
  ];
  let pdf="%PDF-1.5\n",xref="0000000000 65535 f \n";
  for(const [i,obj] of objects.entries()){
    xref+=String(pdf.length).padStart(10,"0")+" 00000 n \n";
    pdf+=(i+1)+" 0 obj\n"+obj+"\nendobj\n";
  }
  const start=pdf.length;
  pdf+="xref\n0 13\n"+xref+"trailer\n<< /Root 1 0 R /Size 13 >>\nstartxref\n"+start+"\n%%EOF";
  return Buffer.from(pdf,"latin1");
}
// Minimal, self-authored OOXML. Deliberately reorder slide files and split a keyword into runs.
function zip(parts){
  const files=[],directory=[];
  let offset=0;
  for(const [name,content] of Object.entries(parts)){
    const path=Buffer.from(name),raw=Buffer.from(content),bytes=name==="mimetype"?raw:deflateRawSync(raw);
    const local=Buffer.alloc(30),entry=Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(name==="mimetype"?0:8,8);
    local.writeUInt32LE(crc32(raw),14);local.writeUInt32LE(bytes.length,18);local.writeUInt32LE(raw.length,22);
    local.writeUInt16LE(path.length,26);
    entry.writeUInt32LE(0x02014b50);entry.writeUInt16LE(20,4);local.copy(entry,6,4,30);
    entry.writeUInt32LE(offset,42);
    files.push(local,path,bytes);directory.push(entry,path);
    offset+=local.length+path.length+bytes.length;
  }
  const end=Buffer.alloc(22),index=Buffer.concat(directory);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(directory.length/2,8);end.writeUInt16LE(directory.length/2,10);
  end.writeUInt32LE(index.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...files,index,end]);
}
async function makeDeck(page){
  const png=await page.evaluate(()=>{
    const c=document.createElement("canvas");c.width=1200;c.height=440;
    const g=c.getContext("2d");g.fillStyle="#e3f4ef";g.fillRect(0,0,1200,440);
    g.font="bold 38px sans-serif";g.fillStyle="#16685b";g.fillText("访问顺序    1 → 2 → 3 → 1 → 4",65,88);
    for(const [i,value] of ["1","4","3"].entries()){
      const x=65+i*365;g.fillStyle=i===1?"#177262":"#ffffff";g.fillRect(x,136,340,150);
      g.fillStyle=i===1?"#ffffff":"#16685b";g.font="bold 70px sans-serif";g.fillText(value,x+148,235);
    }
    g.fillStyle="#16685b";g.font="36px sans-serif";g.fillText("页面 2 最久未访问，被页面 4 替换。",65,370);
    return c.toDataURL().split(",")[1];
  });
  const base="http://schemas.openxmlformats.org/",r=base+"officeDocument/2006/relationships";
  const ns='xmlns:p="'+base+'presentationml/2006/main" xmlns:a="'+base+'drawingml/2006/main" xmlns:r="'+r+'"';
  const rels=items=>'<Relationships xmlns="'+base+'package/2006/relationships">'+items.map(([id,type,path])=>'<Relationship Id="'+id+'" Type="'+r+'/'+type+'" Target="'+path+'"/>').join("")+'</Relationships>';
  const pos=(x,y,w,h)=>'<a:xfrm><a:off x="'+x+'" y="'+y+'"/><a:ext cx="'+w+'" cy="'+h+'"/></a:xfrm>';
  const shape=(id,text,y,size)=>'<p:sp><p:nvSpPr><p:cNvPr id="'+id+'" name="Text"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>'+pos(600000,y,10900000,850000)+'</p:spPr><p:txBody><a:bodyPr/><a:p>'+text.map(t=>'<a:r><a:rPr sz="'+size+'" b="'+(id===2?1:0)+'"/><a:t>'+t+'</a:t></a:r>').join("")+'</a:p></p:txBody></p:sp>';
  const picture='<p:pic><p:nvPicPr><p:cNvPr id="4" name="Frames"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="img"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>'+pos(690000,2300000,10800000,3960000)+'</p:spPr></p:pic>';
  const slide=body=>'<p:sld '+ns+'><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>'+body+'</p:spTree></p:cSld></p:sld>';
  const refs=rels([["img","image","../media/frames.png"]]);
  return zip({
    "[Content_Types].xml":'<Types xmlns="'+base+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>'+[1,2,3].map(n=>'<Override PartName="/ppt/slides/slide'+n+'.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>').join("")+'</Types>',
    "_rels/.rels":rels([["main","officeDocument","ppt/presentation.xml"]]),
    "ppt/presentation.xml":'<p:presentation '+ns+'><p:sldIdLst><p:sldId id="257" r:id="s2"/><p:sldId id="256" r:id="s1"/><p:sldId id="258" r:id="s3"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>',
    "ppt/_rels/presentation.xml.rels":rels([1,2,3].map(n=>["s"+n,"slide","slides/slide"+n+".xml"])),
    "ppt/slides/slide2.xml":slide(shape(2,["408  ·  页面","置换  ·  知时自编示例"],380000,3600)+shape(3,["三个页框已满。按 LRU 访问页面 4 时，该换出哪一页？"],1300000,2150)+picture),
    "ppt/slides/slide1.xml":slide(shape(2,["LRU"],380000,3600)),
    "ppt/slides/slide3.xml":slide(picture),
    "ppt/slides/_rels/slide2.xml.rels":refs,"ppt/slides/_rels/slide3.xml.rels":refs,
    "ppt/media/frames.png":Buffer.from(png,"base64")
  });
}
async function samples(page){
  const chart=Buffer.from(await page.evaluate(()=>{
    const c=document.createElement("canvas");c.width=1250;c.height=460;
    const g=c.getContext("2d");g.fillStyle="#eef6f6";g.fillRect(0,0,c.width,c.height);
    g.font="bold 37px sans-serif";g.fillStyle="#17675f";g.fillText("队首出队                                       队尾入队",70,84);
    for(let i=0;i<4;i++){
      g.fillStyle=i?"#cee8e3":"#196e64";g.fillRect(72+i*280,138,250,180);
      g.font="bold 60px sans-serif";g.fillStyle=i?"#164d46":"#ffffff";g.fillText("ABCD"[i],174+i*280,250);
    }
    g.fillStyle="#29584c";g.font="36px sans-serif";g.fillText("先进入的 A，将最先离开。",72,401);
    return c.toDataURL().split(",")[1];
  }),"base64");
  const base="http://schemas.openxmlformats.org/",rel=base+"officeDocument/2006/relationships";
  const link=(type,path)=>'<Relationships xmlns="'+base+'package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/'+type+'" Target="'+path+'"/></Relationships>';
  const p=(s,h=false)=>'<w:p>'+(h?'<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>':'')+'<w:r><w:t>'+s+'</w:t></w:r></w:p>';
  const word=zip({
    "[Content_Types].xml":'<Types xmlns="'+base+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    "_rels/.rels":link("officeDocument","word/document.xml"),
    "word/_rels/document.xml.rels":link("image","media/queue.png"),"word/media/queue.png":chart,
    "word/document.xml":'<w:document xmlns:w="'+base+'wordprocessingml/2006/main" xmlns:a="'+base+'drawingml/2006/main" xmlns:r="'+rel+'"><w:body>'+p("队列与栈 · 知时自编示例",true)+p("队列遵循先进先出，像排队买票一样。")+p("假设 A、B、C、D 依次入队，谁会先离开？")+'<w:p><w:r><w:drawing><a:blip r:embed="rId1"/></w:drawing></w:r></w:p>'+p("换成栈，会发生什么？",true)+p("栈遵循后进先出。依次压入 A、B、C、D，第一次弹出的是 D。")+'</w:body></w:document>'
  });
  const html=body=>'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>知时自编</title></head><body>'+body+'</body></html>';
  const epub=zip({
    mimetype:"application/epub+zip",
    "META-INF/container.xml":'<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    "OPS/book.opf":'<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">zhishi-queue</dc:identifier><dc:title>排队的规则</dc:title><dc:language>zh</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="a" href="text/a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="text/b.xhtml" media-type="application/xhtml+xml"/><item id="pic" href="queue.png" media-type="image/png"/><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="b"/><itemref idref="a"/></spine></package>',
    "OPS/nav.xhtml":html('<nav xmlns:epub="http://www.idpf.org/2007/ops" epub:type="toc"><ol><li><a href="text/b.xhtml">排队</a></li><li><a href="text/a.xhtml">练习</a></li></ol></nav>'),
    "OPS/text/b.xhtml":html('<h1>排队的规则 · 知时自编示例</h1><p>先进先出就是 FIFO。</p><img src="../queue.png" alt="排队示意图"/>'),
    "OPS/text/a.xhtml":html('<h1>小练习</h1><p>从队首连续取走两项，下一位是 C。</p>'),"OPS/queue.png":chart
  });
  return {md:Buffer.from("# 队列笔记 · 知时自编示例\n\n先来的先走，这条规则叫 **先进先出**。\n\n## 记住两端\n\n- 从队尾加入\n- 从队首取出\n\n# 小练习\n\n依次入队 A、B、C。先让 A 出队，再加入 D。\n\n此刻的队首是 B。"),docx:word,epub};
}
await mkdir(out,{recursive:true});
const clips=process.argv.includes("--clips"),state=fixture();
const practice=clips&&process.argv.includes("--practice");
const pad=practice&&process.argv.includes("--workpad");
const evidence=practice&&process.argv.includes("--evidence");
const keepExample=clips&&process.argv.includes("--keep-example");
const extra=Buffer.from("# 页面置换\n\nLRU 在命中时更新最近访问顺序，FIFO 仍按装入顺序置换。");
if(clips)state.notes.push({id:"previous",day:state.notes[0].day,kind:"知识笔记",text:"旧摘录",document:{
  title:"旧版单出处",section:"教材摘录",version:1,pages:[],bookRef:{id:createHash("sha256").update(extra).digest("hex"),page:1,term:"FIFO",y:0}}});
if(keepExample)state.notes=state.notes.filter(n=>n.id==="previous");
if(practice){
  const {shift}=await import("../../src/model.ts");
  const {practiceMap,recordTrial}=await import("../../src/bookPractice.ts");
  const today=state.notes[0].day,note=state.notes.find(n=>n.id==="previous");
  if(evidence)state.schedule=[{id:"occupied",day:shift(today,1),task:"demo4",start:1140,end:1170,weekly:true}];
  Object.assign(note.document,{tags:["练习题"],title:"FIFO · 命中会改变次序吗？"});
  note.text="命中已经装入的页面，不改变 FIFO 队列的顺序。";
  const setup={year:"",number:"自编练习",topic:"FIFO",question:"按 FIFO，命中已经装入的页面时，需要把它移到队尾吗？",
    hint:"想想这里的先后指装入还是访问。",answer:"不需要。FIFO 只考虑装入顺序。",photo:"",visible:100};
  const draft={work:"不用移动。",cause:"",checked:true,helped:false};
  const first=recordTrial({setup,draft,bookId:state.book,noteId:note.id,attempts:[],step:0,total:0},shift(today,-1),"独立完成");
  state.bookPractice=[first];
  assert.equal(first.due,today);assert.equal(practiceMap(state.bookPractice,"other").size,0);
  const second=recordTrial({...first,draft},today,"独立完成");
  assert.equal(second.due,shift(today,3));assert.equal(recordTrial({...second,draft},today,"独立完成").due,second.due);
}
await desktop(resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe"),state,async(start,read,library)=>{
 let page;
 const btn=name=>page.getByRole("button",{name,exact:typeof name==="string"}).first();
 const click=name=>btn(name).click();
 const shot=name=>page.screenshot({path:join(out,name+".png")});
 async function stroke(target,points){
   await target.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
   const area=await target.boundingBox();
   for(const [i,[x,y]] of points.entries()){
     await page.mouse.move(area.x+area.width*x,area.y+area.height*y,{steps:i?3:1});
     if(!i)await page.mouse.down();
   }
   await page.mouse.up();
 }
 async function drawFrames(){
   const paper=page.getByLabel("手写演算区");
   await stroke(paper,[[.1,.13],[.89,.13],[.89,.45],[.1,.45],[.1,.13]]);
   for(const x of [.36,.63])await stroke(paper,[[x,.13],[x,.45]]);
   await stroke(paper,[[.185,.24],[.22,.2],[.22,.38]]);
   await stroke(paper,[[.44,.235],[.47,.2],[.53,.21],[.54,.25],[.445,.38],[.55,.38]]);
   await stroke(paper,[[.71,.21],[.78,.2],[.8,.24],[.75,.29],[.8,.32],[.79,.37],[.71,.38]]);
   await click("红笔");await stroke(paper,[[.22,.69],[.22,.5],[.19,.55],[.22,.5],[.25,.55]]);
 }
 const open=async(restored=false)=>{
   page=await start(undefined,false,restored);page.setDefaultTimeout(8500);
   page.on("pageerror",e=>console.error(e.message.slice(0,200)));
   page.on("console",m=>{if(m.type()==="error"||/PDF|worker/i.test(m.text()))console.log(m.text().slice(0,210))});
   await page.getByRole("navigation",{name:"主导航"}).getByRole("button",{name:"学习资料",exact:true}).click();
   await page.locator(".tb-shelf").waitFor();
   assert.equal(await page.locator("dialog.tb").count(),0);
   assert.equal(await page.locator(".topbar nav [aria-current=page]").innerText(),"学习资料");
   assert.ok(await page.locator(".tb-main").evaluate(el=>el.clientWidth>=innerWidth-5));
 };
 try{
   await open();
   if(clips){
     const title="LRU 命中后，谁先被换出？";
     await writeFile(join(library,"408 体验课件.pptx"),await makeDeck(page));
     await click("导入资料");
     await page.getByLabel("PPTX 第 1 页",{exact:true}).waitFor();
     await click("下一页");await click("下一页");await btn("识别本页").waitFor();
     await page.getByText("添加第 3 页目录",{exact:true}).click();
     await page.getByLabel("本页目录标题").fill("例题 · 更新顺序");await click("保存目录");
     await page.locator(".tb-chapter").filter({hasText:"例题 · 更新顺序"}).waitFor();
     await click("索引");await click("校正本页文字");await page.getByLabel("补录文字").fill("图中命中后更新顺序");
     await click("保存校正");await page.getByText(/校正已保存/).waitFor();
     await click("荧光笔");
     const surface=await page.locator(".tb-ink").boundingBox();
     await page.mouse.move(surface.x+surface.width*.15,surface.y+surface.height*.41);
     await page.mouse.down();await page.mouse.move(surface.x+surface.width*.48,surface.y+surface.height*.41,{steps:4});await page.mouse.up();
     await page.locator(".tb-ink-bar small").filter({hasText:"已保存"}).waitFor();
     await click("框选摘录");
     const box=await page.locator(".tb-select").boundingBox();
     await page.mouse.move(box.x+box.width*.04,box.y+box.height*.305);
     await page.mouse.down();await page.mouse.move(box.x+box.width*.96,box.y+box.height*.936,{steps:6});await page.mouse.up();
     await page.getByAltText("框选原图").waitFor();
     assert.equal(await page.getByLabel("教材摘录").inputValue(),"");
     const image=page.getByAltText("框选原图"),original=await image.getAttribute("src");
     await page.getByLabel("保留手写和荧光笔").check();
     assert.ok(original!==await image.getAttribute("src"));
     await shot("11 框选题图");await click("暂存本段");await click("上一页");
     if(pad){
       await click("框选摘录");await stroke(page.locator(".tb-select"),[[.03,.02],[.52,.19]]);
       await page.getByAltText("框选原图").first().waitFor();
     }else await btn("摘录 / 提问").click();
     await page.getByLabel("教材摘录").fill("命中后要更新最近访问顺序。");
     await page.getByLabel("摘录标题").fill(title);await page.getByLabel("导图分区").fill("408/页面置换");
     await page.getByLabel("我的理解",{exact:true}).fill("错因：命中后忘了更新访问顺序。");
     await page.getByLabel("题目类型").selectOption("错题");
     await page.locator(".tb-body aside section").evaluate(el=>el.scrollTop=0);
     await shot("15 跨页摘录");await click("创建笔记草稿");await click("保存笔记");
     await btn(/回到资料原文/).waitFor();
     const find=()=>read().notes.find(n=>n.document?.title===title);
     for(let i=0;i<40&&!find();i++)await page.waitForTimeout(100);
     const first=find();assert.ok(first?.document?.bookRefs?.[0]?.area);
     assert.deepEqual(first.document.bookRefs.map(r=>r.page),[3,2]);
     assert.ok(first.document.bookRefs.every(r=>r.anchor));
     assert.equal(first.document.section,"408/页面置换");assert.match(first.text,/错因/);
     assert.ok(Object.values(first.document.assets)[0].startsWith("data:image/png;"));
     await click(/回到资料原文/);await page.locator(".tb-region").waitFor();
     await click("书架");await writeFile(join(library,"示例.md"),extra);await click("导入资料");
     await page.getByLabel("MD 阅读页 1",{exact:true}).waitFor();
     await click("引用");await page.locator(".tb-link").filter({hasText:practice?"FIFO · 命中":"旧版单出处"}).getByRole("button",{name:"打开笔记"}).click();
     await click(/回到资料原文/);await page.locator(".tb-page mark").first().waitFor();
     await click("摘录 / 提问");await page.getByLabel("保存到").selectOption(first.id);await click("确认追加到笔记");
     await page.locator(".ks-latest").filter({hasText:"MD 阅读页"}).waitFor();
     assert.equal(find().document.bookRefs.length,3);assert.equal(find().id,first.id);
     await shot("12 多处原文");
     await open();
     if(practice){
       await click("我的题集");await click("开始练习");
       const dialog=()=>page.getByRole("dialog",{name:"题集练习"});
       for(const [name,value] of [["年份","2026"],["题号 / 小问","第 3 题（1）"],["知识点","页面置换"],
         ["练习题干","三个页框，依次访问 1、2、3、1、4。按 LRU 访问 4 时，淘汰哪一页？"],
         ["第一步提示","命中也会改变最近使用次序。"],["参考答案与解析","淘汰 2。再次命中 1 后，由旧到新为 2、3、1。"]]){
         await dialog().getByRole("textbox",{name}).fill(value);
       }
       if(pad){
         await click("追加题图");
         const mask=dialog().getByLabel("框选答案遮挡区").first();
         await stroke(mask,[[.34,.32],[.66,.7]]);
         await stroke(mask,[[.055,.70],[.63,.9]]);
         await click("撤销遮挡");await stroke(mask,[[.055,.70],[.63,.9]]);
         await click("上移");
       }else{
         await dialog().getByRole("slider").press("Home");
         for(let i=0;i<3;i++)await dialog().getByRole("slider").press("PageUp");
       }
       await click("保存并练习");
       const work="我把最早装入的 1 换出。";
       await dialog().getByLabel("我的作答").fill(work);
       if(pad){
         await click("手写演算");await drawFrames();
         await click("撤销手写");await click("重做手写");await click("加一页");
         await stroke(page.getByLabel("手写演算区"),[[.18,.26],[.23,.2],[.23,.44]]);
         await click("清空本页");await click("撤销手写");
       }
       await click("退出练习");await open();
       if(pad){
         await click("今日专注");await click(/继续做题/);
         await dialog().getByText("演算纸 2 / 2").waitFor();
         assert.equal(await dialog().locator(".ex-paper path").count(),1);
         await click("上一张草稿");
         assert.equal(await dialog().locator(".ex-paper path").count(),7);
         assert.equal(await dialog().locator(".ex-masks span").count(),2);
         assert.equal(await dialog().getByAltText("练习题图").count(),2);
         await shot("22 跨页题与手写");
       }else{await click("我的题集");await click("继续作答")}
       assert.equal(await dialog().getByLabel("我的作答").inputValue(),work);
       assert.equal(await dialog().getByText(/淘汰 2。/).count(),0);
       await shot("18 独立练习");await click("提示一步");await click("核对答案");
       await dialog().getByText(/淘汰 2。/).waitFor();
       if(pad)assert.equal(await dialog().locator(".ex-masks span").count(),0);
       assert.ok(await btn("独立完成").isDisabled());
       await dialog().getByLabel("错因或下次提醒").fill("误用了 FIFO，LRU 命中后要更新次序。");
       await click("需要重练");await btn("结束练习").waitFor();
       await shot("19 练习复盘");await click("结束练习");
       await click("总结回顾");await page.locator(".rv-practice summary").filter({hasText:"误用了 FIFO"}).waitFor();
       if(evidence)await (await import("./material-access.mjs")).exerciseAccess(page,library,read,shot);
       await click("重练待巩固的 1 题");await dialog().getByLabel("我的作答").waitFor();
       assert.equal(await dialog().getByLabel("我的作答").inputValue(),"");
       if(pad){
         await click("手写演算");await drawFrames();
         assert.ok(await btn("核对答案").isEnabled());
       }
       await click("退出练习");await click("今日专注");await btn(/题集重练/).waitFor();
       await shot("21 首页重练");await click(/题集重练/);
       await dialog().getByText(/按 FIFO，命中/).waitFor();await click("退出练习");
       await click("我的书架");
     }
     await click("备份与迁移");await click("选择文件夹");
     await page.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:18000});
     const {DatabaseSync}=await import("node:sqlite");
     const copy=join(library,"知时学习迁移副本","知时数据","学习资料");
     const db=new DatabaseSync(join(copy,"shelf.sqlite3"),{readOnly:true});
     try{
       assert.equal(db.prepare("SELECT title FROM book_chapters WHERE n=3").get().title,"例题 · 更新顺序");
       assert.equal(db.prepare("SELECT count(*) AS c FROM book_ink").get().c,1);
       assert.equal(db.prepare("SELECT kind FROM pages WHERE n=3").get().kind,"corrected");
       assert.deepEqual(await readFile(join(copy,first.document.bookRefs[0].id+".pptx")),await readFile(join(library,"408 体验课件.pptx")));
     }finally{db.close()}
     if(keepExample){
       // Only the self-authored migration copy, before it ever starts a WebView.
       const dest=join(out,evidence?"408 授权与复盘体验":pad?"408 手写演算体验":practice?"408 题集重练体验":"408 跨页错题体验");
       await mkdir(dest);
       await cp(join(library,"知时学习迁移副本"),dest,{recursive:true,force:false,errorOnExist:true});
       console.log("已保留独立体验副本",dest);return;
     }
     await open("learning");await click("我的题集");await click("错题");
     await page.getByLabel("筛选资料笔记").fill("#错题 LRU");
     await page.locator(".tb-index h3").filter({hasText:title}).waitFor();
     await shot("17 迁移后题集");
     if(practice){
       if(evidence){
         await click("总结回顾");await btn("查看周历").waitFor();
         await click("知识问答");await click("打开 MCP 收件箱");await click("资料授权");
         await page.locator(".ma-empty").waitFor();
         assert.equal(await page.locator(".ma-session").count(),0);
         assert.equal(await page.locator(".ma").getByText(/本机访问记录/).count(),0);
         console.log("复习时段随迁移保留，连接授权不随迁移保留");return;
       }
       await page.getByLabel("练习进度").selectOption("retry");
       await page.getByLabel("题目年份").selectOption("2026");
       await page.getByLabel("筛选资料笔记").fill("误用了 FIFO");
       await click(pad?"继续作答":"重新练习");
       if(pad){
         assert.equal(await page.locator(".ex-paper path").count(),7);
         assert.equal(await page.locator(".ex-masks span").count(),2);
         await click("核对答案");await page.locator(".ex-history summary").click();
         await page.locator(".ex-history .ex-paper").waitFor();
         await click("独立完成");await btn("结束练习").waitFor();
         await click("再练一次");assert.equal(await page.locator(".ex-paper path").count(),0);
       }
       await page.locator(".ex-ref").first().click();await page.locator(".tb-region").waitFor();
       await click("练习");await page.getByLabel("查找关联题").fill("LRU");
       await page.locator(".ex-related").getByText("本页已关联").waitFor();
       await shot("20 书页练习");await click("返回练习");
       await page.getByText("已借助提示",{exact:true}).waitFor();
       await click("编辑题目");await click("清除本题练习数据");await click("确认清除");
       await click("书架");await click("我的题集");await page.getByLabel("筛选资料笔记").fill("#错题");
       await btn("开始练习").waitFor();assert.equal(await page.locator(".tb-index h3").filter({hasText:title}).count(),1);
       await click("今日专注");await btn(/题集重练/).waitFor();
       console.log("题集草稿、遮挡、自评、复盘、迁移、筛选、回原页与返回练习通过");return;
     }
     await page.locator(".tb-index button").filter({hasText:"PPTX 第 3 页"}).click();
     await page.locator(".tb-region").waitFor();await page.locator(".tb-ink path").first().waitFor();
     await click("知识笔记");await page.locator(".sm-toggle").click();
     const node=page.locator(".sm-note").filter({hasText:title}).first();
     await node.getByRole("button",{name:"3 处原文"}).click();await node.locator(".sm-book-link").first().waitFor();
     await shot("13 导图原文");await node.locator(".sm-book-link").filter({hasText:"PPTX"}).first().click();
     await page.getByLabel("PPTX 第 3 页",{exact:true}).waitFor();
     const rect=page.locator(".tb-region");await rect.waitFor();
     assert.ok(await rect.evaluate(el=>Math.abs(parseFloat(el.style.top)-30.5)<1));
     await shot("14 书页反查");await click("打开笔记");await page.getByText(title,{exact:true}).first().waitFor();
     await page.locator(".kn-reader [data-note-photo][data-located]").waitFor();
     await page.locator(".kn-reader .ks-latest").filter({hasText:"PPTX"}).nth(1).click();
     await click("引用");await click("打开笔记");
     await page.locator(".kn-reader [data-located]").filter({hasText:"命中后要更新"}).first().waitFor();
     await shot("16 定位笔记段落");
     await click("解除引用 3");await click("解除引用");
     await page.locator(".kn-reader .ks-latest").filter({hasText:"MD 阅读页"}).waitFor({state:"detached"});
     await page.locator(".kn-reader .ks-latest").filter({hasText:"PPTX"}).first().click();
     await page.getByText("将旧引用改到此选区",{exact:true}).first().click();
     await page.locator(".tb-tools .tb-hit").filter({hasText:"旧版单出处"}).click();
     await click("更新定位");await page.locator(".tb-link").filter({hasText:"旧版单出处"}).waitFor();
     console.log("手写题图、跨页合并、多来源、旧引用、导图定位、图文反查、校正、迁移后题集、解除及重定位通过");return;
   }
   const session=await page.context().newCDPSession(page);
   const clipped=[];
   for(const width of [890,921,990,1031,1061,1070,1151,1180,1201,1366,1371,1421,1520,1661]){
     await session.send("Emulation.setDeviceMetricsOverride",{width,height:720,deviceScaleFactor:1,mobile:false});
     const overflow=await page.locator(".topbar nav").evaluate(el=>el.scrollWidth-el.clientWidth);
     if(overflow>1)clipped.push({width,overflow});
   }
   await session.send("Emulation.clearDeviceMetricsOverride");
   await session.detach();
   const pdf=process.argv.includes("--illustrated")?await readFile(path):await makeFixture(page);
   await writeFile(join(library,"408 体验样书.pdf"),pdf);
   const upload=()=>click("导入资料");
   await upload();
   await btn(/页面置换的两种策略/).waitFor();
   await click("查找");await page.getByLabel("查找书内文字").fill("LRU");
   await page.locator(".tb-hit").filter({hasText:"第 2 页"}).first().waitFor();
   await page.getByLabel("查找书内文字").fill("");
   await click("索引");await click("选择整本");
   await click("读取所选页原文");await page.getByText(/本次完成/).waitFor();
   await btn("3 · 无文字层").waitFor();
   await click(/外部 OCR API/);await page.getByText(/本功能暂未实现/).waitFor();
   await click("目录");
   await click(/页面置换的两种策略/);
   await page.locator(".tb-page canvas[aria-label='PDF 第 2 页']").waitFor();
   await click("收起侧栏");
   await page.locator(".tb aside").waitFor({state:"hidden"});
   assert.ok(await page.locator(".tb-right").evaluate(el=>el.clientWidth>=innerWidth-5));
   await shot("04 收起目录");
   await click("展开侧栏");
   await click("查找");
   const search=async text=>{
     await page.getByLabel("查找书内文字").fill(text);
     await page.locator(".tb-hit").filter({hasText:text==="LRU"?"第 2 页":"第 3 页"}).first().click();
     await page.locator(".tb-page mark").first().waitFor();
   };
   await search("LRU");await click("放大");
   await page.getByText("125%",{exact:true}).waitFor();
   await shot("01 文字定位");
   await click("下一页");await page.locator(".tb-page canvas[aria-label='PDF 第 3 页']").waitFor();
   await click("识别本页");
   await btn("重新识别").waitFor({timeout:20000});
   await search("缺页中断");await page.getByText(/命中 2 次/).waitFor();await shot("02 扫描页识别");
   await click("书架");await upload();
   await page.getByText(/书架已有/).waitFor();
   assert.equal(await page.locator(".tb-book").count(),1);
   await open();await page.locator(".tb-book").first().waitFor();
   await shot("03 书架");
   await page.locator(".tb-book").first().click();
   await page.locator(".tb-page canvas[aria-label='PDF 第 3 页']").waitFor();
   await page.locator(".tb-page mark").first().waitFor();
   assert.equal(await page.getByLabel("查找书内文字").inputValue(),"缺页中断");
   await click("摘录 / 提问");
   assert.match(await page.getByLabel("教材摘录").inputValue(),/缺页中断/);
   await page.getByLabel("教材摘录").fill("缺页中断未必需要置换。");
   await click("知识笔记");
   assert.equal(await page.locator(".kn-list").getByRole("button",{name:/学习资料/}).count(),0);
   await click("学习资料");
   assert.equal(await page.getByLabel("教材摘录").inputValue(),"缺页中断未必需要置换。");
   await click("带入知识问答");
   await page.locator(".chat textarea").first().waitFor();
   assert.match(await page.locator(".chat textarea").first().inputValue(),/PDF 第 3 页/);
   assert.equal(read().notes.length,1);
   await click("学习资料");
   await page.locator(".tb-page canvas[aria-label='PDF 第 3 页']").waitFor();
   await click("书架");
   await page.getByLabel("搜索书架").fill("LRU");
   await page.locator(".tb-hit").filter({hasText:"第 2 页"}).first().click();
   await page.locator(".tb-page canvas[aria-label='PDF 第 2 页']").waitFor();
   await page.locator(".tb-page mark").first().waitFor();
   await click("摘录 / 提问");await page.getByLabel("摘录标题").fill("置换策略摘录");await click("创建笔记草稿");
   await click("保存笔记");
   for(let i=0;i<40&&!read().notes.some(n=>n.document?.bookRefs?.[0].page===2);i++)await page.waitForTimeout(100);
   assert.ok(read().notes.some(n=>n.document?.bookRefs?.[0].label.includes("PDF 第 2 页")));
   await click(/回到资料原文/);
   await page.locator(".tb-page canvas[aria-label='PDF 第 2 页']").waitFor();
   await click("书架");await page.getByLabel("搜索书架").fill("");
   await click(/移除 408/);await click("确认移除");await page.locator(".tb-empty").waitFor();
   assert.deepEqual(await readFile(join(library,"408 体验样书.pdf")),pdf);
   assert.deepEqual(clipped,[],"主导航在这些宽度溢出 "+JSON.stringify(clipped));
   assert.ok(read().notes.some(n=>n.document?.bookRefs?.[0].page===2));
   console.log("PDF 目录、文字查找、OCR、跨重启恢复、去重、问答草稿、搜索、笔记及移除通过");
   const deck=await makeDeck(page),file=join(library,"408 体验课件.pptx");
   await writeFile(file,zip({"ppt/presentation.xml":"<broken/>"}));
   await upload();await page.getByText(/没有可供预览/).waitFor();
   assert.equal(await page.locator(".tb-book").count(),0);
   await writeFile(file,deck);await writeFile(join(out,"408 体验课件.pptx"),deck);
   await upload();
   const sheet=n=>page.locator(".tb-page canvas[aria-label='PPTX 第 "+n+" 页']");
   await sheet(1).waitFor();
   await btn(/LRU.*2/).waitFor();
   assert.ok(await sheet(1).evaluate(c=>{
     const [r,g,b]=c.getContext("2d").getImageData(c.width/2,c.height*.53,1,1).data;
     return r<50&&g>90&&b>70;
   }),"内嵌示意图未绘制");
   await shot("05 课件预览");
   await click("查找");await search("LRU");
   await sheet(2).waitFor();assert.equal(await btn("识别本页").count(),0);
   await click("摘录 / 提问");assert.equal(await page.getByLabel("教材摘录").inputValue(),"LRU");
   await click("下一页");await sheet(3).waitFor();await btn("识别本页").waitFor();
   await click("索引");await btn("3 · 无文字层").waitFor();await shot("06 手动识别入口");
   await click("选择整本");await click("用 Windows 识别无文字页");await btn("重新识别").waitFor({timeout:20000});
   await click("查找");await search("LRU");await sheet(2).waitFor();
   await page.locator(".tb-hit").filter({hasText:"第 2 页 · 原文"}).waitFor();
   await click("书架");await upload();await page.getByText(/书架已有/).waitFor();
   await open();await page.getByLabel("搜索书架").fill("页面置换");
   await page.locator(".tb-hit").filter({hasText:"第 1 页"}).first().click();
   await sheet(1).waitFor();await page.locator(".tb-page mark").first().waitFor();
   await click("摘录 / 提问");await click("带入知识问答");
   await page.locator(".chat textarea").first().waitFor();
   assert.match(await page.locator(".chat textarea").first().inputValue(),/PPTX 第 1 页/);
   await click("学习资料");await click("书架");
   await page.getByLabel("搜索书架").fill("");
   await click(/移除 408/);await click("确认移除");await page.locator(".tb-empty").waitFor();
   assert.deepEqual(await readFile(file),deck);
   console.log("PPTX 放映顺序、图文、短文字、无文字页、搜索定位、去重、重启、问答和移除通过");
   await click("知识笔记");
   await page.locator(".kn-list b").filter({hasText:"置换策略摘录"}).first().click();
   await click(/回到资料原文/);await page.getByText(/原文件不在当前书架/).waitFor();
   const files=await samples(page);
   for(const [ext,bytes] of Object.entries(files)){
     await writeFile(join(library,"示例."+ext),bytes);
     await writeFile(join(out,"知时自编 · 队列."+ext),bytes);
     await upload();
     const view=n=>page.getByLabel(ext.toUpperCase()+" 阅读页 "+n,{exact:true});
     await view(1).waitFor();
     if(ext!=="md"){
       assert.ok(await view(1).evaluate(c=>{
         const pixels=c.getContext("2d").getImageData(0,0,c.width,c.height).data;
         let green=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i]<40&&pixels[i+1]>85&&pixels[i+2]>80)green++;
         return green>5000;
       }),"文档内嵌图未显示");
     }
     await shot("07 "+ext);
     await click("查找");await page.getByLabel("查找书内文字").fill(ext==="docx"?"后进先出":"队首");
     await page.locator(".tb-hit").filter({hasText:"第 2 页"}).first().click();
     await view(2).waitFor();await page.locator(".tb-page mark").first().waitFor();
     if(ext==="docx"){
       await click("摘录 / 提问");await click("创建笔记草稿");await click("保存笔记");
       await btn(/回到资料原文/).waitFor();await shot("08 引用回跳");
       await click("学习资料");await click("上一页");await view(1).waitFor();
       await click("知识笔记");await page.locator(".kn-list b").filter({hasText:"换成栈"}).first().click();
       await click(/回到资料原文/);await view(2).waitFor();await page.locator(".tb-page mark").first().waitFor();
     }
     if(ext==="epub"){
       await click("上一页");await view(1).waitFor();
       const ink=page.locator(".tb-ink"),strokes=ink.locator("path");
       const draw=async(tool,points)=>{
         await click(tool);const box=await ink.boundingBox();
         for(const [i,[x,y]] of points.entries()){
           await page.mouse.move(box.x+box.width*x,box.y+box.height*y,{steps:i?8:1});
           if(!i)await page.mouse.down();
         }
         await page.mouse.up();await page.locator(".tb-ink-bar small").filter({hasText:"已保存"}).waitFor();
       };
       await draw("荧光笔",[[.081,.129],[.31,.129]]);
       await click("画笔");
       const session=await page.context().newCDPSession(page);
       const box=await ink.boundingBox();
       await ink.evaluate(el=>el.addEventListener("pointerdown",e=>el.dataset.tool=e.pointerType,{once:true}));
       for(const [type,x,y] of [["mousePressed",.43,.15],["mouseMoved",.45,.17],["mouseMoved",.49,.12],["mouseReleased",.49,.12]]){
         await session.send("Input.dispatchMouseEvent",{type,pointerType:"pen",button:"left",buttons:type==="mouseReleased"?0:1,
           x:box.x+box.width*x,y:box.y+box.height*y,force:type==="mouseReleased"?0:.6});
       }
       await session.detach();
       assert.equal(await ink.getAttribute("data-tool"),"pen");
       await page.locator(".tb-ink-bar small").filter({hasText:"已保存"}).waitFor();
       assert.equal(await strokes.count(),2);
       await draw("橡皮擦",[[.45,.17],[.46,.16]]);assert.equal(await strokes.count(),1);
       await click("撤销批注");assert.equal(await strokes.count(),2);await click("重做批注");assert.equal(await strokes.count(),1);await click("撤销批注");
       await click("荧光笔");await click("目录");await shot("09 课本批注");
       const before=await strokes.first().getAttribute("d");
       await click("放大");await page.getByText("125%",{exact:true}).waitFor();
       await click("下一页");await view(2).waitFor();assert.equal(await strokes.count(),0);
       await click("上一页");await strokes.nth(1).waitFor();
       await click("书架");await open();await page.locator(".tb-book").filter({hasText:"EPUB"}).click();
       await view(1).waitFor();
       const reopened=page.locator(".tb-ink path");
       await reopened.nth(1).waitFor();
       const restored=await reopened.first().getAttribute("d");
       assert.deepEqual(restored.match(/[ML][\d.]+/g),before.match(/[ML][\d.]+/g));
       const anchor=await reopened.first().evaluate(el=>{
         const line=el.getBoundingClientRect(),paper=el.closest(".tb-page").getBoundingClientRect();
         return [(line.x-paper.x)/paper.width,(line.y-paper.y)/paper.height];
       });
       assert.ok(Math.abs(anchor[0]-.081)<.005&&Math.abs(anchor[1]-.129)<.005);
     }
     await click("书架");assert.deepEqual(await readFile(join(library,"示例."+ext)),bytes);
   }
   await shot("10 多格式书架");
   console.log("Markdown、DOCX、EPUB 目录和检索、内嵌图、引用回跳和缺失处理、画笔、荧光笔、擦除、撤销重做及重启通过");
 }catch(e){
   if(page&&!page.isClosed()){
     console.error((await page.locator("body").innerText()).slice(-540));
     await shot("检查中");
   }
   throw e;
 }
});
