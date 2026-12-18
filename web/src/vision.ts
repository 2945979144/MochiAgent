// On-Device Visual Scene Perception & High-Aesthetic Life Photo Presets
// Extracts color palette, luminance, warmth, and semantic scene cues on <canvas>
// so multimodal photo sharing works seamlessly with DeepSeek text+tool endpoints without HTTP 400 errors.

export interface AnalyzedPhoto {
  thumbnailDataUrl: string;
  visualSummary: string;
  defaultCaption?: string;
}

export interface PhotoPreset {
  id: string;
  title: string;
  emoji: string;
  caption: string;
  visualSummary: string;
  renderCard: () => string;
}

function paintPresetDataUrl(kind: 'souffle' | 'ramen' | 'sunset_street'): string {
  const c = document.createElement('canvas');
  c.width = 480;
  c.height = 360;
  const ctx = c.getContext('2d')!;

  if (kind === 'souffle') {
    const g = ctx.createLinearGradient(0, 0, 480, 360);
    g.addColorStop(0, '#FFF1EE');
    g.addColorStop(1, '#F8D5CE');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 480, 360);
    // Plate
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.ellipse(240, 260, 165, 48, 0, 0, Math.PI * 2);
    ctx.fill();
    // Fluffy souffle pancakes
    ctx.fillStyle = '#F3B86B';
    ctx.beginPath();
    ctx.roundRect(145, 178, 190, 74, 34);
    ctx.fill();
    ctx.fillStyle = '#F7C982';
    ctx.beginPath();
    ctx.roundRect(158, 128, 164, 66, 32);
    ctx.fill();
    // Whipped cream cloud
    ctx.fillStyle = '#FFFDF9';
    ctx.beginPath();
    ctx.arc(240, 124, 44, Math.PI, 0);
    ctx.arc(208, 128, 26, Math.PI, 0);
    ctx.arc(272, 128, 26, Math.PI, 0);
    ctx.fill();
    // Strawberries
    [
      [226, 98],
      [256, 102],
      [182, 238],
      [296, 240],
    ].forEach(([sx, sy]) => {
      ctx.fillStyle = '#E63956';
      ctx.beginPath();
      ctx.arc(sx, sy, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFD6DE';
      ctx.beginPath();
      ctx.arc(sx - 4, sy - 4, 3, 0, Math.PI * 2);
      ctx.fill();
    });
  } else if (kind === 'ramen') {
    const g = ctx.createLinearGradient(0, 0, 0, 360);
    g.addColorStop(0, '#2A1912');
    g.addColorStop(1, '#4B2E1E');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 480, 360);
    // Warm izakaya bokeh
    ['rgba(255,190,110,0.22)', 'rgba(255,140,80,0.18)'].forEach((col, i) => {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(110 + i * 260, 70, 48, 0, Math.PI * 2);
      ctx.fill();
    });
    // Ramen bowl
    ctx.fillStyle = '#1E1B1A';
    ctx.beginPath();
    ctx.ellipse(240, 220, 148, 86, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#E8B872';
    ctx.beginPath();
    ctx.ellipse(240, 214, 130, 70, 0, 0, Math.PI * 2);
    ctx.fill();
    // Soft-boiled egg
    ctx.fillStyle = '#FFFDF7';
    ctx.beginPath();
    ctx.ellipse(285, 202, 28, 22, 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#F27D24';
    ctx.beginPath();
    ctx.arc(285, 202, 12, 0, Math.PI * 2);
    ctx.fill();
    // Scallions & steam
    ctx.strokeStyle = 'rgba(255,255,255,0.34)';
    ctx.lineWidth = 4;
    [200, 240, 280].forEach((x) => {
      ctx.beginPath();
      ctx.moveTo(x, 140);
      ctx.quadraticCurveTo(x - 14, 108, x + 8, 78);
      ctx.stroke();
    });
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, 360);
    g.addColorStop(0, '#3B265E');
    g.addColorStop(0.55, '#E47864');
    g.addColorStop(1, '#F9C479');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 480, 360);
    ctx.fillStyle = 'rgba(255, 238, 190, 0.9)';
    ctx.beginPath();
    ctx.arc(330, 198, 38, 0, Math.PI * 2);
    ctx.fill();
    // City skyline silhouette
    ctx.fillStyle = '#23162B';
    [
      [0, 250, 90, 110],
      [85, 225, 75, 135],
      [155, 262, 95, 98],
      [245, 238, 70, 122],
      [310, 268, 90, 92],
      [395, 232, 90, 128],
    ].forEach(([x, y, w, h]) => ctx.fillRect(x, y, w, h));
  }
  return c.toDataURL('image/jpeg', 0.86);
}

