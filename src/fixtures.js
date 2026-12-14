// Two offline queues. No write route exists for either one.
const queues = [
  [],
  [
    ['合并', '横屏恢复时预览层短暂黑屏', 'lumen-camera', '原文 01\n页面切回前台时，旧预览层先释放，第一帧晚到。\n\n原文 02\n旋转后窗口重建，首帧前要保留上一次的封面。\n\n合并稿\n窗口重建时保留封面，收到新预览流的首帧后移除。', 'archive/1211#08 · archive/1213#14'],
    ['拆分', '缓存淘汰与离线回放分开归档', 'tide-sync', '当前目录\n排障 / 离线同步　14 条\n\n目标目录\n排障 / 缓存淘汰　6 条\n排障 / 离线回放　8 条', 'layout/1212#02'],
    ['合并', '分页游标失效后的回退位置', 'leaf-reader', '原文 01\n分页过期后整列表刷新会丢失位置。\n\n原文 02\n用段落 ID 恢复阅读进度。\n\n合并稿\n游标过期时，从最后一个可见段落重新请求并恢复偏移。', 'archive/1209#03 · archive/1211#06']
  ],
  [
    ['缺证据', '冷启动首帧耗时降低 18%', 'lumen-camera', '自评原文\n完成相机冷启动优化，首帧耗时降低 18%。\n\n缺失\n同机型基线、采样次数、P90 原始记录。', 'review/12#03'],
    ['风险', '离线重放不再出现重复记录', 'tide-sync', '自评原文\n本月已消除离线重放时的重复记录。\n\n核对结果\n仅覆盖单端重试，双端同时恢复仍未验证。', 'review/12#07'],
    ['已核对', '目录重建后保留阅读锚点', 'leaf-reader', '自评原文\n目录重建后仍可回到原段落。\n\n核对结果\n30 本混排样书全部回到原段落。', 'review/12#12']
  ]
].map((rows, i) => rows.map(([task, title, project, body, source], n) => ({
  task, title, project, body, source, id: (i === 1 ? 'PLAN-' : 'REV-') + (412 - n),
  date: '2026-12-' + (13 - n), type: task, sub: '', evidence: []
})))
