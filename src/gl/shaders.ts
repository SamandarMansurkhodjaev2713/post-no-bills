/**
 * Все координаты в метрах, начало в середине афиши, z смотрит на зрителя.
 * Стена и лоскут считают разрыв одной и той же функцией, поэтому кромка дырки
 * и кромка куска совпадают до волокна.
 */
export const MAX_SHEETS = 17;
export const MAX_STROKE = 34;

const HEAD = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
`;

const COMMON = /* glsl */ `
uniform vec2 uRes;      // CSS-пиксели
uniform vec4 uView;     // центр афиши x, y в пикселях, пикселей на метр, расстояние до глаза
uniform vec2 uEye;
uniform vec2 uHalf;     // половина афиши
uniform float uGround;  // y тротуара
uniform float uTime;
uniform vec4 uLight;    // w = 0: направление на солнце, w = 1: фонарь в точке
uniform vec3 uLightCol;
uniform vec3 uAmb;
uniform vec4 uCar;      // фары: позиция и сила
uniform vec2 uLife;     // сила теней листвы, фаза прохожего
uniform sampler2D uNoise;
uniform sampler2D uRelief;
uniform sampler2DArray uPosters;  // крупные, только ближайшие листы
uniform sampler2DArray uSmall;    // маленькие оттиски всех листов
uniform float uSlot[${MAX_SHEETS}];          // где лежит крупный, −1 если нигде
uniform sampler2DArray uHand;
uniform sampler2DArray uLeft;

vec3 poster(vec2 uv, float s){
  // Обе выборки делаем всегда: в ветке у них не было бы производных для мипов.
  float at = uSlot[int(s + .5)];
  vec3 a = texture(uSmall, vec3(uv, s)).rgb, b = texture(uPosters, vec3(uv, max(at, 0.))).rgb;
  return at < 0. ? a : b;
}
float n1(vec2 p){ return texture(uNoise, p / 256.).r; }
vec4 n4(vec2 p){ return texture(uNoise, p / 256.); }
float fbm(vec2 p){ return n1(p) * .53 + n1(p * 2.03 + 17.) * .27 + n1(p * 4.1 + 5.) * .2; }

// Волокно: длинные пологие ходы и короткие срывы.
float fibre(vec2 q){
  return (n1(q * 8.3 + 3.) - .5) * .044 + (n1(q * 34.) - .5) * .017 + (n1(q * 95. + 9.) - .5) * .009 + (n1(q * 330.) - .5) * .0036;
}
// Ширина белой кромки: верхний слой с краской отрывается раньше, чем сердцевина.
float rimWidth(vec2 q){ float n = n1(q * 21. + 40.); return .0014 + .021 * n * n * n + .0022 * n1(q * 240.); }

float jag(float t, float s){
  float a = n1(vec2(t * 3.1, s * 7.7)) - .5, b = n1(vec2(t * 11. + 31., s * 5.3)) - .5, c = n1(vec2(t * 47., s * 3.1 + 8.)) - .5;
  return a * .34 + b * .11 + c * .035;
}

vec2 rot(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(c * p.x + s * p.y, c * p.y - s * p.x); }
vec2 posterUv(vec2 q){ return vec2(q.x / uHalf.x * .5 + .5, .5 - q.y / uHalf.y * .5); }

vec4 project(vec3 p){
  float D = uView.w, w = max((D - p.z) / D, .02);
  vec2 q = uEye + (p.xy - uEye) / w;
  vec2 px = uView.xy + vec2(q.x, -q.y) * uView.z;
  vec2 ndc = (px / uRes * 2. - 1.) * vec2(1., -1.);
  return vec4(ndc * w, -p.z * .07, w);
}

// Полосы, на которые рвётся лист при прокрутке.
uniform int uPieces;
uniform vec4 uBand[3];  // нормаль, начало, конец
uniform vec4 uPeel[3];  // куда тянут, где линия сгиба, радиус
uniform float uSeed;
uniform int uStubs;          // какие корешки уже оторваны
uniform vec4 uStubGeo;       // лист, верх корешков, ширина корешка, число
float band(int i, vec2 q){
  vec4 b = uBand[i];
  float u = dot(q, b.xy), t = dot(q, vec2(-b.y, b.x));
  return min(u - b.z - (b.z > -90. ? jag(t, uSeed + float(i)) : 0.), b.w + (b.w < 90. ? jag(t, uSeed + float(i) + 1.) : 0.) - u);
}

