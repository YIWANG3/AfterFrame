// AI handwriting in the demo, shown rather than run: the dialog, the matte and
// the sticker are the app's own; Gemini's writing was made earlier with the
// app's own prompt and style samples, for one phrase per language. The
// provider is the demo's stand-in (fakeAi.js).

import inkArt from "../../demo-assets/handwriting/inkArt.webp?url";
import windFlow from "../../demo-assets/handwriting/windFlow.webp?url";
import gracefulScript from "../../demo-assets/handwriting/gracefulScript.webp?url";
import brushScript from "../../demo-assets/handwriting/brushScript.webp?url";
import monoScript from "../../demo-assets/handwriting/monoScript.webp?url";
import { browserBridge } from "../api/browser/bridge";
import i18n from "../i18n";

const zh = () => i18n.language?.startsWith("zh");
export const handwritingDemo = () => (zh()
  ? { words: "山野晚风", style: "windFlow", photo: "sample-06", results: { windFlow, inkArt, gracefulScript } }
  : { words: "Golden Hour", style: "brushScript", photo: "sample-12", results: { brushScript, monoScript } });

export function fakeHandwriting() {
  let job = { running: false, status: "idle" };
  Object.assign(browserBridge, {
    // The style's id stands in for its sample's path: startTextImage reads it.
    getHandwritingPresetRef: async (styleId) => styleId,
    pickHandwritingRef: async () => null,
    getTextImageStatus: async () => job,
    startTextImage: async ({ prompt, refImagePath }) => {
      const demo = handwritingDemo();
      const url = prompt.includes(demo.words) && demo.results[refImagePath];
      if (!url) {
        // Other words or another style would need a real model.
        const styles = Object.keys(demo.results).map((id) => i18n.t(`editor:handwriting.styles.${id}`));
        return {
          running: false, status: "failed",
          error: zh()
            ? `演示里只准备了「${demo.words}」的这几种风格：${styles.join("、")}。下载 AfterFrame，用自己的 AI Key 就能写任何字。`
            : `The demo has “${demo.words}” in ${styles.join(" and ")}. In the AfterFrame app, your own AI key writes any words in any style.`,
        };
      }
      job = { running: true, status: "running" };
      setTimeout(async () => {
        const blob = await (await fetch(url)).blob();
        job = { running: false, status: "succeeded", result: { output_path: URL.createObjectURL(blob) } };
      }, 2200);
      return job;
    },
  });
}
