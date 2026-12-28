// AI 视频节点 apimart 网关接入：vm 切片真实源码，锁死分流与目录事实。
// ① 视频目录按已填 key 分站点过滤（只填一家只出该站，都填/都没填全显）；
// ② submitVideoGeneration 按 apiType 分流：apimart 走 /api/apimart/video-generate +
//    顶层平铺参数（image_urls / first_frame_image），agtoken 保持 images[]+metadata 原样；
// ③ 提交响应任务号兼容 apimart 的 {data:[{task_id}]} 数组形状；
// ④ Hailuo-2.3-Fast（first_frame 模式）无参考图时拒绝提交；1080p 时长钳 6 秒；
// ⑤ pollVideoTask 按站点选查询路由；extractVideoTaskInfo 兼容 apimart 查询响应。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = require("./canvas-source.cjs");
const catalogSource = fs.readFileSync(require.resolve('../model-catalog.js'), 'utf8');

// 目录工具 + normalize：function videoCatalog( → function videoUpstreamSummary( 之前
function buildCatalogHarness(settings) {
  const start = source.indexOf('function videoCatalog(');
  const end = source.indexOf('function videoUpstreamSummary(', start);
  assert.ok(start > 0 && end > start, 'catalog slice markers not found');
  const slice = source.slice(start, end);
  const context = {
    window: {},
    state: { settings: { apiKey: '', agtokenApiKey: '', ...settings } },
    console,
  };
  vm.createContext(context);
  vm.runInContext(catalogSource, context);
  vm.runInContext(slice, context);
  require("./canvas-fixtures.cjs").loadProviders(context);
  return context;
}

// 提交/轮询切片：async function generateAiVideo( → async function runQueuedVideoTask( 之前
function buildSubmitHarness({ settings, apiResponses, images = [], desktop = null } = {}) {
  const start = source.indexOf('async function generateAiVideo(');
  const end = source.indexOf('async function runQueuedVideoTask(', start);
  assert.ok(start > 0 && end > start, 'submit slice markers not found');
  const slice = source.slice(start, end);
  const calls = [];
  const context = {
    window: {},
    console,
    setTimeout,
    desktop,
    state: { settings: { apiKey: '', agtokenApiKey: '', ...settings } },
    VIDEO_TASK_MAX_IMAGES: 9,
    VIDEO_TASK_MAX_ATTEMPTS: 3,
    VIDEO_TASK_POLL_MS: 1,
    videoCatalogEntry: modelId => context.window.CANVASFLOW_VIDEO_CATALOG.models.find(model => model.id === modelId) || null,
    activeApiKey: apiType => (apiType === 'agtoken' ? context.state.settings.agtokenApiKey : context.state.settings.apiKey) || '',
    materializeReferenceImage: async ref => `data:image/png;base64,${ref}`,
    enqueueVideoNode: () => {},
    toast: () => {},
    normalizeVideoNode: () => {},
    apiFetch: async (route, options) => {
      calls.push({ route, options: options.body ? JSON.parse(options.body) : null });
      const response = apiResponses[calls.length - 1] || {};
      return {
        ok: response.ok !== false,
        status: response.status || 200,
        json: async () => response.body || {},
      };
    },
  };
  vm.createContext(context);
  vm.runInContext(catalogSource, context);
  vm.runInContext(source.slice(source.indexOf('async function queryGenerationTask('), source.indexOf('async function pollTask(')), context);
  vm.runInContext(slice, context);
  require("./canvas-fixtures.cjs").loadProviders(context);
  context.window.confirm = () => true;
  context.FormData = FormData;
  context.AbortSignal = AbortSignal;
  let uploads = 0;
  context.fetch = async (url, options) => {
    if (url.startsWith('data:')) return { blob: async () => new Blob(['image'], { type: 'image/png' }) };
    assert.equal(url, 'https://api.apimart.ai/v1/uploads/images?retention_days=3');
    assert.equal(options.headers.Authorization, 'Bearer sk-apimart');
    assert.equal(options.body.get('file').type, 'image/png');
    return { ok: true, json: async () => ({ url: 'https://cdn.example/img' + ++uploads }) };
  };
  return { context, calls };
}

