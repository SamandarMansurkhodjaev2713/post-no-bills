/**
 * Все координаты в метрах, начало в середине афиши, z смотрит на зрителя.
 * Стена и лоскут считают разрыв одной и той же функцией, поэтому кромка дырки
 * и кромка куска совпадают до волокна.
 */
export const MAX_SHEETS = 17;
export const MAX_STROKE = 34;

/** Запас яркости краски: чистая фанера чуть светлее единицы. */
const PAINT = '1.1';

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
uniform float uSharp[${MAX_SHEETS}];         // насколько он уже проявился
uniform sampler2DArray uHand;
uniform sampler2DArray uLeft;

vec3 poster(vec2 uv, float s){
  // Обе выборки делаем всегда: в ветке у них не было бы производных для мипов.
  int id = int(s + .5);
  vec3 a = texture(uSmall, vec3(uv, s)).rgb, b = texture(uPosters, vec3(uv, max(uSlot[id], 0.))).rgb;
  return mix(a, b, uSharp[id]);
}
float n1(vec2 p){ return texture(uNoise, p / 256.).r; }
vec4 n4(vec2 p){ return texture(uNoise, p / 256.); }
float fbm(vec2 p){ return n1(p) * .53 + n1(p * 2.03 + 17.) * .27 + n1(p * 4.1 + 5.) * .2; }

// Волокно: длинные пологие ходы и короткие срывы.
float fibre(vec2 q){
  return (n1(q * 8.3 + 3.) - .5) * .044 + (n1(q * 34.) - .5) * .017 + (n1(q * 95. + 9.) - .5) * .009 + (n1(q * 330.) - .5) * .0036;
}
// Ширина белой кромки: верхний слой с краской отрывается раньше, чем сердцевина.
float rimWidth(vec2 q){ float n = n1(q * 21. + 40.); return .0022 + .036 * n * n * n + .0034 * n1(q * 240.) * n1(q * 90. + 7.); }

float jag(float t, float s){
  float a = n1(vec2(t * 3.1, s * 7.7)) - .5, b = n1(vec2(t * 11. + 31., s * 5.3)) - .5, c = n1(vec2(t * 47., s * 3.1 + 8.)) - .5;
  return a * .34 + b * .11 + c * .035;
}

vec2 rot(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(c * p.x + s * p.y, c * p.y - s * p.x); }
vec2 posterUv(vec2 q){ return vec2(q.x / uHalf.x * .5 + .5, .5 - q.y / uHalf.y * .5); }

// Где у листа свободный край. За кромкой листа он всюду, у дыры только напротив неё.
float loose(vec2 q, float sheet){
  if (abs(q.x) > uHalf.x || abs(q.y) > uHalf.y) return 1.;
  return clamp((textureLod(uHand, vec3(posterUv(q), sheet), 0.).r - .5) * .2 / .024, 0., 1.);
}
const float BEHIND = .06;

