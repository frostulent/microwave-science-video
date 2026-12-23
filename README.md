**[简体中文](README.md)** | [English](README.en.md)

# 微波炉科普视频

**微波炉到底怎么加热食物** —— 一条 61.7 秒的竖屏 3D 剖面科普短视频，为 YouTube Shorts 和 TikTok 而做。

> **状态：返工中。** 本仓库是第一版成片及全部制作素材。正在做视觉精修：删掉出戏的「跳舞的螺旋」，微波改用波前涟漪进腔 + 反射叠加成驻波亮带，微观段用电场箭头翻转带水分子摆头，加热结果用热成像渐变（外橙内蓝），并提升精细度、原生分辨率渲染。所以仓库里的 MP4 是 v1，不一定是最终发布版。

![钩子关键帧](frames/kf-01-hook.png)

## v1 成片

- [`output/microwave-how-it-heats-web.mp4`](output/microwave-how-it-heats-web.mp4)（仓库内为 14.1 MB 压缩版；原版 26.8 MB 超 GitHub 网页上传 25 MB 上限，未入库）
- 1080 × 1920（9:16 竖屏）
- 61.67 秒
- 30 fps，H.264 视频 + AAC 音频
- 英文旁白：Emma 女声（`audio/narration-en-emma.mp3`）
- 烧录英文字幕，与旁白逐字同步

v1 的帧序列以 0.75× WebGL 倍率捕获、再合成到原生分辨率字幕之后，所以画面略软于原生渲染。返工版目标是原生 1080 × 1920 渲染。

## 五步制作流程

每一步先验收、再进下一步：脚本 → 配音 → 参考图 → 成片。

1. **选题与机制** —— 选一个熟悉但内部过程看不见的物件，这里是微波炉。钩子：「微波炉不是从里往外热的。」
2. **原理拆解与旁白** —— 把物理拆成一条连续因果链，再写五阶段英文短脚本。见 [`plan/script-en.md`](plan/script-en.md)（英中对照）；中文初稿与策划笔记也在 [`plan/`](plan/)。
3. **配音** —— 生成并对比多个旁白候选，英文版选定 Emma。候选与中文字幕时间轴在 [`audio/`](audio/)。
4. **参考图** —— 用五张 9:16 参考图锁定视觉语言：钩子、剖面导览、微波路径、加热机制、警告收束。五张预览版在 [`refs/preview/`](refs/preview/)；已有的全尺寸 Blender 渲染在 [`refs/`](refs/)。
5. **代码生成动画** —— 把机制重建成确定性 Three.js 时间轴，用 Playwright 逐帧捕获，查关键帧，再用 FFmpeg 合成旁白。源码在 [`project/video/`](project/video/)，质检关键帧在 [`frames/`](frames/)。

## 仓库结构

```text
.
├── plan/                    # 中英文脚本、策划 brief、参考图规格
├── audio/                   # 选定旁白、配音候选、字幕时间轴
├── refs/
│   ├── preview/             # 五张已批准的预览参考图
│   └── ref-*.png            # 已有的全尺寸 Blender 参考渲染
├── frames/                  # 11 张时间轴质检关键帧 + 验证图
├── project/
│   ├── build_refs.py        # Blender 程序化参考图构建/渲染
│   ├── microwave_refs.blend # 参考图 Blender 场景
│   └── video/
│       ├── index.html       # 1080×1920 视口、字幕、Three.js import map
│       ├── render.py        # Playwright 确定性逐帧捕获
│       ├── package.json     # Three.js 依赖
│       └── src/             # 场景、时间轴、着色器、纹理、入口
└── output/
    └── microwave-how-it-heats-web.mp4   # v1 成片压缩版
```

以下生成中间物故意不入库：

- `frames_seq/` —— 约 1,850 张捕获的 JPEG 帧
- `project/video/node_modules/` —— 由 `package.json` 安装
- `project/microwave_refs.blend1` —— Blender 备份副本

## 本地渲染

### 依赖

- Node.js 和 npm
- Python 3
- Playwright（Python 版）及其 Chromium 浏览器
- FFmpeg
- Blender 4.2.9 LTS（仅重建参考图时需要）

安装网页与捕获依赖：

```bash
cd project/video
npm install
python -m pip install playwright
python -m playwright install chromium
cd ../..
```

### 浏览器预览

用 HTTP 服务视频项目，ES 模块和 import map 才能正确加载：

```bash
cd project/video
python -m http.server 8000
```

然后桌面浏览器打开 `http://localhost:8000/`。页面暴露 `window.renderAt(tSeconds)` 做确定性定位。

### 捕获质检关键帧

在仓库根目录执行：

```bash
python project/video/render.py --mode keyframes --scale 1 --aa 1
```

11 张质检图写到 `frames/`。

### 捕获全帧序列

原生分辨率捕获：

```bash
python project/video/render.py \
  --mode full \
  --fps 30 \
  --workers 4 \
  --scale 1 \
  --aa 1 \
  --format jpeg \
  --quality 95 \
  --skip-existing
```

帧写到 `frames_seq/frame_00000.jpg`、`frame_00001.jpg` 依次类推。

入库的捕获脚本故意用 SwiftShader 启动 Chromium 做确定性 CPU 渲染：可移植但慢。本地有独显时浏览器预览通常快得多；若改捕获启动器用 GPU，全量序列前先复查关键帧和字幕时序。

更快的草稿版（v1 的做法）：

```bash
python project/video/render.py \
  --mode full \
  --fps 30 \
  --workers 1 \
  --scale 0.75 \
  --aa 0 \
  --format jpeg \
  --quality 95 \
  --skip-existing
```

### FFmpeg 合成视频与旁白

在仓库根目录执行：

```bash
ffmpeg \
  -framerate 30 \
  -i frames_seq/frame_%05d.jpg \
  -i audio/narration-en-emma.mp3 \
  -c:v libx264 \
  -pix_fmt yuv420p \
  -crf 18 \
  -preset medium \
  -c:a aac \
  -b:a 192k \
  -shortest \
  -movflags +faststart \
  output/microwave-how-it-heats.mp4
```

### 重建 Blender 参考图

预览渲染：

```bash
blender -b --python project/build_refs.py -- --mode preview
```

全尺寸渲染：

```bash
blender -b --python project/build_refs.py -- --mode final
```

只渲选定镜头，例如第 1 和第 4 张：

```bash
blender -b --python project/build_refs.py -- --mode preview --shots 1,4
```

## 科学红线

- 2.45 GHz **不**宣称是水的共振频率。
- 转盘**不**消除驻波；它带食物穿过强区和弱区。
- 微波在典型食物里只穿透几厘米；中心主要靠热传导升温。
- 金属反射微波，打火/拉弧只出现在叉齿这类尖端。
- 磁控管和波导始终在剖面右侧。
- 英文旁白语法和字幕措辞已逐句核对，这条视频同时当英语学习材料用。

## 建议发布文案

**YouTube Shorts**（标题）

```text
Your microwave doesn't heat food inside out #shorts #science #howitworks
```

中文对照：你的微波炉不是从里往外加热食物的。

**TikTok**（文案）

```text
Your microwave doesn't heat inside out 👀 It makes water molecules dance. #science #howitworks #microwave #learnontiktok
```

中文对照：你的微波炉不是从里往外热的 👀 它是让水分子跳舞。

## 许可证

尚未选定许可证。