const task = (model, extra = {}) => ({
  prompt: '一只猫在草地上奔跑',
  orderedImages: [],
  generationSettings: { _model: model, _videoDuration: 6, _videoResolution: '768p', _videoRatio: '16:9', _videoAudio: true, ...extra },
});

test('视频目录按已填 key 分站点过滤：只填一家只出该站,手动选择优先', () => {
  const both = buildCatalogHarness({ apiKey: 'sk-a', agtokenApiKey: 'sk-g' });
  assert.equal(both.videoCatalogModels().length, 4, '两家均配置时只显示默认站点');

  const onlyApimart = buildCatalogHarness({ apiKey: 'sk-a', agtokenApiKey: '' });
  assert.ok(onlyApimart.videoCatalogModels().every(model => model.apiType === 'apimart'), '只填 apimart → 只出 apimart 模型');
  assert.equal(onlyApimart.videoCatalogModels().length, 9);
  const node = { type: 'ai-video', _model: 'MiniMax-H3', _videoResolution: '768P', _videoDuration: 8, videoFile: 'keep.mp4' };
  onlyApimart.state.settings.videoSite = 'agtoken';
  onlyApimart.normalizeVideoNode(node);
  assert.equal(onlyApimart.videoCatalogEntry(node._model).apiType, 'agtoken');
  onlyApimart.state.settings.videoSite = 'apimart';
  onlyApimart.normalizeVideoNode(node);
  assert.equal(node._model, 'MiniMax-H3');
  assert.equal(node._videoDuration, 8);
  assert.equal(node.videoFile, 'keep.mp4');

  const onlyAgtoken = buildCatalogHarness({ apiKey: '', agtokenApiKey: 'sk-g' });
  assert.ok(onlyAgtoken.videoCatalogModels().every(model => model.apiType === 'agtoken'), '只填 agtoken → 只出 agtoken 模型');
  assert.equal(onlyAgtoken.videoCatalogModels().length, 4);

  const none = buildCatalogHarness({});
  assert.equal(none.videoCatalogModels().length, 4, '无密钥时只显示默认站点');
});

test('apimart 目录条目必须带计费 note 与能力 tips（用户要求接入时说明差异）', () => {
  const ctx = buildCatalogHarness({});
  const catalog = ctx.window.CANVASFLOW_VIDEO_CATALOG;
  for (const model of catalog.models) {
    assert.ok(String(model.note || '').trim(), `${model.id} 缺计费说明 note`);
    assert.ok(String(model.tips || '').trim(), `${model.id} 缺能力说明 tips`);
    assert.ok(String(model.priceTag || '').trim(), `${model.id} 缺下拉短价签 priceTag`);
    assert.ok(Array.isArray(model.resolutions) && model.resolutions.length, `${model.id} 缺分辨率档`);
  }
  // wan3.0 参考图语义：裸 image_urls 无参考族输入时上游按首尾帧族路由（第 1 张首帧、第 2 张尾帧）
  const wan = catalog.models.find(model => model.id === 'wan3.0-video');
  assert.equal(wan.maxImages, 2, 'wan3.0 参考图上限 2（首尾帧族语义）');
  // Hailuo-Fast 仅图生视频
  const hailuo = catalog.models.find(model => model.id === 'MiniMax-Hailuo-2.3-Fast');
  assert.equal(hailuo.imageMode, 'first_frame');
});

test('apimart H3（reference 模式）提交:顶层平铺参数 + image_urls,路由与 key 走 apimart 槽', async () => {
  const { context, calls } = buildSubmitHarness({
    settings: { apiKey: 'sk-apimart', agtokenApiKey: 'sk-agtoken' },
    apiResponses: [{ body: { code: 200, data: [{ status: 'submitted', task_id: 'task_01J9HA7JPQ9A0Z6JZ3V8M9W6PZ' }] } }],
  });
  const t = task('MiniMax-H3', { _videoResolution: '2K', _videoDuration: 5 });
  t.orderedImages = ['img1', 'img2'];
  const taskId = await context.submitVideoGeneration(t);
  assert.equal(taskId, 'task_01J9HA7JPQ9A0Z6JZ3V8M9W6PZ', '任务号取自 data[0].task_id 数组形状');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].route, '/api/apimart/video-generate');
  const payload = calls[0].options;
  assert.equal(payload.model, 'MiniMax-H3');
  assert.equal(payload.duration, 5);
  assert.equal(payload.resolution, '2K', '分辨率字面值原样透传（不强制小写）');
  assert.equal(payload.aspect_ratio, '16:9');
  assert.deepEqual(payload.image_urls, ['https://cdn.example/img1', 'https://cdn.example/img2'], '参考图走 image_urls');
  assert.equal(payload.first_frame_image, undefined);
  assert.equal(payload.metadata, undefined, 'apimart 不带 agtoken 的 metadata 包装');
  assert.equal(payload._apiKey, 'sk-apimart', '非桌面模式随 body 携带 apimart 槽 key');
});

