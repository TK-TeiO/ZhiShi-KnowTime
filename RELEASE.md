# 知时 v0.89.0

下载下方的 **ZhiShi-Windows-x64.zip**，解压后运行「知时.exe」。Windows x64，需要 WebView2，程序尚未签名。升级前退出并备份整个数据目录。可用同页的 SHA256SUMS 核对下载包。

## 本版变化

- 题集练习支持按需请求 AI 提示、翻译或讲解。发送前可核对题干和所选题图。
- 「查我的笔记」优先显示同一问中命中多个数值或公式的结果，方便核对分散在原题、推导和表格里的条件。
- 保存草稿时可复用未改动的大题库，减少重复写入题图。
- 披萨挑战移至 README，软件恢复原有示例。

**回退提醒**　旧程序无法读取 0.89.0 分表保存的大题库。回退时请保留新程序和完整的新库，用原版本单独打开升级前的备份，避免旧程序写入新库。

## 学习功能

- 在「学习资料」读教材，框选原图，用 Windows 本机识别和逐行校对。双栏可以手动划分，公式请对照原图。
- 在「共享资料」分别下载计划书、笔记和题库。可先预览，再决定是否导入。
- 在「总结回顾」查看阅读、练习和模拟用时，重叠时间只计一次。自动更新排行榜尚未上线。
- 便携版内置 24 款桌宠。语音包按需安装。在线问答请自行配置服务。

## 一起来试

任选一项，告诉我们哪一步最费解，或者你顺利完成了什么。

1. **刚开始用**　先在 [README 中猜一猜](https://github.com/TK-TeiO/ZhiShi-KnowTime/blob/v0.89.0/README.md#披萨挑战)，展开答案，再试试第二问。软件内可从「学习资料 → 题库」试做自编题，打开 AI 辅助并检查发送预览，可不发送直接取消。
2. **有一节自习时间**　按[咖啡馆示例](https://github.com/TK-TeiO/ZhiShi-KnowTime/blob/v0.89.0/README.md#咖啡馆排队实验)导入三份自编资料，试做五题。你能解释为什么两种制作顺序的平均等待时间不同吗？
3. **常读双栏教材**　用自编两栏页面，手动分栏、勾选两行存为笔记。重开后核对文字顺序、完整选区图和回原文的位置。
4. **从源码运行测试**　按 [构建检查与测试](https://github.com/TK-TeiO/ZhiShi-KnowTime/blob/v0.89.0/README.md#构建检查与测试)配置环境后运行 `npm run test:unit`，核对发现的文件数和通过的用例数。

[反馈试用体验](https://github.com/TK-TeiO/ZhiShi-KnowTime/issues/new?template=experience.md) · [介绍原创计划书、笔记或题库](https://github.com/TK-TeiO/ZhiShi-KnowTime/issues/new?template=materials.md) · [投稿指南](https://github.com/TK-TeiO/ZhiShi-KnowTime/blob/v0.89.0/community/submissions/README.md)

只分享原创或已获授权公开分发的内容。请勿上传原教材、原卷、私人学习记录或密钥。
