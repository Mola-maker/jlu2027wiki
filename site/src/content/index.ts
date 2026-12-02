import glossary from "../../content/glossary.yaml";
import sources from "../../content/sources.yaml";
import type { Content, GlossaryTerm, Section, Source } from "./types";

const sectionModules = import.meta.glob<Section>("../../content/sections/*.yaml", {
  eager: true,
  import: "default",
});

export const content: Content = {
  sections: Object.values(sectionModules).sort((a, b) => a.order - b.order),
  sources: sources as Source[],
  glossary: glossary as GlossaryTerm[],
};
