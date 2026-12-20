// 生成 src/styles/themes.generated.css(主题 = 数据,T2 / S-22):改 src/constants/themes.ts
// 后运行 `pnpm gen:themes`;tests/unit/themes-generated 守文件与表的新鲜度,漏跑会在 CI 红灯。
import { writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { renderThemesCss } from "../../src/lib/theme-css";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT = join(ROOT, "src", "styles", "themes.generated.css");

writeFileSync(OUT, renderThemesCss());
console.log(`[gen-themes-css] themes.ts -> ${relative(ROOT, OUT)}`);
