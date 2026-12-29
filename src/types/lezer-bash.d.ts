// @fig/lezer-bash 1.2.5 的 exports 未暴露随包发布的 dist/index.d.ts。
declare module '@fig/lezer-bash' {
  export const parser: typeof import('@lezer/javascript').parser
}
