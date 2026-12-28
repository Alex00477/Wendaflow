import { uid, frozenPoint } from './document.mjs';
import { appendAnswer, marker, noteInfo } from './markdown.mjs';
import { cardKey, Observable } from './local.mjs';
import { diagnostic } from './service.mjs';

const quoted = (quote, text) => quote ? '> ' + quote.replace(/\r?\n/g, '\n> ') + '\n\n' + text : text;
const maySend = new Set(['empty', 'failed', 'cancelled', 'retry']);
export const sendable = card => !!card && maySend.has(card.phase) && !card.head && !card.pending;
export const pendingText = value => '## 问题\n' + value.question + '\n\n## 回答\n' + value.answer;

// Pending results and the request marker form a write-ahead record. A retry
// after the file commit but before the journal commit observes the marker and
// advances only the local state. No save operation can start a CLI turn.
export class Questions extends Observable {
  active = new Map();
  results = new Map();
  saving = new Set();
  issues = new Map();
  constructor(hub, service, approve) {
    super(); this.hub = hub; this.journal = hub.journal; this.service = service; this.approve = approve;
  }
  info(board, node) {
    const key = cardKey(board.id, node.id), card = board.card(node.id);
    const running = this.active.get(key), pending = this.results.get(key) || card?.pending;
    const phase = pending ? 'pending' : running ? 'sending' : card?.phase === 'sending' ? 'interrupted' : card?.phase || 'missing';
    return { card, phase, pending, running, saving: this.saving.has(key), message: this.issues.get(key) || card?.message,
      canSend: node.type === 'conversation' && !pending && !running && sendable(card) && card.noteId === node.noteId };
  }
  async draft(board, node, text, quote) {
    const key = cardKey(board.id, node.id);
    if (this.active.has(key) || !sendable(board.card(node.id))) return;
    await this.journal.set(board.id, node.id, card => sendable(card) ? { draft: text, quote: quote ?? card.quote } : {});
  }
  async send(board, node, { text, model, effort, workspace = '', permission, quote = board.card(node.id)?.quote || '', attachments = [] }) {
    board.assertLive();
    const key = cardKey(board.id, node.id), { card, canSend } = this.info(board, node);
    if (node.type !== 'conversation' || !canSend || !text?.trim() || !model) throw Error('请检查问题、模型与卡片的首次发送状态。');
    const controller = new AbortController(), run = { controller, text: '', tools: [], pieces: new Map() };
    this.active.set(key, run); this.issues.delete(key); this.changed();
    const id = uid(), base = frozenPoint({ base: card.base });
    let point, generated, started = false;
    const savePoint = async head => {
      point = head;
      await this.journal.set(board.id, node.id, { inflight: { id, ...head } });
    };
    try {
      await this.hub.notes.require(node);
      await board.titleQuestion(node, text).catch(() => this.hub.warn?.('笔记名未同步，请核对关联后使用「重命名画布」重试。'));
      await board.flush();
      if (board.node(node.id)?.noteId !== node.noteId) throw Error('卡片不再关联这篇笔记。');
      await this.journal.set(board.id, node.id, { phase: 'sending', draft: text, quote, message: '', inflight: { id } });
      started = true;
      controller.signal.throwIfAborted();
      const question = quoted(quote, text);
      const input = [card.prefix, question].filter(Boolean).join('\n\n');
      const result = await this.service.run({ id, text: input, model, effort, workspace, permission, attachments, base }, {
        signal: controller.signal,
        verified: session => savePoint({ threadId: session.thread.id }),
        started: savePoint,
        emit: event => {
          if (controller.signal.aborted) return;
          if (event.type === 'delta') {
            run.pieces.set(event.id, (run.pieces.get(event.id) || '') + event.text);
            run.text = [...run.pieces.values()].join('\n\n');
          } else if (event.type === 'tool') run.tools.push(event.name);
          else if (event.type === 'review') run.review = event.status;
          this.changed();
        },
        approve: detail => this.approve(detail, controller.signal, node),
      });
      generated = { id, noteId: node.noteId, question, answer: result.text, head: frozenPoint(result) };
    } catch (error) {
      const interrupted = point?.threadId && (this.closed || (!controller.signal.aborted && /disconnect|timeout|中断|恢复文件/i.test(String(error))));
      const phase = interrupted ? 'interrupted' : controller.signal.aborted ? 'cancelled' : 'failed';
      const message = phase === 'cancelled' ? '已取消，草稿已保留。' : started ? diagnostic(error) : '发送前检查失败，请核对笔记和本机存储。';
      this.issues.set(key, message);
      if (started) await this.journal.set(board.id, node.id, { phase, message, draft: text });
      throw Error(message);
    } finally {
      controller.abort(); // Close any unresolved one-time approval with the turn.
      if (generated) this.results.set(key, generated);
      this.active.delete(key); this.changed();
    }
    await this.persist(board, node);
  }
  cancel(board, node) { this.active.get(cardKey(board.id, node.id))?.controller.abort(); }
  async persist(board, node) {
    const key = cardKey(board.id, node.id);
    const pending = this.results.get(key) || board.card(node.id)?.pending;
    if (!pending || this.saving.has(key)) return;
    this.saving.add(key); this.changed();
    try {
      await this.journal.set(board.id, node.id, { pending, phase: 'pending', head: pending.head, inflight: null });
      if (this.hub.closed || board.deleted || board.node(node.id)?.noteId !== pending.noteId || node.noteId !== pending.noteId) {
        throw Error('画布或卡片已关闭或删除。');
      }
      const saved = await this.hub.notes.mutate(node, raw => {
        if (board.deleted || board.node(node.id)?.noteId !== pending.noteId) throw Error('目标已改变。');
        return appendAnswer(raw, pending);
      });
      if (!saved.includes(marker(pending.id)) || noteInfo(saved).id !== pending.noteId) throw Error('保存尚未确认。');
      await this.journal.set(board.id, node.id, { pending: null, phase: 'saved', draft: '', quote: '', prefix: '', requestId: pending.id,
        head: pending.head, message: '', inflight: null });
      this.results.delete(key); this.issues.delete(key);
    } catch {
      const message = '回答已生成，笔记未保存。请核对文件和编辑窗格，重试只会保存回答。';
      this.issues.set(key, message);
      throw Error(message);
    } finally { this.saving.delete(key); this.changed(); }
  }
  async recover(board, node) {
    const { card, phase } = this.info(board, node);
    if (phase !== 'interrupted' || !card?.inflight?.turnId) throw Error('没有完整的轮次记录，请在 CLI 核对结果后决定是否重试。');
    const turn = await this.service.readTurn(card.inflight).catch(() => null);
    const answer = turn?.items?.filter(i => i.type === 'agentMessage').map(i => i.text).join('\n\n');
    if (!answer) throw Error('尚未发现可恢复的完整回答，请在 CLI 核对后重试。');
    this.results.set(cardKey(board.id, node.id), { id: card.inflight.id, noteId: card.noteId, question: quoted(card.quote, card.draft),
      answer, head: frozenPoint({ head: card.inflight }) });
    await this.persist(board, node);
  }
  async allowRetry(board, node) {
    const { card, phase } = this.info(board, node);
    if (phase !== 'interrupted') throw Error('无需重试。');
    const turn = card.inflight?.turnId && await this.service.inspectTurn(card.inflight).catch(() => null);
    if (turn?.status === 'completed') throw Error('该轮次已有完整结果，请点击「恢复回答」，无需重新发送。');
    if (turn?.status === 'inProgress') throw Error('上次请求仍在运行，请稍后恢复回答。');
    await this.journal.set(board.id, node.id, current => {
      if (!['interrupted', 'sending'].includes(current.phase) || current.inflight?.id !== card.inflight?.id || current.head) throw Error('轮次状态已变化。');
      return { phase: 'retry', message: '', inflight: null };
    });
    this.issues.delete(cardKey(board.id, node.id)); this.changed();
  }
  async relocate(board, node, point) {
    const { card, phase } = this.info(board, node);
    if (phase !== 'failed' || !card?.base || card?.head) throw Error('只允许为无法恢复的未完成子卡重新定位。');
    const base = frozenPoint({ base: point });
    if (!base) throw Error('必须提供完整的原生轮次。');
    await this.service.readTurn(base).catch(() => { throw Error('该原生轮次不存在或尚未完成。'); });
    await this.journal.set(board.id, node.id, { base, message: '', phase: 'retry' });
    this.issues.delete(cardKey(board.id, node.id)); this.changed();
  }
  close() { this.closed = true; for (const run of this.active.values()) run.controller.abort(); }
}
