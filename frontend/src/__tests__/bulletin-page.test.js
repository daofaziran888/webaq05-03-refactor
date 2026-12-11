import { describe, it, expect, beforeEach, vi } from 'vitest';
import { resetBulletinStore, saveBulletin } from '../../bulletin/store.js';

// 与 desk.html / reader.html 的元素结构保持一致，用于驱动真实页面脚本。
const DESK_HTML = `
  <p id="status" role="status"></p>
  <textarea id="draft"></textarea>
  <textarea id="internal-note"></textarea>
  <button id="save">保存简报</button>
  <button id="confirm-handover" hidden>确认并接续交班草稿</button>
  <section id="handover-panel" hidden>
    <p id="handover-meta"></p>
    <article id="handover-preview"></article>
  </section>
  <article id="published"></article>
`;

const READER_HTML = `
  <p id="version-line"></p>
  <article id="bulletin"></article>
`;

async function mountDesk(search = '') {
  window.history.pushState({}, '', `/desk.html${search}`);
  document.body.innerHTML = DESK_HTML;
  vi.resetModules();
  await import('../../desk.js');
}

async function mountReader() {
  window.history.pushState({}, '', '/reader.html');
  document.body.innerHTML = READER_HTML;
  vi.resetModules();
  await import('../../reader.js');
}

describe('现场简报：页面级端到端交班链路', () => {
  beforeEach(() => {
    resetBulletinStore();
    vi.resetModules();
    document.body.innerHTML = '';
  });

  it('两个标签冲突保存后读者不倒退；接班人回查并确认交班，重复打开幂等', async () => {
    // ── 旧标签打开，基线为初始 v1 开放通知 ──
    await mountDesk();
    const initial = JSON.parse(localStorage.getItem('field-bulletin:public'));
    expect(initial.html).toBe('<p>北岭步道开放</p>');

    document.querySelector('#draft').value = '<p>东口绕行</p>';
    document.querySelector('#internal-note').value = '内部复查时间待定';

    // ── 新标签先确认停开（公开 v2）──
    const closed = saveBulletin(
      '<p>北岭步道<strong>暂停开放</strong></p>',
      initial.version,
      '',
    );
    expect(closed.version).toBe(2);

    // ── 旧标签点保存：判定冲突，读者可见稿保持停开 ──
    document.querySelector('#save').click();
    expect(document.querySelector('#status').textContent).toContain('并发保存');
    expect(JSON.parse(localStorage.getItem('field-bulletin:public')).html).toContain(
      '暂停开放',
    );
    expect(document.querySelector('#handover-panel').hidden).toBe(false);
    expect(document.querySelector('#handover-meta').textContent).toContain('v1');
    expect(document.querySelector('#confirm-handover').hidden).toBe(false);
    // 交班预览只有白名单公开内容，内部附注不进入预览 DOM。
    expect(document.querySelector('#handover-preview').innerHTML).toContain('东口绕行');
    expect(document.querySelector('#handover-preview').innerHTML).not.toContain('内部复查');

    // ── 读者视图：只看到有效停开通知，绕行与内部附注都不出现 ──
    await mountReader();
    const readerArticle = document.querySelector('#bulletin');
    expect(readerArticle.innerHTML).toContain('暂停开放');
    expect(readerArticle.innerHTML).not.toContain('东口绕行');
    expect(readerArticle.innerHTML).not.toContain('内部复查');
    expect(document.querySelector('#version-line').textContent).toContain('v2');

    // ── 接班人从交班链接回查同一笔保存，接到带原有绕行信息的可办草稿 ──
    const handoverId = JSON.parse(localStorage.getItem('field-bulletin:handover'))[0].id;
    await mountDesk(`?handover=${handoverId}`);
    expect(document.querySelector('#draft').value).toBe('<p>东口绕行</p>');
    expect(document.querySelector('#internal-note').value).toBe('内部复查时间待定');
    expect(document.querySelector('#handover-meta').textContent).toContain('待确认');

    // ── 接班人确认接续，绕行成为新公开版本 v3 ──
    document.querySelector('#confirm-handover').click();
    const publicState = JSON.parse(localStorage.getItem('field-bulletin:public'));
    expect(publicState.version).toBe(3);
    expect(publicState.html).toBe('<p>东口绕行</p>');
    expect(publicState).not.toHaveProperty('internalNote');
    expect(document.querySelector('#status').textContent).toContain('v3');

    // ── 再次打开同一笔交班：幂等，仍指向同一次保存，不产生新版本 ──
    await mountDesk(`?handover=${handoverId}`);
    expect(document.querySelector('#confirm-handover').hidden).toBe(true);
    expect(document.querySelector('#handover-meta').textContent).toContain('v3');
    expect(JSON.parse(localStorage.getItem('field-bulletin:history'))).toHaveLength(3);
  });
});
