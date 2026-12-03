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
| `export.py` | `site/public/models/story.glb` | 滚动故事板：一个场景，每节一个动画片段，标签锚点，第 1 节潜入的两级（`build_micro.py`，见下文）。不带相机。 |
| `render_stills.py` | `site/public/stills/s1.webp` 到 `s6.webp` | 每节一张 L0 静帧，1280 × 720。皮肤用 `tissue.py` 的节点图，针用 `finish.py` 的节点图。 |
| `bake_textures.py` | `site/public/textures/*.webp`、`shared/tissue_textures.json`、`shared/needle_textures.json` | 皮肤三组贴图和针的五组表面，见下文「皮肤贴图」「针的表面」。 |
| `preview_story.py` | 命令行给的目录 | 用网站的相机渲染故事板的几帧，低分辨率，只看构图和时间。 |

`export.py` 把 `params.json` 的 SHA-256 写进每个 GLB 的 `asset.extras.paramsHash`。网站构建时比对这个值。改了参数没有重新导出，构建会失败。

## 运镜

故事板的相机写在 `shared/story_shots.json`，网页直接读。`shots.py` 按网页的方式采样，`preview_story.py` 用它摆相机：

```bash
python blender/scripts/preview_story.py /tmp/preview s1,s4 0,50,100
```

改镜头只改 JSON，不用重新导出 GLB。

同一个文件的 `lights` 写每节的灯光关键帧：主光和轮廓光是绕相机目标的方位角、仰角和亮度，补光只有亮度，`focus` 收窄主光的光锥。这部分只有网页用，`shots.py` 和预览只读相机。

网页在动画片段之上还加了一层效果（`site/src/scene/effects.ts`）：第 1 节药膏落下和角质层亮起，第 2 节成分顺着针流下，第 3 节四种针的递送过程，第 6 节的半透明示意和四个设想。它们不在 GLB 里，改了不用重新导出。

片段给物体打的是绝对位置。几个小网格合并成一个物体时（例如第 1 节的药物颗粒），先对每个小网格应用位置，让合并后的原点留在世界原点，否则整组颗粒会按第一个小网格的位置偏出去。

## 第 1 节的潜入

`build_micro.py` 建第 1 节切面下面的两级，`build_story.py` 把它们和故事板一起导出。两级都是示意，彼此不按比例。

- `micro_wall`（第 1 级）：立在切面上、跟着斑块表面弯曲的角质层砖墙，宽 0.14 毫米。砖是错缝砌的角质细胞，灰浆是一整块细胞间脂质的底板，药物分子停在药膏里。`route` 属性是药物从药膏沿灰浆绕到活性表皮的拐点。灰浆有 UV，v 按砖的行数计、缝中间是 0.5；`lamellae` 属性是第 2 级各层双层头部在 v 上的位置和颜色，网页画成重复的贴图，推近时看得出和第 2 级对齐。
- `micro_bilayers`（第 2 级）：放在路线经过的一条横缝里，按纳米建模，缩放到双层所在的 20 纳米正好填满第 1 级的灰浆缝（0.4 微米）。有上下两块角质细胞包膜和角蛋白纤维、一块暗底（`micro_ground` 材质，网页画成压暗身后画面的一层）、三类脂质和三种移动分子的模板（`template` 属性，网页隐藏模板、按 `instances` 摆实例），`lanes` 是分子移动的高度和深度。
- 每级空物体的属性：`micro`（层级）、`clip`（所属片段）、`resolve`（相机从多远到多近淡入，毫米）、`cover`（可选，相机在这个距离以内时这一级填满画面）。属性的完整说明在 `build_micro.py` 开头。
- 脂质约 1900 个，每个约 200 个三角面。模板变细会直接乘上实例数，改之前先算三角面（`设计/网站设计决策.md` 第 9 节的预算是同屏 50 万）。

导出时会打印两级在场景里的位置：

```
micro_wall at [0.350000, 0.000000, 0.384361]
micro_bilayers at [0.351142, 0.000000, 0.381872]
```

`shared/story_shots.json` 里第 1 节潜入的镜头对准这两个点。改了 `DIVE_X`、层厚或砖的排列，要按新打印的位置改镜头的目标。

## 皮肤贴图

`tissue.py` 用着色器节点图生成三种可平铺的皮肤纹理，单位都是毫米：

