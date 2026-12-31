const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function inline(s) {
  return s
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
}
export function md(src) {
  const lines = esc(src || '').split(/\r?\n/);
  const out = [];
  let inList = false, inCode = false;
  for (const l of lines) {
    if (/^```/.test(l)) { inCode = !inCode; out.push(inCode ? '<pre>' : '</pre>'); continue; }
    if (inCode) { out.push(l + '\n'); continue; }
    const li = l.match(/^\s*[-*]\s+(.*)/);
    if (li) { if (!inList) { out.push('<ul>'); inList = true; } out.push('<li>' + inline(li[1]) + '</li>'); continue; }
    if (inList) { out.push('</ul>'); inList = false; }
    const h = l.match(/^(#{1,4})\s+(.*)/);
    if (h) { const n = Math.min(6, h[1].length + 1); out.push(`<h${n}>${inline(h[2])}</h${n}>`); continue; }
    if (/^\s*$/.test(l)) continue;
    out.push('<p>' + inline(l) + '</p>');
  }
  if (inList) out.push('</ul>');
  if (inCode) out.push('</pre>');
  return out.join('');
}
