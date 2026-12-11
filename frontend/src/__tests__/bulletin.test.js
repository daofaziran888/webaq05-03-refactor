import { describe, it, expect, beforeEach } from 'vitest';
import { renderBulletin, sanitizeBulletinHtml } from '../../bulletin/bulletin.js';
import {
  saveBulletin,
  readPublicState,
  readHistory,
  readDraft,
  readHandovers,
  getHandover,
  confirmHandover,
  resetBulletinStore,
} from '../../bulletin/store.js';

const OPEN = '<p>北岭步道开放</p>';
const CLOSED = '<p>北岭步道<strong>暂停开放</strong></p>';
const DETOUR = '<p>东口绕行</p>';
const INTERNAL_NOTE = '内部复查时间待定，仅限值班编辑';

function readerHtml() {
  return readPublicState().html;
}

describe('现场简报：公开稿与编辑草稿分通道保存恢复', () => {
  beforeEach(() => {
    resetBulletinStore();
  });

  it('首次打开播种初始公开通知，刷新后段落、加粗、强调和换行行为不变', () => {
    const state = readPublicState();
    expect(state.version).toBe(1);
    expect(state.html).toBe(OPEN);

    const rich = '<p>第一段<strong>加粗</strong>和<em>强调</em></p><p>第二行<br>换行</p>';
    const result = saveBulletin(rich, state.version, '');
    expect(result.outcome).toBe('published');

    const restored = readPublicState();
    expect(restored.html).toContain('<p>');
    expect(restored.html).toContain('<strong>加粗</strong>');
    expect(restored.html).toContain('<em>强调</em>');
    expect(restored.html).toContain('<br>');
  });

  it('非白名单标签与属性被剥除，脚本标记无法作为可执行内容进入公开稿', () => {
    const malicious = '<p>正常通知<script>alert(1)</script><img src="x" alt="图"></p>';
    const safe = sanitizeBulletinHtml(malicious);
    // 既有清洗语义：剥除标签与属性、保留纯文本，因此不残留任何可执行标记。
    expect(safe).not.toContain('<script');
    expect(safe).not.toContain('</script>');
    expect(safe).not.toContain('<img');
    expect(safe).not.toContain('src=');
    expect(safe).toContain('正常通知');
  });

  it('正常保存生成新公开版本，历史逐版保留并记录来源操作', () => {
    const first = readPublicState().version;
    const result = saveBulletin(CLOSED, first, '');
    expect(result).toMatchObject({ outcome: 'published', version: 2 });

    const current = readPublicState();
    expect(current.version).toBe(2);
    expect(current.html).toBe(CLOSED);

    const history = readHistory();
    expect(history.map((item) => item.version)).toEqual([1, 2]);
    expect(history[1].baseVersion).toBe(1);
  });

  it('内部附注保存在独立字段，读者通道任何版本都读不到附注文字', () => {
    const base = readPublicState().version;
    saveBulletin(CLOSED, base, INTERNAL_NOTE);

    // 编辑台通道：附注原样可查。
    const draft = readDraft();
    expect(draft.internalNote).toBe(INTERNAL_NOTE);

    // 读者通道：公开 HTML 只有白名单清洗后的停开通知，附注文字不出现，
    // 且公开版本数据结构里根本没有附注字段。
    const publicState = readPublicState();
    expect(publicState.html).toBe(CLOSED);
    expect(publicState.html).not.toContain('内部复查');
    expect(publicState).not.toHaveProperty('internalNote');
  });

  it('编辑重开能查回草稿（含内部附注），读者刷新只看到实际有效的公开通知', () => {
    const base = readPublicState().version;
    saveBulletin(DETOUR, base, INTERNAL_NOTE);

    const draft = readDraft();
    expect(draft.html).toBe(DETOUR);
    expect(draft.internalNote).toBe(INTERNAL_NOTE);

    // 读者侧只认公开版本，且公开内容不含附注字段。
    const state = readPublicState();
    expect(state.html).toBe(DETOUR);
    expect('internalNote' in state).toBe(false);
  });
});