// Листва и прохожие. Возвращает, сколько солнца они закрыли.
float street(vec2 q){
  float leaf = 0.;
  if (uLife.x > .001) {
    vec2 w = q + vec2(sin(uTime * .7 + q.y * 1.3), cos(uTime * .53 + q.x)) * .035 + vec2(sin(uTime * 1.9 + q.x * 3.), 0.) * .008;
    float reach = smoothstep(-1.1, 1.5, q.x * .55 + q.y + (fbm(q * 1.4 + 3.) - .5) * 1.7);
    float a = fbm(w * 7.5 + 11.), b = fbm(w.yx * 12. + 47.);
    leaf = smoothstep(.5, .62, a * .62 + b * .46) * reach;
    float br = abs(w.y - .52 - w.x * .34 - (n1(vec2(w.x * 2.2, 3.)) - .5) * .3);
    float br2 = abs(w.x - .9 + w.y * .5 - (n1(vec2(w.y * 2., 9.)) - .5) * .4);
    leaf = max(leaf, (1. - smoothstep(.012, .05, min(br, br2))) * reach);
  }
  float walk = 0.;
  if (uLife.y > -5.) {
    float x = q.x - uLife.y, s = uLife.y * 5.2, y = q.y + 1.06;
    float bob = abs(sin(s)) * .03;
    vec2 p = vec2(x + y * .16, y - bob);
    float hd = length((p - vec2(0., 1.62)) * vec2(1., .85)) - .12;
    float bd = length((p - vec2(0., 1.12)) * vec2(1., .46)) - .2;
    float l1 = abs(p.x - sin(s) * (.84 - p.y) * .42) - .075, l2 = abs(p.x + sin(s) * (.84 - p.y) * .42) - .075;
    float lg = max(min(l1, l2), p.y - .9);
    float bag = length((p - vec2(-.2, .82)) * vec2(1., .8)) - .15;
    walk = 1. - smoothstep(-.06, .1, min(min(hd, bd), min(lg, bag)));
  }
  return clamp(max(leaf * uLife.x, walk * .72), 0., 1.);
}

// Свет от главного источника. n: нормаль, p: точка.
vec3 lit(vec3 alb, vec3 n, vec3 p, float shadow, float gloss, float thin){
  vec3 L = uLight.xyz, V = normalize(vec3(uEye, uView.w) - p);
  float at = 1.;
  if (uLight.w > .5) {
    vec3 d = uLight.xyz - p;
    float r = length(d);
    L = d / r;
    // Пятно фонаря мягко спадает к краям, конус смотрит вниз и на стену.
    at = 1. / (.42 + r * r * .17) * smoothstep(-.1, .55, dot(L, normalize(vec3(0., .6, .6))));
  }
  float flat_ = max(L.z, .3);
  float dl = dot(n, L);
  // Плоский лист получает единицу, складки уходят в обе стороны: косой свет виден на рельефе.
  float sh = dl > 0. ? dl / flat_ : 0.;
  sh = mix(min(sh, 1.9), 1., .12);
  float back = max(-dl, 0.) * thin;
  vec3 H = normalize(L + V);
  float sp = pow(max(dot(n, H), 0.), 26.) * gloss;
  vec3 c = alb * (uAmb * (.86 + .14 * n.y) + uLightCol * at * (sh * (1. - shadow) + back)) + uLightCol * at * sp * (1. - shadow);
  if (uCar.w > .001) {
    vec3 d = uCar.xyz - p;
    float r = length(d);
    vec3 l = d / r;
    float beam = uCar.w * 7. / (1. + r * r) * (1. - smoothstep(.1, 1.3, p.y - uCar.y));
    c += alb * vec3(.95, .97, 1.) * beam * max(dot(n, l), 0.) + vec3(.9) * beam * pow(max(dot(n, normalize(l + V)), 0.), 20.) * gloss;
  }
  return c;
}
vec3 toLin(vec3 c){ return c * c; }
vec3 toOut(vec3 c){
  c = max(c, 0.);
  c = c / (1. + max(c - .82, 0.) * .55);
  return sqrt(c);
}
vec3 reliefN(vec2 q, float seed, float amp){
  vec2 u = q / 1.6 + vec2(seed * .371, seed * .713);
  vec3 r = texture(uRelief, u).rgb;
  return normalize(vec3((r.rg * 2. - 1.) * amp, 1.));
}
float paste(vec2 q, float seed){ return texture(uRelief, q / 1.6 + vec2(seed * .371, seed * .713)).b; }
`;

export const QUAD_VERT = /* glsl */ `${HEAD}
in vec2 aUv;
void main(){ gl_Position = vec4(aUv * 2. - 1., 0.999, 1.); }
`;

/** Стена, тротуар и всё, что лежит в плоскости. */
export const WALL_FRAG = /* glsl */ `${HEAD}${COMMON}
uniform float uDpr;
uniform int uCount;
uniform vec4 uSheet[${MAX_SHEETS}];  // лист, состояние, группа ручных разрывов, отступ кромки
uniform vec4 uJit[${MAX_SHEETS}];    // сдвиг, поворот, помятость
uniform float uLeftMix;
uniform sampler2D uPly;
uniform sampler2D uPave;
uniform sampler2D uShadow;
uniform sampler2D uTicket;
uniform vec4 uTicketRect;            // середина, половины сторон
uniform vec2 uTicketRot;             // наклон, видимость
uniform vec4 uHover[2];              // приподнятая кромка: точка, радиус, подъём / направление
uniform vec4 uCross;                 // подмена листа без движения: с какого, на какой, доля
uniform vec4 uWet;                   // свежий клей: y кромки, сила, блеск, x щётки
out vec4 o;

