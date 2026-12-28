import React from 'react';
import { createRoot } from 'react-dom/client';
import { FileView, Plugin, PluginSettingTab, Setting, TFile } from 'obsidian';
import { DEFAULT_DIR, vaultPath } from './document.mjs';
import { Boards } from './boards.mjs';
import { Journal } from './local.mjs';
import { Notes } from './notes.mjs';
import { DesktopService } from './service.mjs';
import { Questions } from './questions.mjs';
import { endpoint } from './summary.mjs';
import { compose } from './composer.jsx';
import { menuAt } from './card.jsx';
import { registerNoteSvgs } from './render.jsx';
import { Canvas } from './canvas.jsx';
import { approve, attempt, dialog, importDialog, inputDialog, library, messageOf, recovery, relatedDialog, tell } from './dialogs.jsx';

const VIEW_TYPE = 'wendaflow-canvas';
const defaults = { folder: DEFAULT_DIR, last: '', model: '', efforts: {}, cli: '', permission: 'full' };

class CanvasError extends React.Component {
  state = {};
  static getDerivedStateFromError() { return { error: true }; }
  render() {
    if (this.state.error) return <div className="wendaflow-warning">画布显示异常。笔记仍可独立打开。
      <button onClick={() => this.setState({ error: false })}>重新显示</button></div>;
    return this.props.children;
  }
}

class WendaflowView extends FileView {
  constructor(leaf, plugin) {
    super(leaf); this.plugin = plugin; this.navigation = false;
    this.icon = 'git-fork'; this.sequence = 0;
  }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return this.file?.basename || 'Wendaflow'; }
  getIcon() { return 'git-fork'; }
  async onOpen() {
    this.contentEl.addClass('wendaflow-host');
    this.root = createRoot(this.contentEl);
    this.plugin.views.add(this);
  }
  async onLoadFile(file) {
    const version = ++this.sequence;
    this.root?.render(<div className="wendaflow-loader">正在读取画布…</div>);
    try {
      const board = await this.plugin.hub.open(file);
      if (version !== this.sequence || !this.root) return;
      this.board = board;
      this.root.render(<CanvasError key={board.id}><Canvas plugin={this.plugin} board={board} view={this}/></CanvasError>);
      this.plugin.remember(file);
      void this.plugin.service.ensure().catch(() => {});
    } catch (error) {
      if (version !== this.sequence) return;
      this.root?.render(<div className="wendaflow-loader"><p>{messageOf(error)}</p>
        <button onClick={attempt(() => library(this.plugin, this))}>选择其他画布</button>
        <button onClick={attempt(() => this.plugin.import())}>导入副本</button></div>);
    }
  }
  async onUnloadFile() {
    this.sequence++;
    const board = this.board;
    this.board = null; this.root?.render(null);
    if (board && !board.deleted) await board.flush().catch(error => tell(messageOf(error)));
  }
  async onClose() { this.dispose(); }
  dispose() {
    this.sequence++; this.root?.unmount(); this.root = null;
    this.plugin.views.delete(this); this.contentEl.removeClass('wendaflow-host');
  }
}

