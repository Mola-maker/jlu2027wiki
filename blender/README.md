# Blender 脚本

所有尺寸来自 `shared/params.json`。Blender 和网页都按 1 单位 = 1 毫米。参数文件存微米。

## 运行

可以用 Blender 本体，也可以用 `bpy` Python 模块。两种写法等价。

```bash
# Blender 本体
blender -b -P blender/scripts/export.py
blender -b -P blender/scripts/render_stills.py
blender -b -P blender/scripts/render_stills.py -- s4      # 只渲第 4 节

# bpy 模块（bpy 5.3 需要 Python 3.13）
python -m pip install bpy==5.3.0
python blender/scripts/export.py
STILLS_PREVIEW=1 python blender/scripts/render_stills.py  # 低分辨率预览
```

在仓库根目录运行。

## 产出

| 脚本 | 写到哪里 | 内容 |
| --- | --- | --- |
| `export.py` | `site/public/models/needles.glb` | 四种针、各自的断尖版本、涂层壳体。完整的针带 `length` 和 `tip` 两个形状键。 |
| `export.py` | `site/public/models/skin.glb` | 角质层、活性表皮、真皮三层，斑块，药膏，网格加密的背衬。 |
| `export.py` | `site/public/models/story.glb` | 滚动故事板：一个场景，每节一个动画片段，标签锚点。不带相机。 |
| `render_stills.py` | `site/public/stills/s1.webp` 到 `s6.webp` | 每节一张 L0 静帧，1280 × 720。 |
| `preview_story.py` | 命令行给的目录 | 用网站的相机渲染故事板的几帧，低分辨率，只看构图和时间。 |

`export.py` 把 `params.json` 的 SHA-256 写进每个 GLB 的 `asset.extras.paramsHash`。网站构建时比对这个值。改了参数没有重新导出，构建会失败。

## 运镜

故事板的相机写在 `shared/story_shots.json`，网页直接读。`shots.py` 按网页的方式采样，`preview_story.py` 用它摆相机：

```bash
python blender/scripts/preview_story.py /tmp/preview s1,s4 0,50,100
```

改镜头只改 JSON，不用重新导出 GLB。

## 形状键

形状键的基形取每个范围的最小值。`length` 键是最长的针，`tip` 键是最钝的针尖。权重 = (目标值 − 最小值) / (最大值 − 最小值)。导出时的默认权重对应 `params.json` 里的 `value`。

## 手工雕刻的文件

手工雕刻的 `.blend` 放在 `blender/` 下，由 Git LFS 管理。网页不直接读 `.blend`。GitHub Pages 不提供 LFS 文件，所以导出的 `.glb` 和静帧按普通文件提交。

## 静帧里的取值

第 4 节静帧用最短的针和 0.9 毫米针距，第 5 节用 3 毫米半径的曲面。这些值都在参数范围内，用来让「边缘悬空」看得出来。图注写明示意，未按比例。
