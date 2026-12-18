// Deliberately small, deterministic grammar. Free text still belongs to CLIP.
// Dates are local calendar boundaries, not rolling 365/30 day intervals.
const MAKES = {
  "哈苏": "Hasselblad", "佳能": "Canon", "尼康": "Nikon", "索尼": "Sony",
  "富士": "Fujifilm", "徕卡": "Leica", "松下": "Panasonic", "大疆": "DJI",
  "奥林巴斯": "Olympus", "理光": "Ricoh", "苹果": "Apple",
};
const pad = (n) => String(n).padStart(2, "0");
const calendar = (date) => [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-");

function dateRange(term, now) {
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  const text = term.toLowerCase().replace(/(\d)\s+(?=年|月|日)/g, "$1");
  if (/^(今天|昨天|today|yesterday)$/.test(text)) {
    const day = new Date(y, m, d - Number(/昨天|yesterday/.test(text)));
    return [calendar(day), calendar(day)];
  }
  if (/^(上个?月|本月|这个月|last month|this month)$/.test(text)) {
    const month = m - Number(/上|last/.test(text));
    return [calendar(new Date(y, month, 1)), calendar(new Date(y, month + 1, 0))];
  }
  const year = /^\d/.test(text) ? Number(text.slice(0, 4)) : y - Number(/去年|last/.test(text));
  const month = text.match(/(?:年|-)(\d{1,2})/);
  if (month && (+month[1] < 1 || +month[1] > 12)) return null;
  const start = month ? +month[1] - 1 : 0;
  const day = text.match(/(?:月|-\d{2}-)(\d{1,2})/);
  if (day) {
    const date = new Date(year, start, +day[1]);
    if (date.getMonth() !== start) return null;
    return [calendar(date), calendar(date)];
  }
  return [calendar(new Date(year, start, 1)), calendar(new Date(year, month ? start + 1 : 12, 0))];
}

// Use the same localized, offline place names as the gallery. Include country
// names even when the current view has no photos from the country.
let regions;
function countryNames() {
  if (regions) return regions;
  const names = ["en", "zh-CN"].map((locale) => new Intl.DisplayNames([locale], { type: "region", fallback: "none" }));
  regions = [];
  for (let i = 0; i < 676; i++) {
    const value = String.fromCharCode(65 + Math.floor(i / 26), 65 + i % 26);
    const [label_en, label_zh] = names.map((name) => name.of(value));
    if (label_en || label_zh) regions.push({ value, label_en, label_zh });
  }
  return regions;
}

function matchName(text, options, cue, country = false) {
  const lower = text.toLowerCase();
  let best = null;
  for (const option of options) {
    for (const label of [option.label_en, option.label_zh, country ? null : option.value]) {
      if (!label || label.length < 2 || (best && label.length <= best.label.length)) continue;
      const name = label.toLowerCase();
      for (let index = lower.indexOf(name); index >= 0; index = lower.indexOf(name, index + 1)) {
        const before = text.slice(0, index);
        const after = text.slice(index + label.length);
        const prefix = before.match(cue);
        if (!prefix || (/[a-z0-9]$/i.test(label) && /^[a-z0-9]/i.test(after))) continue;
        best = { label, value: option.value, before: before.slice(0, prefix.index), after };
        break;
      }
    }
  }
  return best;
}

export function parseDescription(input, facets = {}, now = new Date()) {
  const filters = {};
  const labels = [];
  let scene = input.trim();
  if (!scene || /(?:不要|排除|不是|不含|除了|不在|不用|并非|\b(?:not|except|without|exclude)\b)/i.test(scene)) return null;
  const take = (pattern, accept) => {
    const match = scene.match(pattern);
    if (match && accept(match)) scene = scene.slice(0, match.index) + " " + scene.slice(match.index + match[0].length);
  };
  take(/(?:\b(?:in|from|during)\s+)?(去年|今年|今天|昨天|上个?月|本月|这个月|\b(?:last year|this year|today|yesterday|last month|this month)\b|(?<![a-z0-9])(?:19|20)\d\d(?:\s*年(?:\d{1,2}月(?:\d{1,2}日)?)?|-\d{2}(?:-\d{2})?(?![-\d])|\b(?!-)))(?:拍摄?的?)?/i, ([whole, term]) => {
    if (/^\d{4}$/.test(term) && whole === term && scene !== term) return false;
    const range = dateRange(term, now);
    if (!range) return false;
    [filters.date_from, filters.date_to] = range;
    labels.push(term);
    return true;
  });
  take(/(?:评分为?|评级为?|\brated\s+)?(至少|不低于|至多|不超过|\bat least\s+|\bat most\s+)?(?<![a-z0-9])([一二三四五1-5]|one|two|three|four|five)[ -]?(?:颗?星(?!级|期|红旗|堆|手机|电视|相机|旗|酒店|饭店|球|空)|stars?\b(?!\s+hotel))(\s*(?:以上|及以上|以下|及以下|\+|or higher|or lower))?/i, ([, pre, digit, post]) => {
    const n = Number(digit) || "一二三四五".indexOf(digit) + 1 || ["one","two","three","four","five"].indexOf(digit.toLowerCase()) + 1;
    const sense = (pre || "") + (post || "");
    if (!/至多|不超过|以下|at most|lower/i.test(sense)) filters.rating_min = n;
    if (!/至少|不低于|以上|\+|at least|higher/i.test(sense)) filters.rating_max = n;
    labels.push((!filters.rating_max ? "≥" : !filters.rating_min ? "≤" : "") + n + "★");
    return true;
  });
  take(/(?<![a-z0-9])RAW(?![a-z0-9])/i, ([term]) => {
    if (term !== "RAW" && !/\braw\s*(photos?|images?|files?|格式|照片|图片|原片|$)/i.test(scene)) return false;
    filters.asset_type = "raw";
    labels.push("RAW");
    return true;
  });
  const consume = (match) => {
    labels.push(match.label);
    scene = match.before + " " + match.after.replace(/^\s*(?:拍摄?的?|的)/, "");
    return match.value;
  };
  const placeCue = /(?:在|位于|摄于|拍自|\b(?:in|from|near)\s+(?:the\s+)?)\s*$/i;
  const gearCue = /(?:用|使用|相机|镜头|\b(?:with|using|on)\s+(?:a\s+|an\s+)?)\s*$/i;
  if (/(?:在|位于|摄于|拍自|\b(?:in|from|near)\s)/i.test(scene)) {
    const countries = [...(facets?.countries || []), ...countryNames()];
    const country = matchName(scene, countries, placeCue, true);
    if (country) filters.country = consume(country);
    const city = matchName(scene, facets?.cities || [], placeCue);
    if (city) filters.city = consume(city);
  }
  for (const [key, options] of [["camera", facets?.cameras], ["lens", facets?.lenses]]) {
    const gear = matchName(scene, options || [], gearCue);
    if (gear) filters[key] = consume(gear);
  }
  let make;
  const brand = scene.match(/(?:使用|用|由|\b(?:with|using|on)\s+(?:a\s+|an\s+)?)?(哈苏|佳能|尼康|索尼|富士|徕卡|松下|大疆|奥林巴斯|理光|苹果|\b(?:Hasselblad|Canon|Nikon|Sony|Fujifilm|Leica|Panasonic|DJI|Olympus|Ricoh|Apple)\b)(?:拍摄?的?)?/i);
  const isSubject = brand && (
    (/苹果|apple/i.test(brand[1]) && !/拍/.test(brand[0])) ||
    (brand[1] === "富士" && scene[brand.index + brand[0].length] === "山")
  );
  if (brand && brand[0] !== brand[1] && !isSubject) {
    make = MAKES[brand[1]] || brand[1];
    labels.push(brand[1]);
    scene = scene.replace(brand[0], " ");
  }
  if (!labels.length) return null;
  scene = scene.replace(/^\s*(?:(?:帮我|请|找出|找一下|查找|找|给我|\b(?:show me|find|show)\b)\s*)+/i, "")
    .replace(/\b(?:my\s+)?(?:photos?|images?|pictures?)\b(?:\s+of\b)?|\b(?:taken|shot)\b/gi, " ")
    .replace(/(?:拍摄?的?|照片|相片|图片)/g, " ")
    .replace(/[\s,，、。]+/g, " ").trim().replace(/^的\s*|\s*的$/g, "").trim();
  return { filters, make, scene, labels };
}
