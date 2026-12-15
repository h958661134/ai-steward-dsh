import {mkdirSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

// Synthetic, already-curated pages. Never calls a model or a live session.
export function fixture(base) {
  const pages=[]
  const folder=join(base,'_原始记录','projects','排障','相册')
  mkdirSync(folder,{recursive:true})
  mkdirSync(join(base,'_inbox'),{recursive:true})
  for (const [i,repo] of ['相册','笔记','通用经验','相册'].entries()) {
    const id='EXP-TEST'+i
    const title=['横竖屏切换后预览图被截断','切到后台草稿丢字','验证导出结果','快速滚动时照片串图'][i]
    writeFileSync(join(folder,id+'.md'),[
      '---','id: '+id,'title: '+title,'project: 相册','type: 项目经验','status: confirmed',
      'date: 2026-12-01','source: fixture-'+i+'#7','confidence: 高','tags: []','evidence: ["case-1"]','---','虚构原始记录'
    ].join('\n'))
    pages.push({ids:[id],sourceIds:[id],repo,task:'排障',topic:['布局','草稿','导出','缓存'][i],
      title,slug:'问题'+i,summary:'验证修订号后再更新。',count:1,trigger:'切换窗口',cause:'重复释放',
      steps:['检查生命周期','等待首帧'],verify:'重试两次',pitfall:'勿重复释放',scope:'应用 3.2',
      date:'2026-12-01',status:i%2?'confirmed':'unconfirmed'})
  }
  writeFileSync(join(base,'_inbox','handbook-pages.json'),JSON.stringify(pages))
  return pages
}
