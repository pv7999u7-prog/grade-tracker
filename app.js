'use strict';
// 段考成績 App：資料全在私人試算表，透過 Apps Script（密碼）讀寫。本檔不含任何成績。
const SUBJ = ['國文', '英語', '數學', '生物', '社會', '地理', '歷史', '公民'];
const CN = ['', '一', '二', '三', '四'];
const LS_CFG = 'gs-cfg', LS_CACHE = 'gs-cache-v1', LS_STU = 'gs-student';
const STUDENTS = ['威橙', '威澈'];
const GRADE = { 威橙: '國一', 威澈: '小五' };
const $ = s => document.querySelector(s);
const state = { cfg: JSON.parse(localStorage.getItem(LS_CFG) || '{}'), student: localStorage.getItem(LS_STU) || '威橙', data: null, sel: null, page: 'score' };
const cacheKey = () => LS_CACHE + ':' + state.student;
function setPage(p) {
  state.page = p;
  $('#tScore').classList.toggle('on', p === 'score'); $('#tRank').classList.toggle('on', p === 'rank');
  render(); scrollTo(0, 0);
}
try { state.data = JSON.parse(localStorage.getItem(cacheKey())); } catch (e) { /* 沒快取 */ }

async function api(body) {
  const res = await fetch(state.cfg.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(Object.assign({ key: state.cfg.key, student: state.student }, body)) });
  const j = await res.json();
  if (!j.ok) throw new Error(j.error || '失敗');
  return j;
}
function toast(msg, ms = 2500) {
  const d = document.createElement('div'); d.className = 'toast'; d.textContent = msg;
  document.body.appendChild(d); setTimeout(() => d.remove(), ms);
}
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = v => (v === '' || v == null || isNaN(+v)) ? null : +v;
const pos = v => { const n = num(v); return n ? n : null; }; // 公式查無資料時是 0，當成沒有
const f1 = v => v == null ? '–' : (Math.round(v * 10) / 10).toFixed(1);

async function refresh(quiet) {
  if (!state.cfg.url) { render(); if (!quiet) openSettings(); return; }
  try {
    state.data = await api({ action: 'read' });
    localStorage.setItem(cacheKey(), JSON.stringify(state.data));
    render();
    if (!quiet) toast('已更新');
  } catch (e) { render(); toast('讀取失敗：' + e.message, 4000); }
}

// 學期排序：115上 < 115下 < 116上
const semKey = s => parseInt(s, 10) * 2 + (String(s).includes('下') ? 1 : 0);
function currentSem() {
  const d = new Date(), y = d.getFullYear() - 1911, m = d.getMonth() + 1;
  if (m >= 8) return y + '上';      // 2026/8～12 → 115上
  if (m === 1) return y - 1 + '上'; // 2027/1 → 115上
  return y - 1 + '下';              // 2027/2～7 → 115下
}
function exams() {
  const d = state.data || {}, map = new Map();
  const add = (sem, n) => { if (sem && n) map.set(sem + '|' + n, { sem, n: +n }); };
  (d.scores || []).forEach(r => add(r['學期'], r['次別']));
  (d.ranks || []).forEach(r => add(r['學期'], r['次別']));
  return [...map.values()].sort((a, b) => semKey(a.sem) - semKey(b.sem) || a.n - b.n)
    .map(e => {
      const sc = (state.data.scores || []).filter(r => r['學期'] === e.sem && +r['次別'] === e.n);
      e.me = sc.find(r => r['類型'] && r['類型'] !== '班平均') || {};
      e.avg = sc.find(r => r['類型'] === '班平均') || {};
      e.rank = (state.data.ranks || []).find(r => r['學期'] === e.sem && +r['次別'] === e.n) || {};
      e.label = `${GRADE[state.student] || ''} ${e.sem}${CN[e.n] || e.n}段`.trim();
      return e;
    });
}

