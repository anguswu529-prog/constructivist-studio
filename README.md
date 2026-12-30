# 純數學藝術工坊 — CONSTRUCTIVIST STUDIO

一款主打「**零參數、全題材、純演算法影像重建**」的瀏覽器端視覺藝術工坊。以零外部套件依賴之原生 HTML5、單一 WebGL2 GLSL 300 es 統一渲染核心、結構張量旋轉空間分割（Oriented BSP）與構成主義單屏微排印建構，丟入任意圖片（風景、建築、靜物、插畫或透明去背 PNG），即可即時切換三種純數學藝術風格並匯出高解析 PNG 與純向量 SVG。

## 線上立即體驗

- **GitHub Pages 直開網址**：https://anguswu529-prog.github.io/constructivist-studio/
- 無需下載安裝，使用現代瀏覽器（Chrome / Edge / Safari / Firefox）點擊即刻操作。

## 實機畫面預覽

### 模式 A：熱擴散等勢版畫（À-Trous 保邊擴散・絲網等勢色帶）
![模式 A — 熱擴散等勢版畫](./docs/preview-mode-a.png)

### 模式 B：主軸旋轉空間分割（Oriented BSP・純凸多邊形與 SVG 向量）
![模式 B — 主軸旋轉空間分割](./docs/preview-mode-b.png)

### 模式 C：相位調變光柵視差（長虹玻璃折射・60 FPS 滑鼠傾斜互動）
![模式 C — 相位調變光柵視差](./docs/preview-mode-c.png)

## 核心亮點

- **單一 WebGL2 統一渲染管線（零重複上傳・VRAM 減半）**：全站僅維持 1 個 `<canvas>` 與 1 個 WebGL2 Context，原圖僅上傳 1 次共享紋理（超尺寸原圖自動預縮保護 `MAX_TEXTURE_SIZE`），建構期一次性快取全部 Uniform Location，並完整實作 FBO 自動降級與 `webglcontextlost` 復原機制。
- **三套零參數即時切換純數學引擎**：
  - `A 熱擴散版畫`：以 4-Pass À-Trous 大步長保邊熱擴散場搭配 2%~98% 自適應分位對齊、`fwidth` 向量級平滑等勢線與高頻細部回填，於 1200×800 解析度下初次渲染僅約 **0.2~0.6 ms**（快取切回 **0.0 ms**）。
  - `B 旋轉幾何分割`：預計算交錯結構張量 `Float32Array(N×4)`，結合雙向 CART 變異數決策、原地 `Int32Array` 像素桶分區與父節點差值快算，切出順應物體輪廓對齊的任意凸多邊形拼片（94.5%+ 色彩還原度）；畫面以 WebGL2 單次 Draw Call 於 **< 0.3 ms** 完成繪製，並支援 100% 純 `<polygon>` 向量 SVG 匯出。
  - `C 光柵視差雕刻`：以明度與彩度建構偽深度場，驅動 3 點抗鋸齒柱面微透鏡折射與絲滑高光，滑鼠左右滑動即可體驗 **60 FPS** 即時傾斜視差。
- **單次 64×64 直方圖探針**：以 256-bin 計數直方圖（O(K) 零排序）同步偵測透明去背 PNG 與前景 2%~98% 明度動態範圍，暗調夜景與亮調粉彩皆自動吃滿層次。
- **完整輸入與匯出工作流**：
  - 支援點擊選檔、全舞台拖放、剪貼簿直接貼上（`Ctrl+V`）與內建風景示範圖體驗。
  - 支援高解析度 PNG 下載（`Ctrl+S`）、模式 B 純向量 SVG 下載、一鍵複製圖片至剪貼簿，以及長按 `Space` 即時對比原圖。
  - 內建檔名安全清理、30 MB 檔案上限、零尺寸圖片保護與 Blob URL 嚴格回收。

## 操作方式（支援滑鼠、拖放與完整鍵盤快捷鍵）

| 操作場景 | 按鍵 / 動作 | 功能 |
| :--- | :--- | :--- |
| 載入圖片 | 拖放圖片 / 點擊「選擇圖片」 / `Ctrl+V` | 自動重建畫面並保留 PNG 透明去背 |
| 切換引擎 | 點擊上方 `A` / `B` / `C` 分頁 | 即時切換熱擴散版畫、旋轉幾何分割、光柵視差雕刻 |
| 原圖對照 | 按住「按住對比原圖」或長按 `Space` | 即時切換檢視原圖，放開恢復成品 |
| 光柵互動 | 模式 C 下於畫布左右移動滑鼠 | 60 FPS 即時調整柱面微透鏡傾斜視差角度 |
| 匯出成品 | 點擊「下載 PNG」/「下載 SVG」/「複製圖片」或 `Ctrl+S` | 輸出高解析 PNG、模式 B 純向量 SVG 或寫入剪貼簿 |

## 本機執行方式

本專案為純靜態原生 ES Modules，零建置工具、零 `node_modules`：

```powershell
# Windows 一鍵啟動（自動偵測 miniserve 或 python 並開啟瀏覽器）
.\start.ps1
```

或使用任意本地靜態伺服器於專案目錄啟動：

```bash
# 使用 Node
npx serve .
# 或使用 Python
python -m http.server 4173 --bind 127.0.0.1
# 或使用 miniserve
miniserve -p 4173 --index index.html --interfaces 127.0.0.1 .
```

接著於瀏覽器開啟 `http://127.0.0.1:4173/` 即可。

## 專案結構

```text
constructivist-studio/
├── index.html                  # 單頁極簡構成主義工坊結構與內嵌 SVG Favicon
├── start.ps1                   # Windows 本機靜態伺服器一鍵啟動腳本
├── styles/
│   └── main.css                # OKLCH 色票系統、零捲軸單屏舞台與棋盤格去背預覽
├── src/
│   ├── render/
│   │   ├── shaders.js          # GLSL ES 3.00 全套著色器（熱擴散、等勢版畫、光柵、BSP）
│   │   ├── tri-gpu-engine.js   # 單一 WebGL2 統一渲染核心、FBO 管理與 256-bin 探針
│   │   └── oriented-bsp.js     # 主軸旋轉空間分割（原地像素桶＋差值快算＋SVG 匯出）
│   └── ui/
│       └── app.js              # 狀態管理、輸入安全防護、鍵盤快捷鍵與匯出控制器
├── docs/                       # 三模式實機展示預覽圖
└── LICENSE                     # MIT 授權條款
```

## 授權條款

本專案採 [MIT License](./LICENSE) 開源釋出。
