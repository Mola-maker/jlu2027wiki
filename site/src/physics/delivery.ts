import type { NeedleType } from "./needle";
import { value, type ParamFile } from "./params";

export interface DeliveryConstants {
  dissolvingMinutes: number;
  coatingMinutes: number;
  coatingEfficiency: number;
  hollowFlow: number;
  channelMinutes: number;
}

export function deliveryConstants(file?: ParamFile): DeliveryConstants {
  return {
    dissolvingMinutes: value("delivery.dissolving_minutes", file),
    coatingMinutes: value("delivery.coating_minutes", file),
    coatingEfficiency: value("delivery.coating_efficiency", file),
    hollowFlow: value("delivery.hollow_flow_ul_per_h", file),
    channelMinutes: value("delivery.solid_channel_minutes", file),
  };
}

/** Minutes the animation spans for each type: the time the process takes in the model. */
export function deliveryDuration(type: NeedleType, c: DeliveryConstants): number {
  switch (type) {
    case "dissolving":
      return c.dissolvingMinutes;
    case "coated":
      return c.coatingMinutes;
    case "hollow":
      return 60;
    case "solid":
      return c.channelMinutes;
  }
}

export interface DeliveryState {
  /** 0 to 1: dissolved share of the needle, removed share of the coating, or open share of the channels. */
  progress: number;
  /** Share of the dose in the skin, where the model gives one. */
  delivered: number | null;
  /** µL infused, for the hollow needle. */
  volume: number | null;
}

/** State `minutes` after insertion. Dissolving and coating follow first-order release; the hollow needle a steady flow. */
export function deliveryAt(type: NeedleType, minutes: number, c: DeliveryConstants): DeliveryState {
  if (minutes < 0) throw new RangeError("time must be >= 0");
  const firstOrder = (t90: number) => 1 - Math.pow(0.1, minutes / t90);
  switch (type) {
    case "dissolving": {
      const p = Math.min(1, minutes / c.dissolvingMinutes);
      return { progress: p, delivered: p, volume: null };
    }
    case "coated": {
      const p = Math.min(1, firstOrder(c.coatingMinutes) / 0.9);
      return { progress: p, delivered: p * c.coatingEfficiency, volume: null };
    }
    case "hollow": {
      const volume = (c.hollowFlow * minutes) / 60;
      return { progress: Math.min(1, minutes / 60), delivered: null, volume };
    }
    case "solid": {
      // The channels stay open for a while after the patch comes off, then close.
      const p = minutes <= c.channelMinutes ? 1 - minutes / c.channelMinutes : 0;
      return { progress: p, delivered: null, volume: null };
    }
  }
}
