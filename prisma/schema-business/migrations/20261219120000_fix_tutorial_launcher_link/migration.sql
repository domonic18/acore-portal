-- 修复教程页登录器下载链接:旧地址 http://api.lokta.cn/download/login.bat 随旧栈下线已 410,
-- 改写为站内 /download/login.bat(由 src/app/download/login.bat/route.ts 回应真实登录器脚本)。
-- 幂等:REPLACE 无命中即原样返回,可重放。
UPDATE `content_page`
SET `body_md` = REPLACE(
  `body_md`,
  'http://api.lokta.cn/download/login.bat',
  '/download/login.bat'
)
WHERE `body_md` LIKE '%http://api.lokta.cn/download/login.bat%';
