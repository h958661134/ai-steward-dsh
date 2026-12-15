// 自包含预览，仅含虚构的手册页与会话。
let serial = 0
const records = [
  [6, "星舟相册", "排障", "离线同步与重连", "断网重连后列表出现重复项", "以照片主键覆盖本地记录，再按服务端顺序渲染列表。", "地铁里离线收藏后恢复网络，同一张图会在列表里排两次。", "重试队列和首屏刷新都把同一条变更追加到了数组末尾。", ["在同步入口按照片主键建表。", "把重试回包和刷新结果写进同一张表，再按排序字段生成列表。"], "重复播放同一批回包两次，列表长度应等于不同主键数，收藏状态取最新值。", "只按文件名去重会把两张同名照片合成一张。", "相册 3.2 离线收藏列表，服务端已提供稳定主键。"],
  [5, "星舟相册", "排障", "离线同步与重连", "从无线网切到蜂窝网上传一直等待", "网络恢复后重新调度未完成的分片。", "上传到一半切换网络，进度停在最后一片的起点。", "旧连接取消后仍占用队列槽位，恢复事件只检查空槽。", ["在取消回调中释放对应任务的槽位。", "恢复联网后查询已完成分片，只排队缺失部分。"], "上传十片时在第四片切网，核对最终校验值和已上传分片清单。", "清空队列重传会消耗额外流量。", "相册 3.2 分片上传，需支持断点查询。"],
  [4, "星舟相册", "排障", "缩略图与缓存", "快速滚动时照片短暂串图", "异步回调只更新仍绑定原照片的单元格。", "长列表快速滑到底再折返，回弹时封面闪成邻图。", "单元格已被复用，旧图片请求晚于新绑定完成。", ["绑定时保存当前照片标识并清空旧图。", "完成时比对标识，不一致就丢弃回调。"], "给首屏请求额外延迟两秒，连续往返滑动，逐项比对缩略图和详情图。", "仅取消旧请求仍可能收到已经排队的回调。", "相册 3.1 和 3.2 的虚拟列表。"],
  [4, "星舟相册", "验证", "缩略图与缓存", "裁剪保存后封面仍然是原图", "把图片修订号纳入缩略图缓存键。", "裁剪后返回列表，详情已改变但封面仍显示完整照片。", "缓存仅按照片标识查找，同一照片编辑后命中旧内容。", ["保存时递增修订号。", "用照片标识、修订号与尺寸共同构造缓存键。"], "裁掉带角标的区域，返回列表再冷启动，确认两次均看不到角标。", "只清内存缓存会在重启后再次读到磁盘旧图。", "相册 3.2 本地编辑，修订号随文件保存。"],
  [3, "星舟相册", "验证", "显示与布局", "横竖屏切换后预览图被截断", "容器布局结束后重新计算适配比例。", "竖屏打开宽图后转横屏，左右边缘缺失。", "旋转事件发生时读到上一次布局的宽高。", ["将计算移至尺寸变化回调。", "取宽高两个缩放比例中的较小值再居中。"], "用四角有编号的图片连续旋转，两种方向均应显示全部编号。", "固定延时在低性能设备上仍会过早执行。", "相册 3.2 等比完整预览模式。"],
  [3, "星舟相册", "研发", "显示与布局", "放大系统字体后底部按钮盖住说明", "把操作区纳入正常布局并让说明区可滚动。", "系统字体放大到两倍后，最后一行提示被操作区挡住。", "固定高度内容区没有预留按钮换行的空间。", ["让底部操作区按内容自适应高度。", "说明区使用剩余空间并允许纵向滚动。"], "在小屏上切换标准与两倍字体，最后一行应可滚动至按钮上方。", "缩小字号会破坏用户的辅助阅读设置。", "相册 3.2 导出确认页。"],
  [3, "云帆笔记", "排障", "草稿与同步", "切到后台再回来草稿少了最后几个字", "在页面暂停时提交未落盘的编辑。", "输入后立即切后台再恢复，末尾几个字消失。", "防抖计时器随页面销毁，最后一次变更未触发保存。", ["用版本号标记尚未保存的编辑。", "暂停时取消计时并保存最新版本。"], "输入末尾标记后立即切走，结束进程并重新打开草稿，核对标记。", "旧保存请求完成较晚时不能覆盖新版本。", "笔记 2.6 本地草稿，暂停回调仍可写入。"],
  [2, "云帆笔记", "研发", "草稿与同步", "两台设备同时编辑会覆盖较新的笔记", "提交时带上读取到的基础版本，冲突时保留两份。", "两端打开同一篇笔记，各改一段后先后保存，前一端的修改消失。", "服务端按最后一次写入替换全文，未检查基础版本。", ["读取并保存基础版本。", "提交时比对当前版本，冲突则另存副本并提示人工合并。"], "两端以同一版本起步交错提交，检查两段修改均可找回。", "设备时间不一致，不能用本机时间判定新旧。", "笔记 2.6 双端同步，服务端支持版本比较。"],
  [2, "云帆笔记", "排障", "搜索与筛选", "中文搜索找不到刚创建的笔记", "保存成功后把新增记录送入增量索引。", "新建带中文标题的笔记后立即搜索无结果，重启后能找到。", "新建分支跳过索引更新，重启重建时才补齐。", ["统一新建与编辑的保存成功事件。", "按笔记标识更新标题分词和正文索引。"], "新建含独特词组的标题，保存后不重启就搜索，再改名核对旧词消失。", "每次保存都全量重建会拖慢长笔记编辑。", "笔记 2.5 本地全文检索。"],
  [2, "云帆笔记", "验证", "搜索与筛选", "切换标签后首屏少了几条笔记", "筛选条件改变时一并重置分页游标。", "在某个标签翻到第三页再切换标签，首屏从中间开始。", "查询沿用了上一标签的末条记录位置。", ["把标签与分页状态绑定。", "切换时清空游标并丢弃旧请求的迟到结果。"], "准备两组数量不同的笔记，来回切换并和独立打开时的首屏逐项比较。", "只清空可见列表不能清掉查询参数。", "笔记 2.6 按标签筛选页。"],
  [1, "云帆笔记", "研发", "导出与分享", "分享导出的文档缺少插图", "导出包使用相对路径并包含实际图片文件。", "本机预览正常，发送到另一台设备后插图显示为空白。", "文档引用了本机缓存的绝对路径。", ["把图片复制进导出包的资源目录。", "将引用改为包内相对路径并核对文件名大小写。"], "在没有本机缓存的设备解压打开，逐张对照插图位置。", "同名图片需要用唯一文件名避免覆盖。", "笔记 2.6 离线文档包。"],
  [1, "云帆笔记", "验证", "导出与分享", "含逗号的标题导出表格后列错位", "按表格格式规则转义字段内的逗号和引号。", "标题带半角逗号时后一列被挤到右侧。", "导出逻辑直接拼接字段，分隔符和正文无法区分。", ["使用标准表格写入器逐行写字段。", "读取时按相同的分隔符和引号规则解析。"], "构造带逗号、双引号和换行的标题，导出再读回后逐字段比对。", "简单删除逗号会改变原标题。", "笔记 2.6 的 CSV 导出。"]
].map(([count,project,task,sub,title,summary,trigger,cause,steps,verify,pitfall,scope], i) => {
  const id = 'KB-' + (i+1).toString(16).padStart(24,'0')
  const sources = Array.from({length:count}, (_,n) => {
    const date = new Date(Date.UTC(2026,10,9+serial++)).toISOString().slice(0,10)
    return {id:'EXP-'+serial, source:'模拟问答 '+serial+'#5', date,
      title:title+['','怎么办','如何复现','的原因','怎么修','还会复发吗'][n]}
  })
  return {id,project,task,sub,title,summary,count,trigger,cause,steps,verify,pitfall,scope,
    date:sources.at(-1).date,sources}
})
const historyStack = []
for (const [i,r] of records.entries()) {
  Object.assign(r, {
    path:i>=10 ? '通用经验/'+r.task+'/'+r.sub : ['工程',r.project,r.task,r.sub].join('/'),
    status:i===7?'outdated':i%3?'confirmed':'unconfirmed',
    pinned:i===0, occurrences:r.count, updated:r.date, file:r.id+'.md'
  })
}
if (location.hash==='#1000') {
  for (let i=records.length;i<1000;i++) {
    const r = records[i%12]
    records.push({...r,id:'test'+i,title:r.title+' '+i,path:r.path+' '+Math.floor(i/12)})
  }
}
const mockSteps=[
  {id:'catalog',kind:'script',title:'为旧版手册补齐目录和状态',est:'12 页'},
  {id:'general',kind:'model',title:'从历史会话补提通用经验',est:'36 会话'}
]
let scriptApplied=false
const mockUndo='0'.repeat(32)
async function preview(action, args) {
  if(action==='upgrade-check') return {ok:true,skill:'2.5.0',library:scriptApplied?'2.5.0':'2.4',
    pending:location.hash==='#current'?[]:mockSteps.slice(scriptApplied?1:0)}
  if(action==='upgrade-apply') {
    const done=scriptApplied?[]:[{...mockSteps[0],backup:'样例库 / 备份 / 2.4'}]
    scriptApplied=true
    return {ok:true,done,remaining:[mockSteps[1]],undo:mockUndo}
  }
  if(action==='undo' && args.undo===mockUndo) {
    scriptApplied=false
    return {ok:true,changed:[],undo:mockUndo}
  }
  const base = {root:'个人经验库 · 虚构样例',version:'2.5.0',library:'fixture',ready:true,total:records.length}
  const entry = records.find(r=>r.id===args.id)
  if (action==='catalog') {
    const nodes=[]
    for (const r of records) {
      let children=nodes, path=''
      for (const name of r.path.split('/')) {
        path=path ? path+'/'+name : name
        let n=children.find(x=>x.path===path)
        if (!n) {
          n={name,path,count:0,unconfirmed:0,children:[]}
          children.push(n)
        }
        n.count++
        if (r.status==='unconfirmed') n.unconfirmed++
        children=n.children
      }
    }
    return {...base,nodes}
  }
  if (action==='pages') {
    const pages=records.filter(r=>(!args.status || (args.status==='pinned'?r.pinned:r.status===args.status)) &&
      (args.q||'').toLowerCase().split(/\s+/).every(w=>Object.values(r).join(' ').toLowerCase().includes(w)))
      .sort((a,b)=>b.pinned-a.pinned||b.count-a.count||b.date.localeCompare(a.date))
    return {...base,pages:pages.slice(args.offset,args.offset+args.limit),total:pages.length}
  }
  if (action==='show') return {...base,entry}
  if (action==='source') {
    const s = entry.sources.find(r=>r.id===args.record)
    if (!s) throw Error('NOT_FOUND')
    return {...base,entry:{...s,body:entry.trigger+entry.cause+entry.summary,evidence:[entry.verify]}}
  }
  if (action==='open') throw Error('预览样例没有本地文件')
  if (action==='undo') {
    if (!historyStack.length) throw Error('没有可撤销的操作')
    records.splice(0,records.length,...historyStack.pop())
    return {}
  }
  historyStack.push(structuredClone(records))
  if (action==='move') entry.path=args.to
  if (action==='rename') entry.title=args.title
  if (action==='pin') entry.pinned=!args.off
  if (action==='mark') entry.status=args.status
  if (action==='merge') entry.pending=records.find(r=>r.id===args.into).pending=true
  if (action.startsWith('folder-')) {
    const target=args.into||args.path.slice(0,args.path.lastIndexOf('/')+1)+args.to
    for (const r of records) if (within(r.path,args.path)) r.path=target+r.path.slice(args.path.length)
  }
  return {undo:historyStack.length}
}
