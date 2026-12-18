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
  const text = term.toLowerCase().replace(/\s+/g, " ").replace(/\s*(年|月|日|号)\s*/g, "$1");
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
  regions = [
    { value: "HK", label_en: "Hong Kong", label_zh: "中国香港" },
    { value: "HK", label_zh: "香港" },
    { value: "MO", label_en: "Macau", label_zh: "中国澳门" },
    { value: "MO", label_en: "Macao", label_zh: "澳门" },
    { value: "TW", label_en: "Taiwan", label_zh: "中国台湾" },
  ];
  const special = new Set("AC CP CQ DG EA EU EZ IC QO TA UN XA XB ZZ".split(" "));
  for (let i = 0; i < 676; i++) {
    const value = String.fromCharCode(65 + Math.floor(i / 26), 65 + i % 26);
    if (special.has(value)) continue;
    const [label_en, label_zh] = names.map((name) => name.of(value));
    if (label_en || label_zh) regions.push({ value, label_en, label_zh });
  }
  return regions;
}

function matchName(text, options, cue, kind) {
  const lower = text.toLowerCase();
  let best = null;
  for (const option of options) {
    const aliases = [option.label_en, option.label_zh];
    if (kind !== "country") aliases.push(option.value);
    if (kind === "city" && option.label_zh) aliases.push(option.label_zh.replace(/[市都]$/, ""));
    for (const label of aliases) {
      if (!label || label.length < 2 || (best && label.length <= best.label.length)) continue;
      const name = label.toLowerCase();
      for (let index = lower.indexOf(name); index >= 0; index = lower.indexOf(name, index + 1)) {
        const before = text.slice(0, index);
        const after = text.slice(index + label.length);
        const prefix = before.match(cue);
        if (!prefix || (/[a-z0-9]$/i.test(label) && /^[a-z0-9]/i.test(after))) continue;
        if (kind === "country" && /^(料理|餐厅|广场|菜|餐馆|风格)/.test(after)) continue;
        best = { label, value: option.value, before: before.slice(0, prefix.index), after };
        break;
      }
    }
  }
  return best;
}

// Unsupported ranges and negative conditions must never turn into positive filters.
const negative = /不(?!低于|超过)|并非|非(?!洲)|没在|没用|没有|未|别用|去掉|除去|除开|剔除|排除|除了|\b(?:no|not|non|never|neither|nor|except|without|exclud(?:e[ds]?|ing))\b|n['’]t\b/i;
const dateComparison = /(?:年|月|日|号|\d)\s*(?:之前|之后|以前|以后|以来|[至到~–—]\s*\d)|(?:年|月|日|号|\d{4})\s*-\s*\d{4}|\b(?:before|after|since|until|between)\s+(?:last|this|\d)|\b\d{4}\b.*\b(?:to|through|until|and)\s+\d{4}\b/i;
const datePattern = /(?:\b(?:in|from|during|on)\s+)?((?:(?:去年|今年|(?<![a-z0-9])(?:19|20)\d\d\s*年)(?:\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*[日号])?)?)|今天|昨天|上个?月(?!亮|光|影|球|色|牙)|本月|这个月|\b(?:last year|this year|today|yesterday|last month|this month)\b|(?<![a-z0-9])(?:19|20)\d\d(?:-\d{2}(?:-\d{2})?(?![-\d])|\b(?!-)))/gi;

const ratingRange = /(?:[一二三四五1-5]|one|two|three|four|five)\s*(?:stars?|星)?\s*(?:[-~–—到至]|to)\s*(?:[一二三四五1-5]|one|two|three|four|five)\s*(?:星|stars?)/i;
const ratingPattern = /(?:评分为?|评级为?|\brated\s+)?(至少|不低于|至多|不超过|高于|超过|低于|\b(?:at least|at most|more than|less than|under|over)\s+)?(?<![a-z0-9.])([一二三四五1-5]|one|two|three|four|five)[ -]?(?:颗?星(?!级|期|红旗|堆|手机|电视|相机|旗|酒店|饭店|餐厅|门店|球|空)|stars?\b(?!\s+(?:hotel|resort|restaurant|in the (?:night )?sky)))(\s*(?:及?以上|及?以下|\+|or higher|or lower|or more|or less|and up))?/i;

function ratingBounds([whole, pre, digit, post]) {
  const n = Number(digit) || "一二三四五".indexOf(digit) + 1 || ["one","two","three","four","five"].indexOf(digit.toLowerCase()) + 1;
  const sense = (pre || "") + (post || "");
  const low = /至少|不低于|以上|\+|at least|higher|or more|and up/i.test(sense);
  const high = /至多|不超过|以下|at most|lower|or less/i.test(sense);
  const greater = /^(?:高于|超过|more than|over)/i.test(pre || "");
  const less = /^(?:低于|less than|under)/i.test(pre || "");
  if ((low || greater) && (high || less)) return null;
  if (greater && n === 5) return null;
  if (low || greater) return { rating_min: n + Number(greater) };
  if (high || less) return { rating_max: n - Number(less) };
  if (whole.includes("颗星") && !/评/.test(whole)) return null;
  return { rating_min: n, rating_max: n };
}