vec3 ply(vec2 p, out vec3 n){
  vec2 u = vec2(p.x + .17, -p.y + .1) / vec2(1.22, 2.44);
  u.x += floor(u.y) * .37;
  float e = .0012;
  vec3 c = texture(uPly, u).rgb;
  float l = dot(c, vec3(.4)), lx = dot(texture(uPly, u + vec2(e, 0.)).rgb, vec3(.4)), ly = dot(texture(uPly, u + vec2(0., e * .5)).rgb, vec3(.4));
  n = normalize(vec3((l - lx) * 1.7, (ly - l) * 1.7, 1.));
  return c;
}

float handHole(vec2 q, float group){
  if (group < 0.) return -1.;
  vec2 uv = posterUv(q);
  if (abs(q.x) > uHalf.x || abs(q.y) > uHalf.y) return -1.;
  return (texture(uHand, vec3(uv, group)).r - .5) * .2;
}

void main(){
  vec2 px = vec2(gl_FragCoord.x, uRes.y * uDpr - gl_FragCoord.y) / uDpr;
  vec2 Q = vec2(px.x - uView.x, uView.y - px.y) / uView.z;
  vec2 su = gl_FragCoord.xy / (uRes * uDpr);

  if (Q.y < uGround) {
    float D = uView.w, z = D * (1. - (uGround - uEye.y) / (Q.y - uEye.y));
    vec3 P = vec3(uEye.x + (Q.x - uEye.x) * (D - z) / D, uGround, z);
    vec3 c = toLin(texture(uPave, P.xz / 1.25).rgb) * .8;
    // Клей капал сюда девять лет.
    float glue = smoothstep(.62, .8, fbm(P.xz * vec2(9., 14.))) * exp(-z * 2.2);
    c = mix(c, vec3(.5, .48, .42), glue * .4);
    float ao = 1. - .72 * exp(-z * 9.) - .22 * exp(-z * 2.);
    vec3 n = normalize(vec3((n1(P.xz * 260.) - .5) * .25, 1., (n1(P.xz * 240. + 40.) - .5) * .25));
    vec3 L = uLight.w > .5 ? normalize(uLight.xyz - P) : uLight.xyz;
    float at = uLight.w > .5 ? 1.5 / (.6 + dot(uLight.xyz - P, uLight.xyz - P) * .16) : 1.;
    float sun = max(L.y, 0.) / .62 * (1. - street(vec2(P.x, uGround + .02 + z * .1)) * .75);
    vec3 col = c * (uAmb * ao + uLightCol * at * sun * mix(ao, 1., .4));
    if (uCar.w > .001) { vec3 d = uCar.xyz - P; col += c * uCar.w * 3.4 / (1. + dot(d, d)); }
    o = vec4(toOut(col), 1.);
    return;
  }

  float per = uHalf.x * 2. + .012;
  float k = floor(Q.x / per + .5);
  vec2 q0 = vec2(Q.x - k * per, Q.y);
  float fib = fibre(Q);
  vec3 alb = vec3(0.), n = vec3(0., 0., 1.);
  float gloss = .02, ao = 1., thick = 0.;
  bool hit = false;

  for (int i = 0; i < uCount; i++) {
    vec4 s = uSheet[i], j = uJit[i];
    vec2 q = rot(q0 - j.xy - vec2(k * .004, k * .011 * sin(s.x * 3. + k)), j.z + k * .006 * cos(s.x * 5.));
    vec2 b = uHalf - abs(q);
    float cut = min(b.x, b.y) + (n1(q * 60. + s.x) - .5) * .003;
    if (cut < -.03) continue;
    float d = 1.;
    bool torn = false;
    if (s.y > .5 && s.y < 1.5) {
      d = (texture(uLeft, vec3(posterUv(q), s.x)).r - .5) * .2 * uLeftMix - (1. - uLeftMix) + fib;
      torn = true;
    } else {
      float hand = k == 0. ? handHole(q0, s.z) - s.w : -1.;
      if (-hand < d) { d = -hand + fib; torn = true; }
      if (s.y > 1.5) {
        float own = 1., ownS = 1., oth = 1.;
        for (int m = 0; m < uPieces; m++) {
          float a = dot(Q, uPeel[m].xy) - uPeel[m].z, bd = uPieces > 1 ? band(m, Q) : 1.;
          if (bd > 0.) { own = a; ownS = bd; } else oth = min(oth, a);
        }
        if (own < d) { d = own; torn = false; }
        if (oth < 0. && ownS < d) { d = ownS; torn = true; }
        if (s.y < 2.5) {
          float l = (texture(uLeft, vec3(posterUv(q), s.x)).r - .5) * .2 + fib;
          if (l > d) { d = l; torn = true; }
        }
      }
      if (abs(s.x - uStubGeo.x) < .5 && k == 0. && uStubs > 0) {
        float y = q.y - uStubGeo.y, x = (q.x + uHalf.x) / uStubGeo.z, id = floor(x);
        float teeth = abs(fract((q.x + q.y) * 58.) - .5) * .008 - .002;
        if (((uStubs >> int(id)) & 1) == 1) {
          float e = -y - teeth;
          float fx = fract(x) * uStubGeo.z;
          if (id > 0. && ((uStubs >> int(id - 1.)) & 1) == 0) e = min(e, fx - teeth);
          if (id < uStubGeo.w - 1. && ((uStubs >> int(id + 1.)) & 1) == 0) e = min(e, uStubGeo.z - fx - teeth);
          if (-e < d) { d = -e; torn = true; }
        }
      }
      if (i == 0 || s.y < .5) {
        if (uHover[0].z > 0. && k == 0. && abs(s.x - uHover[1].w) < .5) {
          vec2 r = q0 - uHover[0].xy;
          float a = dot(r, uHover[1].xy), t = dot(r, vec2(-uHover[1].y, uHover[1].x)) / uHover[0].z;
          float c = uHover[0].w * max(1. - t * t, 0.);
          if (c > 0. && a - c < d) { d = a - c; torn = false; }
        }
      }
    }
    if (d > 0. && cut > 0.) {
      vec2 uv = posterUv(q);
      vec3 c = poster(uv, s.x);
      if (uCross.z > 0. && abs(s.x - uCross.x) < .5) c = mix(c, poster(uv, uCross.y), uCross.z);
      n = reliefN(q, s.x + 1., j.w);
      float g = paste(q, s.x + 1.);
      // Старая бумага желтеет и собирает грязь к низу.
      float old = clamp((s.x - 4.) / 9., 0., 1.) * step(s.x, 12.5);
      c *= mix(vec3(1.), vec3(.93, .9, .82), old * .55);
      c *= 1. - .1 * smoothstep(.45, .75, fbm(q * vec2(2.2, 1.1) + s.x * 9.)) - .1 * smoothstep(-.5, -1., q.y) * fbm(q * 6.);
      c *= .97 + .05 * n1(q * 520.) ;
      gloss = .015 + g * .13;
      if (torn) {
        float w = rimWidth(q + s.x);
        if (d < w) {
          float f = n1(vec2(q.x * 700., q.y * 260.) + s.x * 31.);
          c = mix(vec3(.97, .955, .92), vec3(.8, .775, .72), f * .55);
          c *= .82 + .18 * smoothstep(0., .003, d);
          n = normalize(n + vec3(f - .5, n1(q * 500.) - .5, 0.) * .5);
          gloss = 0.;
        } else c *= .86 + .14 * smoothstep(0., .0022, d - w);
      }
      // Линии сгиба касаются мятого края: лист там отстаёт и ловит свет.
      thick = smoothstep(.03, 0., min(d, cut));
      n = normalize(n + vec3(0., .25, 0.) * thick * (n1(q * 12.) - .3));
      alb = toLin(c);
      if (uWet.y > 0. && i == 0) {
        float wet = uWet.y * smoothstep(-.08, .1, q.y - uWet.x);
        float streak = n1(vec2(q.x * 60., q.y * 3.));
        alb *= 1. - wet * .24;
        gloss += wet * (.2 + .35 * streak);
      }
      hit = true;
      break;
    }
    float e = min(d, cut);
    // Тонкая контактная тень от верхнего листа на нижний.
    if (e > -.02) ao *= 1. - .5 * smoothstep(-.02, .0, e) * smoothstep(-.02, .0, e);
  }

  ao = max(ao, .34);
  if (!hit) {
    vec3 c = ply(Q, n);
    alb = toLin(c) * 1.05;
    // Следы клея и ворс, которые не отскребли.
    float res = smoothstep(.55, .72, fbm(Q * vec2(5., 3.) + 70.)) * smoothstep(1.14, .9, abs(Q.y));
    alb = mix(alb, vec3(.66, .63, .55), res * .34 * n1(Q * vec2(40., 160.)));
    if (abs(q0.x) < uHalf.x && k == 0.) {
      float ink = poster(posterUv(q0), ${MAX_SHEETS - 1}.).r;
      alb *= mix(.045, 1., ink * ink);
    }
    gloss = .03;
    if (uTicketRot.y > 0.) {
      vec2 t = rot(Q - uTicketRect.xy, uTicketRot.x);
      vec2 r = uTicketRect.zw - abs(t);
      float e = min(r.x, r.y);
      vec2 ts = rot(Q - uTicketRect.xy - vec2(.012, -.018), uTicketRot.x);
      float es = min(uTicketRect.z - abs(ts.x), uTicketRect.w - abs(ts.y));
      ao *= 1. - .6 * uTicketRot.y * smoothstep(-.02, .012, es);
      if (e > 0.) {
        vec3 tc = texture(uTicket, vec2(t.x, -t.y) / uTicketRect.zw * .5 + .5).rgb;
        alb = mix(alb, toLin(tc), uTicketRot.y);
        n = reliefN(t, 5.3, .45);
        ao = mix(ao, 1., uTicketRot.y);
      }
    }
  }

  // Тень лоскута: чем выше бумага, тем мягче край.
  float hgt = 0., cov = 0.;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 2.4 + n1(gl_FragCoord.xy * 3.7) * 6.28, r = sqrt((float(i) + .5) / 12.);
    vec2 t = texture(uShadow, su + vec2(cos(a), sin(a)) * r * uView.z / uRes * .02).rg;
    hgt = max(hgt, t.g);
  }
  float rad = .006 + hgt * .16;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 2.4 + n1(gl_FragCoord.xy * 3.7) * 6.28, r = sqrt((float(i) + .5) / 12.);
    cov += texture(uShadow, su + vec2(cos(a), sin(a)) * r * uView.z / uRes * rad).r;
  }
  cov = cov / 12. * mix(.92, .62, smoothstep(0., .6, hgt));

  float st = uLight.w > .5 ? 0. : street(Q) * .8;
  float up = smoothstep(1.55, .9, Q.y);
  vec3 col = lit(alb * ao, n, vec3(Q, 0.), max(cov, st), gloss, 0.);
  col *= mix(.8, 1., up) * (1. - .3 * exp(-(Q.y - uGround) * 14.));
  col *= 1. - cov * .3;
  o = vec4(toOut(col), 1.);
}
`;

/** Остатки бумаги у краёв: что скребок не снял. Считаются один раз на лист. */
export const LEFT_FRAG = /* glsl */ `${HEAD}${COMMON}
uniform float uLayer;
uniform vec2 uSize;
out vec4 o;
void main(){
  vec2 uv = gl_FragCoord.xy / uSize;
  vec2 q = vec2((uv.x * 2. - 1.) * uHalf.x, (1. - uv.y * 2.) * uHalf.y);
  vec2 b = uHalf - abs(q);
  float e = min(b.x, b.y), s = uLayer * 13.7;
  float n = fbm(q * 2.3 + s), m = fbm(q * 9. + s * 2.);
  // Клочья живут на полях: дальше поля начинается набор, и он должен читаться.
  float field = uHalf.x < 1. ? .5 : .8;
  float edge = ((n - .52) * .44 + (m - .5) * .15) * field - max(e - .008, 0.) * 1.35;
  // Уголки держатся дольше всего: клея там больше. Расстояние считаем от самого угла листа.
  float corner = (.17 * n1(vec2(s, sign(q.x) * 3. + sign(q.y) * 7.)) + (m - .5) * .12) * field - length(max(b, 0.)) * .8;
  float shred = (n1(q * vec2(9.2, 5.3) + s * 3.) - .9) * .9 + (m - .5) * .1 - .012 - smoothstep(.03, .1, e / field) * .4;
  float d = max(max(edge, corner), shred);
  o = vec4(clamp(d / .2 + .5, 0., 1.));
}
`;

/** Бумага, которая оторвалась от стены: и лист целиком, и лоскут под пальцем, и кусок в полёте. */
export const PAPER_VERT = /* glsl */ `${HEAD}${COMMON}
in vec2 aUv;
uniform vec4 uRect;      // сетка в координатах стены: x, y, ширина, высота
uniform vec4 uRoll;      // направление, линия сгиба, радиус
uniform vec4 uRollB;     // угол, поперечный изгиб линии, рябь, подъём над стеной
uniform vec2 uAnchor;
uniform mat3 uPoseR;
uniform vec3 uPoseT;
uniform vec4 uPose;      // доля полёта, изгиб, угол изгиба, скручивание
uniform int uPass;       // 0 цвет, 1 тень на стене, 2 тень на тротуаре
out vec2 vQ;
out vec3 vP;
out vec3 vN;
out float vD;

