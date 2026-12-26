const orange = [
  "#FFF0E6",
  "#FFE3D1",
  "#FFCAAB",
  "#FFB07D",
  "#FF9554",
  "#F47B35",
  "#D95D1C",
  "#B84512",
  "#9A3412",
  "#70270C",
];
module.exports = {
  content: [
    "./src/{App,modules/Applications,payroll/*,components/*,studio/*}.jsx",
  ],
  corePlugins: { preflight: false },
  prefix: "lltw-",
  darkMode: ["class", ".night"],
  theme: {
    extend: {
      colors: {
        brand: Object.fromEntries(
          orange.map((hex, i) => [i ? i * 100 : 50, hex]),
        ),
        accent: "var(--accent)",
        raised: "var(--raise)",
        glass: "var(--glass)",
        indigo: "var(--indigo)",
        rail: "var(--rail)",
        onAccent: "var(--on)",
        quiet: "var(--quiet)",
        canvas: "var(--canvas)",
        panel: "var(--panel)",
        ink: "var(--ink)",
        muted: "var(--muted)",
        edge: "var(--edge)",
        success: "var(--success)",
        danger: "var(--danger)",
        warning: "var(--warning)",
        info: "var(--info)",
      },
      borderRadius: {
        control: "var(--radius-control)",
        panel: "var(--radius-card)",
      },
      transitionTimingFunction: { spring: "var(--spring)" },
      fontFamily: {
        sans: ["Inter", "Segoe UI", "sans-serif"],
        mono: ["JetBrains Mono", "monospace"],
      },
    },
  },
};
