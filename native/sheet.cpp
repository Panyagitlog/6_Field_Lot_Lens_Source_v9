// Tabular SpreadsheetML only. Complex cells are rejected and handled by the
// existing full workbook reader. Never evaluate formulas or coerce IDs.
using u8 = unsigned char;
using u32 = unsigned;
#define API(name) extern "C" __attribute__((export_name(#name)))
enum Kind : u32 { Empty, Text, Number, Shared, Boolean };
static bool space(u8 c) {
  return c == ' ' || c == '\r' || c == '\n' || c == '\t';
}
struct Span {
  const u8 *p;
  const u8 *end;
  bool is(const char *s) const {
    auto a = p;
    while (*s && a < end && *s == *a) {
      ++s;
      ++a;
    }
    return !*s && a == end;
  }
  int positive(int limit) const {
    if (p >= end)
      return -1;
    int n = 0;
    for (auto a = p; a < end; ++a) {
      if (*a < '0' || *a > '9')
        return -1;
      n = n * 10 + (*a - '0');
      if (n > limit)
        return -1;
    }
    return n;
  }
};
struct Attributes {
  Span ref{nullptr, nullptr}, type{nullptr, nullptr};
  int style = 0;
  bool empty = false;
};
struct Reader {
  const u8 *p, *end;
  void spaces() {
    while (p != end && space(*p))
      ++p;
  }
  bool take(const char *literal) {
    auto a = p;
    for (; *literal; ++literal)
      if (a == end || *a++ != *literal)
        return false;
    p = a;
    return true;
  }
  bool attributes(Attributes &attr) {
    for (;;) {
      spaces();
      if (take("/>")) {
        attr.empty = true;
        return true;
      }
      if (take(">"))
        return true;
      auto begin = p;
      while (p < end && *p != '=' && *p != '<' && *p != '>' && !space(*p))
        p++;
      Span key{begin, p};
      if (begin == p || !take("=\""))
        return false;
      begin = p;
      while (p < end && *p != '"' && *p != '<')
        p++;
      Span val{begin, p};
      if (!take("\""))
        return false;
      if (key.is("r")) {
        if (attr.ref.p)
          return false;
        attr.ref = val;
      } else if (key.is("t")) {
        if (attr.type.p)
          return false;
        attr.type = val;
      } else if (key.is("s")) {
        attr.style = val.positive(65535);
        if (attr.style < 0)
          return false;
      } else if (key.is("cm") || key.is("vm"))
        return false;
    }
  }
};
struct Cell {
  u32 row, col, kind, style, offset, size;
};
static_assert(sizeof(Cell) == 24);
API(scan) int scan(const u8 *bytes, int size, Cell *out, int capacity) {
  if (size < 0 || size > 4194304 || capacity < 1 || capacity > 200000)
    return -1;
  Reader in{bytes, bytes + size};
  int total = 0, last = 0;
  for (;;) {
    in.spaces();
    if (in.p == in.end)
      return total;
    Attributes r;
    if (!in.take("<row ") || !in.attributes(r) || !r.ref.p)
      return -1;
    const int row = r.ref.positive(1048576);
    if (row <= last || total == capacity)
      return -1;
    last = row;
    out[total++] = {u32(row), 0, Empty, 0, 0, 0};
    if (r.empty)
      continue;
    int prior = 0;
    for (;;) {
      in.spaces();
      if (in.take("</row>"))
        break;
      Attributes cell;
      if (!in.take("<c ") || !in.attributes(cell) || !cell.ref.p ||
          total == capacity)
        return -1;
      auto ref = cell.ref;
      int col = 0;
      while (ref.p != ref.end && *ref.p >= 'A' && *ref.p <= 'Z') {
        col = 26 * col + *ref.p++ - 'A' + 1;
        if (col > 16384)
          return -1;
      }
      if (col <= prior || ref.positive(1048576) != row)
        return -1;
      prior = col;
      const auto t = cell.type;
      const bool inlineStr = t.p && t.is("inlineStr");
      Kind kind = !t.p || t.is("n")          ? Number
                  : inlineStr || t.is("str") ? Text
                  : t.is("s")                ? Shared
                  : t.is("b")                ? Boolean
                                             : Empty;
      if (kind == Empty)
        return -1;
      u32 begin = 0, n = 0;
      if (cell.empty)
        kind = Empty;
      else {
        in.spaces();
        if (in.take("</c>"))
          kind = Empty;
        else {
          if (inlineStr) {
            if (!in.take("<is>") ||
                (!in.take("<t>") && !in.take("<t xml:space=\"preserve\">")))
              return -1;
          } else if (!in.take("<v>"))
            return -1;
          begin = u32(in.p - bytes);
          while (in.p != in.end && *in.p != '<')
            in.p++;
          n = u32(in.p - bytes) - begin;
          if (!in.take(inlineStr ? "</t></is>" : "</v>"))
            return -1;
          in.spaces();
          if (!in.take("</c>") || (!n && kind != Text))
            return -1;
        }
      }
      out[total++] = {u32(row), u32(col), kind, u32(cell.style), begin, n};
    }
  }
}

