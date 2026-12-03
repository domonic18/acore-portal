/**
 * 404 路径 Top 卡内容(2026-12-03 从统计看板移入安全看板):
 * 高频异常路径通常意味着外链失效或扫描探测,与下方「嫌疑来源 IP」联动判读。
 * 数据由全局 404 页上报采集,按日写入 Redis 计数(services/stats/dashboard 的 getNotFoundTop)。
 */
export function SecurityNotFoundTop({
  items,
}: {
  items: { path: string; count: number }[];
}) {
  if (items.length === 0) {
    return <p className="text-[13px] text-[#6482a3]">暂无数据。</p>;
  }
  const max = Math.max(1, ...items.map((i) => i.count));
  return (
    <ul className="flex flex-col gap-2">
      {items.map((item) => (
        <li key={item.path} className="flex items-center gap-2.5">
          <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-[#c4d9ec]">
            {item.path}
          </span>
          <span className="w-[70px] shrink-0 text-right font-mono text-[12.5px] text-[#dcebf7]">
            {item.count.toLocaleString("zh-CN")}
          </span>
          <span className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-[#1d3252]">
            <span
              className="block h-full rounded-full bg-[#6fb7e0]/70"
              style={{ width: `${Math.max(3, (item.count / max) * 100)}%` }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}
