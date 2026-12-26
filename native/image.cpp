// Portable, allocation-free pixel processing. A worker owns the memory, and no
// file names, training data or trainee records are passed into this module.
using u8 = unsigned char;
using u32 = unsigned;
#define API(name) extern "C" __attribute__((export_name(#name)))
extern "C" __attribute__((import_module("math"), import_name("sin"))) double
sine(double);
extern "C" __attribute__((import_module("math"), import_name("cos"))) double
cosine(double);
constexpr int min(int a, int b) { return a < b ? a : b; }
constexpr int max(int a, int b) { return a > b ? a : b; }
static int otsu(const u32 *hist, int n, bool cert) {
  double sum = 0, left = 0, best = cert ? -1 : 0;
  int count = 0, t = cert ? 128 : 127;
  for (int i = 0; i < 256; i++)
    sum += double(i) * hist[i];
  for (int i = 0; i < 256; i++) {
    count += hist[i];
    if (!count)
      continue;
    if (count == n)
      break;
    left += double(i) * hist[i];
    double d = left / count - (sum - left) / (n - count);
    double v = double(count) * (n - count);
    v = cert ? v * (d * d) : v * d * d;
    if (v > best) {
      best = v;
      t = i;
    }
  }
  return t;
}
// Coordinates are sampled as in the existing JS pipeline. The smaller target
// dimension always fits into 16 bits. The point count can never exceed 4M.
static double skew(const u8 *g, int w, int h, int threshold, u32 *points) {
  const int step = max(1, max(w, h) / 1000), bh = (h + step - 1) / step,
            bw = (w + step - 1) / step;
  int n = 0;
  for (int y = 0; y < h; y += step)
    for (int x = 0; x < w; x += step)
      if (g[y * w + x] < threshold)
        points[n++] = u32(y / step) << 16 | u32(x / step);
  if (n < 100)
    return 0;
  u32 bins[4010];
  const int len = bh + bw + 8;
  auto score = [&](double deg) {
    double rad = deg * 3.141592653589793 / 180;
    const double c = cosine(rad), s = sine(rad);
    __builtin_memset(bins, 0, len * sizeof(*bins));
    for (int i = 0; i < n; i++) {
      const int k = int(__builtin_floor((points[i] >> 16) * c -
                                        (points[i] & 65535) * s + 0.5)) +
                    bw + 4;
      if (k >= 0 && k < len)
        bins[k]++;
    }
    double result = 0;
    for (int j = 0; j < len; j++)
      result += double(bins[j]) * bins[j];
    return result;
  };
  double angle = 0, best = -1;
  auto test = [&](double a) {
    double v = score(a);
    if (v > best) {
      best = v;
      angle = a;
    }
  };
  for (double a = -6; a <= 6.000000001; a += 0.5)
    test(a);
  double coarse = angle;
  for (double a = coarse - 0.5; a <= coarse + 0.500000001; a += 0.1)
    test(a);
  if (__builtin_fabs(angle) < 0.2 || best < score(0) * 1.01)
    return 0;
  return __builtin_floor(angle * 10 + 0.5) / 10;
}
// Bradley threshold using a sliding vertical sum. O(width) scratch replaces
// the old (width+1)*(height+1) double precision integral image.
static void adaptive(const u8 *g, u8 *out, int w, int h, u32 *sums) {
  const int s = max(8, w / 16);
  __builtin_memset(sums, 0, w * sizeof(*sums));
  for (int y = 0; y < min(h, s); y++)
    for (int x = 0; x < w; x++)
      sums[x] += g[y * w + x];
  for (int y = 0; y < h; y++) {
    if (y + s < h)
      for (int x = 0; x < w; x++)
        sums[x] += g[(y + s) * w + x];
    if (y > s)
      for (int x = 0; x < w; x++)
        sums[x] -= g[(y - s - 1) * w + x];
    const int rows = min(y + s, h - 1) - max(0, y - s) + 1;
    u32 sum = 0;
    for (int x = 0; x < min(s, w); x++)
      sum += sums[x];
    for (int x = 0; x < w; x++) {
      if (x + s < w)
        sum += sums[x + s];
      if (x > s)
        sum -= sums[x - s - 1];
      int count = rows * (min(x + s, w - 1) - max(0, x - s) + 1);
      out[y * w + x] = g[y * w + x] * count <= sum * 0.85 ? 0 : 255;
    }
  }
}
// Mode 0 = enrollment grayscale, 1 = adaptive retry, 2 = certificate.
API(processPixels)
double processPixels(u8 *rgba, int w, int h, int mode, int deskew) {
  if (w <= 0 || h <= 0 || w > 16384 || h > 16384 || w * h > 28000000 ||
      mode < 0 || mode > 2)
    return 999;
  const int n = w * h;
  u32 hist[256] = {};
  const bool cert = mode == 2;
  for (int i = 0; i < n; i++) {
    const u8 *p = rgba + 4 * i;
    const int g = cert ? int(0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2] + 0.5)
                       : int(__builtin_nearbyint(
                             (299 * p[0] + 587 * p[1] + 114 * p[2]) / 1000.0));
    rgba[i] = u8(g);
    hist[g]++;
  }
  double result = 0;
  if (cert) {
    int t = min(150, max(105, int(otsu(hist, n, true) * 0.85 + 0.5)));
    result = t;
    for (int i = 0; i < n; i++)
      rgba[i] = rgba[i] < t ? 0 : 255;
  } else {
    int lo = 0, hi = 255, acc = 0;
    while (lo < 255 && (acc += hist[lo]) < n / 100.0)
      ++lo;
    acc = 0;
    while (hi > 0 && (acc += hist[hi]) < n / 100.0)
      --hi;
    if (hi - lo >= 16) {
      u8 lut[256];
      u32 mapped[256] = {};
      const double scale = 255.0 / (hi - lo);
      for (int i = 0; i < 256; i++) {
        lut[i] =
            u8(min(255, max(0, int(__builtin_nearbyint((i - lo) * scale)))));
        mapped[lut[i]] += hist[i];
      }
      for (int i = 0; i < n; i++)
        rgba[i] = lut[rgba[i]];
      __builtin_memcpy(hist, mapped, sizeof(hist));
    }
    u32 *scratch = reinterpret_cast<u32 *>(rgba + 4 * n);
    if (deskew)
      result = skew(rgba, w, h, otsu(hist, n, false), scratch);
    if (mode == 1) {
      adaptive(rgba, rgba + n, w, h, scratch);
      __builtin_memcpy(rgba, rgba + n, n);
    }
  }
  // Expand backwards because the grayscale data occupies the start of rgba.
  for (int i = n - 1; i >= 0; --i) {
    const u32 p = 0xff000000u | u32(rgba[i]) * 0x10101u;
    __builtin_memcpy(rgba + 4 * i, &p, 4);
  }
  return result;
}

