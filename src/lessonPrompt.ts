// Only the current request selects a teaching component. A question about
// an existing exercise should still receive an ordinary explanation.
export function lessonIntent(question:string){
  const q=question.normalize("NFKC").toLowerCase().trim();
  const s=q.replace(/\s+/g,"");
  if(/(?:只用|仅用|纯)文字|不要演示|无需交互/.test(s))return;
  const decline=/(?:不要|别|不用|无需|不想|不必)(?:再|给我|帮我|做|生成)*(?:出|考|测|自测|练习|题卡)/.test(s)||/\b(?:do not|don't|no) (?:quiz|test)\b/.test(q);
  if(!decline&&(
    /考考我|考我(?:一下|几|\d|[一二三四五六七八九十两]|$)|测测我|随堂测验$|^(?:请)?自测(?:一下)?[。!?]?$|(?:让我|我想|请|帮我)自测|自测一下|[，,。]自测$/.test(s)||
    /(?:^|[，,。!?:]|请|帮我|给我|再|继续|能否|可以|来)出(?:题|道|个|组|套)|(?<!算|求|指|写|找|推|提)出题(?:$|[。!?，,]|考|让|给)|用.{0,5}题(?:检查|测试|检验)|^自测[:，,]/.test(s)||
    /(?:出|来|给我|生成|设计|提供|编|做|安排)[^，,。!?]{0,18}(?:自测|测验|题卡)/.test(s)||
    /(?:(?<!算|求|指|写|找|推)出|来|给我|生成|编|设计)(?:[几两一二三四五六七八九十\d]+[道个组套]?|一些|个|道|一组)[^，,。!?]{0,22}题/.test(s)||
    /(?:用|给|要|来|生成|出|编)(?:点|一些)?(?:单选|多选|选择|填空|练习|变式)题/.test(s)||
    /\b(?:quiz me|test me|(?:create|give me|make|write) (?:a |an |some |\d+ )?(?:quiz|practice questions|multiple.choice questions))\b/.test(q)
  ))return "quiz";
  if(/(?:冒泡|(?:直接)?插入)排序|\b(?:bubble|insertion) sort\b/.test(q))return "sorting";
  if(/(?:绘|画|图像|图象|图形|图表|作图|演示|切线|切点|拖动|可视化|\b(?:plot|graph)\b)/.test(q)&&
    (/(?:[一二12]次函数|抛物线|线性函数|正比例函数|(?:y|f\(x\))=[^，,。!?]{0,24}x|x(?:\^\{?2|2))/.test(s)||
      /\b(?:quadratic|linear function|parabola)\b/.test(q)))return "function-plot";
}

const block="演示首行 ~~~zhishi-ui，中间仅一个严格 JSON 对象，末行单独 ~~~。标题不超过120字，不放脚本、HTML或链接。";
const guides={
  quiz:'只输出一张可作答题卡，示例 {"zhishi":1,"kind":"quiz","title":"随堂测验","items":[{"type":"single","question":"一加一是多少？","options":["一","二"],"correct":[1],"explanation":"两份一合起来是二。"}]}。按要求另拟1到10题，每题 question 最多600字，explanation 必填、最多800字。单选 single、多选 multiple 的 options 为2到8个不同选项，correct 是从0开始的正确选项下标数组，非空不重复，单选限1项。填空 blank 用 accepted 代替 options 和 correct，列出1到8个不同的可接受答案字符串，区分大小写。每项选项或填空答案最多120字。所有字符串非空，不含换行。答案与解析只写入正确答案字段和 explanation，题干、选项和标题不标记正确与否。',
  sorting:'冒泡或直接插入升序排序优先用 {"zhishi":1,"kind":"sorting","title":"排序演示","algorithm":"bubble","values":[3,1,3,2]}。冒泡用 bubble，直接插入用 insertion。values 是原始数组，2到16个 -9999 至 9999 的整数，由本机计算每步，不输出步骤。',
  "function-plot":'一、二次函数图像优先用 {"zhishi":1,"kind":"function-plot","title":"函数图像","a":1,"b":0,"c":0,"x":1}。对应 y=ax²+bx+c，一次函数 a 为0。a、b、c 必填，切点横坐标 x 默认1，均为 -10 至 10 的数，最多两位小数。',
};
export function lessonGuide(kind:keyof typeof guides){
  return "\n"+block+guides[kind]+(kind==="quiz"?"":"尊重用户的格式要求，普通解题不额外出题。按原题数据填写，举例要注明，不适用时用文字说明，禁止截断或改动条件。")+"\n";
}