describe('现场简报：两个标签并发保存的冲突交班', () => {
  beforeEach(() => {
    resetBulletinStore();
  });

  it('旧标签基于过期版本保存时不覆盖新发布，刷新后仍显示停开通知', () => {
    // 两个标签同时打开，基线都是初始开放版本 v1。
    const oldTabBase = readPublicState().version;
    const newTabBase = oldTabBase;

    // 新标签先确认“北岭步道暂停开放”。
    const firstSave = saveBulletin(CLOSED, newTabBase, '');
    expect(firstSave).toMatchObject({ outcome: 'published', version: 2 });

    // 旧标签随后保存开放内容与内部复查附注。
    const staleSave = saveBulletin(OPEN, oldTabBase, INTERNAL_NOTE);
    expect(staleSave.outcome).toBe('conflict');
    expect(staleSave.publicVersion).toBe(2);
    expect(staleSave.baseVersion).toBe(1);
    expect(staleSave.handoverId).toBeGreaterThan(0);

    // 读者刷新/重开：停开通知保持有效，绝不倒退成开放通知。
    expect(readerHtml()).toBe(CLOSED);
    expect(readPublicState().version).toBe(2);

    const handover = getHandover(staleSave.handoverId);
    expect(handover.status).toBe('pending');
    expect(handover.baseVersion).toBe(1);
    expect(handover.currentVersion).toBe(2);
    // 交班记录可查它是在什么公开版本下提交的。
    expect(handover.internalNote).toBe(INTERNAL_NOTE);
    expect(handover.safeHtml).toBe(OPEN);
  });

  it('接班人从交班保存回查，可核实停开与绕行分别来自哪次操作', () => {
    const baseV1 = readPublicState().version;

    // 新标签确认停开（公开 v2）。
    saveBulletin(CLOSED, baseV1, '');

    // 旧标签已填入安全绕行信息并保留内部复查说明，随后保存并关闭。
    const conflict = saveBulletin(DETOUR, baseV1, INTERNAL_NOTE);
    expect(conflict.outcome).toBe('conflict');

    // 接班人从这次保存回查：绕行草稿原样可接，并能查到它基于的公开版本。
    const record = getHandover(conflict.handoverId);
    expect(record.html).toBe(DETOUR);
    expect(record.safeHtml).toBe(DETOUR);
    expect(record.baseVersion).toBe(1);

    const history = readHistory();
    const stopRelease = history.find((item) => item.html === CLOSED);
    expect(stopRelease.version).toBe(2);
    // 停开来自己发布的保存操作，绕行来自交班记录，两者来源不同、各自可核。
    expect(record.id).not.toBe(stopRelease.version);
    expect(readHandovers()).toHaveLength(1);
  });

  it('接班人确认后绕行接续当前发布，新版本记录交班来源，读者不再看到倒退内容', () => {
    const baseV1 = readPublicState().version;
    saveBulletin(CLOSED, baseV1, '');
    const conflict = saveBulletin(DETOUR, baseV1, INTERNAL_NOTE);

    // 确认前读者仍看停开通知。
    expect(readerHtml()).toBe(CLOSED);

    const result = confirmHandover(conflict.handoverId);
    expect(result.outcome).toBe('confirmed');
    expect(result.version).toBe(3);

    // 确认后公开稿接续为绕行内容，且发布记录带交班来源。
    const current = readPublicState();
    expect(current.html).toBe(DETOUR);
    expect(current.source).toBe(`handover-${conflict.handoverId}`);
    expect(current.handoverId).toBe(conflict.handoverId);

    const record = getHandover(conflict.handoverId);
    expect(record.status).toBe('confirmed');
    expect(record.confirmedVersion).toBe(3);

    // 历史可核实：v2 停开来第一次保存，v3 绕行来自交班确认。
    const history = readHistory();
    expect(history.map((item) => item.version)).toEqual([1, 2, 3]);
    expect(history[2].source).toContain('handover');
  });

  it('交班确认再次打开幂等：同一笔交班记录不会产生第二个公开版本', () => {
    const baseV1 = readPublicState().version;
    saveBulletin(CLOSED, baseV1, '');
    const conflict = saveBulletin(DETOUR, baseV1, INTERNAL_NOTE);

    confirmHandover(conflict.handoverId);
    const second = confirmHandover(conflict.handoverId);
    expect(second.outcome).toBe('already-confirmed');
    expect(second.version).toBe(3);
    expect(readHistory()).toHaveLength(3);
    expect(readHandovers()).toHaveLength(1);
  });

  it('接班人不确认时，读者继续看有效停开通知，草稿仍可稍后接着处理', () => {
    const baseV1 = readPublicState().version;
    saveBulletin(CLOSED, baseV1, '');
    const conflict = saveBulletin(DETOUR, baseV1, INTERNAL_NOTE);

    // 不调用确认，模拟接班人先挂起：公开稿不动，交班仍是同一笔待办。
    expect(readerHtml()).toBe(CLOSED);
    const pending = getHandover(conflict.handoverId);
    expect(pending.status).toBe('pending');

    // 再次打开同一笔交班，绕行信息与内部附注都还在。
    const reopened = getHandover(conflict.handoverId);
    expect(reopened.html).toBe(DETOUR);
    expect(reopened.internalNote).toBe(INTERNAL_NOTE);
  });
});

describe('现场简报：旧数据迁移与渲染兜底', () => {
  beforeEach(() => {
    resetBulletinStore();
  });

  it('旧版单键 field-bulletin 数据迁移为初始公开版本，并移除旧键', () => {
    localStorage.setItem('field-bulletin', '<p>旧版简报内容</p>');
    const state = readPublicState();
    expect(state.version).toBe(1);
    expect(state.html).toBe('<p>旧版简报内容</p>');
    expect(state.source).toBe('legacy-migration');
    expect(localStorage.getItem('field-bulletin')).toBeNull();
    expect(readHistory()).toHaveLength(1);
  });

  it('renderBulletin 只输出白名单节点，非白名单标记被剥除', () => {
    const article = document.createElement('article');
    renderBulletin(article, '<p>公开通知<span class="note">附加文字</span></p>');
    expect(article.querySelector('span')).toBeNull();
    expect(article.querySelectorAll('p')).toHaveLength(1);
    // 内部附注的隔离由独立字段保证（见分通道测试），渲染层只负责剥除非白名单标记。
  });
});
