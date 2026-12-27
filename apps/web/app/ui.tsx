import { type Coin } from "@fuse/core";
export function Mark() {
  return (
    <svg
      width="33"
      height="33"
      viewBox="0 0 36 36"
      fill="currentColor"
      aria-hidden
    >
      <path d="M3 6a3 3 0 0 1 3-3h28l-6 8H3zm0 8h23l-6 8H3zm0 11h15L8 35H3z" />
    </svg>
  );
}
export function Logo() {
  return (
    <a className="logo" href="/">
      <Mark />
      Fuse
    </a>
  );
}
export function Token({ coin }: { coin: Coin }) {
  return (
    <svg
      role="img"
      aria-label={coin + " icon"}
      width="26"
      height="26"
      viewBox="0 0 32 32"
    >
      <circle
        cx="16"
        cy="16"
        r="16"
        fill={
          {
            USDC: "#2875ce",
            EURC: "#1746aa",
            XLM: "#15161b",
            PYUSD: "#dbefff",
          }[coin]
        }
      />
      {coin === "XLM" ? (
        <g stroke="white" strokeWidth="2" fill="none">
          <path d="M7 18A9.3 9.3 0 0 1 22 9M25 14A9.3 9.3 0 0 1 10 23M4 20L28 7M4 25L28 12" />
        </g>
      ) : coin === "PYUSD" ? (
        <g transform="skewX(-10)">
          <path fill="#113995" d="M13 6h9c9 0 7 13-1 13h-3v6h-5z" />
          <path
            fill="#0097ea"
            opacity=".85"
            d="M17 11h8c8 0 6 11-1 11h-3v5h-4z"
          />
        </g>
      ) : (
        <>
          <path
            d="M12 5A11.6 11.6 0 0 0 12 27M20 5A11.6 11.6 0 0 1 20 27"
            stroke="white"
            strokeWidth="1.6"
            fill="none"
          />
          <text
            x="16"
            y="22"
            fontSize="17"
            textAnchor="middle"
            fill="white"
            fontWeight="600"
          >
            {coin === "EURC" ? "€" : "$"}
          </text>
        </>
      )}
    </svg>
  );
}
export function Flow({ count }: { count: number }) {
  return (
    <div className="flow">
      <svg
        width="100%"
        height="100%"
        viewBox="0 0 164 168"
        preserveAspectRatio="none"
        aria-hidden
      >
        {Array.from({ length: count }, (_, j) => (
          <path
            key={j}
            d={
              "M 0 " +
              (84 + (j - (count - 1) / 2) * 42) +
              " C 56 " +
              (84 + (j - (count - 1) / 2) * 42) +
              " 30 84 82 84 H 159"
            }
            stroke={["#83b5ff", "#9e90ff", "#697af5", "#7bd6ff"][j]}
            fill="none"
            strokeWidth="2"
          />
        ))}
        <path
          d="M154 79l6 5-6 5"
          fill="none"
          stroke="#697af5"
          strokeWidth="2"
        />
      </svg>
      <span>
        <Mark />
      </span>
    </div>
  );
}
