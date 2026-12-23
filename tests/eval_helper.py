"""
五張基準圖自動化量化評測輔助腳本（國際標準 CIE Lab dE + 多尺度 SSIM + 色彩分佈 + 平塗度 + 邊緣對齊）
"""
import json, sys, os
import numpy as np
import cv2
from PIL import Image

BENCH_DIR = r"C:\Users\cy678\Downloads\構成主義審核基準圖"
PAIRS = [
    ("01_一伊那爾栖", "01_一伊那爾栖_冷色長髮.jpg", "Gemini_Generated_Image_1a3406ec717c2b72.jpeg"),
    ("02_IRyS", "02_IRyS_紅黑撞色.jpg", "Gemini_Generated_Image_0cbfb7bd13c0c8e7.jpeg"),
    ("03_兔田佩克拉", "03_兔田佩克拉_淺白藍高明度.jpg", "Gemini_Generated_Image_8742ef4f8a0a5b54.jpeg"),
    ("04_不知火芙蕾雅", "04_不知火芙蕾雅_暖色複雜飾品.jpg", "Gemini_Generated_Image_6bc7ea179e5c0be1.jpeg"),
    ("05_多人大場景", "05_主視覺圖1_多人大場景.jpg", "Gemini_Generated_Image_23e831db1332d776.jpeg"),
]

def load_rgb(path, w, h):
    img = Image.open(path).convert("RGB").resize((w, h), Image.Resampling.LANCZOS)
    return np.array(img, dtype=np.uint8)

def rgb_to_std_lab(rgb):
    # 轉為標準 CIE Lab: L in [0,100], a,b in [-128,127]
    lab_cv = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    lab = np.empty_like(lab_cv)
    lab[:, :, 0] = lab_cv[:, :, 0] * (100.0 / 255.0)
    lab[:, :, 1] = lab_cv[:, :, 1] - 128.0
    lab[:, :, 2] = lab_cv[:, :, 2] - 128.0
    return lab

def compute_ssim_single(a, b):
    C1, C2 = (0.01 * 255) ** 2, (0.03 * 255) ** 2
    vals = []
    for ch in range(3):
        x, y = a[:, :, ch], b[:, :, ch]
        mu_x = cv2.GaussianBlur(x, (11, 11), 1.5)
        mu_y = cv2.GaussianBlur(y, (11, 11), 1.5)
        sig_x = np.maximum(0, cv2.GaussianBlur(x * x, (11, 11), 1.5) - mu_x * mu_x)
        sig_y = np.maximum(0, cv2.GaussianBlur(y * y, (11, 11), 1.5) - mu_y * mu_y)
        sig_xy = cv2.GaussianBlur(x * y, (11, 11), 1.5) - mu_x * mu_y
        num = (2 * mu_x * mu_y + C1) * (2 * sig_xy + C2)
        den = (mu_x * mu_x + mu_y * mu_y + C1) * (sig_x + sig_y + C2)
        vals.append(float(np.mean(num / den)))
    return float(np.mean(vals))

def compute_ms_ssim(img1, img2):
    a, b = img1.astype(np.float64), img2.astype(np.float64)
    s1 = compute_ssim_single(a, b)
    a2, b2 = cv2.pyrDown(a), cv2.pyrDown(b)
    s2 = compute_ssim_single(a2, b2)
    a3, b3 = cv2.pyrDown(a2), cv2.pyrDown(b2)
    s3 = compute_ssim_single(a3, b3)
    return 0.45 * s1 + 0.35 * s2 + 0.20 * s3

def flatness_ratio(img):
    gray = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY).astype(np.float32)
    mag = np.hypot(cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3))
    return float(np.mean(mag < 12.0))

def color_dist_sim(lab1, lab2):
    # 使用軟平滑 1D 邊際分佈交集（L, a, b 三通道，避免細微量化格差導致硬零分）
    sims = []
    ranges = [(0, 100), (-110, 110), (-110, 110)]
    for ch, (lo, hi) in enumerate(ranges):
        h1, _ = np.histogram(lab1[:, :, ch], bins=24, range=(lo, hi), density=True)
        h2, _ = np.histogram(lab2[:, :, ch], bins=24, range=(lo, hi), density=True)
        # 輕微 1D 核平滑模擬感知色容差
        k = np.array([0.2, 0.6, 0.2])
        h1, h2 = np.convolve(h1, k, mode="same"), np.convolve(h2, k, mode="same")
        h1 /= max(1e-8, np.sum(h1))
        h2 /= max(1e-8, np.sum(h2))
        sims.append(float(np.sum(np.minimum(h1, h2))))
    return float(np.mean(sims))

