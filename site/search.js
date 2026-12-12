// Offline search for the local catalog. No network request or account is needed.
(() => {
  'use strict';
  const normalize = text => String(text ?? '').normalize('NFKC').toLowerCase().trim();
  const phrase = text => normalize(text).replace(/[^\p{L}\p{N}+#]+/gu, ' ').replace(/\s+/g, ' ').trim();
  // Fold spacing and colloquial variants before segmentation and phrase matching.
  // Keep the original query for exact names, repositories and file links.
  const taskWording = text => text
    .replace(/([\p{Script=Han}])\s+(?=\p{Script=Han})/gu,'$1')
    .replace(/(?:咋|如何)(?:样)?生成的/g,'怎么生成的')
    .replace(/(?:影片|片子|小视频|视屏)/g,'视频')
    .replace(/(?:游系|游戯|游戏)策[话划]/g,'游戏策划')
    .replace(/咒语/g,'提示词')
    .replace(/(?:不像人写|像平时说话|像真人写|全是套话)/g,'去ai味')
    .replace(/(?:嗯+[啊呃]+|口头语|说错的地方)/g,'口头禅')
    .replace(/(?:去(?:掉|除)?|消除|降低|减少|改掉|淡化)\s*(?:ai|机器|人机)\s*(?:味道?|感|腔|痕迹)/g,'去ai味')
    .replace(/(?:能改的|还能改的|可改的|可以修改的|能修改的|可二次编辑的)/g,'可编辑的');
  const hasHan = text => /\p{Script=Han}/u.test(text);
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : null;
  const stop = new Set(('我 我们 给 帮 帮我 我想 我想要 想 要 想要 需要 有无 有没有 有 能 能够 可以 可否 怎么 怎样 如何 想找 找 找个 找一个 搜搜 搜索 找到 推荐 适合 工具 技能 功能 的 地 得 一些 一下 一款 一个 一种 有关 相关 进行 使用 通过 一个 用 做 把 从 里 去 让 想请 帮忙 请 请问 帮助 自己 这个 那个 并且 根据 内容 东西 很 好 更好 做成 有点 直接 输出 输入 的话 任务 工作 需要 想要 自动 帮我 能帮 看看 查一下 请帮我 i want need please can you find suggest recommend a an to me the some with that for on of and skill skills tool tools').split(' '));
  const generic = new Set('生成 制作 设计 创建 分析 处理 自动化 自动 模型 内容 资料 数据 文字 文本 方案 问题 编辑 修改 调整 操作 使用 流程 检查 整理 输出 结构 结果 支持 工具 产品 程序 系统 代码 实现 指导 知道 用户 真实 详细 任务 方式 材料 工作 项目 统计 produce make create generate design model automatic automation analysis edit process content data workflow text project user product implementation'.split(' '));
  const framing = new Set('手上 手里 手头 已有 现有 目前 现在 如果 有没有 能不能 拿到 弄成 变成 做成 方便 后续 一份 几个 每个 每次 可以 仍然 回头 自己 看懂 看看 看起来 怎么办 这个 东西 物件 一段 一张 几张 每一 一套 一遍 一次 之一 只有 之后 再做 想知道 老板 同事 市面 上面 对应 合适 具体 需要 希望 还是 有点 好看的 时候 看完 一些 清晰 好用 最近 而且 然后 跟着 手法 经常 直接 能看 能够 把 给到 给个 长期 专业 变得 别人 冗长 散落 手里 乱七八糟 有条理'.split(' '));
  const platforms = new Set('blender godot unity ue5 figma photoshop obsidian notion lark feishu 飞书 excel ppt powerpoint pdf kling runway seedance remotion'.split(' '));
  const aliases = [
    ['飞书','feishu','lark'], ['画板','白板','whiteboard'], ['流程图','flowchart','flow diagram'],
    ['架构图','architecture diagram'], ['思维导图','mind map','mindmap'], ['图表','charts','chart','数据可视化','可视化'],
    ['网页','网站','web','website','frontend','前端'], ['视觉设计','界面','ui','ux','interface'],
    ['演示文稿','幻灯片','ppt','pptx','slides','presentation'], ['表格','excel','xlsx','spreadsheet'],
    ['文档','word','docx','document'], ['数据表','数据库','database','schema'],
    ['三维','3d'], ['渲染','render','rendering'], ['材质','material','materials'], ['模型','model','modeling','modelling','建模'],
    ['游戏','game','games'], ['虚幻','unreal','ue5'], ['动画','animation','动效'],
    ['游戏策划','游戏设计','玩法设计','game design','game mechanics'], ['玩法','游戏机制','gameplay','mechanics'],
    ['字幕','caption','captions','subtitle','subtitles'], ['转写','转录','transcript','transcription'],
    ['配音','旁白','tts','voiceover','voice over','text to speech'], ['视频','video'], ['剪辑','剪视频','video editing','video editor'],
    ['音频','audio'], ['绘本','picture book'], ['插画','配图','illustration','illustrations'], ['封面','cover'], ['海报','poster'],
    ['文字识别','ocr'], ['图片','图像','image','images'], ['翻译','translate','translation'],
    ['写作','writing','writer'], ['润色','rewrite','polish'], ['去ai味','去机器味','humanizer','自然表达'],
    ['文章','article'], ['摘要','提炼','总结','总结要点','summarize','summary'], ['会议纪要','meeting notes','meeting minutes'],
    ['记笔记','笔记','notes','notetaking'], ['文献','论文','paper','literature'], ['检索','retrieval','search'],
    ['自动化','automation','automate'], ['工作流','workflow','workflows'], ['定时','cron','schedule','scheduler'],
    ['浏览器','browser','playwright'], ['测试','test','testing','tests'], ['部署','deploy','deployment','发布上线'],
    ['调试','排错','报错','debug','debugging'], ['设计稿','mockup','prototype','原型'], ['需求文档','产品需求','prd'],
    ['简历','resume','résumé'], ['面试','interview'], ['图标','icon','icons'], ['整理数据','数据清洗','data cleaning'],
    ['提示词','提示语','prompt','prompts'], ['角色','character'], ['分镜','storyboard','shots'], ['表单','form'],
    ['知识库','知识管理','knowledge base'], ['报告','report','reports'], ['日历','calendar'], ['预算','budget','budgeting'],
    ['财务','financial','finance'], ['预测','forecast','forecasting'], ['地图','map','gis'], ['天气','weather'],
    ['会议','开会','会后','meeting'], ['纪要','会议小结','会议摘要','meeting summary'],
    ['行动项','待办','后续行动','行动清单','责任人','负责人','action items','next steps'],
    ['录音','语音','音频文件','音频','audio','recording','speech'], ['听写','音转文','语音转文字','转写','转录','transcribe','speech to text','transcript'],
    ['可继续编辑','可编辑','可修改','还能改','可以改','继续修改','还能调','接着改','能继续改','可二次编辑','editable','edit existing'],
    ['演示稿','演示文稿','幻灯片','ppt','pptx','slides','presentation','powerpoint'],
    ['汇报','汇报稿','presentation','方案汇报','路演'], ['销售表','销售报表','sales report','销售数据'],
    ['统计趋势','趋势分析','数据分析','trend analysis','analyze trends','data analysis'],
    ['资料库','知识库','个人知识库','知识管理','knowledge base','wiki'], ['回查','检索','查找','搜索','retrieve','retrieval'],
    ['像机器人','机器味','去机器味','去ai味','humanizer','模板化表达','套话','自然表达','机器人腔'],
    ['拍摄片段','成片','短片','参考片','视频','footage','video'], ['镜头','运镜','景别','分镜','shot','camera movement','storyboard'],
    ['咒语','提示词','提示语','prompt','prompts'],
    ['口播','口述','解说','spoken audio','dialogue','talking head'], ['废话','口误','口头禅','卡顿','停顿','filler words','pauses'],
    ['裁剪','剪掉','删减','剪辑','视频剪辑','video editing','trim','cut'],
    ['加字幕','加字','字幕','subtitles','captions','caption'],
    ['官网','产品官网','企业官网','网站','站点','website','homepage'], ['视觉效果','质感','好看','美化','界面设计','视觉设计','web design'],
    ['按钮反馈','微交互','交互动效','页面切换','状态过渡','microinteraction','page transition','motion design'],
    ['参考图','做图参考','概念图','图生','参考图片','reference image','concept art'],
    ['照片','图片','图像','参考图','概念图','image','photo','picture'],
    ['还原','复刻','复现','实现前端','截图转代码','image to code','rebuild','recreate'],
    ['立体物件','立体模型','立体','三维','3d','3d asset','3d model'], ['可旋转','旋转查看','旋转浏览','交互查看','3d viewer','orbit controls'],
    ['游戏关卡','关卡','地图关卡','level design','game levels'], ['定位故障','查错','报错','排错','失败','错误日志','debug','debugging'],
    ['软件逆向分析','软件逆向','逆向工程','逆向一切','逆向','反编译','reverse engineering','reverse engineer','decompile'],
    ['网页测试','浏览器测试','用户流程','端到端测试','实测网站','测试流程','模拟操作','跑一遍','跑一下','浏览器操作','browser testing','end to end testing','playwright'],
    ['登录流程','登录','登陆','sign in','login','sign-in'], ['抽取','抠出','取出来','提取','抽取文字','extract','extraction'],
    ['同类产品','类似的产品','类似产品','同行产品','竞品','竞对','竞争对手','竞品分析','competitive landscape','competitor analysis'],
    ['价格','报价','定价','price','pricing'], ['卖点','价值主张','产品特点','selling points','value proposition'],
    ['产品需求','产品需求文档','开发规范','开发需求','prd','requirements document'],
    ['工作经历','项目经历','履历','简历','resume','résumé'], ['投递','求职','岗位','应聘','job application'],
    ['模拟面试','面试模拟','面试练习','面试','mock interview','interview practice','interview'],
    ['行业','业态','赛道','产业','industry','sector'],
    ['前景','行业趋势','走向','走势','未来走势','趋势分析','market trend','outlook','forecast']
  ];
  const equivalents = new Map();
  for (const group of aliases) for (const term of group) {
    const key = phrase(term);
    equivalents.set(key, [...new Set([...(equivalents.get(key) || []), ...group.map(phrase)])]);
  }
  const compoundHan = new RegExp([...equivalents.keys()].filter(t=>/^[\p{Script=Han}]{2,}$/u.test(t))
    .sort((a,b)=>b.length-a.length).join('|'), 'gu');
  const trimFrame = value => value
    .replace(/^(?:(?:你好|麻烦|请问|请|帮我|我想要|我需要|我想|想要|想找|需要|有没有|我|要|给我|希望|想|查找|搜索|推荐|一些|一个|一款|能帮我|能不能|可以|找个|找|做个|做|进行|学学|学习|用于|关于)\s*)+/,'')
    .replace(/(?:相关的?(?:skill|工具)|的?(?:skill|工具|技能)|相关|方面|一下|吧|吗|呢|的)+$/,'').trim();
  // Curated associations match both intent and evidence in the candidate itself.
  const tasks = [
    // Ordered stages operate on the advertised deliverable, not incidental
    // mentions in source text. A direct converter outranks the two individual
    // steps. Both steps are useful even if each names just one file format.
    { id:'pdf-to-sheet', request:/pdf\s*(?:to|2)?\s*(?:excel|xlsx|csv|工作簿|电子表格)|pdf.{0,30}(?:转|导出|整理|保存|做成|提取|取出|生成|变成|放到|录入|写入|到).{0,12}(?:excel|xlsx|csv|工作簿|表格)/,
      stages:[
        /pdf.{0,10}(?:转换?|导出|提取|to|2)\s*[成为到]?\s*(?:excel|xlsx|csv|工作簿)/,
        /(?:pdf.{0,16}(?:取表|提取.{0,8}表格|可复制文字和表格)|extract.{0,10}tables? from pdf)/,
        /(?:xlsx|excel).{0,32}(?:工作簿|公式|新建|创建|可计算)|(?:创建|新建|整理).{0,3}(?:excel|xlsx|工作簿)/
      ] },
    { id:'level-design', request:/关卡(?:设计|策划|机制|布局|难度|节奏)|(?:设计|想|规划|做|搭建|制作|出一套|出几|构思).{0,12}关卡|^(?:游戏)?关卡$|level design/,
      stages:[/^(?:level design|game level design)\b|(?:设计|规划).{0,8}关卡|关卡.{0,8}(?:节奏|布局|设计方案)/,
        /^game design\b|(?:游戏|玩法)设计文档/,/三维关卡|3d levels|关卡搭建/,/^brainstorming .*把需求聊成明确方案/] },
    { id:'game-design-document', request:/游戏.{0,6}(?:策划书|策划案|设计文档|策划文档)|\bgdd\b|game design doc/,
      stages:[/游戏.{0,5}(?:策划书|策划案|设计文档|策划文档)|game design doc/,/^game design\b|玩法设计/] },
    { id:'game-design', request:/游戏策划|玩法(?:设计|构思|创意|规则|机制)|(?:设计|构思|想(?:个|一|几|点)|策划|创意|好玩).{0,12}(?:游戏|玩法)|游戏.{0,10}(?:创意|点子|玩法|机制|核心循环|怎么玩|怎么设计|没(?:有)?(?:想法|思路|灵感))|^(?:游戏设计|玩法|游戏机制|游戏创意)$|game (?:design|ideas?|mechanics)/,
      exclude:/实现|脚本|配置|蓝图|代码|美术|音效|界面|人物|角色|引擎|原型|素材|宣传|广告|海报|联机|测试|动画|网站|建模|教程/,
      stages:[/^game design(?! doc)\b|(?:设计|构思|规划).{0,6}(?:游戏玩法|游戏机制|玩法循环|核心循环)|游戏玩法设计/,
        /^game design doc|游戏策划案|游戏设计文档/,/^level design\b|关卡设计方案/,
        /^brainstorming .*把需求聊成明确方案/,/梳理核心玩法|设计玩法和脚本/] },
    { id:'web-game', request:[/网页|web\b|浏览器|h5|html5|在线小游戏|线上小游戏|点开.{0,4}就能玩/,/游戏|game/], exclude:/素材|配音|广告|测试|音效|关卡设计|玩法设计/,
      stages:[/可玩的.{0,10}网页游戏|做网页.{0,8}游戏|浏览器.{0,8}游戏|浏览器.{0,8}玩的.{0,8}游戏|(?:web|browser) games?\b/,
        /(?:phaser|three js|html5|webgl).{0,22}(?:游戏|game)/] },
    { id:'scan-text', request:[/扫描|扫(?:成|描|出来|给)|纸质|(?:手机|相机)拍|图片|照片|截图|图里|图中|ocr/,
        /扫描件?识别|识别.{0,6}(?:文字|文本|字|扫描件)|ocr|分辨.{0,8}字|选.{0,3}字|框不住字|(?:抠|抽|提取|扒).{0,5}(?:字|文本)|字.{0,5}(?:抠|抽|扒)|(?:文字|字).{0,10}(?:复制|查找|搜索|检索)|转.{0,5}(?:文字|文本)|(?:可|全文)(?:搜索|检索)/],
      evidence:/\bocr\b|扫描.{0,10}(?:识别|文字)|识别.{0,10}(?:扫描|图像文字)|图片转(?:文字|文本)/, names:['pdf'] },
    { id:'sheet-cleanup', request:[/excel|xlsx|csv|工作簿|工作表|表格|(?:订单|销售|预算|明细|客户|库存|电子|这张|那张|几张|张)表|表[中里内]|重复[的]?行|合.{0,5}一张表|拼.{0,5}一张表/,
        /去重|重复.{0,8}(?:去掉|留一|删|只留|清|剔除|合成)|(?:去掉|删|清掉|剔除|移除).{0,8}重复|(?:同个|同一|相同).{0,8}(?:编号|订单号|记录).{0,10}(?:留|删)|(?:每个?|按).{0,8}(?:编号|订单号|单号|手机号|客户|用户|邮箱|记录|条码|商品).{0,10}(?:保?留|出现|算|记)(?:一|1)(?:条|次|行|份|个)|合并|汇总|合到|[拼叠].{0,6}(?:一起|一张|一份)|归.{0,5}一份|清洗|清理/],
      evidence:/\b(?:xlsx|spreadsheet)\b|(?:excel|表格|工作簿).{0,18}(?:清理|清洗|合并|汇总|去重)|(?:清理|清洗|合并|汇总|去重).{0,12}(?:表格|工作表|数据)/, names:['xlsx'] },
    { id:'word-revisions', request:[/\bword\b|\bdocx\b|合同|文档/,
        /修订|批注|留痕|审阅模式|(?:接受|拒绝).{0,14}(?:改动|修改|修订)|改了.{0,6}(?:哪|什么)|(?:改动|修改).{0,8}(?:留|标红|看)|tracked changes?/],
      evidence:/\bdocx\b|(?:word|文档|合同).{0,18}(?:批注|修订)|track(?:ed)? changes|修订记录/, names:['docx'] },
    { id:'script-to-speech', request:[/文案|文字|文本|稿[子件]|台词|脚本|朗读|text to speech|tts/,
        /配音|旁白|解说音频|语音(?:合成|版)|声音文件|音频文件|不想自己念|念.{0,6}(?:给|出来)|(?:自动|ai).{0,5}(?:读|念)|text to speech|tts/],
      evidence:/text to speech|voiceover|旁白.{0,12}(?:生成|合成)|(?:音频|语音|旁白).{0,8}(?:合成|合成为)|(?:合成|生成|文案).{0,12}(?:语音|旁白|配音)|给文案配音/,
      names:['text-to-speech','azure-text-to-speech','voicestudio'] },
    { id:'release-notes', request:[/\bgit\b|提交|改动记录|变更记录|commits?|发版|版本更新|更新日志/,
        /更新日志|发布(?:说明|公告)|版本.{0,14}(?:说明|公告|新增|修了)|(?:新增|新功能).{0,14}(?:修复|修了)|changelog|release notes/],
      evidence:/changelog|release notes|更新日志|发布说明/, names:['changelog-generator','changelog-gen'] },
    { id:'reference-video', request: /(?:视频|成片|参考片|短片|分镜|镜头|video).*(?:反推|倒推|拆解|反拆|还原|逆推|怎么生成|仿拍|复刻|reverse.?prompt)|(?:反推|倒推|逆推|逆向|仿拍|复刻|还原).*(?:参考片|成片|视频|短片|镜头)|video to prompt|video prompt reverse|(?:参考视频|参考片|看完视频|已有的(?:成片|视频)|这[段条个](?:短片|视频|成片)|现成的视频).*(?:提示词|提示语|prompt)|(?:提取|推测|倒推|推断|识别|拆解|分析|还原).{0,10}(?:视频|成片|短片|镜头).{0,12}(?:提示词|提示语|prompt)|(?:视频|短片|成片|镜头).{0,8}(?:转成|转为|转|提取|抽取|倒推|推断).{0,4}(?:提示词|提示语|prompt)/,
      evidence: /video prompt reverse|video to prompt|reverse (?:video )?prompt|参考视频.{0,24}(?:反推|拆解|还原|抽取|风格模板)|(?:反推|还原|重建).{0,12}(?:提示词|镜头规格)|(?:仿拍|复刻).{0,8}(?:分镜|视频风格)/,
      names:['video-prompt-reverse','video-to-prompt'], sources:['novoads/agent-skills/analyze-video'] },
    { id:'lark-board',request:/(?:飞书|lark|feishu).*(?:画板|白板|whiteboard|流程图|架构图|思维导图)|(?:画板|白板|whiteboard).*(?:飞书|lark|feishu)/,
      evidence:/(?:lark|feishu|飞书).{0,15}(?:白板|画板|whiteboard)|(?:白板|画板|whiteboard).{0,12}(?:飞书|lark|feishu)/,
      names:['lark-whiteboard','beautiful-feishu-whiteboard','design-lark-chart'] },
    { id:'chart-data',request:/(?:excel|xlsx|数据|表格).{0,30}(?:图表|交互图|统计图|可视化)|(?:画图表|统计图|图表).{0,15}(?:excel|表格)|(?:折线|柱状|柱形|条形|散点|直方|饼状?|环形|雷达|箱线|堆叠柱|趋势|面积)图/,
      exclude:/识别|读懂|解读|反推|提取数据|转成表格/,
      stages:[/^smart charts\b|表格.{0,9}交互图表/,
        /^(?:chart visualization|dataviz)\b|(?:数据表?|统计).{0,10}(?:图表|挑图|绘图|可视化)|(?:图表|可视化).{0,8}(?:表格数据|统计数据)/,
        /(?:折线|柱状|柱形|条形|散点|直方|饼状?|趋势)图|^(?:d3 visualization|xlsx)\b/ ]},
    { id:'edit-slides', request:[/pptx?|幻灯片|演示文稿|演示稿|slides|powerpoint/,/现有|已有|现成|原来|改一下|修订|(?<!二次|可以|后续|能|可)修改|改[这下个]|换模板|演讲者备注|调整.{0,6}(?:页面|排版)|编辑这/],
      exclude:/可修改|能修改|还能改|继续修改|以后修改|做成|生成|制作|可编辑/,
      stages:[/改现有ppt|修改已有|修订后的\s*ppt|编辑现有|edit existing (?:slides|presentations)/,
        /(?:pptx?|幻灯片|演示文稿).{0,16}(?:编辑|修改)|修改.{0,8}(?:ppt|幻灯片)|幻灯片编辑/] },
    { id:'editable-slides',request:[/pptx?|幻灯片|演示文稿|演示稿|汇报|做成.{0,8}演示|slides|presentation|powerpoint/,
        /(?:可|能|还能|可以|后续|回头|以后|继续|得).{0,8}(?:编辑|修改|改(?:内容|文字)?|调(?:整|每一页)?)|改文字|原生|editable|(?:汇报|路演|答辩|述职|提案|汇演|周报|月报|年终总结|商业计划).{0,10}(?:ppt|演示|幻灯片)|(?:ppt|演示|幻灯片).{0,8}(?:汇报|路演|答辩|述职)|(?:生成|做|制作|新建|写|创建|出).{0,12}(?:ppt|幻灯片|演示文稿)/],
      exclude:/转(?:换|成|为)?\s*(?:pdf|视频|图像|图片)|提取|讲稿|演讲稿|解说词/,
      stages:[/(?:大纲|提案|文案|素材).{0,18}可(?:编辑|修改)\s*(?:ppt|幻灯片)|原生可编辑ppt|(?:create|generate) editable (?:slides|presentations)/,
        /(?:可编辑|可修改|原生).{0,12}(?:ppt|演示文稿|幻灯片)|(?:ppt|幻灯片).{0,12}(?:可编辑|可修改)|制作演示文稿|演示文稿生成/,
        /(?:做新|生成|制作|创建).{0,8}(?:ppt|演示文稿|幻灯片)|^pptx\b/] },
    { id:'natural-writing',request:/去\s*(?:ai|机器)\s*味|不像(?:ai|机器)|(?:文章|文字|文案|稿子|稿件|初稿|公众号稿|写得|语气).{0,26}(?:人话|像人|自然一?点|自然一些|生硬|机械感|真人|(?:像|就是)\s*(?:ai|机器人?)\s*写)|(?:机器|人机)感|(?:去除|消除|减少|降低|改掉|删掉).{0,14}(?:机器|ai).{0,8}(?:痕迹|语气|腔|感)|(?:去|删|改|剔除|少).{0,6}(?:套话|空话)|(?:套话|空话).{0,6}(?:去掉|删|改|太多|掉)/,
      exclude:/^(?!.*(?:文案|稿子|文章|文字|段话)).*(?:网页|网站|界面|页面|官网|前端)/,
      stages:[/^humanizer zh\b|中文.{0,14}(?:去\s*ai\s*味|ai腔|改得自然)/,
        /^humanizer\b|去机器味|去\s*ai\s*味|重写带ai腔|摆脱模板化/,/humaniz|自然表达/]},
    { id:'web-motion',request:[/站点|网站|页面|网页|界面|前端|frontend|website/,/动效|动感|按钮.{0,8}(?:反馈|动画)|页面切换|转场|微交互|motion|animation/],
      evidence:/ui animation|motion framer|css animation|page transition|web animation|微交互|网页动效|页面过渡|交互动效|状态过渡|界面.{0,8}(?:动效|动画)|按钮.{0,8}(?:反馈|动效)/,
      names:['web-animation-design','ui-animation','motion-framer','css-animation-skill'] },
    { id:'meeting-actions',request:[/会议|开完?会|会后|会上|例会|周会|晨会|早会|碰头会|meeting/,/纪要|待办|行动|决定|决议|拍板|分工|跟进|负责人|谁.{0,6}(?:做什么|负责|来做|干啥)|整理.{0,8}要点|总结.{0,8}重点|录音.{0,10}(?:整理|总结)|(?:整理|总结).{0,10}录音/],
      evidence:/meeting (?:summary|minutes|notes)|会议.{0,8}(?:纪要|摘要|决定|小结|待办)|纪要.{0,12}(?:行动|待办|决定)/,
      recorded:{
        request:/录音|音频|audio recording|recorded meeting/,
        transcript:/\btranscribe\b|whisper|speech to text|音视频.{0,10}(?:转录|转写|转成)|(?:语音|录音|声音).{0,8}(?:转写|转录|转文字|转成文字)/,
        actions:/会议(?:纪要|记录).{0,18}(?:摘要|决定|决策|行动|待办)|(?:提取|总结).{0,18}(?:决定|决策|行动项|待办)|action items/
      },
      names:['lark-workflow-meeting-summary','lark-minutes'] },
    { id:'video-edit',request:[/口播|采访|视频|短片|素材|片段/,/剪辑|剪掉|剪成|剪出|剪个|剪口播|剪视频|精剪|粗剪|去掉|删掉|剪一下|快剪|剪接|剪.{0,6}字幕|口播.{0,6}成片|口播.{0,6}字幕/],
      exclude:/^(?!.*(?:字幕|成片)).*(?:口误|停顿|口头禅|重复|废话|空白|静音|卡顿)/,
      stages:[/剪出.{0,8}字幕成片|剪辑.{0,10}导出成片|剪好带字幕的视频|剪辑.{0,10}字幕.{0,6}(?:导出|渲染)/,
        /口播原片剪成|口播剪辑|口播可删片段|剪辑原视频|多素材视频剪辑|video editor/,
        /给成片加同步字幕|给短片叠可读字幕/] },
    { id:'video-cleanup',request:[/口播|录音|讲话|视频|对话|访谈|讲解|剪|删掉口误|去掉口误/,/口误|停顿|口头禅|重复|废话|静音片段|卡顿/],
      stages:[/口播可删片段|口误.{0,8}停顿|口播.{0,10}删减|filler words/,/口播.{0,8}剪|剪.{0,8}口播|视频剪辑/] },
    { id:'video-captions',request:[/视频|短片|成片|口播|画面|video/,/字幕|文字.{0,12}(?:显示|同步)|(?:屏幕|画面).{0,12}(?:文字|台词)|captions?|subtitles?/],
      evidence:/captions overlay|(?:视频|字幕).{0,12}(?:加字幕|叠加字幕|生成字幕|合成进视频|合成字幕)|自动字幕|给.{0,12}加字幕|subtitle/,
      names:['remotion-captions','captions-overlay','krillinai-subtitle'] },
    { id:'video-production',request:/(?:文案|文字|文本|脚本|稿子|剧本|故事|文章|分镜|镜头|图片|图文|素材).{0,18}(?:视频|成片|短片|出片|mp4)|(?:生成|合成|渲染|导出|制作|做成|做个|文生|图生).{0,8}(?:视频|成片|短片|mp4)|text to video/,
      exclude:/(?:视频|短片).{0,10}(?:分镜|提示词|脚本|文案|配音|模板|教程|封面|素材|字幕|剪辑|总结|摘要|转写)(?!.*(?:视频|短片|成片|出片|mp4))|提示词$|prompt|反推|拆解|提取|转录|口播稿/,
      stages:[/文案.{0,26}(?:渲染视频|动效视频|文字动效视频)|(?:从|把|将)(?:文案|文字|脚本|分镜|剧本).{0,14}(?:做成|制作|生成|转成).{0,10}(?:视频|成片)|(?:generate|create) videos? from (?:text|scripts?|storyboards?)/,
        /渲染视频|制作.{0,12}(?:动效视频|动画短片)|制作短片.{0,24}mp4|原创动效视频|生成图片和视频|生成图或视频|text to video/,
        /(?:制作|生成).{0,9}(?:宣传片|解说视频|讲解视频)|视频模板.{0,30}渲染/] },
    { id:'video-storyboard',request:/分镜|storyboard|视频.{0,6}镜头脚本/,
      exclude:/反推|拆解|复刻|剪辑|还原/,
      stages:[/编写视频分镜|分镜脚本|撰写.{0,10}分镜|storyboard writer/,/写.{0,8}分镜提示词|分镜表|分镜方案|video storyboard/] },
    { id:'workflow-diagram',request:[/流程|步骤|过程|架构|审批|workflow/,/画.{0,5}图|流程图|结构图|架构图|图解|图示|可视化|diagram/],
      evidence:/流程图|架构图|思维导图|flowchart|mermaid|workflow diagram|architecture diagram/,
      names:['archify','mermaid','diagram-maker','diagram-design'] },
    { id:'industry-outlook',request:[/行业|市场|赛道|产业|industry|market/,/走势|趋势|前景|走向|未来.{0,8}(?:怎么|如何|发展|变化|走)|预测|forecast|outlook/],
      evidence:/行业.{0,12}(?:趋势|研究|走向|预测)|市场.{0,12}(?:趋势|研究|预测)|竞争格局|统计建模|预测模型|行业研究|market trend|market research|forecast|industry research/,
      names:['data-scientist','company-cfo','competitive-landscape'] },
    { id:'web-from-image',request:[/截图|参考图|设计图|设计稿|图片|这个图|这张图|图里|图中|这个画面/,/网页|页面|网站|前端|html|react|代码/,/还原|照着|仿[照制]|复刻|实现|(?:做|生成).{0,6}(?:网页|网站|前端|页面|代码)|转[为成]?代码/],
      exclude:/(?:网页|页面).{0,6}(?:转成|生成|保存).{0,4}(?:图片|截图)|(?:做[个成出]|实现).{0,6}(?:网页|页面)截图/,
      stages:[/^(?:image to code|screenshot to code)\b|参考图.{0,8}(?:网页|前端)|截图.{0,8}(?:转代码|还原网页)/,/设计.{0,8}网页|网页.{0,8}设计|前端页面/] },
    { id:'web-visual',request:/(?:网页|网站|页面|界面|官网).{0,16}(?:好看|高级|漂亮|美观|视觉|变好|效果.*好|美化|质感|太土|丑|改版|换个样子|排版|设计感|一眼\s*ai|ai\s*味)|(?:美化|优化排版|好看|漂亮|美观|质感|一眼\s*ai|ai\s*味).{0,10}(?:网页|网站|界面|官网)/,
      evidence:/frontend design|web design|设计.{0,10}(?:页面|网页|界面)|(?:页面|网页|界面).{0,10}(?:排版|视觉|设计)/,names:['design-taste-frontend','frontend-design','ui-ux-pro-max'] },
    { id:'software-analysis',request:/逆向一切|逆向工程|反编译|(?:软件|程序|安装包).{0,18}(?:逆向|反编译|怎样实现|怎么实现|怎么做的)|reverse engineering|decompile/,
      evidence:/软件.{0,8}逆向|程序.{0,8}逆向|(?:reverse engineer|逆向).{0,18}(?:software|firmware|binary|软件|程序|固件)|反编译|decompile|binary analysis/,names:['reverse-engineer-anything'] },
    { id:'audio-transcript',request:/(?:录音|语音|音频|采访|访谈|播客|视频|讲话).{0,26}(?:转写|(?:转[成为]?|变成|做成|整理成).{0,6}(?:文字|文本)|逐字[稿记]|听写|转录|一字不漏|写下来|(?:说的|话).{0,6}打出来)|(?:转写|转录|听写).{0,8}(?:录音|语音|音频|采访|访谈|播客)|提取.{0,6}(?:视频|音频|录音).{0,6}(?:原话|台词)|音转文|语音转文字|(?:audio|speech) to text/,
      stages:[/^(?:transcribe|azure speech to text|whisper)\b|转成逐字稿/,
        /逐字稿|(?:音频|录音|语音).{0,8}(?:转写|转文字|转成文字|转录)/,
        /transcrib|transcript|speech to text|转写|转录|转文字|转成.{0,10}(?:字幕|文本|文字)/] }
  ];
  const modelEvidence = {
    '三维模型': /blender|3d (?:model|mesh|asset)|三维.{0,6}(?:资产|模型|建模)|3d.{0,5}(?:建模|资产)/,
    '领域模型': /domain model|领域.{0,4}(?:建模|模型)|领域驱动/,
    '数据与数据库模型': /(?:database|data) (?:model|schema)|数据库.{0,6}(?:建模|设计|模型)|数据建模|数据模型/,
    '数学与统计模型': /(?:math(?:ematical)?|statistical) model|数学建模|统计建模|统计模型/,
    '财务模型': /financial model|财务.{0,6}(?:预测|建模|模型)|现金流预测|财务数据.{0,12}excel 模型|估值模型|预算模型/,
    '商业模型': /business model|商业模式|商业建模|商业模型/
  };
  const modelSpecific = [
    [/blender|(?:3\s*d|三维|几何).{0,8}(?:建模|模型|model)/,'三维模型'],
    [/领域(?:建模|模型)|domain model/,'领域模型'],
    [/(?:数据库|数据).{0,4}(?:建模|模型)|(?:database|data) model/,'数据与数据库模型'],
    [/(?:数学|统计).{0,4}(?:建模|模型)|(?:math(?:ematical)?|statistical) model/,'数学与统计模型'],
    [/财务.{0,4}(?:建模|模型)|financial model/,'财务模型'],
    [/商业.{0,4}(?:建模|模型)|business model/,'商业模型']
  ];
  const openDirections = {
    '设计': ['网页界面','数据库设计','演示文稿','海报与平面','动画与交互'],
    '画板': ['飞书画板','流程图与思维导图','设计画板','笔记画布'],
    'web-visual': ['网页界面','写页面代码','动画与交互','配色与品牌']
  };
  const broadTopics = [
    [/^(?:文件|办公)?文档$/, ['Word 编辑与修订','PDF 与扫描件','在线文档协作']],
    [/^(?:短)?视频$/, ['分镜脚本','文案转视频','视频剪辑','字幕与配音','AI 生成视频','拆解参考视频']],
    [/^(?:小?游戏|游戏开发|手游|game|games)$/, ['玩法策划','关卡设计','网页游戏','游戏引擎','游戏美术与音效']],
    [/^(?:ppt|幻灯片|演示文稿|演示稿|powerpoint)$/, ['新建可编辑演示稿','修改已有幻灯片','演示文稿']],
    [/^口播$/, ['口播稿','清理口误与停顿','视频剪辑','字幕与配音']],
    [/^(?:表|表格|电子表格|工作簿|excel)$/, ['清理与合并表格','制作图表','多维表格']]
  ];
  const topicEvidence = {
    '玩法策划': /^game design\b|设计游戏玩法|游戏玩法设计|游戏策划案|游戏设计文档|核心玩法/,
    '关卡设计': /^level design\b|关卡设计|关卡与世界|设计关卡/,
    '网页游戏': /网页.{0,6}游戏|浏览器.{0,6}游戏|phaser game/,
    '游戏美术与音效': /游戏.{0,6}(?:音效|音频|美术|模型)|角色动画/,
    '分镜脚本': /分镜脚本|编写视频分镜|分镜提示词|storyboard writer/,
    '文案转视频': /文案.{0,28}(?:动画|渲染视频|动效视频)|从文字.{0,15}制作视频/,
    '视频剪辑': /剪辑原视频|口播剪辑|剪.{0,6}口播|视频剪辑/,
    '口播稿': /口播.{0,6}稿|口播文案|短视频开头脚本/,
    '清理口误与停顿': /口播可删片段|口误.{0,8}停顿/,
    '新建可编辑演示稿': /可编辑\s*ppt|生成.{0,6}(?:幻灯片|演示文稿)|制作演示文稿/,
    '修改已有幻灯片': /改现有ppt|修改已有|幻灯片编辑|修改现成.{0,6}ppt/,
    'Word 编辑与修订': /\bdocx\b|\bword\b.{0,18}(?:文档|编辑|排版|修订)|文字文档.{0,18}(?:批注|修订)/,
    'PDF 与扫描件': /\bpdf\b|\bocr\b|扫描.{0,8}(?:识别|文字)/,
    '清理与合并表格': /\bxlsx\b|(?:表格|excel|工作簿).{0,16}(?:清理|清洗|去重|汇总|合并)|(?:清理|清洗|合并).{0,10}(?:表格|工作表)/,
    '多维表格': /多维表|\blark base\b|\bairtable\b/
  };
  const directionCategories = {
    '游戏引擎': /Unreal Engine|多引擎/,
    '网页界面': /网页\/App界面与UX评审|组件库与设计系统|无障碍与界面可用性/,
    '数据库设计': /数据库、SQL与存储|数据库与数据建模/,
    '演示文稿': /PPT制作与可编辑幻灯片|做PPT与数据图表/,
    '海报与平面': /海报、图标与平面排版|插画与封面/,
    '动画与交互': /交互动效与页面过渡|游戏美术与角色动画/,
    '飞书画板': /飞书画板与流程图/,
    '流程图与思维导图': /架构图、流程图与思维导图/,
    '设计画板': /Figma设计与代码还原|海报、图标与平面排版|插画与封面/,
    '笔记画布': /知识库与笔记整理/,
    '写页面代码': /前端框架与网页动效/,
    '配色与品牌': /品牌规范与视觉风格/,
    '在线文档协作': /文字文档与协同编辑/,
    '视频剪辑': /口播剪辑与视频动效/,
    '字幕与配音': /AI配音与自动字幕/,
    'AI 生成视频': /AI视频提示词与生成/,
    '拆解参考视频': /视频拆镜与提示词反推/,
    '制作图表': /交互图表与数据可视化|做PPT与数据图表/
  };
  let recordCache = new WeakMap();
  let originalDescriptions = Object.create(null);
  function setOriginalDescriptions(descriptions) {
    originalDescriptions = descriptions;
    recordCache = new WeakMap();
  }
  function identity(url) {
    let raw = normalize(url);
    if (/^[\w.-]+\/[\w.-]+$/.test(raw)) raw = 'https://github.com/' + raw;
    else if (/^(?:www\.)?github\.com\//.test(raw)) raw = 'https://' + raw;
    if (!/^https?:\/\//.test(raw)) return null;
    try {
      const parsed = new URL(raw), host = parsed.hostname.replace(/^www\./,'');
      const clean = parsed.pathname.replace(/\/+$/,''); const parts = clean.slice(1).split('/');
      if (host !== 'github.com' && host !== 'raw.githubusercontent.com') return { url: host + clean };
      if (parts.length < 2) return { url: host + clean };
      const repo = parts[0] + '/' + parts[1].replace(/\.git$/,'');
      // The file comparison also permits different revisions of the same source.
      const path = host === 'raw.githubusercontent.com' ? parts.slice(3).join('/') :
        ['blob','tree','raw'].includes(parts[2]) ? parts.slice(4).join('/') : parts.slice(2).join('/');
      return { url: host + clean, repo, path };
    } catch { return null; }
  }
  function documentFor(skill) {
    if (recordCache.has(skill)) return recordCache.get(skill);
    const cardCopy = getSkillCardCopy(skill);
    const variants = Array.isArray(skill.variants) ? skill.variants : [];
    const tags = [skill.tags,skill.aliases,skill.searchAliases,skillPurposeTags(skill)].filter(Array.isArray).flat().filter(x=>typeof x==='string');
    const normalizedTags = tags.map(phrase);
    const name = phrase(skill.name);
    const identities = [skill,...variants].flatMap(s => [s.sourceUrl,s.fileUrl,s.sourceSnapshotUrl,s.repo,...(Array.isArray(s.sourceAliases)?s.sourceAliases:[])].filter(Boolean).map(identity).filter(Boolean));
    const variantNames = variants.map(v => phrase(v.name)).filter(Boolean);
    const titles = [cardCopy?.title,skill.titleZh,skill.title].filter(Boolean).map(phrase);
    const content = phrase([cardCopy?.summary,cardCopy?.input,cardCopy?.output,skill.summaryClean,skill.purpose,skill.skillNotes?.purpose,skill.details?.purpose].filter(Boolean).join(' '));
    const catalogOriginal = Object.hasOwn(originalDescriptions,skill.id) ? originalDescriptions[skill.id] : '';
    const original = phrase([skill.originalDescription,skill.descriptionOriginal ?? catalogOriginal,skill.description].filter(Boolean).join(' '));
    const groups = phrase([skill.subcategoryV2,skill.ecosystem,skill.suiteName].filter(Boolean).join(' '));
    const io = phrase([skill.skillNotes?.input,skill.skillNotes?.output,skill.details?.input,skill.details?.output].filter(Boolean).join(' '));
    const doc = { name, rawName:normalize(skill.name), id:normalize(skill.id), variantNames, tags:normalizedTags, tagText:normalizedTags.join(' '), content, original,
      titles, titleText:titles.join(' '), io, groups, category:phrase(skill.categoryV2), note:phrase(skill._note), identities,
      entry:normalize(skill.entryPath || skill.path || '') };
    doc.evidence=[name,doc.titleText,content,doc.tagText,original].join(' ');
    doc.focus=phrase([name,doc.titleText,cardCopy?.output,skill.skillNotes?.output,skill.details?.output,skill.summaryClean,skill.purpose,cardCopy?.summary].filter(Boolean).join(' '));
    doc.verified=skill.trustTier==='verified';
    doc.broadEvidence = doc.evidence + ' ' + groups;
    recordCache.set(skill,doc); return doc;
  }
  function termHit(field, word, prefix = false) {
    if (!field || !word) return false;
    if (hasHan(word)) return field.includes(word);
    const padded = ' '+field+' ';
    if (padded.includes(' '+word+' ')) return true;
    if (word.length>=4 && (padded.includes(' '+word+'s ') || padded.includes(' '+word+'es '))) return true;
    return prefix && word.length>=4 && padded.includes(' '+word);
  }
  function wordValue(d,w,prefix) {
    if(termHit(d.name,w,prefix) || d.variantNames.some(n=>termHit(n,w))) return 10;
    if(termHit(d.titleText,w)) return 8;
    if(termHit(d.tagText,w)) return 7;
    if(termHit(d.content,w) || termHit(d.note,w) || termHit(d.original,w)) return 5;
    if(termHit(d.io,w)) return 4;
    if(termHit(d.groups,w)) return 2.5;
    return termHit(d.category,w)?1:0;
  }
  const plans=new Map();
  function queryParts(value) {
    const parts = [];
    const add = text => {
      if (!hasHan(text)) parts.push(...text.split(' '));
      else if (segmenter) parts.push(...Array.from(segmenter.segment(text), row=>row.segment));
      else parts.push(...(text.match(/[a-z0-9+#]+|[\p{Script=Han}]{2,}/gu)||[]));
    };
    let offset = 0;
    for (const match of value.matchAll(compoundHan)) {
      add(value.slice(offset, match.index));
      parts.push(match[0]);
      offset = match.index + match[0].length;
    }
    add(value.slice(offset));
    return parts;
  }
  function compile(raw) {
    const q=normalize(raw);
    if(plans.has(q)) return plans.get(q);
    const wording=taskWording(q), phraseQ=phrase(wording), direct=identity(q), unframed=trimFrame(wording);
    const broad=/^(?:建模|模型|models?|modeling|modelling)$/.test(unframed);
    const model=broad?null:modelSpecific.find(([re])=>re.test(phraseQ));
    const topicText = unframed.replace(/^(?:(?:弄|搞|处理|整理)(?:一下|下|一个|个|一点|点)?\s*)+/, '').replace(/^(?:一点|点|一些|些|一份)/,'')
      .replace(/(?:方面|相关)(?:的)?(?:东西|工具|skill)?$/, '');
    const topic = broadTopics.find(([pattern])=>pattern.test(topicText))?.[1];
    const task=tasks.find(x=>[].concat(x.request).every(pattern=>pattern.test(phraseQ)) && !x.exclude?.test(phraseQ));
    const terms = direct ? [] : [...new Set(queryParts(phrase(unframed)))].filter(t=>t&&!stop.has(t)&&!framing.has(t)&&
      (t.length>1||/^[cr]$/.test(t))).slice(0,24);
    const termsWithAliases=terms.map(t=>({t,words:equivalents.get(t) || [t],known:equivalents.has(t),generic:generic.has(t),platform:platforms.has(t)}));
    const plan={q,text:phraseQ,exactText:phrase(q),direct,terms:termsWithAliases,broad,topic,model:model?.[1]||'',task,rawHan:hasHan(q),unframed:phrase(unframed),
      broadAction:/^(?:设计|自动化|分析|design|automation|analysis)$/.test(phrase(unframed))};
    if(plans.size>=64) plans.delete(plans.keys().next().value);
    plans.set(q,plan);return plan;
  }
  function matchUrl(doc,src) {
    let score=0;
    for(const row of doc.identities){
      if(row.url===src.url && (!src.repo || src.path || !doc.identities.some(i=>i.repo===src.repo&&i.path))) score=Math.max(score,230);
      if(src.repo && row.repo===src.repo){
        if(!src.path) score=Math.max(score,170);
        else if(row.path===src.path || doc.entry===src.path || (row.path && row.path===src.path.replace(/\/$/,'')+'/skill.md')) score=240;
        else if(!row.path && !doc.entry){
          const folder=src.path.replace(/\/skill\.md$/,'').split('/').at(-1);
          if(folder===doc.rawName) score=Math.max(score,155);
        }
      }
    }
    return score;
  }
  function termValues(doc, plan) {
    return plan.terms.map(({t,words}) => {
      const literal = wordValue(doc,t,plan.terms.length===1&&!hasHan(t));
      if (literal >= 7 || words.length <= 1) return literal;
      let value = literal;
      for (const alias of words) {
        if (alias !== t) value = Math.max(value, wordValue(doc,alias,false) * 0.8);
      }
      return value;
    });
  }
  function exactScore(doc, plan) {
    if (plan.direct) return matchUrl(doc,plan.direct);
    if (doc.rawName===plan.q || doc.id===plan.q || doc.name===plan.exactText) return 300;
    if (/^[a-z][a-z0-9]{5,63}$/.test(plan.q) && doc.name.replace(/ /g,'')===plan.q) return 280;
    if (/^[a-z\d.+-]+$/.test(plan.q) && doc.identities.some(row=>!row.path && row.repo?.endsWith('/'+plan.q))) return 270;
    if (doc.titles.includes(plan.exactText)) return 240;
    if (doc.variantNames.includes(plan.exactText)) return 220;
    return 0;
  }
  function scoreEvidence(doc,plan,values,frequencies,size,stage) {
    if (!plan.text) return 0;
    const {terms,task} = plan;
    if (stage<0) return 0;
    let hits=0, relevant=0, strong=0, anchor=0, total=0, weighted=0, strength=0, best=0, missingKeyword=false;
    for (const [index,term] of terms.entries()) {
      const value = values[index];
      const frequency = frequencies[index] / size;
      const specificity = 1 + Math.min(2, Math.log((size+5)/(frequencies[index]+5)) * 0.55);
      const weight = term.generic ? 0.28 : specificity;
      const credible = value >= 3.9;
      total += weight * (frequencies[index] ? 1 : 0.48);
      if (term.platform && !credible && !(task?.id === 'chart-data' && term.t === 'excel') &&
        !(task?.id === 'pdf-to-sheet' && ['pdf','excel'].includes(term.t))) return 0;
      if (!value && !hasHan(term.t) && !term.generic) missingKeyword = true;
      if (!value) continue;
      weighted += weight * (credible ? 1 : 0.45);
      strength += weight * value;
      if (term.generic || !credible) continue;
      hits++;
      if (frequency <= 0.2 || value >= 6.4) relevant++;
      if (value >= 6.4) strong++;
      if (term.known && value >= 6.4) anchor = Math.max(anchor, value * specificity);
      best = Math.max(best,value);
    }
    const coverage = total ? weighted / total : 0;
    const measured = Math.min(strength,52)*(plan.rawHan ? 0.6 : 0.4);
    const p = plan.text;
    if (task?.stages) {
      if (task.id==='web-game' && ((/3d|三维/.test(p) && !/3d|三维/.test(doc.focus)) ||
        (/2d|二维/.test(p) && !/2d|二维/.test(doc.focus)))) return 0;
      // Stage order dominates lexical overlap. Verified copies win small
      // differences within a stage, never a mismatch in the deliverable.
      return 195 - stage*15 + (doc.verified ? 8 : 0) + coverage*4 + Math.min(measured,30)/10;
    }
    const phraseHit = p.length >= 2 && (termHit(doc.evidence,p)||termHit(doc.note,p));
    const substantive = terms.some(term=>!term.generic);
    if (task && (!missingKeyword || plan.rawHan)) {
      const knownName = task.names.includes(doc.rawName);
      const primary = [doc.name,doc.titleText,doc.tagText].join(' ');
      const central = task.evidence.test(primary);
      const evidence = central || task.evidence.test(doc.evidence) || task.sources?.some(key=>doc.identities.some(row=>row.repo+'/'+doc.rawName===key));
      const recording = task.recorded?.request.test(p);
      if (knownName || evidence && (!recording || task.recorded.actions.test(doc.evidence))) {
        return 135 + (knownName ? 17 : 0) + (knownName && task.names[0]===doc.rawName ? 6 : 0) + (doc.verified ? 10 : 0) +
        (central ? 8 : 0) + coverage*16 + measured + (phraseHit ? 8 : 0);
      }
      // A recording may need transcription first. Require evidence in primary
      // fields so mentions of a transcript in an example do not qualify.
      if (recording && task.recorded.transcript.test(primary)) {
        return 156 + Math.min(measured,8) + (/^(?:transcribe|transcription|whisper)\b/.test(doc.name) ? 8 : 0);
      }
    }
    const labels = plan.model ? [plan.model] : plan.broad ? Object.keys(modelEvidence) : [];
    const modelFound = labels.some(label=>modelEvidence[label].test(doc.broadEvidence));
    if (plan.model || plan.broad) return modelFound ? 115 + measured : 0;
    if (!substantive && !plan.broadAction) return 0;
    if (doc.tags.includes(p)) return 155 + measured;
    if (phraseHit) return 120 + measured + (termHit(doc.name,p) ? 16 : 0);
    if (plan.broadAction && strength > 0) return 60 + measured;
    if (!plan.rawHan) return missingKeyword || coverage < 0.96 || !hits ? 0 : 75 + measured + best;
    if (!relevant || missingKeyword && hits < 2) return 0;
    if (terms.length === 1) return 65 + measured + best;
    // Broad matches need more than one clue, including actual wording in the
    // Skill, title, tags or inputs/outputs. Category guesses carry little weight.
    if (hits >= 2 && coverage >= (terms.length <= 2 ? 0.56 : 0.37)) {
      return 44 + 35*coverage + measured + 2*Math.min(strong,3) + best + Math.min(anchor,18)*0.45;
    }
    if (anchor && terms.filter(term=>term.known && !term.generic).length<=2) return 43 + 18*coverage + measured + Math.min(anchor,18)*0.7;
    if (hits===1 && strong && coverage>=0.52 && terms.length<=4) return 35 + 16*coverage + measured;
    return 0;
  }
  function rankScored(skills,plan){
    const rows = skills.map(skill=>{
      const doc = documentFor(skill);
      const exact = exactScore(doc,plan);
      const semantic = !plan.direct && !plan.topic && !exact;
      // Reject unrelated stages before expanding aliases over long descriptions.
      const stage = semantic && plan.task?.stages ? plan.task.stages.findIndex(pattern=>pattern.test(doc.focus)) : 0;
      return {skill,doc,exact,stage,values:semantic && stage>=0 ? termValues(doc,plan) : []};
    });
    const frequencies = new Uint32Array(plan.terms.length);
    // Relative rarity is derived from the actual listing, including uncatalogued
    // task wording. Generic terms cannot establish relevance on their own.
    for(const {values} of rows) values.forEach((value,index)=>{ if (value >= 3.9) frequencies[index]++; });
    const size = rows.length || 1;
    return rows.map(({skill,doc,exact,stage,values})=>({skill,value:plan.q ? exact || (plan.topic ?
      Number(plan.topic.some(label=>matchesTopic(skill,label))) * 80 : !plan.direct ? scoreEvidence(doc,plan,values,frequencies,size,stage) : 0) : 1}));
  }
  function score(skill,query){ return rankScored([skill],compile(query))[0].value; }
  // Allow one missing, extra, replaced or swapped letter in a name component.
  // A linear scan avoids building edit-distance matrices while the user types.
  function oneEdit(a,b){
    if (Math.abs(a.length-b.length)>1) return false;
    if (a.length>b.length) return oneEdit(b,a);
    let i=0;
    while (i<a.length && a[i]===b[i]) i++;
    if (a.length!==b.length) return a.slice(i)===b.slice(i+1);
    return a.slice(i+1)===b.slice(i+1) ||
      (a[i]===b[i+1] && a[i+1]===b[i] && a.slice(i+2)===b.slice(i+2));
  }
  function likelyName(skills,plan){
    // Only retry a miss on a Latin name. Never correct a URL, prose, short
    // abbreviation, version number or a match with competing suggestions.
    if (plan.direct || !/^[a-z][a-z _-]{4,63}$/.test(plan.q)) return '';
    const words=plan.exactText.split(' ');
    const size=plan.exactText.length-words.length+1;
    if (words.length>4 || size<5) return '';
    const maxEdits=size>=12 ? 2 : 1;
    let winner='', best=Infinity;
    for(const skill of skills){
      const {name}=documentFor(skill);
      if (!/^[a-z ]+$/.test(name)) continue;
      const parts=name.split(' ');
      if (parts.length<words.length) continue;
      let edits=0;
      for (let i=0;i<words.length;i++){
        if (words[i]===parts[i]) continue;
        if (++edits>maxEdits || words[i].length<3 || !oneEdit(words[i],parts[i])) {
          edits=Infinity; break;
        }
      }
      if (!Number.isFinite(edits) || !edits) continue;
      const cost=2*edits+Number(parts.length>words.length);
      const hit=parts.slice(0,words.length).join(parts.length===words.length?'-':' ');
      if (cost<best) { best=cost; winner=hit; }
      else if (cost===best && winner!==hit) winner='';
    }
    return winner;
  }
  function rank(skills,query,retry=true){
    const plan = compile(query);
    if (needsClarification(query)) return [];
    const matches = rankScored(skills,plan).filter(row=>row.value>0)
      .sort((a,b)=>b.value-a.value || Number(b.skill.trustTier==='verified')-Number(a.skill.trustTier==='verified') || (b.skill.trustRank||0)-(a.skill.trustRank||0));
    if (retry && !matches.length) {
      const suggestion=likelyName(skills,plan);
      if (suggestion) return rank(skills,suggestion,false);
    }
    // A named Skill or repository should not accumulate unrelated prose hits.
    const exact = !plan.direct && matches[0]?.value >= 270 && /^[\w.+-]+$/.test(plan.q);
    const cutoff = exact ? 220 : plan.task && matches[0]?.value >= 135 ? 120 : 0;
    const results=matches.filter(row=>row.value>=cutoff).map(row=>row.skill);
    // Offer different tools before alternate sources for the same named task.
    if (plan.task && !exact && !plan.direct) {
      const names=new Set(), first=[], others=[];
      for(const skill of results){
        const name=documentFor(skill).name;
        (names.has(name) ? others : first).push(skill);
        names.add(name);
      }
      return first.concat(others);
    }
    return results;
  }
  function inDirection(skill,id){
    if(!id) return true;
    if(id.startsWith('model:')){
      const matcher=modelEvidence[id.slice(6)];
      return Boolean(matcher&&matcher.test(documentFor(skill).broadEvidence));
    }
    if(id.startsWith('topic:')){
      return matchesTopic(skill,id.slice(6));
    }
    return id==='sub:'+skill.categoryV2+' / '+skill.subcategoryV2;
  }
  function matchesTopic(skill,label){
    return Boolean(directionCategories[label]?.test(skill.subcategoryV2) || topicEvidence[label]?.test(documentFor(skill).focus));
  }
  function directions(matched,query){
    const p=compile(query);
    if(!p.q||p.direct||p.model||!p.unframed) return [];
    if(p.broad) return Object.keys(modelEvidence).map(label=>({id:'model:'+label,label,count:matched.filter(s=>inDirection(s,'model:'+label)).length})).filter(c=>c.count);
    if(p.topic) return matchedTopics(matched,p.topic);
    if(matched.length<4 || matched.slice(0,3).some(s=>exactScore(documentFor(s),p)>=240)) return [];
    if(p.task && p.task.id !== 'web-visual') return [];
    const labels = openDirections[p.unframed] || openDirections[p.task?.id];
    if (labels) {
      const topics = matchedTopics(matched,labels);
      if (topics.length>1) return topics;
    }
    const groups=new Map();
    const sampleSize = Math.min(matched.length,42);
    for(const [index,s] of matched.entries()){
      if(!s.categoryV2 || !s.subcategoryV2 || /待分类|未归类/.test(s.subcategoryV2)) continue;
      const id='sub:'+s.categoryV2+' / '+s.subcategoryV2;
      const item=groups.get(id)||{id,label:s.subcategoryV2,count:0,near:0};
      item.count++;
      if (index < sampleSize) item.near++;
      groups.set(id,item);
    }
    const ranked = [...groups.values()].filter(item=>item.near>0).sort((a,b)=>b.near-a.near||b.count-a.count);
    if (ranked.length<2 || ranked[0].near/sampleSize>=0.72 && p.unframed.length>4) return [];
    if (p.unframed.length>8 && ranked[1].near<2) return [];
    return ranked.filter(item=>item.near>=Math.min(2,ranked[1].near)).slice(0,5)
      .map(({id,label,count})=>({id,label,count}));
  }
  function matchedTopics(skills,labels){
    return labels.map(label=>({id:'topic:'+label,label,count:skills.filter(skill=>matchesTopic(skill,label)).length})).filter(item=>item.count);
  }
  function needsClarification(query){
    const text=phrase(query).replace(/\s+/g,'');
    // Consume filler once, without backtracking through nested alternatives.
    return Boolean(text) && !text.replace(/我想要|我需要|我想|我要|想想|想|请问|请|给我|能不能|能|有没有|帮帮我|帮我|帮忙|帮个忙|找个|找点|找|一个|几个|个|工具|技能|skill|做[个点些]|做(?:啥|什么)好|弄[点些]?|搞[点些]?|处理|事情|事|这个|东西|一下|得|更好|好用的?|用点|好看的|你|我|吗|呢|吧|快|推荐|什么|看着|解决/g,'');
  }
  function taskId(query) {
    const plan=compile(query);
    return plan.direct || plan.topic ? '' : plan.task?.id || '';
  }
  globalThis.ScoutSearch=Object.freeze({rank,score,directions,inDirection,needsClarification,setOriginalDescriptions,taskId});
})();
