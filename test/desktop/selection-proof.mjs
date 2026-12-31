// A locally drawn page with no text layer. Windows OCR is real, no model service.
import {strict as assert} from "node:assert";
import {cp,mkdir,writeFile} from "node:fs/promises";
import {resolve,join} from "node:path";
import {desktop} from "./desktop.mjs";
import {fixture} from "../integration/flow.mjs";
import {setTimeout as wait} from "node:timers/promises";

const expected=["自编例题 计算机组成原理","页大小为 4096 字节","64 + 128 = 192","2¹⁰ × 4 = 4096","x² + y² = 25","3.5 ÷ 0.5 = 7","a₁ + a₂ ≤ 16"];
const columns=process.argv.includes("--columns");
const heading=columns?"双栏校对":"选区校对";
const out=resolve("测试输出",heading,new Date().toISOString().replace(/\D/g,""));
await mkdir(out,{recursive:true});
const keep=process.argv.includes("--keep-example");
async function paper(p){
  const jpeg=await p.evaluate(({lines,columns})=>{
    const c=document.createElement("canvas");c.width=1400;c.height=1200;
    const g=c.getContext("2d");
    g.fillStyle="white";g.fillRect(0,0,c.width,c.height);
    g.fillStyle="#172b39";
    lines.forEach((line,i)=>{
      g.font=columns?'37px "Microsoft YaHei"':i<2?'50px "Microsoft YaHei"':'56px "Cambria Math", serif';
      g.fillText(line,125,120+i*95);
    });
    if(columns){
      ["自编例题  存储容量","有 32 个页面","每页 4096 字节","总容量是多少？","请写出计算过程"].forEach((line,i)=>g.fillText(line,770,120+i*95));
    }
    g.font='38px "Microsoft YaHei"';g.fillText("未选区域 987654321",125,1050);
    return c.toDataURL("image/jpeg",.97).split(",")[1];
  },{lines:expected,columns});
  const bytes=Buffer.from(jpeg,"base64").toString("latin1");
  const paint="q 700 0 0 600 0 0 cm /Scan Do Q";
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 700 600] /Resources << /XObject << /Scan 5 0 R >> >> /Contents 4 0 R >>",
    "<< /Length "+paint.length+" >>\nstream\n"+paint+"\nendstream",
    "<< /Type /XObject /Subtype /Image /Filter /DCTDecode /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width 1400 /Height 1200 /Length "+bytes.length+" >>\nstream\n"+bytes+"\nendstream"
  ];
  let pdf="%PDF-1.5\n",xref="0000000000 65535 f \n";
  objects.forEach((obj,i)=>{xref+=String(pdf.length).padStart(10,"0")+" 00000 n \n";pdf+=(i+1)+" 0 obj\n"+obj+"\nendobj\n"});
  return Buffer.from(pdf+"xref\n0 6\n"+xref+"trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n"+pdf.length+"\n%%EOF","latin1");
}
const normalize=s=>s.replace(/\s/g,"");
const result={expected,checks:[]};
// Keep the test oracle independent of the reference saved by the application.
const target={x:.04,y:.018,w:.82,h:.608};
const neighbor={x:.53,y:.04,w:.32,h:.18};
function checkArea(actual,expected,label){
  assert.ok(actual,label+" 缺少选区");
  for(const key of ["x","y","w","h"]){
    // Allow rounding of both pointer events and the CSS box on the test page.
    assert.ok(Math.abs(actual[key]-expected[key])<.005,
      label+" 的 "+key+" 不符，实际 "+actual[key]+"，预期 "+expected[key]);
  }
}
try{
  await desktop(resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe"),fixture(),async(start,read,dir)=>{
    let p;
    const click=name=>p.getByRole(name.startsWith("选取第 ")?"checkbox":"button",{name,exact:true}).first().click();
    const shot=name=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
    const saved=async check=>{
      for(let i=0;i<75;i++){if(check(read()))return;await wait(100)}
      assert.fail("未找到已保存的虚构记录");
    };
    const enter=async()=>{
      p=await start();p.setDefaultTimeout(12000);
      await p.locator(".growth-strip").waitFor();await p.context().setOffline(true);await click("学习资料");
    };
    await enter();
    const pdf=await paper(p);
    await writeFile(join(dir,"408 体验样书.pdf"),pdf);
    await writeFile(join(out,"自编扫描页.pdf"),pdf);
    await click("导入资料");
    const crop=async({x,y,w,h}=target)=>{
      await p.locator(".tb-page canvas[aria-label='PDF 第 1 页']").waitFor();
      await click("框选摘录");
      const layer=p.locator(".tb-select");
      await layer.evaluate(el=>el.scrollIntoView({block:"start"}));
      const box=await layer.boundingBox();
      await p.mouse.move(box.x+x*box.width,box.y+y*box.height);
      await p.mouse.down();await p.mouse.move(box.x+(x+w)*box.width,box.y+(y+h)*box.height,{steps:6});await p.mouse.up();
      await p.getByAltText("框选原图",{exact:true}).waitFor();
    };
    const returnToSource=async(entry,area)=>{
      const refs=entry.document.bookRefs;
      assert.equal(refs?.length,1);
      assert.equal(refs[0].page,1);
      checkArea(refs[0].area,area,"保存的原文引用");
      await p.getByRole("button",{name:/回到资料原文/}).first().click();
      const canvas=p.locator(".tb-page canvas[aria-label='PDF 第 1 页']");
      await canvas.waitFor();
      const region=p.locator(".tb-page .tb-region");
      await region.waitFor();
      const actual=await region.evaluate(el=>{
        const r=el.getBoundingClientRect(),page=el.parentElement.querySelector("canvas").getBoundingClientRect();
        return {x:(r.x-page.x)/page.width,y:(r.y-page.y)/page.height,w:r.width/page.width,h:r.height/page.height};
      });
      checkArea(actual,area,"回跳高亮");
      (result.regions??=[]).push({expected:area,saved:refs[0].area,actual});
    };
    await crop();
    const original=await p.getByAltText("框选原图",{exact:true}).getAttribute("src");
    const excerpt=p.getByLabel("教材摘录",{exact:true});
    const proof=p.getByRole("dialog",{name:"核对识别文字"});
    const fields=proof.locator(".proof-row textarea");
    const review=async()=>{
      await click("用 Windows 识别选区");
      await proof.waitFor();
      await proof.locator(".proof-row textarea,[role=alert]").first().waitFor({timeout:20000});
      if(!await fields.count())throw Error(await proof.innerText());
    };
    try{
      if(columns){
        await review();
        await fields.first().fill("保留原稿");await click("选取第 1 行");
        await click("手动分栏");
        const range=proof.getByRole("slider",{name:"分栏位置"});
        await range.press("ArrowRight");await range.press("ArrowRight");
        assert.equal(await range.inputValue(),"52");
        assert.ok(await btnDisabled(proof,"写入摘录"));
        await shot("01 分栏预览");
        await click("分栏识别");
        await proof.locator(".proof-row").filter({hasText:"右栏"}).first().waitFor();
        const labels=await proof.locator(".proof-row label").allTextContents();
        const left=labels.findIndex(s=>s.startsWith("右栏"));
        assert.ok(left>=2&&labels.length-left>=2);
        assert.ok(labels.slice(0,left).every(s=>s.startsWith("左栏")));
        assert.ok(labels.slice(left).every(s=>s.startsWith("右栏")));
        const values=await fields.evaluateAll(list=>list.map(n=>n.value));
        result.left=values.slice(0,left);result.right=values.slice(left);
        assert.match(normalize(result.left.join("")),/128/);
        assert.match(normalize(result.right.join("")),/32/);
        assert.doesNotMatch(normalize(result.right.join("")),/128|987654321/);
        const region=proof.locator(".proof-highlight");
        const x=()=>region.evaluate(el=>parseFloat(el.style.left));
        assert.ok(await x()<52);
        await click("定位第 "+(left+1)+" 行");
        assert.ok(await x()>52);
        assert.ok(await fields.nth(left).evaluate(el=>el===document.activeElement));
        await shot("02 原图定位");
        await click("放大原图");assert.ok(await x()>52);await click("适应宽度");
        await click("取消全选");await click("选取第 1 行");await click("选取第 "+(left+1)+" 行");
        const title="虚构示例 · 双栏教材校对";
        const question="每页 4096 字节",more="有 32 个页面，总容量是多少？";
        await fields.first().fill(question);await fields.nth(left).fill(more);
        await click("调整分栏");await range.press("End");await proof.getByRole("button",{name:"取消",exact:true}).click();
        assert.equal(await fields.nth(left).inputValue(),more);
        await click("整块");assert.equal(await fields.first().inputValue(),"保留原稿");
        assert.ok(!await proof.getByLabel("选取第 1 行",{exact:true}).isChecked());
        await click("手动分栏");assert.equal(await range.inputValue(),"52");
        await click("查看分栏结果");assert.equal(await fields.first().inputValue(),question);
        await shot("03 选取两行");
        await click("写入摘录");assert.equal(await excerpt.inputValue(),question+"\n"+more);
        assert.equal(await p.getByAltText("框选原图",{exact:true}).getAttribute("src"),original);
        result.checks.push("52% 分栏、左右顺序、原图双向定位、缩放、取消调整、整块和分栏各自保留修改与勾选");
        await p.getByLabel("摘录标题").fill(title);
        await click("创建笔记草稿");await click("保存笔记");
        const note=d=>d.notes.find(n=>n.document?.title===title);
        await saved(d=>!!note(d));
        // A second crop of the same page catches an implementation that always
        // restores the most recent area instead of the selected note's source.
        await returnToSource(note(read()),target);
        await crop(neighbor);
        const otherTitle="虚构示例 · 同页右上角";
        await p.getByLabel("摘录标题").fill(otherTitle);
        await click("创建笔记草稿");await click("保存笔记");
        const other=d=>d.notes.find(n=>n.document?.title===otherTitle);
        await saved(d=>!!other(d));
        await enter();await click("知识笔记");await p.locator(".kn-list b").filter({hasText:title}).first().click();
        assert.equal(other(read()).document.bookRefs[0].id,note(read()).document.bookRefs[0].id);
        assert.ok(note(read()).text.includes(question)&&note(read()).text.includes(more));
        assert.ok(Object.values(note(read()).document.assets).includes(original));
        await shot("04 重开笔记");
        await returnToSource(note(read()),target);
        await shot("05 重开回双栏");
        await click("知识笔记");await p.locator(".kn-list b").filter({hasText:otherTitle}).first().click();
        await returnToSource(other(read()),neighbor);
        await shot("06 同页右上角");
        result.checks.push("合并选中行、保留完整原图、重开后同页两处摘录分别核对引用和高亮坐标");
      }else{
      await excerpt.fill("之前的摘录");
      await review();
      const actual=await fields.evaluateAll(list=>list.map(n=>n.value));
      result.actual=actual;
      result.matches=expected.map(s=>actual.some(row=>normalize(row)===normalize(s)));
      console.log(JSON.stringify({actual,matches:result.matches}));
      assert.ok(actual.length>=2);
      assert.ok(!normalize(actual.join("")).includes("987654321"));
      await click("手动分栏");
      await proof.getByRole("slider",{name:"分栏位置"}).press("End");
      await click("分栏识别");
      await proof.getByRole("alert").filter({hasText:"右栏未识别到文字"}).waitFor();
      await click("整块");assert.equal(await fields.first().inputValue(),actual[0]);
      result.checks.push("空白右栏提示与返回整块");
      await fields.nth(1).focus();
      await shot("01 识别结果");
      const first=await proof.locator(".proof-highlight").getAttribute("style");
      await fields.last().focus();
      assert.notEqual(await proof.locator(".proof-highlight").getAttribute("style"),first);
      await click("放大原图");await click("适应宽度");
      const formula=fields.nth(Math.min(3,actual.length-1));
      await formula.fill("210 × 4 = 4096");
      const select=async(a,b)=>formula.evaluate((el,[start,end])=>{el.focus();el.setSelectionRange(start,end)},[a,b]);
      await select(1,3);await click("上标");assert.equal(await formula.inputValue(),expected[3]);
      await select(1,3);await click("下标");assert.equal(await formula.inputValue(),"2₁₀ × 4 = 4096");
      await select(1,3);await click("普通");assert.equal(await formula.inputValue(),"210 × 4 = 4096");
      await select(4,5);await click("≤");assert.equal(await formula.inputValue(),"210 ≤ 4 = 4096");
      await select(4,5);await click("上标");
      assert.equal(await formula.inputValue(),"210 ≤ 4 = 4096");
      result.checks.push("上下标、还原数字、替换符号、非数字不改写");
      await click("取消全选");assert.ok(await btnDisabled(proof,"追加到摘录"));
      await click("全选");await fields.first().fill("临时校正");
      await click("恢复第 1 行");assert.equal(await fields.first().inputValue(),actual[0]);
      await click("忽略");assert.equal(await excerpt.inputValue(),"之前的摘录");
      result.checks.push("选区边界、原图定位、缩放、全选、恢复单行与忽略");
      await review();
      await click("取消全选");await click("选取第 1 行");
      await fields.first().fill("字".repeat(6001));assert.ok(await btnDisabled(proof,"替换摘录文字"));
      await fields.first().fill("字".repeat(5999));assert.ok(await btnDisabled(proof,"追加到摘录"));
      assert.ok(!await btnDisabled(proof,"替换摘录文字"));
      await fields.first().fill(expected[3]);await click("追加到摘录");
      assert.equal(await excerpt.inputValue(),"之前的摘录\n"+expected[3]);
      await click("撤销识别文字");assert.equal(await excerpt.inputValue(),"之前的摘录");
      result.checks.push("6000 字边界、追加与撤销");
      await review();await click("取消全选");
      for(const i of [0,1]){
        await click("选取第 "+(i+1)+" 行");await fields.nth(i).fill(expected[i]);
      }
      if(actual.length>3){
        await click("选取第 4 行");await fields.nth(3).fill("210 × 4 = 4096");
        await select(1,3);await click("上标");assert.equal(await fields.nth(3).inputValue(),expected[3]);
      }else await fields.nth(1).fill(expected[1]+"\n"+expected[3]);
      await shot("02 逐行校正");
      await click("替换摘录文字");
      const corrected=[expected[0],expected[1],expected[3]].join("\n");
      assert.equal(await excerpt.inputValue(),corrected);
      await click("合为一题加入题库草稿");
      await saved(d=>d.bankDraft?.bank.questions[0]?.question===corrected);
      const q=read().bankDraft.bank.questions[0];
      assert.equal(q.picture,original);checkArea(q.source.area,target,"题库草稿");
      await crop();await review();await click("取消全选");await click("选取第 1 行");
      await fields.first().fill(corrected);
      await click("写入摘录");
      const title="虚构示例 · 页大小与指数";
      await p.getByLabel("摘录标题").fill(title);
      await click("创建笔记草稿");await click("保存笔记");
      const note=d=>d.notes.find(n=>n.document?.title===title);
      await saved(d=>!!note(d));
      assert.ok(note(read()).text.includes(expected[3]));
      assert.ok(Object.values(note(read()).document.assets).includes(original));
      await enter();await click("题库");await click("继续整理");
      await p.getByLabel("题库名称").waitFor();
      assert.equal(read().bankDraft.bank.questions[0].question,corrected);
      await click("知识笔记");await p.locator(".kn-list b").filter({hasText:title}).first().click();
      await returnToSource(note(read()),target);
      await shot("03 重开回原图");
      await click("识别本页");await p.getByRole("button",{name:"重新识别",exact:true}).waitFor({timeout:20000});
      result.checks.push("题库和笔记保存校正结果与完整选区图片、重开回原页、整页 OCR");
      }
      if(keep){
        await click("书架");await click("备份与迁移");await click("选择文件夹");
        await p.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:25000});
        await cp(join(dir,"知时学习迁移副本"),join(out,"独立体验"),{recursive:true,force:false,errorOnExist:true});
      }
      result.passed=true;
    }catch(e){await shot("定位问题");throw e}
  });
}finally{
  console.log("测试输出/"+heading+"/"+out.split(/[\\/]/).at(-1));
  await writeFile(join(out,"实测.json"),JSON.stringify(result,null,2));
}
console.log("selection-proof-ok "+JSON.stringify({columns,path:heading+"/"+out.split(/[\\/]/).at(-1),regions:result.regions.length}));
function btnDisabled(scope,name){return scope.getByRole("button",{name,exact:true}).isDisabled()}
