<h1 align="center">MMK</h1>

<p align="center"><strong>Windows 版のゲームクライアントのみ対応</strong></p>

<p align="center">
  <a href="https://github.com/mmk-project/mmk-app/releases/latest"><strong>Windows 版をダウンロード</strong></a> · <a href="GUIDE.ja.md">使い方</a>
  <br>
  <a href="../README.md">English</a> · <a href="README.zh-TW.md">正體中文</a> · <strong>日本語</strong>
</p>

![DPS が伸びた区間を選び、ヒット分析でクリティカルのダメージ内訳を確認する様子](../.github/screenshots/demo.ja.gif)

<p align="center">DPS 推移 → 範囲選択 → ヒット分析</p>

![PC にダメージランキングとスキルの内訳を、モバイル端末にキャラクターの進捗を表示した例](../.github/screenshots/devices.ja.png)

<p align="center"><em>匿名化した戦闘データと架空の進捗を使用</em></p>

<table align="center">
  <tr><th align="center" width="280">戦闘中</th><th align="center" width="280">戦闘後</th><th align="center" width="280">モバイル端末</th></tr>
  <tr><td align="center" width="280">現在の DPS</td><td align="center" width="280">リプレイ</td><td align="center" width="280">デイリー</td></tr>
  <tr><td align="center" width="280">順位</td><td align="center" width="280">区間比較</td><td align="center" width="280">クエスト</td></tr>
  <tr><td align="center" width="280">スキル比率</td><td align="center" width="280">ヒット詳細</td><td align="center" width="280">所持品</td></tr>
  <tr><td align="center" width="280">オーバーレイ</td><td align="center" width="280">補正の内訳</td><td align="center" width="280">加工通知</td></tr>
</table>

<p align="center"><sub>他のプレイヤーの一部のダメージは HP 減少量から推定。</sub></p>

## 使い始めるまでの 3 ステップ

1. 64 ビット版 Windows 10／11 に [Npcap](https://npcap.com/#download) をインストールします。
2. [MMK.exe](https://github.com/mmk-project/mmk-app/releases/latest) をダウンロードして起動します。
3. ゲームに入ったら、左下のキャプチャ状況を確認します。

**使い方**

- [導入と基本操作](GUIDE.ja.md#start) · [よくある質問](GUIDE.ja.md#help)
- [リモート表示](GUIDE.ja.md#remote) · [ホーム画面への追加と通知](GUIDE.ja.md#home-screen)

> **モバイル端末へのプッシュ通知には HTTPS 接続が必要です。** リモート表示はインターネットに公開せず、[Tailscale HTTPS](GUIDE.ja.md#tailscale) を有効にしてご利用ください。

---

非公式ツールです。ゲームのメモリには触れず、通信を受動的に読み取ります。

[問題を報告](https://github.com/mmk-project/mmk-app/issues) · [開発に参加](CONTRIBUTING.md) · [MIT](../LICENSE)
