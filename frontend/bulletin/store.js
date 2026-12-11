// 现场简报保存与恢复：公开稿与编辑草稿（含内部附注）分两条通道持久化。
//
// 通道一（读者）：field-bulletin:public —— 只存白名单清洗后的公开 HTML，并带单调版本号，
//   历史发布逐版保留在 field-bulletin:history。读者刷新、重开只取当前公开版本，
//   内部附注永远不会进入这条通道。
// 通道二（编辑）：field-bulletin:draft —— 编辑续写材料，可含内部附注，仅编辑台恢复。
// 交班记录：field-bulletin:handover —— 基于过期公开版本的保存不覆盖新发布，
//   原样转为待接班人确认的交班草稿，并记录它是针对哪个公开版本提交的。
//
// 兼容旧版：旧实现只把整段内容写在 field-bulletin（单键），首次读取时迁移为初始公开版本。

import { sanitizeBulletinHtml } from './bulletin.js';

const LEGACY_KEY = 'field-bulletin';
const PUBLIC_KEY = 'field-bulletin:public';
const DRAFT_KEY = 'field-bulletin:draft';
const HISTORY_KEY = 'field-bulletin:history';
const HANDOVER_KEY = 'field-bulletin:handover';

const INITIAL_HTML = '<p>北岭步道开放</p>';

function parse(key, fallback) {
  const raw = localStorage.getItem(key);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function write(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function nextId(records) {
  return records.reduce((max, item) => Math.max(max, item.id), 0) + 1;
}

// 读取当前公开版本，必要时从旧单键数据迁移。无任何数据时播种初始公开通知。
export function readPublicState() {
  const existing = parse(PUBLIC_KEY, null);
  if (existing) return existing;

  const legacy = localStorage.getItem(LEGACY_KEY);
  const source = legacy !== null ? sanitizeBulletinHtml(legacy) : INITIAL_HTML;
  const seeded = {
    version: 1,
    html: source,
    // 旧版没有版本概念，迁移来源记为 0，表示它早于任何显式保存操作。
    baseVersion: 0,
    updatedAt: legacy !== null ? 0 : Date.now(),
    source: legacy !== null ? 'legacy-migration' : 'initial-seed',
  };
  write(PUBLIC_KEY, seeded);
  write(HISTORY_KEY, [seeded]);
  if (legacy !== null) localStorage.removeItem(LEGACY_KEY);
  return seeded;
}

// 公开稿全部历史（按版本升序），用于核对每条通知来自哪次保存。
export function readHistory() {
  readPublicState();
  return parse(HISTORY_KEY, []);
}

// 编辑草稿：重开编辑台时恢复续写材料（公开正文 + 独立的内部附注），仅编辑台恢复，
// 绝不进入读者通道。
export function readDraft() {
  return parse(DRAFT_KEY, null);
}

export function writeDraft(html, internalNote = '') {
  write(DRAFT_KEY, { html, internalNote });
}

// 交班记录列表（按 id 升序）。
export function readHandovers() {
  return parse(HANDOVER_KEY, []);
}

function writeHandovers(records) {
  write(HANDOVER_KEY, records);
}

export function getHandover(id) {
  return readHandovers().find((item) => item.id === id) ?? null;
}

function currentHistory() {
  return parse(HISTORY_KEY, []);
}

// 保存简报。
//   html         编辑台公开正文（白名单之外的标记会被剥除）
//   baseVersion  本次保存所依据的公开版本（标签打开/恢复时记录）
//   internalNote 内部附注：独立字段保存，绝不拼进公开 HTML，因此读者通道在结构上
//                无法接触到附注文字。
//
// 保存前一律做白名单清洗，因此写入公开通道的只能是段落、加粗、强调、换行与文本。
//
// 并发规则：
//   - baseVersion 与当前公开版本一致（或来自更早的已迁移基线 0）：接续当前发布，
//     生成下一公开版本并保留历史，同时刷新编辑草稿基线。
//   - baseVersion 落后于当前版本：检测到并发保存，当前公开稿保持不动（读者看到的
//     有效通知不倒退），本次内容转为待确认交班草稿，并登记它所基于的公开版本。
export function saveBulletin(html, baseVersion, internalNote = '') {
  const current = readPublicState();
  const safeHtml = sanitizeBulletinHtml(html);

  if (baseVersion < current.version) {
    const handovers = readHandovers();
    const handover = {
      id: nextId(handovers),
      html,
      safeHtml,
      internalNote,
      baseVersion,
      currentVersion: current.version,
      submittedAt: Date.now(),
      status: 'pending',
    };
    writeHandovers([...handovers, handover]);
    // 续写材料仍要能在编辑台查回（含独立保存的内部附注）。
    writeDraft(html, internalNote);
    return {
      outcome: 'conflict',
      handoverId: handover.id,
      publicVersion: current.version,
      baseVersion,
      safeHtml,
    };
  }

  const release = {
    version: current.version + 1,
    html: safeHtml,
    baseVersion: current.version,
    updatedAt: Date.now(),
    source: 'save',
  };
  write(PUBLIC_KEY, release);
  write(HISTORY_KEY, [...currentHistory(), release]);
  writeDraft(html, internalNote);

  return {
    outcome: 'published',
    version: release.version,
    html: safeHtml,
  };
}

// 接班人确认交班：把交班草稿接续到当前公开稿，生成新的公开版本。
// 确认时再次清洗，保证内部附注不会借交班通道泄露给读者。
// 已确认的交班重复打开/重复确认保持幂等，仍指向同一次保存记录。
export function confirmHandover(handoverId) {
  const records = readHandovers();
  const handover = records.find((item) => item.id === handoverId);
  if (!handover) return { outcome: 'not-found' };
  if (handover.status === 'confirmed') {
    return {
      outcome: 'already-confirmed',
      version: handover.confirmedVersion,
      handoverId,
    };
  }

  const current = readPublicState();
  const release = {
    version: current.version + 1,
    html: sanitizeBulletinHtml(handover.html),
    baseVersion: current.version,
    updatedAt: Date.now(),
    source: `handover-${handover.id}`,
    handoverId: handover.id,
  };
  write(PUBLIC_KEY, release);
  write(HISTORY_KEY, [...currentHistory(), release]);

  writeHandovers(
    records.map((item) =>
      item.id === handoverId
        ? { ...item, status: 'confirmed', confirmedVersion: release.version, confirmedAt: release.updatedAt }
        : item,
    ),
  );
  writeDraft(handover.html, handover.internalNote ?? '');

  return {
    outcome: 'confirmed',
    version: release.version,
    handoverId,
  };
}

// 测试与“回到初始数据”用：清空全部现场简报数据。
export function resetBulletinStore() {
  [LEGACY_KEY, PUBLIC_KEY, DRAFT_KEY, HISTORY_KEY, HANDOVER_KEY].forEach((key) =>
    localStorage.removeItem(key),
  );
}