struct Writer {
  u8 *p, *end;
  bool ok = true;
  void put(u8 c) {
    if (p == end)
      ok = false;
    else
      *p++ = c;
  }
  void str(const char *s) {
    while (*s)
      put(*s++);
  }
  void integer(u32 v) {
    char digits[10];
    int n = 0;
    do {
      digits[n++] = char('0' + v % 10);
      v /= 10;
    } while (v);
    while (n)
      put(digits[--n]);
  }
  void column(u32 c) {
    char digits[3];
    int n = 0;
    while (c) {
      --c;
      digits[n++] = char('A' + c % 26);
      c /= 26;
    }
    while (n)
      put(digits[--n]);
  }
  void text(const u8 *data, u32 n) {
    for (u32 i = 0; i < n; i++) {
      const u8 c = data[i];
      switch (c) {
      case '&':
        str("&amp;");
        break;
      case '<':
        str("&lt;");
        break;
      case '>':
        str("&gt;");
        break;
      case '"':
        str("&quot;");
        break;
      case 39:
        str("&apos;");
        break;
      case '\r':
        str("&#13;");
        break;
      default:
        if (c >= 32 || c == 9 || c == 10)
          put(c);
      }
    }
  }
};
// A bounded block of records. Headers and cell descriptors are 4 little-endian
// integers each. Original numeric text comes from JS Number.toString.
API(writeRows)
int writeRows(const u8 *input, int size, u8 *output, int capacity) {
  if (size < 0 || size > 16777216 || capacity < 0 || capacity > 67108864)
    return -1;
  const u8 *p = input, *end = input + size;
  Writer w{output, output + capacity};
  while (p < end) {
    if (end - p < 16)
      return -1;
    const auto *h = reinterpret_cast<const u32 *>(p);
    p += 16;
    const u32 row = h[0], height = h[1], style = h[2], count = h[3];
    if (!row || row > 1048576 || count > 16384)
      return -1;
    w.str("<row r=\"");
    w.integer(row);
    w.put('"');
    if (height) {
      w.str(" ht=\"");
      w.integer(height);
      w.str("\" customHeight=\"1\"");
    }
    if (style) {
      w.str(" s=\"");
      w.integer(style);
      w.str("\" customFormat=\"1\"");
    }
    w.put('>');
    u32 prev = 0;
    for (u32 i = 0; i < count; i++) {
      if (end - p < 16)
        return -1;
      const auto *a = reinterpret_cast<const u32 *>(p);
      p += 16;
      u32 col = a[0], fmt = a[1], type = a[2], n = a[3];
      if (n > u32(end - p) || type > Boolean || !col || col > 16384 ||
          col <= prev)
        return -1;
      prev = col;
      w.str("<c r=\"");
      w.column(col);
      w.integer(row);
      w.put('"');
      if (fmt) {
        w.str(" s=\"");
        w.integer(fmt);
        w.put('"');
      }
      if (type == Empty)
        w.str("/>");
      else {
        if (type == Text)
          w.str(" t=\"str\"");
        if (type == Shared)
          w.str(" t=\"s\"");
        if (type == Boolean)
          w.str(" t=\"b\"");
        w.str("><v>");
        w.text(p, n);
        w.str("</v></c>");
      }
      const u32 padded = (n + 3) & ~u32(3);
      if (padded > u32(end - p))
        return -1;
      p += padded;
    }
    w.str("</row>");
    if (!w.ok)
      return -1;
  }
  return int(w.p - output);
}
