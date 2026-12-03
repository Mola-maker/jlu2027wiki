import type { Localized } from "../content/types";

/** Every string on the section 5 bench. The font build reads this file, so the subset covers it. */
export const LAB = {
  title: { zh: "工程实操", en: "Engineering bench" },
  load: { zh: "加载交互", en: "Load the interactive bench" },
  loading: { zh: "正在加载", en: "Loading" },
  modelBadge: { zh: "模型计算（演示）", en: "Model calculation (demo)" },
  notesOpen: { zh: "模型说明", en: "About the model" },
  notesClose: { zh: "关闭", en: "Close" },
  modeGuided: { zh: "引导任务", en: "Guided task" },
  modeFree: { zh: "自由模式", en: "Free mode" },
  stepOf: { zh: "第 {n} 步，共 {total} 步", en: "Step {n} of {total}" },
  stepDone: { zh: "完成", en: "Done" },
  stepNext: { zh: "下一步", en: "Next step" },
  stepRestart: { zh: "从头再来", en: "Start again" },
  guideFinished: {
    zh: "三步都完成了。可以换到自由模式，试试别的针型和部位。",
    en: "All three steps are done. Switch to free mode to try other needle types and sites.",
  },

  groupNeedle: { zh: "针", en: "Needles" },
  groupBacking: { zh: "背衬", en: "Backing" },
  groupSite: { zh: "部位和按压", en: "Site and press" },
  type: { zh: "针型", en: "Needle type" },
  solid: { zh: "实心", en: "Solid" },
  coated: { zh: "涂层", en: "Coated" },
  dissolving: { zh: "可溶", en: "Dissolving" },
  hollow: { zh: "中空", en: "Hollow" },
  length: { zh: "针长", en: "Length" },
  tip: { zh: "针尖半径", en: "Tip radius" },
  pitch: { zh: "针距", en: "Pitch" },
  backing: { zh: "背衬", en: "Backing" },
  rigid: { zh: "刚性", en: "Rigid" },
  film: { zh: "薄膜", en: "Film" },
  elastomer: { zh: "弹性体", en: "Elastomer" },
  thickness: { zh: "厚度", en: "Thickness" },
  modulus: { zh: "弹性模量", en: "Elastic modulus" },
  site: { zh: "部位", en: "Site" },
  flat: { zh: "平整皮肤", en: "Flat skin" },
  plaque: { zh: "斑块", en: "Plaque" },
  joint: { zh: "关节", en: "Joint" },
  force: { zh: "按压力", en: "Press force" },
  rigidNote: {
    zh: "刚性背衬当作不会弯的板，厚度和模量不起作用。",
    en: "A rigid backing is treated as a plate that does not bend; thickness and modulus do not matter.",
  },
  assumption: { zh: "假设", en: "Assumption" },
  see: { zh: "参考", en: "see" },

  press: { zh: "按压", en: "Press" },
  lift: { zh: "抬起", en: "Lift" },
  pressMany: { zh: "多次按压", en: "Press many times" },
  pressing: { zh: "正在计算", en: "Calculating" },
  manyProgress: { zh: "多次按压：{done}/{total}", en: "Pressing: {done} of {total}" },

  results: { zh: "结果", en: "Results" },
  noResult: { zh: "还没有按压。调好参数后点「按压」。", en: "Nothing pressed yet. Set the parameters, then press." },
  stale: { zh: "参数改过了，下面是上一次按压的结果。再按一次就会更新。", en: "Settings have changed; these are the last press's results. Press again to update them." },
  centreEdge: { zh: "中央和边缘刺入比例", en: "Inserted, centre and edge" },
  intact: { zh: "针体完整比例", en: "Needles intact" },
  spreadRow: { zh: "多次结果差异", en: "Spread between presses" },
  spreadNone: { zh: "点「多次按压」后显示", en: "Shown after pressing many times" },
  spreadValue: { zh: "边缘刺入 {mean} ± {sd}（{n} 次）", en: "Edge inserted {mean} ± {sd} ({n} presses)" },
  safety: { zh: "安全系数（屈曲载荷 ÷ 刺入力）", en: "Margin of safety (buckling load ÷ insertion force)" },
  pressure: { zh: "皮肤受到的最大压强", en: "Highest pressure on the skin" },
  wrinkles: { zh: "褶皱", en: "Wrinkles" },
  wrinklesNone: { zh: "没有", en: "None" },
  wrinklesValue: { zh: "{n} 道，波长 {wavelength}，抬起 {lifted} 根针", en: "{n} wrinkles, wavelength {wavelength}, {lifted} needles lifted" },
  counts: { zh: "各状态针数", en: "Needles by state" },
  stateInserted: { zh: "刺入", en: "inserted" },
  stateTouching: { zh: "接触未刺入", en: "touching, not in" },
  stateLifted: { zh: "悬空", en: "lifted" },
  stateBuckled: { zh: "弯折", en: "buckled" },
  stateSunk: { zh: "压进背衬", en: "pushed into backing" },
  notConverged: { zh: "这组参数下迭代没有收敛，数字只作参考。", en: "The solver did not converge for these settings; treat the numbers as rough." },
  summary: {
    zh: "按压 {force}：中央 {centre} 刺入，边缘 {edge} 刺入，{intact} 的针完整。",
    en: "Pressed at {force}: {centre} inserted in the centre, {edge} at the edge, {intact} of needles intact.",
  },
  legend: { zh: "图例", en: "Legend" },
  legendProblem: { zh: "橙色：没有刺入或弯折的针", en: "Orange: needles that did not go in, or buckled" },
  legendShare: {
    zh: "多次按压后：针越橙，刺入的次数越少。",
    en: "After pressing many times: the more orange a needle, the less often it went in.",
  },
  heatmap: { zh: "显示皮肤受压热力图", en: "Show skin pressure heat map" },
  heatmapScale: { zh: "0 到 {peak}", en: "0 to {peak}" },

  compare: { zh: "A/B 对比", en: "A/B comparison" },
  saveA: { zh: "存为 A", en: "Save as A" },
  saveB: { zh: "存为 B", en: "Save as B" },
  slotEmpty: { zh: "空", en: "empty" },
  columnMeasure: { zh: "指标", en: "Measure" },
  columnNow: { zh: "当前", en: "Now" },

  views: { zh: "视角", en: "View" },
  viewOverview: { zh: "全景", en: "Overview" },
  viewSection: { zh: "剖面", en: "Cross-section" },
  viewEdge: { zh: "边缘特写", en: "Edge close-up" },
  viewNeedle: { zh: "单针特写", en: "Single needle" },
  zoomIn: { zh: "放大", en: "Zoom in" },
  zoomOut: { zh: "缩小", en: "Zoom out" },
  dragHint: { zh: "在画面上拖动可以小范围转动。", en: "Drag on the picture to turn it a little." },
  failed: { zh: "交互没能启动，下面保留静态图。", en: "The bench could not start; the still image stays below." },

  delivery: { zh: "递送", en: "Delivery" },
  deliveryTime: { zh: "按压后的时间", en: "Time after pressing" },
  minutes: { zh: "{n} 分钟", en: "{n} min" },
  deliveryPlay: { zh: "播放", en: "Play" },
  deliveryPause: { zh: "暂停", en: "Pause" },
  deliveryNeedsPress: { zh: "先按压，有针刺入后才能看递送。", en: "Press first; delivery needs needles in the skin." },
  deliveryDissolving: { zh: "针体已溶解 {progress}，按模型约 {delivered} 的药量进入皮肤。", en: "{progress} of each needle dissolved; in the model about {delivered} of the dose is in the skin." },
  deliveryCoated: { zh: "涂层已脱落 {progress}，按模型约 {delivered} 的药量进入皮肤。", en: "{progress} of the coating released; in the model about {delivered} of the dose is in the skin." },
  deliverySolid: { zh: "针已取下，微通道还开着 {progress}。药膏中的成分可以经通道进入。", en: "Needles removed; the micro-channels are {progress} open, so ointment can pass through them." },
  deliveryHollow: { zh: "已经推入 {volume}。", en: "{volume} infused so far." },

  guide: [
    {
      zh: "从第 4 节的状态开始：刚性背衬压在斑块上，只有中央的针刺入，边缘的针悬空。加大按压力，让边缘的针也刺入，再看皮肤哪里受压最大。",
      en: "This starts where section 4 ended: a rigid backing on the plaque, only the centre needles in, the edge ones hanging. Raise the force until the edge needles go in too, then see where the skin is pressed hardest.",
    },
    {
      zh: "换成薄膜背衬再按。薄膜能弯下去贴住斑块，但它在拱起的斑块上被挤短，会起皱，波峰处的针被抬起来。",
      en: "Switch to the film backing and press again. The film bends down onto the plaque, but on the dome it is squeezed shorter, so it wrinkles, and needles on the crests are lifted.",
    },
    {
      zh: "找一个折中点：用柔性背衬，调厚度和模量，让所有针都刺入、都完整，按压力不超过 10 N。",
      en: "Find a compromise: with a flexible backing, adjust thickness and modulus until every needle is in and intact at no more than 10 N.",
    },
  ],
  guideHints: [
    {
      zh: "边缘的针要更大的力才进得去，而这时中央的皮肤被压得最狠。",
      en: "The edge needles need a much larger force, and by then the skin in the middle takes the most pressure.",
    },
    {
      zh: "薄膜太薄太软时，褶皱会让一些针离开皮肤。",
      en: "When the film is thin and soft, the wrinkles lift some needles off the skin.",
    },
    {
      zh: "试试厚一些、模量居中的背衬，例如 0.5 mm、100 MPa。",
      en: "Try a thicker backing with a middling modulus, such as 0.5 mm and 100 MPa.",
    },
  ],

  notesTitle: { zh: "模型说明", en: "About the model" },
  notes: [
    {
      zh: "刺入：刺入力 = (F₀ + p × 针尖接触面积) × 部位系数，线性关系取自 Davis 等 2004。斑块上的系数是假设值。",
      en: "Insertion: force = (F₀ + p × tip contact area) × site factor, the linear relation of Davis et al. 2004. The plaque factor is an assumption.",
    },
    {
      zh: "弯折：针体当作锥形柱，底部固定，针尖下方一小段被皮肤侧向扶住，用有限差分求欧拉屈曲载荷。",
      en: "Buckling: each needle is a tapered column, clamped at the base and held sideways by the skin just below the tip; the Euler buckling load is found by finite differences.",
    },
    {
      zh: "贴合：背衬当作弹性基础上的薄板（刚性背衬只平移和倾斜），每根针是一段分段线性弹簧：先顶起皮肤，刺破后继续进入，全长进入后不再加力。",
      en: "Fit: the backing is a thin plate on an elastic foundation (a rigid one only moves and tilts); each needle is a piecewise-linear spring that tents the skin, punctures, then goes in until its full length is in.",
    },
    {
      zh: "褶皱：按 Cerda 与 Mahadevan 2003 的薄膜标度算波长和临界应变，超过临界应变时把褶皱叠加到压好的背衬上，再判定每根针。",
      en: "Wrinkles: wavelength and critical strain follow the thin-film scaling of Cerda and Mahadevan 2003; above the critical strain the wrinkles are laid over the pressed backing and each needle is judged again.",
    },
    {
      zh: "多次差异：在假设的制造公差内随机抽针长、针尖、按压力、背衬厚度和位置，重复按压。",
      en: "Spread: needle length, tip, force, backing thickness and position are drawn at random within assumed tolerances, and the press is repeated.",
    },
    {
      zh: "递送：可溶针的溶解时间、涂层的递送效率、中空针的流量各取一篇文献的量级，都标为假设值。",
      en: "Delivery: dissolving time, coating efficiency and hollow-needle flow each take the order of magnitude from one paper, and are marked as assumptions.",
    },
    {
      zh: "所有参数都在 shared/params.json 里，目前都标为假设值，原文还没有逐条核对。",
      en: "All parameters live in shared/params.json; all are marked as assumptions until checked against the original papers.",
    },
  ],
} satisfies Record<string, Localized | Localized[]>;

/** Fills {name} placeholders. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? `{${key}}`));
}
