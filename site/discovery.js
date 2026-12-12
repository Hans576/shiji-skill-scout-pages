const discoveryIndustries = [
  {id: 'internet', label: '互联网', names: ['frontend-design', 'react-best-practices', 'vercel-react-best-practices', 'vercel-composition-patterns',
    'webapp-testing', 'competitive-landscape', 'competitor-analysis', 'keyword-research']},
  {id: 'finance', label: '金融', names: ['company-cfo', 'artha-tax', 'bankenpitch', 'digits-fintech-swiss-template',
    'ah-equity-research', 'trading-venues', 'trading-desk', 'trading-go-live', 'trading-paper-desk', 'trader-alerts', 'trader-entry', 'trader-pelosi',
    'trader-scanner', 'trader-timemachine', 'alpha-discovery']},
  {id: 'law', label: '法律', names: ['wisconsin-legal-interpretation', 'wisconsin-legal-writing']},
  {id: 'education', label: '教育', names: ['learn-agent-skills', 'socratic-tutor', 'lesson-screen']},
  {id: 'manufacturing', label: '制造与硬件', names: ['twincat-motion', 'bbd-modeling', 'circuit-to-dsp', 'dsp-engineer']},
  {id: 'health', label: '公共健康', names: ['monitor-health-alerts']}
];

const discoveryPurposeDefinitions = [
  {
    id: 'frontend', label: '前端设计', playbook: 'dev', from: 0, to: 2,
    steps: [
      ['界面设计与还原', ['Figma设计与代码还原', '网页/App界面与UX评审', '组件库与设计系统', '无障碍与界面可用性', '设计案例与灵感参考']],
      ['前端开发与动效', ['前端框架与网页动效', '交互动效与页面过渡'], ['3d-web-experience', 'pointcloud-matrix-tech', 'portal-webgl-studio']]
    ]
  },
  {
    id: 'office', label: '办公工具', playbook: 'office',
    steps: [
      ['PPT 与图表', ['做PPT与数据图表', 'PPT制作与可编辑幻灯片'], ['bankenpitch', 'digits-fintech-swiss-template']],
      ['Word、Excel 与 PDF', ['Word/Excel/PDF批处理', '文字文档与协同编辑', 'Excel表格与多维表', 'PDF处理与文字识别'], ['wisconsin-legal-writing', 'ah-equity-research']],
      ['飞书与团队协作', ['飞书高效办公套件', '飞书画板与流程图', '会议纪要、日程与待办', '邮件、消息与团队协作']],
      ['知识库与文件整理', ['知识库与笔记整理', '云盘、文件与媒体整理', '架构图、流程图与思维导图']]
    ]
  },
  {
    id: 'content', label: '写作与内容', playbook: 'content',
    steps: [
      ['选题与文案', ['小红书/爆款标题与文案', '内容策划与编辑运营']],
      ['长文、编辑与翻译', ['长文共创与去AI味润色', '翻译与多语言本地化', '博客、通讯与社媒编辑', '教程、文档与技术写作'], ['wisconsin-legal-writing', 'docs-governance']],
      ['插画、配图与品牌', ['文章配图、插画与封面', '图片生成与修图', '品牌规范与视觉风格', '海报、图标与平面排版']],
      ['资料阅读与提炼', ['资料提炼与高效学习']]
    ]
  },
  {
    id: 'video', label: '视频与音频', playbook: 'video',
    steps: [
      ['剧本与选题', ['漫剧剧本与开头钩子', '短视频策划与发布']],
      ['角色、场景与分镜', ['角色与分镜美术设定']],
      ['视频生成', ['AI视频提示词与生成'], ['cartoon-3d-short', 'cinematic-3d-video']],
      ['剪辑与动效', ['口播剪辑与视频动效', '视频拆镜与提示词反推'], ['cinecode', 'seam-craft']],
      ['配音、字幕与音乐', ['AI配音与自动字幕', '视频转录与内容提取', '歌词与乐曲编排', '音频制作与音乐生成']]
    ]
  },
  {
    id: 'backend', label: '后端与测试', playbook: 'dev', from: 2,
    steps: [
      ['后端、API 与架构', ['后端架构、API与MCP', '领域建模与软件架构', '数据库、SQL与存储', '程序语言与代码重构', '移动端与桌面应用', '网页抓取与正文提取'], ['build-mcp-server']],
      ['调试、测试与审查', ['调试排错与代码审计', '测试自动化与质量检查', '身份认证、安全与合规', '网页抓取与逆向分析', '日志、性能与故障监控']],
      ['部署与发布', ['版本发布与更新日志', '云部署、发布与运维', 'Git版本管理与协作', '命令行工具与开发环境']]
    ]
  },
  {
    id: 'business', label: '产品与运营', playbook: 'business',
    steps: [
      ['产品需求与规划', ['需求洞察与PRD文档', '产品运营、指标与增长实验']],
      ['商业分析', ['商业模式诊断与决策', '问题分析与决策框架']],
      ['竞品、营销与增长', ['竞品调研、SEO与营销', 'SEO、关键词与流量', '品牌传播与广告投放', '电商选品、店铺与定价', '销售、CRM与客户运营']],
      ['求职与面试', ['求职简历与面试辅导']]
    ]
  },
  {
    id: 'data', label: '数据分析', steps: [
      ['数据处理与建模', ['数据清洗、探索与分析', '数据库与数据建模', '统计建模与预测', '地图、遥感与地理分析'], ['trader-scanner', 'trader-timemachine', 'alpha-discovery', 'ah-equity-research']],
      ['图表与报表', ['交互图表与数据可视化'], ['company-cfo']],
      ['调研与科研', ['网页资料检索与引用', '论文阅读、检索与写作', '实验设计与科研计算'], ['monitor-health-alerts']]
    ]
  },
  {
    id: 'agent', label: 'AI 与自动化', playbook: 'agent',
    steps: [
      ['Skill 查找与开发', ['找技能与封装新Skill'], ['awesome-gamedev-agent-skills']],
      ['记忆与任务交接', ['记忆留存与会话交接', '任务拆解与项目跟进']],
      ['Agent 协作与自动化', ['多Agent协作与质检', '定时任务与自动流', '浏览器操作与桌面自动化', '第三方服务连接与自动化', 'Agent配置、连接与运行'], ['paperclip', 'dispatching-parallel-agents']],
      ['AI 开发与评测', ['模型评测与数据集', '提示词与多Agent研究', 'AI应用SDK与网关', '向量检索与RAG知识问答', '模型训练、微调与部署', '模型用量与费用核算']]
    ]
  },
  {
    id: 'game', label: '游戏与 3D', steps: [
      ['玩法与关卡', ['游戏玩法与关卡设计']],
      ['3D 建模与游戏美术', ['Blender 3D与资产管线', '3D建模与资产生成', '游戏美术与角色动画'], ['threejs-to-3d-model', 'scan-to-threejs']],
      ['游戏引擎与工具', ['Unreal Engine (UE5)', 'Unity / Godot / 多引擎'], ['awesome-gamedev-agent-skills']],
      ['网页游戏与互动', ['网页 2D/3D 游戏开发', '虚拟宠物与互动角色'], ['guizang-game-skill', 'canvas-procedural-animation']]
    ]
  },
  {
    id: 'finance', label: '财务与投资', steps: [
      ['财务、税务与融资', [], ['company-cfo', 'artha-tax', 'bankenpitch']],
      ['研报与市场数据', [], ['ah-equity-research', 'trader-pelosi', 'trader-scanner', 'alpha-discovery']],
      ['交易流程与监测', [], ['trading-venues', 'trading-desk', 'trading-go-live', 'trading-paper-desk', 'trader-alerts', 'trader-entry', 'trader-timemachine']]
    ]
  },
  {
    id: 'legal', label: '法律事务', steps: [
      ['法条与判例查询', [], ['wisconsin-legal-interpretation']],
      ['法律文书', [], ['wisconsin-legal-writing']]
    ]
  },
  {
    id: 'teaching', label: '教学与辅导', steps: [
      ['教学演示', [], ['lesson-screen']],
      ['课程与学习辅导', [], ['learn-agent-skills', 'socratic-tutor']]
    ]
  },
  {
    id: 'hardware', label: '硬件与工控', steps: [
      ['运动控制与排错', [], ['twincat-motion']],
      ['电路与信号处理', [], ['bbd-modeling', 'circuit-to-dsp', 'dsp-engineer']]
    ]
  }
];

