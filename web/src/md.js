const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function inline(s) {
  return s
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
}

const isTableSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(l || '');
function tableCells(l) {
  return String(l).trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

// 支持：标题、无序/有序列表、代码块、**粗体**/`代码`/链接、表格、分隔线
export function md(src) {
  const lines = esc(src || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let list = ''; // '' | 'ul' | 'ol'
  const closeList = () => { if (list) { out.push(`</${list}>`); list = ''; } };
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];

    if (/^```/.test(l)) {
      closeList();
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++; // 跳过结束 ```
      out.push('<pre>' + buf.join('\n') + '</pre>');
      continue;
    }

    // Markdown 表格：当前行含 |，下一行是 |---|:--:|---| 分隔行
    if (l.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      closeList();
      const head = tableCells(l);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { rows.push(tableCells(lines[i])); i++; }
      out.push('<div class="md-table-wrap"><table><thead><tr>' +
        head.map((c) => `<th>${inline(c)}</th>`).join('') +
        '</tr></thead><tbody>' +
        rows.map((r) => '<tr>' + head.map((_, j) => `<td>${inline(r[j] || '')}</td>`).join('') + '</tr>').join('') +
        '</tbody></table></div>');
      continue;
    }

    const li = l.match(/^\s*[-*]\s+(.*)/);
    if (li) {
      if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; }
      out.push('<li>' + inline(li[1]) + '</li>');
      i++; continue;
    }
    const oli = l.match(/^\s*\d+[.)]\s+(.*)/);
    if (oli) {
      if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; }
      out.push('<li>' + inline(oli[1]) + '</li>');
      i++; continue;
    }
    closeList();

    const h = l.match(/^(#{1,4})\s+(.*)/);
    if (h) { const n = Math.min(6, h[1].length + 1); out.push(`<h${n}>${inline(h[2])}</h${n}>`); i++; continue; }
    if (/^\s*([-*_])\1{2,}\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (/^\s*$/.test(l)) { i++; continue; }
    out.push('<p>' + inline(l) + '</p>');
    i++;
  }
  closeList();
  return out.join('');
}
