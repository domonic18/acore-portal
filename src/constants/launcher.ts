/**
 * 登录器批处理脚本内容(与生产 wow_wrapper 的 download/login.bat 逐字节一致,219 字节):
 * 清客户端 Cache、把三个区服的 realmlist 指向 portal.example 并启动 wow.exe。
 * 用数组 join 保留末尾空行(模板字符串的尾随换行易被格式化器吃掉)。
 */
export const LAUNCHER_BAT = [
  '@echo y | rd /s "Cache"',
  '@echo SET realmlist "portal.example" > Data\\zhCN\\realmlist.wtf',
  '@echo SET realmlist "portal.example" > Data\\zhTW\\realmlist.wtf',
  '@echo SET realmlist "portal.example" > Data\\zhUS\\realmlist.wtf',
  "start wow.exe",
  "goto end",
  "",
  "",
].join("\n");
