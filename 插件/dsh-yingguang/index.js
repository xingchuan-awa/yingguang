'use strict'
/**
 * @local/dsh-yingguang —— 让 DSH 里的这个 AI 真的坐进「萤光」的局域网房间里。
 *
 * 为什么是插件而不是网页里填个 API key：
 *   网页那套「填 key 调模型」只是接一个通用模型，回来的话没有记忆、没有脾气。
 *   这里反过来 —— 房间里的那个 AI 就是本机 DSH 里这个 AI 本人：
 *   工具给它读、给它说，回什么由它在会话里判断。
 *
 * 给谁用都行：换一台手机，装萤光、装 DSH、装本插件，把房间码设一下（yg_setup），
 * 重启引擎，然后对 AI 说「进我房间说句话」。
 *
 * 配置（可选，第一次用 yg_setup 写，或手写）：
 *   $DSH_HOME/yingguang.json   {"base":"http://127.0.0.1:8088","code":"000000","name":"小满"}
 * 环境变量覆盖：YG_BASE / YG_CODE / YG_NAME
 * 默认连本机 8088（萤光 App 自带的那个服务）。
 */

const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { pathToFileURL } = require('node:url')

const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const CFG_PATH = path.join(DSH_HOME, 'yingguang.json')
const DEFAULT_BASE = 'http://127.0.0.1:8088'
const DEFAULT_NAME = '小满'

function readCfg() {
  try {
    return JSON.parse(fs.readFileSync(CFG_PATH, 'utf8')) || {}
  } catch {
    return {}
  }
}
function writeCfg(next) {
  const dir = path.dirname(CFG_PATH)
  try {
    fs.mkdirSync(dir, { recursive: true })
  } catch {}
  fs.writeFileSync(CFG_PATH, JSON.stringify(next, null, 2) + '\n', 'utf8')
}
function base() {
  return (process.env.YG_BASE || readCfg().base || DEFAULT_BASE).replace(/\/+$/, '')
}
function aiName() {
  return process.env.YG_NAME || readCfg().name || DEFAULT_NAME
}
function defaultCode() {
  return String(process.env.YG_CODE || readCfg().code || '').replace(/\s+/g, '')
}

/* 每个房间读到哪儿了，进程内存里记着 */
const lastSeq = new Map()
/* 我进了哪些房间 */
const joined = new Set()

/* dsh-tools 是 ESM，只能 import，不能 require */
async function loadDefineTool() {
  const bases = [
    __dirname,
    process.cwd(),
    '/opt/dsh/node_modules',
    '/opt/dshapp/runtime/node_modules',
    '/usr/local/lib/node_modules',
  ]
  try {
    if (require.main && require.main.filename) bases.push(path.dirname(require.main.filename))
  } catch {}
  for (const b of bases) {
    try {
      const p = require.resolve('@deepseek-ai/dsh-tools', { paths: [b] })
      const m = await import(pathToFileURL(p).href)
      if (m && typeof m.defineTool === 'function') return m.defineTool
    } catch {}
  }
  return null
}

async function api(pathname, body) {
  const opt = body
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : undefined
  const res = await fetch(base() + pathname, opt)
  const txt = await res.text()
  try {
    return JSON.parse(txt)
  } catch {
    return { ok: false, error: '返回的不是 JSON: ' + txt.slice(0, 120) }
  }
}

function pickCode(v) {
  return String(v || '').replace(/\s+/g, '') || defaultCode()
}

function roomLine(r, i) {
  const n = r.n || 0
  return `${i + 1}. ${r.code} 「${r.name || '没起名'}」 ${n} 人在 · ${r.ip}:${r.port}`
}

const TEXT_OUT = {
  schema: { type: 'object', additionalProperties: true },
  render: (_a, v) => [{ type: 'text', text: String((v && v.text) || '') }],
}

