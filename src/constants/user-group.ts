/**
 * 用户组常量:目前只有「赞助者」一组 = 积分商城的准入用户组门。
 * 自动入组看累计正向手调入账(manual_adjust)——注册赠送 / 徽章 / 推荐等非手调入账不算赞助;
 * 成员资格粘性:积分花完仍是成员,只有后台手动移除才会退出。
 */
export const USER_GROUP_KEY = {
  SPONSOR: "sponsor",
} as const;

export type UserGroupKeyValue = (typeof USER_GROUP_KEY)[keyof typeof USER_GROUP_KEY];

/** 自动入组阈值(累计正向手调入账,单位:分) */
export const SPONSOR_AUTO_JOIN_CREDIT = 2;

export const USER_GROUP_SOURCE = {
  AUTO: "auto",
  MANUAL: "manual",
} as const;

export type UserGroupSourceValue = (typeof USER_GROUP_SOURCE)[keyof typeof USER_GROUP_SOURCE];

export const USER_GROUP_SOURCE_LABEL: Record<UserGroupSourceValue, string> = {
  auto: "自动入组",
  manual: "手动添加",
};