test('apimart Hailuo-2.3-Fast(first_frame 模式):首帧取第一张参考图,无比例字段;无图拒绝提交', async () => {
  const { context, calls } = buildSubmitHarness({
    settings: { apiKey: 'sk-apimart' },
    apiResponses: [{ body: { code: 200, data: [{ task_id: 'task_02' }] } }],
  });
  const t = task('MiniMax-Hailuo-2.3-Fast', { _videoDuration: 6, _videoResolution: '768p', _videoRatio: '16:9' });
  t.orderedImages = ['imgA', 'imgB'];
  await context.submitVideoGeneration(t);
  const payload = calls[0].options;
  assert.equal(payload.first_frame_image, 'data:image/png;base64,imgA', '首帧图取第一张');
  assert.equal(payload.image_urls, undefined);
  assert.equal(payload.aspect_ratio, undefined, '图生视频比例由首帧决定,不下发');

  await assert.rejects(
    () => context.submitVideoGeneration({ ...task('MiniMax-Hailuo-2.3-Fast'), orderedImages: [] }),
    /需要至少一张参考图作为首帧/,
    'first_frame 模式无图必须报错'
  );
});

test('agtoken 提交保持原形状(images[]+metadata),响应任务号兼容对象形状', async () => {
  const { context, calls } = buildSubmitHarness({
    settings: { agtokenApiKey: 'sk-agtoken', apiKey: 'sk-apimart' },
    apiResponses: [{ body: { data: { task_id: 'agt-1' } } }],
  });
  const t = task('doubao-seedance-2-0-260128（国内）', { _videoResolution: '1080p', _videoDuration: 5 });
  t.orderedImages = ['img1'];
  const taskId = await context.submitVideoGeneration(t);
  assert.equal(taskId, 'agt-1');
  assert.equal(calls[0].route, '/api/agtoken/video-generate');
  const payload = calls[0].options;
  assert.deepEqual(payload.images, ['https://cdn.example/img1']);
  assert.equal(payload.seconds, '5', 'AGToken 的 seconds 必须为字符串');
  assert.equal(payload.metadata.resolution, '1080p');
  assert.equal(payload.metadata.generate_audio, true);
  assert.equal(payload._apiKey, 'sk-agtoken');
});

test('APIMart Seedance 2.5 只上传本地图片，保持混合素材顺序，取消不提交', async () => {
  const { context, calls } = buildSubmitHarness({
    settings: { apiKey: 'sk-apimart' },
    apiResponses: [{ body: { data: [{ task_id: 'sd25' }] } }],
  });
  const t = task('seedance-2.5', { _videoResolution: '480p' });
  t.orderedImages = ['asset://ref', 'data:image/png;base64,img', 'https://cdn.example/b.png', 'http://cdn.example/c.png'];
  context.materializeReferenceImage = async image => image;
  context.window.confirm = () => false;
  await assert.rejects(context.submitVideoGeneration(t), /取消/);
  assert.equal(calls.length, 0);
  context.window.confirm = () => true;
  await context.submitVideoGeneration(t);
  assert.equal(calls[0].route, '/api/apimart/video-generate');
  assert.deepEqual(calls[0].options.image_urls, ['asset://ref', 'https://cdn.example/img1', ...t.orderedImages.slice(2)]);
});

