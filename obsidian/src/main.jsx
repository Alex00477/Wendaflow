import React from 'react';
import { createRoot } from 'react-dom/client';
import { FileView, Plugin, PluginSettingTab, Setting, TFile } from 'obsidian';
import { DEFAULT_DIR, vaultPath } from './document.mjs';
import { Boards } from './boards.mjs';
import { Journal } from './local.mjs';
import { Notes } from './notes.mjs';
import { DesktopService } from './service.mjs';
import { Questions } from './questions.mjs';
import { Canvas } from './canvas.jsx';
import { approve, attempt, importDialog, inputDialog, library, messageOf, recovery, relatedDialog, tell } from './dialogs.jsx';

const VIEW_TYPE = 'wendaflow-canvas';
const defaults = { folder: DEFAULT_DIR, last: '', model: '', efforts: {}, cli: '' };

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
        ['整理笔记', '双击标题或正文，在相邻窗格编辑。点理解程度同步笔记属性。当前笔记可用「查看潜在关联节点」，只有点插入才会写入双链。'],
        ['操控画布', '拖动卡头移动，右下角调尺寸。滚轮缩放，拖空白处平移，Shift 拖动框选。Ctrl 或 ⌘ 加 Z 撤销，F 组合键定位，0 适应画布。'],
        ['保存与恢复', '每个画布目录包含 .wflow 文件、Markdown 和 attachments。笔记独立于 CLI。保存失败时在卡片查看并重试保存，或打开「恢复记录」。'],
        ['权限与删除', '工具默认关闭。启用本次工具后，只读权限仍可能读取本机文件。逐次审批，关闭即拒绝。删除默认保留笔记，明确勾选后才回收可核对的非共享笔记。'],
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
    this.hub = new Boards(this.app, this.notes, this.journal, this.settings);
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
    const { folder, last, model, efforts, cli } = this.settings;
    this.saves = this.saves.catch(() => {}).then(() => this.saveData({ folder, last, model, efforts, cli }));
    return this.saves;
  }
  remember(file) {
    if (this.settings.last === file.path) return;
    this.settings.last = file.path; void this.saveSettings().catch(() => tell('上次画布位置保存失败。'));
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
