// 现场简报正文白名单：只保留段落、加粗、强调与换行，其余标签一律剥除为文本节点。
// 编辑草稿与读者公开稿共用同一套清洗规则，保证刷新后段落、加粗、强调和换行行为不变。
const allowed = new Set(['P', 'EM', 'STRONG', 'BR']);

function copyContent(node) {
  if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.data);
  const result = allowed.has(node.nodeName)
    ? document.createElement(node.nodeName.toLowerCase())
    : document.createDocumentFragment();
  for (const child of node.childNodes) result.append(copyContent(child));
  return result;
}

// 按白名单清洗简报 HTML，返回可落盘、可发给读者的安全 HTML 字符串。
// 内部附注在进入公开通道前必须经过这里，任何非白名单标记（含脚本、属性）都不会保留。
export function sanitizeBulletinHtml(text) {
  const input = document.createElement('template');
  input.innerHTML = text;
  const output = document.createElement('div');
  output.append(copyContent(input.content));
  return output.innerHTML;
}

export function renderBulletin(article, text) {
  const input = document.createElement('template');
  input.innerHTML = text;
  article.replaceChildren(copyContent(input.content));
}
