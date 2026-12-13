#!/usr/bin/env python3
"""Mac mini 常駐：等 App 上傳照片時 Apps Script 送來的訊號，收到才辨識（不定時檢查）。

訂閱 ntfy 私密頻道（_local/config.json 的 topic）。開機／斷線重連時會先處理一次，
避免 Mac 關機期間上傳的照片被漏掉。
"""
import json, time, urllib.request
import process_photos as pp

TOPIC = pp.CFG["topic"]


def run():
    try:
        pp.main()
    except Exception as e:
        pp.log("處理錯誤", e)


def listen():
    url = f"https://ntfy.sh/{TOPIC}/json"
    with urllib.request.urlopen(url, timeout=300) as r:  # ntfy 約每 45 秒送 keepalive
        pp.log("已連線，等待上傳訊號")
        for line in r:
            try:
                ev = json.loads(line)
            except ValueError:
                continue
            if ev.get("event") == "message":
                pp.log("收到上傳訊號")
                run()


if __name__ == "__main__":
    wait = 5
    while True:
        run()  # 連線前先補處理一次
        try:
            listen()
            wait = 5
        except Exception as e:
            pp.log("連線中斷，稍後重連：", e)
            time.sleep(wait)
            wait = min(wait * 2, 300)
