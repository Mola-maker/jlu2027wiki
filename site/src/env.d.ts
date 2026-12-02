declare module "*.yaml" {
  const value: unknown;
  export default value;
}

declare module "virtual:code-sources" {
  const value: { name: string; version: string; license: string; url: string }[];
  export default value;
}
