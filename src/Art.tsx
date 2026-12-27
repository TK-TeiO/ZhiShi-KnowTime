export function Hills({ night = false }: { night?: boolean }) {
  return (
    <svg
      className="hills"
      viewBox="0 0 640 345"
      preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="sky" x1="0" x2=".8" y1=".2" y2="1">
          <stop stopColor="var(--soft)" />
          <stop offset=".72" stopColor="var(--sky, #ffe9c6)" />
          <stop offset="1" stopColor="var(--horizon, #ffd5a8)" />
        </linearGradient>
        <linearGradient id="mist">
          <stop stopColor="var(--soft)" />
          <stop offset=".35" stopColor="var(--soft)" stopOpacity=".93" />
          <stop offset=".78" stopColor="var(--soft)" stopOpacity="0" />
        </linearGradient>
        <g id="pine">
          <path d="M0 0L-5 14 -2 13 -10 27 -6 26 -15 43 -9 41 -19 58 -3 55 -2 68 2 68 3 55 19 58 9 41 15 43 6 26 10 27 2 13 5 14Z" />
        </g>
      </defs>
      <path fill="url(#sky)" d="M0 0H640V345H0Z" />
      <circle
        cx="523"
        cy="91"
        r={night ? 47 : 51}
        fill="var(--halo, #fff5d0)"
        opacity=".6"
      />
      <circle cx="523" cy="91" r={night ? 32 : 40} fill="var(--sun, #f8ac6d)" />
      <path
        fill="var(--cloud, #fdf8e8)"
        d="M406 108q35-8 53-6q12-10 32 0l61 6M536 60l55-8q12-8 21-2l34 4"
      />
      <path
        fill="var(--far, color-mix(in srgb,var(--green) 22%,white))"
        d="M0 228L288 176L323 165L380 182L410 170L456 149L483 158L524 136L540 138L578 118L594 120L640 98V345H0"
      />
      <path
        fill="var(--ridge, color-mix(in srgb,var(--green) 45%,white))"
        d="M0 260L285 191L323 181L408 205L450 196L477 184L507 186L560 161L589 154L640 127V345H0"
      />
      <path
        fill="var(--shore, var(--tint))"
        d="M0 270L226 196L345 219L407 232L475 216L575 191L640 151V345H0"
      />
      <path
        fill="var(--lake, color-mix(in srgb,var(--green) 22%,white))"
        d="M0 235H574Q426 244 487 252T452 281Q394 292 450 345H0Z"
      />
      <path
        stroke="#fff4d7"
        strokeWidth="2.4"
        fill="none"
        d="M384 247h69m-50 8h78m-118 18h43m15 7h58m-90 19h48"
      />
      <path
        fill="var(--shore, #427c70)"
        d="M640 196Q566 213 532 235T430 271Q363 285 317 345H640Z"
      />
      <g fill="var(--shore, #427c70)">
        {Array.from({ length: 34 }, (_, i) => (
          <use
            key={i}
            href="#pine"
            transform={
              "translate(" +
              (396 + i * 7.6) +
              " " +
              (277 - i * 2.5 - ((i * 17) % 24)) +
              ") scale(" +
              (0.25 + (i % 5) * 0.088) +
              ")"
            }
          />
        ))}
      </g>
      <path
        fill="var(--pines, color-mix(in srgb,var(--green) 80%,black))"
        d="M640 235Q528 241 477 292L324 345H640Z"
      />
      <g fill="var(--pines, color-mix(in srgb,var(--green) 80%,black))">
        {Array.from({ length: 19 }, (_, i) => (
          <use
            key={i}
            href="#pine"
            transform={
              "translate(" +
              (422 + i * 12) +
              " " +
              (301 - i * 7 - ((i * 13) % 39)) +
              ") scale(" +
              (0.4 + i * 0.055) +
              ")"
            }
          />
        ))}
      </g>
      <path
        stroke={night ? "#a1adca" : "#455f58"}
        strokeWidth="2"
        strokeLinecap="round"
        fill="none"
        d="M395 84q7-1 11 4q0-6 9-10m15-16q5 0 7 3q1-4 7-7m-2 35q4 0 7 3q2-5 7-6"
      />
      {night && (
        <g fill="#f3f7ff" opacity=".84">
          {[
            [384, 36],
            [333, 67],
            [470, 31],
            [591, 88],
            [448, 102],
            [563, 25],
            [605, 53],
            [371, 110],
            [493, 120],
          ].map(([x, y], i) => (
            <circle key={x} cx={x} cy={y} r={i % 3 === 0 ? 1.7 : 1} />
          ))}
        </g>
      )}
      <path fill="url(#mist)" d="M0 0H640V345H0Z" />
    </svg>
  );
}
