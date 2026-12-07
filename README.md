# TC002 滴答清单联动改造

面向 **Ulanzi 优篮子 U-Clock TC002** 的六页桌面时钟应用，附带可离线打开的浏览器模拟器。它把日期天气、番茄钟、倒计时、秒表和像素画廊放在同一块点阵屏上，也能通过 Windows 桥接显示 Codex 工作状态、上传自选画廊和同步滴答清单专注记录。

![TC002 模拟器的时钟天气页、实体按键和模拟面板](docs/screenshots/simulator-home.png)

上图及下方截图均来自浏览器模拟器。天气、Codex 灯色和滴答清单回执使用示例数据。

## 硬件与运行方式

适配 **Ulanzi U-Clock TC002** 的 FlyThings Z21 平台、52 × 16 RGB 点阵、可旋转并按下的旋钮、三个独立按键和内置喇叭。页面占用左侧 46 列，右侧通常显示 Codex 状态灯，在设置页切换为竖向电池。浏览器模拟器可在无设备时独立使用。 [Ulanzi 官方硬件与开发说明](https://github.com/UlanziTechnology/Ulanzi-U-Clock-TC002/blob/main/README_CN.md)

真机应用在设备上运行。应用启动后，时钟、各计时器、已上传画廊和设置均可脱离电脑操作。Windows 桥接提供天气、Codex 状态、网页上传和滴答清单同步。当前验证的真机方式是 **Wi-Fi ADB 临时调试**，文件放在 `/tmp`，整机重启后需要重新加载。

## 六个界面

| 界面 | 显示与操作 |
| --- | --- |
| 日期时间与天气 | 真机读取 TC002 系统钟并按 UTC+8 显示。右侧天气区显示温度和天气图标。桥接默认取上海天气，约每 15 分钟刷新，缓存超过 1 小时显示 `OLD`。模拟器使用电脑本地时间，可切换示例天气、过期缓存和无数据。 |
| 番茄钟 | 短按启动 25 分钟专注。到点播放提示音，并在 `BREAK?` 下累计超时 `+MM:SS`。短按保存实际专注时长并开始 5 分钟休息。长按切换到 `END? --:--`，此时短按结束，长按或等待 5 秒返回 `BREAK?`。专注未满 25 分钟提前退出时不会创建专注记录。 |
| 倒计时 | 短按旋钮选择时、分、秒，转动调整，长按开始。运行中短按暂停或继续，长按退出并恢复预设。归零后循环响铃，按键可消音，最多响 5 分钟。 |
| 秒表 | 短按开始、暂停或继续。暂停后长按归零，显示上限为 `99:59:59`。 |
| 像素画廊 | 默认每 8 秒自动轮播。短按旋钮固定当前作品，再短按恢复轮播，屏幕短暂显示对应图标。旋转可手动换图。内置日落山脊、游鱼动图、月下群山，浏览器还提供全宽示例「海边落日」。 |
| 设置 | 转动选择音量或亮度，短按进入或退出调节。音量为 0–10 档，0 档静音，亮度为 1–10 档。右侧竖向电池从底部填充以显示设备电量。50% 起为绿色，20% 至 49% 为黄色，低于 20% 为红色，0% 时留空。读数不可用时显示横线，模拟器使用 75% 示例电量。 |

| 番茄钟 · 专注超时 | 倒计时 · 调整预设 |
| --- | --- |
| ![番茄钟 BREAK 与超时显示](docs/screenshots/pomodoro.png) | ![倒计时与选中字段](docs/screenshots/countdown.png) |
| **秒表 · 暂停** | **像素画廊 · 自动轮播** |
| ![秒表暂停画面](docs/screenshots/stopwatch.png) | ![自动轮播时的海边落日点阵画面](docs/screenshots/pixel-gallery.png) |

![设置页的音量调节与竖向电池](docs/screenshots/settings.png)

真机在连续 2 小时没有按键、旋钮或 Codex Hook 活动后熄屏。任意设备输入或收到新的 Hook 活动可唤醒，计时在待机期间继续。

## 使用浏览器模拟器

1. 获取仓库文件，在 Edge 或 Chrome 中打开 [index.html](index.html)。将 HTML、JavaScript、CSS 和 `tomato-10x11.svg` 保持在同一目录。
2. 用页面上的旋钮和三枚按键操作，也可以按键盘 `←` / `→` 翻页，`↓` / `↑` 转动旋钮，按住再松开空格来模拟按下旋钮。长按阈值为 700 毫秒，中键用于停止倒计时响铃。
3. 在「模拟面板」切换天气、Codex 状态和滴答回执。用 `＋1 秒`、`＋1 分钟` 或 `＋25 分钟` 推进所有模拟计时，便于验证到点、超时和轮播。

模拟器的点阵画廊与真机使用同一套播放规则。刷新模拟器后，画廊以自动轮播模式启动。

### 导入、裁切和排序像素画

- 导入 PNG、JPEG 或 WebP，选择「整图等比」保留完整画面，或选「截取局部」，拖动裁切框并调整放大倍率。
- 浏览器将选区转换为 **46 × 16、最多 16 色**的像素画。命名保存后，原页面可直接预览。图库和顺序保存在当前浏览器。
- 拖动卡片的六点手柄排序，也可以聚焦手柄后按方向键。垃圾桶用于从当前浏览器删除作品。
- 桥接运行时，打开[本机上传页面](http://127.0.0.1:18742/#gallery-controls)。勾选要保留的作品，再点「上传所选」。每批最多包含 24 幅自定义作品，TC002 以卡片顺序保存并播放上传清单。显示「TC002 已确认保存」后即完成。

![模拟器画廊管理，包含导入入口、作品卡片、排序和删除按钮](docs/screenshots/gallery-manager.png)

## 终端与 Windows 桥接

| 功能 | 运行条件与行为 |
| --- | --- |
| 上海天气 | 由 Windows 桥接请求 Open-Meteo，向设备传送温度、天气码和采样时间。 [Open-Meteo 数据许可](https://open-meteo.com/en/license) |
| Codex 状态灯 | 红灯呼吸表示执行中，黄灯闪烁提示审批或明确等待用户，绿灯表示已就绪，15 分钟后转暗。无有效心跳或无受监控会话时熄灯。`PermissionRequest` 在自动审核分流前触发，对应工具回执到达后恢复红灯。使用已信任的 Codex Hooks，文档见下方。 |
| 滴答清单专注记录 | 确认开始休息或结束后，设备把实际专注时长（含超时）写入队列。Windows 通过 DIDA CLI 同步，以会话 ID 去重。网络恢复后可处理待传记录。同步的是专注记录，设备独立进行计时。 |

### 启动桥接器

将 TC002 和 Windows 电脑连入同一可信局域网，并按官方说明开启 Wi-Fi ADB 调试。桥接使用 Python 3.12 和 FlyThings 安装目录内的 ADB，网页服务仅监听本机。以下地址为文档示例，使用时替换为设备地址。

```powershell
$env:TC002_ADB_TARGET = '192.0.2.10:5555'
python bridge/run.py
```

如需给登录时运行的任务长期设置地址，可以把同一个 `IP:端口` 保存到 `.tools/bridge-state/target.txt`，桥接启动时读取。日志状态见 `.tools/bridge-state/status.json`。

- **Codex**。按 [Codex Hooks 指南](https://learn.chatgpt.com/docs/hooks)，为 `SessionStart`、`SessionEnd`、`UserPromptSubmit`、`PreToolUse`、`PostToolUse`、`PermissionRequest`、`Stop` 和 `Interrupt` 配置命令 Hook，命令为 `python -B "<项目绝对路径>/bridge/hook.py"`。在 `/hooks` 中检查并信任这些命令。桥接只保留状态、时间及用于关联的标识或摘要，快照不包含提示词或工具参数。
- **滴答清单（可选）**。在 Windows 安装 Node.js 和 npm，按 [DIDA CLI 说明](https://help.dida365.com/articles/7464976698707017728)登录自己的帐号。项目验证的 CLI 版本是 `0.1.16`。

```powershell
npm install --prefix .tools/dida @suibiji/dida-cli@0.1.16
node .tools/dida/node_modules/@suibiji/dida-cli/dist/index.js auth login
```

## 构建并临时加载到 TC002

硬件构建需要 **Windows、FlyThings IDE 与 Z21 工具链、Python 3.12、FFmpeg**。源码、构建脚本和浏览器模拟器在本仓库中。FlyThings 安装包和 QuickJS 通过官方渠道获取。

1. 按 [官方开发指南](https://github.com/UlanziTechnology/Ulanzi-U-Clock-TC002/blob/main/README_CN.md#快速开始开发)安装 FlyThings 至 `.tools/FlyThings`，安装 Z21 工具链，并先编译一次官方 `Z21_TC002_Demo` 以取得依赖。确认 `ffmpeg` 已加入 `PATH`。
2. 获取源依赖。设备应用以 Ulanzi 示例提交 `677a3aa89784bcb0b3e5ffa6db954efa0ce880de` 和 QuickJS `2024-01-13` 构建。

```powershell
New-Item -ItemType Directory -Force vendor | Out-Null
git clone https://github.com/UlanziTechnology/Ulanzi-U-Clock-TC002.git vendor/Ulanzi-U-Clock-TC002
git -C vendor/Ulanzi-U-Clock-TC002 checkout --detach 677a3aa89784bcb0b3e5ffa6db954efa0ce880de
curl.exe --fail --location https://bellard.org/quickjs/quickjs-2024-01-13.tar.xz -o vendor/quickjs-2024-01-13.tar.xz
tar.exe -xf vendor/quickjs-2024-01-13.tar.xz -C vendor
python device/build.py
```

3. 构建完成后，`device/wifi-debug/` 下包含 `EasyUI.cfg`、设备库和资源。通过 Wi-Fi ADB 将它们加载到 `/tmp` 后再启动调试版。下面的命令用于 TC002，设备地址需替换。

```powershell
$adb = '.tools/FlyThings/sdk/platform-tools/adb/adb.exe'
$tc = '192.0.2.10:5555'
& $adb connect $tc
& $adb -s $tc get-state
& $adb -s $tc shell 'mkdir -p /tmp/font /tmp/tr'
foreach ($dir in @('lib', 'ui')) {
    & $adb -s $tc push "device/wifi-debug/$dir" /tmp/
    if ($LASTEXITCODE -ne 0) { throw "上传 $dir 失败" }
}
& $adb -s $tc push device/wifi-debug/EasyUI.cfg /tmp/EasyUI.cfg
if ($LASTEXITCODE -eq 0) { & $adb -s $tc shell 'setprop ctl.restart zkswe' }
```

Wi-Fi 调试只适用于相应的官方开发模式。设备重启后会清空临时文件。桥接器和 ADB 保持在本机或可信局域网内使用。

## 源码、测试与授权

- [core.js](core.js) 和 [display.js](display.js) 提供真机与模拟器共用的计时、交互和 52 × 16 点阵绘制。
- [device/](device/) 通过 QuickJS 运行共用代码，用 FlyThings SDK 接入真机输入、显示、存储和音频。
- [bridge/](bridge/) 运行 Windows 桥接、处理 Codex Hooks 并提供本机上传页面。
- [gallery.js](gallery.js) 和 [image-import.js](image-import.js) 提供浏览器画廊、排序、裁切和像素转换。

```powershell
node --test core.test.js device/runtime.test.js
python -m unittest discover -s bridge -v
```

设备应用基于 Ulanzi 官方示例开发。上游许可证、第三方工具和数据来源见[第三方组件声明](THIRD_PARTY_NOTICES.md)。