function render() {
  const m = $('#main');
  if (!state.cfg.url) { m.innerHTML = '<div class="card">請先按右上角 ⚙ 設定網址與密碼。</div>'; return; }
  if (!state.data) { m.innerHTML = '<p class="muted">載入中…</p>'; return; }
  const ex = exams();
  if (!ex.length) { m.innerHTML = '<div class="card">還沒有成績，按下方「拍照上傳」開始。</div>' + photosCard(); bindRetry(m); return; }
  if (state.page === 'rank') { m.innerHTML = rankPage(ex); bindTips(m); return; }
  const cur = ex.find(e => e.label === state.sel) || ex[ex.length - 1];
  state.sel = cur.label;
  m.innerHTML = `
    <div class="seg">${ex.map(e => `<button data-sel="${esc(e.label)}" class="${e === cur ? 'on' : ''}">${esc(e.label)}</button>`).join('')}</div>
    ${heroCard(cur)}
    ${subjectCard(cur)}
    ${photosCard()}
    <p class="muted" style="text-align:center">${state.data.sheetUrl ? `<a href="${esc(state.data.sheetUrl)}" style="color:var(--text2)">開啟試算表</a>` : ''}</p>`;
  m.querySelectorAll('[data-sel]').forEach(b => b.onclick = () => { state.sel = b.dataset.sel; render(); });
  bindRetry(m);
  bindTips(m);
}
const bindRetry = m => m.querySelectorAll('[data-retry]').forEach(b => b.onclick = () => retry(b.dataset.retry));

function heroCard(e) {
  const me = pos(e.rank['總平均']) ?? num(e.me['總平均']);
  const tot = pos(e.rank['總分']) ?? num(e.me['總分']);
  const avg = pos(e.rank['班平均總平均']) ?? num(e.avg['總平均']);
  const diff = me != null && avg != null ? me - avg : null;
  const sr = schoolRange(e);
  const school = sr && sr.exact;
  let sch = '<span class="muted" style="font-size:16px">待上傳分布</span>', schL = '全校排名';
  if (sr) { sch = sr.exact ? String(sr.lo) : `${sr.lo}～${sr.hi}`; schL = sr.tot ? `全校前 ${pctText(sr)}` : '全校排名'; }
  // 已有全校分布時，舊的「全校排名尚未公布」備註不再顯示
  const stale = sr && /尚未公布/.test(e.rank['備註'] || '');
  const note = e.rank['備註'] && !stale ? `<p class="muted foot-note">${esc(e.rank['備註'])}</p>` : '';
  return `<div class="card">
    <div class="hero2">
      <div class="cell"><div class="n">${f1(me)}</div><div class="l">總平均</div></div>
      <div class="cell"><div class="n">${f1(tot)}</div><div class="l">總分</div></div>
      <div class="cell"><div class="n">${num(e.rank['班排名']) ?? '–'}</div><div class="l">班排名</div></div>
      <div class="cell"><div class="n" style="font-size:${sr && !school ? 26 : 30}px;white-space:nowrap">${sch}</div><div class="l">${schL}</div></div>
    </div>
    <div class="foot">班平均 ${f1(avg)} ${diff != null ? `<b class="${diff >= 0 ? 'up' : 'down'}">${diff >= 0 ? '▲' : '▼'}${f1(Math.abs(diff))}</b>` : ''}</div>
    ${note}
  </div>`;
}

function subjectCard(e) {
  const rows = SUBJ.map(s => {
    const a = num(e.me[s]), b = num(e.avg[s]);
    if (a == null && b == null) return '';
    const d = a != null && b != null ? a - b : null;
    const sub = ['地理', '歷史', '公民'].includes(s);
    return `<tr><td class="k">${sub ? '　↳ ' : ''}${s}</td><td><b>${f1(a)}</b></td><td>${f1(b)}</td>
      <td class="${d == null ? '' : d >= 0 ? 'up' : 'down'}">${d == null ? '' : (d >= 0 ? '+' : '−') + f1(Math.abs(d))}</td></tr>`;
  }).join('');
  return `<div class="card"><h2>各科成績</h2><table>
    <tr><th></th><th>本人</th><th>班平均</th><th>差</th></tr>${rows}
    <tr><td class="k">總分</td><td><b>${f1(num(e.me['總分']))}</b></td><td>${f1(num(e.avg['總分']))}</td><td></td></tr>
  </table><p class="muted">社會＝(地理＋歷史＋公民)÷3；總平均＝國英數自社五科平均</p></div>`;
}

