# JLU-NBBMS 2027 Wiki 组申请材料

这份目录服务一个目标。你要申请进入 2027 iGEM JLU-NBBMS 的 Wiki 组。这里只整理你给出的四份原文，不代替报名表里的个人经历。

知识库记录原文里的事实，每条都能回到一份来源。任务表单按日期列出要交的东西。网页的设计决定在 `设计/网站设计决策.md`，正文层（L0）在 `site/`。12 月 7 日到 12 月 12 日只有几天，草稿可以在初审结果出来前开始。未入围就停。

整理完成于 2026-12-02。报名表截止是 12 月 6 日 18:00。面向非专业读者的微针网页，是初审通过后的考核作品，和最终版面试 PPT 的附件一起，在 12 月 12 日 23:59 前提交。

## 先读哪一份

按这个顺序使用。

1. 做申请时打开 `任务表单/wiki组任务表.md`。
2. 填表规则和 Wiki 评分点查 `知识库/01-招新与报名.md`。
3. 写网页内容时查 `知识库/02-微针知识.md`。只使用里面已注明来源的句子。
4. 想把仿真图放进网页之前，先读 `知识库/03-仿真图素材.md`。

## 原文位置

文本是从原文抽出的，供核对。抽文本会丢掉版式。四份原件的副本在 `sources/originals/`。

| 用途 | 原文件 | 抽出的文本 |
| --- | --- | --- |
| 报名栏和提交方式 | `/home/why/下载/2027iGEM JLU-NBBMS报名申请表.docx` | `sources/text/报名表.txt` |
| 时间、组别要求和 Wiki 考核 | `/home/why/下载/JLU-NBBMS 2027 招新遴选标准 .pdf` | `sources/text/遴选标准.txt` |
| 微针原理、案例和文献线索 | `/home/why/下载/微针技术与应用简介 学生版.pdf` | `sources/text/微针简介.txt` |
| Software 组给定的 24 张仿真图 | `/home/why/下载/Software_微针阵列三维仿真图.zip` | `sources/zip/Software_微针阵列三维仿真图/` |

压缩包已全部解开。其中 128 个文件。`unzip -l` 的 134 条记录里，另外 6 条是目录。

## 核对

在这个目录运行：

```bash
python3 scripts/check_kb.py
```

脚本核对三件事。解开的文件是 128 个。24 张图的条件名和 `dataset_manifest.csv` 里的数量一致。知识库和任务表里仍能找到清单上的那些句子，四种针的表仍是实心、涂层、可溶、中空四行。`PASS` 只表示这三件事成立，不表示每一句都和 PDF 逐字相同。

## 网站

网站在 `site/`，Blender 脚本在 `blender/`，两边共用的尺寸在 `shared/params.json`。设计依据见 `设计/网站设计决策.md`。

在 `site/` 目录运行：

```bash
npm ci
npm run dev        # 本地开发
npm run check      # 内容检查和模型哈希检查
npm test           # 单元测试
npm run build      # 检查、类型检查、打包到 dist/
npm run e2e        # Playwright 冒烟测试，先 build
```

正文写在 `site/content/sections/*.yaml`，来源写在 `site/content/sources.yaml`，术语写在 `site/content/glossary.yaml`。检查规则见设计文档第 7 节。

改了 `shared/params.json` 以后，在仓库根目录重新导出模型和静帧，见 `blender/README.md`。

推到 `main` 后，GitHub Actions 依次跑检查、测试、打包和冒烟测试，全部通过才部署到 GitHub Pages。其他分支只跑检查，不部署。仓库设置里 Pages 的来源要选 GitHub Actions。
