# MMK クイックガイド

**Windows 版のゲームクライアントのみ対応。** モバイル端末ではリモート表示と通知の受信ができます。モバイル版のゲームは記録できません。

[← README](README.ja.md) · [English](GUIDE.md) · [正體中文](GUIDE.zh-TW.md) · **日本語**

<a id="start"></a>

## 使い始める

1. Windows 10／11（64 ビット）に [Npcap][npcap] をインストールし、オンラインで [MMK.exe][release] を起動します。
2. ゲームに入り、左下に「キャプチャ中」と表示されることを確認します。
3. ダンジョンで敵を攻撃し、**戦況モニター** を開きます。

<table>
  <thead><tr><th width="86">目的</th><th>操作</th></tr></thead>
  <tbody>
    <tr><td>記録</td><td>環境設定 → 戦闘 → フィールド戦闘も記録</td></tr>
    <tr><td>比較</td><td>戦闘の振り返り → 戦況の推移 → プレイヤーを選び、グラフをドラッグ</td></tr>
    <tr><td>再生</td><td>上部の戦闘欄 → 戦闘記録 → 戦闘を選んで再生</td></tr>
    <tr><td>順位</td><td>オーバーレイ → ダメージランキング → 有効にする → 適用 → 位置を調整 → 固定</td></tr>
  </tbody>
</table>

<a id="remote"></a>

## モバイル端末でリモート表示

1. PC とモバイル端末を同じプライベートネットワークに接続し、MMK を起動しておきます。
2. PC の **環境設定 → リモート** で有効にして適用します。
3. **モバイル端末で開く** を選び、QR コードを読み取ります。

> **QR コードとリンクにはアクセスキーが含まれます。** 共有せず、漏れたら **再生成 → 保存** を選びます。ポートは外部に公開しないでください。

<a id="tailscale"></a>

## Tailscale と HTTPS

1. [リモート表示](#remote)を有効にし、両端末に [Tailscale][install] を入れて同じアカウントでログインします。
2. **モバイル端末で開く → Tailscale** の QR コードを読み取ると、外出先でも接続できます。

**通知と常時点灯には HTTPS が必要です。**

- [DNS 管理画面][dns] で MagicDNS をオンにし、**HTTPS Certificates → Enable HTTPS** を選択します。PC 名は[証明書ログ][cert]に公開されます。
- PC で **環境設定 → リモート → Tailscale セキュア接続 → 有効にする → 適用** を選び、`https://` の QR コードを読み直します。

<a id="home-screen"></a>

## ホーム画面への追加と通知

> **モバイル端末へのプッシュ通知には HTTPS 接続が必要です。** リモート表示はインターネットに公開せず、[Tailscale HTTPS](#tailscale) を有効にしてご利用ください。

| 端末 | HTTPS リンクを開いた後の操作 |
| --- | --- |
| [iPhone][ios] | Safari → 共有 → ホーム画面に追加 → ウェブアプリとして開く → 追加 |
| [Android][android] | Chrome → ⋮ → インストールしてショートカットを作成 → インストール（またはショートカットを作成） |

1. **モバイル端末**　ホーム画面から MMK を開き、**環境設定 → 通知** でプッシュ通知を有効にして許可します。iPhone は [iOS 16.4 以降][push] が必要です。
2. **PC**　**環境設定 → 通知** で通知を有効にし、必要な項目の **モバイル端末へのプッシュ通知** を選んで適用します。

<a id="help"></a>

## よくある質問

- **通信を検出できない**　ゲームに入り、**環境設定 → システム → キャプチャ** で通信のあるアダプターを選んで適用します。
- **接続できない**　PC のスリープとゲスト Wi-Fi を確認します。キーを求められたら QR コードを読み直します。
- **通知が届かない**　HTTPS を確認し、モバイル端末の **環境設定 → 通知 → プッシュ通知をテスト** を試します。

[npcap]: https://npcap.com/#download
[release]: https://github.com/mmk-project/mmk-app/releases/latest
[install]: https://tailscale.com/kb/1017/install
[dns]: https://console.tailscale.com/admin/dns
[cert]: https://tailscale.com/kb/1153/enabling-https
[ios]: https://support.apple.com/ja-jp/guide/iphone/iphea86e5236/ios
[android]: https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=ja
[push]: https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