const discoveryAssignedNames = new Set(discoveryPurposeDefinitions.flatMap(purpose =>
  purpose.steps.flatMap(([, , names = []]) => names)
));

// Choose one example per task. IDs also identify the intended version of a Skill.
const discoveryFeaturedIds = [
  'ppt-master',
  'frontend-design',
  'history-067ba8282446533b423f', // A-share and Hong Kong equity research
  'history-f21fa66d6e1f66b9293a', // Socratic tutoring
  'history-fa65478902e8b9c40fa5', // Wisconsin court documents
  'gh-radar-95e8b52add53b2af82f13a59', // Independent tasks run by parallel agents
  'history-6275140efdc5b32e3234', // Fixing video transitions
  'history-c119ab0dbf6e8446a869', // TwinCAT motion control
  'humanizer-zh',
  'history-6e12933000a148e73d0a' // Local public health alerts
];

function featuredDiscoverySkills(skills) {
  const byId = new Map(skills.map(skill => [skill.id, skill]));
  return discoveryFeaturedIds.map(id => byId.get(id))
    .filter(skill => skill && getSkillCardCopy(skill) && discoveryFeatureSource(skill));
}

function discoveryFeatureSource(skill) {
  const repo = githubEntry(skill.sourceUrl)?.repo;
  return [skill.sourceUrl, skill.skillNotes?.sourceUrl].find(url => repo && fixedSkillSource(url)?.repo === repo);
}

function buildDiscoveryPurposes(playbooks) {
  return discoveryPurposeDefinitions.map(purpose => {
    const playbookSteps = playbooks.find(p => p.id === purpose.playbook)?.steps.slice(purpose.from, purpose.to) || [];
    return {
      ...purpose,
      steps: purpose.steps.map(([label, subcategories, names = []], index) => ({
        id: purpose.id + '-' + (index + 1),
        label,
        ids: new Set(playbookSteps[index]?.skillIds || []),
        subcategories: new Set(subcategories),
        names: new Set(names)
      }))
    };
  });
}

function matchesDiscoveryStep(skill, step) {
  return step.ids.has(skill.id) || step.names.has(skill.name) ||
    (!skill._manual && !discoveryAssignedNames.has(skill.name) && step.subcategories.has(skill.subcategoryV2));
}

function interleaveDiscoveryRepositories(skills, limit = 48) {
  const groups = new Map();
  for (const skill of skills) {
    const key = githubEntry(skill.sourceUrl)?.repo || skill.id;
    const group = groups.get(key) || [];
    group.push(skill);
    groups.set(key,group);
  }
  const ordered = [];
  const rows = [...groups.values()];
  const rounds = Math.max(0,...rows.map(row=>row.length));
  for (let index=0; index<rounds && ordered.length<limit; index++) {
    for (const row of rows) {
      if (row[index]) ordered.push(row[index]);
      if (ordered.length===limit) break;
    }
  }
  return ordered;
}
