/** A label on screen: `x` is its left edge, `y` the height of its anchor, both in CSS pixels. */
export interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where each label's centre goes so that none overlap: labels are taken from the top of the
 * screen down, and one that would cover a label already placed slides below it. Labels never move
 * up or sideways, so a leader from the label straight up to its anchor stays short and vertical.
 */
export function spreadLabels(boxes: readonly LabelBox[], gap = 4): number[] {
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[a]!.y - boxes[b]!.y);
  const placed: { left: number; right: number; top: number; bottom: number }[] = [];
  const centres = boxes.map((box) => box.y);
  for (const i of order) {
    const box = boxes[i]!;
    const half = box.height / 2;
    let y = box.y;
    // y only grows and each step clears one placed label, so this ends within placed.length² steps.
    for (let moved = true; moved; ) {
      moved = false;
      for (const p of placed) {
        const acrossX = box.x < p.right + gap && box.x + box.width > p.left - gap;
        const acrossY = y - half < p.bottom + gap && y + half > p.top - gap;
        if (acrossX && acrossY) {
          y = p.bottom + gap + half;
          moved = true;
        }
      }
    }
    placed.push({ left: box.x, right: box.x + box.width, top: y - half, bottom: y + half });
    centres[i] = y;
  }
  return centres;
}
