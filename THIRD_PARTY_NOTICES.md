# 第三方组件与数据

| 组件 | 在本项目中的用途与授权 |
| --- | --- |
| Ulanzi TC002 Z21 示例工程 | 设备端基于官方示例工程构建。上游主体代码采用 GPL-3.0-or-later，具体条款见 [GPL v3 全文](licenses/GPL-3.0.txt)。上游附带的 BlueZ、TomThumb 字体、测试资源等各自适用其声明。 [Ulanzi 第三方声明](https://github.com/UlanziTechnology/Ulanzi-U-Clock-TC002/blob/677a3aa89784bcb0b3e5ffa6db954efa0ce880de/THIRD_PARTY_NOTICES.md) |
| FlyThings IDE、Z21 SDK、ADB 与平台依赖 | 由用户从官方安装渠道获取。SDK 及编译依赖的条款以对应提供方为准。 [FlyThings](https://www.flythings.cn/) · [Ulanzi 开发指南](https://github.com/UlanziTechnology/Ulanzi-U-Clock-TC002/blob/main/README_CN.md#快速开始开发) |
| QuickJS 2024-01-13 | 设备端构建时链接的 JavaScript 引擎，采用 MIT 许可证。版权所有者为 Fabrice Bellard 和 Charlie Gordon。 [QuickJS](https://bellard.org/quickjs/) |
| FFmpeg | 本机 MP3 提示音由构建脚本生成，编码使用本机安装的 FFmpeg。FFmpeg 的适用条款取决于所装版本的构建选项。 [FFmpeg 许可说明](https://ffmpeg.org/legal.html) |
| `@suibiji/dida-cli` 0.1.16 | 可选的滴答清单专注记录同步工具，npm 包声明为 MIT。通过 npm 单独安装，并使用本人账号授权。 [DIDA CLI](https://help.dida365.com/articles/7464976698707017728) |
| Open-Meteo | 真机天气来源。桥接提取温度和天气码，并将天气码映射为点阵图标。数据采用 CC BY 4.0，免费 API 的使用另受服务条款约束。 [数据许可](https://open-meteo.com/en/license) · [服务条款](https://open-meteo.com/en/terms) |

FlyThings 工具链、QuickJS 源码、DIDA CLI、生成的 ARM 二进制和原厂固件均由各自的提供方或本地构建获取。本项目新增文件的对外授权由项目作者另行确定。
