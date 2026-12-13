/**
 * 段考成績 App 的後端（綁定在成績試算表）。
 * 部署：擴充功能 → Apps Script → 貼上本檔 → 專案設定 → 指令碼屬性新增 KEY（App 與 Mac 程式共用的密碼）
 *       與 NOTIFY_TOPIC（叫醒 Mac 的私密頻道名稱，和 Mac 的 _local/config.json 相同）
 *       → 部署 → 新增部署作業 → 網頁應用程式（執行身分：我；存取權：任何人）。
 * 本檔不含任何成績資料，資料全部在試算表裡。
 */
const VERSION = 2;
const SUBJ = ['國文', '英語', '數學', '生物', '地理', '歷史', '公民'];
const T_SCORE = '段考成績', T_RANK = '排名', T_PHOTO = '照片';
const STUDENT = '威橙';            // 段考成績「類型」欄的本人標記
const PHOTO_HEAD = ['上傳時間', '種類', '學期', '次別', '檔案ID', '連結', '狀態', '說明', '辨識時間'];
const CN = ['', '一', '二', '三', '四'];

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: '格式錯誤' }); }
  const key = PropertiesService.getScriptProperties().getProperty('KEY');
  if (!key) return out({ ok: false, error: '尚未設定 KEY（專案設定 → 指令碼屬性）' });
  if (String(body.key || '') !== key) return out({ ok: false, error: '密碼錯誤' });
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const fn = ACTIONS[body.action];
    if (!fn) throw new Error('未知動作 ' + body.action);
    return out(Object.assign({ ok: true, v: VERSION }, fn(body)));
  } catch (err) {
    return out({ ok: false, error: String(err && err.message || err) });
  } finally { lock.releaseLock(); }
}
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

