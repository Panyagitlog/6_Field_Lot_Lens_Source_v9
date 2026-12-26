// Image pre-processing for OCR. Pure functions over RGBA pixel arrays so they
// can be unit-tested without a browser.
//
// Why: certificates carry a guilloche border and a pale watermark. Feeding the
// raw page to Tesseract makes page segmentation latch onto that texture and
// return rotated garbage. Cropping the border, converting to greyscale and
// binarising (dark text vs pale background) fixes this on real samples.

/** Otsu threshold of a 256-bin histogram. */
export function otsuThreshold(histogram) {
  const total = histogram.reduce((s, v) => s + v, 0);
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * histogram[i];
  let wB = 0;
  let sumB = 0;
  let best = -1;
  let threshold = 128;
  for (let t = 0; t < 256; t++) {
    wB += histogram[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * histogram[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const variance = wB * wF * (mB - mF) ** 2;
    if (variance > best) {
      best = variance;
      threshold = t;
    }
  }
  return threshold;
}

/**
 * Convert RGBA pixels (in place) to a black/white image.
 * The threshold is Otsu's, scaled down and clamped so that pale watermarks stay
 * white while dark text stays black.
 * @returns {number} the threshold used
 */
export function binarizeRgba(rgba, { min = 105, max = 150, scale = 0.85 } = {}) {
  const histogram = new Array(256).fill(0);
  const gray = new Uint8Array(rgba.length / 4);
  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    const g = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
    gray[p] = g;
    histogram[g]++;
  }
  const threshold = Math.min(max, Math.max(min, Math.round(otsuThreshold(histogram) * scale)));
  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    const v = gray[p] < threshold ? 0 : 255;
    rgba[i] = rgba[i + 1] = rgba[i + 2] = v;
    rgba[i + 3] = 255;
  }
  return threshold;
}

/** Crop rectangle that removes a decorative border of `fraction` on each side. */
export function borderCrop(width, height, fraction = 0.07) {
  const x = Math.floor(width * fraction);
  const y = Math.floor(height * fraction);
  return { x, y, width: width - 2 * x, height: height - 2 * y };
}

// Sample both outer margins. Only crop a continuous border detected on all edges.
// If an edge of the proposed crop crosses dark strokes, keep the complete page.
export function safeCrop(width,height,at) {
  const full=borderCrop(width,height,0);
  const trim=borderCrop(width,height);
  if(trim.x<5||trim.y<5)return full;
  const hasBorder=(length,depth,pixel)=>{
    let hits=0;
    for(let n=1;n<=60;n++){
      const i=Math.floor(length*n/61);
      for(let j=0;j<depth-2;j+=2){
        if(pixel(i,j)<185){hits++;break;}
      }
    }
    return hits>=40;
  };
  for(const reverse of [false,true]){
    if(!hasBorder(height,trim.x,(i,j)=>at(reverse?width-1-j:j,i)))return full;
    if(!hasBorder(width,trim.y,(i,j)=>at(i,reverse?height-1-j:j)))return full;
  }
  for(let t=-2;t<=2;t++){
    for(let y=trim.y;y<height-trim.y;y++){
      if(at(trim.x+t,y)<130||at(width-1-trim.x+t,y)<130)return full;
    }
    for(let x=trim.x;x<width-trim.x;x++){
      if(at(x,trim.y+t)<130||at(x,height-1-trim.y+t)<130)return full;
    }
  }
  return trim;
}