test('apimart seedance 系提交:声音开关走 generate_audio,wan3.0 最多取 2 张图', async () => {
  const { context, calls } = buildSubmitHarness({
    settings: { apiKey: 'sk-apimart' },
    apiResponses: [{ body: { code: 200, data: [{ task_id: 'task_sd25' }] } }],
  });
  const t = task('seedance-2.5', { _videoResolution: '720p', _videoDuration: 20, _videoRatio: 'adaptive', _videoAudio: true });
  t.orderedImages = ['img1'];
  await context.submitVideoGeneration(t);
  const payload = calls[0].options;
  assert.equal(payload.generate_audio, true, 'seedance 系声音开关随 payload 下发');
  assert.equal(payload.duration, 20, '长时长（20 秒）透传');
  assert.equal(payload.resolution, '720p');
  assert.equal(payload.size, 'adaptive');
  assert.deepEqual(payload.image_urls, ['https://cdn.example/img1']);

  // wan3.0 目录 maxImages=2： orderedImages 有 3 张也只发 2 张（首尾帧族语义）
  const ctx2 = buildSubmitHarness({
    settings: { apiKey: 'sk-apimart' },
    apiResponses: [{ body: { code: 200, data: [{ task_id: 'task_wan' }] } }],
  });
  const wan = task('wan3.0-video', { _videoResolution: '1080P', _videoDuration: 10, _videoRatio: 'adaptive', _videoAudio: false });
  wan.orderedImages = ['img1', 'img2', 'img3'];
  await ctx2.context.submitVideoGeneration(wan);
  assert.equal(ctx2.calls[0].options.image_urls.length, 2, 'wan3.0 只发前 2 张（首帧+尾帧）');
  assert.equal(ctx2.calls[0].options.generate_audio, undefined, 'wan3.0 自带音轨无开关,不发字段');
});

test('normalizeVideoNode:Hailuo 1080p 时长钳 6 秒;空 ratios 不崩;不可见模型回退当前站点默认', () => {
  const ctx = buildCatalogHarness({ apiKey: 'sk-a', agtokenApiKey: 'sk-g' });

  ctx.state.settings.videoSite = 'apimart';
  const hailuo = { type: 'ai-video', _model: 'MiniMax-Hailuo-2.3-Fast', _videoResolution: '1080p', _videoDuration: 10, _videoRatio: '9:16' };
  ctx.normalizeVideoNode(hailuo);
  assert.equal(hailuo._videoDuration, 6, '1080p 白名单 [6] 把 10 秒钳回 6 秒');

  const hailuo2 = { type: 'ai-video', _model: 'MiniMax-Hailuo-2.3-Fast', _videoResolution: '768p', _videoDuration: 6, _videoRatio: '16:9' };
  ctx.normalizeVideoNode(hailuo2);
  assert.equal(hailuo2._videoDuration, 6, '合法组合保持不变');
  assert.equal(hailuo2._videoRatio, '16:9', '空 ratios 档不重置旧值,也不报错');

  // 只填 apimart key:agtoken 存档模型切到可见集合默认（apimart 首个模型）
  const apimartOnly = buildCatalogHarness({ apiKey: 'sk-a' });
  const stale = { type: 'ai-video', _model: 'doubao-seedance-2-0-260128（国内）', _videoResolution: '4k', _videoDuration: 5, _videoRatio: '16:9' };
  apimartOnly.normalizeVideoNode(stale);
  assert.equal(stale._model, apimartOnly.videoCatalogModels()[0].id, 'agtoken 存档模型在 apimart-only 环境回退到该站首模型');
  assert.equal(stale._model, 'MiniMax-H3', '新增可灵不改变 APIMart 原有默认模型');
  assert.equal(stale._videoResolution, '768P', '分辨率回退到 H3 最低档');
});

test('视频新建和切换模型采用最低档，已选有效分辨率保留', () => {
  const ctx = buildCatalogHarness({});
  for (const model of ctx.videoCatalog().models) {
    ctx.state.settings.videoSite = model.apiType;
    const lowest = ['MiniMax-H3', 'MiniMax-Hailuo-2.3-Fast'].includes(model.id) ? '768P' : '480P';
    const ranks = Array.from(model.resolutions, r => ['480P', '720P', '768P', '1080P', '2K', '4K'].indexOf(r.toUpperCase()));
    assert.ok(ranks.every((rank, i) => rank >= 0 && (!i || rank > ranks[i - 1])), model.id + ' 分辨率应从小到大排列');
    assert.equal(ctx.videoNodeDefaults({ _model: model.id })._videoResolution.toUpperCase(), lowest, model.id);
    assert.equal(ctx.videoModelDefaults(model)._videoResolution.toUpperCase(), lowest, model.id);
    for (const resolution of model.resolutions) {
      assert.equal(ctx.videoNodeDefaults({ _model: model.id, _videoResolution: resolution })._videoResolution, resolution);
    }
  }
});

