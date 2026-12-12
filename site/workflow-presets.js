(() => {
  'use strict';

  // 工坊内置交接点只描述需要人或外部工具完成的工作，不冒充可安装的 Skill。
  const manual = (id,title,input,output,inputTags,outputTags,role) => Object.freeze({
    id, title, name:'人工或外部工具', manual:true, input, output, inputTags, outputTags, role
  });
  const script = manual('wf_manual_script','使用已有剧本','定稿剧本、角色台词','已确认的分集剧本和台词',[],['outline'],'plan');
  const footage = manual('wf_manual_footage','生成镜头或提供原视频','分镜词、视频工具或已有原视频','可播放的原视频素材',['outline'],['video'],'generate');
  const build = manual('wf_manual_ue','在 UE5 中实现并构建','玩法说明、模型、UE5 项目','可试玩的 UE5 原型和项目文件',['outline','3d'],['code'],'code');
  globalThis.ScoutWorkflowManual = Object.freeze([script,footage,build]);

  // 只存预设步骤标识。分享及导入时从本地固定说明恢复，个人备注始终另存。
  const recipes = new Map();
  function stage(id,title,skillIds,guide,contracts = {},resourceUrls = []) {
    recipes.set(id,{guide,contracts,skillIds});
    return Object.freeze({id,title,skillIds:Object.freeze(skillIds),recipe:id,note:'',resourceUrls:Object.freeze(resourceUrls)});
  }
  const recipeFor = step => recipes.get(step.recipe);
  function metadata(step) {
    const recipe = recipeFor(step);
    return recipe && step.skillIds.some(id=>recipe.skillIds.includes(id)) ? {recipe:step.recipe,guide:recipe.guide} : {};
  }
  function profile(step,card) {
    const recipe = recipeFor(step);
    return card && recipe?.skillIds.includes(card.id) ? {...card,...recipe.contracts[card.id]} : card;
  }
  const preset = (id,name,description,stages,starter = '',routes) => {
    const end = ([index,offset=0])=>({stageId:stages[index].id,skillId:stages[index].skillIds[offset]});
    const links = routes?.map(([from,to])=>({from:end(from),to:to ? end(to) : null}));
    return Object.freeze({id,name,description,starter,isPreset:true,stages:Object.freeze(stages),...(links && {links})});
  };
  const supplied = stage('st_video_supplied','核对自带剧本',[script.id],'沿用提供的剧本，先核对角色、台词和镜头时长。未经确认不要重写。');
  function fromScript(workflow) {
    const first = workflow.stages[0];
    const replace = end => end?.stageId === first.id ? {stageId:supplied.id,skillId:script.id} : end;
    return {...workflow,stages:[supplied,...workflow.stages.slice(1)],
      links:workflow.links.map(({from,to})=>({from:replace(from),to:replace(to)}))};
  }
  globalThis.ScoutWorkflowRecipes = Object.freeze({metadata,profile,fromScript});

  globalThis.ScoutWorkflowPresets = Object.freeze([
    preset('wf_video','漫剧与短视频出片流','先写剧本，再做分镜和旁白。生成或提供原视频后合成带字幕的成片。',[
      stage('st_video_script','写分集剧本',['gh-1374600146-manga-screenwriter'],'先定故事大纲，再写第一集剧本，逐句标明角色与台词。'),
      stage('st_video_art','同时做分镜和配音',['gh-1374600146-ai-series-art-director','elevenlabs-tts'],
        '使用同一版剧本。角色和场景设定用于分镜，独立旁白音轨直接交给合成步骤。声音须有使用授权。',{
          'gh-1374600146-ai-series-art-director':{required:['outline'],prepare:['视觉参考']},
          'elevenlabs-tts':{required:['outline'],prepare:['音色偏好与可用配音服务']}
        }),
      stage('st_video_prompt','写视频生成提示词',['seedance2-prompt'],'按设定稿和剧本逐镜写主体、动作、时长和运镜。提示词只用于筹备镜头。',{
        'seedance2-prompt':{required:['image','outline']}
      }),
      stage('st_video_footage','生成镜头或提供原视频',[footage.id],
        '在获授权的视频工具中按分镜生成并导出真实镜头，或由我提供原视频。逐段确认能播放，缺少视频文件时暂停合成。',{
          [footage.id]:{required:['outline'],prepare:['可用的视频生成工具或已有原视频']}
        }),
      stage('st_video_edit','合成旁白与字幕',['remotion-captions'],
        '在 Remotion 项目中将原视频与独立配音对齐，再用字幕工具核对台词、断句和时间戳。渲染 MP4，播放检查画面与声音。',{
          'remotion-captions':{input:'原视频镜头、旁白音轨',required:['video','audio'],prepare:['可渲染的 Remotion 环境'],output:'带旁白和同步字幕的 MP4 视频'}
        })
    ],'从漫剧模板起步',[
      [[0],[1]],[[0],[1,1]],[[0],[2]],[[1],[2]],[[2],[3]],[[1,1],[4]],[[3],[4]],[[4],null]
    ]),
    preset('wf_game','游戏与 3D 创作流','准备玩法说明和模型，在 UE5 中构建可试玩原型，附实玩与复测记录。',[
      stage('st_game_plan','同时写玩法和做模型',['local-188ce43d18ffee','gh-blender-image-to-3d'],
        '按玩法目标写操作和过关条件，按概念图和尺寸制作可导入模型。两项齐备后再组装。',{
          'local-188ce43d18ffee':{input:'核心玩法、目标平台与操作方式',output:'玩法说明与验收条件'}
        },['https://www.tripo3d.ai/','https://www.blender.org/']),
      stage('st_game_assets','在 UE5 组装可试玩原型',[build.id],
        '在实际项目中导入模型、实现交互和结束条件，构建能运行的版本，确认可以从头玩到结束。',{
          [build.id]:{required:['outline','3d'],prepare:['UE5 工程或新建工程所需环境']}
        }),
      stage('st_game_testing','实玩并验证问题修复',['systematic-debugging'],
        '实玩完整流程，遇到问题时记录日志和复现步骤，定位根因并复测。将验证记录随原型一起交付。',{
          'systematic-debugging':{input:'可运行项目、验收条件与日志',output:'实玩和回归验证记录',required:['code'],outputTags:['doc']}
        })
    ],'从游戏模板起步',[[[0],[1]],[[0,1],[1]],[[1],null],[[1],[2]],[[2],null]]),
    preset('wf_web','网站与前端美化流','按视觉和动效规格实现可运行网页，交付源码和浏览器测试记录。',[
      stage('st_web_style','同时定视觉和动效',['history-68e298b25c9b932eeac5','gh-mblode-ui-animation'],
        '分别确定字体、配色和交互反馈，汇合成实现规格。',{
          'history-68e298b25c9b932eeac5':{input:'页面需求、风格参考与组件样式',provides:['style']},
          'gh-mblode-ui-animation':{input:'交互要求、动效参考或录屏',provides:['motion']}
        },['https://www.meiye.art/','https://60fps.design/']),
      stage('st_web_build','做成可运行的网站',['frontend-design'],
        '按合并后的视觉与动效规格实现，提供源码、启动方式和可访问的本地地址。',{
          'frontend-design':{input:'视觉规范、动效规格与页面文案',output:'可运行网页与前端源码',required:['style','motion'],prepare:['页面文案与图片素材']}
        },['https://21st.dev/','https://reactbits.dev/']),
      stage('st_web_testing','用浏览器验收',['webapp-testing'],
        '按测试流程在手机和桌面视口走完主要操作，核对减少动效设置，附截图与异常记录。',{
          'webapp-testing':{required:['web'],prepare:['关键操作与验收标准']}
        })
    ],'从网页模板起步',[[[0],[1]],[[0,1],[1]],[[1],null],[[1],[2]],[[2],null]]),
    preset('wf_office','大纲直出路演 PPT','从提案大纲和数据做图表，排成路演稿，校对后交付可编辑 PPTX。',[
      stage('st_office_charts','把销售数据做成图表',['smart-charts'],'提供销售表，注明数据口径、统计范围和单位，保留图表底表。'),
      stage('st_office_presentation','把大纲排成路演 PPT',['ppt-master'],
        '按提案大纲排版。参照 HTML 图表，用底表重建可编辑图表，核对数值后交付 PPTX。',{
          'ppt-master':{required:['data'],prepare:['路演大纲、品牌与图片素材']}
        }),
      stage('st_office_review','校对并交付演示稿',['pptx'],
        '对照原始数据检查标题、数字和图表，按修改要求修订。重新打开并验证关键元素可编辑。',{
          pptx:{input:'PPTX、原始数据和校对要求',output:'已校对的可编辑 PPTX',required:['pptx'],prepare:['校对要求或修改清单']}
        })
    ],'从 PPT 模板起步')
  ]);
})();