void main(){
  // Мягкой тени нужно поле вокруг куска.
  float grow = uPass == 2 ? .05 : 0.;
  vec2 q = uRect.xy - grow + aUv * (uRect.zw + grow * 2.);
  vQ = q;
  vec2 T = uRoll.xy, S = vec2(-T.y, T.x);
  vec2 rq = q - uAnchor;
  float a = dot(rq, T), t = dot(rq, S);
  float c = uRoll.z;
  if (uRollB.y > 0.) { float u = t / uRollB.y; c *= max(1. - u * u, 0.); }
  float d = c - a, r = uRoll.w, th = uRollB.x;
  vec3 p, n;
  if (d <= 0.) { p = vec3(q, uRollB.w); n = vec3(0., 0., 1.); }
  else {
    float ang = min(d / r, th), rest = max(d - r * th, 0.);
    // Бумага держит форму, но не идеально: длинный хвост чуть провисает и дрожит.
    float wob = uRollB.z * min(rest, 1.2) * (sin(t * 5.1 + uTime * 2.3 + rest * 3.) + .6 * sin(t * 11. - uTime * 3.1 + rest * 6.));
    float an2 = ang + wob * .35;
    float x = -r * sin(ang) - rest * cos(an2), z = r * (1. - cos(ang)) + rest * sin(an2);
    p = vec3(uAnchor + T * (c + x) + S * t, max(z, 0.) + uRollB.w);
    n = vec3(T * sin(an2) + S * uRollB.z * min(rest, 1.) * cos(t * 5.1 + uTime * 2.3) * .8, cos(an2));
  }
  if (uPose.x > 0.) {
    // Кусок в воздухе: жёсткая посадка плюс цилиндрический изгиб.
    vec2 l = q - uAnchor;
    float ca = cos(uPose.z), sa = sin(uPose.z);
    float u = l.x * ca + l.y * sa, v = l.y * ca - l.x * sa;
    float k = uPose.y + uPose.w * v, ak = u * k;
    vec3 m = abs(k) < .01 ? vec3(u, v, 0.) : vec3(sin(ak) / k, v, (1. - cos(ak)) / k);
    vec3 mn = vec3(-sin(ak), 0., cos(ak));
    m = vec3(m.x * ca - m.y * sa, m.x * sa + m.y * ca, m.z);
    mn = vec3(mn.x * ca, mn.x * sa, mn.z);
    p = mix(p, uPoseR * m + uPoseT, uPose.x);
    p.y = max(p.y, uGround + .003 + uRollB.w * .2);
    p.z = max(p.z, .005);
    n = normalize(mix(n, uPoseR * mn, uPose.x));
  }
  vP = p;
  vN = n;
  vD = d;
  if (uPass == 1) {
    vec3 L = uLight.xyz;
    vec2 g;
    if (uLight.w > .5) { vec3 k = p - L; g = p.xy + k.xy * (p.z / max(L.z - p.z, .25)); }
    else g = p.xy - L.xy / max(L.z, .45) * p.z;
    gl_Position = project(vec3(g, 0.));
  } else if (uPass == 2) {
    float h = p.y - uGround;
    vec3 L = uLight.w > .5 ? normalize(uLight.xyz - p) : uLight.xyz;
    vec2 g = p.xz - L.xz / max(L.y, .5) * h;
    gl_Position = project(vec3(g.x, uGround + .002, g.y));
    gl_Position.z -= .0004;
  } else gl_Position = project(p);
}
`;

export const PAPER_FRAG = /* glsl */ `${HEAD}${COMMON}
in vec2 vQ;
in vec3 vP;
in vec3 vN;
in float vD;
uniform int uPass;
uniform int uMode;       // 0 лист целиком, 1 полоса от пальца, 2 корешок, 3 приподнятый край
uniform int uPiece;
uniform float uLeftOn;
uniform vec4 uMine;      // лист, группа ручных разрывов, отступ, помятость
uniform vec3 uMyJit;
uniform float uUnder;    // чей отпечаток остался на изнанке
uniform int uStroke;
uniform vec4 uPts[${MAX_STROKE}];  // точка, радиус
uniform vec4 uStubBox;
uniform vec4 uAbove;     // группы, сквозь дыры которых видно этот лист
uniform float uPrev;     // снимок дыр до этого разрыва
uniform float uFade;
uniform float uFly;

