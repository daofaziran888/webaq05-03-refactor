import { renderBulletin } from './bulletin/bulletin.js';
import { readPublicState } from './bulletin/store.js';

// 读者恢复阅读：只取当前仍有效的公开版本。内部附注保存在独立字段，读者视图既不读取
// 也不渲染，任何内部文字都不可能出现在这里；公开 HTML 再过一遍白名单清洗兜底。
const state = readPublicState();
const article = document.querySelector('#bulletin');
renderBulletin(article, state.html);
document.querySelector('#version-line').textContent = `当前有效版本：v${state.version}`;