- 表面（4 × 4 毫米一块）：三组相隔 60° 的主皮沟围成三角和菱形，组内有断续的细沟，主沟交叉处有毛孔，干燥处有翘起的角质鳞片。
- 鳞屑（4 × 4 毫米）：斑块上的银白鳞屑，碎成翘起的薄片，有裂缝、层叠台阶和脱落后的小坑。另出一张覆盖度，让网页在斑块边缘把鳞屑减薄。
- 切面（沿切口 4 毫米，向下 1.8 毫米，只沿切口重复；更深的切口从 0.6 毫米往下镜像重复网状层）：按到局部皮肤表面的深度排出角质层薄片、活性表皮细胞和色素基底层、表皮突和真皮乳头、乳头层细纤维、网状层胶原束和少量血管。层厚取自 `params.json`。

`bake_textures.py` 把每张图用 Cycles 烘焙两次，一次颜色，一次（粗糙度、高度、覆盖度），法线由高度差分得到：

```bash
python blender/scripts/bake_textures.py                         # 全尺寸，CPU 上约两分钟
TEXTURES_PREVIEW=1 python blender/scripts/bake_textures.py      # 256 像素预览，写到 /tmp/tissue-preview
TEXTURES_ONLY=section python blender/scripts/bake_textures.py   # 只烘一组，清单里其他组保留
```

颜色图 alpha 存粗糙度，法线图（OpenGL 方向）alpha 存鳞屑覆盖度。清单 `shared/tissue_textures.json` 记录每块的毫米尺寸、`params.json` 哈希和 `tissue.LOOK`：切面按深度变暗的程度、斑块边缘的红晕、鳞屑减薄的位置、顶面和切面的过渡。网页着色器和 `tissue.skin_material()` 都读这组值，所以网页和静帧的皮肤一致。

网页不用 UV：朝上的面按模型平面坐标取表面和鳞屑，其他面是切口，按沿切口的坐标和每个顶点的「表面以下深度」取切面。`build_skin.py` 给每层写 `skin_depth` 属性，静帧的材质读它；网页在加载时自己算。改了层厚要重新烘焙切面，`npm run check` 会比对哈希。

## 针的表面

`finish.py` 用同样的节点工具生成五种针的表面，单位是毫米，细节尺寸照真实工艺：

- 钢针侧面：沿针身的细磨痕，几微米一道，向针尖收拢；夹着几道深划痕和稀疏的抛光坑。
- 钢针切面：抛光后轻腐蚀，露出约 20 微米的奥氏体晶粒和退火孪晶，带一点研磨划痕。
- 聚合物侧面：模具从机加工母模上复制下来的车削环纹、轻微起伏、透明基体里的小气泡和杂点。
- 聚合物切面：锯开后的磨砂面，锯痕和被切开的浅气泡坑。
- 涂层：干燥的药膜，时有时无的干燥环纹、颗粒结皮和不均匀的厚度。

侧面一块绕针一圈（0.6 毫米）、沿针 1 毫米，只在绕针方向重复；切面一块 1 × 1 毫米，不重复。没有针长过 1 毫米或宽过 1 毫米。`bake_textures.py` 一起烘焙，每组两张：

- `needle-<名>-detail.webp`：灰度是色调的一半（乘在材质颜色上，1 不变），线性存储；alpha 是粗糙度。
- `needle-<名>-normal.webp`：切线空间法线。

清单是 `shared/needle_textures.json`。网页同样不用 UV：侧面按绕针轴的角度和离针根的距离取图，接缝处用两份角度坐标里平滑的那份求导，所以没有接缝；切面（过轴线的平面，法线朝横向）按离轴线的偏移和离针根的距离取图。钢针侧面总是全金属，材质的金属度只用在切面上。`render_stills.py` 用 `finish.needle_material()` 在物体坐标上铺同样的图案，所以网页和静帧的针一致；`build_story.py` 和 `export.py` 导出的仍是素材质，网页加载时再铺。

五组贴图共约 2 MB（WebP），在显存里解成 RGBA8，十张 1024² 含 mipmap 约 53 MB。原计划用 KTX2 在显存里保持压缩，但本环境不允许运行下载的 KTX 工具，先用 WebP。

## 形状键

形状键的基形取每个范围的最小值。`length` 键是最长的针，`tip` 键是最钝的针尖。权重 = (目标值 − 最小值) / (最大值 − 最小值)。导出时的默认权重对应 `params.json` 里的 `value`。

## 手工雕刻的文件

皮肤和鳞屑改成了程序化贴图，目前没有手工雕刻的文件。以后如果有，`.blend` 放在 `blender/` 下，由 Git LFS 管理。网页不直接读 `.blend`。GitHub Pages 不提供 LFS 文件，所以导出的 `.glb`、贴图和静帧按普通文件提交。

## 静帧里的取值

第 4 节静帧用最短的针和 0.9 毫米针距，第 5 节用 3 毫米半径的曲面。这些值都在参数范围内，用来让「边缘悬空」看得出来。图注写明示意，未按比例。