class Preferences extends PluginSettingTab {
  constructor(plugin) { super(plugin.app, plugin); this.owner = plugin; this.tab = 0; }
  hide() { this.unsubscribe?.(); this.unsubscribe = null; }
  display() {
    this.hide();
    const plugin = this.owner, el = this.containerEl;
    el.empty(); el.addClass('wendaflow-settings');
    const nav = el.createDiv({ cls: 'wendaflow-tabs' });
    ['操作说明', '参数配置'].forEach((label, index) => {
      const tab = nav.createEl('button', { text: label, cls: this.tab === index ? 'is-active' : '' });
      tab.setAttribute('aria-pressed', String(index === this.tab));
      tab.onclick = () => { this.tab = index; this.display(); };
    });
    if (!this.tab) {
      for (const [title, copy] of [
        ['打开画布', '单击侧栏图标，或运行「打开 Wendaflow」。点画布名切换或导入画布。首次打开会自动连接本机 Codex CLI。'],
        ['在问题上继续', '点「＋ 新建」或双击空白处。每张问题卡首次发送一次，在卡片右侧的＋选择继续或分支。创建子卡时冻结父卡已完成的原生轮次。'],
        ['文本和预制', '继续或分支后，点「文本节点」手输或搜索笔记。也可把本库笔记拖进画布。连续文本会自动用于下一张对话卡，预制可在输入框上方管理。'],
        ['引用选文', '在卡内选文，或在对应笔记选文后右键，选引用并继续或引用并分支。发送前可移除引用。'],
        ['文件与图表', '卡头只显示摘要。更多画布操作可重命名画布并更新独占笔记。拖图移动卡片，拖「独立成卡」创建图卡。阅读视图支持 SVG 图表缩放。'],
        ['整理笔记', '双击标题或正文，在相邻窗格编辑。点理解程度同步笔记属性。当前笔记可用「查看潜在关联节点」，只有点插入才会写入双链。'],
        ['操控画布', '拖动卡头移动，右下角调尺寸。滚轮缩放，拖空白处平移，Shift 拖动框选。Ctrl 或 ⌘ 加 Z 撤销，F 组合键定位，0 适应画布。'],
        ['保存与恢复', '每个画布目录包含 .wflow 文件、Markdown 和 attachments。笔记独立于 CLI。保存失败时在卡片查看并重试保存，或打开「恢复记录」。'],
        ['权限与删除', '提问时可选请求批准、帮我批准、完全访问权限，默认完全访问。删除单节点默认同时回收笔记，整图默认保留。共享笔记受保护。'],
      ]) new Setting(el).setName(title).setDesc(copy);
      return;
    }
    const status = new Setting(el).setName('本机服务').setDesc(plugin.service.message)
      .addButton(b => b.setButtonText('重新连接').onClick(attempt(() => plugin.service.reconnect())));
    this.unsubscribe = plugin.service.subscribe(() => status.setDesc(plugin.service.message));
    let folder = plugin.settings.folder, cli = plugin.settings.cli;
    new Setting(el).setName('新画布目录').setDesc('仅影响以后新建和导入的画布。填写库内相对目录。')
      .addText(t => t.setValue(folder).onChange(v => { folder = v; }))
      .addButton(b => b.setButtonText('保存').onClick(attempt(async () => {
        plugin.settings.folder = vaultPath(folder.trim()); await plugin.saveSettings(); tell('新画布目录已保存。');
      })));
    new Setting(el).setName('Codex CLI 可执行文件').setDesc('留空自动查找。仅使用可信的本机程序，修改后重新连接。')
      .addText(t => t.setValue(cli).setPlaceholder('自动查找').onChange(v => { cli = v; }))
      .addButton(b => b.setButtonText('保存').onClick(attempt(async () => {
        plugin.settings.cli = cli.trim(); await plugin.saveSettings(); tell('CLI 路径已保存，重连后生效。');
      })));
    new Setting(el).setName('模型与推理强度').setDesc('在首次提问窗口选择，保存完整模型标识。每次重新选择工作区，不自动读取笔记。')
      .addDropdown(d => {
        d.addOption('', '使用 CLI 默认模型');
        for (const m of plugin.service.models) d.addOption(m.value, m.value);
        if (plugin.settings.model && !plugin.service.models.some(m => m.value === plugin.settings.model)) d.addOption(plugin.settings.model, plugin.settings.model + ' · 未连接');
        d.setValue(plugin.settings.model).onChange(async value => { plugin.settings.model = value; await plugin.saveSettings(); });
      });
    const original = plugin.settings.summary || {};
    const config = { enabled: false, protocol: 'chat', address: '', model: '', ...original };
    let key = '';
    new Setting(el).setName('第三方标题摘要').setDesc('默认本机截断。开启并保存后，仅发送首问开头最多 512 个字符，包括插入输入框的预制内容。引用、文本链、笔记和附件不参与。失败时自动截断。')
      .addToggle(t => t.setValue(config.enabled).onChange(v => { config.enabled = v; }));
    new Setting(el).setName('摘要协议').addDropdown(d => d.addOptions({ chat: 'OpenAI Chat Completions', responses: 'OpenAI Responses', anthropic: 'Anthropic Messages' })
      .setValue(config.protocol).onChange(v => { config.protocol = v; }));
    new Setting(el).setName('服务地址').setDesc('HTTPS 基础地址或完整端点，本机回环地址可用 HTTP。更换端点请重新填写密钥。')
      .addText(t => t.setValue(config.address).setPlaceholder('https://…/v1').onChange(v => { config.address = v.trim(); }));
    new Setting(el).setName('摘要模型').addText(t => t.setValue(config.model).onChange(v => { config.model = v.trim(); }));
    new Setting(el).setName('摘要密钥').setDesc('存入 Obsidian 密钥库。地址不变时留空沿用，使用无密钥服务可留空。')
      .addText(t => { t.inputEl.type = 'password'; t.inputEl.autocomplete = 'new-password'; t.onChange(v => { key = v.trim(); }); })
      .addButton(b => b.setButtonText('保存摘要设置').onClick(attempt(async () => {
        if (config.enabled && (!config.address || !config.model)) throw Error('请填写摘要地址及模型。');
        const target = config.address ? endpoint(config).href : '';
        if (key && !target) throw Error('请先填写地址。');
        const storage = plugin.app.secretStorage;
        if (key && !storage) throw Error('当前 Obsidian 不支持密钥库，请升级后再配置密钥。');
        let secret = original.target === target ? original.secret : undefined;
        if (key) {
          secret = 'wendaflow-' + crypto.randomUUID();
          storage.setSecret(secret, key);
          if (storage.getSecret(secret) !== key) throw Error('密钥保存失败。');
        }
        const { protocol, address, model, enabled } = config;
        plugin.settings.summary = { enabled, protocol, address, model, target, secret };
        try { await plugin.saveSettings(); }
        catch { plugin.settings.summary = original; throw Error('摘要设置未保存，请重试。'); }
        this.display(); tell('摘要设置已保存。');
      })));
    new Setting(el).setName('本机恢复文件').setDesc('位于用户主目录 .wendaflow-obsidian 下，按笔记库隔离。包含未保存回答、原生轮次和删除清单，请勿同步给他人。')
      .addButton(b => b.setButtonText('恢复记录').onClick(attempt(() => recovery(plugin))));
  }
}

