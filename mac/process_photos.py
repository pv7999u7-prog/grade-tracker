#!/usr/bin/env python3
"""把 App 上傳的「待辨識」照片交給 Claude 讀，結果寫回試算表（由 listen.py 收到上傳訊號時呼叫）。

設定檔 ../_local/config.json：{"url": "Apps Script 網址", "key": "密碼", "topic": "ntfy 私密頻道"}
紀錄：~/Library/Logs/com.hank.grade-photos.log
"""
import base64, json, subprocess, sys, tempfile, time, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CFG = json.loads((ROOT / "_local" / "config.json").read_text())
CLAUDE = str(Path.home() / ".local" / "bin" / "claude")
PROMPT = (Path(__file__).parent / "prompt.md").read_text()
SUBJ = ["國文", "英語", "數學", "生物", "地理", "歷史", "公民"]


def log(*a):
    print(time.strftime("%Y-%m-%d %H:%M:%S"), *a, flush=True)


def api(action, **kw):
    body = json.dumps({"key": CFG["key"], "action": action, **kw}).encode()
    req = urllib.request.Request(CFG["url"], data=body, headers={"Content-Type": "text/plain;charset=utf-8"})
    with urllib.request.urlopen(req, timeout=120) as r:
        j = json.loads(r.read().decode())
    if not j.get("ok"):
        raise RuntimeError(j.get("error", "失敗"))
    return j


def ask_claude(img: Path, item: dict) -> dict:
    prompt = PROMPT.format(path=img, kind=item["種類"], sem=item["學期"], n=item["次別"], note=item.get("說明", ""))
    r = subprocess.run([CLAUDE, "-p", "--allowedTools", "Read", "--add-dir", str(img.parent)],
                       input=prompt, capture_output=True, text=True, timeout=600, cwd=img.parent)
    if r.returncode != 0:
        raise RuntimeError("claude 執行失敗：" + (r.stderr or r.stdout)[-300:])
    i = r.stdout.find("{")
    if i < 0:
        raise RuntimeError("沒有回傳 JSON：" + r.stdout[-200:])
    return json.JSONDecoder().raw_decode(r.stdout[i:])[0]


def check_exam(d: dict) -> str:
    """用照片上的總分核對讀到的各科，不符就在說明提醒。"""
    me = d.get("me") or {}
    try:
        soc = (me["地理"] + me["歷史"] + me["公民"]) / 3
        total = me["國文"] + me["英語"] + me["數學"] + me["生物"] + soc
    except (KeyError, TypeError):
        return "各科分數不完整，請檢查"
    try:
        shown = float(d.get("總分"))
    except (TypeError, ValueError):
        return ""
    if abs(total - shown) > 0.15:
        return f"⚠ 算出總分 {total:.1f} 和照片 {shown} 不同，請檢查"
    return ""


def handle(item: dict, tmp: Path):
    p = api("photo", fileId=item["檔案ID"])
    img = tmp / f"{item['檔案ID']}.jpg"
    img.write_bytes(base64.b64decode(p["data"]))
    d = ask_claude(img, item)
    sem, n = item["學期"], item["次別"]
    st = item.get("學生") or "威橙"  # 舊照片沒有學生欄，當作威橙
    t = d.get("type")
    if t == "成績單":
        warn = check_exam(d)
        api("saveExam", student=st, sem=sem, n=n, me=d.get("me"), avg=d.get("avg"), classRank=d.get("班排名"),
            note=warn or None)
        msg = f"{st}・成績單：班排名 {d.get('班排名')}" + (f"；{warn}" if warn else "")
    elif t == "全校排名":
        api("saveRank", student=st, sem=sem, n=n, schoolRank=d.get("全校排名"), schoolTotal=d.get("全校人數"),
            classRank=d.get("班排名"))
        msg = f"{st}・全校排名 {d.get('全校排名')}／{d.get('全校人數') or '?'}"
    elif t == "全校分布":
        r = api("saveDistribution", student=st, sem=sem, n=n, bins=d["bins"], subjects=d.get("subjects"))
        msg = f"{st}・全校總分分布已存到「{r['tab']}」，排名分頁會推估名次區間"
    else:
        api("markPhoto", fileId=item["檔案ID"], status="需人工", note=d.get("reason", "看不懂這張照片"))
        log("需人工", item["檔案ID"], d.get("reason"))
        return
    api("markPhoto", fileId=item["檔案ID"], status="完成", note=msg)
    log("完成", item["檔案ID"], msg)


def handle_distribution_group(items: list, tmp: Path):
    """同一學期、同一段考的多張全校分布照片（同一張表的上下半部）：讀完一起合併，只寫一次。"""
    bins, subjects, ok_items = {}, None, []
    for it in items:
        try:
            p = api("photo", fileId=it["檔案ID"])
            img = tmp / f"{it['檔案ID']}.jpg"
            img.write_bytes(base64.b64decode(p["data"]))
            d = ask_claude(img, it)
            if d.get("type") != "全校分布":
                api("markPhoto", fileId=it["檔案ID"], status="需人工", note=d.get("reason", "看不出是全校分布表"))
                continue
            for b in d["bins"]:
                bins[int(b[0])] = int(b[1])  # 重疊的列兩張應一致，後讀的覆蓋前讀的
            subjects = subjects or d.get("subjects")
            ok_items.append(it)
        except Exception as e:
            log("失敗", it.get("檔案ID"), e)
            api("markPhoto", fileId=it["檔案ID"], status="失敗", note=str(e)[:200])
    if not ok_items:
        return
    cum, rows = 0, []
    for score in sorted(bins, reverse=True):
        cum += bins[score]
        rows.append([score, bins[score], cum])
    first = ok_items[0]
    r = api("saveDistribution", student=first.get("學生") or "威橙", sem=first["學期"], n=first["次別"],
            bins=rows, subjects=subjects)
    msg = f"全校總分分布已合併 {len(ok_items)} 張存到「{r['tab']}」（{len(rows)} 級距，累計 {cum} 人）"
    for it in ok_items:
        api("markPhoto", fileId=it["檔案ID"], status="完成", note=msg)
    log("完成（合併）", len(ok_items), msg)


def main():
    items = api("pending")["items"]
    if not items:
        return
    log(f"待辨識 {len(items)} 張")
    dist_groups, others = {}, []
    for it in items:
        if it.get("種類") == "全校分布":
            key = (it.get("學生") or "威橙", it["學期"], it["次別"])
            dist_groups.setdefault(key, []).append(it)
        else:
            others.append(it)
    with tempfile.TemporaryDirectory(prefix="grade-photos-") as t:
        for group in dist_groups.values():
            try:
                handle_distribution_group(group, Path(t))
            except Exception as e:
                log("失敗（全校分布）", e)
        for it in others:
            try:
                handle(it, Path(t))
            except Exception as e:  # 單張失敗不影響其他張
                log("失敗", it.get("檔案ID"), e)
                try:
                    api("markPhoto", fileId=it["檔案ID"], status="失敗", note=str(e)[:200])
                except Exception:
                    pass


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        log("錯誤", e)
        sys.exit(1)
