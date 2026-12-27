'use strict';
/*
 * 提示词模板与板块常量（内置默认值，界面可编辑的起始副本存于 data/state.json 的模板覆盖）。
 * 第一版定稿：通用句式模板 + 参考图分槽条款，张序随实际附图自动编号。
 */
window.PORTFOLIO_SECTIONS = [
  { type: 'market', name: '市场调研', phase: '调研' },
  { type: 'user', name: '用户调研', phase: '调研' },
  { type: 'mood', name: '意向图', phase: '概念' },
  { type: 'sketch', name: '草图', phase: '草图' },
  { type: 'render', name: '整体效果', phase: '效果图' },
  { type: 'detail', name: '细节图', phase: '效果图' },
  { type: 'cmf', name: '配色图', phase: '效果图' },
  { type: 'scene', name: '场景图', phase: '效果图' }
];

// 曾用于"仅这五个板块依赖产品图"；现在所有页面都在产品白底图确认后才开始（保留常量仅为兼容）
window.PORTFOLIO_PRODUCT_SECTIONS = ['sketch', 'render', 'detail', 'cmf', 'scene'];

window.PORTFOLIO_FIXED_PAGES = {
  cover: { name: '封面' },
  intro: { name: '自我介绍' },
  toc: { name: '目录' },
  backcover: { name: '封底' }
};

window.PORTFOLIO_TEMPLATES = {
  // 页面通用模板：{i} 为参考图张序（自动编号），{pageName} 页名，{title}/{content} 该页文案
  page: {
    main: '制作工业设计作品集中的{pageName}页。',
    styleRef: '第{i}张图为风格参考图，确保风格一致。',
    layoutRef: '第{i}张图为{pageName}样式参考图，替换图片中文字为“标题：{title}，内容：{content}”。',
    productRef: '第{i}张图为产品图，产品形态以此为准。',
    tocProductRef: '第{i}张图为项目「{productName}」的产品白底图，可在目录对应条目旁放置该产品的小图。',
    extraRef: '第{i}张图为补充参考图，可从中提取版式、配色、材质等可用元素。',
    copyLead: '页面文案为“标题：{title}，内容：{content}”。',
    keywordLead: '版面关键词：{keywords}。',
    styleLead: '整体风格：{keywords}。'
  },
  // 产品白底图（先行资产：所有页面都在其确认之后才开始，并作为各板块页的产品参考）模板
  productImage: {
    main: '工业设计产品白底图：{theme}。单件产品居中，纯白背景，无环境无道具，棚拍光影，突出整体形态、比例与CMF。',
    styleRef: '第{i}张图为风格参考图，确保风格一致。',
    moodRef: '第{i}张图为该产品的意向参考，形态语言可从中提取。'
  },
  // 板块关键词兜底表：仅当没有全局风格参考图时拼入提示词
  keywords: {
    market: '市场调研分析版面，竞品并列对比矩阵、行业趋势图表、市场空白点标注、数据信息卡片',
    user: '用户调研版面，用户画像卡片、使用场景照片拼贴、痛点图标清单、需求层级归纳',
    mood: '情绪板版面，多图不规则拼贴，材质、色彩、形态意象关键词点缀，整体情绪基调统一',
    sketch: '手绘草图推演版面，形态发散与收敛过程、结构线稿、马克笔快速上色、批注箭头',
    render: '产品渲染展示版面，主视角大图加多角度小图阵列，突出整体形态与比例关系',
    detail: '细节特写版面，局部特写蒙太奇网格，结构细节、材质交界、功能件特写配标注引线',
    cmf: 'CMF方案版面，色卡条与材质样本特写、多配色方案产品并排对比',
    scene: '使用场景版面，真实环境中的产品使用瞬间大图，生活方式氛围渲染',
    cover: '作品集封面版面，主视觉大图或产品形象居中，大字号标题排版，留白充分，高级简约',
    intro: '个人介绍版面，一侧形象位，另一侧简介段落、技能工具图标网格、经历时间轴',
    toc: '目录页版面，章节条目列表带页码引导线，可选缩略图点缀',
    backcover: '封底版面，致谢语与联系方式，与封面呼应的极简排版'
  },
  // 自动文案：{theme}=产品主题，{productName}=产品名
  copyContent: {
    market: '围绕「{theme}」做简要市场调研：列出3—4款代表竞品的品牌型号、价格、核心特点，概括价格带和2—3个设计机会。内容精简，适合一页呈现；无法核实的数据省略，不编造。',
    user: '围绕「{theme}」做简要用户调研：概括主要用户，列出3个典型使用场景及其对产品使用的影响，归纳3个痛点与对应设计方向。内容精简，适合一页呈现；依据公开资料，推测需标注，不虚构访谈或统计数字。',
    mood: '{theme}的形态语言、材质情绪与色彩基调',
    sketch: '{theme}的形态推演与结构探索',
    render: '{theme}最终方案多角度整体呈现',
    detail: '{theme}的关键结构与人机细节',
    cmf: '{theme}的色彩、材质与表面工艺方案',
    scene: '{theme}在典型使用场景中的表现'
  },
  // 调研提问词：复制给任意对话 AI 生成调研报告，回答贴回该页「内容文案」后随版面一起生成；{theme}=产品主题
  researchAsk: {
    default: '请围绕「{theme}」做一份结构化中文调研报告：现状与趋势、竞品对比（品牌/方案/差异点，表格呈现）、目标人群与使用场景、痛点与机会点、设计启示。条理清晰、要点具体，适合放进工业设计作品集的调研版面。',
    market: '围绕「{theme}」做简要市场调研：列出3—4款代表竞品的品牌型号、价格、核心特点，概括价格带和2—3个设计机会。内容精简，适合一页呈现；无法核实的数据省略，不编造。',
    user: '围绕「{theme}」做简要用户调研：概括主要用户，列出3个典型使用场景及其对产品使用的影响，归纳3个痛点与对应设计方向。内容精简，适合一页呈现；依据公开资料，推测需标注，不虚构访谈或统计数字。'
  }
};

// 参考图库子文件夹（server.js 启动时自动创建；编号仅用于排序，匹配时忽略）
window.PORTFOLIO_FOLDER_HINT = '00 风格参考 / 01 封面 / 02 自我介绍 / 03 目录 / 04 市场调研 / 05 用户调研 / 06 意向图 / 07 草图 / 08 整体效果 / 09 细节图 / 10 配色图 / 11 场景图 / 12 封底';

// 统一为可复制到生图对话框的纯文本页面文案。
window.PORTFOLIO_RESEARCH_OUTPUT_RULES = "请用 TXT 文本块输出，不使用 Markdown 语法。按“标题、核心结论、内容要点或表格、设计启示、来源”组织，每页约300—500字，内容过多则拆页。表格用“ | ”分列，每行一条记录，不加分隔线。保留必要的数字、单位和来源链接，不写长篇分析，不编造数据，推测需标注。";
window.PORTFOLIO_BASIC_RESEARCH_OUTPUT_RULES = "请用 TXT 文本块输出，按标题、内容要点或简洁表格、设计启示组织，控制在一页可呈现的篇幅。不附来源、链接或参考文献，不写分析过程；不编造数据，推测需标注。";
for (const key of ["market", "user"]) {
  window.PORTFOLIO_TEMPLATES.copyContent[key] += "\n\n输出格式要求：\n" + window.PORTFOLIO_BASIC_RESEARCH_OUTPUT_RULES;
  window.PORTFOLIO_TEMPLATES.researchAsk[key] += "\n\n输出格式要求：\n" + window.PORTFOLIO_BASIC_RESEARCH_OUTPUT_RULES;
}