export default class Wendaflow extends Plugin {
  views = new Set();
  dialogs = new Set();
  attachments = new Set();
  saves = Promise.resolve();
  async onload() {
    const saved = await this.loadData() || {};
    this.settings = { ...defaults, ...saved, efforts: { ...saved.efforts } };
    const { vault, metadataCache, workspace } = this.app;
    this.journal = await Journal.open(vault.adapter.getBasePath());
    this.notes = new Notes(this.app);
    registerNoteSvgs(this);
    this.hub = new Boards(this.app, this.notes, this.journal, this.settings);
    this.hub.warn = tell;
    this.service = new DesktopService(this.settings);
    this.questions = new Questions(this.hub, this.service, (info, signal, n) => approve(this, info, signal, n));
    this.registerView(VIEW_TYPE, leaf => new WendaflowView(leaf, this));
    this.registerExtensions(['wflow'], VIEW_TYPE);
    this.addRibbonIcon('git-fork', '打开 Wendaflow', attempt(() => this.openLast()));
    this.addCommand({ id: 'open', name: '打开 Wendaflow', callback: attempt(() => this.openLast()) });
    this.addCommand({ id: 'library', name: '选择画布', callback: attempt(() => library(this)) });
    this.addCommand({ id: 'create', name: '新建画布', callback: attempt(() => this.newBoard()) });
    this.addCommand({ id: 'import', name: '导入画布副本', callback: attempt(() => this.import()) });
    this.addCommand({ id: 'recovery', name: '查看恢复记录', callback: attempt(() => this.recovery()) });
    this.addCommand({ id: 'related', name: '查看潜在关联节点', checkCallback: checking => {
      const file = workspace.getActiveFile();
      if (file?.extension !== 'md') return false;
      if (!checking) attempt(() => relatedDialog(this, file))();
      return true;
    } });
    for (const [kind, name] of [['continue', '引用并继续'], ['branch', '引用并分支']]) {
      this.addCommand({ id: 'quote-' + kind, name, editorCheckCallback: (checking, editor, info) => {
        const quote = editor.getSelection().trim();
        if (!quote || !this.notes.entries.has(info.file?.path)) return false;
        if (!checking) attempt(() => this.quote(info.file, quote, kind))();
        return true;
      } });
      this.registerEvent(workspace.on('editor-menu', (menu, editor, info) => {
        const quote = editor.getSelection().trim();
        if (quote && this.notes.entries.has(info.file?.path)) menu.addItem(item => item.setTitle(name).setIcon('quote')
          .onClick(attempt(() => this.quote(info.file, quote, kind))));
      }));
    }
    const enableReadingQuotes = doc => this.registerDomEvent(doc, 'contextmenu', e => {
      const preview = e.target.closest?.('.markdown-preview-view');
      if (!preview) return;
      const selected = doc.getSelection();
      if (!selected?.toString().trim() || !preview.contains(selected.anchorNode) || !preview.contains(selected.focusNode)) return;
      const view = workspace.getLeavesOfType('markdown').find(l => l.view.contentEl?.contains(preview))?.view;
      const file = view?.file, quote = selected.toString().trim();
      if (view?.getMode?.() !== 'preview' || !this.notes.entries.has(file?.path)) return;
      menuAt(e, [['引用并继续', 'arrow-right', () => this.quote(file, quote, 'continue')],
        ['引用并分支', 'git-branch', () => this.quote(file, quote, 'branch')],
        ['复制选文', 'copy', () => navigator.clipboard.writeText(quote)]]);
    }, true);
    enableReadingQuotes(document);
    this.registerEvent(workspace.on('window-open', (_, win) => enableReadingQuotes(win.document)));
    this.preferences = new Preferences(this); this.addSettingTab(this.preferences);
    this.indexed = this.notes.index();
    const refreshAssets = () => {
      clearTimeout(this.assetTimer);
      this.assetTimer = setTimeout(() => { for (const refresh of this.attachments) refresh(); }, 150);
    };
    const change = file => {
      if (!(file instanceof TFile) || this.stopped) return;
      if (file.extension === 'md') {
        if (this.notes.entries.has(file.path) || metadataCache.getFileCache(file)?.frontmatter?.['wf-id']) void this.notes.refresh(file);
      } else if (file.extension === 'wflow') {
        this.hub.changed();
        const board = this.hub.loaded.get(file);
        if (board) void board.checkExternal().catch(error => { board.issue = messageOf(error); board.changed(); });
      } else refreshAssets();
    };
    this.registerEvent(vault.on('create', change));
    this.registerEvent(vault.on('modify', change));
    this.registerEvent(vault.on('rename', (file, old) => {
      this.notes.forget(old);
      if (file.extension === 'md') void this.notes.refresh(file, true);
      else change(file);
      if (old === this.settings.last && file.extension === 'wflow') this.remember(file);
    }));
    this.registerEvent(vault.on('delete', file => {
      this.notes.forget(file.path);
      if (file.extension === 'wflow') this.hub.removed(file);
      else if (file.extension !== 'md') refreshAssets();
    }));
    this.registerEvent(metadataCache.on('changed', (file, raw, cache) => {
      if (cache.frontmatter?.['wf-id'] || this.notes.entries.has(file.path)) {
        this.notes.observeDisk(file, raw);
        void this.notes.refresh(file);
      }
    }));
    this.registerEvent(metadataCache.on('resolved', () => { if (!this.stopped && !this.resolved) { this.resolved = true; this.indexed = this.notes.index(); } }));
    this.registerEvent(workspace.on('editor-change', (editor, info) => {
      if (info.file?.extension === 'md' && this.notes.entries.has(info.file.path)) this.notes.put(info.file, editor.getValue(), false);
    }));
    this.registerEvent(workspace.on('active-leaf-change', leaf => {
      if (leaf?.view instanceof WendaflowView && leaf.view.file) this.remember(leaf.view.file);
    }));
    if (this.journal.locked) tell('本机恢复文件不可读，已停用会话写入。笔记仍可阅读和编辑。');
  }
  saveSettings() {
    const snapshot = structuredClone(this.settings);
    this.saves = this.saves.catch(() => {}).then(() => this.saveData(snapshot));
    return this.saves;
  }
  remember(file) {
    if (this.settings.last === file.path) return;
    this.settings.last = file.path; void this.saveSettings().catch(() => tell('上次画布位置保存失败。'));
  }
  async quote(file, quote, kind) {
    const entry = this.notes.entries.get(file.path), options = [];
    if (!entry || !quote.trim()) return;
    for (const item of await this.hub.list()) for (const n of item.doc?.nodes || []) {
      if (n.noteId === entry.id && ['conversation', 'thought'].includes(n.type)) options.push({ file: item.file, id: n.id });
    }
    if (!options.length) throw Error('未找到对应的对话或文本节点。');
    const choice = options.length === 1 ? options[0] : await dialog(this, '选择引用所在画布', close =>
      options.map(o => <button className="wendaflow-line" key={o.file.path + o.id} onClick={() => close(o)}>{o.file.path}</button>));
    if (!choice) return;
    const board = await this.hub.open(choice.file), parent = board.node(choice.id);
    if (!parent || (await this.notes.require(parent)).file !== file) throw Error('笔记关联已改变。');
    const view = await this.openBoard(choice.file, parent.id);
    await compose(this, board, { parent, quote, kind }, id => view.locate?.(id));
  }
  async newBoard() {
    const name = await inputDialog(this, '新建画布', '画布名称', '', '新建');
    if (name) { const board = await this.hub.create(name); return this.openBoard(board.file); }
  }
  async saveCopy(board) {
    const title = await inputDialog(this, '另存画布副本', '副本共享现有笔记，不复制正文。', board.doc.name + ' 副本');
    if (title) { const copy = await this.hub.create(title, board); await this.openBoard(copy.file); }
  }
  async openLast() {
    const last = this.settings.last && this.app.vault.getFileByPath(this.settings.last);
    if (last?.extension === 'wflow') return this.openBoard(last);
    return library(this);
  }
  async openBoard(file, location, reuse) {
    const ws = this.app.workspace;
    const existing = [...this.views].find(v => v.file === file);
    const leaf = reuse?.leaf || existing?.leaf || ws.getLeaf('tab');
    if (leaf.view.file !== file || leaf.view.getViewType() !== VIEW_TYPE) await leaf.openFile(file, { active: true });
    await ws.revealLeaf(leaf);
    ws.setActiveLeaf(leaf, { focus: true });
    if (location) {
      if (leaf.view.locate) leaf.view.locate(location);
      else leaf.view.pendingLocation = location;
    }
    return leaf.view;
  }
  closeBoard(board) { for (const v of this.views) if (v.board === board) v.leaf.detach(); }
  import() { return importDialog(this); }
  recovery() { return recovery(this); }
  onunload() {
    this.stopped = true;
    clearTimeout(this.assetTimer); this.preferences?.hide();
    for (const modal of [...this.dialogs]) modal.close();
    for (const view of [...this.views]) view.dispose();
    this.questions?.close(); this.service?.close(); this.hub?.close();
    this.attachments.clear();
  }
};