export const PHOTO_PRESETS: PhotoPreset[] = [
  {
    id: 'souffle',
    title: '刚买的草莓舒芙蕾',
    emoji: '🍓',
    caption: '终于吃上厚厚的草莓奶油舒芙蕾啦，第一口先喂你！',
    visualSummary: '暖粉柔和甜品店光线，白色瓷盘上叠着两层蓬松金黄舒芙蕾松饼，覆满雪白鲜奶油与鲜红草莓，氛围治愈甜美。',
    renderCard: () => paintPresetDataUrl('souffle'),
  },
  {
    id: 'ramen',
    title: '深夜热腾腾豚骨拉面',
    emoji: '🍜',
    caption: '忙到现在才吃上晚饭，一碗热乎乎的溏心蛋拉面～',
    visualSummary: '深夜暖黄居酒屋灯光虚化背景，黑色陶碗盛着浓郁金黄豚骨汤面与橘红流心溏心蛋，冒着袅袅热气。',
    renderCard: () => paintPresetDataUrl('ramen'),
  },
  {
    id: 'sunset_street',
    title: '下班路上的橘紫晚霞',
    emoji: '🌇',
    caption: '今天下班抬头看到超级温柔的晚霞，第一时间拍给你看',
    visualSummary: '黄昏城市天际线剪影上方铺开紫罗兰与橘金色渐变晚霞，金色落日余晖柔和温暖。',
    renderCard: () => paintPresetDataUrl('sunset_street'),
  },
];

export async function analyzeUploadedImageFile(file: File): Promise<AnalyzedPhoto> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
  return analyzeImageDataUrl(dataUrl, file.name);
}

export async function analyzeImageDataUrl(rawDataUrl: string, fileName = ''): Promise<AnalyzedPhoto> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('解析图片失败'));
    el.src = rawDataUrl;
  });

  const maxSide = 540;
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(32, Math.round(img.naturalWidth * scale));
  const h = Math.max(32, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, w, h);

  const sample = ctx.getImageData(0, 0, w, h).data;
  let rSum = 0, gSum = 0, bSum = 0, lumSum = 0, count = 0;
  for (let i = 0; i < sample.length; i += 16) {
    const r = sample[i];
    const g = sample[i + 1];
    const b = sample[i + 2];
    rSum += r;
    gSum += g;
    bSum += b;
    lumSum += 0.299 * r + 0.587 * g + 0.114 * b;
    count++;
  }
  const rAvg = rSum / Math.max(1, count);
  const gAvg = gSum / Math.max(1, count);
  const bAvg = bSum / Math.max(1, count);
  const lum = lumSum / Math.max(1, count);

  const lightMood = lum > 175 ? '明亮清透' : lum > 105 ? '柔和自然光' : '静谧夜景/室内柔暗氛围';
  const colorTone =
    rAvg - bAvg > 28
      ? '暖橘金色调（温馨治愈/美食或落日氛围）'
      : bAvg - rAvg > 24
        ? '清冷蓝紫调（夜色/天空或安静室内）'
        : gAvg > rAvg && gAvg > bAvg
          ? '清新自然绿意色调'
          : '温润中性生活色调';
  const orient = w > h * 1.15 ? '横向宽幅画面' : h > w * 1.15 ? '竖向随手拍特写' : '方正构图';
  const nameHint = fileName ? `，文件名提示「${fileName.replace(/\.[^.]+$/, '').slice(0, 24)}」` : '';

  const thumbnailDataUrl = canvas.toDataURL('image/jpeg', 0.82);
  const visualSummary = `${orient}（${img.naturalWidth}×${img.naturalHeight}），${lightMood}，主视觉呈${colorTone}${nameHint}`;

  return { thumbnailDataUrl, visualSummary };
}
