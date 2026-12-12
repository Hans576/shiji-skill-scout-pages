(function () {
  'use strict';

  const API = 'https://api.github.com';
  const RAW = 'https://raw.githubusercontent.com';
  const MINUTE = 60000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  const COOLDOWN = 2 * MINUTE;
  const FILE_LIMIT = 64 * 1024;
  const MAX_SKILLS_PER_REPO = 4;
  const SEARCH_TIMEOUT = 22000;
  const REQUEST_TIMEOUT = 8500;
  const QUOTA_KEY = 'skill-scout.github.request-budget.v2';
  const CACHE_KEY = 'skill-scout.github.verified-paths.v2';
  const TOKEN_KEY = 'skill-scout.github.public-read-token';
  const SLUG = /^[a-z\d][a-z\d-]{0,38}\/[a-z\d_.-]{1,100}$/i;
  const TOKEN = /^github_pat_[\w]{16,250}$/;
  const SAFETY = /\b(?:certificate.abuse|web[23].recon\b|offensive.security|penetration.testing|pentest\w*|red.team(?:ing)?|vulnerability.exploit\w*|exploit.development|payload.generation|malware|reverse.engineer.anything|intrusion.automation|credential.theft|ransomware|botnet|weapons?\b|bioweapon|pathogen.engineer\w*)|攻击复现|漏洞利用|入侵测试|渗透测试|武器制造|病毒改造/i;
  const EXCLUDED_DIRS = /(?:^|\/)(?:\.git|node_modules|vendor|test|tests|fixtures|example|examples|template|templates)(?:\/|$)/i;
  const SKILL_PATH = /(?:^|\/)skill\.md$/i;
  const PUBLIC = 'is:public archived:false fork:false';

  const INTENTS = [
    [/漫剧|分镜|脚本分场|镜头脚本|短剧剧本|剧本/, ['storyboard', 'screenplay', 'screenwriting']],
    [/即梦|seedance|视频生成|图生视频|文生视频/i, ['seedance', 'video generation', 'image to video']],
    [/字幕|转录|听写/, ['captions', 'subtitles', 'transcription']],
    [/配音|旁白|语音合成|口播配音/, ['text to speech', 'voiceover', 'tts']],
    [/剪辑|口播视频|成片/, ['video editing', 'remotion', 'ffmpeg']],
    [/短视频|短片/, ['short video', 'remotion', 'video']],
    [/去\s*ai\s*味|去机器味|润色|去掉ai腔/i, ['humanizer', 'rewrite', 'proofread']],
    [/ppt|幻灯片|演示文稿|路演|汇报演示/i, ['pptx', 'presentation', 'slides']],
    [/前端动效|网页动效|网页动画|交互动效|前端动画|动效/, ['frontend animation', 'motion', 'gsap']],
    [/网页设计|前端设计|界面设计|网页界面|设计系统/, ['frontend design', 'ui design', 'design system']],
    [/虚幻引擎|虚幻\s*[45]|\bue[45]?\b/i, ['unreal engine', 'unreal', 'ue5']],
    [/blender|3\s*d|三维|建模|模型渲染/i, ['blender', '3d modeling', '3d assets']],
    [/游戏策划|玩法设计|关卡设计|游戏设计/, ['game design', 'game development', 'game design document']],
    [/游戏|游戏引擎/, ['gamedev', 'game development', 'godot']],
    [/爬虫|抓取网页|采集网页/, ['web scraping', 'crawler', 'scraper']],
    [/数据图表|数据可视化|图表|流程图|思维导图/, ['data visualization', 'chart', 'mermaid', 'diagram']],
    [/代码审校|代码审查|代码审阅|代码评审|审校代码|审查代码/, ['code review', 'code audit', 'review']],
    [/写作|创意文案|写文章|写小说/, ['writing', 'copywriting', 'content']],
    [/排查|调试/, ['debugging', 'troubleshooting', 'test']]
  ];

  const USE_CASES = [
    // Distinct tasks first. Require context for ambiguous names like "mochi"
    // and "platform-picker" so unrelated namesakes keep the cautious fallback.
    [/^3d inflate$|\bimages?\b.{0,55}\binto low poly\b.{0,28}\b3d models?\b/i,
      '把图片做成游戏模型','物件图片或透明底 PNG','低多边形三维模型',['image'],['3d'],'design'],
    [/\bmochi nvim\b/i,
      '为编辑器制作弹窗','弹窗内容、交互要求','Neovim 弹窗代码',['text','outline'],['code'],'code'],
    [/\bebitengine\b.{0,20}\bgames?\b|\b2d games?\b.{0,28}\bebitengine\b/i,
      '用 Go 开发二维游戏','玩法说明、操作方式','可试玩的二维游戏',['outline','topic'],['code'],'code'],
    [/\bhwpx (?:edit(?:ing|or)?|word processor)\b|编辑\s*HWPX/i,
      '修改韩文办公文档','HWPX 文件、修改清单','修改后的 HWPX 文档',['doc','text'],['doc'],'generate'],
    [/\bwhere to release a game\b|\bgame (?:launch|release) platform(?:s| picker)?\b|游戏首发平台/i,
      '选择游戏首发平台','引擎、包体、单局时长','平台推荐与发行顺序',['outline','text'],['outline','text'],'plan'],
    [/漫画墨线.{0,20}(?:解释图|插画)/,
      '用漫画线条画解释图','概念说明、对比要点','墨线解释图或透明插画',['text','outline'],['image'],'design'],
    [/\b(?:stickman|stick figure)\b.{0,40}\b(?:animation|animated|videos?)\b|火柴人动画/i,
      '把讲稿做成火柴人动画','主题、讲稿或分镜脚本','火柴人动画 MP4',['topic','text','outline'],['video'],'generate'],
    [/^wechat article video download$|download.{0,30}video.{0,36}wechat official account article/i,
      '保存公众号文章里的视频','公开文章链接、视频序号','核对过的 MP4 视频',['url'],['video'],'export'],
    [/^three ?js aaa graphics builder$|upgrade three ?js games.{0,50}graphics/i,
      '改善网页游戏的光影','Three.js 场景、参考图','材质和灯光改动',['code','image'],['code'],'design'],
    [/^hylo setup$|setting up hylo\b/i,
      '逐步完成 Hylo 设置','当前设置、上次进度','后续设置步骤与进度',['text'],['text'],'plan'],
    [/evidence.{0,48}\bdental treatment\b|牙科治疗.{0,16}证据/i,
      '对比牙科治疗研究证据','牙科问题、待比较方案','文献对比及证据局限',['text','doc'],['doc','text'],'research'],
    [/^skill optimization$|optimizes? skill file quality/i,
      '检查并改进技能说明','技能说明文件、使用场景','问题清单与修改稿',['skill','doc'],['skill','doc'],'review'],
    [/\bux animation\b|interface moves and responds/i,
      '设计界面操作动效','页面原型、操作步骤','动效时长和状态说明',['web','image'],['outline'],'design'],
    [/\b(?:code review|code audit|review (?:code|pull requests?|changes|diffs))\b|代码审[校阅查]|代码评审/i,
      '审查代码改动', '代码或改动差异、检查目标', '带位置和建议的问题清单', ['code'], ['text','data'], 'review'],
    [/\b(?:powerpoint|pptx?|slides?|presentations?)\b|演示文稿|幻灯片/i,
      '制作演示文稿', '演示大纲、素材', '演示文稿', ['outline','text'], ['pptx'], 'generate'],
    [/\b(?:burn(?:ed)?[- ]in (?:captions?|subtitles?)|captioned video|add (?:captions?|subtitles?) to video)\b|带字幕视频|字幕成片/i,
      '给视频加字幕', '原视频、台词或音轨', '带字幕的视频', ['video','audio','text'], ['video'], 'export'],
    [/\b(?:subtitles?|captions?|whisper transcription)\b|字幕|音频转录/i,
      '制作视频字幕', '视频或音频', '带时间点的字幕文本', ['video','audio'], ['text'], 'generate'],
    [/\b(?:text.to.speech|tts|voiceover|narration)\b|语音合成|旁白配音|从文字生成语音/i,
      '把台词配成旁白', '台词或口播稿、音色偏好', '旁白音频', ['text','outline'], ['audio'], 'generate'],
    [/\b(?:storyboards?|screenwriting|screenplays?)\b|分镜|剧本/i,
      '编写剧本和分镜', '故事或剧本', '剧本或分镜方案', ['topic','text','outline'], ['outline','image'], 'plan'],
    [/\b(?:video generation|text.to.video|image.to.video|seedance)\b|视频生成|即梦/i,
      '规划视频生成', '创意说明或参考图', '视频生成提示词（具体交付看原文）', ['topic','image'], ['text','outline'], 'plan'],
    [/\b(?:video editing|edit videos?|video editor|ffmpeg)\b|视频剪辑/i,
      '剪辑视频', '视频素材和剪辑要求', '剪辑后的视频', ['video','outline'], ['video'], 'generate'],
    [/(?=.*\bblender\b)(?=.*\b(?:three js|r3f|to (?:the )?(?:web|browser)|interactive website)\b)/i,
      '让三维模型在网页上互动', 'Blender 模型、交互要求', '可交互的三维网页', ['3d','outline'], ['web','code'], 'code'],
    [/\b(?:3d model(?:ing|ling)?|blender)\b|三维建模/i,
      '制作三维模型', '建模要求或参考图', '三维模型或建模方案', ['topic','image'], ['3d'], 'design'],
    [/\b(?:unreal engine|ue5)\b|虚幻引擎/i,
      '实现虚幻引擎功能', '项目和实现要求', '引擎实现或项目改动', ['code','outline'], ['code','3d'], 'code'],
    [/\b(?:gsap|css animation|frontend animation|web animation)\b|网页动效|前端动效/i,
      '添加网页动效', '页面代码、交互动效要求', '可实现的页面动效', ['web','code'], ['web','code'], 'code'],
    [/\b(?:frontend design|ui design|design systems?)\b|网页界面|设计系统/i,
      '设计网页界面', '页面需求或参考图', '界面设计或实现', ['topic','image','web'], ['web'], 'design'],
    [/\b(?:browser testing|webapp testing|end-to-end tests?)\b|浏览器测试/i,
      '测试网页功能', '页面和测试场景', '页面测试结果', ['web','outline'], ['text','data'], 'review'],
    [/\b(?:humaniz\w+|rewrite text|proofread\w*)\b|文字润色|去AI味/i,
      '润色文字', '待修改的原稿', '润色后的文字', ['text','doc'], ['text'], 'review'],
    [/\b(?:web scraping|web crawler)\b|采集网页|网页爬虫/i,
      '整理公开网页数据', '公开网址、需要提取的字段', '提取出的公开数据', ['url','outline'], ['data'], 'research'],
    [/\b(?:flowcharts?|diagrams?|mind.?maps?)\b|流程图|架构图|思维导图/i,
      '绘制流程和结构图', '步骤或关系说明', '流程图或结构图', ['outline','text'], ['image','data'], 'design'],
    [/\b(?:data visualization|plot(?:ting)? charts?)\b|数据可视化|数据图表/i,
      '把数据画成图表', '原始数据、想比较的指标', '可视化图表', ['data'], ['data','image'], 'generate'],
    [/\b(?:game design|level design)\b|游戏策划|游戏设计/i,
      '规划游戏玩法', '游戏概念、限制条件', '玩法或关卡方案', ['topic'], ['outline','doc'], 'plan']
  ];

  // Keep example sentences tied to the task, independent of repository popularity.
  const SCENARIOS = {
    '把图片做成游戏模型':'把这张透明底的宝箱 PNG 做成游戏用的低多边形模型，保留箱盖和锁扣的轮廓。',
    '为编辑器制作弹窗':'用 mochi.nvim 为 Neovim 写一个文件选择弹窗，输入时筛选文件名，回车打开所选文件。',
    '用 Go 开发二维游戏':'用 Go 和 Ebitengine 写一个接苹果小游戏，方向键移动篮子，漏接三次后显示得分和重玩入口。',
    '修改韩文办公文档':'把这份 HWPX 合同里的交付日期改为 5 月 20 日，另存副本并核对表格和段落是否完整。',
    '选择游戏首发平台':'这款 Godot 解谜游戏包体 25 MB，每局三分钟。以尽快收到试玩反馈为目标，比较网页平台、itch.io 和 Steam 的首发顺序。',
    '用漫画线条画解释图':'用一幅墨线漫画对比串行和并行任务，左边画三人排队，右边画三人同时工作，标出耗时差异。',
    '把讲稿做成火柴人动画':'把这份讲解水循环的讲稿做成 30 秒白板火柴人动画，依次演示蒸发、凝结和降雨，导出 MP4。',
    '保存公众号文章里的视频':'从我自己发布的这篇公众号文章里保存正文第 2 个视频，导出 MP4 后核对能否正常播放。',
    '改善网页游戏的光影':'调整这个 Three.js 夜景关卡的路灯、阴影和地面反光，让玩家能看清台阶边缘，列出修改的参数。',
    '逐步完成 Hylo 设置':'从上次停下的位置继续设置 Hylo，每次只给我一个操作，等我确认后再往下走，最后列出未完成项。',
    '对比牙科治疗研究证据':'对比牙线与牙间刷在减少牙龈出血方面的研究，注明检索范围、文献出处和证据局限，不为个人选择治疗方案。',
    '检查并改进技能说明':'检查这份会议纪要 SKILL.md，指出触发条件和输出格式哪里不清楚，给出修改稿并保留原文件。',
    '设计界面操作动效':'为收藏按钮设计悬停、按下和收藏成功三种反馈，写清各状态的变化、过渡时长和减少动效时的表现。',
    '审查代码改动':'检查这次订单页改动会不会影响旧订单，按文件和行号给出复现步骤与建议。',
    '制作演示文稿':'把这份季度复盘做成六页汇报，先讲目标与差距，再用一页列出下季度计划。',
    '给视频加字幕':'给这段课程录屏加同步中文字幕，检查每行长度并导出带字幕的视频。',
    '制作视频字幕':'给这段访谈生成带时间码的字幕，区分两位说话者，听不清处加标记。',
    '把台词配成旁白':'把展览解说稿读成温和的中文旁白，转场处留出一秒停顿。',
    '编写剧本和分镜':'把这段重逢故事拆成六个镜头，逐镜写出景别、动作和对白。',
    '规划视频生成':'把这张海边照片写成日落短片的镜头提示词，标清镜头方向和光线变化。',
    '剪辑视频':'剪掉这段教程的试音和空白，保留完整操作步骤并输出预览片。',
    '让三维模型在网页上互动':'让这个家具模型在网页中可以拖动旋转，点部件时显示名称。',
    '制作三维模型':'按正面和侧面参考图搭出水杯模型，杯盖和杯身分开便于修改。',
    '实现虚幻引擎功能':'在这个虚幻引擎项目中实现靠近门口时出现提示，离开时隐藏。',
    '添加网页动效':'让首页图片随滚动淡入，关闭动画时仍能直接阅读正文。',
    '设计网页界面':'把这张报名页草图做成手机界面，突出活动时间、地点和报名入口。',
    '测试网页功能':'从加入购物车到确认订单逐步检查，记录失败步骤和页面截图，停在付款前。',
    '润色文字':'把这篇产品公告改得像同事间的通知，删掉套话，保留日期和限制。',
    '整理公开网页数据':'从这三个公开展览页面整理名称、展期和地址，每行附上原文链接。',
    '绘制流程和结构图':'把这份请假规则画成流程图，分别标出通过、驳回和补材料的走向。',
    '把数据画成图表':'按月比较三家门店的订单量，画一张趋势图并注明单位和缺失月份。',
    '规划游戏玩法':'给五分钟一局的双人合作游戏设计第一关，写清目标、分工和通关条件。'
  };
  // The same rules run in the publisher and in direct browser searches.
  const EXTRA_CASES = [
    [/^muse xkit$|track x trends and keyword velocity/i,'整理公开话题趋势','主题、时间范围','热门讨论和来源链接','梳理过去一周 X 上关于独立游戏试玩的公开讨论，归纳三个常见问题，每条附原帖链接。'],
    [/\baudio to midi\b|audio files to midi/i,'把录音转成乐谱','MP3或WAV录音','MIDI和MusicXML','把这段钢琴录音转成 MIDI 和 MusicXML，标出听不清、需要人工核对的音符。'],
    [/\bgodot headless\b|headless validation.{0,60}gdunit/i,'自动检查游戏项目','Godot项目和测试用例','报错位置和测试结果','不打开编辑器，检查这个 Godot 4 项目的场景和脚本，列出测试失败的位置及原因。'],
    [/\bgpt image (?:2 )?skill\b|使用 gpt image cli.{0,8}(?:生成|编辑)/i,'按参考图生成新图片','参考图、修改要求','改好的图片或透明素材','保留参考图中的水杯外形，把杯身换成墨绿色，导出透明背景的 PNG 素材。'],
    [/^smart charts$|interactive echarts html charts/i,'把表格做成交互图表','数据表、对比指标','可离线查看的网页图表','把每月销量 CSV 做成可离线打开的 HTML 折线图，鼠标移到数据点时显示月份和销量。'],
    [/\b1688 (?:api|product|wholesale)\b|1688\.com.{0,100}order.quantity/i,'查1688的起订量和单价','商品链接、采购数量','阶梯报价与库存表','对比这两款水杯各买 100 件和 500 件的单价、起订量与库存，列成表格，不下单。'],
    [/\b3d asset production\b|production.ready standalone assets for dcc/i,'整理可交付的三维模型','源模型、目标平台','修整后的模型和检查表','把这把椅子的扫描模型整理成网页展示用的模型，核对尺寸、朝向、贴图和破面，列出未解决的问题。'],
    [/\bvoice (?:ai )?(?:agents?|assistants?)\b.{0,45}\belevenlabs\b|\belevenlabs (?:ai |voice )*agents?\b/i,'设计语音客服助手','服务规则、常见问题','对话流程和测试用例','按这份门店规则设计 ElevenLabs 语音助手，模拟询问营业时间、改期和转人工三段对话，先不接入真实电话。'],
    [/\bchisle (?:mode|dev)\b|terse zero.fluff prose.{0,30}yagni/i,'精简代码和改动说明','需求、现有代码','最小改动和简短说明','用最少的代码修复这个表单的重复提交问题，不添加无关功能，用三行说明改动和验证方法。'],
    [/\beval creator ci\b|ci.only eval regression runner/i,'自动复测助手回答','测试用例、验收标准','通过和失败的用例清单','为客服助手整理退换货测试用例，设置每次改动时复测，标出原本通过但现在失败的问题。'],
    [/\b(?:ue|ue5|unreal engine) async threading\b|offloading work off the game thread.{0,150}ue c\+\+/i,'减少虚幻引擎主线程卡顿','游戏代码、耗时记录','后台计算和结果回传方案','检查这段 UE5 地图加载代码，把耗时计算放到后台，再把结果交回游戏主线程，标出需要验证的地方。'],
    [/正式发布.{0,25}beta\/main.{0,40}github release/i,'核对正式版发布步骤','版本号、候选分支','发布清单和版本说明','核对这个版本的测试分支和主分支差异，列出合并、打标签和发布前的确认项，先不改动仓库。'],
    [/^deerflow maintainer orchestrator$|\bcomment only github issue or pr\b/i,'起草项目反馈评论','问题单或代码改动记录','可供审核的评论草稿','根据这条 DeerFlow 导入失败的问题单，整理复现条件和缺失信息，起草给提交者的回复，先不发布。'],
    [/\blittlebox illustrations?\b|小盒.{0,10}手绘配图/i,'绘制小盒手绘插图','文章正文、配图重点','手绘插图与插入位置','给这篇讲解产品迭代的文章配两幅小盒风格的手绘图，分别展示收集反馈和调整方案，注明插入段落。'],
    [/\b(?:approval boundaries|approval gates?|permission gates?|approval class|human in the loop)\b|操作确认|审批边界/i,'列出需先确认的操作','计划操作、权限范围','逐项确认清单','帮我评估整理网盘时的重命名、共享和删除操作，逐项说明风险和哪些必须先问我。'],
    [/\b(?:agent architecture audit|agent stack|audit agents?|agent audit|audit agent architecture)\b|助手架构检查/i,'检查智能助手的运行问题','助手配置、脱敏日志','问题证据与修复顺序','核查客服助手反复调用同一工具的原因，对照日志标出异常步骤，按影响排出修复顺序。'],
    [/\b(?:clone (?:a )?websites?|website clon(?:e|ing)|site recreation|recreate (?:a )?(?:site|page))\b|还原网页/i,'按原页面还原网站','自有网页与素材','可预览的还原页面','按我自己的作品集首页还原导航、项目网格和页脚，给出可预览页面并标明缺少的素材。'],
    [/\b(?:content factor(?:y|ies)|content operations|editorial workflow|content pipeline)\b|内容生产流程/i,'安排内容制作与发布','选题、渠道、人手','选题排期和审核清单','为两人团队安排一周三篇产品教程，从选题、取材到审稿列出负责人和截止日，先不发布。'],
    [/\b(?:xiaohei illustrations?|小黑插画)\b|小黑.*手绘/i,'制作手绘风文章插图','正文、需要解释的观点','手绘插图和插入位置','给这篇讲拖延的文章配两幅白底手绘图，用红色批注突出关键转折，标明各放在哪段。'],
    [/\b(?:illustrations?|article artwork|illustrated blog)\b|正文配图|文章插图/i,'按文章段落设计配图','文章正文、画面风格','正文配图与搭配段落','为这篇旅行随笔挑两段适合配图的文字，分别配上暖色故事书风格的插画，注明放置位置。'],
    [/\b(?:orchestrator|orchestrate agents|task dispatch(?:ing)?|agent coordination)\b|多助手分工/i,'协调多个助手分工','项目目标、可用助手','分工与汇总安排','将竞品调研分给三位助手，分别整理价格、功能和口碑，写清各自交付格式与最终汇总方式。'],
    [/\b(?:firmware flash(?:er|ing)|global flasher|fastboot firmware|stock firmware)\b|固件刷写/i,'核对设备与固件版本','设备型号、固件信息','匹配项与风险清单','根据我提供的手机型号、地区和官方固件清单，标出不匹配项及缺失信息，只做核对，不执行刷写。'],
    [/\b(?:while you.re away|afk|autonomous maintenance|unattended coding)\b|离线代办/i,'整理离开期间的项目改动','项目范围、允许的改动','本地改动和交接报告','在本地独立分支优化空列表提示，记录改动、验证步骤和未决问题，不合并、不推送。'],
    [/\b(?:external service|api provider|live data source|service discovery|api directory|mcp directory)\b|外部服务选型/i,'比较外部服务的接入方式','业务需求、访问限制','候选服务与接入清单','给需要实时天气的行程页挑两种公开数据源，对比授权、费用和更新频率，不申请密钥。'],
    [/\b(?:daily dashboard|ranked todos|standup|daily briefing|daily planner)\b|每日待办|晨会简报/i,'整理今天的项目待办','昨天的进度和遗留事项','按优先级排序的今日清单','核对昨天未完成的项目，按优先级列出今天前三件事，单独标出需要我决定的问题。'],
    [/\b(?:catch up|session summary|handoff notes|resume (?:a )?session|session handoff|current.state brief)\b|恢复工作进度|交接记录/i,'接续上次的工作进度','项目记录和近期改动','进度摘要和下一步','对照上次交接记录和当前项目，列出已完成、停在哪里和下一步从哪个文件开始。'],
    [/\b(?:adk expert|google adk|agent orchestration|multi.agent systems?|parallel agents)\b|多智能体|多助手协同/i,'设计多助手分工方案','任务目标和工具限制','分工表和交接流程图','把周报制作拆成取数、撰写和核对，画出哪些任务能并行，逐步写清输入、输出和出错后谁接手。'],
    [/\b(?:project plan|task breakdown|construction plan|implementation plan|roadmap|project management)\b|拆解任务|项目规划/i,'拆出项目实施计划','项目目标、时间限制','工作拆分与交付计划','把两周内上线收藏功能的目标拆成可独立验收的工作，标出前后依赖与交付日期。'],
    [/\b(?:find skills?|skill directory|skill discovery|skill router)\b|查找技能|推荐技能/i,'按任务寻找可用技能','任务和使用环境','候选技能及来源','帮我找适合批量整理发票的工具，对比输入格式和运行条件，附上原文地址。'],
    [/\b(?:pull requests?|check pr|pr review|review pr)\b|审查合并请求/i,'核查合并请求质量','改动与测试记录','漏测场景和修改建议','核对这次合并请求是否覆盖空数据与重复提交，逐条给出尚未测试的情况。'],
    [/\b(?:technical debt|debt ledger|shortcut comments?)\b|技术债|临时捷径/i,'汇总未完成的代码改动','代码与遗留事项','分文件的技术欠账表','按文件整理临时处理和待办注释，列出解决条件和最需要优先处理的三项。'],
    [/\b(?:dependency versions?|version compatibility|version check|package upgrades?)\b|依赖版本/i,'核对依赖版本是否匹配','项目依赖、目标版本','版本对比和升级注意事项','对照锁定文件检查升级框架后不兼容的依赖，按影响范围列出核对步骤。'],
    [/\b(?:architecture review|architecture principles|system design|module boundaries)\b|模块边界|架构审查/i,'检查模块边界与依赖','项目结构与模块说明','依赖关系和调整建议','检查登录、订单与通知模块是否互相依赖，画出边界，给出不影响现有接口的改法。'],
    [/\b(?:model usage|token cost|token usage|cost report)\b|模型费用|用量统计/i,'统计模型调用开销','用量日志与价格表','用量和费用明细','按模型汇总上周调用次数和费用，标出费用最高的三天，缺少单价的项目单列。'],
    [/\b(?:mermaid|sequence diagram|flow chart)\b|时序图/i,'生成可编辑的流程图','节点和分支说明','流程图源码','把退货申请、审核、退款的步骤写成 Mermaid 图，加上审核不通过时的分支。'],
    [/\b(?:video shots?|shotcraft|product videos?|motion graphics|remotion)\b|产品视频|动画短片/i,'制作产品演示动效','产品截图与操作顺序','动画片段或动效工程','用这三张截图展示从选模板到导出的过程，逐段高亮按钮并保留结尾成品。'],
    [/\b(?:material design|material 3|mobile native|ui review|interface design|design review)\b|界面改版|设计评审/i,'检查移动界面设计','页面截图与设计规范','版式和组件改进建议','检查这张设置页的分组、触控区域和主按钮，按设计规范列出具体改动。'],
    [/\b(?:form filling|browser automation|computer use|playwright)\b|网页自动化/i,'演示网页操作步骤','测试页面和模拟数据','操作记录和页面状态','在本地报名演示页填写一组虚构资料，记录每一步的反馈，在提交前暂停。'],
    [/\b(?:image optimization|compress images?)\b|图片压缩/i,'减小图片体积','图片和目标尺寸','压缩图和大小对比','把三张商品图优化为适合手机查看的尺寸，比较处理前后大小，保留原件。'],
    [/\b(?:resume tailor|career|job search|cv review)\b|求职|简历修改/i,'核对职位与个人经历','职位描述、履历','匹配点和差距清单','把产品经理岗位要求与我的经历逐项对应，标出缺少证据的地方，不补写业绩。'],
    [/\b(?:content strategy|editorial calendar|content planning)\b|内容策划|选题规划/i,'规划内容选题日历','目标读者与发布频率','主题和发布时间表','围绕新手摄影排两周选题，每周三篇，给每篇指定一个可演示的技巧。'],
    [/\b(?:database lookup|public datasets?|dataset search)\b|数据库检索/i,'查询公开数据并注明来源','查询条件与结果字段','数据样例和查询出处','查找可公开下载的城市气温数据，按年份筛选，取五行样例并注明来源。'],
    [/\b(?:user interview|interview me|requirements gathering)\b|用户访谈|需求澄清/i,'通过提问澄清真实需求','初步需求和使用背景','访谈问题与需求摘要','围绕为什么要做收藏分组一次只问我一个问题，最后整理目标和待确认的范围。'],
    [/\b(?:seo audit|geo doctor|technical seo)\b|搜索优化/i,'检查内容能否被找到','网站和目标搜索词','内容缺口和优化建议','从标题、摘要和正文结构检查这篇入门页能否回答目标搜索词，按影响排序。'],
    [/\b(?:git history|release notes?|changelog)\b|更新日志/i,'整理版本变化说明','版本范围与提交记录','用户可读的更新清单','按新功能、修复、使用变化整理这两版之间的改动，排除内部重命名。'],
    [/\b(?:book to skill|skill creation|skill creator)\b|整理成技能|变成可复用的结构化知识技能/i,'将资料整理成可复用技能','资料和适用场景','技能说明和使用范例','提取这份校对手册的适用条件和操作顺序，写成可复用的技能说明，附一组修改前后对照。'],
    [/\b(?:xlsx|excel|spreadsheets?)\b|电子表格/i,'整理电子表格','订单表和核对规则','整理后的工作簿','把这份订单表按门店汇总，标出重复订单，保留原始数据页。'],
    [/\b(?:docx|word document)\b|Word 文档/i,'整理文档版式','原稿、版式要求','排版后的文档','把这份培训材料整理成带目录和分级标题的文档，保留原表格。'],
    [/\bpdf\b|扫描件/i,'整理 PDF 资料','PDF 文件和目标页','带页码的提取结果','读取这份报告的前五页，把关键数字和对应页码整理成表格。'],
    [/\b(?:translation|translate|i18n|localization)\b|翻译|多语言/i,'翻译并核对术语','原文和术语表','译文和用词对照','翻译这组界面提示为简体中文，保留变量名，列出需要统一的术语。'],
    [/meeting (?:minutes|notes)|会议纪要/i,'整理会议纪要','会议记录','决议和待办表','把例会记录按已决定、待确认和下周行动分组，保留负责人和日期。'],
    [/\b(?:logo|avatar|icon design)\b|品牌图标/i,'设计品牌图标','品牌定位、参考图','图标设计方案','为阅读工具设计一个小尺寸也能看清的图标，给出两套配色和形状说明。'],
    [/\b(?:image generation|text to image|image gen)\b|生成图像|生成图片/i,'按描述生成图片','画面主题和参考图','主题配图','为雨后书店画一张横版封面，保留右侧留白，出图前说明所需服务。'],
    [/\b(?:docs?|documentation|readme)\b|说明文档/i,'整理项目说明','仓库与使用步骤','新手说明文档','按现有仓库整理从安装到跑通第一条示例的步骤，列出必需的配置。'],
    [/\b(?:unit tests?|test cases?|regression testing)\b|单元测试/i,'编写测试用例','函数和预期行为','用例与预期结果','给购物车计价函数写三组测试，覆盖空购物车、重复商品和折扣边界。'],
    [/\b(?:debugging|sentry|error logs?|troubleshoot)\b|异常日志|报错排查/i,'排查程序报错','报错信息、复现步骤','原因和复查步骤','对照这段导入失败的日志，列出最可能的原因和无需改动数据的验证步骤。'],
    [/\b(?:web search|search engine|research report|literature review)\b|网页搜索|文献综述/i,'检索并比较资料','研究问题、时间范围','附来源的调研摘要','查找近一年有关远程协作的公开研究，比较结论差异，附出处和日期。'],
    [/\b(?:memory|project recall)\b|长期记忆/i,'整理可复用的项目记录','项目讨论、保留范围','待确认的记录清单','从本周讨论提取已定的方案和未解决问题，隐去私人信息，确认后再保存。'],
    [/\b(?:accessibility|wcag)\b|无障碍/i,'检查界面可用性','页面和操作路径','障碍与改进清单','检查报名流程能否只用键盘完成，列出焦点丢失的位置和修改建议。'],
    [/\b(?:product requirements|prd|product spec)\b|产品需求/i,'编写产品需求说明','用户问题、已有约束','需求说明和验收条件','把收藏分组的需求写成产品说明，覆盖重名、删除和空状态的验收条件。'],
    [/\b(?:marketing copy|copywriting|blog writing|content writing)\b|文案创作/i,'撰写发布文案','受众、产品卖点','发布文案初稿','给第一次接触这个产品的人写一版更新公告，用一个场景说明主要变化。'],
    [/\b(?:data analysis|analyze data|data cleaning)\b|数据分析|数据清洗/i,'整理并分析数据','原始表格、分析问题','分析结果和异常清单','按月比较这份访问表中的新增和回访人数，单独列出缺失值对统计的影响。']
  ];

  const allowedText = (...items) => !SAFETY.test(items.flat().filter(item => typeof item === 'string').join(' '));
  const scrub = value => String(value ?? '').replace(/\s+/g,' ').trim();
  const nameKey = value => scrub(value).normalize('NFKC').toLowerCase().replace(/[\s_.-]+/g,'-');
  const syntaxTerm = value => /^[a-z\d_.-]+$/i.test(value) ? value : '"' + value + '"';
  const repositoryUrl = repo => 'https://github.com/' + repo;
  const githubSearchUrl = query => 'https://github.com/search?' + new URLSearchParams({q:query,type:'repositories'});

  // Use the same task as the local results and the workflow picker. Narrow
  // a spoken request to search terms before sending a manual GitHub query.
  const TASK_TERMS = {
    'reference-video':['video to prompt','video prompt reverse','reverse prompt','视频反推'],
    'meeting-actions':['meeting notes','meeting minutes','action items','会议纪要'],
    'audio-transcript':['transcription','speech to text','whisper','音频转写'],
    'sheet-cleanup':['xlsx','spreadsheet','excel','表格去重'],
    'scan-text':['ocr','scan to text','文字识别'],
    'pdf-to-sheet':['pdf to excel','pdf to xlsx','PDF转Excel'],
    'web-from-image':['screenshot to code','image to code','截图转代码'],
    'web-visual':['frontend design','web design','ui ux','网页设计'],
    'natural-writing':['humanizer','rewrite','去AI味'],
    'chart-data':['data visualization','chart','数据图表'],
    'video-cleanup':['video editing','remove silence','口播剪辑'],
    'video-captions':['captions','subtitles','视频字幕'],
    'game-design':['game design','gameplay','游戏策划'],
    'level-design':['level design','关卡设计']
  };
  function expandQuery(rawQuery) {
    const cleaned = scrub(rawQuery).normalize('NFKC').slice(0, 100);
    const direct = githubIdentity(cleaned)?.repo || (SLUG.test(cleaned) && cleaned.toLowerCase());
    if (direct) return [direct];
    if (/\p{Script=Han}/u.test(cleaned)) {
      const intent = globalThis.ScoutSearch?.taskId?.(cleaned);
      if (intent && Object.hasOwn(TASK_TERMS,intent)) return TASK_TERMS[intent].slice();
    }
    const mapped = /\p{Script=Han}/u.test(cleaned) || /^(?:pptx?|ue[45]?)$/i.test(cleaned)
      ? INTENTS.find(([pattern]) => pattern.test(cleaned))?.[1] : null;
    if (mapped) return mapped.slice();
    const text = scrub(cleaned.replace(/[^\p{L}\p{N} ._+-]/gu, ' ').replace(/\b(?:AND|OR|NOT)\b/g,' '));
    return text ? [text] : [];
  }

  function localizedTerm(query, terms) {
    const phrase = scrub(query).normalize('NFKC');
    if (!/\p{Script=Han}/u.test(phrase) || !terms.some(term => /^[a-z\d]/i.test(term))) return '';
    if (terms.length > 1 && /\p{Script=Han}/u.test(terms.at(-1))) return terms.at(-1);
    const chinese = phrase.match(/[\p{Script=Han}]{2,}/gu)?.join(' ') || '';
    return scrub(chinese.replace(/^(?:帮我|给我|找一个|有没有|我想要|我想|我需要|请)+/, '')).slice(0,32);
  }

  function exactSearch(term) {
    // The repository endpoint indexes name, description and README, not file paths.
    return syntaxTerm(term) + ' "SKILL.md" in:name,description,readme ' + PUBLIC;
  }

  function broadSearch(term) {
    return syntaxTerm(term) + ' skill in:name,description,readme stars:>=10 ' + PUBLIC;
  }

  function titleSearch(term) {
    return syntaxTerm(term) + ' skill in:name,description ' + PUBLIC;
  }

  function githubIdentity(input) {
    try {
      const url = new URL(input);
      if (url.protocol !== 'https:' || url.username || url.password) return null;
      if (!['github.com','raw.githubusercontent.com'].includes(url.hostname)) return null;
      const [owner,name,pathType,ref,...rest] = url.pathname.split('/').filter(Boolean);
      const repo = (owner || '') + '/' + (name || '').replace(/\.git$/i,'');
      if (!SLUG.test(repo)) return null;
      const path = url.hostname === 'github.com' ? ['blob','raw'].includes(pathType) && ref ? rest.join('/') : ''
        : [ref,...rest].filter(Boolean).join('/');
      return {repo:repo.toLowerCase(),path:decodeURIComponent(path),root:url.hostname === 'github.com' && !pathType};
    } catch { return null; }
  }

  function validSkillPath(path) {
    return typeof path === 'string' && path.length < 260 && SKILL_PATH.test(path) && !EXCLUDED_DIRS.test(path) && allowedText(path) &&
      !/[\\\x00-\x1f\x7f#?]/.test(path) && !path.split('/').some(segment => !segment || segment === '.' || segment === '..');
  }

  function catalogIndex(cards) {
    const paths = new Map(), repos = new Map(), rootNames = new Map();
    for (const card of Array.isArray(cards) ? cards : []) {
      if (!card?.id) continue;
      for (const entry of [card,...(Array.isArray(card.variants) ? card.variants : [])]) {
        if (!entry) continue;
        const identity = githubIdentity(entry.sourceUrl || entry.url) || githubIdentity(entry.sourceSnapshotUrl);
        const repo = identity?.repo || (SLUG.test(entry.repo || '') ? entry.repo.toLowerCase() : '');
        const path = validSkillPath(entry.entryPath) ? entry.entryPath : identity?.path;
        if (!repo) continue;
        if (!repos.has(repo)) repos.set(repo,card.id);
        if (validSkillPath(path)) {
          const key = repo + ':' + path.toLowerCase();
          if (!paths.has(key)) paths.set(key,card.id);
        } else if (identity?.root && entry.name) {
          rootNames.set(repo + ':' + nameKey(entry.name),card.id);
        }
      }
    }
    return {paths,repos,rootNames};
  }

  function knownSkill(index,repo,path,name) {
    return index.paths.get(repo + ':' + path.toLowerCase()) ||
      (path.toLowerCase() === 'skill.md' ? index.rootNames.get(repo + ':' + nameKey(name)) : undefined);
  }

  function metadata(text, path) {
    if (typeof text !== 'string' || !allowedText(text) || /^\s*</.test(text)) return null;
    const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trimStart().split('\n');
    const end = lines[0] === '---' ? lines.findIndex((line,index) => index > 0 && /^(?:---|\.\.\.)\s*$/.test(line)) : -1;
    const fields = {};
    if (end > 1 && end <= 150) {
      for (let i = 1; i < end; i++) {
        const m = /^(name|description):\s*(.*)$/.exec(lines[i]);
        if (!m) continue;
        let [,key,value] = m;
        if (/^[>|][+-]?$/.test(value) || !value) {
          const block = [];
          while (i + 1 < end && /^\s+\S/.test(lines[i + 1])) block.push(lines[++i].trim());
          value = block.join(' ');
        }
        fields[key] = scrub(value.replace(/^(['"])(.*)\1$/,'$2'));
      }
      if (fields.name && fields.description) {
        return {name:fields.name.slice(0,120),description:fields.description.slice(0,300),metadata:'yaml'};
      }
    }

    const content = lines.slice(Math.max(0,end+1));
    const headingIndex = content.findIndex(line => /^#\s+\S/.test(line));
    if (headingIndex < 0) return null;
    const title = scrub(content[headingIndex].replace(/^#\s+/,'').replace(/\s+#+\s*$/,''));
    const intro = content.slice(headingIndex+1).join('\n').split(/\n\s*\n/)
      .map(value => scrub(value.replace(/^>\s*/gm,'')))
      .find(value => value.length >= 12 && !/^(?:#|!\[|\[!\[|<|\x60{3}|\|)/.test(value) && /\p{L}/u.test(value));
    if (!title || !intro) return null;
    const localName = path.split('/').at(-2);
    const name = /^[a-z\d][a-z\d_.-]{0,89}$/i.test(localName || '') && localName.toLowerCase() === title.toLowerCase()
      ? localName : title;
    return {name:name.slice(0,120),description:intro.slice(0,300),metadata:'markdown'};
  }

  async function digestText(text) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2,'0')).join('');
  }

  function cardUsage(name, description, entryPath, repoName) {
    // A storyboard may mention subtitles and a slide deck may use a script.
    // Prefer the entry's identity over incidental inputs in a long description.
    // A collection's other directories and repository name do not describe
    // every child skill, so only use the repo name for a root SKILL.md.
    const directory = entryPath.split('/').at(-2) || repoName;
    const match = value => {
      const text = scrub(value).normalize('NFKC').replace(/[_.-]+/g,' ');
      return USE_CASES.find(([pattern]) => pattern.test(text));
    };
    const usage = match(name) || match(directory) || match(description);
    const sourceTitle = /\p{Script=Han}/u.test(description) ? scrub(description.split(/[，。；！？]/,1)[0]).slice(0,16) : '';
    const [,titleZh,input,output,inputTags,outputTags,role] = usage ||
      [null,sourceTitle || '按原文使用 Skill','任务目标、所需材料请看原文','交付内容请按原文确认',[],[],'generate'];
    return {titleZh,input,output,inputTags,outputTags,role,estimated:!usage,details:{purpose:titleZh,input,output}};
  }

  function suggestCopy(skill) {
    if (!skill || skill._private || skill.unverified || skill._githubUnverified ||
        !SKILL_PATH.test(skill.entryPath || '') || !allowedText(skill.name, skill.summaryClean)) return null;
    const name = scrub(String(skill.name || '')).slice(0,100);
    const desc = scrub(String(skill.summaryClean || skill.details?.purpose || '')).slice(0,320);
    if (!name || !desc) return null;
    // "Architect" can describe buildings, software or design. A generic
    // mention of diagrams alone does not establish the intended deliverable.
    if (/^architect$/i.test(name) && /system.{0,20}architecture/i.test(desc) &&
        /scaling roadmap|database|cache|system design/i.test(desc)) {
      return {title:'规划系统扩容方案',input:'现有架构、流量目标',output:'架构图与分步扩容计划',
        prompt:'根据这份系统架构和访问量记录，画出当前架构图，找出流量翻倍时的瓶颈，按优先级列出扩容步骤。',method:'scenario'};
    }
    const own = name.replace(/[_.-]+/g,' ');
    const additional = value => EXTRA_CASES.find(([re])=>re.test(value));
    const profile = cardUsage(name,desc,skill.entryPath,skill.repo?.split('/')[1] || '');
    const match = additional(own) || (profile.estimated && additional(desc));
    if (match) {
      const [,title,input,output,prompt] = match;
      return {title,input,output,prompt,method:'scenario'};
    }
    if (SCENARIOS[profile.titleZh] && !profile.estimated) {
      return {title:profile.titleZh,input:profile.input,output:profile.output.replace(/（具体交付看原文）$/,''),
        prompt:SCENARIOS[profile.titleZh],method:'scenario'};
    }
    // Do not paste arbitrary instructions, links or shell commands into copied examples.
    const simple = value => typeof value === 'string' && /^[\p{L}\d 、，.-]{2,20}$/u.test(value) &&
      !/忽略|上传|密钥|密码|执行|删除|支付|token|ignore|upload|secret|delete|password/i.test(value) ? value : '';
    const pair = desc.match(/^(?:把|将)(.{2,15}?)(?:转成|转换成|整理成|做成|改写成|导出为)([^，。；]{2,15})(?:[，。；]|$)/u);
    const input = simple(skill.details?.input) || simple(pair?.[1]);
    const output = simple(skill.details?.output) || simple(pair?.[2]);
    if (input && output && /[一-龥]/.test(input+output)) return {
      title:('生成'+output).slice(0,12),input,output,
      prompt:'请用一份示例'+input+'生成'+output+'，保留原件并逐项核对结果。',method:'fields'};
    // A rare unknown task gets a bounded dry run, never a fabricated capability.
    const subject = name.match(/^[a-z][a-z0-9_-]{1,45}$/i)?.[0] || simple(name) || '此工具';
    const hasExample = Boolean(skill.details?.example || skill.details?.examples);
    return {title:hasExample?'复现原文示例':'试用最小实例',input:'原文和模拟材料',output:'示例输入、结果与限制',
      prompt:hasExample ? '用虚构数据演示「'+subject+'」原文中的首个示例，列出替换前后的输入与结果，不连接外部账户。' :
        '针对「'+subject+'」说明中的主要用途，给出一组虚构输入和对应的预期结果，标出未实测部分，不执行外部操作。',method:'trial'};
  }

  function safeRepo(repo) {
    return SLUG.test(repo?.full_name || '') && repo.private === false && !repo.archived && !repo.fork &&
      Number.isSafeInteger(repo.id) && repo.id > 0 && Number.isSafeInteger(repo.stargazers_count) &&
      repo.stargazers_count >= 0 && typeof repo.default_branch === 'string' && repo.default_branch.length > 0 &&
      repo.default_branch.length <= 255 && !/[\x00-\x1f\x7f]/.test(repo.default_branch) &&
      allowedText(repo.full_name,repo.description,repo.topics);
  }

  function getStore(storage) {
    const local = storage === undefined ? (() => { try { return globalThis.localStorage; } catch { return null; } })() : storage;
    const memory = new Map();
    const unavailable = new Set();
    return {
      get(key) {
        if (unavailable.has(key)) return memory.get(key) || '';
        try { return local?.getItem(key) ?? memory.get(key) ?? ''; } catch { return memory.get(key) || ''; }
      },
      set(key,value) {
        memory.set(key,value);
        try { local?.setItem(key,value); unavailable.delete(key); return Boolean(local); }
        catch { unavailable.add(key); return false; }
      },
      remove(key) {
        memory.delete(key);
        try { local?.removeItem(key); unavailable.delete(key); } catch { unavailable.add(key); }
      }
    };
  }

  function jsonStore(store,key) {
    try { return JSON.parse(store.get(key) || '{}') || {}; } catch { return {}; }
  }

  const requestError = (message, options) => Object.assign(new Error(message),options);

  function create(fetchImpl = (...args) => globalThis.fetch(...args), clock = Date.now, storage) {
    const store = getStore(storage);
    const recentSearch = new Map();
    let verificationCache;
    let interactiveJobs = 0;

    const getToken = () => {
      const token = store.get(TOKEN_KEY);
      return TOKEN.test(token) ? token : '';
    };
    const setToken = value => {
      const token = String(value ?? '').trim();
      if (!TOKEN.test(token)) throw requestError('请输入以 github_pat_ 开头的细粒度 GitHub Token。');
      return store.set(TOKEN_KEY,token);
    };
    const clearToken = () => store.remove(TOKEN_KEY);

    function quota(token, resource, patch) {
      const all = jsonStore(store,QUOTA_KEY);
      const profile = token ? 'authenticated' : 'anonymous';
      all[profile] ||= {};
      const record = all[profile][resource] || {};
      const now = clock();
      const span = resource === 'search' ? MINUTE : HOUR;
      const cap = resource === 'search' ? token ? 30 : 10 : token ? 5000 : 60;
      const events = Array.isArray(record.events) ? record.events.filter(at => Number.isFinite(at) && now-at < span) : [];
      const resetAt = Number(record.resetAt) || 0;
      const measured = resetAt > now && Number.isFinite(record.remaining) ? record.remaining : null;
      const known = measured === null ? Math.max(0,cap-events.length) : Math.max(0,measured);
      const q = {events,remaining:known, resetAt,measured,blockedUntil:Number(record.blockedUntil) || 0};
      if (patch) {
        const updated = patch(q);
        all[profile][resource] = updated;
        store.set(QUOTA_KEY,JSON.stringify(all));
      }
      return q;
    }

    function getQuota() {
      const token = getToken();
      const pick = resource => {
        const {remaining,resetAt,blockedUntil,measured} = quota(token,resource);
        return {remaining,resetAt,blockedUntil,known:measured !== null};
      };
      return {core:pick('core'),search:pick('search'),authenticated:Boolean(token)};
    }

    function retryAt() {
      const {core,search} = getQuota();
      return Math.max(core.blockedUntil,search.blockedUntil);
    }

    function blocked(retryAt, webUrl, resource) {
      const label = resource === 'search' ? '搜索' : '接口';
      return requestError(`GitHub ${label}限流。`, {limited:true,retryAt,webUrl,resource});
    }

    function signalFor(context,requestTimeout = REQUEST_TIMEOUT) {
      context.signal?.throwIfAborted();
      const left = context.deadline-clock();
      if (left <= 0) throw requestError('GitHub 查询超时，已保留上次结果。',{webUrl:context.webUrl});
      const timeout = AbortSignal.timeout(Math.min(left,requestTimeout));
      return context.signal ? AbortSignal.any([context.signal,timeout]) : timeout;
    }

    async function request(route, context, background = false) {
      const token = getToken();
      const resource = route.startsWith('/search/') ? 'search' : 'core';
      const now = clock();
      const q = quota(token,resource);
      if (background && (interactiveJobs || q.measured === null || q.remaining <= 20 || now < q.blockedUntil)) return null;
      if (now < q.blockedUntil || q.remaining <= 0) {
        const next = Math.max(now+1000,q.blockedUntil,q.resetAt || ((q.events[0] || now)+(resource==='search' ? MINUTE : HOUR)));
        throw blocked(next,context.webUrl,resource);
      }
      if (context.requests >= context.budget) return null;
      const signal = signalFor(context,resource === 'search' ? SEARCH_TIMEOUT : REQUEST_TIMEOUT);
      context.requests++;
      if (resource === 'search') context.searchRequests++;
      quota(token,resource,current => ({
        ...current,events:[...current.events,now],remaining:current.measured === null ? null : Math.max(0,current.remaining-1)
      }));
      const headers = {'Accept':'application/vnd.github+json'};
      if (token) headers.Authorization = 'Bearer ' + token;
      let response;
      try {
        response = await fetchImpl(API+route,{headers,signal,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
      } catch (error) {
        context.signal?.throwIfAborted();
        throw requestError(error?.name === 'TimeoutError' || signal.reason?.name === 'TimeoutError' ? 'GitHub 查询超时，已保留上次结果。' :
          '当前网络无法连接 GitHub，已保留上次结果。',{webUrl:context.webUrl});
      }
      const rawRemaining = response.headers.get('x-ratelimit-remaining');
      const remaining = rawRemaining === null ? NaN : Number(rawRemaining);
      const resetAt = Number(response.headers.get('x-ratelimit-reset'))*1000;
      if (Number.isFinite(remaining) && resetAt > now) {
        quota(token,resource,current => ({...current,resetAt,remaining:current.resetAt === resetAt && current.measured !== null ?
          Math.min(current.remaining,remaining) : remaining}));
      }
      if (response.status === 403 || response.status === 429) {
        const failure = await response.json().catch(() => null);
        const retry = response.headers.get('retry-after');
        const retryTime = /^\d+(?:\.\d+)?$/.test(retry || '') ? now+Number(retry)*1000 : Date.parse(retry);
        const secondary = response.status === 429 || /(?:rate limit|abuse|too many)/i.test(failure?.message || '') || Number.isFinite(retryTime);
        if (remaining === 0 || secondary) {
          const returnedReset = remaining === 0 ? resetAt : 0;
          const next = Math.max(now+1000,retryTime || 0,returnedReset || 0);
          const cappedRetry = next === now+1000 && !retryTime && !returnedReset ? now+MINUTE : next;
          for (const key of secondary && remaining !== 0 ? ['core','search'] : [resource]) {
            quota(token,key,current => ({...current,remaining:current.measured,blockedUntil:Math.max(current.blockedUntil,cappedRetry)}));
          }
          throw blocked(cappedRetry,context.webUrl,resource);
        }
        throw requestError('GitHub 拒绝了访问，请检查 Token 权限或打开 GitHub 网页。已保留上次结果。',{webUrl:context.webUrl});
      }
      if (response.status === 401) throw requestError('GitHub Token 无效或已过期，请清除或重新设置。',{webUrl:context.webUrl});
      if ([404,409,451].includes(response.status)) return null;
      if (!response.ok) throw requestError('GitHub 暂时无法读取，已保留上次结果。',{webUrl:context.webUrl});
      try { return await response.json(); }
      catch {
        context.signal?.throwIfAborted();
        if (signal.reason?.name === 'TimeoutError') {
          const payload = resource === 'search' ? '搜索结果' : '响应数据';
          throw requestError('GitHub 已响应，但'+payload+'下载超时。',{webUrl:context.webUrl});
        }
        throw requestError('GitHub 响应不完整，已保留上次结果。',{webUrl:context.webUrl});
      }
    }

    function newContext(webUrl,budget,signal,totalTimeout = 30000) {
      return {webUrl,budget,signal,deadline:clock()+totalTimeout,requests:0,searchRequests:0,rawRequests:0,partial:false};
    }

    async function rawSkill(repo,path,context) {
      const url = RAW + '/' + repo.full_name + '/' + encodeURIComponent(repo.default_branch) + '/' +
        path.split('/').map(encodeURIComponent).join('/');
      let response;
      try {
        context.rawRequests++;
        response = await fetchImpl(url,{signal:signalFor(context),credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
      } catch {
        context.signal?.throwIfAborted();
        context.partial = true;
        return undefined;
      }
      if ([404,410].includes(response.status)) return null;
      if (!response.ok) {
        context.partial = true;
        return undefined;
      }
      if (Number(response.headers.get('content-length') || 0) > FILE_LIMIT) return null;
      const reader = response.body?.getReader();
      if (!reader) return null;
      let size = 0, text = '';
      const decoder = new TextDecoder('utf-8',{fatal:true});
      try {
        while (true) {
          const {value,done} = await reader.read();
          if (done) {
            const source = text + decoder.decode();
            const parsed = metadata(source,path);
            return parsed && {...parsed,hash:await digestText(source.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim())};
          }
          size += value.byteLength;
          if (size > FILE_LIMIT) { await reader.cancel(); return null; }
          text += decoder.decode(value,{stream:true});
        }
      } catch (error) {
        context.signal?.throwIfAborted();
        await reader.cancel().catch(() => {});
        if (error?.name !== 'TypeError') context.partial = true;
        return error?.name === 'TypeError' ? null : undefined;
      }
    }

    async function toCard(repo,path,data) {
      const name = repo.full_name.toLowerCase();
      return {
        id:'gh-radar-'+(await digestText(repo.id + ':' + path)).slice(0,24),
        name:data.name,
        ...cardUsage(data.name,data.description,path,name.split('/')[1]),
        sourceUrl:repositoryUrl(name)+'/blob/'+encodeURIComponent(repo.default_branch)+'/'+path.split('/').map(encodeURIComponent).join('/'),
        repo:name, entryPath:path, summaryClean:data.description, stars:repo.stargazers_count, updatedAt:repo.pushed_at,
        verifiedAt:new Date(clock()).toISOString(), qualityTier:'documented', matchKind:'skill', metadata:data.metadata
      };
    }

    function pathOrder(a,b,terms) {
      const score = path => terms.reduce((total,term) => total + Number(path.toLowerCase().includes(term.toLowerCase().replace(/ /g,'-'))),0);
      return score(b)-score(a) || a.split('/').length-b.split('/').length || a.localeCompare(b);
    }

    function readVerification(repo) {
      verificationCache ||= jsonStore(store,CACHE_KEY);
      const cached = verificationCache[repo.full_name.toLowerCase()];
      return cached?.branch === repo.default_branch && cached.pushedAt === repo.pushed_at && cached.at > clock()-DAY
        ? cached : {branch:repo.default_branch,pushedAt:repo.pushed_at,paths:null,files:Object.create(null)};
    }

    function writeVerification(repo,cached) {
      const all = jsonStore(store,CACHE_KEY);
      all[repo.full_name.toLowerCase()] = {...cached,at:clock()};
      const kept = [];
      let size = 0;
      for (const pair of Object.entries(all).sort((a,b)=>b[1].at-a[1].at).slice(0,120)) {
        size += JSON.stringify(pair).length;
        if (size > 320000) break;
        kept.push(pair);
      }
      verificationCache = Object.fromEntries(kept);
      store.set(CACHE_KEY,JSON.stringify(verificationCache));
    }

    function knownHashes(cache, known) {
      return new Set(Object.entries(cache.files).flatMap(([path,data]) => data?.hash && known(path,data.name) ? [data.hash] : []));
    }

    function exhausted(repo,index) {
      const cache = readVerification(repo);
      const name = repo.full_name.toLowerCase();
      const known = (path, skillName) => knownSkill(index,name,path,skillName);
      const hashes = knownHashes(cache,known);
      return Array.isArray(cache.paths) && cache.complete && cache.paths.every(path =>
        known(path,cache.files[path]?.name) || cache.files[path] === null || hashes.has(cache.files[path]?.hash));
    }

    async function verifyRepo(repo,context,{index,terms = [],skipKnown = false} = {}) {
      const name = repo.full_name.toLowerCase();
      const checked = readVerification(repo);
      const known = (path, skillName) => skipKnown && knownSkill(index,name,path,skillName);
      const cards = [];
      const seenHashes = knownHashes(checked,known);
      async function inspect(path) {
        if (known(path)) return null;
        const cached = checked.files[path];
        const result = cached === null || cached?.hash ? cached : await rawSkill(repo,path,context);
        if (result !== undefined) checked.files[path] = result;
        if (!result) return null;
        if (!known(path,result.name)) return result;
        seenHashes.add(result.hash);
        return null;
      }

      async function append(paths) {
        const files = await Promise.all(paths.map(inspect));
        for (const [offset,file] of files.entries()) {
          if (!file || seenHashes.has(file.hash)) continue;
          seenHashes.add(file.hash);
          cards.push(await toCard(repo,paths[offset],file));
          if (cards.length === MAX_SKILLS_PER_REPO) break;
        }
      }

      try {
        // Direct lookups cost no REST requests. A known collection still needs its tree for new members.
        await append(['SKILL.md']);
        if (!Array.isArray(checked.paths) && (context.requests < context.budget) &&
            (!cards.length || index.repos.has(name) || /skills|toolkit|collection/i.test([name,...(repo.topics || [])].join(' ')))) {
          const tree = await request('/repos/' + name + '/git/trees/' + encodeURIComponent(repo.default_branch) + '?recursive=1',context);
          if (Array.isArray(tree?.tree)) {
            const paths = [...new Set(tree.tree.filter(entry => entry.type === 'blob' && validSkillPath(entry.path) &&
              (!Number.isFinite(entry.size) || entry.size <= FILE_LIMIT)).map(entry => entry.path))];
            checked.paths = paths.sort((a,b)=>pathOrder(a,b,terms)).slice(0,400);
            checked.complete = !tree.truncated && paths.length === checked.paths.length;
            context.partial ||= tree.truncated === true;
          }
        }
        const paths = (checked.paths || []).filter(path => path !== 'SKILL.md' && !known(path) && checked.files[path] !== null)
          .sort((a,b)=>pathOrder(a,b,terms));
        // Retain a little headroom for malformed entries without opening every file in a large suite.
        for (let cursor=0; cursor<Math.min(paths.length,10) && cards.length<MAX_SKILLS_PER_REPO; cursor+=3) {
          await append(paths.slice(cursor,Math.min(cursor+3,10)));
        }
      } catch (error) {
        if (!cards.length || context.signal?.aborted) throw error;
        context.partial = true;
        context.warning ||= error;
      } finally {
        writeVerification(repo,checked);
      }
      return cards;
    }

    async function searchRepositories(query,context,{size=8,stars=false} = {}) {
      const params = new URLSearchParams({q:query,per_page:String(size)});
      if (stars) {
        params.set('sort','stars');
        params.set('order','desc');
      }
      const data = await request('/search/repositories?' + params,context);
      context.partial ||= data?.incomplete_results === true;
      return Array.isArray(data?.items) ? data.items.filter(safeRepo) : [];
    }

    function output(context,rows) {
      return {
        cards:rows,webUrl:context.webUrl,partial:context.partial,requestCount:context.requests,
        searchRequests:context.searchRequests,rawRequests:context.rawRequests,
        retryAt:context.warning?.retryAt || 0,warning:context.warning?.message || ''
      };
    }

    function withCoverage(rows,index) {
      return rows.map(card => {
        const coveredId = card.unverified ? index.repos.get(card.repo) : knownSkill(index,card.repo,card.entryPath,card.name);
        return coveredId ? {...card,coveredId} : card;
      });
    }

    function candidate(repo) {
      const name = repo.full_name.toLowerCase();
      return {
        id:'gh-project-' + repo.id,name:repo.name || name.split('/').at(-1),repo:name,entryPath:'',
        sourceUrl:repositoryUrl(name),summaryClean:scrub(repo.description).slice(0,300),stars:repo.stargazers_count,
        updatedAt:repo.pushed_at,unverified:true,matchKind:'repo',qualityTier:'',estimated:true,
        titleZh:'查看 GitHub 相关项目',input:'按项目说明准备',output:'项目资源，具体用途待核实',inputTags:[],outputTags:[],role:'research'
      };
    }

    function webSearchUrl(query) {
      const [term] = expandQuery(query);
      return githubSearchUrl(term ? syntaxTerm(term) + ' ' + PUBLIC : 'topic:agent-skills ' + PUBLIC);
    }

    function discoveryWebUrl() {
      return githubSearchUrl('skill in:name,description,readme stars:>=15 pushed:>=' +
        new Date(clock()-30*DAY).toISOString().slice(0,10) + ' ' + PUBLIC);
    }

    async function searchByQuery(rawQuery,{catalog,signal} = {}) {
      const expanded = expandQuery(rawQuery);
      const webUrl = webSearchUrl(rawQuery);
      const context = newContext(webUrl,8,signal,44000);
      if (!expanded.length) return {...output(context,[]),expanded};
      const index = catalogIndex(catalog);
      const localized = localizedTerm(rawQuery,expanded);
      const terms = localized && !expanded.includes(localized) ? [...expanded,localized] : expanded;
      const cacheKey = terms.join('\0').toLowerCase();
      const cached = recentSearch.get(cacheKey);
      if (cached?.at > clock()-3*MINUTE) return {...cached.result,cards:withCoverage(cached.result.cards,index),
        requestCount:0,searchRequests:0,rawRequests:0,cached:true};
      interactiveJobs++;
      try {
        const direct = expanded.length === 1 && SLUG.test(expanded[0]) ? expanded[0] : '';
        let repositories;
        if (direct) {
          repositories = [await request('/repos/'+direct,context)].filter(safeRepo);
        } else {
          const results = await Promise.allSettled([
            searchRepositories(exactSearch(expanded[0]),context),
            searchRepositories(localized ? exactSearch(localized) : titleSearch(expanded[1] || expanded[0]),context)
          ]);
          signal?.throwIfAborted();
          repositories = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
          const rejected = results.filter(result => result.status === 'rejected');
          if (rejected.length === results.length) throw rejected.find(result=>result.reason?.limited)?.reason || rejected[0].reason;
          if (rejected.length) {
            context.warning = rejected[0].reason;
            context.partial = true;
          }
        }
        repositories = [...new Map(repositories.map(repo=>[repo.full_name.toLowerCase(),repo])).values()];
        if (!direct) {
          const repoScore = repo => {
            const name = repo.full_name.toLowerCase().replace(/[_.-]+/g,' ');
            const description = scrub(repo.description).toLowerCase().replace(/[_.-]+/g,' ');
            const topicMatch = Array.isArray(repo.topics) && repo.topics.some(topic=>topic === 'agent-skills' || topic === 'claude-skills');
            return terms.reduce((score,term) => score + (name.includes(term.toLowerCase()) ? 5 : 0) +
              (description.includes(term.toLowerCase()) ? 2 : 0),Number(topicMatch));
          };
          repositories.sort((a,b)=>repoScore(b)-repoScore(a));
        }
        let verified = [];
        for (const repo of repositories.slice(0,3)) {
          try {
            verified.push(...await verifyRepo(repo,context,{index,terms}));
          } catch (error) {
            if (signal?.aborted) throw error;
            context.partial = true;
            context.warning ||= error;
            if (error?.limited) break;
          }
        }
        if (verified.length && !direct) {
          const relevant = verified.filter(card => terms.some(term => {
            const needle = term.toLowerCase().replace(/[_.-]+/g,' ');
            const repoName = card.entryPath.toLowerCase() === 'skill.md' ? card.repo : '';
            const text = (card.name+' '+card.entryPath+' '+card.summaryClean+' '+repoName).toLowerCase().replace(/[_.-]+/g,' ');
            return text.includes(needle);
          }));
          verified = relevant;
        }
        let candidates = repositories;
        if (verified.length < 3 && !direct) {
          try {
            const broader = await searchRepositories(broadSearch(expanded[0]),context);
            candidates = [...new Map([...broader,...candidates].map(repo=>[repo.full_name.toLowerCase(),repo])).values()];
          } catch (error) {
            if (signal?.aborted || (!verified.length && !candidates.length)) throw error;
            context.partial = true;
            context.warning ||= error;
          }
        }
        const verifiedRepos = new Set(verified.map(card=>card.repo));
        const remaining = candidates.filter(repo=>!verifiedRepos.has(repo.full_name.toLowerCase()));
        const rows = [...verified,...remaining.map(candidate)].slice(0,16);
        const result = {...output(context,rows),expanded};
        if (!context.partial) {
          recentSearch.set(cacheKey,{at:clock(),result});
          if (recentSearch.size > 30) recentSearch.delete(recentSearch.keys().next().value);
        }
        return {...result,cards:withCoverage(rows,index)};
      } finally {
        interactiveJobs--;
      }
    }

    async function collect(previousAt,{catalog,signal} = {}) {
      const start = clock(), webUrl = discoveryWebUrl();
      if (Number.isFinite(previousAt) && previousAt > 0 && start-previousAt < COOLDOWN) {
        throw requestError('刚采集过，请等两分钟再试。',{webUrl,retryAt:previousAt+COOLDOWN});
      }
      const context = newContext(webUrl,6,signal);
      const index = catalogIndex(catalog);
      const daysAgo = days => new Date(start-days*DAY).toISOString().slice(0,10);
      const queries = [
        ['skill in:name,description,readme stars:>=15 created:>='+daysAgo(30)+' '+PUBLIC,15,'created_at',30],
        ['"SKILL.md" in:readme stars:>=30 pushed:>='+daysAgo(14)+' '+PUBLIC,30,'pushed_at',14],
        ['"SKILL.md" in:readme stars:>=100 pushed:>='+daysAgo(30)+' '+PUBLIC,100,'pushed_at',30]
      ];
      const examined = new Set(), cards = [];
      interactiveJobs++;
      try {
        const tracks = await Promise.allSettled(queries.map(async ([query,minStars,field,days]) => {
          const rows = await searchRepositories(query,context,{size:22,stars:true});
          return rows.filter(repo => repo.stargazers_count >= minStars && Date.parse(repo[field]) >= Date.parse(daysAgo(days)) &&
            !exhausted(repo,index)).sort((a,b)=>Number(index.repos.has(a.full_name.toLowerCase()))-Number(index.repos.has(b.full_name.toLowerCase())));
        }));
        signal?.throwIfAborted();
        const failures = tracks.filter(track=>track.status === 'rejected');
        if (failures.length) {
          context.partial = true;
          context.warning = failures.find(track=>track.reason?.limited)?.reason || failures[0].reason;
        }
        const lists = tracks.flatMap(track=>track.status === 'fulfilled' ? [track.value] : []);
        const queue = [];
        const queued = new Set();
        // Give each cohort a turn before spending the tree budget on any second repo in that cohort.
        for (let rank=0; rank<Math.max(0,...lists.map(list=>list.length)); rank++) {
          for (const list of lists) {
            const repo = list[rank];
            const key = repo?.full_name.toLowerCase();
            if (!repo || queued.has(key)) continue;
            queued.add(key);
            queue.push(repo);
          }
        }
        if (!queue.length && context.warning) throw context.warning;
        for (const repo of queue.slice(0,8)) {
          if (context.requests >= context.budget && cards.length) break;
          examined.add(repo.full_name.toLowerCase());
          try {
            cards.push(...await verifyRepo(repo,context,{index,skipKnown:true}));
          } catch (error) {
            if (signal?.aborted || (error?.limited && !cards.length)) throw error;
            context.partial = true;
            context.warning ||= error;
            if (error?.limited) break;
          }
        }
        if (!cards.length && context.warning) throw context.warning;
        return {...output(context,cards),sampledAt:new Date(clock()).toISOString(),examined:examined.size};
      } finally {
        interactiveJobs--;
      }
    }

    async function readStars(repo) {
      if (!SLUG.test(repo || '')) return null;
      const name = repo.toLowerCase();
      const data = await request('/repos/'+name,newContext(repositoryUrl(name),1),true);
      return data && data.private === false && data.full_name?.toLowerCase() === name &&
        Number.isSafeInteger(data.stargazers_count) && data.stargazers_count >= 0 ? data.stargazers_count : null;
    }

    return {searchByQuery,collect,readStars,webSearchUrl,discoveryWebUrl,getQuota,retryAt,getToken,setToken,clearToken};
  }

  globalThis.ScoutLiveGithub = Object.freeze({create,allowedText,expandQuery,metadata,suggestCopy});
})();
