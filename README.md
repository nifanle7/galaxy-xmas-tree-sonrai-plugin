# 星河圣诞树插件（official.galaxy-xmas-tree）

Sonrai 播放样式插件：随音乐呼吸的 3D 粒子圣诞树。

![demo](image/demo1.jpg)

## 功能
- WebGL2 程序化生成粒子树，零外部资源（HDR + 泛光后期）
- 4.85 圈螺旋丝带树身 + 金色银河盘底座 + 独立 SDF 五角星 + 飘雪
- 缓慢旋转、随音乐振幅呼吸闪烁（无开场动画）
- 由宿主底部「播放/歌词」tab 驱动两种布局；歌词浮层与树整体居中
- 移动端 / 车机 / 省电自动降级

## 安装
Sonrai 设置 → 插件 → 上传本仓库 Release 的 zip，或在官方索引中一键安装。

## 来源署名
视觉与交互灵感来自开源项目 galaxy-christmas-tree（https://github.com/zwxll/galaxy-christmas-tree 作者抖音号 Vvxxx1223），针对其代码做了改造。

## 更新日志
见 [CHANGELOG.md](CHANGELOG.md)。

## 开发
打 `v<version>` tag 触发 CI 校验 manifest、打包 zip、发布 Release（Release 正文取 CHANGELOG 对应版本）。