// Construct short uncompressed multi-page grayscale TIFFs in memory for the
// native Tesseract CLI. Every field is a page, including empty fields.
static void put32(u8 *p, u32 v) { __builtin_memcpy(p, &v, 4); }
static void put16(u8 *p, unsigned short v) { __builtin_memcpy(p, &v, 2); }
API(cropTiff)
int cropTiff(const u8 *pixels, int width, int height, const u32 *ranges,
             int count, int dpi, u8 *dst, int capacity) {
  if (width <= 0 || width > 2000 || height <= 0 || height > 3200 || count < 1 ||
      count > 8 || (dpi != 300 && dpi != 400) || capacity < 8)
    return 0;
  put32(dst, 0x002a4949);
  put32(dst + 4, 8);
  int next = 8;
  for (int i = 0; i < count; i++) {
    u32 y = ranges[i * 2], rows = ranges[i * 2 + 1];
    if (!rows || y >= u32(height) || rows > u32(height) - y)
      return 0;
    const int size = width * rows, base = next,
              rational = base + 2 + 12 * 12 + 4, start = rational + 8;
    next = (start + size + 1) & ~1;
    if (next > capacity)
      return 0;
    u8 *p = dst + base;
    put16(p, 12);
    p += 2;
    auto tag = [&](int id, int type, u32 v) {
      put16(p, id);
      put16(p + 2, type);
      put32(p + 4, 1);
      put32(p + 8, v);
      p += 12;
    };
    tag(256, 4, width);
    tag(257, 4, rows);
    tag(258, 3, 8);
    tag(259, 3, 1);
    tag(262, 3, 1);
    tag(273, 4, start);
    tag(277, 3, 1);
    tag(278, 4, rows);
    tag(279, 4, size);
    tag(282, 5, rational);
    tag(283, 5, rational);
    tag(296, 3, 2);
    put32(p, i + 1 == count ? 0 : next);
    put32(dst + rational, dpi);
    put32(dst + rational + 4, 1);
    __builtin_memcpy(dst + start, pixels + width * y, size);
    if (size & 1)
      dst[next - 1] = 0;
  }
  return next;
}
