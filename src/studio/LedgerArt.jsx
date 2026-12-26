import React, { memo, useId } from "react";

// A vector illustration for the payroll workflow. Only the sheet groups move.
export default memo(function LedgerArt({ className = "" }) {
  const prefix = "ledger" + useId().replace(/[^a-z0-9]/gi, "");
  const ref = (n) => "url(#" + prefix + n + ")";
  const link = (n) => "#" + prefix + n;
  const linear = (name, cols, axis = { x2: "100%", y2: "100%" }) => (
    <linearGradient id={prefix + name} {...axis}>
      {cols.map((v, i) => (
        <stop
          key={i}
          offset={i / (cols.length - 1)}
          stopColor={v[0]}
          stopOpacity={v[1] ?? 1}
        />
      ))}
    </linearGradient>
  );
  return (
    <svg
      className={"st-art " + className}
      viewBox="0 0 700 234"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        {linear(
          "ribbon",
          [
            ["#40c463", 0],
            ["#71d38d", 0.38],
            ["#95deb2", 0.9],
            ["#6dd27e", 0.85],
            ["#57cb64", 0.05],
          ],
          { x2: "100%", y2: "0%" },
        )}
        {linear("glass", [
          ["#54ca84", 0.76],
          ["#2c8c48", 0.84],
          ["#2c9043", 0.93],
          ["#36af4d", 0.97],
        ])}
        {linear(
          "side",
          [
            ["#8fdca8"],
            ["#256339"],
            ["#34a954"],
            ["#b2e7b9"],
            ["#29833a"],
            ["#78d585"],
          ],
          { x2: "100%", y2: "0%" },
        )}
        {linear("shine", [["#f4fcf5"], ["#7ad689"], ["#aee6c2"], ["#c2ecd1"]])}
        {linear("face", [["#43a360"], ["#34974f"], ["#267938"], ["#2b8c3d"]])}
        {linear("stripe", [["#edfaef"], ["#9de0aa"]])}
        {linear("seal", [["#6fd27e"], ["#3fc457"], ["#77d58f"]])}
        {linear("paper", [["#cbefd5"], ["#7cd693"], ["#8ddcab"]])}
        <radialGradient id={prefix + "aura"}>
          <stop stopColor="#49c766" stopOpacity=".45" />
          <stop offset="1" stopColor="#57cb7a" stopOpacity="0" />
        </radialGradient>
        <pattern
          id={prefix + "dots"}
          width="20"
          height="20"
          patternUnits="userSpaceOnUse"
        >
          <circle cx="10" cy="10" r=".8" fill="#ade6ba" opacity=".28" />
        </pattern>
        <pattern
          id={prefix + "grid"}
          width="60"
          height="28"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M0 14 30 0 60 14 30 28Z"
            stroke="#b0e7bc"
            strokeWidth=".5"
            opacity=".26"
          />
        </pattern>
        <radialGradient id={prefix + "fade"}>
          <stop offset="0" stopColor="white" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <mask id={prefix + "mask"}>
          <ellipse cx="422" cy="124" rx="340" ry="148" fill={ref("fade")} />
        </mask>
        <filter
          id={prefix + "bloom"}
          x="-55%"
          width="210%"
          y="-70%"
          height="240%"
        >
          <feGaussianBlur stdDeviation="5" />
        </filter>
        <g id={prefix + "plate"}>
          <path
            d="M-136 0v6q0 4 8 8l112 52q16 8 32 0l112-52q8-4 8-8V0Z"
            fill={ref("side")}
          />
          <rect
            x="-98"
            y="-98"
            width="196"
            height="196"
            rx="18"
            transform="matrix(.73 .34 -.73 .34 0 0)"
            fill={ref("glass")}
            stroke={ref("shine")}
            strokeWidth="2.2"
          />
          <path
            d="M-133 6-16 60q16 8 32 0L132 6"
            stroke="#a8e4b2"
            strokeWidth=".9"
            opacity=".8"
          />
        </g>
      </defs>
      <ellipse cx="410" cy="122" rx="340" ry="183" fill={ref("aura")} />
      <g mask={ref("mask")}>
        <path fill={ref("dots")} d="M0 0h700v234H0z" />
        <path fill={ref("grid")} d="M0 0h700v234H0z" />
      </g>
      <g stroke={ref("ribbon")}>
        {Array.from({ length: 25 }, (_, i) => (
          <path
            key={i}
            d={`M0 ${145 + i * 3} C120 ${12 + i * 7} 155 ${43 + i * 6} 300 ${155 - i * 3} S528 ${200 - i * 4} 731 ${5 + i * 5}`}
            opacity={i % 6 === 0 ? 0.65 : 0.38}
            strokeWidth={i % 6 === 0 ? 1.1 : 0.7}
          />
        ))}
      </g>
      <g transform="translate(411 81)">
        <g opacity=".7" stroke={ref("ribbon")}>
          <path
            d="M-142 25-202-3h-98M-96 87l-45 23h-97M94 85l50 24h92M70-15l65-30h91"
            strokeWidth="1.3"
          />
          <path
            d="M-237 80h60l47-22M106 51l52-24h60M-151 144l66-31"
            strokeDasharray="4 5"
            stroke="#9ee1b0"
          />
        </g>
        <g fill="#b4e8bd">
          {[
            [-202, -3],
            [-141, 110],
            [-238, 110],
            [144, 109],
            [185, 27],
            [135, -45],
            [-177, 80],
            [-153, -40],
            [253, 67],
          ].map(([x, y], i) => (
            <g key={i} transform={`translate(${x} ${y})`}>
              <circle r="5" opacity=".18" />
              <circle r="1.8" />
            </g>
          ))}
        </g>
        <ellipse cy="96" rx="145" ry="51" fill={ref("aura")} />
        <use href={link("plate")} y="62" opacity=".58" />
        <use href={link("plate")} y="43" opacity=".75" />
        <g className="st-middle">
          <use href={link("plate")} y="23" />
          <path
            d="M-127 31-14 83q14 7 28 0l113-52"
            stroke="#75d483"
            strokeWidth="6"
            filter={ref("bloom")}
          />
        </g>
        <g className="st-float">
          <use href={link("plate")} />
          <g transform="matrix(.73 .34 -.73 .34 0 0)">
            <rect
              x="-96"
              y="-96"
              width="192"
              height="192"
              rx="16"
              fill={ref("face")}
            />
            <rect
              x="-86"
              y="-86"
              width="172"
              height="172"
              rx="12"
              stroke="white"
              strokeOpacity=".32"
              strokeDasharray="4 3"
            />
            <path
              d="M-65-57h43m-43 14h28"
              stroke={ref("stripe")}
              strokeWidth="7"
              strokeLinecap="round"
            />
            <path
              d="M-66-16H65M-66 39H65"
              stroke="#bae9c0"
              strokeWidth="2"
              opacity=".7"
            />
            {[-1, 0, 1, 2].map((v, i) => (
              <path
                key={v}
                d={`M-64 ${v * 13 + 5}h${i % 2 ? 53 : 70}m${i % 2 ? 46 : 29} 0h27`}
                stroke="#c1ecc8"
                strokeWidth="4.5"
                strokeLinecap="round"
                opacity=".74"
              />
            ))}
            <path
              d="M-63 58h40m36 0h50"
              stroke="#e0f5e3"
              strokeWidth="8"
              strokeLinecap="round"
            />
            <circle cx="48" cy="-52" r="24" fill={ref("seal")} />
            <path
              d="M38-66h21M38-58h21M42-66c19 0 17 17-3 17l15 12"
              stroke="#1d5f2b"
              strokeWidth="4.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
          <path
            d="M-135-2-16-60q16-8 32 0l116 54"
            stroke="#dff5e2"
            strokeWidth="1.7"
          />
        </g>
        <g transform="translate(-160 16) skewY(18)">
          <rect
            x="-33"
            y="-26"
            width="59"
            height="53"
            rx="9"
            fill="#408f5e"
            stroke="#a1e2ba"
          />
          <rect
            x="-30"
            y="-29"
            width="59"
            height="53"
            rx="9"
            fill={ref("paper")}
            stroke="#ddf5e4"
          />
          <rect
            x="-19"
            y="-18"
            width="37"
            height="32"
            rx="3"
            fill="#2d7c45"
            fillOpacity=".65"
            stroke="#f7fcf9"
            strokeWidth="1.5"
          />
          <path
            d="M-19-9H18M-19-1H18M-19 7H18M-7-9v23m13-23v23"
            stroke="#edfaef"
            strokeWidth="1.5"
          />
        </g>
        <g transform="translate(139 3) skewY(-21)">
          <circle
            cy="4"
            cx="-3"
            r="29"
            fill="#237333"
            stroke="#3bc053"
            strokeWidth="2"
          />
          <circle
            r="29"
            fill={ref("seal")}
            stroke="#cdf0d2"
            strokeWidth="1.8"
          />
          <circle r="24" fill="#194f28" fillOpacity=".4" />
          <path
            d="m-11 0 7 8 16-17"
            stroke="#e7f8ea"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="5"
          />
        </g>
      </g>
    </svg>
  );
});
