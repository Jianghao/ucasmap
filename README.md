# 互联网地图学（2026）· 中国科学院大学《现代地图学》

中国科学院大学《现代地图学》课程 **「互联网地图学」** 模块（6 课时，3 × 90 分钟）官方课程仓库与在线交互课件站点。

- **授课教师**：王江浩（中国科学院地理科学与资源研究所 · 地理信息科学与技术全国重点实验室）
- **联系邮箱**：wangjh@lreis.ac.cn
- **在线课程首页**：<https://jianghao.wang/ucasmap/>

---

## 一、在线课件与课堂示范

点击下方链接直接在浏览器中打开（无需安装任何软件，支持划词复制与离线缓存）：

| 模块 | 内容简介 | 在线访问 |
| :--- | :--- | :--- |
| **课程统一入口** | 两次课与课堂示范一站式导航页 | https://jianghao.wang/ucasmap/ |
| **第 1 次课（100 页）** | 互联网地图学原理、云原生与矢量瓦片架构、2024–2026 大数据与 AI 制图前沿（含 12 个交互实验） | https://jianghao.wang/ucasmap/lecture1/ |
| **第 2 次课（45 页）** | Vibe Mapping 实战工作流、国内外工具与地图技术栈选型、制图红线与反幻觉清单、2026 作业说明（含 4 个交互组件） | https://jianghao.wang/ucasmap/lecture2/ |
| **课堂示范工程** | 《地图栈 MAP STACK》：一张实时地震地图的五层解剖（三层底图、双投影、五种 WebGL 渲染与四轮 Vibe Mapping 手记） | https://jianghao.wang/ucasmap/demo/ |

> **放映快捷键**：打开课件后按 `←` / `→` 翻页，按 `P` 查看演讲者备注，按 `O` 打开全页缩略图概览，按 `F` 切换全屏。

---

## 二、2026 课程实践作业与配套文档

本年度实践作业采用 **个人优先自由选题** 模式，鼓励结合各自科研方向或公共地理议题，借助 AI 编程工作流（Vibe Mapping）完成一个公网可访问的交互式 Web 地图作品：

- **作业要求、提交模板与百分制评审 Rubric**：[docs/assignment-2026.md](docs/assignment-2026.md)
- **提交前 10 项制图规范自查清单（含版图与数据真实性红线）**：[docs/checklist-10.md](docs/checklist-10.md)
- **第 3 次课辅导与常见报错排错手册**：[docs/faq-session3.md](docs/faq-session3.md)
- **作业提交与历届优秀作品展示区**：<https://github.com/Jianghao/ucasmap/issues>

---

## 三、仓库结构（2026）

```text
.
├── .nojekyll               # 禁用 GitHub Pages Jekyll 解析
├── index.html              # 课程统一启动页
├── lecture1/index.html     # 第 1 次课交互式网页课件（单文件内联版）
├── lecture2/index.html     # 第 2 次课交互式网页课件（单文件内联版）
├── demo/                   # 课堂示范工程《地图栈 MAP STACK》
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   └── data/snapshot.js
├── docs/                   # 2026 作业规范、10 项自查清单与排错 FAQ
├── LICENSE
└── README.md
```