test('APIMart 从嵌套结果中只取首个有效成片链接，缺失时保留任务编号', async () => {
  for (const url of [['', 'https://cdn.example.com/v.mp4', 'https://cdn.example.com/b.mp4'], 'https://cdn.example.com/v.mp4', []]) {
    const { context } = buildSubmitHarness({
      settings: { apiKey: 'sk-apimart' },
      apiResponses: [{ body: { code: 200, data: { status: 'completed', result: { videos: [{ url }] } } } }],
    });
    const result = context.pollVideoTask('task_h3', null, 'apimart');
    if (url.length) assert.equal(await result, 'https://cdn.example.com/v.mp4');
    else await assert.rejects(result, /task_h3/);
  }
});

test('pollVideoTask 按站点选查询路由;extractVideoTaskInfo 兼容 apimart 查询响应', async () => {
  const { context, calls } = buildSubmitHarness({
    settings: { apiKey: 'sk-apimart' },
    apiResponses: [
      { body: { id: 'task_01J9', status: 'processing', progress: '45%' } },
      { body: { id: 'task_01J9', status: 'completed', video_url: 'https://cdn.example.com/v.mp4' } },
    ],
  });
  const url = await context.pollVideoTask('task_01J9', null, 'apimart');
  assert.equal(url, 'https://cdn.example.com/v.mp4');
  assert.equal(calls[0].route, '/api/apimart/video-task/task_01J9');
  assert.match(calls[1].route, /\/api\/apimart\/video-task\//, '轮询全程走 apimart 查询路由');

  // agtoken 缺省分支不受影响
  const { context: agCtx, calls: agCalls } = buildSubmitHarness({
    settings: { agtokenApiKey: 'sk-g' },
    apiResponses: [{ body: { data: { status: 'succeeded', url: 'https://x/v.mp4' } } }],
  });
  const agUrl = await agCtx.pollVideoTask('agt-1', null, 'agtoken');
  assert.equal(agUrl, 'https://x/v.mp4');
  assert.match(agCalls[0].route, /\/api\/agtoken\/video-task\//);
});

test('generateAiVideo 按 API 类型校验 key:apimart 模型不再要求 AGToken key', () => {
  // 静态断言：key 守卫必须基于 videoCatalogEntry 的 apiType，而非硬编码 agtoken
  const start = source.indexOf('async function generateAiVideo(');
  const slice = source.slice(start, source.indexOf('enqueueVideoNode(nodeId);', start));
  assert.match(slice, /videoCatalogEntry\(node\._model\)\?\.apiType/, 'key 守卫按当前模型站点分流');
  assert.doesNotMatch(slice, /!activeApiKey\("agtoken"\)/, '不得退回硬编码 agtoken 校验');
});

test('视频节点按渠道及当前分辨率显示模型能力，和可选参数一致', () => {
  const ctx = buildCatalogHarness({});
  vm.runInContext(require('./canvas-fixtures.cjs').functions(
    'escapeHtml', 'selectOptions', 'videoCapabilitySummary', 'videoNodeControls'
  ), ctx);
  const node = { type: 'ai-video' };
  function summary(model, resolution = '1080p') {
    ctx.state.settings.videoSite = ctx.videoCatalogEntry(model).apiType;
    node._model = model;
    node._videoResolution = resolution;
    const html = ctx.videoNodeControls(node);
    const block = html.match(/video-capabilities">([\s\S]*?)<\/div>/);
    assert.ok(block, model);
    return block[1].replace(/<[^>]+>/g, '');
  }
  for (const entry of ctx.videoCatalog().models) {
    for (const resolution of entry.resolutions) {
      const text = summary(entry.id, resolution);
      assert.ok(text.includes(resolution.toUpperCase()), entry.id);
      assert.ok(text.includes(entry.maxVideos ? `参考视频 ≤${entry.maxVideos} 个` : '不支持参考视频'));
      assert.ok(text.includes(entry.audio ? '声音可开关' : entry.nativeAudio ? '自带音轨' : '无声音开关'));
      assert.doesNotMatch(text, /undefined|NaN/);
    }
  }
  assert.match(summary('seedance2.5'), /参考视频 ≤10 个/);
  assert.match(summary('seedance-2.5'), /不支持参考视频/);
  assert.match(summary('MiniMax-Hailuo-2.3-Fast'), /需 1 张首帧图.*1080P · 6 秒/);
  assert.match(summary('MiniMax-Hailuo-2.3-Fast', '768p'), /6 \/ 10 秒/);
  assert.match(summary('wan3.0-video'), /第 1 张图作首帧，第 2 张图作尾帧/);
});

test('13 个视频模型逐档核对请求、素材和轮询结果', async () => {
  const settings = { apiKey: 'sk-apimart', agtokenApiKey: 'sk-agtoken' };
  const catalog = buildCatalogHarness(settings);
  const models = catalog.videoCatalog().models;
  assert.equal(models.length, 13);
  for (const m of models) {
    catalog.state.settings.videoSite = m.apiType;
    const ag = m.apiType === 'agtoken';
    const wan = ag && m.id.startsWith('wan');
    const first = m.imageMode === 'first_frame';
    const kling = m.id === "kling-v4.5-preview";
    const h3 = m.id.startsWith('MiniMax-H3');
    for (const resolution of m.resolutions) {
      for (const withImage of [false, true]) {
        const node = { type: 'ai-video', _model: m.id, _videoResolution: resolution, _videoDuration: m.durations.at(-1), _videoRatio: '9:16' };
        catalog.normalizeVideoNode(node);
        const t = task(m.id, node);
        if (withImage) t.orderedImages = ['img1'];
        const { context, calls } = buildSubmitHarness({ settings, apiResponses: [{ body: { task_id: 'id' } }] });
        if (first && !withImage) {
          await assert.rejects(context.submitVideoGeneration(t), /首帧/);
          assert.equal(calls.length, 0);
          continue;
        }
        await context.submitVideoGeneration(t);
        assert.equal(calls[0].route, '/api/' + m.apiType + '/video-generate');
        const b = calls[0].options;
        assert.equal(b.model, m.id);
        const params = wan ? b.parameters : ag ? b.metadata : b;
        assert.equal(params.resolution, wan ? resolution.toUpperCase() : resolution);
        assert.equal(wan ? params.duration : b.duration, node._videoDuration);
        if (kling && withImage) assert.equal(params.aspect_ratio, undefined);
        else if (!first) assert.equal(params[ag ? 'ratio' : h3 || kling ? 'aspect_ratio' : 'size'], '9:16', m.id);
        if (ag && !wan) assert.equal(b.seconds, String(node._videoDuration));
        if (withImage) {
          const url = wan ? b.input.media[0].url : ag ? b.images[0] : first ? b.first_frame_image : b.image_urls[0];
          assert.match(url, kling || h3 || m.id.startsWith('seedance-') || (ag && !wan) ? /^https:/ : /^data:image/);
        }
        const url = 'https://cdn.example/done.mp4';
        const data = wan ? { output: { task_status: 'SUCCEEDED', video_url: url } }
          : ag ? { status: 'SUCCESS', data: { result_url: url } }
          : { data: { status: 'completed', result: { videos: [{ url: [url] }] } } };
        const info = context.extractVideoTaskInfo(data);
        assert.equal(info.status, 'succeeded');
        assert.equal(info.url, url);
      }
    }
  }
});

test('豆包上传取消、缺密钥或未返回 HTTPS 均阻止提交，已有 HTTPS 直接复用', async () => {
  for (const mode of ['cancel', 'missing', 'bad', 'reuse']) {
    const { context, calls } = buildSubmitHarness({
      settings: { agtokenApiKey: 'sk-g', apiKey: mode === 'missing' ? '' : 'sk-apimart' },
      apiResponses: [{ body: { task_id: 'ok' } }],
    });
    const t = task('doubao-seedance-2-0-260128（国内）', { _videoResolution: '720p', _videoDuration: 5 });
    t.orderedImages = ['img1'];
    context.window.confirm = () => mode === 'bad';
    if (mode === 'reuse') {
      context.materializeReferenceImage = async () => 'https://cdn.example/a.jpg';
      await context.submitVideoGeneration(t);
      assert.equal(calls[0].options.images[0], 'https://cdn.example/a.jpg');
      continue;
    }
    const fetch = context.fetch;
    context.fetch = async url => url.startsWith('data:') ? fetch(url) : { ok: true, json: async () => ({ url: 'http://cdn.example/a.jpg' }) };
    await assert.rejects(context.submitVideoGeneration(t), mode === 'cancel' ? /取消/ : mode === 'missing' ? /密钥/ : /上传失败/);
    assert.equal(calls.length, 0);
  }
});

test('视频默认设置保存后仅影响新节点，隐藏当前模型不替换旧节点', () => {
  const ctx = buildCatalogHarness({ apiKey: 'a', agtokenApiKey: 'b' });
  ctx.state.settings.videoSite = 'apimart';
  const old = { type: 'ai-video', ...ctx.videoNodeDefaults() };
  const original = JSON.stringify(old);
  ctx.state.settings.videoDefaults = { _model: 'seedance-2.5', _videoDuration: 20, _videoResolution: '720p', _videoRatio: '9:16', _videoAudio: false };
  ctx.state.settings.hiddenVideoModels = [old._model];
  ctx.normalizeVideoNode(old);
  assert.equal(JSON.stringify(old), original);
  const restored = buildCatalogHarness(JSON.parse(JSON.stringify(ctx.state.settings)));
  assert.deepEqual({ ...restored.videoNodeDefaults() }, { ...ctx.state.settings.videoDefaults, videoFile: '' });
  assert.ok(!restored.videoCatalogModels().some(m => m.id === old._model));
  restored.state.settings.hiddenVideoModels.push('seedance-2.5');
  assert.ok(!restored.state.settings.hiddenVideoModels.includes(restored.videoNodeDefaults()._model));
});

test('视频模型顺序、默认参数联动和站点过滤', () => {
  const id = 'MiniMax-Hailuo-2.3-Fast';
  const ctx = buildCatalogHarness({ apiKey: 'a', videoModelOrder: [id, 'MiniMax-H3-Max'] });
  assert.equal(ctx.videoCatalogModels()[0].id, id);
  assert.equal(ctx.videoCatalogModels()[1].id, 'MiniMax-H3-Max');
  const defaults = ctx.videoNodeDefaults({ _model: id, _videoResolution: '1080p', _videoDuration: 10 });
  assert.equal(defaults._videoDuration, 6);
  assert.equal(defaults._videoAudio, false);
  assert.equal(ctx.videoNodeDefaults({ ...defaults, _videoResolution: '768p', _videoDuration: '10' })._videoDuration, 10);
  ctx.state.settings.videoDefaults = defaults;
  ctx.state.settings.apiKey = '';
  ctx.state.settings.agtokenApiKey = 'b';
  assert.equal(ctx.videoCatalogEntry(ctx.videoNodeDefaults()._model).apiType, 'agtoken');
});

test('视频设置页按模型显示可选字段、管理行和默认标记', () => {
  const ctx = buildCatalogHarness({ apiKey: 'a', agtokenApiKey: 'b' });
  const cards = { videoSettingsPage: {}, videoModelsReset: {}, videoModelCardToggle: {}, videoSiteSelect: {}, videoDefaultsCard: {}, videoModelManageList: {} };
  Object.assign(ctx, { $: id => cards[id], escapeHtml: String, chatToggleGroupHtml: (_, rows) => rows,
    selectOptions: options => options.map(o => o.join(' ')).join(' ') });
  vm.runInContext(source.slice(source.indexOf('function renderVideoSettings('), source.indexOf('function bindModelSettings(')), ctx);
  ctx.pushHistory = ctx.renderNodes = () => {};
  ctx.bindVideoSettings();
  ctx.renderVideoSettings();
  assert.match(cards.videoDefaultsCard.innerHTML, /默认生成声音/);
  assert.equal(cards.videoSiteSelect.value, 'agtoken');
  for (const [id, price] of [['doubao-seedance-2-0-260128（国内）', '¥0.49–0.56/秒'], ['seedance2.5', '¥0.72–2.82/秒']]) {
    assert.ok(ctx.videoCatalogEntry(id).priceTag.includes(price));
    assert.ok(cards.videoModelManageList.innerHTML.includes('官方参考价 ' + price + '，实际按视频 Token 结算'));
  }
  assert.equal(cards.videoModelManageList.innerHTML.match(/data-video-toggle=/g).length, 4);
  assert.doesNotMatch(cards.videoDefaultsCard.innerHTML, /MiniMax/);
  assert.equal(cards.videoModelManageList.innerHTML.match(/chat-model-default-badge/g).length, 1);
  const switchSite = site => { cards.videoSiteSelect.value = site; cards.videoSettingsPage.onchange({ target: cards.videoSiteSelect }); };
  switchSite('apimart');
  assert.equal(cards.videoModelManageList.innerHTML.match(/data-video-toggle=/g).length, 9);
  assert.doesNotMatch(cards.videoModelManageList.innerHTML + cards.videoDefaultsCard.innerHTML, /doubao-seedance/);
  assert.ok(ctx.videoCatalogModels().every(m => m.apiType === 'apimart'));
  ctx.state.settings.videoDefaults = { _model: 'MiniMax-Hailuo-2.3-Fast', _videoResolution: '1080p' };
  ctx.renderVideoSettings();
  assert.doesNotMatch(cards.videoDefaultsCard.innerHTML, /默认比例|默认生成声音|10 秒/);
  assert.match(cards.videoDefaultsCard.innerHTML, /6 秒/);
  switchSite('agtoken');
  assert.ok(ctx.videoCatalogModels('MiniMax-H3').every(m => m.apiType === 'agtoken'));
  switchSite('apimart');
  assert.equal(ctx.videoNodeDefaults()._model, 'MiniMax-Hailuo-2.3-Fast');
});

test('可灵 4.5 默认 480P 5 秒，支持完整时长和比例，保留已保存的 1080P', () => {
  const ctx = buildCatalogHarness({ apiKey: 'sk-apimart' });
  const id = 'kling-v4.5-preview';
  const model = ctx.videoCatalogEntry(id);
  assert.deepEqual([...model.durations], Array.from({ length: 43 }, (_, i) => i + 3));
  assert.deepEqual([...model.ratios], ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16']);
  const defaults = ctx.videoNodeDefaults({ _model: id });
  assert.equal(defaults._videoResolution, '480p');
  assert.equal(defaults._videoDuration, 5);
  assert.equal(ctx.videoNodeDefaults({ _model: id, _videoResolution: '1080p' })._videoResolution, '1080p');
  assert.equal(ctx.videoNodeDefaults({ _model: id, _videoResolution: '720p', _videoDuration: 46 })._videoDuration, 5);
  assert.ok(model.nativeAudio && !model.audio);
});

test('可灵 4.5 首尾帧上传顺序、文生比例和提交前拦截', async () => {
  const { context, calls } = buildSubmitHarness({
    settings: { apiKey: 'sk-apimart' },
    apiResponses: [1, 2].map(n => ({ body: { code: 200, data: [{ task_id: 'k' + n }] } })),
  });
  const t = task('kling-v4.5-preview', { _videoResolution: '480p', _videoDuration: 3, _videoRatio: '21:9' });
  assert.equal(await context.submitVideoGeneration(t), 'k1');
  assert.equal(calls[0].options.aspect_ratio, '21:9');
  assert.equal(calls[0].options.image_urls, undefined);
  t.orderedImages = ['start', 'end'];
  assert.equal(await context.submitVideoGeneration(t), 'k2');
  const body = calls[1].options;
  assert.deepEqual(body.image_urls, ['https://cdn.example/img1', 'https://cdn.example/img2']);
  for (const key of ['aspect_ratio', 'size', 'generate_audio', 'video_urls']) assert.ok(!(key in body));
  context.window.confirm = () => { throw Error('校验失败时不应上传'); };
  await assert.rejects(context.submitVideoGeneration({ ...t, prompt: ' ' }), /提示词/);
  await assert.rejects(context.submitVideoGeneration({ ...t, orderedImages: ['a','b','c'] }), /两张图/);
  await assert.rejects(context.submitVideoGeneration({ ...t, referenceVideos: [{}] }), /不支持参考视频/);
  context.window.confirm = () => false;
  await assert.rejects(context.submitVideoGeneration(t), /已取消上传/);
  assert.equal(calls.length, 2);
});
