/**
 * Browser half of `@natgurlain/dsh-health-check`: a **Health** page in Settings.
 *
 * One card per thing that can break, problems first, each with how to fix it,
 * then the approval cards and refused tools of the last day by cause. The data
 * comes from `POST api/health-check.report` (report.ts), which sends sentences
 * as a key and its values; the words are in the dictionaries below.
 *
 * Hand-written for DSH's module loader (no build step): `pnpm run build`
 * copies it to lib/client.js.
 */
window.__ModuleLoader__.load({
  id: '@natgurlain/dsh-health-check',
  factory: (require) => {
    const module = { exports: {} }
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    const API_ROUTE = 'api/health-check.report'
    const NS = 'health-check'
    const SECTION_ID = 'health-check'
    const STYLE_ID = '@natgurlain/dsh-health-check/HealthSection'
    const REFRESH_MS = 60_000
    /** While a check is still running. */
    const UPDATING_MS = 1_000
    const inject = ['slots', 'locale']

    // A key ending in `.one` is used when the sentence's first number is 1.
    const dictionaries = {
      en: {
        nav: 'Health',
        title: 'Health',
        subtitle: 'What works in DSH, and what doesn\'t',
        dsh: 'DSH {0}',
        updated: 'checked {0}',
        checking: 'checking…',
        refresh: 'Check again',
        failed: 'Could not check: {0}',
        unavailable: 'This page has no connection to its plugin. Restart DSH after installing or updating it.',
        'all.ok': 'Everything that could be checked works.',
        'all.fail': '{0} things don\'t work.',
        'all.fail.one': '1 thing doesn\'t work.',
        'all.warn': '{0} things need a look.',
        'all.warn.one': '1 thing needs a look.',
        'status.ok': 'Works',
        'status.warn': 'Needs a look',
        'status.fail': 'Doesn\'t work',
        'status.unknown': 'Can\'t tell',
        'status.off': 'Not in use',
        error: 'Error text',
        'section.models': 'Models',
        'section.plugins': 'Plugins',
        'section.hosts': 'SSH hosts',
        'section.browser': 'Browser',
        'section.activity': 'Approval cards and refused tools, last 24 hours',
        'section.failed': 'This check did not work: {0}',
        'models.none': 'No model provider is set up. Add one in Settings → Models.',
        'models.offList': 'Not set up: {0}',
        'models.answers': 'Answers in {0} ms.',
        'models.count': 'Lists {0} models.',
        'models.count.one': 'Lists 1 model.',
        'models.slow': 'That is slow.',
        'models.noList': 'It has no list of models (HTTP {0}), which is fine for some servers.',
        'models.notSetUp': 'No API key is saved, so it is not in use.',
        'models.notSignedIn': 'Nobody is signed in, so it is not in use.',
        'models.signInUnreadable': 'DSH could not read the sign-in.',
        'models.noAddress': 'It has no fixed address that could be asked.',
        'models.keyUnchecked': 'The API key was not checked.',
        'models.keyRefused': 'It refuses the API key (HTTP {0}).',
        'models.keyMissing': 'It wants an API key, and none is saved.',
        'models.keyNone': 'No API key is saved, so DSH cannot use it.',
        'models.keyOpenList': 'The API key was not checked, because anyone can ask for this list.',
        'models.serverError': 'It answers with an error (HTTP {0}).',
        'models.tooMany': 'It says there were too many requests.',
        'models.timeout': 'No answer within {0} seconds.',
        'models.dns': 'The name {0} can\'t be found.',
        'models.tls': 'The secure connection failed: its certificate isn\'t accepted.',
        'models.refused': 'Nothing answers at {0}.',
        'models.unreachable': 'Could not connect to {0}.',
        'models.fix.timeout': 'See whether {0} is overloaded or stuck, then restart it.',
        'models.fix.dns': 'Check the internet connection or VPN, and the address in Settings → Models.',
        'models.fix.tls': 'Check the address in Settings → Models and the date of this computer.',
        'models.fix.startLocal': 'Start the model server on this computer, or correct its address ({0}) in Settings → Models.',
        'models.fix.startRemote': 'Make sure the server at {0} runs and this computer can reach it, or correct its address in Settings → Models.',
        'models.fix.serverError': 'The problem is on the server. Try again in a few minutes; if the server is yours, look at its log.',
        'models.fix.tooMany': 'Wait a little, or check your plan\'s limits with the provider.',
        'models.fix.key': 'Enter a new API key in Settings → Models.',
        'models.fix.keyMissing': 'Enter the API key in Settings → Models.',
        'models.fix.empty': 'Load a model on the server.',
        'models.fix.slow': 'If replies are slow too, see what else the server is doing.',
        'models.fix.settings': 'Correct this provider in Settings → Models.',
        'plugins.none': 'You have not added any plugins.',
        'plugins.own': '{0} of {1} parts that come with DSH are running.',
        'plugins.loaded': 'Loaded.',
        'plugins.loading': 'Still loading.',
        'plugins.off': 'Turned off.',
        'plugins.waiting': 'It has not started yet.',
        'plugins.waitingFor': 'It waits for something no running plugin provides: {0}.',
        'plugins.badSettings': 'Did not start: its settings aren\'t valid.',
        'plugins.crashed': 'Did not start: it failed with an error.',
        'plugins.notLoaded': 'Failed to load.',
        'plugins.notFound': 'Failed to load: its files are missing.',
        'plugins.noText': 'DSH kept no error text.',
        'plugins.incompatible': 'Not loaded: it isn\'t made for this version of DSH.',
        'plugins.incompatibleWith': 'Not loaded: it needs DSH {0}, and this is {1}.',
        'plugins.platform': 'Not loaded: it only works on {0}.',
        'plugins.skipped': 'DSH skipped it.',
        'plugins.fix.waiting': 'Turn on the plugin that provides it, or remove this one.',
        'plugins.fix.settings': 'Correct its settings, then restart DSH.',
        'plugins.fix.crashed': 'Update it on the Plugins page and restart DSH. If that doesn\'t help, send the error text to its author.',
        'plugins.fix.notLoaded': 'Update or reinstall it on the Plugins page, then restart DSH. If that doesn\'t help, send the error text to its author.',
        'plugins.fix.notFound': 'Install it again on the Plugins page, then restart DSH.',
        'plugins.fix.noText': 'Start DSH from a terminal (dsh web): it prints the error there.',
        'plugins.fix.incompatible': 'Update the plugin on the Plugins page, or use a DSH version it supports.',
        'plugins.fix.remove': 'Remove it on the Plugins page.',
        'hosts.connected': 'Connected.',
        'hosts.disconnected': 'Not connected.',
        'hosts.lastConnected': 'Last connected {0}.',
        'hosts.unknown': 'dsh-remote doesn\'t say whether it is connected.',
        'hosts.pluginsQuiet': 'No problem with its plugins reported since it connected.',
        'hosts.pluginsOff': 'Its plugins aren\'t kept in step: that is turned off.',
        'hosts.pluginsProblem': 'Its plugins aren\'t in step with the ones here.',
        'hosts.otherVersion': 'It runs DSH {0}, and this is {1}.',
        'hosts.fix.unknown': 'See under Plugins whether dsh-remote is loaded, and update it.',
        'hosts.fix.disconnected': 'Try "ssh {0}" in a terminal. If that works, run "dsh-remote upgrade {0}".',
        'hosts.fix.plugins': 'Run "dsh-remote upgrade {0}" in a terminal.',
        'hosts.fix.otherVersion': 'Run "dsh-remote upgrade {0}" in a terminal.',
        'browser.name.connection': 'Connection',
        'browser.name.extension': 'Extension version',
        'browser.unknown': 'This version of dsh-browser-agent doesn\'t tell other plugins whether your browser is connected.',
        'browser.connected': 'Your browser is connected.',
        'browser.resting': 'Not connected now. The extension connects when an agent needs it or you open its side panel.',
        'browser.lastAnswered': 'A browser last answered {0}.',
        'browser.neverAnswered': 'There is no record of a browser answering.',
        'browser.match': 'The installed extension is the one that came with the plugin.',
        'browser.mismatch': 'The installed extension is {0}, and the plugin came with {1}.',
        'browser.noCopy': 'No extension was installed from this computer\'s copy, and one from a store doesn\'t tell its version.',
        'browser.noPackaged': 'The plugin came without an extension to compare with.',
        'browser.fix.check': 'Open the extension\'s side panel in your browser: it says Connected when it is.',
        'browser.fix.mismatch': 'Restart DSH and reload dsh-browser-agent on your browser\'s extensions page. If it stays different, run the installer again.',
        'activity.reading': 'Reading the session logs…',
        'activity.none': 'No approval cards and no refused tools.',
        'activity.unreadable': '{0} session logs could not be read.',
        'activity.unreadable.one': '1 session log could not be read.',
        'activity.cards': '{0} cards',
        'activity.cards.one': '1 card',
        'activity.refusals': '{0} refused',
        'activity.refusals.one': '1 refused',
        'activity.latest': 'Latest {0}',
        'activity.latest.one': 'Show it',
        'activity.kind.card': 'card',
        'activity.kind.refusal': 'refused',
        'outcome.allowed': 'allowed',
        'outcome.rejected': 'rejected',
        'outcome.cancelled': 'cancelled',
        'outcome.unavailable': 'nobody could be asked',
        'outcome.open': 'not answered',
        'cause.auto-review': 'DSH\'s Auto review',
        'cause.sandbox': 'DSH\'s sandbox',
        'cause.browser-agent': 'dsh-browser-agent',
        'cause.timeline': 'DSH\'s Timeline',
        'cause.unknown': 'Unknown',
        'cause.fix.auto-review': 'Auto review held back steps it thought risky. Say in the conversation that you want such a step, or choose another permission mode there.',
        'cause.fix.sandbox': 'Commands asked for more access than the conversation has. Choose a wider permission mode there if you want fewer cards.',
        'cause.fix.browser-agent': 'These are browser steps that need your answer, and tools held back because the conversation read a web page. If you trust what it read, type /browser-clear there.',
        'cause.fix.timeline': 'Timeline replaces some tools with its own. The agent carries on with those, so there is nothing to do.',
        'cause.fix.unknown': 'The log doesn\'t say which plugin it was. The text of the card may.',
      },
      zh: {
        nav: '健康检查',
        title: '健康检查',
        subtitle: 'DSH 中哪些正常，哪些不正常',
        dsh: 'DSH {0}',
        updated: '检查于 {0}',
        checking: '正在检查…',
        refresh: '重新检查',
        failed: '无法检查：{0}',
        unavailable: '此页面无法连接到它的插件。安装或更新后请重启 DSH。',
        'all.ok': '能检查的都正常。',
        'all.fail': '{0} 项不工作。',
        'all.warn': '{0} 项需要留意。',
        'status.ok': '正常',
        'status.warn': '需要留意',
        'status.fail': '不工作',
        'status.unknown': '无法判断',
        'status.off': '未使用',
        error: '错误信息',
        'section.models': '模型',
        'section.plugins': '插件',
        'section.hosts': 'SSH 主机',
        'section.browser': '浏览器',
        'section.activity': '最近 24 小时的审批卡片和被拒绝的工具',
        'section.failed': '这项检查没有成功：{0}',
        'models.none': '尚未设置模型服务商。请在“设置 → 模型”中添加。',
        'models.offList': '未设置：{0}',
        'models.answers': '{0} 毫秒内有响应。',
        'models.count': '列出了 {0} 个模型。',
        'models.slow': '响应较慢。',
        'models.noList': '它没有模型列表（HTTP {0}），对某些服务器来说是正常的。',
        'models.notSetUp': '没有保存 API 密钥，因此未使用。',
        'models.notSignedIn': '没有登录，因此未使用。',
        'models.signInUnreadable': 'DSH 无法读取登录信息。',
        'models.noAddress': '它没有可供询问的固定地址。',
        'models.keyUnchecked': '未检查 API 密钥。',
        'models.keyRefused': '它拒绝了 API 密钥（HTTP {0}）。',
        'models.keyMissing': '它需要 API 密钥，但没有保存。',
        'models.keyNone': '没有保存 API 密钥，因此 DSH 无法使用它。',
        'models.keyOpenList': '未检查 API 密钥，因为任何人都可以获取此列表。',
        'models.serverError': '它返回错误（HTTP {0}）。',
        'models.tooMany': '它提示请求过多。',
        'models.timeout': '{0} 秒内没有响应。',
        'models.dns': '找不到名称 {0}。',
        'models.tls': '安全连接失败：证书不被接受。',
        'models.refused': '{0} 没有任何响应。',
        'models.unreachable': '无法连接到 {0}。',
        'models.fix.timeout': '看看 {0} 是否过载或卡住，然后重启它。',
        'models.fix.dns': '检查网络连接或 VPN，以及“设置 → 模型”中的地址。',
        'models.fix.tls': '检查“设置 → 模型”中的地址以及这台电脑的日期。',
        'models.fix.startLocal': '启动这台电脑上的模型服务器，或在“设置 → 模型”中更正它的地址（{0}）。',
        'models.fix.startRemote': '确认 {0} 上的服务器正在运行且这台电脑能访问它，或在“设置 → 模型”中更正地址。',
        'models.fix.serverError': '问题出在服务器上。过几分钟再试；如果是你自己的服务器，请查看它的日志。',
        'models.fix.tooMany': '稍等片刻，或向服务商查询你的套餐限额。',
        'models.fix.key': '在“设置 → 模型”中输入新的 API 密钥。',
        'models.fix.keyMissing': '在“设置 → 模型”中输入 API 密钥。',
        'models.fix.empty': '在服务器上加载一个模型。',
        'models.fix.slow': '如果回复也慢，请看看服务器还在做什么。',
        'models.fix.settings': '在“设置 → 模型”中更正此服务商。',
        'plugins.none': '你还没有添加任何插件。',
        'plugins.own': 'DSH 自带的 {1} 个部分中有 {0} 个正在运行。',
        'plugins.loaded': '已加载。',
        'plugins.loading': '仍在加载。',
        'plugins.off': '已关闭。',
        'plugins.waiting': '它还没有启动。',
        'plugins.waitingFor': '它在等待没有任何插件提供的东西：{0}。',
        'plugins.badSettings': '未启动：它的设置无效。',
        'plugins.crashed': '未启动：它出错了。',
        'plugins.notLoaded': '加载失败。',
        'plugins.notFound': '加载失败：缺少它的文件。',
        'plugins.noText': 'DSH 没有保留错误信息。',
        'plugins.incompatible': '未加载：它不适用于这个版本的 DSH。',
        'plugins.incompatibleWith': '未加载：它需要 DSH {0}，而当前是 {1}。',
        'plugins.platform': '未加载：它只能在 {0} 上使用。',
        'plugins.skipped': 'DSH 跳过了它。',
        'plugins.fix.waiting': '打开提供它的插件，或移除此插件。',
        'plugins.fix.settings': '更正它的设置，然后重启 DSH。',
        'plugins.fix.crashed': '在“插件”页面更新它并重启 DSH。如果没有用，请把错误信息发给它的作者。',
        'plugins.fix.notLoaded': '在“插件”页面更新或重新安装它，然后重启 DSH。如果没有用，请把错误信息发给它的作者。',
        'plugins.fix.notFound': '在“插件”页面重新安装它，然后重启 DSH。',
        'plugins.fix.noText': '从终端启动 DSH（dsh web）：错误会显示在那里。',
        'plugins.fix.incompatible': '在“插件”页面更新此插件，或使用它支持的 DSH 版本。',
        'plugins.fix.remove': '在“插件”页面移除它。',
        'hosts.connected': '已连接。',
        'hosts.disconnected': '未连接。',
        'hosts.lastConnected': '上次连接：{0}。',
        'hosts.unknown': 'dsh-remote 没有说明是否已连接。',
        'hosts.pluginsQuiet': '自连接以来没有报告插件问题。',
        'hosts.pluginsOff': '它的插件不会保持同步：该功能已关闭。',
        'hosts.pluginsProblem': '它的插件与这里的不同步。',
        'hosts.otherVersion': '它运行 DSH {0}，而这里是 {1}。',
        'hosts.fix.unknown': '在“插件”部分看看 dsh-remote 是否已加载，并更新它。',
        'hosts.fix.disconnected': '在终端中试试“ssh {0}”。如果可以，请运行“dsh-remote upgrade {0}”。',
        'hosts.fix.plugins': '在终端中运行“dsh-remote upgrade {0}”。',
        'hosts.fix.otherVersion': '在终端中运行“dsh-remote upgrade {0}”。',
        'browser.name.connection': '连接',
        'browser.name.extension': '扩展版本',
        'browser.unknown': '此版本的 dsh-browser-agent 不会告诉其他插件你的浏览器是否已连接。',
        'browser.connected': '你的浏览器已连接。',
        'browser.resting': '目前未连接。当代理需要它或你打开侧边栏时，扩展会连接。',
        'browser.lastAnswered': '浏览器上次响应：{0}。',
        'browser.neverAnswered': '没有浏览器响应的记录。',
        'browser.match': '已安装的扩展就是插件自带的那个。',
        'browser.mismatch': '已安装的扩展是 {0}，而插件自带的是 {1}。',
        'browser.noCopy': '没有从这台电脑的副本安装扩展，而来自商店的扩展不会告知版本。',
        'browser.noPackaged': '插件没有自带可供比较的扩展。',
        'browser.fix.check': '在浏览器中打开扩展的侧边栏：已连接时会显示。',
        'browser.fix.mismatch': '重启 DSH，并在浏览器的扩展页面重新加载 dsh-browser-agent。如果仍不一致，请重新运行安装程序。',
        'activity.reading': '正在读取会话日志…',
        'activity.none': '没有审批卡片，也没有被拒绝的工具。',
        'activity.unreadable': '{0} 个会话日志无法读取。',
        'activity.cards': '{0} 张卡片',
        'activity.refusals': '{0} 次拒绝',
        'activity.latest': '最近 {0} 条',
        'activity.kind.card': '卡片',
        'activity.kind.refusal': '拒绝',
        'outcome.allowed': '已允许',
        'outcome.rejected': '已拒绝',
        'outcome.cancelled': '已取消',
        'outcome.unavailable': '无人可询问',
        'outcome.open': '未回答',
        'cause.auto-review': 'DSH 的自动审查',
        'cause.sandbox': 'DSH 的沙箱',
        'cause.browser-agent': 'dsh-browser-agent',
        'cause.timeline': 'DSH 的时间线',
        'cause.unknown': '未知',
        'cause.fix.auto-review': '自动审查拦下了它认为有风险的步骤。请在对话中说明你需要这一步，或在那里选择其他权限模式。',
        'cause.fix.sandbox': '有命令请求的权限超过了对话拥有的权限。如果想减少卡片，请在那里选择更宽的权限模式。',
        'cause.fix.browser-agent': '这些是需要你回答的浏览器步骤，以及因对话读取过网页而被拦下的工具。如果你信任它读取的内容，请在那里输入 /browser-clear。',
        'cause.fix.timeline': '时间线用自己的工具替换了一些工具。智能体会继续使用它们，无需处理。',
        'cause.fix.unknown': '日志没有说明是哪个插件。卡片的文字也许会说明。',
      },
    }

    // Chinese has one form; without these, DSH would fall back to the English singular.
    for (const key of Object.keys(dictionaries.en)) if (key.endsWith('.one')) dictionaries.zh[key] = dictionaries.zh[key.slice(0, -4)]

    /** A slot may render without a translator: fall back to English. */
    function translator(t) {
      const look = typeof t === 'function' ? t : (key) => dictionaries.en[key] ?? key
      return (key, ...values) => {
        const template = look(values[0] === 1 && dictionaries.en[`${key}.one`] !== undefined ? `${key}.one` : key)
        return String(template).replace(/\{(\d)\}/g, (whole, index) => values[index] === undefined ? whole : when(values[index]))
      }
    }

    /** Times arrive as ISO text; everything else is shown as it is. */
    function when(value) {
      return typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) ? time(Date.parse(value)) : String(value)
    }

    function time(ms) {
      const date = new Date(ms)
      const clock = { hour: '2-digit', minute: '2-digit' }
      return date.toDateString() === new Date().toDateString()
        ? date.toLocaleTimeString(undefined, clock)
        : date.toLocaleString(undefined, { month: 'short', day: 'numeric', ...clock })
    }

    async function requestReport(refresh) {
      const transport = window.__DSH_TRANSPORT__
      const send = typeof transport?.fetch === 'function' ? transport.fetch : (input, init) => fetch(input, init)
      const response = await send(API_ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refresh }),
        signal: AbortSignal.timeout(30_000),
      })
      if (response.status === 404) return { unavailable: true }
      let body = null
      try { body = await response.json() } catch { /* not JSON: a routing or auth page */ }
      if (body === null || body.ok !== true) throw new Error(body?.message ?? body?.error ?? `HTTP ${response.status}`)
      return { report: body }
    }

    function installStyle() {
      if (typeof document === 'undefined') return () => {}
      if (document.querySelector(`style[data-plugin-css=${JSON.stringify(STYLE_ID)}]`) !== null) return () => {}
      const style = document.createElement('style')
      style.dataset.plugin = '@natgurlain/dsh-health-check'
      style.dataset.pluginCss = STYLE_ID
      style.textContent = [
        '.dshHC{container-type:inline-size;--hc-ok:#0b7f5c;--hc-warn:#9a5b00;--hc-fail:#c62f2f;display:flex;flex-direction:column;gap:16px;padding:8px 0 24px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}',
        'body[data-ds-dark-theme] .dshHC{--hc-ok:#34c99a;--hc-warn:#e9a23b;--hc-fail:#ff7b72}',
        '.dshHC p,.dshHC h2,.dshHC h3,.dshHC ul{margin:0;padding:0}',
        '.dshHCHead{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}',
        '.dshHC .dshHCTitle{font-size:16px;font-weight:600;line-height:24px}',
        '.dshHCSub,.dshHCNote{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}',
        '.dshHCButton{flex:none;height:32px;padding:0 12px;border:none;border-radius:16px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer}',
        '.dshHCButton:hover{background:var(--dsw-alias-interactive-bg-hover)}',
        '.dshHCButton:disabled{cursor:default;opacity:.6}',
        '.dshHCAll{display:flex;align-items:center;gap:10px;font-size:14px;font-weight:600;line-height:22px}',
        '.dshHCCard{padding:12px 16px;border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2));border-radius:var(--dsw-radius-xl,14px);background:var(--dsw-alias-settings-card-fill,transparent);min-width:0}',
        '.dshHC .dshHCCardTitle{font-size:14px;font-weight:600;line-height:22px;margin-bottom:4px}',
        '.dshHCList{list-style:none}',
        '.dshHCItem{display:grid;grid-template-columns:16px minmax(0,1fr) auto;gap:0 10px;padding:8px 0;border-top:1px solid var(--dsw-alias-border-l1,var(--dsw-alias-border-l2))}',
        '.dshHCItem:first-child{border-top:none}',
        '.dshHCMark{display:block;margin-top:2px}',
        '.dshHCMark[data-status=ok]{color:var(--hc-ok)}.dshHCMark[data-status=warn]{color:var(--hc-warn)}.dshHCMark[data-status=fail]{color:var(--hc-fail)}.dshHCMark[data-status=unknown],.dshHCMark[data-status=off]{color:var(--dsw-alias-label-tertiary)}',
        '.dshHCBody{min-width:0}',
        '.dshHCName{font-weight:500;overflow-wrap:anywhere}',
        '.dshHCVersion{margin-left:8px;color:var(--dsw-alias-label-tertiary);font-size:12px;font-weight:400}',
        '.dshHCText{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
        '.dshHCFix{color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
        '.dshHCWord{color:var(--dsw-alias-label-tertiary);font-size:12px;white-space:nowrap}',
        '.dshHCWord[data-status=fail]{color:var(--hc-fail)}.dshHCWord[data-status=warn]{color:var(--hc-warn)}',
        '.dshHC summary{width:fit-content;color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer}',
        '.dshHC summary:hover{color:var(--dsw-alias-label-primary)}',
        '.dshHCError{margin:4px 0 0;padding:8px 10px;border-radius:8px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:16px;white-space:pre-wrap;overflow-wrap:anywhere}',
        '.dshHCEvents{display:flex;flex-direction:column;gap:6px;margin-top:6px!important;list-style:none}',
        '.dshHCEvent{padding-left:10px!important;border-left:2px solid var(--dsw-alias-border-l2);font-size:12px;line-height:18px;overflow-wrap:anywhere}',
        '.dshHCEvent>span{color:var(--dsw-alias-label-tertiary)}',
        '.dshHCFailed{color:var(--hc-fail)}',
        '@container (max-width:420px){.dshHCItem{grid-template-columns:16px minmax(0,1fr)}.dshHCItem>.dshHCWord{grid-column:2}}',
      ].join('\n')
      document.head.appendChild(style)
      return () => { style.remove() }
    }

    /** A different shape for each status, so it can be told without its colour. */
    const MARKS = {
      ok: 'M5 8.2l2.1 2.1L11.2 6',
      warn: 'M8 4.6v4.2M8 11.2v.1',
      fail: 'M5.7 5.7l4.6 4.6M10.3 5.7l-4.6 4.6',
      unknown: 'M6.2 6.3a1.8 1.8 0 1 1 2.6 1.7c-.6.3-.8.6-.8 1.2M8 11.4v.1',
      off: 'M5.2 8h5.6',
    }

    function Mark({ status, size = 16 }) {
      return h('svg', { className: 'dshHCMark', 'data-status': status, width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('circle', { cx: 8, cy: 8, r: 6.8 }), h('path', { d: MARKS[status] ?? MARKS.unknown }))
    }

    function Row({ item, name, tr }) {
      return h('li', { className: 'dshHCItem', 'data-status': item.status, 'data-item': item.id },
        h(Mark, { status: item.status }),
        h('div', { className: 'dshHCBody' },
          h('div', { className: 'dshHCName' }, name ?? item.name, item.version === undefined ? null : h('span', { className: 'dshHCVersion' }, item.version)),
          h('div', { className: 'dshHCText' }, item.detail.map((message) => tr(...message)).join(' ')),
          item.fix === undefined ? null : h('div', { className: 'dshHCFix' }, tr(...item.fix)),
          item.error === undefined ? null : h('details', null, h('summary', null, tr('error')), h('pre', { className: 'dshHCError' }, item.error))),
        h('span', { className: 'dshHCWord', 'data-status': item.status }, tr(`status.${item.status}`)))
    }

    function Card({ id, title, children }) {
      return h('section', { className: 'dshHCCard', 'data-section': id, 'aria-label': title }, h('h3', { className: 'dshHCCardTitle' }, title), children)
    }

    function SectionCard({ section, tr }) {
      // Providers that come with DSH and are not set up are one line, not a row each.
      const folded = section.id === 'models' ? section.items.filter((item) => item.status === 'off') : []
      const items = section.items.filter((item) => !folded.includes(item))
      const nothing = section.pending === true ? tr('checking') : section.failed === undefined && (section.id === 'models' || section.id === 'plugins') ? tr(`${section.id}.none`) : null
      return h(Card, { id: section.id, title: tr(`section.${section.id}`) },
        section.failed === undefined ? null : h('p', { className: 'dshHCFailed' }, tr('section.failed', section.failed)),
        items.length === 0
          ? nothing === null ? null : h('p', { className: 'dshHCText' }, nothing)
          : h('ul', { className: 'dshHCList' }, items.map((item) => h(Row, { key: item.id, item, tr, name: section.id === 'browser' ? tr(`browser.name.${item.id}`) : undefined }))),
        folded.length === 0 ? null : h('p', { className: 'dshHCNote' }, tr('models.offList', folded.map((item) => item.name).join(', '))),
        (section.notes ?? []).map((note) => h('p', { key: note[0], className: 'dshHCNote' }, tr(...note))))
    }

    function Cause({ group, tr }) {
      const counts = [group.cards > 0 ? tr('activity.cards', group.cards) : null, group.refusals > 0 ? tr('activity.refusals', group.refusals) : null].filter(Boolean).join(' · ')
      return h('li', { className: 'dshHCItem', 'data-cause': group.cause },
        h(Mark, { status: group.cause === 'unknown' ? 'unknown' : 'off' }),
        h('div', { className: 'dshHCBody' },
          h('div', { className: 'dshHCName' }, tr(`cause.${group.cause}`)),
          h('div', { className: 'dshHCText' }, tr(`cause.fix.${group.cause}`)),
          h('details', null,
            h('summary', null, tr('activity.latest', group.latest.length)),
            h('ul', { className: 'dshHCEvents' }, group.latest.map((event, index) => h('li', { key: index, className: 'dshHCEvent' },
              h('span', null, [time(event.time), event.tool, tr(`activity.kind.${event.kind}`), event.outcome === undefined ? undefined : tr(`outcome.${event.outcome}`)].filter((part) => part !== undefined).join(' · ')),
              event.text === undefined ? null : h('div', null, event.text)))))),
        h('span', { className: 'dshHCWord' }, counts))
    }

    function ActivityCard({ report, tr }) {
      const { activity, activityFailed } = report
      return h(Card, { id: 'activity', title: tr('section.activity') },
        activityFailed === undefined ? null : h('p', { className: 'dshHCFailed' }, tr('section.failed', activityFailed)),
        activity === undefined
          ? activityFailed === undefined ? h('p', { className: 'dshHCText' }, tr('activity.reading')) : null
          : activity.causes.length === 0
            ? h('p', { className: 'dshHCText' }, tr('activity.none'))
            : h('ul', { className: 'dshHCList' }, activity.causes.map((group) => h(Cause, { key: group.cause, group, tr }))),
        activity === undefined || activity.unreadable === 0 ? null : h('p', { className: 'dshHCNote' }, tr('activity.unreadable', activity.unreadable)))
    }

    function Overall({ report, tr }) {
      const items = report.sections.flatMap((section) => section.items)
      const fail = items.filter((item) => item.status === 'fail').length + report.sections.filter((section) => section.failed !== undefined).length
      const warn = items.filter((item) => item.status === 'warn').length
      if (fail === 0 && warn === 0 && report.sections.some((section) => section.pending === true)) return h('p', { className: 'dshHCText', role: 'status' }, tr('checking'))
      const words = [fail > 0 ? tr('all.fail', fail) : null, warn > 0 ? tr('all.warn', warn) : null].filter(Boolean)
      return h('div', { className: 'dshHCAll', role: 'status' },
        h(Mark, { status: fail > 0 ? 'fail' : warn > 0 ? 'warn' : 'ok', size: 22 }),
        words.length === 0 ? tr('all.ok') : words.join(' '))
    }

    function HealthSection({ t }) {
      const tr = translator(t)
      const [state, setState] = useState({ report: null, error: null, unavailable: false, busy: true })
      const generation = useRef(0)

      const load = useCallback(async (refresh) => {
        const mine = ++generation.current
        setState((s) => ({ ...s, busy: true }))
        try {
          const result = await requestReport(refresh)
          if (mine !== generation.current) return
          setState({ report: result.report ?? null, error: null, unavailable: result.unavailable === true, busy: false })
        } catch (error) {
          if (mine !== generation.current) return
          setState((s) => ({ ...s, error: error instanceof Error ? error.message : String(error), busy: false }))
        }
      }, [])

      useEffect(() => {
        void load(false)
        const timer = setInterval(() => { if (document.visibilityState === 'visible') void load(false) }, REFRESH_MS)
        return () => { generation.current += 1; clearInterval(timer) }
      }, [load])

      const { report, error, unavailable, busy } = state

      useEffect(() => {
        if (busy || report?.updating !== true) return undefined
        const timer = setTimeout(() => { void load(false) }, UPDATING_MS)
        return () => { clearTimeout(timer) }
      }, [busy, report, load])

      const facts = [
        tr('subtitle'),
        report?.dshVersion === undefined ? null : tr('dsh', report.dshVersion),
        report === null ? null : report.updating ? tr('checking') : tr('updated', new Date(report.generatedAt).toISOString()),
      ].filter(Boolean)
      return h('section', { className: 'dshHC', 'aria-label': tr('title'), 'data-updating': report === null || report.updating ? 'true' : 'false' },
        h('div', { className: 'dshHCHead' },
          h('div', null, h('h2', { className: 'dshHCTitle' }, tr('title')), h('p', { className: 'dshHCSub' }, facts.join(' · '))),
          h('button', { type: 'button', className: 'dshHCButton', disabled: busy || report?.updating === true, onClick: () => { void load(true) } }, tr('refresh'))),
        error === null ? null : h('p', { className: 'dshHCFailed', role: 'alert' }, tr('failed', error)),
        unavailable ? h('p', { className: 'dshHCText' }, tr('unavailable')) : null,
        report === null
          ? error === null && !unavailable ? h('p', { className: 'dshHCText', role: 'status' }, tr('checking')) : null
          : h(React.Fragment, null,
            h(Overall, { report, tr }),
            report.sections.map((section) => h(SectionCard, { key: section.id, section, tr })),
            h(ActivityCard, { report, tr })))
    }

    function HealthIcon({ size }) {
      const s = typeof size === 'number' ? size : 16
      return h('svg', { width: s, height: s, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M1.5 8.6h2.8l1.6-4.4 3 8 1.9-5 .7 1.4h3', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function apply(ctx) {
      ctx.effect(() => installStyle(), 'health-check: page styles')
      ctx.effect(() => ctx.locale.register(NS, dictionaries), 'health-check: dictionaries')
      const t = ctx.locale.bind(NS)
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: SECTION_ID,
        order: 65,
        label: () => t('nav'),
        locale: NS,
      }, HealthSection))
      ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon',
        id: SECTION_ID,
      }, HealthIcon))
    }

    module.exports.apply = apply
    module.exports.inject = inject
    module.exports.dictionaries = dictionaries
    return module.exports
  },
})