// 折線圖：同一張只放同單位的數列（不做雙軸）
function lineChart(labels, series, opt = {}) {
  const W = 340, H = 170, L = 34, R = 40, T = 14, B = 26;
  const vals = series.flatMap(s => s.data).filter(v => v != null);
  if (!vals.length) return '<p class="muted">還沒有資料</p>';
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (opt.min != null) lo = Math.min(lo, opt.min);
  const pad = Math.max((hi - lo) * 0.15, 2); lo = Math.max(opt.floor ?? -Infinity, lo - pad); hi += pad;
  const x = i => labels.length === 1 ? (L + W - R) / 2 : L + i * (W - L - R) / (labels.length - 1);
  const y = v => opt.invert ? T + (v - lo) / (hi - lo) * (H - T - B) : H - B - (v - lo) / (hi - lo) * (H - T - B);
  const ticks = [0, 0.5, 1].map(t => lo + t * (hi - lo));
  let g = ticks.map(t => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="#333"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${Math.round(t)}</text>`).join('');
  g += labels.map((l, i) => `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(l)}</text>`).join('');
  series.forEach(s => {
    const pts = s.data.map((v, i) => v == null ? null : [x(i), y(v), v, i]).filter(Boolean);
    g += `<polyline fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" points="${pts.map(p => p[0] + ',' + p[1]).join(' ')}"/>`;
    g += pts.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="4.5" fill="${s.color}" stroke="#202020" stroke-width="2"/>
      <circle cx="${p[0]}" cy="${p[1]}" r="16" fill="transparent" data-tip="${esc(labels[p[3]] + ' ' + s.name + '：' + (opt.int ? p[2] : f1(p[2])))}"/>`).join('');
    const last = pts[pts.length - 1];
    if (last) g += `<text class="lbl" x="${last[0] + 8}" y="${last[1] + 4}">${opt.int ? last[2] : f1(last[2])}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img">${g}</svg>`;
}

// 全校名次：學校只給分布，所以通常是區間（最前～最後）
function schoolRange(e) {
  const exact = num(e.rank['全校排名']), tot = num(e.rank['全校人數']);
  if (exact) return { lo: exact, hi: exact, tot, exact: true };
  const lo = pos(e.rank['全校估計最前']), hi = pos(e.rank['全校估計最後']);
  return lo && hi ? { lo, hi, tot } : null;
}
const pct = (v, tot) => v / tot * 100;
function pctText(r) {
  const a = Math.round(pct(r.lo, r.tot)), b = Math.round(pct(r.hi, r.tot));
  return a === b ? a + '%' : `${a}～${b}%`;
}

