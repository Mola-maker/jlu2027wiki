import type { Localized } from "../content/types";

/** Text drawn over the 3D storyboard. Keys of `labels` match the `label` extra of the anchors in story.glb. */
export const STAGE = {
  notToScale: { zh: "示意，未按比例", en: "Illustrative, not to scale" },
  loading: { zh: "正在加载 3D 场景", en: "Loading the 3D scene" },
  labels: {
    plaque: { zh: "银屑病斑块", en: "Psoriasis plaque" },
    drug: { zh: "药物颗粒", en: "Drug particles" },
    ointment: { zh: "药膏", en: "Ointment" },
    sc: { zh: "角质层", en: "Stratum corneum" },
    ve: { zh: "活性表皮", en: "Viable epidermis" },
    dermis: { zh: "真皮", en: "Dermis" },
    backing: { zh: "背衬", en: "Backing" },
    needle: { zh: "微针", en: "Microneedle" },
    solid: { zh: "实心微针", en: "Solid microneedle" },
    coated: { zh: "涂层微针", en: "Coated microneedle" },
    dissolving: { zh: "可溶微针", en: "Dissolving microneedle" },
    hollow: { zh: "中空微针", en: "Hollow microneedle" },
    channel: { zh: "微通道", en: "Micro-channel" },
    edgeGap: { zh: "边缘的针没有碰到皮肤", en: "Edge microneedles miss the skin" },
    flexBacking: { zh: "柔性背衬", en: "Flexible backing" },
    "idea-materials": { zh: "生物制造的材料", en: "Biomanufactured materials" },
    "idea-delivery": { zh: "微针发酵罐", en: "Microneedle fermenter" },
    "idea-sensing": { zh: "识别和信号读出", en: "Recognition and readout" },
    "idea-organisms": { zh: "递送改造过的生物", en: "Delivering engineered organisms" },
    signalOn: { zh: "变了色：碰到了组织液", en: "Changed colour: reached interstitial fluid" },
    signalOff: { zh: "没变色：这里没接触到", en: "No change: no contact here" },
  } satisfies Record<string, Localized>,
};
