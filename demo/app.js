/* ============================================================
   地图栈 MAP STACK — app.js
   单页互联网地图实验台：
   底图 / 投影 / 数据 / 五种渲染 / 时间轴 / 手记
   依赖：MapLibre GL JS 5.x（CDN）
   ============================================================ */

(() => {
  'use strict';

  /* ----------------------------------------------------------
     0. 常量与工具
     ---------------------------------------------------------- */

  const FEEDS = {
    hour:  'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_hour.geojson',
    day:   'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson',
    week:  'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_week.geojson',
    month: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_month.geojson'
  };

  const WINDOW_LABEL = {
    hour: '过去 1 小时',
    day: '过去 24 小时',
    week: '过去 7 天',
    month: '过去 30 天'
  };

  const WINDOW_SHORT = { hour: '1H', day: '24H', week: '7D', month: '30D' };
  const WINDOW_SUM = { hour: '1 小时', day: '24 小时', week: '7 天', month: '30 天' };
  const MODE_LABEL = { point: '点', heat: '热力', cluster: '聚合', grid: '网格', column: '3D 柱' };
  const BASE_LABEL = { dark: '暗色瓦片', satellite: '卫星影像', none: '无底图' };

  const MODE_NOTE = {
    point: '点最接近原始数据。先在这里建立对分布的第一印象，再换其他画法。',
    heat: '热力把点变成连续场。注意：它不告诉你“几次”，只告诉你“多密”。',
    cluster: '聚合用数字换空间：低缩放级别友好，代价是位置精度被折叠。',
    grid: '网格把点装进 2.5° 的格子。格子大小会改变结论，换一个尺度试试。',
    column: '高度按震级编码，并随视角倾斜。它很直观，也会放大低纬度的视觉重量。'
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  const toNum = (v) => {
    const n = typeof v === 'number' ? v : parseFloat(v);
    return Number.isFinite(n) ? n : null;
  };

  const fmtInt = (n) => Number(n).toLocaleString('en-US');

  const fmtUTC = (ms) => {
    if (!ms) return '—';
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  };

  const fc = (features) => ({ type: 'FeatureCollection', features });

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const SNAP = window.SNAPSHOT || null;
  const SNAP_FEATURES = SNAP ? normalize(SNAP.features || []) : [];
  const SNAP_BYTES = SNAP ? new Blob([JSON.stringify(SNAP)]).size : 0;

  /* ----------------------------------------------------------
     1. 状态
     ---------------------------------------------------------- */

  const state = {
    open: 'render',
    mode: 'point',
    basemap: 'dark',
    projection: 'mercator',
    graticule: true,
    minMag: 0,
    win: 'day',
    live: false,
    features: [],
    cutoff: Infinity,
    tMin: 0,
    tMax: 1,
    playing: false,
    playTimer: null,
    loading: false,
    generated: SNAP && SNAP.meta ? SNAP.meta.generated : null,
    bytes: SNAP_BYTES,
    metaUrl: FEEDS.day
  };

  if (SNAP_FEATURES.length) {
    state.features = SNAP_FEATURES.slice().sort((a, b) => a.properties.t - b.properties.t);
    const ts = state.features.map((f) => f.properties.t).filter((t) => t > 0);
    state.tMin = ts.length ? Math.min(...ts) : Date.now() - 864e5;
    state.tMax = ts.length ? Math.max(...ts) : Date.now();
    state.cutoff = state.tMax;
  }

  let map = null;
  let buildMs = 0;
  let moveRaf = 0;
  let magTimer = null;
  let reqToken = 0;
  let popup = null;

  /* ----------------------------------------------------------
     2. 数据整形
     ---------------------------------------------------------- */

  function normalize(list) {
    const out = [];
    for (const f of list) {
      if (!f || !f.geometry) continue;
      const c = f.geometry.coordinates;
      if (!Array.isArray(c) || c.length < 2) continue;
      const p = f.properties || {};
      const m = toNum(p.m !== undefined ? p.m : p.mag);
      if (m === null) continue;
      const t = toNum(p.t !== undefined ? p.t : p.time) || 0;
      const d = toNum(p.d !== undefined ? p.d : c[2]);
      out.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [+c[0], +c[1]] },
        properties: {
          m,
          p: String(p.p || p.place || '未知位置'),
          t,
          d: d === null ? 0 : d
        }
      });
    }
    return out;
  }

  function byMagnitude(features) {
    return features.filter((f) => f.properties.m >= state.minMag);
  }

  /* 2.5° × 2.5° 网格聚合 */
  function buildGrid(features) {
    const CELL = 2.5;
    const cells = new Map();

    for (const f of features) {
      const lon = f.geometry.coordinates[0];
      const lat = f.geometry.coordinates[1];
      const x = Math.floor((lon + 180) / CELL);
      const y = Math.floor((lat + 90) / CELL);
      const key = x + ':' + y;
      let g = cells.get(key);
      if (!g) {
        g = { x, y, n: 0, sum: 0, max: 0 };
        cells.set(key, g);
      }
      g.n += 1;
      g.sum += f.properties.m;
      if (f.properties.m > g.max) g.max = f.properties.m;
    }

    const out = [];
    for (const g of cells.values()) {
      const lon = g.x * CELL - 180;
      const lat = g.y * CELL - 90;
      out.push({
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [lon, lat], [lon + CELL, lat], [lon + CELL, lat + CELL], [lon, lat + CELL], [lon, lat]
          ]]
        },
        properties: {
          n: g.n,
          max: +g.max.toFixed(1),
          avg: +(g.sum / g.n).toFixed(1)
        }
      });
    }
    return fc(out);
  }

  /* 3D：每个点生成一个方柱，高度按震级。上限 2500，防止 30 天数据把 GPU 压垮 */
  function buildColumns(features) {
    const list = features.length > 2500
      ? features.slice().sort((a, b) => b.properties.m - a.properties.m).slice(0, 2500)
      : features;

    const out = list.map((f) => {
      const lon = f.geometry.coordinates[0];
      const lat = Math.max(-84, Math.min(84, f.geometry.coordinates[1]));
      const m = f.properties.m;
      const s = 0.3 + Math.max(0, m) * 0.07;
      const h = Math.pow(Math.max(m, 0.4), 2.4) * 9000;
      return {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [lon - s, lat - s], [lon + s, lat - s], [lon + s, lat + s], [lon - s, lat + s], [lon - s, lat - s]
          ]]
        },
        properties: { ...f.properties, h }
      };
    });
    return fc(out);
  }

  function graticuleFC() {
    const lines = [];
    for (let lon = -180; lon <= 180; lon += 15) {
      const coords = [];
      for (let lat = -85; lat <= 85; lat += 5) coords.push([lon, lat]);
      lines.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: {} });
    }
    for (let lat = -75; lat <= 75; lat += 15) {
      const coords = [];
      for (let lon = -180; lon <= 180; lon += 5) coords.push([lon, lat]);
      lines.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: {} });
    }
    return fc(lines);
  }

  /* ----------------------------------------------------------
     3. 地图样式（一层层写清楚，方便改）
     ---------------------------------------------------------- */

  const magColor = ['interpolate', ['linear'], ['get', 'm'],
    0, '#6d7fa3',
    1, '#7fd1c8',
    2.5, '#ffd27a',
    4, '#ff9a4d',
    6, '#ff4d3d'
  ];

  const magRadius = ['interpolate', ['linear'], ['get', 'm'],
    0, 2.2,
    1, 3.2,
    2.5, 5.2,
    4, 8.5,
    6, 14
  ];

  function buildStyle(features) {
    const data = fc(features);
    return {
      version: 8,
      glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
      sources: {
        'esri-dark': {
          type: 'raster',
          tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'],
          tileSize: 256,
          maxzoom: 16,
          attribution: 'Esri, HERE, Garmin, © OpenStreetMap contributors'
        },
        'esri-dark-labels': {
          type: 'raster',
          tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}'],
          tileSize: 256,
          maxzoom: 16,
          attribution: 'Esri, HERE, Garmin, © OpenStreetMap contributors'
        },
        'esri-sat': {
          type: 'raster',
          tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
          tileSize: 256,
          maxzoom: 18,
          attribution: 'Esri · Maxar · Earthstar Geographics'
        },
        graticule: { type: 'geojson', data: graticuleFC() },
        quakes: { type: 'geojson', data },
        cluster: { type: 'geojson', data, cluster: true, clusterRadius: 46, clusterMaxZoom: 6 },
        grid: { type: 'geojson', data: buildGrid(features) },
        columns: { type: 'geojson', data: buildColumns(features) }
      },
      layers: [
        {
          id: 'bg',
          type: 'background',
          paint: { 'background-color': '#07080a' }
        },
        {
          id: 'sat-tiles',
          type: 'raster',
          source: 'esri-sat',
          layout: { visibility: 'none' },
          paint: {
            'raster-opacity': 1,
            'raster-saturation': -0.22,
            'raster-contrast': 0.04,
            'raster-brightness-max': 0.72,
            'raster-fade-duration': 300
          }
        },
        {
          id: 'dark-tiles',
          type: 'raster',
          source: 'esri-dark',
          paint: {
            'raster-opacity': 1,
            'raster-saturation': -0.2,
            'raster-contrast': 0.04,
            'raster-fade-duration': 300
          }
        },
        {
          id: 'dark-labels',
          type: 'raster',
          source: 'esri-dark-labels',
          paint: {
            'raster-opacity': 0.85,
            'raster-fade-duration': 300
          }
        },
        {
          id: 'graticule',
          type: 'line',
          source: 'graticule',
          paint: {
            'line-color': 'rgba(255,255,255,0.10)',
            'line-width': 0.5
          }
        },
        {
          id: 'grid-fill',
          type: 'fill',
          source: 'grid',
          layout: { visibility: 'none' },
          paint: {
            'fill-color': ['interpolate', ['linear'], ['get', 'n'],
              1, '#3a4a5c',
              3, '#8a5a34',
              6, '#d07a3a',
              12, '#ff6b3d',
              24, '#ffd27a'
            ],
            'fill-opacity': 0.55
          }
        },
        {
          id: 'grid-line',
          type: 'line',
          source: 'grid',
          layout: { visibility: 'none' },
          paint: {
            'line-color': 'rgba(255,255,255,0.10)',
            'line-width': 0.5
          }
        },
        {
          id: 'columns',
          type: 'fill-extrusion',
          source: 'columns',
          layout: { visibility: 'none' },
          paint: {
            'fill-extrusion-color': magColor,
            'fill-extrusion-height': ['get', 'h'],
            'fill-extrusion-base': 0,
            'fill-extrusion-opacity': 0.86
          }
        },
        {
          id: 'heat',
          type: 'heatmap',
          source: 'quakes',
          layout: { visibility: 'none' },
          paint: {
            'heatmap-weight': ['interpolate', ['linear'], ['get', 'm'], 0, 0.25, 2, 0.4, 4, 0.65, 6, 1],
            'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 0, 1.0, 4, 1.4],
            'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 0, 12, 3, 26, 6, 55],
            'heatmap-opacity': 0.9,
            'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'],
              0, 'rgba(0,0,0,0)',
              0.15, 'rgba(58,74,92,0.35)',
              0.35, 'rgba(120,70,140,0.55)',
              0.55, 'rgba(220,110,70,0.75)',
              0.75, 'rgba(255,160,70,0.9)',
              1, 'rgba(255,235,180,1)'
            ]
          }
        },
        {
          id: 'cluster-circle',
          type: 'circle',
          source: 'cluster',
          filter: ['has', 'point_count'],
          layout: { visibility: 'none' },
          paint: {
            'circle-color': ['step', ['get', 'point_count'],
              'rgba(255,180,84,0.22)',
              10, 'rgba(255,160,70,0.28)',
              50, 'rgba(255,130,60,0.34)'
            ],
            'circle-radius': ['step', ['get', 'point_count'],
              14,
              10, 18,
              50, 24,
              200, 31
            ],
            'circle-stroke-color': 'rgba(255,190,110,0.75)',
            'circle-stroke-width': 1.2
          }
        },
        {
          id: 'cluster-count',
          type: 'symbol',
          source: 'cluster',
          filter: ['has', 'point_count'],
          layout: {
            visibility: 'none',
            'text-field': ['get', 'point_count_abbreviated'],
            'text-font': ['Open Sans Semibold'],
            'text-size': ['step', ['get', 'point_count'], 10, 50, 11, 200, 12],
            'text-allow-overlap': true
          },
          paint: {
            'text-color': '#ffe8c6',
            'text-halo-color': 'rgba(0,0,0,0.6)',
            'text-halo-width': 1
          }
        },
        {
          id: 'cluster-point',
          type: 'circle',
          source: 'cluster',
          filter: ['!', ['has', 'point_count']],
          layout: { visibility: 'none' },
          paint: {
            'circle-radius': 3.6,
            'circle-color': '#ffcf8a',
            'circle-opacity': 0.9
          }
        },
        {
          id: 'quake-glow',
          type: 'circle',
          source: 'quakes',
          paint: {
            'circle-radius': ['*', magRadius, 2.6],
            'circle-color': magColor,
            'circle-opacity': 0.10,
            'circle-blur': 0.9
          }
        },
        {
          id: 'quake',
          type: 'circle',
          source: 'quakes',
          paint: {
            'circle-radius': magRadius,
            'circle-color': magColor,
            'circle-opacity': 0.95,
            'circle-stroke-width': 0.6,
            'circle-stroke-color': 'rgba(8,9,11,0.8)'
          }
        }
      ]
    };
  }

  /* ----------------------------------------------------------
     4. DOM 引用
     ---------------------------------------------------------- */

  const el = {
    map: $('#map'),
    bigCount: $('#bigCount'),
    bigWindow: $('#bigWindow'),
    chip: $('#chip'),
    chipText: $('#chipText'),
    insLive: $('#insLive'),
    insLiveText: $('#insLiveText'),
    metaSource: $('#metaSource'),
    metaTime: $('#metaTime'),
    metaBytes: $('#metaBytes'),
    metaCount: $('#metaCount'),
    hist: $('#hist'),
    histLb: $('#histLb'),
    mag: $('#mag'),
    magVal: $('#magVal'),
    refresh: $('#refresh'),
    feedLink: $('#feedLink'),
    legend: $('#legend'),
    modeNote: $('#modeNote'),
    time: $('#time'),
    timeLabel: $('#timeLabel'),
    timeNow: $('#timeNow'),
    play: $('#play'),
    playNote: $('#playNote'),
    resetView: $('#resetView'),
    stSource: $('#stSource'),
    stBuild: $('#stBuild'),
    stZoom: $('#stZoom'),
    stCenter: $('#stCenter'),
    hintbar: $('#hintbar'),
    toast: $('#toast'),
    notes: $('#notes'),
    closeNotes: $('#closeNotes'),
    openNotes: $('#openNotes'),
    graticule: $('#graticule')
  };

  /* ----------------------------------------------------------
     5. 手记（不依赖地图，先绑定）
     ---------------------------------------------------------- */

  function openNotes() {
    el.notes.classList.add('open');
    el.notes.setAttribute('aria-hidden', 'false');
    el.notes.scrollTop = 0;
    el.closeNotes.focus();
  }

  function closeNotes() {
    el.notes.classList.remove('open');
    el.notes.setAttribute('aria-hidden', 'true');
    el.openNotes.focus();
  }

  el.openNotes.addEventListener('click', openNotes);
  el.closeNotes.addEventListener('click', closeNotes);
  el.notes.addEventListener('click', (e) => {
    if (e.target === el.notes) closeNotes();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && el.notes.classList.contains('open')) closeNotes();
  });

  /* ----------------------------------------------------------
     6. 启动
     ---------------------------------------------------------- */

  if (!window.maplibregl) {
    fatal('MapLibre GL JS 没有加载成功。多半是 CDN 被网络挡住了。');
    return;
  }

  if (!SNAP_FEATURES.length) {
    fatal('没有找到内嵌快照 data/snapshot.js。请确认文件结构完整。');
    return;
  }

  const VIEW = initialView();

  try {
    map = new maplibregl.Map({
      container: el.map,
      style: buildStyle(state.features),
      center: [VIEW.center[0] + 20, VIEW.center[1]],
      zoom: VIEW.zoom,
      minZoom: 0.2,
      maxZoom: 12,
      maxPitch: 75,
      pitch: 0,
      bearing: 0,
      antialias: true,
      renderWorldCopies: true,
      attributionControl: false,
      dragRotate: false
    });
  } catch (err) {
    fatal('浏览器无法创建 WebGL 上下文，这张地图需要 WebGL。');
    return;
  }

  // 暴露给控制台：window.__map.getPitch() 之类的实验，方便讲课时现场演示
  window.__map = map;

  // 先把文字与数字点亮，地图瓦片可以慢慢来
  syncAll();

  map.on('load', () => {
    map.setPadding(mapPadding());
    applyModeLayers();
    setBasemap(state.basemap);
    rebuildAll();
    syncAll();
    updateStatus();

    if (!reduceMotion) {
      map.flyTo({ center: VIEW.center, zoom: VIEW.zoom, duration: 2600, curve: 1.45, essential: true });
    } else {
      map.jumpTo({ center: VIEW.center, zoom: VIEW.zoom });
    }

    // 先给快照，再在后台尝试实时数据；失败也不影响页面成立
    window.setTimeout(() => {
      if (!state.live && state.win === 'day') loadFeed('day', false);
    }, 3000);
  });

  map.on('error', (e) => {
    // 瓦片 / glyph 失败是常态，不打断用户
    if (window.console && console.debug) console.debug('[maplibre]', e && e.error ? e.error.message : e);
  });

  map.on('move', () => {
    if (moveRaf) return;
    moveRaf = window.requestAnimationFrame(() => {
      moveRaf = 0;
      updateStatus();
    });
  });

  window.addEventListener('resize', () => {
    if (map) map.setPadding(mapPadding());
  });

  /* 鼠标手势 */
  const hoverLayers = ['quake', 'cluster-circle', 'grid-fill', 'columns'];
  hoverLayers.forEach((id) => {
    map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
  });

  map.on('click', 'quake', (e) => {
    const f = e.features && e.features[0];
    if (f) showQuake(f, e.lngLat);
  });

  map.on('click', 'columns', (e) => {
    const f = e.features && e.features[0];
    if (f) showQuake(f, e.lngLat);
  });

  map.on('click', 'grid-fill', (e) => {
    const f = e.features && e.features[0];
    if (!f) return;
    const p = f.properties;
    showPopup(e.lngLat, `
      <div class="pop">
        <div class="pm">${p.n} 次</div>
        <div class="pp">2.5° × 2.5° 网格内的事件</div>
        <div class="pr"><span>最强 M ${Number(p.max).toFixed(1)}</span><span>平均 M ${Number(p.avg).toFixed(1)}</span></div>
      </div>
    `);
  });

  map.on('click', 'cluster-circle', (e) => {
    const f = e.features && e.features[0];
    if (!f) return;
    const src = map.getSource('cluster');
    const id = f.properties.cluster_id;
    if (!src || id == null) return;
    Promise.resolve(src.getClusterExpansionZoom(id)).then((zoom) => {
      map.easeTo({
        center: f.geometry.coordinates,
        zoom: Math.min(Number(zoom) + 0.2, 9),
        duration: 750
      });
    }).catch(() => {});
  });

  /* ----------------------------------------------------------
     7. 控件绑定
     ---------------------------------------------------------- */

  $$('.layer-head').forEach((head) => {
    head.addEventListener('click', () => {
      const layer = head.closest('.layer');
      if (!layer || layer.classList.contains('layer-notes')) return;
      openLayer(layer.dataset.layer);
    });
  });

  $$('[data-base]').forEach((btn) => {
    btn.addEventListener('click', () => setBasemap(btn.dataset.base));
  });

  $$('[data-proj]').forEach((btn) => {
    btn.addEventListener('click', () => setProjection(btn.dataset.proj));
  });

  el.graticule.addEventListener('change', () => {
    state.graticule = el.graticule.checked;
    setVis('graticule', state.graticule);
  });

  $$('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });

  $$('[data-win]').forEach((btn) => {
    btn.addEventListener('click', () => loadFeed(btn.dataset.win, true));
  });

  el.mag.addEventListener('input', () => {
    state.minMag = Number(el.mag.value);
    el.magVal.textContent = 'M ' + state.minMag.toFixed(1);
    window.clearTimeout(magTimer);
    magTimer = window.setTimeout(() => {
      rebuildAll();
      syncCount();
      syncSummaries();
    }, 90);
  });

  el.refresh.addEventListener('click', () => loadFeed(state.win, true));

  el.time.addEventListener('input', () => {
    stopPlay();
    const k = Number(el.time.value) / 1000;
    state.cutoff = state.tMin + k * (state.tMax - state.tMin);
    applyFilters();
    syncTimeUI();
  });

  el.play.addEventListener('click', togglePlay);

  el.resetView.addEventListener('click', () => {
    if (!map) return;
    map.easeTo({
      center: VIEW.center,
      zoom: VIEW.zoom,
      pitch: state.mode === 'column' ? 50 : 0,
      bearing: 0,
      duration: 1200
    });
  });

  window.setTimeout(() => el.hintbar.classList.add('gone'), 8000);

  /* ----------------------------------------------------------
     8. 底图 / 投影 / 模式
     ---------------------------------------------------------- */

  function setBasemap(base) {
    if (!BASE_LABEL[base]) return;
    state.basemap = base;

    // 没有底图时，至少保留经纬网，避免出现一块纯黑
    if (base === 'none' && !state.graticule) {
      state.graticule = true;
      el.graticule.checked = true;
    }

    setVis('dark-tiles', base === 'dark');
    setVis('dark-labels', base === 'dark');
    setVis('sat-tiles', base === 'satellite');
    setVis('graticule', state.graticule);
    $$('[data-base]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.base === base)));
    syncSummaries();
  }

  function setProjection(proj) {
    if (!map || state.projection === proj) return;
    state.projection = proj;
    try {
      map.setProjection({ type: proj === 'globe' ? 'globe' : 'mercator' });
    } catch (err) {
      state.projection = 'mercator';
      showToast('当前环境不支持地球投影，已回到墨卡托');
    }
    $$('[data-proj]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.proj === state.projection)));
    syncSummaries();
  }

  const LAYER_VIS = {
    point: ['quake-glow', 'quake'],
    heat: ['heat'],
    cluster: ['cluster-circle', 'cluster-count', 'cluster-point'],
    grid: ['grid-fill', 'grid-line'],
    column: ['columns']
  };

  const ALL_VIS_LAYERS = Object.keys(LAYER_VIS).reduce((acc, k) => acc.concat(LAYER_VIS[k]), []);

  function setMode(mode) {
    if (!MODE_LABEL[mode]) return;
    state.mode = mode;
    stopPlay();

    // 聚合视图没有时间维度，回到完整时间窗，避免图上一半数据一半没有
    if ((mode === 'cluster' || mode === 'grid') && state.cutoff < state.tMax) {
      state.cutoff = state.tMax;
      applyFilters();
      syncTimeUI();
    }

    applyModeLayers();
    $$('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));

    if (map) {
      const pitch = mode === 'column' ? 50 : 0;
      if (Math.abs(map.getPitch() - pitch) > 1) {
        map.easeTo({ pitch, duration: 900, essential: true });
      }
    }

    el.modeNote.textContent = MODE_NOTE[mode];
    if (mode === 'column' && byMagnitude(state.features).length > 2500) {
      el.modeNote.textContent = MODE_NOTE.column + '（当前仅绘制震级最高的 2,500 个）';
    }
    syncLegend();
    syncSummaries();
    syncTimeAvailability();
  }

  function applyModeLayers() {
    const on = new Set(LAYER_VIS[state.mode] || []);
    ALL_VIS_LAYERS.forEach((id) => setVis(id, on.has(id)));
  }

  function setVis(id, visible) {
    if (!map || !map.getLayer(id)) return;
    map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
  }

  function openLayer(id) {
    const target = document.querySelector(`.layer[data-layer="${id}"]`);
    if (!target) return;
    const wasOpen = target.classList.contains('open');

    $$('.layer').forEach((layer) => {
      layer.classList.remove('open');
      const head = layer.querySelector('.layer-head');
      if (head) head.setAttribute('aria-expanded', 'false');
    });

    if (!wasOpen) {
      target.classList.add('open');
      const head = target.querySelector('.layer-head');
      if (head) head.setAttribute('aria-expanded', 'true');
      state.open = id;
      window.setTimeout(() => {
        try { target.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' }); } catch (err) {}
      }, 80);
    } else {
      state.open = null;
    }
  }

  /* ----------------------------------------------------------
     9. 数据加载
     ---------------------------------------------------------- */

  async function loadFeed(key, userInitiated) {
    if (!FEEDS[key] || state.loading) return;

    const prevWin = state.win;
    state.loading = true;
    state.win = key;
    updateWindowUI();
    syncSummaries();
    updateLoadingUI();
    updateFeedLink();

    const myToken = ++reqToken;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 20000);
    const t0 = performance.now();

    try {
      const res = await fetch(FEEDS[key], { signal: controller.signal, cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      const json = JSON.parse(text);
      const features = normalize(json.features || []);
      if (!features.length) throw new Error('empty feed');
      if (myToken !== reqToken) return;

      state.live = true;
      state.bytes = new Blob([text]).size;
      state.generated = (json.metadata && json.metadata.generated) || Date.now();
      state.metaUrl = FEEDS[key];

      applyFeatures(features);
      syncAll();
      showToast(`已更新 · ${fmtInt(features.length)} 个事件 · ${Math.round(performance.now() - t0)} ms`);
    } catch (err) {
      if (myToken !== reqToken) return;
      state.win = prevWin;
      updateWindowUI();
      syncSummaries();
      updateFeedLink();
      if (userInitiated) {
        showToast(state.live ? '连不上 USGS，保留当前数据' : '连不上 USGS，保留离线快照');
      }
    } finally {
      if (myToken === reqToken) {
        state.loading = false;
        updateLoadingUI();
      }
      window.clearTimeout(timer);
    }
  }

  function applyFeatures(features) {
    state.features = features.slice().sort((a, b) => a.properties.t - b.properties.t);
    const ts = state.features.map((f) => f.properties.t).filter((t) => t > 0);
    state.tMin = ts.length ? Math.min(...ts) : Date.now() - 864e5;
    state.tMax = ts.length ? Math.max(...ts) : Date.now();
    state.cutoff = state.tMax;
    rebuildAll();
    syncTimeUI();
  }

  function rebuildAll() {
    if (!map) return;
    const base = byMagnitude(state.features);
    const t0 = performance.now();

    try {
      if (map.getSource('quakes')) map.getSource('quakes').setData(fc(base));
      if (map.getSource('cluster')) map.getSource('cluster').setData(fc(base));
      if (map.getSource('grid')) map.getSource('grid').setData(buildGrid(base));
      if (map.getSource('columns')) map.getSource('columns').setData(buildColumns(base));
      applyFilters();
      buildMs = performance.now() - t0;
    } catch (err) {
      buildMs = performance.now() - t0;
    }
    syncBuild();
    syncLegend();
  }

  function applyFilters() {
    if (!map) return;
    const filter = ['all',
      ['>=', ['get', 'm'], state.minMag],
      ['<=', ['get', 't'], state.cutoff]
    ];
    ['quake', 'quake-glow', 'heat', 'columns'].forEach((id) => {
      if (map.getLayer(id)) map.setFilter(id, filter);
    });
  }

  /* ----------------------------------------------------------
     10. 时间
     ---------------------------------------------------------- */

  function togglePlay() {
    if (state.mode === 'cluster' || state.mode === 'grid') {
      showToast('聚合视图会抹掉时间细节，切到点 / 热力 / 3D 再播放');
      return;
    }
    if (state.playing) stopPlay();
    else startPlay();
  }

  function startPlay() {
    if (state.tMax <= state.tMin) return;
    if (state.cutoff >= state.tMax - 1) state.cutoff = state.tMin;
    state.playing = true;
    applyFilters();
    state.playTimer = window.setInterval(tick, 90);
    syncPlayUI();
    syncTimeUI();
    syncSummaries();
  }

  function tick() {
    const span = state.tMax - state.tMin;
    state.cutoff = Math.min(state.tMax, state.cutoff + span / 220);
    applyFilters();
    syncTimeUI();
    if (state.cutoff >= state.tMax) stopPlay();
  }

  function stopPlay() {
    const wasPlaying = state.playing;
    state.playing = false;
    if (state.playTimer) {
      window.clearInterval(state.playTimer);
      state.playTimer = null;
    }
    syncPlayUI();
    if (wasPlaying) syncSummaries();
  }

  function syncTimeAvailability() {
    const off = state.mode === 'cluster' || state.mode === 'grid';
    el.play.disabled = off;
    el.time.disabled = off;
    el.playNote.textContent = off
      ? '当前画法会聚合掉时间信息，所以时间轴关闭。要看时间演化，请切回“点 / 热力 / 3D”。'
      : '在“点 / 热力 / 3D”下，时间轴按时间累积显示。聚合与网格会抹掉时间细节，因此不提供播放。';
  }

  /* ----------------------------------------------------------
     11. UI 同步
     ---------------------------------------------------------- */

  function syncAll() {
    syncCount();
    syncChip();
    syncDataMeta();
    syncHist();
    syncSummaries();
    syncWindowUI();
    syncModeUI();
    syncBasemapUI();
    syncProjectionUI();
    syncPlayUI();
    syncTimeUI();
    syncTimeAvailability();
    syncLegend();
    syncStatusSource();
    syncBuild();
    updateFeedLink();
    updateLoadingUI();
    updateStatus();
  }

  function syncCount() {
    const n = byMagnitude(state.features).length;
    animateCount(n);
    el.bigWindow.textContent = WINDOW_SHORT[state.win] || '24H';
  }

  function animateCount(to) {
    const node = el.bigCount;
    const from = Number(node.dataset.value || 0);
    if (reduceMotion || from === to) {
      node.textContent = fmtInt(to);
      node.dataset.value = String(to);
      return;
    }
    const t0 = performance.now();
    const dur = 650;
    const step = (now) => {
      const k = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      node.textContent = fmtInt(Math.round(from + (to - from) * e));
      if (k < 1) window.requestAnimationFrame(step);
      else node.dataset.value = String(to);
    };
    window.requestAnimationFrame(step);
  }

  function syncChip() {
    el.chip.classList.toggle('is-live', state.live);
    el.chipText.textContent = state.live ? 'LIVE' : 'SNAPSHOT';
    el.insLive.classList.toggle('is-live', state.live);
    el.insLiveText.textContent = state.live ? 'LIVE' : 'SNAPSHOT';
  }

  function syncDataMeta() {
    el.metaSource.textContent = state.live ? '实时 GeoJSON Feed' : '内嵌快照（离线可用）';
    el.metaTime.textContent = fmtUTC(state.generated);
    el.metaBytes.textContent = state.bytes ? Math.max(1, Math.round(state.bytes / 1024)) + ' KB' : '—';
    el.metaCount.textContent = fmtInt(state.features.length) + ' 个';
  }

  function syncHist() {
    const bins = [
      { min: 0, max: 2, color: '#5d6f8f', label: '<2' },
      { min: 2, max: 3, color: '#7fd1c8', label: '2–3' },
      { min: 3, max: 4, color: '#ffd27a', label: '3–4' },
      { min: 4, max: 5, color: '#ff9a4d', label: '4–5' },
      { min: 5, max: 99, color: '#ff4d3d', label: '5+' }
    ];
    const counts = bins.map((b) => state.features.filter((f) => f.properties.m >= b.min && f.properties.m < b.max).length);
    const max = Math.max(...counts, 1);

    el.hist.innerHTML = bins.map((b, i) => (
      `<i style="height:${Math.max(3, (counts[i] / max) * 100)}%;background:${b.color}"></i>`
    )).join('');
    el.histLb.innerHTML = bins.map((b, i) => (
      `<span>${b.label}<b>${counts[i]}</b></span>`
    )).join('');
  }

  function syncSummaries() {
    const sumBase = $('[data-sum="basemap"]');
    const sumData = $('[data-sum="data"]');
    const sumRender = $('[data-sum="render"]');
    const sumMotion = $('[data-sum="motion"]');

    if (sumBase) sumBase.textContent = `${BASE_LABEL[state.basemap]} · ${state.projection === 'globe' ? '地球' : '墨卡托'}`;
    if (sumData) sumData.textContent = `${state.live ? 'USGS' : 'USGS 快照'} · ${WINDOW_SUM[state.win]}`;
    if (sumRender) sumRender.textContent = `${MODE_LABEL[state.mode]} · ${fmtInt(byMagnitude(state.features).length)} 要素`;
    if (sumMotion) sumMotion.textContent = state.playing ? '播放中' : '时间 · 视图';
  }

  function syncWindowUI() {
    $$('[data-win]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.win === state.win)));
    el.timeLabel.textContent = WINDOW_LABEL[state.win] || '过去 24 小时';
    el.bigWindow.textContent = WINDOW_SHORT[state.win] || '24H';
  }

  function syncModeUI() {
    $$('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === state.mode)));
  }

  function syncBasemapUI() {
    $$('[data-base]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.base === state.basemap)));
  }

  function syncProjectionUI() {
    $$('[data-proj]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.proj === state.projection)));
  }

  function syncPlayUI() {
    el.play.textContent = state.playing ? '❚❚ 暂停' : '▶ 播放';
    el.play.classList.toggle('playing', state.playing);
  }

  function syncTimeUI() {
    const span = state.tMax - state.tMin;
    const k = span > 0 ? (state.cutoff - state.tMin) / span : 1;
    el.time.value = String(Math.round(Math.max(0, Math.min(1, k)) * 1000));
    el.timeNow.textContent = fmtUTC(state.cutoff);
    el.timeLabel.textContent = WINDOW_LABEL[state.win] || '过去 24 小时';
  }

  function syncLegend() {
    if (!el.legend) return;
    if (state.mode === 'point') {
      el.legend.innerHTML = `
        <span class="scale">
          <span class="sw" style="width:4px;height:4px;opacity:.8"></span>
          <span class="sw" style="width:7px;height:7px;opacity:.9"></span>
          <span class="sw" style="width:11px;height:11px"></span>
        </span>
        <span>M 小 → 大 · 颜色同震级</span>`;
    } else if (state.mode === 'heat') {
      el.legend.innerHTML = `<span class="bar"></span><span>低密度 → 高密度</span>`;
    } else if (state.mode === 'cluster') {
      el.legend.innerHTML = `
        <span class="sw" style="width:14px;height:14px;background:rgba(255,180,84,.18);border:1px solid rgba(255,190,110,.75)"></span>
        <span>数字 = 聚合的事件数</span>`;
    } else if (state.mode === 'grid') {
      el.legend.innerHTML = `<span class="bar"></span><span>2.5° 格内事件数 少 → 多</span>`;
    } else {
      el.legend.innerHTML = `
        <span class="sw" style="width:3px;height:6px"></span>
        <span class="sw" style="width:4px;height:10px"></span>
        <span class="sw" style="width:5px;height:14px"></span>
        <span>柱高 = 震级</span>`;
    }
  }

  function syncStatusSource() {
    el.stSource.textContent = state.live ? 'USGS · LIVE' : 'USGS · SNAPSHOT';
    el.stSource.classList.toggle('amber', state.live);
  }

  function syncBuild() {
    el.stBuild.textContent = 'BUILD ' + Math.round(buildMs) + ' MS';
  }

  function updateStatus() {
    if (!map) return;
    const c = map.getCenter();
    const lon = ((c.lng + 540) % 360) - 180;
    el.stZoom.textContent = 'Z ' + map.getZoom().toFixed(2);
    el.stCenter.textContent = `${Math.abs(lon).toFixed(1)}°${lon >= 0 ? 'E' : 'W'} ${Math.abs(c.lat).toFixed(1)}°${c.lat >= 0 ? 'N' : 'S'}`;
  }

  function updateWindowUI() { syncWindowUI(); }
  function updateFeedLink() {
    el.feedLink.href = FEEDS[state.win] || FEEDS.day;
  }

  function updateLoadingUI() {
    el.refresh.disabled = state.loading;
    el.refresh.textContent = state.loading ? '获取中…' : '拉取实时数据';
  }

  /* ----------------------------------------------------------
     12. 弹窗
     ---------------------------------------------------------- */

  function showPopup(lngLat, html) {
    if (!map) return;
    if (!popup) {
      popup = new maplibregl.Popup({ closeButton: true, offset: 12, maxWidth: '300px' });
    }
    popup.setLngLat(lngLat).setHTML(html).addTo(map);
  }

  function showQuake(feature, lngLat) {
    const p = feature.properties || {};
    const m = toNum(p.m);
    const d = toNum(p.d);
    const t = toNum(p.t);
    showPopup(lngLat, `
      <div class="pop">
        <div class="pm">M ${m === null ? '—' : m.toFixed(1)}</div>
        <div class="pp">${esc(p.p || '未知位置')}</div>
        <div class="pr">
          <span>深 ${d === null ? '—' : d.toFixed(1)} km</span>
          <span>${fmtUTC(t)}</span>
        </div>
        <a class="pa" href="https://earthquake.usgs.gov/earthquakes/map/" target="_blank" rel="noopener">在 USGS 查看 ↗</a>
      </div>
    `);
  }

  /* ----------------------------------------------------------
     13. 小工具
     ---------------------------------------------------------- */

  let toastTimer = null;
  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => el.toast.classList.remove('show'), 3600);
  }

  function mapPadding() {
    if (window.innerWidth <= 920) {
      return { top: 0, right: 0, bottom: Math.round(window.innerHeight * 0.42), left: 0 };
    }
    return { top: 0, right: 408, bottom: 0, left: 0 };
  }

  function initialView() {
    const w = window.innerWidth;
    const z = Math.max(0.55, Math.min(2.15, Math.log2(w / 512) + 0.3));
    // 太平洋为中心：让环太平洋地震带完整出现。中心也是一种编辑选择。
    return { center: [-170, 30], zoom: z };
  }

  function fatal(msg) {
    const box = document.createElement('div');
    box.className = 'fatal';
    box.innerHTML = `<h2>地图没有加载</h2><p>${esc(msg)}</p><p>页面需要联网加载 MapLibre GL JS 与底图瓦片。右侧的“手记”仍然可以阅读。</p>`;
    document.body.appendChild(box);
    updateLoadingUI();
  }

  /* 启动时把 03 渲染层展开，先让人看到“五种画法” */
  if (window.innerWidth > 920) openLayer('render');
})();