// 全校名次區間圖：縱軸是「全校前幾 %」，越上面越好；每次段考畫一條區間＋中點
function rangeChart(labels, rs) {
  const W = 340, H = 190, L = 40, R = 16, T = 14, B = 26;
  const vals = rs.filter(Boolean).flatMap(r => [pct(r.lo, r.tot), pct(r.hi, r.tot)]);
  if (!vals.length) return '<p class="muted">還沒有資料，上傳全校成績分布後會出現</p>';
  let lo = Math.max(0, Math.min(...vals) - 5), hi = Math.min(100, Math.max(...vals) + 5);
  const x = i => labels.length === 1 ? (L + W - R) / 2 : L + 20 + i * (W - L - R - 40) / (labels.length - 1);
  const y = v => T + (v - lo) / (hi - lo) * (H - T - B);
  let g = [lo, (lo + hi) / 2, hi].map(t => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="#333"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${Math.round(t)}%</text>`).join('');
  g += labels.map((l, i) => `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(l)}</text>`).join('');
  const mids = [];
  rs.forEach((r, i) => {
    if (!r) return;
    const a = y(pct(r.lo, r.tot)), b = y(pct(r.hi, r.tot)), m = (a + b) / 2;
    mids.push([x(i), m]);
    g += `<rect x="${x(i) - 6}" y="${a}" width="12" height="${Math.max(b - a, 3)}" rx="4" fill="var(--me)" opacity=".35"/>
      <circle cx="${x(i)}" cy="${m}" r="4.5" fill="var(--me)" stroke="#202020" stroke-width="2"/>
      <text class="lbl" x="${x(i) + 12}" y="${m + 4}">前${pctText(r)}</text>
      <rect x="${x(i) - 18}" y="${Math.min(a, m - 16)}" width="36" height="${Math.max(b - a, 32)}" fill="transparent"
        data-tip="${esc(labels[i] + '：全校 ' + (r.exact ? r.lo : r.lo + '～' + r.hi) + ' 名／' + r.tot + ' 人')}"/>`;
  });
  if (mids.length > 1) g = `<polyline fill="none" stroke="var(--me)" stroke-width="2" stroke-dasharray="4 4" points="${mids.map(p => p.join(',')).join(' ')}"/>` + g;
  return `<svg viewBox="0 0 ${W} ${H}" role="img">${g}</svg>`;
}

function rankPage(ex) {
  const labels = ex.map(e => e.sem.slice(-1) + (CN[e.n] || e.n));
  const cr = ex.map(e => num(e.rank['班排名']));
  const rs = ex.map(e => { const r = schoolRange(e); return r && r.tot ? r : null; });
  const rows = ex.slice().reverse().map(e => {
    const r = schoolRange(e);
    return `<tr><td class="k">${esc(e.label)}</td><td><b>${num(e.rank['班排名']) ?? '–'}</b></td>
      <td>${r ? (r.exact ? r.lo : r.lo + '～' + r.hi) + (r.tot ? `<span class="muted">／${r.tot}</span>` : '') : '<span class="muted">待上傳</span>'}</td>
      <td>${r && r.tot ? '前 ' + pctText(r) : '–'}</td></tr>`;
  }).join('');
  return `<div class="card"><h2>班排名走勢 <span class="muted">（越上面越好）</span></h2>
    ${cr.some(v => v != null) ? lineChart(labels, [{ name: '班排名', color: 'var(--me)', data: cr }], { invert: true, floor: 1, int: true }) : '<p class="muted">還沒有資料</p>'}
  </div><div class="card"><h2>全校排名走勢 <span class="muted">（全校前幾 %，越上面越好）</span></h2>
    ${rangeChart(labels, rs)}
    <p class="muted">學校只公布總分分布，所以全校名次是區間；淺色條是可能範圍，圓點是中間值。用百分比比較，全校人數不同也能比。</p>
  </div><div class="card"><h2>每次段考排名</h2><table>
    <tr><th></th><th>班排名</th><th>全校名次</th><th>全校百分比</th></tr>${rows}</table></div>`;
}

function photosCard() {
  const ps = (state.data && state.data.photos) || [];
  if (!ps.length) return '';
  return `<div class="card"><h2>上傳紀錄</h2>${ps.slice(0, 10).map(p => `<div class="ph"><div>
      <div>${esc(p['學期'])}${CN[p['次別']] || p['次別']}段・${esc(p['種類'])} <a href="${esc(p['連結'])}" style="color:var(--text2)">照片</a></div>
      <div class="muted">${esc(p['上傳時間'])}${p['說明'] ? '・' + esc(p['說明']) : ''}</div>
      ${['失敗', '需人工'].includes(p['狀態']) ? `<button data-retry="${esc(p['檔案ID'])}">重新辨識</button>` : ''}
    </div><span class="st ${esc(p['狀態'])}">${esc(p['狀態'])}</span></div>`).join('')}
    <p class="muted">上傳後家裡的 Mac mini 會馬上辨識（約 1～2 分鐘），完成後自動寫進試算表；Mac 關機時會等開機後補做。</p></div>`;
}

async function retry(fileId) {
  try { await api({ action: 'markPhoto', fileId, status: '待辨識' }); toast('已送出，約 1～2 分鐘'); refresh(true); watchPending(); }
  catch (e) { toast('失敗：' + e.message); }
}

// 上傳後畫面開著時，每 20 秒重讀一次，直到沒有待辨識（最多 5 分鐘）
let watchTimer = null;
function watchPending(left = 15) {
  clearTimeout(watchTimer);
  watchTimer = setTimeout(async () => {
    await refresh(true);
    const busy = ((state.data && state.data.photos) || []).some(p => p['狀態'] === '待辨識');
    if (busy && left > 1) watchPending(left - 1);
    else if (!busy) toast('辨識完成，已更新');
  }, 20000);
}

function bindTips(root) {
  const tip = $('#tip');
  root.querySelectorAll('[data-tip]').forEach(el => {
    const show = ev => {
      const r = el.getBoundingClientRect();
      tip.textContent = el.dataset.tip; tip.hidden = false;
      tip.style.left = Math.min(innerWidth - tip.offsetWidth - 8, Math.max(8, r.left + r.width / 2 - tip.offsetWidth / 2)) + 'px';
      tip.style.top = (r.top - 34) + 'px';
      ev.stopPropagation();
    };
    el.addEventListener('pointerenter', show); el.addEventListener('click', show);
    el.addEventListener('pointerleave', () => tip.hidden = true);
  });
}
document.addEventListener('click', () => { $('#tip').hidden = true; });

// ---- 對話框 ----
function dialog(html, onSubmit) {
  const dlg = $('#dlg'), f = $('#dlgForm');
  f.innerHTML = html + `<div class="acts"><button type="button" class="btn" id="dCancel">取消</button><button class="btn primary" value="ok" id="dOk">確定</button></div>`;
  f.onsubmit = async ev => {
    ev.preventDefault();
    const ok = $('#dOk'); ok.disabled = true; ok.textContent = '處理中…';
    try { if (await onSubmit(f) !== false) dlg.close(); }
    catch (e) { toast('失敗：' + e.message, 4000); }
    ok.disabled = false; ok.textContent = '確定';
  };
  $('#dCancel').onclick = () => dlg.close();
  dlg.showModal();
  return f;
}
function examFields(kind) {
  const ex = exams(), last = ex[ex.length - 1], sem = currentSem();
  let n = 1;
  if (last && last.sem === sem) n = kind === '成績單' && num(last.rank['班排名']) ? Math.min(last.n + 1, 3) : last.n;
  return `<div class="row"><div><label>學期</label><input name="sem" value="${esc(sem)}" required></div>
    <div><label>第幾次段考</label><select name="n">${[1, 2, 3].map(i => `<option value="${i}" ${i === n ? 'selected' : ''}>${CN[i]}段</option>`).join('')}</select></div></div>`;
}

function openSettings() {
  dialog(`<h2>設定</h2>
    <label>Apps Script 網址</label><input name="url" value="${esc(state.cfg.url || '')}" required>
    <label>密碼</label><input name="key" type="password" value="${esc(state.cfg.key || '')}" required>
    <p class="muted">只存在這台裝置。</p>`, f => {
    state.cfg = { url: f.url.value.trim(), key: f.key.value.trim() };
    localStorage.setItem(LS_CFG, JSON.stringify(state.cfg));
    refresh();
  });
}

function openUpload() {
  if (!state.cfg.url) return openSettings();
  const f = dialog(`<h2>拍照上傳</h2>
    <label>照片種類</label><select name="kind">
      <option value="成績單">成績單（班排名）</option>
      <option value="全校分布">全校成績分布（推估全校排名）</option></select>
    <div id="exf">${examFields('成績單')}</div>
    <label>照片（可一次選多張）</label><input name="file" type="file" accept="image/*" multiple required>
    <div id="pvs" class="pvs"></div>
    <label>備註（可空白）</label><input name="note">`, async f => {
    const files = Array.from(f.file.files || []);
    if (!files.length) { toast('請選照片'); return false; }
    const meta = { student: state.student, kind: f.kind.value, sem: f.sem.value.trim(), n: +f.n.value, note: f.note.value.trim() };
    for (let i = 0; i < files.length; i++) {
      $('#dOk').textContent = `上傳中 ${i + 1}/${files.length}…`;
      const data = await shrink(files[i]);
      await api({ action: 'upload', ...meta, mime: 'image/jpeg', data });
    }
    toast(`已上傳 ${files.length} 張（${state.student}），Mac mini 辨識中（約 1～2 分鐘）`, 3500);
    refresh(true); watchPending();
  });
  f.kind.onchange = () => { $('#exf').innerHTML = examFields(f.kind.value); };
  f.file.onchange = () => {
    const box = $('#pvs'); box.innerHTML = '';
    Array.from(f.file.files || []).forEach(fl => { const img = document.createElement('img'); img.className = 'preview'; img.src = URL.createObjectURL(fl); box.appendChild(img); });
  };
}

// 縮到長邊 2000px 的 JPEG，回傳 base64
function shrink(file) {
  return new Promise((ok, bad) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, 2000 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      ok(c.toDataURL('image/jpeg', 0.88).split(',')[1]);
    };
    img.onerror = () => bad(new Error('讀不到照片'));
    img.src = URL.createObjectURL(file);
  });
}

$('#bRefresh').onclick = () => refresh();
$('#bSettings').onclick = openSettings;
$('#bUpload').onclick = openUpload;
function switchStudent(name) {
  state.student = name;
  localStorage.setItem(LS_STU, state.student);
  state.data = null; state.sel = null;
  try { state.data = JSON.parse(localStorage.getItem(cacheKey())); } catch (e) { state.data = null; }
  syncStu(); render(); refresh(true);
}
function syncStu() { document.querySelectorAll('[data-stu]').forEach(b => b.classList.toggle('on', b.dataset.stu === state.student)); }
document.querySelectorAll('[data-stu]').forEach(b => b.onclick = () => { if (b.dataset.stu !== state.student) switchStudent(b.dataset.stu); });
syncStu();
$('#tScore').onclick = () => setPage('score');
$('#tRank').onclick = () => setPage('rank');
render();
refresh(true);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