def edge_align_sim(img1, img2):
    e1 = cv2.Canny(cv2.cvtColor(img1, cv2.COLOR_RGB2GRAY), 45, 130)
    e2 = cv2.Canny(cv2.cvtColor(img2, cv2.COLOR_RGB2GRAY), 45, 130)
    k = np.ones((5, 5), np.uint8)
    d1, d2 = cv2.dilate(e1, k) > 0, cv2.dilate(e2, k) > 0
    b1, b2 = e1 > 0, e2 > 0
    prec = float(np.sum(b1 & d2)) / max(1, int(np.sum(b1)))
    rec = float(np.sum(b2 & d1)) / max(1, int(np.sum(b2)))
    return 2 * prec * rec / max(1e-6, prec + rec)

def evaluate_pair(pred_rgb, target_rgb):
    lab_p = rgb_to_std_lab(pred_rgb)
    lab_t = rgb_to_std_lab(target_rgb)
    de = np.sqrt(np.sum((lab_p - lab_t) ** 2, axis=2))
    mean_de = float(np.mean(de))
    # 標準 CIE Lab 感知相似度：dE=0 -> 100%, dE=10 -> 88%, dE=20 -> 76%
    pixel_sim = max(0.0, 1.0 - mean_de / 85.0)
    ms_ssim = max(0.0, compute_ms_ssim(pred_rgb, target_rgb))
    hist_sim = max(0.0, color_dist_sim(lab_p, lab_t))
    fp, ft = flatness_ratio(pred_rgb), flatness_ratio(target_rgb)
    flat_sim = max(0.0, 1.0 - abs(fp - ft) * 1.5)
    edge_sim = edge_align_sim(pred_rgb, target_rgb)

    overall = (0.28 * pixel_sim + 0.27 * ms_ssim + 0.15 * hist_sim + 0.15 * flat_sim + 0.15 * edge_sim) * 100.0
    return {
        "overall": round(overall, 2),
        "pixel": round(pixel_sim * 100, 1),
        "ssim": round(ms_ssim * 100, 1),
        "hist": round(hist_sim * 100, 1),
        "flat": round(flat_sim * 100, 1),
        "edge": round(edge_sim * 100, 1),
        "mean_de": round(mean_de, 2),
        "flat_pred": round(fp * 100, 1),
        "flat_tgt": round(ft * 100, 1),
    }

def rasterize_scene(scene_json_path):
    with open(scene_json_path, "r", encoding="utf-8") as f:
        sc = json.load(f)
    w, h = int(sc["width"]), int(sc["height"])
    bg = sc["bgColor"].lstrip("#")
    canvas = np.zeros((h, w, 3), dtype=np.uint8)
    canvas[:, :] = [int(bg[0:2], 16), int(bg[2:4], 16), int(bg[4:6], 16)]

    for sh in sc["shapes"]:
        hx = sh["fill"].lstrip("#")
        col = (int(hx[0:2], 16), int(hx[2:4], 16), int(hx[4:6], 16))
        rings = [np.round(np.array(r, dtype=np.float32)).astype(np.int32) for r in sh["subpaths"] if len(r) >= 3]
        if not rings:
            continue
        if len(rings) == 1:
            cv2.fillPoly(canvas, rings, col, lineType=cv2.LINE_AA)
        else:
            mask = np.zeros((h, w), dtype=np.uint8)
            for ring in rings:
                tmp = np.zeros((h, w), dtype=np.uint8)
                cv2.fillPoly(tmp, [ring], 1, lineType=cv2.LINE_8)
                mask ^= tmp
            canvas[mask == 1] = col
    return canvas

if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "--decode":
        idx, w, h, out_bin = int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
        name, src_f, tgt_f = PAIRS[idx]
        src = load_rgb(os.path.join(BENCH_DIR, src_f), w, h)
        rgba = np.dstack([src, np.full((h, w), 255, dtype=np.uint8)])
        with open(out_bin, "wb") as f:
            f.write(rgba.tobytes())
        print(json.dumps({"name": name, "src": src_f, "tgt": tgt_f}))
    elif cmd == "--score":
        idx, scene_json = int(sys.argv[2]), sys.argv[3]
        out_compare = sys.argv[4] if len(sys.argv) > 4 else ""
        name, src_f, tgt_f = PAIRS[idx]
        pred = rasterize_scene(scene_json)
        h, w = pred.shape[:2]
        src = load_rgb(os.path.join(BENCH_DIR, src_f), w, h)
        tgt = load_rgb(os.path.join(BENCH_DIR, tgt_f), w, h)
        res_pred = evaluate_pair(pred, tgt)
        res_raw = evaluate_pair(src, tgt)
        if out_compare:
            comp = np.vstack([pred, tgt])
            Image.fromarray(comp).save(out_compare, quality=92)
        print(json.dumps({"name": name, "pred": res_pred, "raw_vs_tgt": res_raw}, ensure_ascii=False))
