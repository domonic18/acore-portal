import { extendTailwindMerge } from "tailwind-merge";

/** tailwind-merge 默认只认 t-shirt 尺寸名,刻度新增档不登记会被当成颜色类——
 *  cn("text-ui text-body") 会把 text-ui 当同组冲突吞掉 */
const twMerge = extendTailwindMerge({ extend: { theme: { text: ["2xs", "ui"] } } });

/** ui 组件 className 合并唯一入口(规则 26):内建类在前、调用方类在后消解同组冲突 */
export function cn(...inputs: Array<string | false | null | undefined>) {
  return twMerge(...inputs);
}
