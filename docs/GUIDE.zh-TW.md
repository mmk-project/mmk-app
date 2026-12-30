# MMK 快速指南

**僅支援 Windows 電腦版遊戲客戶端。** 行動裝置可遠端檢視與接收推播，無法擷取行動版遊戲。

[← README](README.zh-TW.md) · [English](GUIDE.md) · **正體中文** · [日本語](GUIDE.ja.md)

<a id="start"></a>

## 開始使用

1. 在 64 位元 Windows 10／11 安裝 [Npcap][npcap]，連網執行 [MMK.exe][release]。
2. 進入遊戲，確認左下角顯示「擷取中」。
3. 進副本攻擊敵人，開啟 **即時戰況**。

<table>
  <thead><tr><th width="86">功能</th><th>操作路徑</th></tr></thead>
  <tbody>
    <tr><td>野外</td><td>偏好設定 → 戰鬥 → 記錄野外戰鬥</td></tr>
    <tr><td>比較</td><td>戰鬥回顧 → 戰鬥走勢 → 勾選玩家，框選時段</td></tr>
    <tr><td>重播</td><td>上方場次 → 戰鬥紀錄 → 選一場播放</td></tr>
    <tr><td>排行</td><td>遊戲浮窗 → 傷害排行 → 啟用 → 套用 → 調整位置 → 固定</td></tr>
  </tbody>
</table>

<a id="remote"></a>

## 行動裝置遠端檢視

1. 兩端連上同一個私人網路，電腦保持執行 MMK。
2. 在電腦的 **偏好設定 → 遠端** 啟用並套用。
3. 點 **用行動裝置開啟**，掃描區域網路的 QR code。

> QR code 和連結含密鑰，請勿分享或對外開放連接埠。外流時按 **重新產生 → 儲存**。

<a id="tailscale"></a>

## Tailscale 與 HTTPS

1. 先啟用[遠端檢視](#remote)。兩端[安裝 Tailscale][install]，登入同一帳號。
2. **用行動裝置開啟 → Tailscale**，掃碼即可從外面連線。

**推播與螢幕常亮需要 HTTPS**

- [DNS 管理頁][dns] → 開啟 MagicDNS → HTTPS Certificates → Enable HTTPS。[電腦名稱將公開][cert]。
- 電腦 **偏好設定 → 遠端 → Tailscale 安全連線 → 啟用 → 套用**。重新掃描 `https://` 的 QR code。

<a id="home-screen"></a>

## 加入主畫面與推播

> **行動裝置推播僅限 HTTPS 安全連線。** 不建議將遠端檢視服務架設在公開網路上。建議啟用並使用 [Tailscale HTTPS](#tailscale)。

| 裝置 | 開啟 HTTPS 網址後 |
| --- | --- |
| [iPhone][ios] | Safari → 分享 → 加入主畫面 → 打開為網頁 App → 加入 |
| [Android][android] | Chrome → ⋮ → 安裝並建立捷徑 → 安裝或建立捷徑 |

1. **行動裝置**　主畫面開啟 MMK → 偏好設定 → 通知 → 允許推播。iPhone 需 [iOS 16.4 以上][push]。
2. **電腦**　偏好設定 → 通知 → 啟用通知 → 為所需項目勾選 **行動裝置推播** → 套用。

<a id="help"></a>

## 常見問題

- **沒有遊戲流量**　進入遊戲後到 **偏好設定 → 系統 → 擷取**，選有流量的網路卡並套用。
- **行動裝置連不上**　確認電腦沒休眠，避開訪客 Wi-Fi。若要求密鑰，重新掃碼。
- **收不到通知**　確認網址為 HTTPS，再到行動裝置 **偏好設定 → 通知 → 測試推播**。

[npcap]: https://npcap.com/#download
[release]: https://github.com/mmk-project/mmk-app/releases/latest
[install]: https://tailscale.com/kb/1017/install
[dns]: https://console.tailscale.com/admin/dns
[cert]: https://tailscale.com/kb/1153/enabling-https
[ios]: https://support.apple.com/zh-tw/guide/iphone/iphea86e5236/ios
[android]: https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=zh-Hant
[push]: https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
