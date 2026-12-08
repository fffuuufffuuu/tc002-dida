# TC002 固化安装与回退

适用于 [TC002 滴答清单联动改造](../README.md) 在 Ulanzi U-Clock TC002 上的持久安装。已验证的设备型号为 `Zkswe_SSD21X_SPINOR`，其 `mtd3` 是 8 MiB 的 `res` 分区。通过 Wi-Fi ADB 安装时，设备需要接上稳定电源。建议先按 [README 的临时写入方式](../README.md#方式一临时写入) 运行要安装的版本，确认屏幕、按键与各项功能，再制作固化包。

## 备份当前原厂版本

通过 `getprop ro.product.model` 和 `cat /proc/mtd` 确认型号与分区一致。将 `/dev/block/mtdblock3` **只读**复制到电脑，保留完整的 8,388,608 字节和校验值。可先在空间足够的 `/tmp` 创建临时副本，再用 `adb pull` 取回。读回时核对字节数，并与设备端校验值或第二次独立读取的结果比对。Wi-Fi 不稳定时可分块读取，备份不完整时先停在这一步。

把设备内置的 `/mnt/storage/update.img` 也单独保留一份。当前分区备份和内置镜像可能对应不同的原厂版本。备份与从中生成的镜像应保存在本地私有目录，例如项目下已加入 `.gitignore` 的 `.tools/firmware-check/`。

## 制作两个仅包含 `res` 的镜像

1. **同版本回退包**。在当前设备的原厂分区备份里读取 SquashFS 超级块的 `bytes_used` 字段，偏移量为 `0x28`，类型是小端 `uint64`。将备份裁到 `bytes_used` 向上对齐 4096 字节的长度，另存为 `res.tmp`，再用 FlyThings 的 `fsimg.exe` 封装。原始备份留作校验依据。
2. **自定义固化包**。解包这台机器自己的原厂 SquashFS，保留目录、文件、所有者和权限。保留 `/res/lib/libzkgui.so`，并复制原厂配置为 `/res/etc/EasyUI.stock.cfg`。把 `device/wifi-debug/lib/libzkgui.so` 放到 `/res/lib/libtc002-dida.so`，把 `device/wifi-debug/ui/` 中的界面和音频放到 `/res/tc002-ui/`。在原厂 `EasyUI.cfg` 的副本上设置以下字段，然后作为 `/res/etc/EasyUI.cfg` 打包。其它配置沿用原厂值。

```json
{
  "startupLibPath": "/res/lib/libtc002-dida.so",
  "resPath": "/res/tc002-ui/",
  "zkdebug": false
}
```

固化应用树用 FlyThings 附带的 `zkswe_mkimg.exe` 打包为 SquashFS，压缩方式为 XZ，块大小为 128 KiB。两份 `res.tmp` 各自在单独的目录封装，避免覆盖。`fsimg.exe` 和配套 DLL 可在 FlyThings IDE 编辑器插件 JAR 的 `bundle/bin/` 下找到。将 `$fsimg` 设为解出后 `fsimg.exe` 的绝对路径，保留同目录的配套 DLL，在各自包含 `res.tmp` 的目录中运行。 [FlyThings 镜像说明](https://github.com/UlanziTechnology/Ulanzi-U-Clock-TC002/blob/main/IDE使用说明/说明文档.md#制作升级镜像)

```powershell
& $fsimg -i res:res.tmp -o update.img -p 0x000606
```

写入前可用 `python tc002-update-img.py inspect update.img` 检查两份镜像。确认 Z21 SPI NOR 型号码为 `0xaa550606`，各自只含分区编号 `3`，负载大小在 8 MiB 以内，文件头 CRC32 和负载 MD5 均正确。用同一工具的 `unpack` 命令提取 SquashFS，复核回退镜像与备份的原厂资源内容相同，并核对固化镜像中的自定义库、配置、音频和原厂资源。 [镜像检查工具](https://github.com/atomicstack/tc002-customisation/blob/main/tc002-update-img.py) · [镜像封装和校验字段参考](https://github.com/atomicstack/tc002-customisation/blob/main/FIRMWARE.md#the-updateimg-container)

## 通过 Wi-Fi ADB 固化

以下步骤基于已实测的安装流程。若正在运行临时测试版，先正常重启设备清除临时包。将 `$tc` 换成设备的实际地址，`$image` 指向校验过的自定义固化镜像。设备的 `/data` 需要有足够空间，可先用 `adb -s $tc shell df /data` 检查。将镜像暂存在 `/data` 可避免中途重启清除镜像。以下步骤使用临时升级属性，内置恢复目录沿用设备原有设置。 [官方 ADB 固化说明](https://github.com/UlanziTechnology/Ulanzi-U-Clock-TC002/blob/main/IDE使用说明/说明文档.md#通过-adb-固化应用程序)

```powershell
$adb = '.tools/FlyThings/sdk/platform-tools/adb/adb.exe'
$tc = '192.0.2.10:5555'
$image = '.tools/firmware-check/tc002-dida-res-only.img'

& $adb connect $tc
$model = ((& $adb -s $tc shell 'getprop ro.product.model') -join '').Trim()
if ($LASTEXITCODE -ne 0 -or $model -ne 'Zkswe_SSD21X_SPINOR') { throw '请核对设备型号' }
$partitions = (& $adb -s $tc shell 'cat /proc/mtd') -join "`n"
if ($LASTEXITCODE -ne 0 -or $partitions -notmatch '(?m)^mtd3:\s+00800000\s+[0-9a-f]+\s+"res"\s*$') {
    throw '没有找到 8 MiB 的 mtd3 res 分区'
}
& $adb -s $tc shell 'test ! -e /tmp/EasyUI.cfg'
if ($LASTEXITCODE -ne 0) { throw '请先重启设备退出临时版' }
& $adb -s $tc shell 'test ! -e /data/tc002-upgrade/update.img && mkdir -p /data/tc002-upgrade'
if ($LASTEXITCODE -ne 0) { throw '暂存路径不可用或已有升级文件' }
& $adb -s $tc push $image /data/tc002-upgrade/update.img
if ($LASTEXITCODE -ne 0) { throw '上传失败' }
$proof = New-TemporaryFile
try {
    & $adb -s $tc pull /data/tc002-upgrade/update.img $proof.FullName
    if ($LASTEXITCODE -ne 0 -or (Get-FileHash $image).Hash -ne (Get-FileHash $proof.FullName).Hash) {
        throw '暂存镜像校验失败'
    }
} finally {
    Remove-Item -LiteralPath $proof.FullName
}

& $adb -s $tc shell 'setprop sys.zkupgrade.dir /data/tc002-upgrade'
if ($LASTEXITCODE -ne 0) { throw '无法设置升级目录' }
$upgradeDir = ((& $adb -s $tc shell 'getprop sys.zkupgrade.dir') -join '').Trim()
if ($LASTEXITCODE -ne 0 -or $upgradeDir -ne '/data/tc002-upgrade') { throw '升级目录校验失败' }
& $adb -s $tc shell 'setprop sys.zkupgrade.flag 255 && setprop ctl.restart zkswe'
```

刷写时屏幕可能短暂停在原画面，Wi-Fi ADB 也会断开。等待设备自行重启并重新连上。确认 `/res/etc/EasyUI.cfg` 指向 `/res/lib/libtc002-dida.so`，通过运行进程的 `/proc/<PID>/maps` 确认加载了这个库。再验证屏幕、按键、提示音和桥接。校验通过后删除本次暂存的 `/data/tc002-upgrade/update.img`。正常重启后，设备应从 `/res` 直接启动，无需上传临时包。

## 回退到原厂

- **回到本机备份时的版本**。如果 Wi-Fi ADB 仍可用，用上面的安装步骤写入同版本回退镜像。镜像内容已离线校验，实际回退流程还未演练。
- **使用内置恢复**。官方说明是按住 USB-C 旁的复位键再上电。设备内置镜像可能比当前原厂应用旧，恢复过程可能清除 Wi-Fi 等本机设置。 [Ulanzi 原厂恢复说明](https://github.com/UlanziTechnology/Ulanzi-U-Clock-TC002/blob/main/README_CN.md#5-恢复出厂固件) · [恢复机制实测参考](https://github.com/atomicstack/tc002-customisation/blob/main/FIRMWARE.md#zkdaemon-the-boot-check-and-the-reset-key)
