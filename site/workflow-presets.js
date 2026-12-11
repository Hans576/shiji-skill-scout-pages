(() => {
  'use strict';

  const stage = (id, title, skillIds, note, resourceUrls = []) => Object.freeze({
    id, title, skillIds: Object.freeze(skillIds), note, resourceUrls: Object.freeze(resourceUrls)
  });

  const preset = (id, name, description, stages, starter = '') => Object.freeze({
    id, name, description, starter, isPreset: true, stages: Object.freeze(stages)
  });

  globalThis.ScoutWorkflowPresets = Object.freeze([
    preset('wf_video', '漫剧与短视频出片流', '从故事点子开始，准备分镜和配音，再把实际镜头剪成带字幕的视频。', [
      stage('st_video_script', '写分集剧本', ['gh-1374600146-manga-screenwriter'], '先定故事大纲，再写第一集剧本。'),
      stage('st_video_art', '同时做分镜和配音', ['gh-1374600146-ai-series-art-director', 'elevenlabs-tts'], '用同一版剧本同时制作两份素材。美术组交付角色和分镜，配音组交付独立音轨。'),
      stage('st_video_prompt', '写视频生成提示词', ['seedance2-prompt'], '把分镜变成提示词，用视频生成工具出镜头，再把原视频交给下一步。'),
      stage('st_video_edit', '加配音和字幕', ['remotion-captions'], '提供生成好的镜头和音轨，核对字幕与台词，再导出。')
    ], '从漫剧模板起步'),
    preset('wf_game', '游戏与 3D 创作流', '明确核心玩法，准备模型和引擎实现，最后检查可试玩原型。', [
      stage('st_game_plan', '同时写玩法和做模型', ['local-188ce43d18ffee', 'gh-blender-image-to-3d'], '并行准备两份交付物。按玩法目标写操作与验收条件，按概念图和尺寸制作可导入样件。', ['https://www.tripo3d.ai/', 'https://www.blender.org/']),
      stage('st_game_assets', '在 UE5 组装可试玩原型', ['gh-epicgames-unreal-engine-skills'], '把玩法说明和模型接入项目，先实现一条从开始到结束的玩法。'),
      stage('st_game_testing', '实玩并验证问题修复', ['systematic-debugging'], '在引擎里从头走一遍玩法，记录问题，同一场景复测。')
    ]),
    preset('wf_web', '网站与前端美化流', '规划页面风格和动效，做成可运行的网页，再用真实浏览器走查。', [
      stage('st_web_style', '同时定视觉和动效', ['history-68e298b25c9b932eeac5', 'gh-mblode-ui-animation'], '分别确定字体配色与按钮、切换反馈，汇合成一份实现规格。', ['https://www.meiye.art/', 'https://60fps.design/']),
      stage('st_web_build', '做成可运行的网站', ['frontend-design'], '按合并后的视觉与动效规格实现。检查手机端和减少动效设置。', ['https://21st.dev/', 'https://reactbits.dev/']),
      stage('st_web_testing', '用浏览器验收', ['webapp-testing'], '走完主要操作，核对手机和桌面布局，交付测试记录。')
    ], '从网页模板起步'),
    preset('wf_office', '大纲直出路演 PPT', '把提案和数据做成图表与可编辑路演稿，再检查文件能否继续修改。', [
      stage('st_office_charts', '把销售数据做成图表', ['smart-charts'], '提供销售表。导出可用于演示的图表，并注明数据口径。'),
      stage('st_office_presentation', '把大纲排成路演 PPT', ['ppt-master'], '连同路演大纲提供图表和素材，产出可编辑的 PPTX。'),
      stage('st_office_review', '校对并交付演示稿', ['pptx'], '抽查标题、数字和图表，验证关键元素仍可编辑，然后交付 PPTX。')
    ], '从 PPT 模板起步')
  ]);
})();
