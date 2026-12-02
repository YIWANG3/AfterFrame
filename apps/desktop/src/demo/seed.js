// What the demo shows as already done on the sample library: the tags a
// desktop AI annotation pass would have given each photo. The browser bridge
// has no annotation without the visitor's own key, so the demo brings them.

import { assets, emitCatalogChanged } from "../api/browser/state";

const TAGS = {
  "sample-01": [["雾", "山", "长曝光"], ["fog", "mountains", "long exposure"]],
  "sample-02": [["森林", "雾", "小路"], ["forest", "fog", "trail"]],
  "sample-03": [["海岸", "日落", "城市"], ["coast", "sunset", "city"]],
  "sample-04": [["雾", "夜景", "城市"], ["fog", "night", "city"]],
  "sample-05": [["海岸", "礁石", "倒影"], ["coast", "rock", "reflection"]],
  "sample-06": [["黄昏", "树", "车轨"], ["dusk", "trees", "light trails"]],
  "sample-07": [["雾", "草地", "日出"], ["fog", "meadow", "sunrise"]],
  "sample-08": [["海岸", "云", "礁石"], ["coast", "clouds", "rock"]],
  "sample-09": [["云", "彩虹", "海"], ["clouds", "rainbow", "sea"]],
  "sample-10": [["海岸", "悬崖", "山"], ["coast", "cliffs", "mountains"]],
  "sample-11": [["海岸", "山", "礁石"], ["coast", "mountains", "rock"]],
  "sample-12": [["动物", "草地", "日落"], ["wildlife", "meadow", "sunset"]],
  "sample-13": [["夜景", "城市", "街道"], ["night", "city", "street"]],
  "sample-14": [["黄昏", "城市", "天际线"], ["dusk", "city", "skyline"]],
  "sample-15": [["猫", "宠物"], ["cat", "pet"]],
};

export function seedSampleTags(zh) {
  for (const asset of assets) {
    const tags = TAGS[asset.stem];
    if (asset.source !== "sample" || !tags) continue;
    asset.tags = [...tags[zh ? 0 : 1]];
  }
  emitCatalogChanged("tags");
}

// Camera-style names for the find-by-list tour: a client's list names
// "1707", and "sample-07" holds no number that long. IMG_1701 … IMG_1715.
export function cameraNames() {
  for (const asset of assets) {
    const match = asset.source === "sample" && /^sample-(\d\d)$/.exec(asset.stem);
    if (!match) continue;
    const stem = `IMG_17${match[1]}`;
    const rename = (path) => (path ? path.replace(`#/${asset.file_name}`, `#/${stem}.jpg`) : path);
    for (const key of ["image_path", "preview_path", "image_preview_path", "image_preview_hd_path", "preview_hd_path"]) asset[key] = rename(asset[key]);
    asset.stem = stem;
    asset.file_name = `${stem}.jpg`;
  }
  emitCatalogChanged("assets");
}
