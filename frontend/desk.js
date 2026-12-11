import { renderBulletin } from './bulletin/bulletin.js';
import {
  readPublicState,
  readDraft,
  writeDraft,
  saveBulletin,
  getHandover,
  confirmHandover,
  readHistory,
} from './bulletin/store.js';

const draftInput = document.querySelector('#draft');
const noteInput = document.querySelector('#internal-note');
const article = document.querySelector('#published');
const statusLine = document.querySelector('#status');
const saveButton = document.querySelector('#save');
const confirmButton = document.querySelector('#confirm-handover');
const handoverPanel = document.querySelector('#handover-panel');
const handoverMeta = document.querySelector('#handover-meta');
const handoverPreview = document.querySelector('#handover-preview');

const params = new URLSearchParams(window.location.search);
const handoverId = params.has('handover') ? Number(params.get('handover')) : null;

// 当前标签所依据的公开版本：普通打开取最新公开版本，交班回查取该次保存记录的基线。
let baseVersion = readPublicState().version;
let activeHandover = handoverId !== null ? getHandover(handoverId) : null;

function showPublished() {
  const current = readPublicState();
  renderBulletin(article, current.html);
  return current;
}

function describeHandover(record) {
  return `交班记录 #${record.id}：在公开版本 v${record.baseVersion} 下提交，当前公开版本为 v${record.currentVersion}，状态：${
    record.status === 'pending' ? '待确认' : `已于 v${record.confirmedVersion} 确认`
  }`;
}

function restoreEditor() {
  if (activeHandover) {
    // 从同一次保存接到带原有绕行信息的可办草稿（含内部附注）。
    draftInput.value = activeHandover.html;
    noteInput.value = activeHandover.internalNote ?? '';
    baseVersion = activeHandover.baseVersion;
    handoverPanel.hidden = false;
    handoverMeta.textContent = describeHandover(activeHandover);
    renderBulletin(handoverPreview, activeHandover.safeHtml);
    confirmButton.hidden = activeHandover.status !== 'pending';
    statusLine.textContent =
      activeHandover.status === 'pending'
        ? `检测到交班草稿：它基于公开版本 v${activeHandover.baseVersion}，读者当前仍看到 v${activeHandover.currentVersion} 的有效通知。可确认接续，或继续编辑后再保存。`
        : `该交班记录已在公开版本 v${activeHandover.confirmedVersion} 确认，重复打开仍指向同一次保存。`;
    return;
  }

  const draft = readDraft();
  if (draft) {
    // 编辑重开时查回自己的续写材料与内部附注。
    draftInput.value = draft.html;
    noteInput.value = draft.internalNote ?? '';
  } else {
    draftInput.value = readPublicState().html;
  }
}

restoreEditor();
showPublished();

saveButton.addEventListener('click', () => {
  const result = saveBulletin(draftInput.value, baseVersion, noteInput.value);

  if (result.outcome === 'published') {
    baseVersion = result.version;
    activeHandover = null;
    handoverPanel.hidden = true;
    confirmButton.hidden = true;
    statusLine.textContent = `已保存并发布为公开版本 v${result.version}。`;
    showPublished();
    return;
  }

  // 并发冲突：当前发布保持有效，本次保存转为交班草稿，记录它所依据的公开版本。
  activeHandover = getHandover(result.handoverId);
  baseVersion = activeHandover.baseVersion;
  handoverPanel.hidden = false;
  handoverMeta.textContent = describeHandover(activeHandover);
  renderBulletin(handoverPreview, result.safeHtml);
  confirmButton.hidden = false;
  statusLine.textContent = `检测到并发保存：读者可见的 v${result.publicVersion} 未被覆盖，本次内容已登记为交班记录 #${result.handoverId}（基于 v${result.baseVersion}）。`;
});

confirmButton.addEventListener('click', () => {
  if (!activeHandover) return;
  const result = confirmHandover(activeHandover.id);

  if (result.outcome === 'not-found') {
    statusLine.textContent = '交班记录不存在。';
    return;
  }

  const confirmed = getHandover(activeHandover.id);
  activeHandover = confirmed;
  baseVersion = result.version;
  confirmButton.hidden = true;
  handoverMeta.textContent = describeHandover(confirmed);
  statusLine.textContent =
    result.outcome === 'already-confirmed'
      ? `交班记录 #${confirmed.id} 此前已确认于公开版本 v${result.version}，本次操作未产生新版本。`
      : `交班草稿已接续发布为公开版本 v${result.version}，停开与绕行各自的来源版本可在历史中核实。`;
  showPublished();
});

// 编辑过程中实时落草稿，保证刷新或误关后续写材料（含内部附注）仍可查回。
for (const field of [draftInput, noteInput]) {
  field.addEventListener('input', () => {
    writeDraft(draftInput.value, noteInput.value);
  });
}

// 供页面调试与人工核对：公开历史逐版可查。
window.__bulletinHistory = readHistory;
