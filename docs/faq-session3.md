# 第 3 次课（实践辅导与答疑）高频排错锦囊 FAQ

> 供学生自查与第 3 次课现场辅导快速定位问题。

---

### Q1. 双击本地 `index.html` 打开后地图空白，Console 报 `CORS policy` 错误？
- **原因**：现代浏览器禁止 `file://` 本地文件协议发起 `fetch('./data/xxx.geojson')`。
- **解决**：在项目目录启动一个本地静态服务器，通过 `http://localhost:8000` 访问：
  ```bash
  python -m http.server 8000
  ```
  或在 VS Code / Trae 中安装 **Live Server** 插件，右键 `index.html` 选择 *Open with Live Server*。

### Q2. 本地运行正常，推送到 GitHub Pages 后数据加载 404？
- **原因**：GitHub Pages 仓库站点的根路径是 `https://user.github.io/repo-name/`，若代码中写成 `/data/file.geojson`（以斜杠开头），浏览器会去请求 `https://user.github.io/data/file.geojson` 导致 404；另外 Linux 服务器严格区分文件名大小写（`Data.GeoJSON` ≠ `data.geojson`）。
- **解决**：所有内部资源统一改用**相对路径** `./data/file.geojson`，并统一使用小写英文文件名。

### Q3. 点位全部跑到南极洲、非洲西海岸（0°, 0°）或印度洋里去了？
- **原因**：
  1. 经纬度顺序写反！GeoJSON 和 MapLibre GL JS 要求 **`[经度 lon, 纬度 lat]`**（如 `[116.4, 39.9]`），而 Leaflet `setView` 要求 **`[纬度 lat, 经度 lon]`**（如 `[39.9, 116.4]`）。
  2. 数据中存在空值或 `0, 0` 脏坐标，导致 `fitBounds` 视野被拉偏到全球。
- **解决**：先拖入 <https://geojson.io> 检查几何落位，并在脚本中过滤掉 `lon/lat` 越界或为空的异常行。

### Q4. 点位整体偏离道路或水系 300–1,100 米？
- **原因**：混用了 WGS84 / CGCS2000 与高德 GCJ-02 或百度 BD-09 坐标系。
- **解决**：
  - 若数据为 WGS84/CGCS2000，优先直接配**天地图（CGCS2000）**或 **MapLibre 开源底图**（零转换）；
  - 若必须配高德/百度底图，请用 Python 或前端 `coordtransform` 在渲染前完成统一转换。

### Q5. GeoJSON 文件有几十 MB，网页加载极慢甚至卡死？
- **解决三步走**：
  1. 用 Python 或 <https://mapshaper.org> 对面/线做拓扑保持抽稀（Simplify 5%–15%）；
  2. 坐标截断至 5 位小数（精度约 1.1 m），删除前端用不到的冗余属性列；
  3. 若点数超过 5 万或文件仍大于 10 MB，改用 **Supercluster 聚合**、**FlatGeobuf** 或 **PMTiles**（Tippecanoe 切片）。

### Q6. AI 擅自把中国全国地图画错了（缺南海诸岛、藏南错界、台湾颜色不对）？
- **解决**：立刻删除 AI 引入的国外 CDN 边界文件！改用：
  - 全国统计专题图：从自然资源部标准地图服务（<http://bzdt.ch.mnr.gov.cn>）或带有效审图号的标准边界获取；
  - 带缩放底图的全国地图：接入**天地图 WMTS 服务**（<https://www.tianditu.gov.cn>）并保留审图号声明。

### Q7. 天地图或高德地图 Key 推到 GitHub 后别人能看到怎么办？
- **解决**：浏览器端地图服务 Token 天生需要暴露给前端，正确防护方式是在天地图/高德控制台的**“白名单 / Referer 限制”**中，仅填入 `localhost` 与你的 `https://<username>.github.io/*`，切勿将具备后端高权限的私密密钥写入公开仓库。

### Q8. 手机扫码打开后，侧边面板把整张地图挡死了？
- **解决**：把手机截图贴给 AI，发出精准指令：  
  > “请在 `@media (max-width: 768px)` 下将右侧信息面板改为默认折叠的底部抽屉（高度不超过 `38vh`），并增加一个显眼的展开/收起按钮，确保地图可视面积不少于 60%。”