const ss = () => SpreadsheetApp.getActive();
function sheet(name, head) {
  let sh = ss().getSheetByName(name);
  if (!sh && head) {
    sh = ss().insertSheet(name);
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
function rows(name) {
  const sh = sheet(name);
  if (!sh || sh.getLastRow() < 2) return [];
  const v = sh.getDataRange().getDisplayValues();
  const h = v[0];
  return v.slice(1).map((r, i) => { const o = { _row: i + 2 }; h.forEach((k, j) => { if (k) o[k] = r[j]; }); return o; });
}
function findRow(name, test) { const r = rows(name).find(test); return r ? r._row : 0; }
const same = (r, sem, n) => r['學期'] === String(sem) && String(r['次別']) === String(n);

const ACTIONS = {
  read() {
    return {
      scores: rows(T_SCORE), ranks: rows(T_RANK),
      photos: rows(T_PHOTO).slice(-30).reverse(),
      sheetUrl: ss().getUrl(),
    };
  },

  // App 上傳照片：存雲端資料夾＋照片分頁記一筆「待辨識」
  upload(b) {
    if (!b.data) throw new Error('沒有照片');
    const blob = Utilities.newBlob(Utilities.base64Decode(b.data), b.mime || 'image/jpeg',
      `${b.sem}-${b.n}-${b.kind}-${Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyyMMdd-HHmmss')}.jpg`);
    const file = folder().createFile(blob);
    const sh = sheet(T_PHOTO, PHOTO_HEAD);
    sh.appendRow([new Date(), b.kind, b.sem, String(b.n), file.getId(), file.getUrl(), '待辨識', b.note || '', '']);
    return { fileId: file.getId(), notified: wakeMac() };
  },

  // Mac 端：列出待辨識照片
  pending() { return { items: rows(T_PHOTO).filter(r => r['狀態'] === '待辨識') }; },

  // Mac 端：取得照片內容
  photo(b) {
    const f = DriveApp.getFileById(b.fileId);
    return { mime: f.getMimeType(), data: Utilities.base64Encode(f.getBlob().getBytes()) };
  },

  // Mac 端：辨識完更新照片狀態
  markPhoto(b) {
    const sh = sheet(T_PHOTO, PHOTO_HEAD);
    const r = findRow(T_PHOTO, x => x['檔案ID'] === b.fileId);
    if (!r) throw new Error('找不到照片');
    sh.getRange(r, 7).setValue(b.status);
    if (b.note !== undefined) sh.getRange(r, 8).setValue(b.note);
    sh.getRange(r, 9).setValue(new Date());
    return b.status === '待辨識' ? { notified: wakeMac() } : {};
  },

  // 成績單：本人七科＋班平均＋班排名
  saveExam(b) {
    const sh = sheet(T_SCORE);
    const write = (type, vals, src) => {
      let r = findRow(T_SCORE, x => same(x, b.sem, b.n) && x['類型'] === type);
      if (!r) r = sh.getLastRow() + 1;
      const row = [b.sem, String(b.n), type].concat(SUBJ.map(s => vals[s] === '' || vals[s] == null ? '' : Number(vals[s])));
      if (type === STUDENT) row.push(`=ROUND((H${r}+I${r}+J${r})/3,2)`, `=D${r}+E${r}+F${r}+G${r}+K${r}`, `=L${r}/5`);
      else row.push(num(vals['社會']), num(vals['總分']), num(vals['總平均']));
      row.push(src);
      sh.getRange(r, 1, 1, row.length).setValues([row]);
      sh.getRange(r, 11, 1, 3).setNumberFormat('0.0');
    };
    const src = `成績單照片（${CN[b.n] || b.n}段）`;
    if (b.me) write(STUDENT, b.me, src);
    if (b.avg) write('班平均', b.avg, src + '，學校公布值');
    rankRow(b.sem, b.n, { 班排名: b.classRank, 備註: b.note });
    return {};
  },

  // 全校排名（數字）或手動修改排名
  saveRank(b) {
    rankRow(b.sem, b.n, { 班排名: b.classRank, 全校排名: b.schoolRank, 全校人數: b.schoolTotal, 備註: b.note });
    return {};
  },

  // 全校總分分布表：建一個分頁，排名分頁用公式推估全校名次區間
  saveDistribution(b) {
    const name = `${b.sem}${CN[b.n] || b.n}段全校分布`;
    const ok = v => v !== null && v !== '' && !isNaN(Number(v));
    const body = (b.bins || []).filter(x => x && ok(x[0]) && ok(x[1]) && ok(x[2])).map(x => [Number(x[0]), Number(x[1]), Number(x[2])]);
    if (body.length < 5) throw new Error('分布表讀到的列數太少');
    let subj = null;
    if (Array.isArray(b.subjects) && b.subjects.length) {
      const w = Math.max(...b.subjects.map(x => (x || []).length));
      subj = b.subjects.map(x => { const r = (x || []).map(v => v == null ? '' : String(v)); while (r.length < w) r.push(''); return r; });
    }
    let sh = ss().getSheetByName(name);
    if (sh) sh.clear(); else sh = ss().insertSheet(name);
    const head = [['總分級距下限', '人數', '累計人數']];
    sh.getRange(1, 1, 1, 3).setValues(head).setFontWeight('bold');
    sh.getRange(2, 1, body.length, 3).setValues(body);
    sh.setFrozenRows(1);
    if (subj) {
      sh.getRange(1, 5).setValue('各科分布（照片原文）').setFontWeight('bold');
      sh.getRange(2, 5, subj.length, subj[0].length).setValues(subj);
    }
    const r = rankRow(b.sem, b.n, {});
    const q = `'${name}'`;
    const sr = ss().getSheetByName(T_RANK);
    sr.getRange(r, 5, 1, 3).setFormulas([[
      `=MAX(${q}!C2:C)`,
      `=IF(H${r}="","",G${r}-XLOOKUP(H${r},${q}!$A$2:$A,${q}!$B$2:$B,,-1)+1)`,
      `=IF(H${r}="","",XLOOKUP(H${r},${q}!$A$2:$A,${q}!$C$2:$C,,-1))`]]);
    return { tab: name };
  },
};

function num(v) { return v === '' || v == null ? '' : Number(v); }

// 找到或新增排名列，總分等欄位一律寫公式
function rankRow(sem, n, f) {
  const sh = sheet(T_RANK);
  let r = findRow(T_RANK, x => same(x, sem, n));
  if (!r) {
    r = sh.getLastRow() + 1;
    const c = type => `段考成績!$A:$A,$A${r},段考成績!$B:$B,$B${r},段考成績!$C:$C,"${type}"`;
    const q = (col, type) => `=IF(COUNTIFS(${c(type)})=0,"",SUMIFS(段考成績!$${col}:$${col},${c(type)}))`;
    sh.getRange(r, 1, 1, 11).setValues([[sem, String(n), '', '', '', '', '',
      q('L', STUDENT), q('M', STUDENT), q('M', '班平均'), `=IF(OR(I${r}="",J${r}=""),"",I${r}-J${r})`]]);
    sh.getRange(r, 8, 1, 4).setNumberFormat('0.0');
  }
  const col = { 班排名: 3, 全校排名: 4, 全校人數: 5, 備註: 12 };
  Object.keys(col).forEach(k => {
    if (f[k] === undefined || f[k] === null || f[k] === '') return;
    if (k === '全校人數' && String(sh.getRange(r, 5).getFormula())) return; // 已由分布表算
    sh.getRange(r, col[k]).setValue(k === '備註' ? f[k] : Number(f[k]));
  });
  return r;
}

// 叫醒家裡的 Mac：對 ntfy 私密頻道送一個「有新照片」訊號（不含任何成績或照片內容）
function wakeMac() {
  const topic = PropertiesService.getScriptProperties().getProperty('NOTIFY_TOPIC');
  if (!topic) return false;
  try {
    const r = UrlFetchApp.fetch('https://ntfy.sh/' + encodeURIComponent(topic), { method: 'post', payload: 'new', muteHttpExceptions: true });
    return r.getResponseCode() < 300;
  } catch (e) { return false; }
}

function folder() {
  const p = PropertiesService.getScriptProperties();
  const id = p.getProperty('FOLDER');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* 被刪了就重建 */ } }
  const f = DriveApp.createFolder('段考成績單照片');
  p.setProperty('FOLDER', f.getId());
  return f;
}
