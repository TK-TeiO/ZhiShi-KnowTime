# 知时公共资料目录

[精选目录](catalog.json)只记录题库、计划书和笔记的公开元数据。资料存放在作者选择的公开仓库或其他 HTTPS 文件空间。下载者选择资料后，知时核对文件大小和 SHA-256，预览通过后可导入本机。空目录表示尚未收录资料。

## 作者投稿

1. 在知时选择一份资料并逐项查看分享预览。检查标题、署名、正文、答案、配图和截图角落，去掉私人信息。只发布可公开再分发的材料。
2. 上传到自己的公开仓库，或自行托管导出的原文件。尽量使用固定到某次提交的文件地址。公开托管从上传时就能被访问，请在上传前确认权限。每份不超过 16 MiB。
3. 填写署名、版本、简介和授权说明。在简介注明来源，在授权说明写清允许的用途。下载投稿 JSON 后，按[投稿步骤](submissions/README.md)发起审核。
4. 更新时使用新地址和新版本号，附上旧版 SHA-256 并说明要保留还是替换。撤回可在原投稿讨论中给出要下架的完整 SHA-256 和原因。

题库使用 `.zqb`，计划书使用 `.zplan`，笔记使用 `.znote`。直链应返回原文件，不能带凭据、显式端口、查询参数、页面片段或重定向。若使用其他公共存储，请先在知时试读。保管好自己的凭据，切勿将其提交到投稿中。

## 维护者审核

只在自己的可信基线分支运行仓库工具。先检查 PR 的文件清单，投稿只应新增一份 JSON。把该文件另存到仓库外的隔离目录，然后核对域名和资料来源，另存其指向的公开文件。不要运行投稿分支代码、脚本或附件。

在源码根目录使用项目既有依赖和 Node.js 22.15 或兼容版本。以下命令中的路径指向本机待审文件。先运行只读检查。

```sh
node --experimental-strip-types community/catalog.mjs check
node --experimental-strip-types community/catalog.mjs check ../review/item.json ../review/note.znote
```

工具在本地校验格式、元数据、实际字节数、摘要、资料类型、标题、分享字段及重复项。它不访问投稿地址，也不验证作者身份、下载可用性或再分发权。请另用隔离的知时预览全部内容和图片，人工核对署名、授权依据和隐私，检查来源是否可靠。若有争议，先不收录。

人工审核通过后录入。命令重新执行相同校验，只修改本地 `community/catalog.json`。请检查该文件的差异，按正常审核流程发布目录变更，在原 PR 标注处理结果并关闭。勿直接合并投稿分支或把待审文件留在主分支。

```sh
node --experimental-strip-types community/catalog.mjs add ../review/item.json ../review/note.znote
git diff -- community/catalog.json
```

### 下架与校验

下架时用完整的 64 位小写十六进制 SHA-256 替换下方占位符。重复地址或重复文件会被拒绝。下架只影响新版目录，作者托管的文件、公开历史和已下载副本仍可能留存。遇到隐私或授权问题时还需联系原作者处理托管文件。

```sh
node --experimental-strip-types community/catalog.mjs remove FULL_SHA256
node --experimental-strip-types community/catalog.mjs check
node --experimental-strip-types --test community/catalog.test.mjs
```

### 目录格式

[共享规则](schema.ts)同时用于客户端和维护者工具。目录固定为 `{"format":"zhishi-catalog","version":1,"items":[]}`，最多 1,000 项和 2 MiB。每份投稿是 `items` 中的单个对象，UTF-8 编码，最多 16 KiB。所有字段必填，文字为单行，前后无空白。

| 字段 | 含义 |
| --- | --- |
| kind | bank、plan 或 note |
| title | 与成品标题一致，最多 120 字符 |
| author | 公开署名，最多 80 字符 |
| description | 简介与来源，最多 500 字符 |
| license | 授权说明，最多 200 字符 |
| version | 资料版本字符串，最多 40 字符 |
| url | 按类型匹配扩展名的 HTTPS 直链，最多 2,048 字符 |
| bytes | 导出文件的实际字节数，正整数 |
| sha256 | 导出文件的完整 SHA-256，小写十六进制 |
