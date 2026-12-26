import { useId } from "react";

// Paired ornaments and limbs share geometry. All transforms are in the viewBox.
export function Deepseek({ happy = false }: { happy?: boolean }) {
  const id = "maid" + useId().replace(/[^a-zA-Z0-9]/g, "");
  const ink = "#302b49",
    linen = "#fff4e7";
  const paint = (name: string) => "url(#" + id + name + ")";
  const pair = (draw: (side: number) => React.ReactNode) =>
    [0, 1].map((i) => (
      <g key={i} transform={i ? "translate(300 0) scale(-1 1)" : undefined}>
        {draw(i)}
      </g>
    ));
  const bow = (
    <g stroke="#603d34" strokeWidth="1.3" fill="#df9e52">
      <path d="M0 0Q-11-13-10 0T0 2Q11 13 10 0T0 0" />
      <path d="M-2 0L-8-3L-7 3ZM2 0L7-2L7 4Z" fill={ink} />
      <circle r="2.5" />
    </g>
  );
  return (
    <svg
      viewBox="0 0 300 376"
      className={"mascot" + (happy ? " delighted" : "")}
      role="img"
      aria-label="deepseek1号机"
      stroke={ink}
      strokeWidth="2.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <defs>
        {[
          ["hair", "#38436d", "#596fb1", "#84a6ea"],
          ["fringe", "#37416a", "#4c5e91", "#7089ce"],
          ["waves", "#252c51", "#3d5187", "#688fce"],
          ["silk", "#fffbfd", "#f8e7e0", "#ceafa7"],
          ["skirt", "#393856", "#282a4b", "#191f39"],
          ["eye", "#25243e", "#454b70", "#849fc6"],
          ["skin", "#f2b393", "#ffdab7", "#ffd0ac"],
        ].map(([n, a, b, c]) => (
          <linearGradient
            key={n}
            id={id + n}
            x1="0"
            y1="0"
            x2={n === "fringe" || n === "hair" ? "1" : ".28"}
            y2={n === "fringe" ? ".16" : "1"}
          >
            <stop stopColor={a} />
            <stop offset=".64" stopColor={b} />
            <stop offset="1" stopColor={c} />
          </linearGradient>
        ))}
        <radialGradient id={id + "cheek"}>
          <stop stopColor="#ef877f" stopOpacity=".65" />
          <stop offset="1" stopColor="#f38379" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse
        cx="150"
        cy="365"
        rx="103"
        ry="8"
        fill="#18264f"
        opacity=".16"
        stroke="none"
      />
      <g className="fin">
        <path
          d="M110 313Q57 281 43 310Q57 309 63 324Q35 319 14 350Q51 368 100 336Z"
          fill={paint("waves")}
        />
        <path
          d="M29 348Q62 346 79 329"
          stroke="#82aad1"
          strokeWidth="3"
          fill="none"
        />
      </g>
      <path
        d="M53 122Q18 221 45 273Q19 337 83 342L226 330Q276 313 253 248L245 129Z"
        fill={paint("waves")}
      />
      {pair(() => (
        <g className="lock">
          <path
            d="M53 137Q14 190 40 241Q21 233 32 211Q-3 244 36 268Q38 300 17 285Q25 311 58 297Q51 319 38 313Q65 339 94 300L121 205Z"
            fill={paint("waves")}
          />
          <path
            d="M54 165C48 228 9 210 46 256Q32 231 53 223Q36 283 67 293Q46 276 78 258Q97 242 89 190Z"
            fill={paint("hair")}
            strokeWidth="2"
          />
          <path
            d="M58 173Q46 201 69 219Q81 232 67 240Q103 245 98 211L87 164"
            fill={paint("waves")}
          />
          <path
            d="M43 272Q43 285 54 290M53 239L51 252"
            stroke="#8fbbf1"
            opacity=".6"
            fill="none"
            strokeWidth="3.5"
          />
        </g>
      ))}
      {pair(() => (
        <g>
          <path
            d="M109 333Q108 368 127 368Q145 369 139 348L136 329Z"
            fill={ink}
          />
          <path d="M113 343L136 344L137 354Q125 361 113 351Z" fill={linen} />
          <path
            d="M113 349L137 350M118 361L125 363"
            stroke="#73667b"
            strokeWidth="3"
          />
        </g>
      ))}
      <path
        d="M81 299Q66 303 71 311Q55 314 60 321Q43 329 64 337Q65 344 81 344Q87 354 105 351Q111 360 128 356Q138 362 150 358Q162 362 172 356Q189 360 195 351Q215 354 219 344Q235 344 236 337Q257 329 240 321Q245 314 229 311Q234 303 219 299Z"
        fill={paint("silk")}
      />
      {pair(() => (
        <path
          d="M68 335L79 323M83 343L90 330M105 350L111 332M129 355L132 341M143 349L142 354"
          fill="none"
          stroke="#c6a99e"
          strokeWidth="2"
        />
      ))}
      <path
        d="M98 239Q68 274 61 315Q150 364 239 315Q232 274 202 239L182 210L118 210Z"
        fill={paint("skirt")}
      />
      {pair(() => (
        <g>
          <path
            d="M120 248Q86 275 83 324L110 336Q97 309 120 248"
            fill="#434362"
            stroke="none"
          />
          <path
            d="M92 275L77 321L87 325ZM115 285L100 333L115 338Z"
            fill="#1b2036"
            opacity=".8"
            stroke="none"
          />
          <path
            d="M66 310Q104 334 150 335M70 302L78 298L81 310L89 305L99 317Q110 318 117 322L124 320Q133 330 150 328"
            fill="none"
            stroke="#c39365"
            strokeWidth="1.3"
          />
          <path
            d="M125 324L129 315M130 327L134 319M79 303L74 296"
            stroke="#cb9360"
            strokeWidth="1.5"
          />
          <g transform="translate(101 317) rotate(12)">{bow}</g>
        </g>
      ))}
      <path
        d="M144 326L150 322L156 326L150 331Z"
        stroke="#916036"
        fill="#dfac65"
        strokeWidth="1"
      />
      <path
        d="M107 211L124 258L176 258L193 211Q150 198 107 211"
        fill="#2e2f50"
      />
      <path d="M138 218L141 249L159 249L162 218" fill={paint("silk")} />
      {pair(() => (
        <g>
          <path
            d="M118 207Q100 210 109 222Q103 229 115 235Q111 244 123 245L128 256H135L130 212Z"
            fill={paint("silk")}
            stroke="#674e55"
            strokeWidth="1.7"
          />
          <path
            d="M119 220L126 251M112 221L118 225M115 233L120 235"
            stroke="#b99993"
            strokeWidth="1.8"
          />
          <path d="M112 209Q122 195 149 208L149 222Z" fill="#f8e5da" />
          <circle cx="140" cy="252" r="1" fill="#e2b078" stroke="none" />
        </g>
      ))}
      <circle cx="150" cy="239" r="1.8" fill="#644849" stroke="none" />
      <circle cx="150" cy="246" r="1.6" fill="#644849" stroke="none" />
      <path
        d="M117 254Q105 253 107 264Q99 266 102 275Q94 283 103 290Q100 301 112 302Q117 313 128 310Q137 319 150 314Q163 319 172 310Q183 313 188 302Q200 301 197 290Q206 283 198 275Q201 266 193 264Q195 253 183 254Z"
        fill={paint("silk")}
        stroke="#644e59"
        strokeWidth="2"
      />
      {pair(() => (
        <path
          d="M113 260L118 264M105 273L114 275M103 286L113 285M110 298L116 292M123 306L128 299M141 311L142 303"
          stroke="#c2a097"
          strokeWidth="1.6"
        />
      ))}
      <path
        d="M120 254C83 318 217 318 180 254Z"
        fill="#f9e7d7"
        stroke="#a9847d"
        strokeWidth="1.65"
      />
      <path
        d="M121 257L115 270M179 257L185 270M130 260L127 266M170 260L173 266"
        stroke="#d6bbb1"
        strokeWidth="1.6"
      />
      <path
        d="M118 247Q149 252 182 247V256Q149 263 118 256Z"
        fill="#ffeddd"
        stroke="#634d54"
        strokeWidth="2"
      />
      <g stroke="none">
        <path
          d="M136 288Q136 277 147 277Q154 277 160 284Q166 289 168 282Q164 281 166 277Q169 276 171 280Q176 276 178 278Q176 284 172 284Q171 294 159 296Q142 298 136 288"
          fill="#526fa6"
        />
        <path d="M136 287Q144 283 158 296Q139 298 136 287" fill="#98b5da" />
        <circle cx="142" cy="282" r="1" fill={ink} />
        <path
          d="M146 274Q136 272 141 270ZM150 274Q156 267 158 270Q158 272 150 274M148 273Q143 268 148 267Q152 269 148 273"
          fill="#7697bb"
        />
      </g>
      <path
        d="M150 218Q120 199 124 216L128 233L140 229L138 236L146 239L150 228L154 239L162 236L160 229L172 233L176 216Q180 199 150 218"
        fill="#262642"
        stroke="#201e33"
      />
      <path
        d="M143 220L150 213L157 220L150 227Z"
        fill="#5a88a8"
        stroke="#d9a868"
        strokeWidth="1.7"
      />
      {pair(() => (
        <g className="sleeve">
          <path
            d="M79 261Q70 276 81 278Q88 284 96 269"
            fill="#ffc7a4"
            stroke="#593b43"
          />
          <path
            d="M81 248Q71 250 77 257Q75 263 82 264Q84 272 90 270Q97 279 101 265L105 258Z"
            fill={paint("silk")}
            stroke="#624d56"
          />
          <path
            d="M116 213Q101 206 78 248Q85 260 101 264Q113 249 122 229"
            fill={paint("skirt")}
          />
          <path d="M85 241L104 256" stroke="#d7ac75" strokeWidth="1.3" />
          <circle cx="92" cy="253" r="1.3" fill="#edc588" stroke="none" />
        </g>
      ))}

      {pair(() => (
        <g className="clasp">
          <path
            d="M114 209Q95 213 101 237Q109 260 137 235L125 217L113 223"
            fill={paint("skirt")}
          />
          <path
            d="M123 219C125 201 153 205 149 225L142 231Z"
            fill="#ffc5a2"
            stroke="#583843"
          />
          <path
            d="M120 219Q118 211 125 213Q130 210 133 216Q138 215 141 221Q148 221 147 227L141 232Z"
            fill={paint("silk")}
            stroke="#61494a"
            strokeWidth="2"
          />
          <path
            d="M104 233Q106 241 118 247L143 230Q126 226 120 213L107 224"
            fill={paint("skirt")}
          />
          <path
            d="M115 222Q120 231 133 234"
            stroke="#d7ac75"
            strokeWidth="1.5"
            fill="none"
          />
          <circle cx="121" cy="237" r="1.4" stroke="none" fill="#edc588" />
        </g>
      ))}
      <g className="maidHead">
        <path
          d="M136 46Q130 3 170 8Q191 9 207 30Q166 5 136 46Z"
          fill={paint("hair")}
        />
        <path
          d="M41 159Q29 55 146 41Q252 40 259 159L207 186L84 189Z"
          fill={paint("waves")}
        />
        {pair(() => (
          <g>
            <path
              d="M61 128Q37 170 12 177Q14 186 46 185L44 190Q65 187 75 169Z"
              fill={paint("fringe")}
            />
            <path
              d="M15 177Q35 185 55 175L54 180L67 172Q54 187 46 188L47 184Q22 186 15 177"
              fill="#c1cfec"
              stroke="none"
            />
          </g>
        ))}
        <path
          d="M50 128Q40 115 48 99Q47 86 58 79Q60 60 77 58Q88 38 109 41Q117 30 135 34Q146 25 160 34Q176 26 190 39Q209 37 218 54Q240 56 242 76Q256 86 250 103L217 106Z"
          fill={paint("silk")}
          stroke="#604862"
        />
        <path
          d="M49 100L66 109M58 79L72 91M78 58L86 76M109 42L116 55M135 35L140 48M161 36L158 46M190 40L184 52M217 55L206 68M240 75L226 84"
          stroke="#d2b8b8"
          strokeWidth="3"
        />
        <path
          d="M79 61L92 66L85 70M217 57L207 60L214 67"
          stroke="#e1ccca"
          strokeWidth="2"
          fill="none"
        />
        <g transform="translate(57 129) rotate(-6)">
          <path
            d="M0 0Q-16-20-12 3Q-12 15 0 3Q13 15 13 3Q14-18 0 0Z"
            fill="#5588a0"
          />
          <circle r="3.3" fill="#38617d" strokeWidth="1.2" />
        </g>
        <path
          d="M73 130C79 40 221 33 229 150Q246 182 217 194Q191 208 144 207Q69 207 74 176Z"
          fill={paint("skin")}
        />
        {pair((i) => (
          <g>
            <ellipse
              cx="94"
              cy="181"
              rx="19"
              ry="13"
              stroke="none"
              fill={paint("cheek")}
            />
            <path
              d="M91 177L94 183M99 176L102 182"
              stroke="#e18d7d"
              strokeWidth="3"
              opacity=".82"
            />
            <path
              d="M111 133Q117 130 126 131"
              stroke="#b67361"
              strokeWidth="3.2"
              fill="none"
            />
            <g className="openEyes">
              <g
                className="eyelid"
                transform={i ? "translate(-1 -1)" : undefined}
              >
                <path
                  d="M87 148Q87 180 111 178Q134 177 126 140Q110 137 87 148"
                  fill={paint("eye")}
                  stroke="#483748"
                  strokeWidth="2.3"
                />
                <path
                  d="M101 175Q106 165 116 172L119 175Q110 179 101 175"
                  fill="#aed9df"
                  stroke="none"
                />
                <ellipse
                  cx="116"
                  cy="149"
                  rx="8.4"
                  ry="6.8"
                  transform="rotate(-12 116 149)"
                  fill="#fff1dd"
                  stroke="none"
                />
                <path
                  d="M82 152Q104 140 126 141"
                  stroke="#222137"
                  strokeWidth="7"
                  fill="none"
                />
              </g>
            </g>
            <path
              className="smiling"
              d="M83 154Q102 145 129 146"
              fill="none"
              strokeWidth="7"
              stroke="#2b2135"
            />
          </g>
        ))}
        <path
          className="smiling"
          d="M139 164C139 157 161 157 161 164C160 181 140 181 139 164Z"
          fill="#e78771"
          stroke="#b8544e"
          strokeWidth="2.2"
        />
        <path
          d="M121 108Q108 132 85 147Q86 186 107 196L95 197Q97 205 107 212Q65 199 61 150Q54 110 93 73Q120 44 150 52C182 39 230 80 244 102Q266 123 258 143L246 128Q260 185 211 207L214 195Q239 179 210 162L206 144Q193 132 182 113L180 137Q153 134 126 138Z"
          fill={paint("fringe")}
        />
        <path
          d="M126 137L123 111L118 94M182 117Q176 89 166 76M84 149Q84 128 90 117M226 175Q232 164 230 152M247 130L237 116"
          stroke="#344167"
          strokeWidth="3.6"
          fill="none"
        />
        <path
          d="M141 136L138 122M162 134L164 125M100 196Q93 196 88 190M210 194L207 203"
          stroke="#384876"
          strokeWidth="2.6"
          fill="none"
          opacity=".77"
        />
        <g stroke="none" fill="#89b4df" opacity=".44">
          <path d="M139 100Q135 83 141 85Q150 90 158 85Q167 90 163 105L154 100L145 98L142 101Z" />
          <ellipse cx="133" cy="95" rx="2" ry="4" />
          <path d="M181 85L190 96L181 93Z" />
          <path d="M212 126Q222 134 226 119Q235 122 229 138L222 135Z" />
        </g>
      </g>
    </svg>
  );
}
