/**
 * 5 張構成主義審核基準圖自動化評測器
 * 直接執行瀏覽器端真實 JS 演算法引擎，並透過 eval_helper.py 與 5 張標準圖逐項計分
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runAutoConstructivist } from '../src/core/auto-constructivist.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const HELPER = path.join(ROOT, 'tests', 'eval_helper.py');
const SCRATCH = process.env.BENCH_SCRATCH || path.join(ROOT, '.tmp-eval');
fs.mkdirSync(SCRATCH, { recursive: true });

const workW = Number(process.env.WORK_W || 800);
const workH = Number(process.env.WORK_H || 450);
const outW = 960;
const outH = 540;
const saveImgs = process.env.SAVE_IMGS === '1';

let sumOverall = 0;
let sumRaw = 0;
console.log(`=== 5-Image Benchmark Evaluation (work=${workW}x${workH}, out=${outW}x${outH}) ===`);

for (let i = 0; i < 5; i++) {
  const binPath = path.join(SCRATCH, `in_${i}.bin`);
  const jsonPath = path.join(SCRATCH, `out_${i}.json`);
  const cmpPath = saveImgs ? path.join(SCRATCH, `cmp_${i}.jpg`) : '';

  execFileSync('python', [HELPER, '--decode', String(i), String(workW), String(workH), binPath], { encoding: 'utf8' });
  const buf = fs.readFileSync(binPath);
  const rgba = new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.byteLength);

  const scene = runAutoConstructivist(rgba, workW, workH, outW, outH);
  fs.writeFileSync(jsonPath, JSON.stringify({ width: scene.width, height: scene.height, bgColor: scene.bgColor, shapes: scene.shapes }));

  const args = [HELPER, '--score', String(i), jsonPath];
  if (cmpPath) args.push(cmpPath);
  const out = JSON.parse(execFileSync('python', args, { encoding: 'utf8' }));
  const p = out.pred;
  const r = out.raw_vs_tgt;
  sumOverall += p.overall;
  sumRaw += r.overall;

  console.log(
    `${out.name.padEnd(14)} | Overall=${p.overall.toFixed(2)}% (raw=${r.overall.toFixed(2)}%) | ` +
    `Pix=${p.pixel}% SSIM=${p.ssim}% Hist=${p.hist}% Flat=${p.flat}%(${p.flat_pred}/${p.flat_tgt}) Edge=${p.edge}% | ` +
    `dE=${p.mean_de} | blocks=${scene.metrics.regionCount} time=${scene.metrics.totalMs.toFixed(0)}ms`
  );

  fs.rmSync(binPath, { force: true });
  fs.rmSync(jsonPath, { force: true });
}

console.log(`\nAVERAGE OVERALL SIMILARITY: ${(sumOverall / 5).toFixed(2)}%  (Raw Input Baseline: ${(sumRaw / 5).toFixed(2)}%)`);
if (!saveImgs) fs.rmSync(SCRATCH, { recursive: true, force: true });
