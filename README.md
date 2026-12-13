# 段考成績

iPhone／iPad 網頁 App：看段考各科成績、班排名與全校排名走勢，拍照上傳成績單。

- 資料都在私人 Google 試算表，透過綁定的 Apps Script（`apps-script/Code.gs`，密碼保護）讀寫；本 repo 不含任何成績。
- 上傳的照片存在雲端硬碟，由家裡的 Mac 定時（`mac/process_photos.py`）用 Claude 辨識後寫回試算表。