vec4 project(vec3 p){
  // Без деления на глубину: лист, который пролетает мимо глаза, видеокарта обрежет сама.
  float w = (uView.w - p.z) / uView.w;
  vec2 q = uEye * w + (p.xy - uEye);
  vec2 px = uView.xy * w + vec2(q.x, -q.y) * uView.z;
  return vec4((px / uRes * 2. - w) * vec2(1., -1.), -p.z * .07, w);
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

// Сколько от точки до линии сгиба своей полосы: больше нуля, где лист ещё (или уже) лежит.
float ahead(vec2 q){
  float a = 9.;
  for (int m = 0; m < uPieces; m++) if (uPieces < 2 || band(m, q) > 0.) a = dot(q, uPeel[m].xy) - uPeel[m].z;
  return a;
}

// Листва и прохожие. Возвращает, сколько солнца они закрыли.
float street(vec2 q){
  float leaf = 0.;
  if (uLife.x > .001) {
    vec2 w = q + vec2(sin(uTime * .7 + q.y * 1.3), cos(uTime * .53 + q.x)) * .035 + vec2(sin(uTime * 1.9 + q.x * 3.), 0.) * .008;
    float reach = smoothstep(-1.1, 1.5, q.x * .55 + q.y + (fbm(q * 1.4 + 3.) - .5) * 1.7);
    float a = fbm(w * 7.5 + 11.), b = fbm(w.yx * 12. + 47.);
    // До кроны метров пять: край тени размыт, резкие пятна читались бы как грязь на бумаге.
    leaf = smoothstep(.45, .7, a * .62 + b * .46) * reach * .88;
    float br = abs(w.y - .52 - w.x * .34 - (n1(vec2(w.x * 2.2, 3.)) - .5) * .3);
    float br2 = abs(w.x - .9 + w.y * .5 - (n1(vec2(w.y * 2., 9.)) - .5) * .4);
    leaf = max(leaf, (1. - smoothstep(.0, .07, min(br, br2))) * reach);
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
    // Фары проводят по стене, но краску не выбеливают: афишу в этот миг тоже читают.
    float beam = uCar.w * 2.6 / (1. + r * r) * (1. - smoothstep(.1, 1.3, p.y - uCar.y));
    c += alb * vec3(.95, .97, 1.) * beam * max(dot(n, l), 0.) + vec3(.45) * beam * pow(max(dot(n, normalize(l + V)), 0.), 20.) * gloss;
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

/** Кусок стены: прямоугольник вдоль направления, координаты в метрах. */
export const PATCH_VERT = /* glsl */ `${HEAD}
in vec2 aUv;
uniform vec2 uRes;
uniform vec4 uView;
uniform vec4 uPatch;     // точка и направление
uniform vec4 uSpan;      // от и до вдоль, от и до поперёк
void main(){
  vec2 T = uPatch.zw, S = vec2(-T.y, T.x);
  vec2 q = uPatch.xy + T * mix(uSpan.x, uSpan.y, aUv.x) + S * mix(uSpan.z, uSpan.w, aUv.y);
  vec2 px = uView.xy + vec2(q.x, -q.y) * uView.z;
  gl_Position = vec4((px / uRes * 2. - 1.) * vec2(1., -1.), .999, 1.);
}
`;

/**
 * Из чего сделана стена: краска с тенями от стыков, нормаль, блеск. Свет сюда не входит, поэтому
 * готовое место перерисовывать незачем, пока бумага на нём не двинулась.
 */
export const WALL_FRAG = /* glsl */ `${HEAD}${COMMON}
uniform float uDpr;
uniform int uCount;
uniform vec2 uSheet[${MAX_SHEETS}];  // лист, состояние
uniform vec4 uJit[${MAX_SHEETS}];    // сдвиг, поворот, помятость
uniform sampler2D uPly;
uniform sampler2D uTicket;
uniform vec4 uTicketRect;            // середина, половины сторон
uniform vec2 uTicketRot;             // наклон, видимость
uniform sampler2D uMine;
uniform vec4 uMineRect;              // наклейка с именем покупателя на главной афише: середина, половины сторон
uniform vec2 uMineRot;               // наклон, насколько её уже пригладили
uniform vec4 uHover[2];              // приподнятая кромка: точка, радиус, подъём / направление
uniform vec4 uCross;                 // подмена листа без движения: с какого, на какой, доля
uniform vec4 uWet;                   // свежий клей: y кромки листа, сила, докуда намазан забор, складки
uniform vec4 uSwap;                  // смена языка: лист, ячейка нового, ход, число полос
uniform vec2 uLod;                   // уровень крупной и маленькой афиши: стена плоская, он один на кадр
uniform vec4 uYank;                  // все слои разом: направление, отставание соседних афиш, включено
uniform vec4 uYankAt;                // угол, за который тянут, и насколько рвана кромка
uniform float uPull[${MAX_SHEETS}];  // где у листа линия отрыва, метры от угла
uniform sampler2D uRags;             // где на экране вообще есть клочья снятых листов
layout(location = 0) out vec4 oPaint;
layout(location = 1) out vec2 oBody;

vec3 ply(vec2 p, out vec3 n){
  vec2 u = vec2(p.x + .17, -p.y + .1) / vec2(1.22, 2.44);
  u.x += floor(u.y) * .37;
  float e = .0012;
  vec3 c = texture(uPly, u).rgb;
  float l = dot(c, vec3(.4)), lx = dot(texture(uPly, u + vec2(e, 0.)).rgb, vec3(.4)), ly = dot(texture(uPly, u + vec2(0., e * .5)).rgb, vec3(.4));
  n = normalize(vec3((l - lx) * 1.7, (ly - l) * 1.7, 1.));
  return c;
}

// Уровень известен заранее, поэтому лишнюю выборку можно честно пропустить.
vec3 flatPoster(vec2 uv, float s){
  int id = int(s + .5);
  float k = uSharp[id];
  vec3 c = k < 1. ? textureLod(uSmall, vec3(uv, s), uLod.y).rgb : vec3(0.);
  return k > 0. ? mix(c, textureLod(uPosters, vec3(uv, uSlot[id]), uLod.x).rgb, k) : c;
}

// Мокрая полоса с новым языком раскатывается из рулона. x: сколько уже за рулоном, y: до шва, z: куда едет.
vec3 strip(vec2 Q){
  float h = 2. / uSwap.w, y = (1. - Q.y) / h, id = clamp(floor(y), 0., uSwap.w - 1.);
  float dir = mod(id, 2.) < .5 ? 1. : -1., L = uRes.x / uView.z * .5 + .3;
  float p = clamp(uSwap.z * 1.5 - id / uSwap.w * .6, 0., 1.);
  float lag = (n1(vec2(Q.y * 9., id * 31.)) - .5) * .05;
  return vec3(mix(-L, L, p * p * (3. - 2. * p)) - Q.x * dir + lag, min(y - id, id + 1. - y) * h, dir);
}
const float ROLL = .062;

// Скобы степлера: 13 мм проволоки, одна ножка иногда вылезла. x: насколько мы в металле, y: тень и ржавый потёк под ней.
vec3 staple(vec2 q, vec2 cell, float keep){
  vec2 id = floor(q / cell), f = q - (id + .5) * cell;
  vec4 h = n4(id * 7. + 3.5);
  // Прихватывали края афиш, поэтому у края скоб гуще.
  if (h.x > keep) return vec3(0.);
  f = rot(f - (h.yz - .5) * cell * .5, (h.w - .5) * 1.5);
  float bar = max(abs(f.x) - .0066, abs(f.y) - .00085);
  float px = 1. / (uView.z * 2.);
  float down = smoothstep(.0085, .001, abs(f.x)) * smoothstep(-.075, -.004, f.y) * step(f.y, 0.) * n1(vec2(f.x * 900., id.x)) ;
  return vec3(smoothstep(px, -px, bar), max(smoothstep(.0035, 0., max(abs(f.x) - .006, abs(f.y + .0016) - .0006)), 0.), down * h.y);
}
// Загнутый угол: у каждого листа свой. Возвращает расстояние до линии сгиба и до кромки отогнутого клочка.
vec2 dogEar(vec2 q, float sheet, out vec2 side){
  vec4 h = n4(vec2(sheet * 9. + 2.5, 77.5));
  // За этот угол и тянут: на телефоне он внизу, под большим пальцем.
  side = sheet < .5 ? vec2(1., uHalf.x < 1. ? -1. : 1.) : vec2(h.x > .5 ? 1. : -1., h.y > .4 ? -1. : 1.);
  float f = sheet < .5 ? .078 : .03 + .06 * h.z;
  vec2 b = uHalf - q * side;
  float e = (b.x + b.y * (1. + h.w * .5)) * .7071, t = abs(b.x - b.y) * .7071;
  return vec2(e - f, 2. * f - e - t);
}

// Пузыри: клей под листом лёг неровно, и бумага встала куполом от сантиметра до четырёх. xy: наклон, z: высота.
vec3 blister(vec2 q, float sheet){
  vec2 c = q / .17 + sheet * 7.3, id = floor(c);
  vec4 h = n4(id * 5. + 1.5);
  if (h.x < .56) return vec3(0.);
  float r = .012 + .03 * h.y * h.y;
  vec2 f = rot((c - id - .5) * .17 - (h.zw - .5) * .07, h.z * 6.) * vec2(1., 1. + h.w * 1.6);
  float d = length(f) / r;
  if (d > 1.) return vec3(0.);
  // Купол с плоским верхом: наклон весь по краю, а сверху бумага чуть сморщена.
  float s = sin(d * 3.14159) * (.6 + .4 * d);
  return vec3(rot(f / max(length(f), 1e-4), -h.z * 6.) * s, 1. - d * d);
}
// Толщина кромки: куда падает срез. Две лишние выборки, и только на самой кромке.
vec2 rimSlope(vec2 q, float sheet, bool left, float at){
  const float e = .006;
  vec2 uv = posterUv(q), k = vec2(.5, -.5) / uHalf * e;
  vec2 v = left
    ? vec2(texture(uLeft, vec3(uv + vec2(k.x, 0.), sheet)).r, texture(uLeft, vec3(uv + vec2(0., k.y), sheet)).r)
    : -vec2(texture(uHand, vec3(uv + vec2(k.x, 0.), sheet)).r, texture(uHand, vec3(uv + vec2(0., k.y), sheet)).r);
  return clamp((v - at) * .2 / e, -1., 1.);
}

float handHole(vec2 q, float sheet){
  vec2 uv = posterUv(q);
  if (abs(q.x) > uHalf.x || abs(q.y) > uHalf.y) return -1.;
  return (texture(uHand, vec3(uv, sheet)).r - .5) * .2;
}

void main(){
  vec2 px = vec2(gl_FragCoord.x, uRes.y * uDpr - gl_FragCoord.y) / uDpr;
  vec2 Q = vec2(px.x - uView.x, uView.y - px.y) / uView.z;
  vec2 su = gl_FragCoord.xy / (uRes * uDpr);

  if (Q.y < uGround - .01) discard;

  float per = uHalf.x * 2. + .012;
  float k = floor(Q.x / per + .5);
  vec2 q0 = vec2(Q.x - k * per, Q.y);
  // Волокно нужно только у рваной кромки, посередине листа его не видно.
  float fib = 9.;
  bool rags = texture(uRags, su).r > .06;
  vec3 alb = vec3(0.), n = vec3(0., 0., 1.);
  float gloss = .02, ao = 1., thick = 0.;
  bool hit = false;
  vec3 wrap = vec3(-9., 1., 1.);
  if (uSwap.x >= 0. && abs(Q.y) < 1.) wrap = strip(Q);

  for (int i = 0; i < uCount; i++) {
    vec2 s = uSheet[i];
    bool gone = (s.y > .5 && s.y < 1.5) || s.y > 3.5;
    if (gone && !rags) continue;
    vec4 j = uJit[i];
    vec2 q = rot(q0 - j.xy - vec2(k * .004, k * .011 * sin(s.x * 3. + k)), j.z + k * .006 * cos(s.x * 5.));
    vec2 b = uHalf - abs(q);
    float cut = min(b.x, b.y);
    if (cut < -.03) continue;
    float rest = 0., raw = 0.;
    int rim = 0;  // чья карта знает наклон кромки: 1 клочья, 2 дыра от руки
    if (gone) {
      // От снятого листа остались клочья по краям. Посередине его нет, и считать дальше нечего.
      raw = texture(uLeft, vec3(posterUv(q), s.x)).r;
      rest = (raw - .5) * .2;
      rim = 1;
      if (s.y > 3.5) rest = min(rest, ahead(Q) * (s.y > 4.5 ? -1. : 1.));
      if (rest < -.06) continue;
      if (fib > 8.) fib = fibre(Q);
    }
    cut += (n1(q * 60. + s.x) - .5) * .003;
    vec2 side = vec2(1.), ear = vec2(1., -1.);
    if (!gone) ear = dogEar(q, s.x, side);
    cut = min(cut, ear.x + (n1(q * 40.) - .5) * .002);
    bool folded = ear.y > 0. && ear.x > 0.;
    float d = 1.;
    bool torn = false;
    if (gone) {
      d = rest + fib;
      torn = true;
    } else {
      float hand = k == 0. ? handHole(q0, s.x) : -1.;
      if (hand > -.08) {
        if (fib > 8.) fib = fibre(Q);
        d = -hand + fib;
        raw = -hand / .2 - .5;
        rim = 2;
        torn = true;
      }
      if (s.y > 1.5) {
        float own = 1., ownS = 1., oth = 1.;
        if (uYank.w > .5 && s.x < 12.5) {
          vec2 r = q0 - uYankAt.xy;
          float ragged = step(4.5, s.x) * uYankAt.z;
          own = dot(r, uYank.xy) - uPull[int(s.x + .5)] + (k == 0. ? 0. : uYank.z);
          own += ragged * (jag(dot(r, vec2(-uYank.y, uYank.x)), s.x) * .55 + fibre(q0));
          if (own < d) { d = own; torn = ragged > 0.; rim = 0; }
        } else for (int m = 0; m < uPieces; m++) {
          float a = dot(Q, uPeel[m].xy) - uPeel[m].z, bd = uPieces > 1 ? band(m, Q) : 1.;
          // Шов рвёт только соседняя полоса, а не та, что через одну.
          if (bd > 0.) { own = a; ownS = bd; } else if (bd > -.12) oth = min(oth, a);
        }
        if (uYank.w < .5 && own < d) { d = own; torn = false; }
        if (oth < 0. && ownS < d) { d = ownS; torn = true; rim = 0; }
        if (s.y < 2.5) {
          float l = (texture(uLeft, vec3(posterUv(q), s.x)).r - .5) * .2;
          if (l > -.06) {
            if (fib > 8.) fib = fibre(Q);
            l += fib;
          }
          if (l > d) { d = l; torn = true; rim = 0; }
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
          if (-e < d) { d = -e; torn = true; rim = 0; }
        }
      }
      if (i == 0 || s.y < .5) {
        if (uHover[0].z > 0. && k == 0. && abs(s.x - uHover[1].w) < .5) {
          vec2 r = q0 - uHover[0].xy;
          float a = dot(r, uHover[1].xy), t = dot(r, vec2(-uHover[1].y, uHover[1].x)) / uHover[0].z;
          float c = uHover[0].w * max(1. - t * t, 0.);
          c *= loose(uHover[0].xy + vec2(-uHover[1].y, uHover[1].x) * t * uHover[0].z - uHover[1].xy * .03, s.x);
          if (c > 0. && a > -BEHIND && a - c < d) { d = a - c; torn = false; }
        }
      }
    }
    if (d > 0. && cut > 0.) {
      vec2 uv = posterUv(q);
      vec3 c = wrap.x > 0. && abs(s.x - uSwap.x) < .5 ? textureLod(uPosters, vec3(uv, uSwap.y), uLod.x).rgb : flatPoster(uv, s.x);
      if (uCross.z > 0. && abs(s.x - uCross.x) < .5) c = mix(c, flatPoster(uv, uCross.y), uCross.z);
      // Под щёткой лист ещё в пузырях, выше они уже разглажены ладонью.
      float crease = i == 0 && uWet.w > 0. ? uWet.w * exp(-max(q.y - uWet.x, 0.) * 2.6 - max(uWet.x - q.y, 0.) * 7.) : 0.;
      if (wrap.x > 0.) crease = max(crease, exp(-wrap.x * 1.8) * (1. - uSwap.z));
      vec3 rl = texture(uRelief, q / 1.6 + vec2((s.x + 1.) * .371, (s.x + 1.) * .713)).rgb;
      vec2 tilt = (rl.rg * 2. - 1.) * (j.w + crease * 1.7);
      float g = rl.b;
      vec3 bub = i == 0 && !folded ? blister(q, s.x) : vec3(0.);
      tilt += bub.xy * .34;
      n = normalize(vec3(tilt, 1.));
      // Старая бумага желтеет и собирает грязь к низу.
      float old = clamp((s.x - 4.) / 9., 0., 1.) * step(s.x, 12.5);
      c *= mix(vec3(1.), vec3(.93, .9, .82), old * .55);
      c *= 1. - .1 * smoothstep(.45, .75, fbm(q * vec2(2.2, 1.1) + s.x * 9.));
      if (q.y < -.5) c *= 1. - .1 * smoothstep(-.5, -1., q.y) * fbm(q * 6.);
      c *= .97 + .05 * n1(q * 520.) ;
      gloss = .015 + g * .13;
      // Мокрая бумага тонкая: сквозь неё чуть видна афиша прошлого года.
      float under = i + 1 < uCount ? uSheet[i + 1].x : s.x;
      vec3 ghost = textureLod(uSmall, vec3(uv, under), uLod.y + 1.).rgb;
      // Где клея больше, там она прозрачнее, а над пузырём клея нет и не просвечивает ничего.
      float soak = smoothstep(.42, .66, fbm(q * vec2(1.9, 1.3) + s.x * 5.3)) * (1. - bub.z);
      c *= 1. - (.05 + .13 * soak) * (1. - dot(ghost, vec3(.33))) * (.5 + g);
      // Клей стекал из-под верхней кромки и засох дорожками.
      float col_ = floor(q.x * 9.), hd = n1(vec2(col_ * 3.7, s.x * 11.)), dx = abs(fract(q.x * 9.) - .5 - (hd - .5) * .6) / 9.;
      float top = .98 - fract(hd * 7.3) * 1.2, len = .08 + .3 * fract(hd * 13.7), dy = (top - q.y) / len;
      float drip = hd > .5 && dy > 0. && dy < 1. ? smoothstep(.0042, .0018, dx + .0012 * sin(q.y * 60.)) : 0.;
      drip = max(drip, smoothstep(.0075, .004, length(vec2(dx, q.y - top + len))) * step(.5, hd));
      gloss += drip * .3;
      c *= 1. - .1 * drip;
      if (folded) {
        // Отогнутый клочок: изнанка с серым клеем и отпечатком.
        float fb = n1(q * vec2(240., 60.));
        c = mix(vec3(.78, .755, .69), vec3(.9, .88, .83), fb) * (.8 + .2 * smoothstep(0., .02, ear.x));
        c = mix(vec3(.95), c, smoothstep(0., .0022, ear.y));
        gloss = .02;
        torn = false;
      } else if (min(ear.x, ear.y) > -.07) {
        // Клочок стоит над листом: у сгиба тень тонкая, под кончиком широкая и мягкая, и уходит она от света.
        vec3 L = uLight.w > .5 ? normalize(uLight.xyz - vec3(Q, 0.)) : uLight.xyz;
        vec2 go = L.xy / max(L.z, .4), sd;
        float dark = 0.;
        for (int j = 0; j < 3; j++) {
          float h = .004 + .009 * float(j);
          vec2 f = dogEar(q + go * h, s.x, sd);
          dark = max(dark, smoothstep(-.004 - h * .9, .002 + h * .4, min(f.y, f.x - h * 1.5)) * (1. - h * 14.));
        }
        ao *= 1. - .62 * dark;
      }
      if (torn) {
        float w = rimWidth(q + s.x);
        if (d < w) {
          float f = n1(vec2(q.x * 700., q.y * 260.) + s.x * 31.);
          c = mix(vec3(.97, .955, .92), vec3(.8, .775, .72), f * .55);
          // Бумага рвётся в два слоя: под верхней ступенькой нижняя, серее и лохматее, и обе со своим скатом.
          float step_ = w * (.42 + .3 * n1(q * 60. + 5.)), low = smoothstep(step_ + .0007, step_ - .0007, d);
          c *= mix(1., .9, low) * (.8 + .2 * smoothstep(0., .0026, d));
          c *= 1. - .22 * smoothstep(.0022, 0., abs(d - step_ + .001)) * step(.006, w);
          vec2 fall = rim > 0 ? rimSlope(q, s.x, rim == 1, raw) : vec2(0.);
          n = normalize(n + vec3(f - .5, n1(q * 500.) - .5, 0.) * .5 - vec3(fall, 0.) * (.5 + .5 * low) * .9);
          gloss = 0.;
        } else c *= .86 + .14 * smoothstep(0., .0022, d - w);
      }
      // Линии сгиба касаются мятого края: лист там отстаёт и ловит свет.
      thick = smoothstep(.03, 0., min(d, cut));
      n = normalize(n + vec3(0., .25, 0.) * thick * (n1(q * 12.) - .3));
      if (folded) n = normalize(vec3(-side * (.55 - ear.x * 5.), 1.) + (n - vec3(0., 0., 1.)) * .5);
      alb = toLin(c);
      if (uMineRot.y > 0. && s.x < .5 && k == 0. && !(torn && d < rimWidth(q + s.x))) {
        vec2 t = rot(q - uMineRect.xy, uMineRot.x), r = uMineRect.zw - abs(t);
        float e = min(r.x, r.y) + (n1(t * 70. + 5.) - .5) * .004;
        // Клеят слева направо: ладонь ведёт край, и он на миг ещё не прижат.
        float hand_ = uMineRot.y * (uMineRect.z * 2. + .12) - (t.x + uMineRect.z) + (n1(vec2(t.y * 14., 3.)) - .5) * .05 - .03;
        e = min(e, hand_);
        if (e > 0.) {
          vec3 tc = texture(uMine, vec2(t.x, -t.y) / uMineRect.zw * .5 + .5).rgb;
          float up_ = smoothstep(.09, 0., hand_);
          vec2 tilt2 = (texture(uRelief, t / 1.1 + 3.17).rg * 2. - 1.) * (.75 + up_ * 2.) + blister(t, 41.).xy * .3;
          n = normalize(vec3(tilt2 - vec2(up_ * .5, 0.), 1.));
          alb = toLin(mix(vec3(.95, .93, .88), tc * (.96 + .06 * n1(t * 480.)), smoothstep(.0006, .0022, e)));
          gloss = .05 + .25 * up_;
          ao = 1.;
        } else ao *= 1. - .5 * smoothstep(-.018, 0., e) * step(.001, uMineRot.y);
      }
      // Верхний край прихвачен скобами: клей ещё не схватился, а ветер уже есть.
      if (q.y > uHalf.y - .05 && s.x < 4.5) {
        vec3 w = staple(vec2(q.x + s.x * .37, q.y - uHalf.y + .05), vec2(.31, .05), .72);
        alb = mix(alb * (1. - .6 * w.y), vec3(.5, .5, .49), w.x);
        gloss = mix(gloss, .9, w.x);
      }
      if (uWet.y > 0. && i == 0) {
        float wet = uWet.y * smoothstep(-.08, .1, q.y - uWet.x);
        float streak = n1(vec2(q.x * 60., q.y * 3.));
        alb *= 1. - wet * .24;
        gloss += wet * (.2 + .35 * streak);
      }
      if (wrap.x > 0.) {
        float wet = exp(-wrap.x * .8) * (1. - uSwap.z * uSwap.z), seam = 1. - smoothstep(.7, 1., uSwap.z);
        alb *= (1. - wet * .3) * (1. - seam * .45 * smoothstep(.012, .003, wrap.y));
        alb = mix(alb, vec3(.9), seam * .75 * smoothstep(.004, .001, wrap.y));
        gloss += wet * (.25 + .5 * n1(vec2(q.x * 4., q.y * 70.)));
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
      bool pasted = wrap.x > 0. && uSwap.x > ${MAX_SHEETS - 2}.5;
      float ink = pasted ? textureLod(uPosters, vec3(posterUv(q0), uSwap.y), uLod.x).r : flatPoster(posterUv(q0), ${MAX_SHEETS - 1}.).r;
      alb *= mix(.045, 1., ink * ink);
    }
    gloss = .03;
    // Девять лет клеили и срывали: скобы остались, поржавели и держат клочки.
    float rimy = smoothstep(.3, .04, min(abs(abs(q0.x) - uHalf.x), abs(abs(Q.y) - uHalf.y)));
    vec3 w = staple(Q + 3., vec2(.115, .093), .14 + .4 * rimy), w2 = staple(Q.yx * 1.1 + 7., vec2(.19, .16), .16 + .3 * rimy);
    vec2 cid = floor((Q + 3.) / vec2(.115, .093));
    vec2 cf = Q + 3. - (cid + .5) * vec2(.115, .093);
    vec4 ch = n4(cid * 7. + 3.5);
    // Клочок под скобой: дёрнули лист, а этот кусочек остался. Вытянут туда, куда тянули.
    vec2 bq = rot(cf - (ch.yz - .5) * vec2(.0575, .0465), ch.w * 6.);
    float bit = .013 - length(bq * vec2(.55 + ch.w, 1.7)) + (n1(Q * 55. + 3.) - .5) * .026 + (n1(Q * 210.) - .5) * .008;
    if (ch.x < .02 + .2 * rimy) {
      if (bit > 0.) {
        vec3 dye = toLin(ch.w > .66 ? vec3(.11, .25, .78) : ch.w > .33 ? vec3(.86, .28, .22) : vec3(.86, .83, .76));
        alb = mix(vec3(.74, .71, .64) * (.8 + .3 * n1(Q * 400.)), dye * .8, smoothstep(.002, .005, bit + (n1(Q * 120.) - .5) * .006));
        n = normalize(vec3((n1(Q * 40.) - .5) * .9, (n1(Q * 40. + 9.) - .5) * .9, 1.));
      } else ao *= 1. - .45 * smoothstep(-.006, 0., bit);
    }
    alb *= 1. - .45 * max(w.z, w2.z) * vec3(.35, .75, 1.);
    float metal = max(w.x, w2.x);
    alb = mix(alb * (1. - .65 * max(w.y, w2.y)), mix(vec3(.17, .075, .035), vec3(.33, .31, .29), n1(Q * 900.)), metal);
    gloss = mix(gloss, .35, metal);
    if (uWet.z > -5. && abs(Q.y) < 1.03) {
      // Клей: белёсые полукруглые мазки, чуть темнее сухой фанеры и сильно блестят.
      float at = uWet.z + (n1(vec2(Q.x * 2.6, 2.)) - .5) * .5 + (n1(vec2(Q.x * 46., 5.)) - .5) * .12;
      float g = smoothstep(.02, -.05, Q.y - at);
      float arc = n1(vec2(Q.x * 95. + sin(Q.y * 5.2 + Q.x * 1.7) * 7., Q.y * 3.1)) * .65 + n1(vec2(Q.x * 260. + sin(Q.y * 5.2) * 15., Q.y * 6.)) * .35;
      alb = mix(alb, alb * .5 + vec3(.09, .085, .07) * arc, g * .85);
      gloss += g * (.15 + .75 * arc * arc);
      n = normalize(n + vec3(arc - .5, .5 - arc, 0.) * g * .5);
    }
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
        // Билет держат две скобы.
        float pin = max(abs(abs(t.x) - uTicketRect.z + .045) - .0066, abs(t.y - uTicketRect.w + .02) - .0009);
        alb = mix(alb * (1. - .5 * smoothstep(.004, 0., pin)), vec3(.5, .5, .49), smoothstep(.0004, -.0004, pin));
        ao = mix(ao, 1., uTicketRot.y);
      }
    }
  }

  // Сам рулон: изнанка на цилиндре и тень, которую он гонит перед собой.
  if (wrap.x < 0. && wrap.x > -ROLL * 3.5) {
    float u = wrap.x / ROLL + 1.;
    if (u > -1.) {
      vec2 rq = vec2(asin(clamp(u, -1., 1.)) * ROLL * 2. + wrap.x, Q.y);
      float g = n1(rq * vec2(60., 240.));
      n = normalize(vec3(-u * wrap.z, 0., sqrt(max(1. - u * u, 0.)) + .12) + reliefN(rq, 3.1, .5) * .35);
      alb = vec3(.56, .53, .47) * (.8 + .3 * g) * (1. - .5 * smoothstep(.006, 0., wrap.y));
      gloss = .12;
      ao = 1.;
    } else ao *= mix(.42, 1., smoothstep(-1., -2.5, u));
  }

  n = normalize(n);
  oPaint = vec4(sqrt(clamp(alb * ao / ${PAINT}, 0., 1.)), clamp(gloss, 0., 1.));
  // Почти вся стена плоская: корень отдаёт точность малым наклонам, и складки не идут ступенями.
  oBody = sign(n.xy) * sqrt(abs(n.xy)) * .5 + .5;
}
`;

/**
 * Тень лоскута: чем выше бумага, тем мягче край. Мягкой тени хватает размера самой карты теней,
 * поэтому её размывают там, а не в каждой точке экрана.
 */
export const SOFT_FRAG = /* glsl */ `${HEAD}${COMMON}
uniform sampler2D uShadow;
uniform vec2 uSize;
out vec4 o;

void main(){
  vec2 su = gl_FragCoord.xy / uSize, k = uView.z / uRes;
  float hgt = 0., cov = 0., turn = n1(gl_FragCoord.xy * 3.7) * 6.28;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 2.4 + turn, r = sqrt((float(i) + .5) / 12.);
    hgt = max(hgt, textureLod(uShadow, su + vec2(cos(a), sin(a)) * r * k * .16, 0.).g);
  }
  // Рядом нет ни одного лоскута: и тени нет.
  if (hgt <= 0.) { o = vec4(0.); return; }
  hgt = 0.;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 2.4 + turn, r = sqrt((float(i) + .5) / 8.);
    hgt = max(hgt, textureLod(uShadow, su + vec2(cos(a), sin(a)) * r * k * .02, 0.).g);
  }
  float rad = .006 + hgt * .16;
  for (int i = 0; i < 24; i++) {
    float a = float(i) * 2.4 + turn, r = sqrt((float(i) + .5) / 24.);
    cov += textureLod(uShadow, su + vec2(cos(a), sin(a)) * r * k * rad, 0.).r;
  }
  o = vec4(cov / 24. * mix(.92, .62, smoothstep(0., .6, hgt)));
}
`;

/** Свет на готовой стене и тротуар. Это единственное, что считается на весь экран в каждом кадре. */
export const LIGHT_FRAG = /* glsl */ `${HEAD}${COMMON}
uniform float uDpr;
uniform sampler2D uPaint;
uniform sampler2D uBody;
uniform sampler2D uPave;
uniform sampler2D uShadow;           // готовая мягкая тень
uniform float uAir;                  // есть ли бумага в воздухе: без неё тени нет
out vec4 o;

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

  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 paint = texelFetch(uPaint, at, 0);
  vec3 alb = paint.rgb * paint.rgb * ${PAINT};
  // Ровная бумага попадает между двумя ступенями байта, поэтому половину ступени снимаем.
  vec2 nn = texelFetch(uBody, at, 0).rg * 2. - 1.;
  nn = sign(nn) * max(abs(nn) - .004, 0.);
  nn *= abs(nn);
  vec3 n = vec3(nn, sqrt(max(1. - dot(nn, nn), 0.)));
  float gloss = paint.a;

  float cov = uAir > .5 ? textureLod(uShadow, su, 0.).r : 0.;
  float st = uLight.w > .5 ? 0. : street(Q) * .8;
  float up = smoothstep(1.55, .9, Q.y);
  vec3 col = lit(alb, n, vec3(Q, 0.), max(cov, st), gloss, 0.);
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

/** Карта клочьев: для каждого места экрана самый смелый из снятых листов. Считается, когда лист снят, а не в кадре. */
export const RAGS_FRAG = /* glsl */ `${HEAD}${COMMON}
uniform int uCount;
uniform vec2 uSheet[${MAX_SHEETS}];
uniform vec4 uJit[${MAX_SHEETS}];
uniform vec2 uSize;
out vec4 o;
void main(){
  vec2 px = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) / uSize * uRes;
  vec2 Q = vec2(px.x - uView.x, uView.y - px.y) / uView.z;
  float per = uHalf.x * 2. + .012, k = floor(Q.x / per + .5), m = 0.;
  vec2 q0 = vec2(Q.x - k * per, Q.y);
  for (int i = 0; i < uCount; i++) {
    vec2 s = uSheet[i];
    if (s.y < .5 || (s.y > 1.5 && s.y < 3.5)) continue;
    vec4 j = uJit[i];
    vec2 q = rot(q0 - j.xy - vec2(k * .004, k * .011 * sin(s.x * 3. + k)), j.z + k * .006 * cos(s.x * 5.));
    if (min(uHalf.x - abs(q.x), uHalf.y - abs(q.y)) < -.04) continue;
    m = max(m, texture(uLeft, vec3(posterUv(q), s.x)).r);
  }
  // Запас на то, что карта вшестеро грубее экрана.
  o = vec4(smoothstep(.12, .2, m));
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
uniform vec2 uMine;      // лист, помятость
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
  if (uRollB.y > 0.) {
    float u = t / uRollB.y;
    c *= max(1. - u * u, 0.);
    c *= loose(uAnchor + S * t - T * .03, uMine.x);
  }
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
uniform vec2 uMine;      // лист, помятость
uniform vec3 uMyJit;
uniform vec4 uRoll;
uniform vec2 uAnchor;
uniform float uUnder;    // чей отпечаток остался на изнанке
uniform int uStroke;
uniform vec4 uPts[${MAX_STROKE}];  // точка, радиус
uniform vec4 uStubBox;
uniform vec4 uAbove;     // листы, сквозь дыры которых видно этот лист
uniform float uPrev;     // снимок дыр до этого разрыва
uniform float uFade;
uniform float uFly;
uniform float uThin;     // насколько печать просвечивает с изнанки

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

/** Бумага размокает: сперва редеет, потом расползается по волокнам. */
float melt(vec2 q){
  if (uFade >= 1.) return 1.;
  float n = fbm(q * 9. + uMine.x) * .7 + n1(q * 70.) * .3;
  return mix(uFade, 1., .7) * smoothstep(n - .1, n + .07, uFade * 1.2) * smoothstep(0., .14, uFade);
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
    if (vD < 0. && uFly < .5) discard;
    if (uPieces > 1) d = band(uPiece, vQ);
    if (k == 0.) d = min(d, -hand(q0, uMine.x) + fib);
    if (uStubs > 0 && k == 0. && abs(uMine.x - uStubGeo.x) < .5 && q.y < uStubGeo.y && ((uStubs >> int((q.x + uHalf.x) / uStubGeo.z)) & 1) == 1) discard;
    if (uLeftOn > .5) d = min(d, -((texture(uLeft, vec3(posterUv(q), uMine.x)).r - .5) * .2 + fib));
  } else if (uMode == 1) {
    d = strip(q0) + fib;
    if (vD < 0. && uFly < .5) d = min(d, hand(q0, uMine.x) + fib + .004);
    if (uPrev >= 0.) d = min(d, -hand(q0, uPrev) + fib);
    for (int i = 0; i < 4; i++) if (uAbove[i] >= 0.) d = min(d, hand(q0, uAbove[i]) + .004);
  } else if (uMode == 2) {
    vec2 e = uStubBox.zw - abs(q - uStubBox.xy);
    float teeth = abs(fract((q.x + q.y) * 58.) - .5) * .008 - .002;
    d = min(e.x, e.y) + teeth;
  } else {
    if (vD < 0. || dot(vQ - uAnchor, uRoll.xy) < -BEHIND) discard;
    d = min(d, -hand(q0, uMine.x) + fib);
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
  vec3 r = reliefN(q, uMine.x + 1., uMine.y);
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
    c = mix(vec3(.85, .835, .79), vec3(.67, .65, .6), f * .5 + .5 * fbm(q * 5. + 9.));
    float g = paste(q * 1.1, uMine.x + 6.);
    c = mix(c, vec3(.8, .73, .58), g * .42);
    gloss = .03 + g * .3;
    vec3 own = poster(uv, uMine.x);
    // В руке бумага плотная, а на лету её просвечивает солнце, и печать видна с изнанки.
    c *= mix(vec3(1.06), own, uThin);
    if (uUnder >= 0.) {
      vec3 u = poster(uv, uUnder);
      float pick = smoothstep(.5, .64, fbm(q * vec2(9., 5.) + uMine.x * 7.));
      c *= mix(vec3(1.), u, .05 + pick * .22);
    }
    if (d < w * .6) c = vec3(.97, .955, .925);
    n = normalize(-N + (side * r.x + upv * r.y) * .8);
  }
  // Срез листа.
  c *= .78 + .22 * smoothstep(0., .0025, e);
  float shade = 1.;
  if (uFly < .5) shade = mix(.62, 1., smoothstep(-.1, .16, vP.z + .02)) ;
  float st = uLight.w > .5 ? 0. : street(vP.xy) * .55;
  vec3 col = lit(toLin(c), n, vP, st, gloss, .34 + uThin);
  o = vec4(toOut(col * mix(1., shade, front ? .0 : .65)), alpha * melt(q));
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

/**
 * Меню: лист во всю стену взяли за верхний правый угол и завернули. Всё считаем от угла:
 * a это расстояние до сгиба поперёк, s вдоль. Полосы лет лежат под листом, пункты напечатаны на изнанке.
 */
export const PEEL_FRAG = /* glsl */ `${HEAD}
uniform vec2 uRes;
uniform float uDpr;
uniform sampler2D uNoise;
uniform sampler2D uRelief;
uniform float uFold[9];    // докуда оторван каждый слой, в пикселях от угла; нулевой это сам лист
uniform vec3 uInk[9];
uniform vec3 uDots[9];
uniform vec4 uFlap;        // запас листа за углом, радиус сгиба, сила света по z, помятость
uniform vec3 uLightDir;
uniform vec3 uLightCol;
uniform vec3 uAmb;
uniform sampler2D uPrint;     // афиша, которую завернули: сквозь изнанку она видна наоборот
uniform vec4 uFrame;         // её место на экране
out vec4 o;
float n1(vec2 p){ return texture(uNoise, p / 256.).r; }
vec3 relief(vec2 q, float seed){ return texture(uRelief, q / 830. + vec2(seed * .371, seed * .713)).rgb; }
vec3 lit(vec3 alb, vec3 n, float gloss){
  float d = max(dot(n, uLightDir), 0.) / max(uLightDir.z, .3);
  float sp = pow(max(dot(n, normalize(uLightDir + vec3(0., 0., 1.))), 0.), 24.) * gloss;
  return alb * (uAmb + uLightCol * min(d, 1.8)) + uLightCol * sp;
}
void main(){
  vec2 px = vec2(gl_FragCoord.x, uRes.y * uDpr - gl_FragCoord.y) / uDpr;
  vec2 c = vec2(uRes.x - px.x, px.y);
  float a = (c.x + c.y) * .7071, s = (c.x - c.y) * .7071;
  float R = uFlap.y, fold = uFold[0], far = fold * 2. - a + uFlap.x - abs(s);
  far = far * .7071 + (n1(px * .03) - .5) * 5. + (n1(px * .4) - .5) * 1.6;
  vec3 col;
  float alpha = 1.;
  if (a > fold - R) {
    if (far > 0.) {
      // Изнанка: серая бумага, следы щётки с клеем, на сгибе цилиндр.
      float u = clamp((fold - a) / R, 0., 1.), lift = smoothstep(R * 5., 0., a - fold);
      vec2 q = vec2(a - fold, s);
      vec3 r = relief(q, 2.7);
      float fib = n1(q * vec2(.9, .28)) * .5 + n1(q * vec2(.2, 1.7) + 9.) * .5;
      float arc = n1(vec2(length(fract(q / vec2(420., 330.)) - vec2(.5, -.35)) * 62., 3.));
      float glue = smoothstep(.45, .8, n1(q * .012 + 4.) * .6 + n1(q * .05) * .4);
      vec3 alb = mix(vec3(.6, .575, .515), vec3(.7, .68, .62), fib);
      alb *= 1. - .13 * glue * arc;
      // Каждая точка изнанки знает, какой кусок стены она закрывала: отражаем её через сгиб.
      vec2 m = c - vec2(.7071) * 2. * (a - fold);
      vec2 pu = (vec2(uRes.x - m.x, m.y) - uFrame.xy) / uFrame.zw;
      float col_ = floor(pu.x);
      vec3 seen = texture(uPrint, vec2(pu.x - col_, clamp(pu.y, 0., 1.)), 1.2).rgb;
      if (pu.y > 0. && pu.y < 1.) alb *= mix(vec3(1.), seen, .1 + .12 * glue);
      alb *= .93 + .07 * smoothstep(0., 60., far);
      alb = mix(vec3(.86, .85, .8), alb, smoothstep(1., 4., far));
      vec3 n = vec3((r.rg * 2. - 1.) * uFlap.w * .55, 1.);
      // Полотно не лежит доской: у сгиба оно ещё приподнято и ловит свет.
      n.xy += vec2(.7071, .7071) * vec2(1., -1.) * (u * 1.5 - lift * .16 + sin(s * .006 + a * .004) * .05);
      n.z *= sqrt(max(1. - u * u, .02));
      col = lit(alb, normalize(n), .03 + glue * arc * .16);
    } else {
      // Тень завёрнутого листа на настоящей странице.
      col = vec3(0.);
      alpha = .5 * smoothstep(-90., 0., far) * smoothstep(-30., 40., a - fold);
      if (alpha < .003) discard;
    }
  } else {
    float edge = 1e4, ao = 1.;
    int id = 8;
    // Слой i виден от своей рваной кромки до сгиба листа выше.
    for (int i = 1; i < 9; i++) {
      float e = a - uFold[i], w = 0.;
      if (abs(e) < 60.) {
        float k = float(i) * 37.;
        w = (n1(vec2(s * .016, k)) - .5) * 26. + (n1(vec2(s * .07, k + 9.)) - .5) * 9. + (n1(vec2(s * .4, k + 3.)) - .5) * 3.5;
      }
      e += w;
      if (e > 0.) { id = i - 1; edge = e; break; }
      ao *= 1. - .55 * exp(e / 9.) - .2 * exp(e / 34.);
    }
    float k = float(id);
    vec3 r = relief(px, k + 1.);
    float g = clamp(edge / 90., 0., 1.);
    vec2 cell = mat2(.94, .34, -.34, .94) * px / 7.;
    float dot_ = length(fract(cell) - .5), size = mix(.44, .05, g);
    vec3 alb = mix(uInk[id], uDots[id], smoothstep(.07, -.07, dot_ - size) * .9);
    alb *= .94 + .1 * n1(px * .9);
    float rim = 2. + 11. * pow(n1(vec2(s * .045, k * 13.)), 3.) + 2. * n1(vec2(s * .6, k));
    if (edge < rim) {
      alb = mix(vec3(.92, .9, .84), vec3(.66, .63, .56), n1(px * vec2(1.7, .7)) * .5);
    }
    vec3 n = normalize(vec3((r.rg * 2. - 1.) * uFlap.w, 1.) + vec3(.35, -.35, 0.) * smoothstep(26., 0., edge));
    // Под самым сгибом темно: лист нависает.
    float over = fold - R - a;
    ao *= 1. - .62 * exp(-over / 26.) - .2 * exp(-over / 90.);
    col = lit(alb * ao, n, .05 + r.b * .08);
  }
  col = col / (1. + max(col - .82, 0.) * .55);
  o = vec4(sqrt(max(col, 0.)) * alpha, alpha);
}
`;

/** Кладёт слой летящей бумаги поверх стены и растягивает его, если он меньшей плотности. Лёгкая обводка возвращает резкость кромкам. */
export const SCALE_FRAG = /* glsl */ `${HEAD}
uniform sampler2D uFrame;
uniform vec4 uPart;      // доля текстуры под кадром, пиксель холста
out vec4 o;
void main(){
  vec2 uv = gl_FragCoord.xy * uPart.zw * uPart.xy, d = 1. / vec2(textureSize(uFrame, 0)), top = uPart.xy - d;
  vec4 c = texture(uFrame, min(uv, top));
  vec4 n = texture(uFrame, min(uv + vec2(d.x, 0.), top)) + texture(uFrame, uv - vec2(d.x, 0.))
    + texture(uFrame, min(uv + vec2(0., d.y), top)) + texture(uFrame, uv - vec2(0., d.y));
  // Чем мягче кадр, тем сильнее обводка. Полный кадр проходит без изменений.
  vec4 e = clamp(c + (c - n * .25) * (1. - uPart.x) * 1.4, 0., 1.);
  o = vec4(min(e.rgb, vec3(e.a)), e.a);
}
`;

/** Один лист из полоски крошечных оттисков, растянутый на всю ячейку. */
export const THUMB_FRAG = /* glsl */ `${HEAD}
uniform sampler2D uStrip;
uniform vec4 uCell;       // начало и ширина ячейки, пиксель листа
out vec4 o;
void main(){
  // Крайний ряд соседнего листа сюда не подмешиваем.
  float e = .5 / float(textureSize(uStrip, 0).x);
  vec2 uv = clamp(gl_FragCoord.xy * uCell.zw, .01, .99);
  o = vec4(texture(uStrip, vec2(uCell.x + clamp(uv.x * uCell.y, e, uCell.y - e), uv.y)).rgb, 1.);
}
`;