out vec4 o;

float hand(vec2 q, float g){
  if (g < 0. || abs(q.x) > uHalf.x || abs(q.y) > uHalf.y) return -1.;
  return (texture(uHand, vec3(posterUv(q), g)).r - .5) * .2;
}

float strip(vec2 q){
  float best = -1.;
  for (int i = 0; i < uStroke - 1; i++) {
    vec3 a = uPts[i].xyz, b = uPts[i + 1].xyz;
    vec2 ab = b.xy - a.xy;
    float h = clamp(dot(q - a.xy, ab) / max(dot(ab, ab), 1e-6), 0., 1.);
    best = max(best, mix(a.z, b.z, h) - length(q - a.xy - ab * h));
  }
  return best;
}

void main(){
  vec2 q0 = vQ;
  float k = 0.;
  if (uMode == 0) {
    float per = uHalf.x * 2. + .012;
    k = floor(vQ.x / per + .5);
    q0.x -= k * per;
  }
  vec2 q = rot(q0 - uMyJit.xy - vec2(k * .004, k * .011 * sin(uMine.x * 3. + k)), uMyJit.z + k * .006 * cos(uMine.x * 5.));
  vec2 b = uHalf - abs(q);
  float cut = min(b.x, b.y) + (n1(q * 60. + uMine.x) - .5) * .003;
  float fib = fibre(vQ), d = 1., white = 1.;
  if (uMode == 0) {
    if (vD < 0.) discard;
    if (uPieces > 1) d = band(uPiece, vQ);
    if (k == 0.) d = min(d, -(hand(q0, uMine.y) - uMine.z) + fib);
    if (uStubs > 0 && k == 0. && abs(uMine.x - uStubGeo.x) < .5 && q.y < uStubGeo.y && ((uStubs >> int((q.x + uHalf.x) / uStubGeo.z)) & 1) == 1) discard;
    if (uLeftOn > .5) d = min(d, -((texture(uLeft, vec3(posterUv(q), uMine.x)).r - .5) * .2 + fib));
  } else if (uMode == 1) {
    d = strip(q0) - uMine.z + fib;
    if (vD < 0. && uFly < .5) d = min(d, hand(q0, uMine.y) - uMine.z + fib + .004);
    if (uPrev >= 0.) d = min(d, -(hand(q0, uPrev) - uMine.z) + fib);
    for (int i = 0; i < 4; i++) if (uAbove[i] >= 0.) d = min(d, hand(q0, uAbove[i]) + .004);
  } else if (uMode == 2) {
    vec2 e = uStubBox.zw - abs(q - uStubBox.xy);
    float teeth = abs(fract((q.x + q.y) * 58.) - .5) * .008 - .002;
    d = min(e.x, e.y) + teeth;
  } else {
    if (vD < 0.) discard;
    d = min(d, -(hand(q0, uMine.y) - uMine.z) + fib);
  }
  float e = min(d, cut);
  if (uPass == 1) {
    if (e < 0.) discard;
    o = vec4(uFade, clamp(vP.z, 0., 1.), 0., 1.);
    return;
  }
  if (uPass == 2) {
    float h = clamp((vP.y - uGround) * 3., 0., 1.);
    // Тень выходит за край куска: у самой бумаги густая, дальше сходит на нет.
    float soft = .03 + h * .05, wide = smoothstep(-soft, soft * .4, e), tight = smoothstep(-.009, .004, e);
    o = vec4(0., 0., 0., (wide * .42 + tight * .4) * (1. - h) * uFade);
    return;
  }
  float aa = max(fwidth(e), 1e-5);
  float alpha = clamp(e / aa + .5, 0., 1.);
  if (alpha < .02) discard;
  vec3 V = normalize(vec3(uEye, uView.w) - vP), N = normalize(vN);
  bool front = dot(N, V) > 0.;
  vec3 r = reliefN(q, uMine.x + 1., uMine.w);
  vec3 side = normalize(cross(vec3(0., 1., .02), N)), upv = cross(N, side);
  vec3 n = normalize(N + (side * r.x + upv * r.y) * .9);
  vec2 uv = posterUv(q);
  vec3 c;
  float gloss = .02, w = rimWidth(q + uMine.x);
  if (front) {
    c = poster(uv, uMine.x);
    c *= .97 + .05 * n1(q * 520.);
    if (d < w * .7) c = vec3(.95, .935, .9) * (.86 + .14 * n1(q * 400.));
    gloss += paste(q, uMine.x + 1.) * .1;
  } else {
    // Изнанка: серая бумага, полосы клея, отпечаток соседа и просвет своей краски.
    float f = n1(vec2(q.x * 420., q.y * 160.));
    c = mix(vec3(.93, .915, .875), vec3(.81, .785, .73), f * .4 + .3 * fbm(q * 5. + 9.));
    float g = paste(q * 1.1, uMine.x + 6.);
    c = mix(c, vec3(.8, .73, .58), g * .42);
    gloss = .03 + g * .3;
    vec3 own = poster(uv, uMine.x);
    c *= mix(vec3(1.), own, .13);
    if (uUnder >= 0.) {
      vec3 u = poster(uv, uUnder);
      float pick = smoothstep(.5, .64, fbm(q * vec2(9., 5.) + uMine.x * 7.));
      c *= mix(vec3(1.), u, .12 + pick * .34);
    }
    if (d < w * .6) c = vec3(.97, .955, .925);
    n = normalize(-N + (side * r.x + upv * r.y) * .8);
  }
  // Срез листа.
  c *= .78 + .22 * smoothstep(0., .0025, e);
  float shade = 1.;
  if (uFly < .5) shade = mix(.62, 1., smoothstep(-.1, .16, vP.z + .02)) ;
  float st = uLight.w > .5 ? 0. : street(vP.xy) * .55;
  vec3 col = lit(toLin(c), front ? n : n, vP, st, gloss, .34);
  o = vec4(toOut(col * mix(1., shade, front ? .0 : .65)), alpha * uFade);
}
`;

/** Щётка: плоский снимок с прозрачностью и мягкая тень под ним. */
export const SPRITE_VERT = /* glsl */ `${HEAD}${COMMON}
in vec2 aUv;
uniform vec4 uBox;       // середина, половины сторон
uniform vec3 uTilt;      // наклон, высота, тень
out vec2 vUv;
void main(){
  vec2 l = (aUv * 2. - 1.) * uBox.zw;
  float c = cos(uTilt.x), s = sin(uTilt.x);
  vec2 p = uBox.xy + vec2(l.x * c - l.y * s, l.x * s + l.y * c);
  vUv = vec2(aUv.x, 1. - aUv.y);
  vec3 q = vec3(p, uTilt.y);
  if (uTilt.z > .5) { vec3 L = uLight.w > .5 ? normalize(uLight.xyz) : uLight.xyz; q = vec3(p - L.xy / max(L.z, .45) * uTilt.y, 0.); }
  gl_Position = project(q);
}
`;
export const SPRITE_FRAG = /* glsl */ `${HEAD}${COMMON}
in vec2 vUv;
uniform sampler2D uSprite;
uniform vec3 uTilt;
out vec4 o;
void main(){
  vec4 c = texture(uSprite, vUv);
  if (uTilt.z > .5) { if (c.a < .4) discard; o = vec4(1., uTilt.y, 0., 1.); return; }
  if (c.a < .01) discard;
  vec3 a = toLin(c.rgb / max(c.a, .001));
  o = vec4(toOut(a * (uAmb + uLightCol * (uLight.w > .5 ? .5 : 1.)) ), c.a);
}
`;