const gearCue = /(?:使用|用|相机|镜头|\b(?:(?:taken|shot)\s+)?(?:with|using|on)\s+(?:an?\s+)?)\s*$/i;
const brandPattern = /(使用|用|由|\b(?:(?:shot|taken)\s+)?(?:with|using|on)\s+(?:an?\s+)?)?(哈苏|佳能|尼康|索尼|富士|徕卡|松下|大疆|奥林巴斯|理光|苹果|\b(?:Hasselblad|Canon|Nikon|Sony|Fujifilm|Leica|Panasonic|DJI|Olympus|Ricoh|Apple)\b)(\s*(?:相机|手机|camera\b))?(\s*拍(?:摄的?|的)?(?!打))?/gi;
const placeCue = /(?:我?在|位于|摄于|拍自|\b(?:in|from|near)\s+(?:the\s+)?)\s*$/i;

export function parseDescription(input, facets = {}, now = new Date()) {
  const filters = {};
  const labels = [];
  let scene = input.trim();
  if (!scene || negative.test(scene) || dateComparison.test(scene) || ratingRange.test(scene)) return null;
  const remove = (match) => {
    scene = scene.slice(0, match.index) + " " + scene.slice(match.index + match[0].length);
  };
  for (const match of scene.matchAll(datePattern)) {
    const [whole, term] = match;
    if (/^\d{4}$/.test(term) && whole === term && scene !== term) continue;
    const range = dateRange(term, now);
    if (!range) return null;
    [filters.date_from, filters.date_to] = range;
    labels.push(term);
    remove(match);
    break;
  }
  const rating = scene.match(ratingPattern);
  if (rating) {
    const bounds = ratingBounds(rating);
    if (!bounds) return null;
    Object.assign(filters, bounds);
    const { rating_min: min, rating_max: max } = bounds;
    labels.push((max == null ? "≥" : min == null ? "≤" : "") + (min ?? max) + "★");
    remove(rating);
  }
  for (const raw of scene.matchAll(/(?<![a-z0-9])raw(?![a-z0-9])(?:\s*(?:格式|原片|照片|图片|(?:photos?|images?|files?)\b))?/gi)) {
    if (raw[0].length === 3 && raw[0] !== "RAW" && scene.trim().toLowerCase() !== "raw") continue;
    filters.asset_type = "raw";
    labels.push("RAW");
    remove(raw);
    break;
  }
  function consume(match, key) {
    filters[key] = match.value;
    labels.push(match.label);
    scene = match.before + " " + match.after.replace(/^\s*(?:拍摄的?|拍的|的)/, "");
  }
  if (/(?:在|位于|摄于|拍自|\b(?:in|from|near)\s)/i.test(scene)) {
    const countries = countryNames();
    const cities = facets?.cities || [];
    const country = matchName(scene, countries, placeCue, "country");
    const city = matchName(scene, cities, placeCue, "city");
    if (country && (!city || country.label.length >= city.label.length)) {
      consume(country, "country");
      const adjacent = matchName(country.after, cities, /^\s*$/, "city");
      if (adjacent) consume({ ...adjacent, before: country.before }, "city");
      else if (city) {
        const separate = matchName(scene, cities, placeCue, "city");
        if (separate) consume(separate, "city");
      }
    } else if (city) {
      consume(city, "city");
      const region = matchName(city.after, countries, /^\s*[,，]\s*$/, "country");
      if (region) consume({ ...region, before: city.before }, "country");
    }
  }
  for (const [key, options] of [["camera", facets?.cameras], ["lens", facets?.lenses]]) {
    const gear = matchName(scene, options || [], gearCue);
    if (gear) consume(gear, key);
  }
  let make;
  for (const brand of scene.matchAll(brandPattern)) {
    const [whole, cue, name, device, verb] = brand;
    const after = scene.slice(brand.index + whole.length);
    if ((!cue && !verb) || (name === "富士" && after.startsWith("山"))) continue;
    if (/苹果|apple/i.test(name) && !(/(?:shot|taken)\s/i.test(cue) || (cue && (device || verb)))) continue;
    make = MAKES[name] || name;
    labels.push(name);
    const model = !filters.camera && matchName(after, facets?.cameras || [], /^\s*$/);
    if (model) consume({ ...model, before: scene.slice(0, brand.index) }, "camera");
    else remove(brand);
    break;
  }
  if (!labels.length) return null;
  // With recognized filters the UI must decide whether there is any
  // scene left before offering strong matches. Drop the whole request
  // so “could you please show me all my photos from 2025” is date-only.
  scene = scene.replace(/^\s*(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(?:show me|find|search for|i(?:['’]d like| want) to see)\s+/i, "")
    .replace(/^\s*(?:(?:帮我|请|找出(?=\s|一张|几张)|找一下|查找|找|给我|\bshow\b)\s*)+/i, "")
    .replace(/\b(?:(?:all|some|a)\s+)?(?:my\s+)?(?:photos?|images?|pictures?)\b(?:\s+of\b)?|\btaken\b/gi, " ")
    .replace(/(?:拍摄的?|拍的|照片|相片|图片)/g, " ")
    .replace(/[\s,，、。！？!?()（）]+/g, " ").trim()
    .replace(/^(?:的\s*|\b(?:and|with)\b\s*)+|(?:\s*的|\s*\b(?:and|with)\b)+$/gi, "").trim();
  return { filters, make, scene, labels };
}