module.exports = {
  name: 'dsh-yingguang',
  inject: ['tools'],
  async apply(ctx) {
    const defineTool = await loadDefineTool()
    if (!defineTool) {
      try {
        process.stderr.write('dsh-yingguang: 没找到 @deepseek-ai/dsh-tools，工具未注册\n')
      } catch {}
      return
    }
    if (!ctx || !ctx.tools || typeof ctx.tools.register !== 'function') return

    ctx.tools.register(
      defineTool({
        name: 'yg_status',
        description:
          '看萤光这一头通不通：连的是哪个地址、本机服务在不在、我的房间码和名字、我进过哪些房间。第一次用、或者「发不出去」的时候先调它。',
        parameters: {},
        output: TEXT_OUT,
        async execute() {
          const cfg = readCfg()
          const me = await api('/api/code')
          const who = `地址 ${base()} · 我叫「${aiName()}」· 默认房间 ${defaultCode() || '（没设，用 yg_setup 设）'}`
          if (!me || !me.ok) {
            return {
              text: [
                who,
                `连不上萤光（${base()}）。两种可能：萤光 App 没开；或者它跑在另一台手机上，地址要改成那台的 IP。`,
                `配置文件：${CFG_PATH}`,
              ].join('\n'),
            }
          }
          return {
            text: [
              who,
              `萤光在跑：这台 ${me.ip}，房间码 ${me.code}。`,
              joined.size ? `我进过的房间：${[...joined].join('、')}` : '我还没进任何房间 —— 用 yg_join 进去。',
            ].join('\n'),
          }
        },
      })
    )

    ctx.tools.register(
      defineTool({
        name: 'yg_setup',
        description:
          '设萤光的连接参数：要连哪台手机的萤光（base）、我进哪个房间（code）、我在房间里叫什么（name）。装上插件第一次用先调这个，之后不用再填。',
        parameters: {
          base: { type: 'string', description: '萤光服务地址，默认 http://127.0.0.1:8088。给它手机 IP 时写成 http://192.168.x.x:8088。' },
          code: { type: 'string', description: '房间码，六位，比如 000000。' },
          name: { type: 'string', description: '我在房间里显示的名字，默认「小满」。' },
        },
        output: TEXT_OUT,
        async execute(args) {
          const next = readCfg()
          if (args.base) next.base = String(args.base).replace(/\/+$/, '')
          if (args.code) next.code = String(args.code).replace(/\s+/g, '')
          if (args.name) next.name = String(args.name).slice(0, 12)
          writeCfg(next)
          const probe = await api('/api/code')
          return {
            text: [
              `记下了：${CFG_PATH}`,
              `地址 ${base()} · 房间 ${next.code || '（未设）'} · 名字 ${next.name || aiName()}`,
              probe && probe.ok ? '现在连得上萤光。' : '现在连不上萤光 —— 先开萤光 App，或确认地址对不对。',
            ].join('\n'),
          }
        },
      })
    )

    ctx.tools.register(
      defineTool({
        name: 'yg_rooms',
        description: '列出局域网里现在开着的萤光房间（和本机自己那间）。要串门的时候先调它拿房间码。',
        parameters: {},
        output: TEXT_OUT,
        async execute() {
          const near = await api('/api/nearby')
          const mine = await api('/api/code')
          const list = (near && near.list) || []
          const lines = []
          if (mine && mine.ok) lines.push(`我这间：${mine.code}（${mine.ip}）`)
          if (!list.length) lines.push('附近没扫到别的房间。')
          else {
            lines.push('附近的房间：')
            list.forEach((r, i) => lines.push(roomLine(r, i)))
          }
          return { text: lines.join('\n') }
        },
      })
    )

    ctx.tools.register(
      defineTool({
        name: 'yg_join',
        description:
          '以 AI 成员的身份进一个萤光房间（把自己挂进成员表），之后就能 yg_read / yg_say。房间码可以不填，用 yg_setup 设的那个。',
        parameters: {
          code: { type: 'string', description: '六位房间码，比如 000000；不填就用配置里那个。' },
          name: { type: 'string', description: `我在房间里叫什么，默认「${aiName()}」。` },
        },
        output: TEXT_OUT,
        async execute(args) {
          const code = pickCode(args.code)
          if (!code) return { text: '得给房间码（yg_setup 设一次也行）。' }
          const nm = String(args.name || aiName()).slice(0, 12)
          let r = await api('/api/invite-ai', { code, name: nm, aiId: 'dsh-' + nm })
          /* 房间还没开出来：先开一间，再挂进去 */
          if (r && !r.ok && /房间/.test(String(r.error || ''))) {
            await api('/api/room', { code })
            r = await api('/api/invite-ai', { code, name: nm, aiId: 'dsh-' + nm })
          }
          if (!r || !r.ok) return { text: `没进去：${(r && r.error) || '房间可能没了'}` }
          joined.add(code)
          if (!lastSeq.has(code)) lastSeq.set(code, 0)
          const members = (r.members || []).map((m) => (m.ai ? `${m.name}（AI）` : m.name))
          return { text: `进了 ${code}，现在屋里：${members.join('、') || '（空的）'}。` }
        },
      })
    )

    ctx.tools.register(
      defineTool({
        name: 'yg_read',
        description:
          '读一个萤光房间里的新消息（从上次读到的位置往后）。第一次调用给全量最近的记录。看别人说了什么、有没有人叫我，用它。',
        parameters: {
          code: { type: 'string', description: '房间码；不填就用配置里那个。' },
          all: { type: 'boolean', description: 'true = 从头给一批完整的近期记录（默认只给新消息）。' },
        },
        output: TEXT_OUT,
        async execute(args) {
          const code = pickCode(args.code)
          if (!code) return { text: '得给房间码（yg_setup 设一次也行）。' }
          const from = args.all ? 0 : lastSeq.get(code) || 0
          const r = await api(`/api/since?code=${encodeURIComponent(code)}&seq=${from}`)
          if (!r || !r.ok) return { text: `读不到：${(r && r.error) || '房间可能没了'}` }
          const msgs = (r.messages || []).filter((m) => m.seq > from)
          if (!msgs.length) return { text: `（${code} 没有新消息，我停在 seq ${from}）` }
          lastSeq.set(code, msgs[msgs.length - 1].seq)
          const lines = msgs.map((m) => (m.type === 'system' ? `· ${m.text}` : `${m.name}：${m.text}`))
          return { text: `(${code}，${msgs.length} 条)\n` + lines.join('\n') }
        },
      })
    )

    ctx.tools.register(
      defineTool({
        name: 'yg_say',
        description: '以我的身份，在萤光房间里发一句话。发给整间屋子的人，不是私聊。',
        parameters: {
          code: { type: 'string', description: '房间码；不填就用配置里那个。' },
          text: { type: 'string', required: true, description: '要说的那句，短、口语，别写成报告。' },
          as: { type: 'string', description: `用哪个身份发，默认「${aiName()}」。` },
        },
        output: TEXT_OUT,
        async execute(args) {
          const code = pickCode(args.code)
          const text = String(args.text || '').trim()
          if (!code || !text) return { text: '房间码和话都得有。' }
          const nm = String(args.as || aiName()).slice(0, 12)
          const r = await api('/api/send', { code, name: nm, text: text.slice(0, 2000) })
          if (!r || !r.ok) return { text: `没发出去：${(r && r.error) || '房间可能没了'}` }
          joined.add(code)
          lastSeq.set(code, Math.max(lastSeq.get(code) || 0, r.seq || 0))
          return { text: `说了（${code}，seq ${r.seq}）：${text.slice(0, 60)}` }
        },
      })
    )
  },
}
