# MMK quick guide

**Only the Windows PC game client is supported.** Use your mobile device for remote viewing and alerts. Mobile gameplay cannot be captured.

[← README](../README.md) · **English** · [正體中文](GUIDE.zh-TW.md) · [日本語](GUIDE.ja.md)

<a id="start"></a>

## Get started

1. Install [Npcap][npcap] on 64-bit Windows 10 or 11. Run [MMK.exe][release] while online.
2. Enter the game world. Look for **Capturing** in the lower left.
3. Attack an enemy in a dungeon and open **Live combat**.

<table>
  <thead><tr><th width="86">Task</th><th>Steps</th></tr></thead>
  <tbody>
    <tr><td>Field</td><td>Settings → Combat → Record field fights</td></tr>
    <tr><td>DPS</td><td>Combat analysis → Trend → Select players and drag across the chart</td></tr>
    <tr><td>Replay</td><td>Current fight → Fight history → Select a fight → Play</td></tr>
    <tr><td>Overlay</td><td>Settings → Overlay → Damage ranking → Save → Adjust → Pin</td></tr>
  </tbody>
</table>

<a id="remote"></a>

## Remote view

1. Connect both devices to the same private network. Keep the PC awake and MMK running.
2. On the PC, go to **Settings → Remote view**, enable it and save.
3. Choose **Open on mobile device**. Scan the local network QR code.

> **Keep the QR code and link private.** Both contain an access key. If exposed, select **Regenerate → Save**. Avoid public port forwarding.

<a id="tailscale"></a>

## Tailscale and HTTPS

1. Enable [remote view](#remote). [Install Tailscale][install] on both devices and sign in with the same account.
2. Choose **Open on mobile device → Tailscale**. Scan the code to connect away from home.

**HTTPS for push and screen wake lock**

- In [DNS settings][dns], turn on MagicDNS. Under **HTTPS Certificates**, select **Enable HTTPS**. The PC name appears in [public certificate logs][cert].
- On your PC, go to **Settings → Remote view → Tailscale secure connection → Enable → Save**. Scan the new `https://` code.

<a id="home-screen"></a>

## Home screen and alerts

> **Push notifications on mobile devices require HTTPS.** We recommend enabling and using [Tailscale HTTPS](#tailscale). Avoid exposing remote view to the public internet.

| Device | After opening the HTTPS link |
| --- | --- |
| [iPhone][ios] | Safari → Share → Add to Home Screen → Open as Web App → Add |
| [Android][android] | Chrome → ⋮ → Install and create shortcut → Install or Create shortcut |

1. **Mobile device**　Open MMK from the home screen. In **Settings → Notifications**, turn on push and allow notifications. iPhone requires [iOS 16.4 or later][push].
2. **PC**　Go to **Settings → Notifications**. Enable notifications, select **Mobile push** for each alert and save.

<a id="help"></a>

## Troubleshooting

- **No game traffic?** Enter the game world. Go to **Settings → Capture → Test**, select the active adapter and save.
- **Cannot connect?** Keep the PC awake and avoid guest Wi-Fi. Scan again if asked for a key.
- **No alerts?** Check for HTTPS and try **Settings → Notifications → Test push** on your mobile device.

[npcap]: https://npcap.com/#download
[release]: https://github.com/mmk-project/mmk-app/releases/latest
[install]: https://tailscale.com/kb/1017/install
[dns]: https://console.tailscale.com/admin/dns
[cert]: https://tailscale.com/kb/1153/enabling-https
[ios]: https://support.apple.com/guide/iphone/iphea86e5236/ios
[android]: https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=en
[push]: https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
