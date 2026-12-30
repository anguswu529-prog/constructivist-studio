# 純數學藝術工坊（Constructivist Studio）

零外部依賴、零 AI 模型權重、零參數調整的瀏覽器端純演算法影像重建工坊。丟入任意圖片（風景、建築、靜物、插畫或透明去背 PNG），即可即時切換三種純數學重建風格，並支援高解析度 PNG 與純向量 SVG 匯出。

## 核心三引擎架構

| 模式 | 演算法管線 | 關鍵技術 | 實測效能（1200×800） |
| :--- | :--- | :--- | :--- |
| **A 熱擴散版畫** | 各向異性熱擴散等勢版畫 | 4-Pass À-Trous 保邊熱擴散 ＋ 2%~98% 自適應分位對齊 ＋ `fwidth` 向量級等勢線 ＋ 高頻細部回填 | 初次 **0.6 ms** / 快取切回 **0.0 ms**（WebGL2） |
| **B 旋轉幾何分割** | 主軸旋轉空間分割構成（Oriented BSP） | 預計算交錯結構張量 ＋ 雙向 CART 變異數決策 ＋ 原地 `Int32Array` 像素桶分區 ＋ 父節點差值快算 ＋ WebGL2 單次 Draw Call | 運算 **~67~115 ms** / 繪製 **0.3 ms**（支援純 `<polygon>` SVG 匯出，94.5%+ 色彩還原度） |
| **C 光柵視差雕刻** | 相位調變光柵視差（Lenticular / Reeded Glass） | 明度＋彩度偽深度場 ＋ 3 點抗鋸齒柱面折射 ＋ 60 FPS 滑鼠即時傾斜視差 | **0.0 ms**（與模式 A 共享 VRAM 紋理） |

## 工程設計亮點

- **單一 WebGL2 統一引擎**：全站僅維持 1 個 `<canvas>` 與 1 個 WebGL2 Context，原圖僅上傳 1 次 `srcTex`（超尺寸圖自動預縮保護 `MAX_TEXTURE_SIZE`），模式切換零重複上傳、VRAM 減半。
- **單次 64×64 直方圖探針**：以 256-bin 計數直方圖（O(K) 零排序）同步偵測透明去背與 2%~98% 明度動態範圍。
- **純淨無依賴**：全專案以原生 ES Modules ＋ GLSL ES 3.00 ＋ 現代 CSS 實作，無需 `npm install` 或建置工具鏈。
- **安全與健壯性**：內建檔名清理、30 MB 檔案上限、零尺寸保護、Blob URL 生命週期回收與 `webglcontextlost` 自動復原。

## 快速啟動

### Windows（PowerShell）

```powershell
.\start.ps1
```

腳本將自動偵測 `miniserve` 或 `python` 啟動 `http://127.0.0.1:4173/` 並開啟瀏覽器。

### 跨平台（任意靜態伺服器）

```bash
python3 -m http.server 4173 --bind 127.0.0.1
```

開啟 `http://127.0.0.1:4173/`，拖放、選擇檔案或按 `Ctrl+V` 貼上圖片即可開始使用（長按 `Space` 對比原圖、`Ctrl+S` 快速下載 PNG）。

## 專案結構

```text
constructivist-studio/
├── index.html                  # 單頁極簡工坊介面（含內嵌 SVG Favicon）
├── start.ps1                   # Windows 本機一鍵啟動腳本
├── styles/
│   └── main.css                # 構成主義單屏樣式系統
└── src/
    ├── render/
    │   ├── shaders.js          # GLSL ES 3.00 全套著色器
    │   ├── tri-gpu-engine.js   # 單一 WebGL2 統一渲染引擎與直方圖探針
    │   └── oriented-bsp.js     # 主軸旋轉空間分割核心演算法與 SVG 匯出
    └── ui/
        └── app.js              # 狀態管理、快捷鍵、互動視差與匯出控制
```
