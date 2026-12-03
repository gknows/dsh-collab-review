/* Wrapped in an IIFE: client bundles are classic scripts sharing one global scope, so any top-level
 * const/let here would collide with another bundle and make this script a no-op (parse error). */
(function () {
/**
 * collab-review —— 浏览器半：在 Plugins 页给本插件那一行挂一个「评审设置」页。
 *
 * 设计要点：
 * - Host 侧 `index.js` 导出 `Config`（schemastery，字段全部 volatile），于是 settings
 *   会为这个 row 提供一个命名空间（ns = row id = `collab-review`），插件管理页才能
 *   把表单交给这里渲染（`plugins.row.config`，key = `<包名>#<row id>`）。
 * - 本文件是「lazy factory」：id 必须等于包名；React 由宿主的模块表提供，不额外安装；
 *   不 import 任何其他模块，也不碰 DOM 全局。
 * - 字段写入走 `ctx.configForms.get('collab-review').set(field, value)`：单字段写入自带
 *   最新 revision，避免整表提交时的冲突与竞态。文本框在 blur/Enter 时提交，选择框立即提交。
 * - 只写 volatile 字段；写入结果落进 profile 的 patch（cordis.patch.yml 对应 row 的 config），
 *   所以下次启动、下一轮 `collab_review` 都生效。
 */

const NS = 'collab-review'
const PLUGIN_NAME = '@local/dsh-collab-review'
const ROW_CONFIG_KEY = `${PLUGIN_NAME}#${NS}`

// React 由宿主的浏览器模块表提供：factory 收到 `require` 后再绑定，之后全局可用。
let React = null
let h = null

/** 诊断标记：浏览器 Console 里 `window.__COLLAB_REVIEW_CLIENT__` 可看模块是否加载、注册了什么。 */
if (typeof window !== 'undefined') {
  window.__COLLAB_REVIEW_CLIENT__ = { loadedAt: new Date().toISOString(), registered: [], errors: [] }
}

/** Record one failure so a blank page leaves a trace in the console instead of nothing. */
function noteError(where, error) {
  const marker = typeof window === 'undefined' ? undefined : window.__COLLAB_REVIEW_CLIENT__
  if (marker !== undefined) marker.errors.push(`${where}: ${error instanceof Error ? error.message : String(error)}`)
  throw error
}

/** 字段表：一处声明，summary/page 两个视图共用。 */
const FIELDS = [
  {
    key: 'backend',
    label: '评审后端 Backend',
    help: 'subagent = DSH 进程内的子 agent（能只读翻仓库、跑测试）；claude-code = 外部 Claude Code CLI（跨模型视角，plan 模式不能跑测试）。',
    kind: 'select',
    options: [
      ['subagent', 'subagent（DSH 子 agent）'],
      ['claude-code', 'claude-code（CLI，跨模型）'],
    ],
  },
  {
    key: 'provider',
    label: '子 agent Provider',
    help: '仅 subagent 后端使用。spawn = 全新上下文；fork = 继承父会话已完成的轮次。',
    kind: 'select',
    options: [
      ['spawn', 'spawn（独立上下文）'],
      ['fork', 'fork（继承上下文）'],
    ],
  },
  { key: 'modelProvider', label: '评审模型 Provider', help: '留空则继承当前会话的模型供应商。', kind: 'text', placeholder: '例如 deepseek-official' },
  { key: 'model', label: '评审模型', help: '留空则继承当前会话的模型。', kind: 'text', placeholder: '留空 = 继承' },
  { key: 'reasoningEffort', label: '推理强度', help: '留空则继承；由子 agent provider 支持时才生效。', kind: 'text', placeholder: '留空 = 继承' },
  { key: 'claudePath', label: 'claude 可执行文件', help: '仅 claude-code 后端；Windows 下会自动在 PATH 里解析 .cmd/.exe，一般保持 claude 即可。', kind: 'text', placeholder: 'claude' },
  { key: 'maxIssues', label: '每轮最多问题数', help: '上限 15，超出会被截断。', kind: 'number', min: 1, max: 15 },
  { key: 'timeoutSeconds', label: '评审超时（秒）', help: '超时后终止评审并报错（30–3600）。', kind: 'number', min: 30, max: 3600 },
]

/** 小型样式表，跟随主题：只设布局与中性色，不覆盖宿主控件。 */
// 颜色一律走宿主主题的设计 token（--dsw-alias-*），回退值只在 token 缺失时兜底：
// 硬编码白底在深色主题下会让下拉框里的文字与底色同色。
const COLORS = {
  label: 'var(--dsw-alias-label-primary, inherit)',
  fill: 'var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.12))',
  border: 'var(--dsw-alias-border-l4, rgba(127, 127, 127, 0.35))',
  accent: 'var(--dsw-alias-state-business-primary, #4f6bd8)',
  error: 'var(--dsw-alias-state-error-primary, #d0453c)',
}

const styles = {
  page: { display: 'flex', flexDirection: 'column', gap: '14px', padding: '4px 0 8px' },
  intro: { margin: 0, fontSize: '13px', lineHeight: 1.5, opacity: 0.75 },
  field: { display: 'flex', flexDirection: 'column', gap: '4px' },
  label: { fontSize: '13px', fontWeight: 600, color: COLORS.label },
  control: {
    boxSizing: 'border-box',
    width: '100%',
    maxWidth: '440px',
    height: '34px',
    padding: '0 10px',
    font: 'inherit',
    fontSize: '13px',
    lineHeight: 1.5,
    color: COLORS.label,
    background: COLORS.fill,
    border: `0.5px solid ${COLORS.border}`,
    borderRadius: 'var(--dsw-radius-md, 6px)',
    outlineColor: COLORS.accent,
  },
  // 原生下拉的弹出列表在 Windows 上按 option 自身颜色绘制；不显式给出就会是白底白字。
  option: { background: COLORS.fill, color: COLORS.label },
  help: { margin: 0, fontSize: '12px', lineHeight: 1.45, opacity: 0.6 },
  status: { margin: 0, fontSize: '12px', minHeight: '16px', opacity: 0.7 },
  statusError: { margin: 0, fontSize: '12px', minHeight: '16px', color: COLORS.error },
  degraded: { margin: 0, fontSize: '13px', opacity: 0.75 },
}

/** 把配置值投影成一个可读的短摘要，供 row 缺少描述时的 fallback 使用。 */
function summarize(value) {
  if (value === null || typeof value !== 'object') return '协作评审'
  const backend = value.backend === 'claude-code' ? 'claude-code' : 'subagent'
  const model = typeof value.model === 'string' && value.model !== '' ? value.model : '继承模型'
  return `协作评审 · ${backend} · ${model}`
}

/** 文本/数字输入：本地草稿，blur 或 Enter 时才写回，避免逐键写入。 */
function DraftInput(props) {
  const [draft, setDraft] = React.useState(String(props.value ?? ''))
  const [focused, setFocused] = React.useState(false)
  // 外部值变化（别的窗口改过、或撤销）时同步草稿，但不打断正在输入的人。
  React.useEffect(() => {
    if (!focused) setDraft(String(props.value ?? ''))
  }, [props.value, focused])
  const commit = () => {
    const raw = draft.trim()
    const current = props.value === undefined || props.value === null ? '' : String(props.value)
    if (raw === current) return
    if (props.kind === 'number') {
      if (raw === '') {
        props.onCommit(undefined)
        return
      }
      const parsed = Number(raw)
      if (!Number.isFinite(parsed)) return
      props.onCommit(parsed)
      return
    }
    props.onCommit(raw)
  }
  return h('input', {
    type: props.kind === 'number' ? 'number' : 'text',
    min: props.min,
    max: props.max,
    value: draft,
    placeholder: props.placeholder,
    disabled: props.disabled,
    style: styles.control,
    'aria-label': props.label,
    onFocus: () => setFocused(true),
    onChange: (event) => setDraft(event.target.value),
    onBlur: () => {
      setFocused(false)
      commit()
    },
    onKeyDown: (event) => {
      if (event.key === 'Enter') {
        event.preventDefault()
        commit()
      }
      if (event.key === 'Escape') {
        setDraft(String(props.value ?? ''))
        if (typeof event.currentTarget.blur === 'function') event.currentTarget.blur()
      }
    },
  })
}

function SelectInput(props) {
  return h('select', {
    value: String(props.value ?? ''),
    disabled: props.disabled,
    style: styles.control,
    'aria-label': props.label,
    onChange: (event) => props.onCommit(event.target.value),
  }, props.options.map(([value, label]) => h('option', { key: value, value, style: styles.option }, label)))
}

/**
 * 一个组件同时服务 `view: 'summary'`（列表里的短摘要）与 `view: 'page'`（完整表单）：
 * 插件管理页用同一个 entryKey 渲染两次，只有 view 不同。
 */
function readSnapshot(controller, pageForm) {
  if (controller !== undefined && typeof controller.getSnapshot === 'function') return controller.getSnapshot()
  return pageForm?.state ?? { status: 'unavailable', value: {} }
}

function ConfigPage(props) {
  const controller = props.controller
  const pageForm = props.pageForm
  if (controller === undefined && pageForm === undefined) {
    return h('p', { style: styles.degraded }, '配置服务还没有就绪：请在 Settings → Plugins 里确认插件已启用，然后刷新页面。')
  }
  const [snapshot, setSnapshot] = React.useState(() => readSnapshot(controller, pageForm))
  React.useEffect(() => {
    if (controller === undefined || typeof controller.getSnapshot !== 'function') return undefined
    setSnapshot(controller.getSnapshot())
    return controller.subscribe(() => setSnapshot(controller.getSnapshot()))
  }, [controller])
  const [status, setStatus] = React.useState('')
  if (typeof window !== 'undefined' && window.__COLLAB_REVIEW_CLIENT__ !== undefined) {
    const marker = window.__COLLAB_REVIEW_CLIENT__
    marker.renders = (marker.renders ?? 0) + (props.view === 'page' ? 1 : 0)
  }
  if (props.view === 'summary') return h('span', null, summarize(snapshot?.value))

  const value = snapshot?.value ?? {}
  const ready = snapshot?.status === 'ready'
  const writable = snapshot?.writable === true
  const editable = ready && writable
  const pending = snapshot?.status === 'loading'
    ? '正在读取配置…'
    : snapshot?.status === 'unavailable' ? '配置不可用：这个命名空间还没有暴露给当前客户端。' : '当前部署只读，配置表单不可写。'
  const commit = (key, next) => {
    setStatus('保存中…')
    let write
    try {
      if (controller !== undefined && typeof controller.set === 'function') {
        write = next === undefined ? controller.unset(key) : controller.set(key, next)
      } else {
        const ops = next === undefined ? [{ op: 'unset', path: [key] }] : [{ op: 'set', path: [key], value: next }]
        write = pageForm.mutate(ops, snapshot?.revision)
      }
    } catch (error) {
      setStatus(`未保存：${error instanceof Error ? error.message : String(error)}`)
      return
    }
    Promise.resolve(write).then((accepted) => {
      setStatus(accepted === false ? '未保存：宿主拒绝了这次修改。' : '已保存，下一轮评审生效。')
    }, (error) => {
      setStatus(`未保存：${error instanceof Error ? error.message : String(error)}`)
    })
  }
  const rows = FIELDS.map((field) => h('div', { key: field.key, style: styles.field },
    h('label', { style: styles.label }, field.label),
    field.kind === 'select'
      ? h(SelectInput, {
        label: field.label,
        value: value[field.key],
        options: field.options,
        disabled: !editable,
        onCommit: (next) => commit(field.key, next),
      })
      : h(DraftInput, {
        label: field.label,
        kind: field.kind,
        min: field.min,
        max: field.max,
        placeholder: field.placeholder,
        value: value[field.key],
        disabled: !editable,
        onCommit: (next) => commit(field.key, next),
      }),
    field.help === undefined ? null : h('p', { style: styles.help }, field.help),
  ))
  const failed = status.startsWith('未保存')
  return h('div', { style: styles.page },
    h('p', { style: styles.intro },
      '评审者在动手前只拿到「任务 + 验收标准 + 证据包」，只读、不改仓库；结论以结构化问题清单返回，是否接受由你（作者）判断。'),
    editable ? null : h('p', { style: styles.degraded }, pending),
    rows,
    h('p', { style: failed ? styles.statusError : styles.status }, status),
  )
}

/** 浏览器入口：react 由宿主的模块表提供。 */
window.__ModuleLoader__.load({
  id: PLUGIN_NAME,
  factory(require) {
    React = require('react')
    h = React.createElement
    return {
      inject: ['slots', 'configForms'],
      apply(ctx) {
        try {
          const form = ctx.configForms.get(NS)
        // 渲染兜底：任何一个组件抛错都显示成一段可读文本，而不是让整页空白。
        const guard = (render) => (ownerProps) => {
          try {
            return render(ownerProps)
          } catch (error) {
            const detail = error instanceof Error ? (error.stack ?? error.message) : String(error)
            if (typeof window !== 'undefined' && window.__COLLAB_REVIEW_CLIENT__ !== undefined) {
              window.__COLLAB_REVIEW_CLIENT__.errors.push(`render: ${detail}`)
            }
            return h('pre', { style: { color: '#b42318', whiteSpace: 'pre-wrap', fontSize: 12 } }, `collab-review 渲染出错：\n${detail}`)
          }
        }
        const ConfigRow = guard((ownerProps) => h(ConfigPage, {
          view: ownerProps?.view === 'summary' ? 'summary' : 'page',
          controller: form,
          pageForm: ownerProps?.form,
        }))
        const ConfigItem = guard((ownerProps) => h(ConfigPage, {
          view: ownerProps?.view === 'summary' ? 'summary' : 'page',
          controller: form,
          pageForm: ownerProps?.form,
        }))
        ctx.effect(() => ctx.configForms.whileServed([NS], () => ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          // keyed 槽按 `key` 派发：插件管理页用 `<包名>#<row id>` 作为 entryKey。
          key: ROW_CONFIG_KEY,
        }, ConfigRow))))
        // 同一份表单也挂成 Settings → Plugins 里的一张「协作评审」卡，
        // 这样不用先找到插件包再钻进 row 也能改后端。
        ctx.effect(() => ctx.configForms.whileServed([NS], () => ctx.slots.inject('plugins.item', () => ctx.slots.register({
          name: 'plugins.item',
          id: NS,
          order: 90,
          label: () => '协作评审',
        }, ConfigItem))))
        if (window.__COLLAB_REVIEW_CLIENT__ !== undefined) {
          window.__COLLAB_REVIEW_CLIENT__.registered.push(ROW_CONFIG_KEY, `item:${NS}`)
        }
        } catch (error) {
          noteError('apply', error)
        }
      },
    }
  },
})

})();
