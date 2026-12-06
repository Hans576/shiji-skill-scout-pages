(function () {
  'use strict';

  const presets = [
    {
      id: 'wf_video',
      name: '漫剧与短视频出片流',
      description: '从故事点子开始，依次写剧本、定分镜、生成视频，最后完成剪辑、配音和字幕。',
      isPreset: true,
      steps: [
        {
          id: 'st_video_script',
          title: '剧本与黄金开头',
          skillIds: ['gh-1374600146-manga-screenwriter', 'local-bdb23b615dcdbd'],
          resourceUrls: [],
          note: '先写故事大纲和单集目标，再设计前 3 秒的开头。'
        },
        {
          id: 'st_video_art',
          title: '角色与分镜美术',
          skillIds: ['gh-1374600146-ai-series-art-director'],
          resourceUrls: [],
          note: '沿用上一阶段的故事设定，输出人物、场景和逐镜参考。'
        },
        {
          id: 'st_video_prompt',
          title: 'AI 视频提示词',
          skillIds: ['seedance2-prompt'],
          resourceUrls: [],
          note: '根据分镜逐条写清主体动作、镜头、光线和素材引用。'
        },
        {
          id: 'st_video_edit',
          title: '剪辑、配音与字幕',
          skillIds: ['video-use', 'chengfeng-videocut', 'elevenlabs-tts', 'remotion-captions'],
          resourceUrls: [],
          note: '按分镜剪出初版，校对配音和字幕时间后导出成片。'
        }
      ]
    },
    {
      id: 'wf_game',
      name: '游戏与 3D 创作流',
      description: '从玩法和需求说明出发，准备 3D 素材，制作可试玩的原型并检查性能。',
      isPreset: true,
      steps: [
        {
          id: 'st_game_plan',
          title: '玩法策划与需求说明',
          skillIds: ['local-188ce43d18ffee'],
          resourceUrls: [],
          note: '写清玩家目标、核心操作和第一个可试玩版本的验收条件。'
        },
        {
          id: 'st_game_assets',
          title: '3D 资产与建模绑定',
          skillIds: ['gh-blender-image-to-3d', 'gh-roble3-cc-blender-skill'],
          resourceUrls: ['https://www.tripo3d.ai/', 'https://www.blender.org/'],
          note: '按游戏引擎要求准备模型、材质和骨骼，导出一个可导入的样件。'
        },
        {
          id: 'st_game_engine',
          title: '引擎开发（UE5 / Unity / Godot）',
          skillIds: ['gh-epicgames-unreal-engine-skills', 'gh-quodsoler-unreal-engine-skills', 'gh-awesome-gamedev-agent-skills'],
          resourceUrls: [],
          note: '先选定引擎和版本，只使用与该引擎对应的工具，把核心玩法接成可试玩原型。'
        },
        {
          id: 'st_game_testing',
          title: '调试与性能测试',
          skillIds: ['systematic-debugging', 'local-abd75b107fb5d9'],
          resourceUrls: [],
          note: '实际试玩，记录卡顿和操作问题，修复后用相同场景再测一次。'
        }
      ]
    },
    {
      id: 'wf_web',
      name: '网站与前端美化流',
      description: '从确定页面风格到实现、打磨动效和浏览器验收，适合网站改版。',
      isPreset: true,
      steps: [
        {
          id: 'st_web_style',
          title: '确定页面风格',
          skillIds: ['gh-openai-frontend-app-builder', 'gh-voltagent-awesome-claude-design'],
          resourceUrls: ['https://www.meiye.art/', 'https://www.awwwards.com/'],
          note: '选 2 个参考，明确字体、间距、颜色和主要页面的布局。'
        },
        {
          id: 'st_web_build',
          title: '实现自然耐看的页面',
          skillIds: ['gh-wjgoarxiv-my-frontend-design', 'frontend-design'],
          resourceUrls: ['https://21st.dev/', 'https://reactbits.dev/'],
          note: '把确定的风格做成真实页面，优先把主要功能和手机端布局做清楚。'
        },
        {
          id: 'st_web_motion',
          title: '打磨点击与动效',
          skillIds: ['gh-mblode-ui-animation', 'gh-freshtechbro-motion-framer'],
          resourceUrls: ['https://60fps.design/', 'https://cursify.ui-layouts.com/'],
          note: '给重要点击、切换和加载状态加清晰反馈，并尊重系统减少动效设置。'
        },
        {
          id: 'st_web_testing',
          title: '浏览器实测与优化',
          skillIds: ['webapp-testing', 'react-best-practices'],
          resourceUrls: [],
          note: '在桌面和手机宽度走完主要操作，检查键盘、加载速度和布局。'
        }
      ]
    },
    {
      id: 'wf_office',
      name: 'PPT 与日常办公流',
      description: '整理办公资料、生成可编辑演示与图表，再同步会议结果和个人笔记。',
      isPreset: true,
      steps: [
        {
          id: 'st_office_presentation',
          title: 'PPT 与交互图表',
          skillIds: ['ppt-master', 'smart-charts'],
          resourceUrls: [],
          note: '先按受众整理大纲，导出可编辑 PPT，并给图表标清数据口径。'
        },
        {
          id: 'st_office_documents',
          title: 'Word / Excel / PDF 批处理',
          skillIds: ['docx', 'xlsx', 'pdf'],
          resourceUrls: [],
          note: '按实际文件类型选对应工具，保留原件并核对公式、页码和版式。'
        },
        {
          id: 'st_office_meetings',
          title: '飞书协同与会议纪要',
          skillIds: ['local-907a66f93c45b4', 'local-21c9ebd4d51ca5', 'local-aa3e02d6d4608f'],
          resourceUrls: [],
          note: '把决定和待办整理成文档，确认共享范围后再写入目标飞书文件。'
        },
        {
          id: 'st_office_archive',
          title: '整理到个人知识库',
          skillIds: ['local-8af7282d7a0dac'],
          resourceUrls: [],
          note: '归档最终资料和关键结论，保留原文链接，方便以后查找。'
        }
      ]
    }
  ];

  // Presets can be shared by all views. The editor works on a separate copy.
  for (const preset of presets) {
    for (const step of preset.steps) {
      Object.freeze(step.skillIds);
      Object.freeze(step.resourceUrls);
      Object.freeze(step);
    }
    Object.freeze(preset.steps);
    Object.freeze(preset);
  }
  globalThis.ScoutWorkflowPresets = Object.freeze(presets);
}());
